import { Accessor, Setter, Signal, batch, createSignal, untrack } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { HabitDatabase } from '../db/habit-database';
import { BackupService } from '../sync/backup-service';
import {
  DomainSnapshot,
  Habit,
  HabitBadge,
  HabitCheckin,
  HabitNote,
  ReminderSlot,
  ScheduleApplyScope,
  Task,
  TaskStatus,
  TrackerSettings,
  compareByCreatedAtAndId,
  compareByHabitIdAndDay,
  hasMeaningfulTrackerSettings,
  normalizeTrackerSettings,
} from '../types/domain';
import { HabitSchedule } from '../utils/habit-schedule';
import { RuntimeProfiler } from '../utils/profiler';
import { TodayBoard } from '../utils/today-board';

export type DomainMutationKind = 'habits' | 'checkins' | 'notes' | 'tasks' | 'slots' | 'settings';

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

export interface DomainSliceDeps {
  db: HabitDatabase;
  getTodayDay: Accessor<number>;
  onSnapshotReloaded: (snapshot: DomainSnapshot) => void;
  onDomainMutated?: (kind: DomainMutationKind, currentHabits: Habit[]) => void;
  onBackupImported: () => void;
}

export interface ToggleTaskDoneResult {
  savedTask: Task;
  markedDone: boolean;
}

export interface ImportBackupCounts {
  importedHabits: number;
  importedTasks: number;
}

export interface DomainSlice {
  snapshot: Accessor<DomainSnapshot>;
  habits: Accessor<Habit[]>;
  checkins: Accessor<HabitCheckin[]>;
  notes: Accessor<HabitNote[]>;
  tasks: Accessor<Task[]>;
  reminderSlots: Accessor<ReminderSlot[]>;
  getHabitCheckins: (habitId: string) => HabitCheckin[];
  dbReady: Accessor<boolean>;
  setDbReady: Setter<boolean>;
  reloadFromDb: () => Promise<void>;
  initializeFromDb: () => Promise<void>;
  flushPendingWrites: () => Promise<void>;
  getMutationEpoch: () => number;
  readSnapshotWithEpoch: () => Promise<{ snapshot: DomainSnapshot; epoch: number }>;
  replaceSyncedSnapshot: (next: DomainSnapshot) => Promise<void>;
  clearLocalDatabase: () => Promise<void>;
  commitSyncedSnapshotIfUnchanged: (
    expectedEpoch: number,
    next: DomainSnapshot
  ) => Promise<boolean>;
  updateSettings: (
    mutator: (current: TrackerSettings) => Partial<TrackerSettings>
  ) => Promise<TrackerSettings>;
  toggleCheckin: (
    habitId: string,
    dayIndex: number,
    nextDone: boolean,
    nextValue?: number
  ) => Promise<void>;
  setCheckinValue: (habitId: string, dayIndex: number, rawValue: number) => Promise<void>;
  incrementCheckinValue: (habitId: string, dayIndex: number, delta: number) => Promise<void>;
  saveNote: (habitId: string, dayIndex: number, text: string) => Promise<void>;
  saveHabit: (
    data: {
      name: string;
      color: string;
      badge?: HabitBadge | null;
      weekdays: number;
      weeklyTarget?: number | null;
      dailyTarget?: number | null;
      unit?: string | null;
      reminderSlotIds?: string[];
      startDay: number;
      scheduleApplyScope?: ScheduleApplyScope;
      scheduleEffectiveFromDay?: number;
    },
    habitId?: string | null
  ) => Promise<Habit>;
  toggleArchiveHabit: (habit: Habit) => Promise<void>;
  saveTask: (
    data: {
      title: string;
      note: string;
      dueDay: number | null;
      repeatable?: boolean;
      reminderSlotIds?: string[];
      status?: TaskStatus;
    },
    taskId?: string | null
  ) => Promise<Task>;
  quickAddTask: (title: string, dueDay: number | null, repeatable?: boolean) => Promise<void>;
  scheduleTaskForDay: (task: Task, dueDay: number | null) => Promise<void>;
  toggleTaskDone: (task: Task) => Promise<ToggleTaskDoneResult>;
  deleteTask: (taskId: string) => Promise<void>;
  createReminderSlot: (input: { label: string; time: string }) => Promise<ReminderSlot>;
  updateReminderSlot: (id: string, patch: { label?: string; time?: string }) => Promise<void>;
  deleteReminderSlot: (id: string) => Promise<void>;
  exportBackup: () => Promise<{ filename: string; bytes: Uint8Array }>;
  importBackup: (fileBytes: Uint8Array) => Promise<ImportBackupCounts>;
}

