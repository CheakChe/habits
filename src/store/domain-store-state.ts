import { Accessor, Setter, Signal, batch, createSignal, untrack } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import {
  DomainSnapshot,
  Habit,
  HabitCheckin,
  HabitNote,
  ReminderSlot,
  Task,
  TrackerSettings,
} from '../types/domain';
import { hasMeaningfulTrackerSettings } from '../utils/domain-normalizers';
import { compareByCreatedAtAndId, compareByHabitIdAndDay } from '../utils/entity-helpers';
import { isProfilerEnabled, recordProfilerMetric } from '../utils/profiler';

function groupCheckinsByHabitId(checkins: HabitCheckin[]): Map<string, HabitCheckin[]> {
  const grouped = new Map<string, HabitCheckin[]>();
  for (const entry of checkins) {
    let list = grouped.get(entry.habitId);
    if (!list) {
      list = [];
      grouped.set(entry.habitId, list);
    }
    list.push(entry);
  }
  return grouped;
}

export interface DomainStoreState {
  store: DomainSnapshot;
  snapshot: Accessor<DomainSnapshot>;
  habits: Accessor<Habit[]>;
  checkins: Accessor<HabitCheckin[]>;
  notes: Accessor<HabitNote[]>;
  tasks: Accessor<Task[]>;
  reminderSlots: Accessor<ReminderSlot[]>;
  getHabitCheckins: (habitId: string) => HabitCheckin[];
  getCachedHabitCheckin: (habitId: string, dayIndex: number) => HabitCheckin | undefined;
  dbReady: Accessor<boolean>;
  setDbReady: Setter<boolean>;
  getMutationEpoch: () => number;
  bumpMutationEpoch: () => number;
  enqueueDbWrite: <T>(label: string, task: () => Promise<T>) => Promise<T>;
  flushPendingWrites: () => Promise<void>;
  applyFullSnapshot: (data: DomainSnapshot) => void;
  upsertHabitInStore: (saved: Habit) => void;
  upsertCheckinInStore: (saved: HabitCheckin) => void;
  upsertNoteInStore: (saved: HabitNote) => void;
  upsertTaskInStore: (saved: Task) => void;
  upsertReminderSlotInStore: (saved: ReminderSlot) => void;
  applySettingsInStore: (next: TrackerSettings | null | undefined) => void;
}