export function createDomainSlice(deps: DomainSliceDeps): DomainSlice {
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

  const enqueueDbWrite = <T>(label: string, task: () => Promise<T>): Promise<T> => {
    const enqueuedAt = RuntimeProfiler.enabled ? performance.now() : 0;
    const exec = (): Promise<T> => {
      if (!RuntimeProfiler.enabled) {
        return task();
      }
      const startMs = performance.now();
      RuntimeProfiler.record(`queue.${label}`, startMs - enqueuedAt);
      return task().finally(() => {
        RuntimeProfiler.record(`write.${label}`, performance.now() - startMs);
      });
    };
    const run = dbWriteChain.then(exec, exec);
    dbWriteChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const applyFullSnapshot = (data: DomainSnapshot): void => {
    untrack(() => {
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
    untrack(() => {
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
    });
  };

  const flushPendingWrites = async (): Promise<void> => {
    let pending: Promise<void> | null = null;
    while (pending !== dbWriteChain) {
      pending = dbWriteChain;
      await pending;
    }
  };

  const reloadFromDb = async (): Promise<void> => {
    await flushPendingWrites();
    const data = await deps.db.getAllSnapshot();
    applyFullSnapshot(data);
    setDbReady(true);
    deps.onSnapshotReloaded(untrack(snapshot));
  };

  const initializeFromDb = async (): Promise<void> => {
    await enqueueDbWrite('initializeFromDb', async () => {
      mutationEpoch += 1;
      const data = await deps.db.getAllSnapshot();
      applyFullSnapshot(data);
      setDbReady(true);
      deps.onSnapshotReloaded(untrack(snapshot));
    });
  };

  const readSnapshotWithEpoch = (): Promise<{ snapshot: DomainSnapshot; epoch: number }> => {
    return enqueueDbWrite('readSnapshotWithEpoch', async () => {
      const data = await deps.db.getAllSnapshot();
      return { snapshot: data, epoch: mutationEpoch };
    });
  };

  const replaceSyncedSnapshot = async (next: DomainSnapshot): Promise<void> => {
    await enqueueDbWrite('replaceSnapshot', async () => {
      await deps.db.replaceSnapshot(next);
      mutationEpoch += 1;
      const reloaded = await deps.db.getAllSnapshot();
      applyFullSnapshot(reloaded);
      deps.onSnapshotReloaded(untrack(snapshot));
    });
  };

  const clearLocalDatabase = async (): Promise<void> => {
    await enqueueDbWrite('clearLocalDatabase', async () => {
      await deps.db.deleteAllData();
      mutationEpoch += 1;
      applyFullSnapshot({
        habits: [],
        checkins: [],
        notes: [],
        tasks: [],
      });
      deps.onSnapshotReloaded(untrack(snapshot));
    });
  };

  const commitSyncedSnapshotIfUnchanged = (
    expectedEpoch: number,
    next: DomainSnapshot
  ): Promise<boolean> => {
    return enqueueDbWrite('replaceSyncedSnapshot', async () => {
      if (mutationEpoch !== expectedEpoch) {
        return false;
      }
      await deps.db.replaceSnapshot(next);
      mutationEpoch += 1;
      const reloaded = await deps.db.getAllSnapshot();
      applyFullSnapshot(reloaded);
      deps.onSnapshotReloaded(untrack(snapshot));
      return true;
    });
  };

  const updateSettings = async (
    mutator: (current: TrackerSettings) => Partial<TrackerSettings>
  ): Promise<TrackerSettings> => {
    const previousSettings = untrack(() => store.settings);
    const currentSettings = normalizeTrackerSettings(previousSettings);
    const optimisticNext = normalizeTrackerSettings({
      ...currentSettings,
      ...mutator(currentSettings),
    });
    applySettingsInStore(optimisticNext);

    return enqueueDbWrite('updateSettings', async () => {
      try {
        const persisted = await deps.db.updateSettings(mutator);
        mutationEpoch += 1;
        applySettingsInStore(persisted);
        deps.onDomainMutated?.(
          'settings',
          untrack(() => store.habits)
        );
        return persisted;
      } catch (err) {
        try {
          const canonical = await deps.db.getSettings();
          applySettingsInStore(canonical ?? previousSettings);
        } catch {
          applySettingsInStore(previousSettings);
        }
        throw err;
      }
    });
  };

  const writeCheckinValue = async (
    habitId: string,
    dayIndex: number,
    rawValue: number
  ): Promise<void> => {
    const cleanVal = Number.isFinite(rawValue) ? Math.max(0, Math.round(rawValue * 100) / 100) : 0;
    const habit = untrack(() => store.habits.find((h) => h.id === habitId));
    const activeTarget = habit ? HabitSchedule.getAtDay(habit, dayIndex).dailyTarget : null;
    const done = activeTarget !== null ? cleanVal >= activeTarget : cleanVal > 0;
    const saved = await deps.db.upsertCheckin(
      habitId,
      dayIndex,
      done,
      cleanVal > 0 ? cleanVal : undefined
    );
    mutationEpoch += 1;
    upsertCheckinInStore(saved);
    deps.onDomainMutated?.(
      'checkins',
      untrack(() => store.habits)
    );
  };

  const toggleCheckin = async (
    habitId: string,
    dayIndex: number,
    nextDone: boolean,
    nextValue?: number
  ): Promise<void> => {
    return enqueueDbWrite('toggleCheckin', async () => {
      const habit = untrack(() => store.habits.find((h) => h.id === habitId));
      const activeTarget = habit ? HabitSchedule.getAtDay(habit, dayIndex).dailyTarget : null;

      let saved: HabitCheckin;
      if (activeTarget !== null) {
        if (nextValue !== undefined) {
          const cleanVal = Number.isFinite(nextValue)
            ? Math.max(0, Math.round(nextValue * 100) / 100)
            : 0;
          const resolvedDone = cleanVal >= activeTarget;
          saved = await deps.db.upsertCheckin(
            habitId,
            dayIndex,
            resolvedDone,
            cleanVal > 0 ? cleanVal : undefined
          );
        } else {
          saved = await deps.db.upsertCheckin(
            habitId,
            dayIndex,
            nextDone,
            nextDone ? activeTarget : undefined
          );
        }
      } else {
        saved = await deps.db.upsertCheckin(habitId, dayIndex, nextDone);
      }
      mutationEpoch += 1;
      upsertCheckinInStore(saved);
      deps.onDomainMutated?.(
        'checkins',
        untrack(() => store.habits)
      );
    });
  };

  const setCheckinValue = async (
    habitId: string,
    dayIndex: number,
    rawValue: number
  ): Promise<void> => {
    return enqueueDbWrite('setCheckinValue', async () => {
      await writeCheckinValue(habitId, dayIndex, rawValue);
    });
  };

  const incrementCheckinValue = async (
    habitId: string,
    dayIndex: number,
    delta: number
  ): Promise<void> => {
    return enqueueDbWrite('incrementCheckinValue', async () => {
      const habit = untrack(() => store.habits.find((h) => h.id === habitId));
      const existing = habitCheckinLists.get(habitId)?.find((c) => c.dayIndex === dayIndex);
      const currentVal = habit
        ? HabitSchedule.getCheckinValueForDay(habit, existing, dayIndex)
        : (existing?.value ?? 0);
      await writeCheckinValue(habitId, dayIndex, currentVal + delta);
    });
  };

  const saveNote = async (habitId: string, dayIndex: number, text: string): Promise<void> => {
    return enqueueDbWrite('saveNote', async () => {
      const saved = await deps.db.upsertNote(habitId, dayIndex, text);
      mutationEpoch += 1;
      upsertNoteInStore(saved);
      deps.onDomainMutated?.(
        'notes',
        untrack(() => store.habits)
      );
    });
  };

  const saveHabit = async (
    data: {
      name: string;
      color: string;
      badge?: HabitBadge | null;
      weekdays: number;
      weeklyTarget?: number | null;
      dailyTarget?: number | null;
      unit?: string | null;
      reminderSlotIds?: string[];
      startDay: number;
      scheduleApplyScope?: ScheduleApplyScope;
      scheduleEffectiveFromDay?: number;
    },
    habitId: string | null = null
  ): Promise<Habit> => {
    return enqueueDbWrite('saveHabit', async () => {
      const saved =
        habitId !== null
          ? await deps.db.updateHabit(habitId, data)
          : await deps.db.createHabit(data);
      mutationEpoch += 1;
      upsertHabitInStore(saved);
      deps.onDomainMutated?.(
        'habits',
        untrack(() => store.habits)
      );
      return saved;
    });
  };

  const toggleArchiveHabit = async (habit: Habit): Promise<void> => {
    return enqueueDbWrite('toggleArchiveHabit', async () => {
      const current = untrack(() => store.habits.find((h) => h.id === habit.id)) ?? habit;
      const saved = await deps.db.setHabitArchived(habit.id, current.archivedAt === null);
      mutationEpoch += 1;
      upsertHabitInStore(saved);
      deps.onDomainMutated?.(
        'habits',
        untrack(() => store.habits)
      );
    });
  };

  const saveTask = async (
    data: {
      title: string;
      note: string;
      dueDay: number | null;
      repeatable?: boolean;
      reminderSlotIds?: string[];
      status?: TaskStatus;
    },
    taskId: string | null = null
  ): Promise<Task> => {
    const todayDay = untrack(deps.getTodayDay);
    return enqueueDbWrite('saveTask', async () => {
      const target =
        taskId !== null ? untrack(() => store.tasks.find((t) => t.id === taskId)) : undefined;
      const saved =
        taskId !== null
          ? await deps.db.updateTask(taskId, {
              title: data.title,
              note: data.note,
              dueDay: data.dueDay,
              repeatable: data.repeatable,
              reminderSlotIds: data.reminderSlotIds,
              status: data.status ?? (target ? TodayBoard.getStatus(target) : 'open'),
              completedDay:
                (data.status ?? (target ? TodayBoard.getStatus(target) : 'open')) === 'done'
                  ? !target || TodayBoard.getStatus(target) !== 'done'
                    ? todayDay
                    : target.completedDay
                  : null,
            })
          : await deps.db.createTask(data);
      mutationEpoch += 1;
      upsertTaskInStore(saved);
      deps.onDomainMutated?.(
        'tasks',
        untrack(() => store.habits)
      );
      return saved;
    });
  };

  const quickAddTask = async (
    title: string,
    dueDay: number | null,
    repeatable: boolean = false
  ): Promise<void> => {
    return enqueueDbWrite('quickAddTask', async () => {
      const saved = await deps.db.createTask({ title, note: '', dueDay, repeatable });
      mutationEpoch += 1;
      upsertTaskInStore(saved);
      deps.onDomainMutated?.(
        'tasks',
        untrack(() => store.habits)
      );
    });
  };

  const scheduleTaskForDay = async (task: Task, dueDay: number | null): Promise<void> => {
    return enqueueDbWrite('scheduleTaskForDay', async () => {
      const saved = await deps.db.updateTask(task.id, { dueDay });
      mutationEpoch += 1;
      upsertTaskInStore(saved);
      deps.onDomainMutated?.(
        'tasks',
        untrack(() => store.habits)
      );
    });
  };

  const toggleTaskDone = async (task: Task): Promise<ToggleTaskDoneResult> => {
    const todayDay = untrack(deps.getTodayDay);
    let savedTask: Task = task;
    let markedDone = false;

    await enqueueDbWrite('toggleTaskDone', async () => {
      const current = untrack(() => store.tasks.find((t) => t.id === task.id)) ?? task;
      const nextDone = TodayBoard.getStatus(current) !== 'done';
      markedDone = nextDone;
      savedTask = await deps.db.updateTask(current.id, {
        status: nextDone ? 'done' : 'open',
        done: nextDone,
        completedDay: nextDone ? todayDay : null,
      });
      mutationEpoch += 1;
      upsertTaskInStore(savedTask);
      deps.onDomainMutated?.(
        'tasks',
        untrack(() => store.habits)
      );
    });

    return { savedTask, markedDone };
  };

  const deleteTask = async (taskId: string): Promise<void> => {
    return enqueueDbWrite('deleteTask', async () => {
      const deleted = await deps.db.deleteTask(taskId);
      if (deleted) {
        mutationEpoch += 1;
        upsertTaskInStore(deleted);
        deps.onDomainMutated?.(
          'tasks',
          untrack(() => store.habits)
        );
      }
    });
  };

  const createReminderSlot = async (input: {
    label: string;
    time: string;
  }): Promise<ReminderSlot> => {
    return enqueueDbWrite('createReminderSlot', async () => {
      const slot = await deps.db.createReminderSlot(input);
      mutationEpoch += 1;
      upsertReminderSlotInStore(slot);
      deps.onDomainMutated?.(
        'slots',
        untrack(() => store.habits)
      );
      return slot;
    });
  };

  const updateReminderSlot = async (
    id: string,
    patch: { label?: string; time?: string }
  ): Promise<void> => {
    return enqueueDbWrite('updateReminderSlot', async () => {
      const updated = await deps.db.updateReminderSlot(id, patch);
      mutationEpoch += 1;
      upsertReminderSlotInStore(updated);
      deps.onDomainMutated?.(
        'slots',
        untrack(() => store.habits)
      );
    });
  };

  const deleteReminderSlot = async (id: string): Promise<void> => {
    return enqueueDbWrite('deleteReminderSlot', async () => {
      const result = await deps.db.deleteReminderSlot(id);
      mutationEpoch += 1;
      batch(() => {
        if (result.deletedSlot) {
          upsertReminderSlotInStore(result.deletedSlot);
        }
        for (const h of result.updatedHabits) {
          upsertHabitInStore(h);
        }
        for (const t of result.updatedTasks) {
          upsertTaskInStore(t);
        }
        if (result.updatedSettings) {
          applySettingsInStore(result.updatedSettings);
        }
      });
      deps.onDomainMutated?.(
        'slots',
        untrack(() => store.habits)
      );
    });
  };

  const exportBackup = async (): Promise<{ filename: string; bytes: Uint8Array }> => {
    await flushPendingWrites();
    const currentSnapshot = await deps.db.getAllSnapshot();
    const bytes = BackupService.exportBytes(currentSnapshot);
    const filename = BackupService.buildFilename(deps.getTodayDay());
    return { filename, bytes };
  };

  const importBackup = async (fileBytes: Uint8Array): Promise<ImportBackupCounts> => {
    let importedHabits = 0;
    let importedTasks = 0;
    await enqueueDbWrite('importBackup', async () => {
      const currentSnapshot = await deps.db.getAllSnapshot();
      const { mergedSnapshot, importedCounts } = BackupService.importBytes(
        currentSnapshot,
        fileBytes
      );
      importedHabits = importedCounts.habits;
      importedTasks = importedCounts.tasks;
      await deps.db.replaceSnapshot(mergedSnapshot);
      mutationEpoch += 1;
      const reloaded = await deps.db.getAllSnapshot();
      applyFullSnapshot(reloaded);
      deps.onSnapshotReloaded(untrack(snapshot));
    });
    deps.onBackupImported();
    return { importedHabits, importedTasks };
  };

  return {
    snapshot,
    habits,
    checkins,
    notes,
    tasks,
    reminderSlots,
    getHabitCheckins,
    dbReady,
    setDbReady,
    reloadFromDb,
    initializeFromDb,
    flushPendingWrites,
    getMutationEpoch,
    readSnapshotWithEpoch,
    replaceSyncedSnapshot,
    clearLocalDatabase,
    commitSyncedSnapshotIfUnchanged,
    updateSettings,
    toggleCheckin,
    setCheckinValue,
    incrementCheckinValue,
    saveNote,
    saveHabit,
    toggleArchiveHabit,
    saveTask,
    quickAddTask,
    scheduleTaskForDay,
    toggleTaskDone,
    deleteTask,
    createReminderSlot,
    updateReminderSlot,
    deleteReminderSlot,
    exportBackup,
    importBackup,
  };
}