export function createDomainStoreState(): DomainStoreState {
  const [store, setStore] = createStore<DomainSnapshot>({
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
  });
  const habitCheckinSignals = new Map<string, Signal<HabitCheckin[]>>();
  const habitCheckinLists = new Map<string, HabitCheckin[]>();

  const ensureHabitCheckinSignal = (habitId: string): Signal<HabitCheckin[]> => {
    let sig = habitCheckinSignals.get(habitId);
    if (!sig) {
      /* eslint-disable solid/reactivity -- per-habit lazy signal store initialized on first read */
      sig = createSignal<HabitCheckin[]>(habitCheckinLists.get(habitId) ?? []);
      /* eslint-enable solid/reactivity */
      habitCheckinSignals.set(habitId, sig);
    }
    return sig;
  };

  const getHabitCheckins = (habitId: string): HabitCheckin[] => {
    const [read] = ensureHabitCheckinSignal(habitId);
    return read();
  };

  const getCachedHabitCheckin = (habitId: string, dayIndex: number): HabitCheckin | undefined =>
    habitCheckinLists.get(habitId)?.find((c) => c.dayIndex === dayIndex);

  const [habitsVer, setHabitsVer] = createSignal(0);
  const [checkinsVer, setCheckinsVer] = createSignal(0);
  const [notesVer, setNotesVer] = createSignal(0);
  const [tasksVer, setTasksVer] = createSignal(0);
  const [slotsVer, setSlotsVer] = createSignal(0);

  const [snapshot, setSnapshot] = createSignal<DomainSnapshot>({
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
  });

  const [dbReady, setDbReady] = createSignal(false);

  const habits = (): Habit[] => {
    habitsVer();
    return store.habits;
  };
  const checkins = (): HabitCheckin[] => {
    checkinsVer();
    return store.checkins;
  };
  const notes = (): HabitNote[] => {
    notesVer();
    return store.notes;
  };
  const tasks = (): Task[] => {
    tasksVer();
    return store.tasks;
  };
  const reminderSlots = (): ReminderSlot[] => {
    slotsVer();
    return store.reminderSlots ?? [];
  };

  const publishSnapshot = (): void => {
    const slots = store.reminderSlots;
    const settings = store.settings;
    setSnapshot({
      habits: store.habits,
      checkins: store.checkins,
      notes: store.notes,
      tasks: store.tasks,
      ...(slots && slots.length > 0 ? { reminderSlots: slots } : {}),
      ...(settings && hasMeaningfulTrackerSettings(settings) ? { settings } : {}),
    });
  };

  let dbWriteChain: Promise<void> = Promise.resolve();
  let mutationEpoch = 0;

  const getMutationEpoch = (): number => mutationEpoch;
  const bumpMutationEpoch = (): number => {
    mutationEpoch += 1;
    return mutationEpoch;
  };

  const enqueueDbWrite = <T>(label: string, task: () => Promise<T>): Promise<T> => {
    const enqueuedAt = isProfilerEnabled() ? performance.now() : 0;
    const exec = (): Promise<T> => {
      if (!isProfilerEnabled()) {
        return task();
      }
      const startMs = performance.now();
      recordProfilerMetric(`queue.${label}`, startMs - enqueuedAt);
      return task().finally(() => {
        recordProfilerMetric(`write.${label}`, performance.now() - startMs);
      });
    };
    const run = dbWriteChain.then(exec, exec);
    dbWriteChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const flushPendingWrites = async (): Promise<void> => {
    let pending: Promise<void> | null = null;
    while (pending !== dbWriteChain) {
      pending = dbWriteChain;
      await pending;
    }
  };

  const applyFullSnapshot = (data: DomainSnapshot): void => {
    const grouped = groupCheckinsByHabitId(data.checkins);
    batch(() => {
      setStore('habits', reconcile(data.habits, { key: 'id' }));
      setStore('checkins', reconcile(data.checkins));
      setStore('notes', reconcile(data.notes));
      setStore('tasks', reconcile(data.tasks, { key: 'id' }));
      if (data.reminderSlots && data.reminderSlots.length > 0) {
        if (store.reminderSlots) {
          setStore('reminderSlots', reconcile(data.reminderSlots, { key: 'id' }));
        } else {
          setStore('reminderSlots', data.reminderSlots.slice());
        }
      } else {
        setStore('reminderSlots', undefined);
      }
      if (data.settings && hasMeaningfulTrackerSettings(data.settings)) {
        if (store.settings) {
          setStore('settings', reconcile(data.settings));
        } else {
          setStore('settings', { ...data.settings });
        }
      } else {
        setStore('settings', undefined);
      }
      for (const [habitId, prevList] of habitCheckinLists.entries()) {
        if (!grouped.has(habitId) && prevList.length > 0) {
          const empty: HabitCheckin[] = [];
          habitCheckinLists.set(habitId, empty);
          habitCheckinSignals.get(habitId)?.[1](empty);
        }
      }
      for (const [habitId, list] of grouped.entries()) {
        habitCheckinLists.set(habitId, list);
        habitCheckinSignals.get(habitId)?.[1](list);
      }
      setHabitsVer((v) => v + 1);
      setCheckinsVer((v) => v + 1);
      setNotesVer((v) => v + 1);
      setTasksVer((v) => v + 1);
      setSlotsVer((v) => v + 1);
      publishSnapshot();
    });
  };

  const upsertHabitInStore = (saved: Habit): void => {
    untrack(() => {
      batch(() => {
        const existingIdx = store.habits.findIndex((h) => h.id === saved.id);
        if (existingIdx >= 0) {
          setStore('habits', existingIdx, reconcile(saved));
        } else {
          const idx = store.habits.findIndex((h) => compareByCreatedAtAndId(h, saved) > 0);
          const insertAt = idx >= 0 ? idx : store.habits.length;
          setStore(
            'habits',
            produce((list) => {
              list.splice(insertAt, 0, saved);
            })
          );
        }
        setHabitsVer((v) => v + 1);
        publishSnapshot();
      });
    });
  };

  const upsertCheckinInStore = (saved: HabitCheckin): void => {
    untrack(() => {
      batch(() => {
        const flatIdx = store.checkins.findIndex((c) => compareByHabitIdAndDay(c, saved) >= 0);
        if (
          flatIdx >= 0 &&
          store.checkins[flatIdx].habitId === saved.habitId &&
          store.checkins[flatIdx].dayIndex === saved.dayIndex
        ) {
          setStore('checkins', flatIdx, reconcile(saved));
        } else {
          const insertAt = flatIdx >= 0 ? flatIdx : store.checkins.length;
          setStore(
            'checkins',
            produce((list) => {
              list.splice(insertAt, 0, saved);
            })
          );
        }

        const prevHabitList = habitCheckinLists.get(saved.habitId) ?? [];
        const nextHabitList = prevHabitList.slice();
        const hIdx = nextHabitList.findIndex((c) => c.dayIndex >= saved.dayIndex);
        if (hIdx >= 0 && nextHabitList[hIdx].dayIndex === saved.dayIndex) {
          nextHabitList[hIdx] = saved;
        } else {
          const insertAt = hIdx >= 0 ? hIdx : nextHabitList.length;
          nextHabitList.splice(insertAt, 0, saved);
        }
        habitCheckinLists.set(saved.habitId, nextHabitList);
        habitCheckinSignals.get(saved.habitId)?.[1](nextHabitList);
        setCheckinsVer((v) => v + 1);
        publishSnapshot();
      });
    });
  };

  const upsertNoteInStore = (saved: HabitNote): void => {
    untrack(() => {
      batch(() => {
        const idx = store.notes.findIndex((n) => compareByHabitIdAndDay(n, saved) >= 0);
        if (
          idx >= 0 &&
          store.notes[idx].habitId === saved.habitId &&
          store.notes[idx].dayIndex === saved.dayIndex
        ) {
          setStore('notes', idx, reconcile(saved));
        } else {
          const insertAt = idx >= 0 ? idx : store.notes.length;
          setStore(
            'notes',
            produce((list) => {
              list.splice(insertAt, 0, saved);
            })
          );
        }
        setNotesVer((v) => v + 1);
        publishSnapshot();
      });
    });
  };

  const upsertTaskInStore = (saved: Task): void => {
    untrack(() => {
      batch(() => {
        const existingIdx = store.tasks.findIndex((t) => t.id === saved.id);
        if (existingIdx >= 0) {
          setStore('tasks', existingIdx, reconcile(saved));
        } else {
          const idx = store.tasks.findIndex((t) => compareByCreatedAtAndId(t, saved) > 0);
          const insertAt = idx >= 0 ? idx : store.tasks.length;
          setStore(
            'tasks',
            produce((list) => {
              list.splice(insertAt, 0, saved);
            })
          );
        }
        setTasksVer((v) => v + 1);
        publishSnapshot();
      });
    });
  };

  const upsertReminderSlotInStore = (saved: ReminderSlot): void => {
    untrack(() => {
      batch(() => {
        const current = store.reminderSlots;
        if (!current) {
          setStore('reminderSlots', [saved]);
          setSlotsVer((v) => v + 1);
          publishSnapshot();
          return;
        }
        const existingIdx = current.findIndex((s) => s.id === saved.id);
        if (existingIdx >= 0) {
          setStore('reminderSlots', existingIdx, reconcile(saved));
        } else {
          const insertIdx = current.findIndex(
            (s) =>
              s.createdAt > saved.createdAt ||
              (s.createdAt === saved.createdAt && s.id.localeCompare(saved.id) > 0)
          );
          const at = insertIdx >= 0 ? insertIdx : current.length;
          setStore(
            'reminderSlots',
            produce((list) => {
              if (list) {
                list.splice(at, 0, saved);
              }
            })
          );
        }
        setSlotsVer((v) => v + 1);
        publishSnapshot();
      });
    });
  };

  const applySettingsInStore = (next: TrackerSettings | null | undefined): void => {
    batch(() => {
      if (next && hasMeaningfulTrackerSettings(next)) {
        if (store.settings) {
          setStore('settings', reconcile(next));
        } else {
          setStore('settings', { ...next });
        }
      } else {
        setStore('settings', undefined);
      }
      publishSnapshot();
    });
  };

  return {
    store,
    snapshot,
    habits,
    checkins,
    notes,
    tasks,
    reminderSlots,
    getHabitCheckins,
    getCachedHabitCheckin,
    dbReady,
    setDbReady,
    getMutationEpoch,
    bumpMutationEpoch,
    enqueueDbWrite,
    flushPendingWrites,
    applyFullSnapshot,
    upsertHabitInStore,
    upsertCheckinInStore,
    upsertNoteInStore,
    upsertTaskInStore,
    upsertReminderSlotInStore,
    applySettingsInStore,
  };
}
