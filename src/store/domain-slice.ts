import { Accessor, Setter, batch, untrack } from 'solid-js';
import { HabitDatabase } from '../db/habit-database';
import { buildBackupFilename, exportBackupBytes, importBackupBytes } from '../sync/backup-service';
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
} from '../types/domain';
import { normalizeTrackerSettings } from '../utils/domain-normalizers';
import { getHabitCheckinValueForDay, getHabitScheduleAtDay } from '../utils/habit-schedule';
import { getTaskStatus } from '../utils/today-board';
import { createDomainStoreState } from './domain-store-state';

export type DomainMutationKind = 'habits' | 'checkins' | 'notes' | 'tasks' | 'slots' | 'settings';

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
  const state = createDomainStoreState();
  const {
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
  } = state;

  const notifyMutated = (kind: DomainMutationKind): void => {
    deps.onDomainMutated?.(
      kind,
      untrack(() => store.habits)
    );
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
      bumpMutationEpoch();
      const data = await deps.db.getAllSnapshot();
      applyFullSnapshot(data);
      setDbReady(true);
      deps.onSnapshotReloaded(untrack(snapshot));
    });
  };

  const readSnapshotWithEpoch = (): Promise<{ snapshot: DomainSnapshot; epoch: number }> => {
    return enqueueDbWrite('readSnapshotWithEpoch', async () => {
      const data = await deps.db.getAllSnapshot();
      return { snapshot: data, epoch: getMutationEpoch() };
    });
  };

  const replaceSyncedSnapshot = async (next: DomainSnapshot): Promise<void> => {
    await enqueueDbWrite('replaceSnapshot', async () => {
      await deps.db.replaceSnapshot(next);
      bumpMutationEpoch();
      const reloaded = await deps.db.getAllSnapshot();
      applyFullSnapshot(reloaded);
      deps.onSnapshotReloaded(untrack(snapshot));
    });
  };

  const clearLocalDatabase = async (): Promise<void> => {
    await enqueueDbWrite('clearLocalDatabase', async () => {
      await deps.db.deleteAllData();
      bumpMutationEpoch();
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
      if (getMutationEpoch() !== expectedEpoch) {
        return false;
      }
      await deps.db.replaceSnapshot(next);
      bumpMutationEpoch();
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
        bumpMutationEpoch();
        applySettingsInStore(persisted);
        notifyMutated('settings');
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
    const activeTarget = habit ? getHabitScheduleAtDay(habit, dayIndex).dailyTarget : null;
    const done = activeTarget !== null ? cleanVal >= activeTarget : cleanVal > 0;
    const saved = await deps.db.upsertCheckin(
      habitId,
      dayIndex,
      done,
      cleanVal > 0 ? cleanVal : undefined
    );
    bumpMutationEpoch();
    upsertCheckinInStore(saved);
    notifyMutated('checkins');
  };

  const toggleCheckin = async (
    habitId: string,
    dayIndex: number,
    nextDone: boolean,
    nextValue?: number
  ): Promise<void> => {
    return enqueueDbWrite('toggleCheckin', async () => {
      const habit = untrack(() => store.habits.find((h) => h.id === habitId));
      const activeTarget = habit ? getHabitScheduleAtDay(habit, dayIndex).dailyTarget : null;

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
      bumpMutationEpoch();
      upsertCheckinInStore(saved);
      notifyMutated('checkins');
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
      const existing = getCachedHabitCheckin(habitId, dayIndex);
      const currentVal = habit
        ? getHabitCheckinValueForDay(habit, existing, dayIndex)
        : (existing?.value ?? 0);
      await writeCheckinValue(habitId, dayIndex, currentVal + delta);
    });
  };

  const saveNote = async (habitId: string, dayIndex: number, text: string): Promise<void> => {
    return enqueueDbWrite('saveNote', async () => {
      const saved = await deps.db.upsertNote(habitId, dayIndex, text);
      bumpMutationEpoch();
      upsertNoteInStore(saved);
      notifyMutated('notes');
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
      bumpMutationEpoch();
      upsertHabitInStore(saved);
      notifyMutated('habits');
      return saved;
    });
  };

  const toggleArchiveHabit = async (habit: Habit): Promise<void> => {
    return enqueueDbWrite('toggleArchiveHabit', async () => {
      const current = untrack(() => store.habits.find((h) => h.id === habit.id)) ?? habit;
      const saved = await deps.db.setHabitArchived(habit.id, current.archivedAt === null);
      bumpMutationEpoch();
      upsertHabitInStore(saved);
      notifyMutated('habits');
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
              status: data.status ?? (target ? getTaskStatus(target) : 'open'),
              completedDay:
                (data.status ?? (target ? getTaskStatus(target) : 'open')) === 'done'
                  ? !target || getTaskStatus(target) !== 'done'
                    ? todayDay
                    : target.completedDay
                  : null,
            })
          : await deps.db.createTask(data);
      bumpMutationEpoch();
      upsertTaskInStore(saved);
      notifyMutated('tasks');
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
      bumpMutationEpoch();
      upsertTaskInStore(saved);
      notifyMutated('tasks');
    });
  };

  const scheduleTaskForDay = async (task: Task, dueDay: number | null): Promise<void> => {
    return enqueueDbWrite('scheduleTaskForDay', async () => {
      const saved = await deps.db.updateTask(task.id, { dueDay });
      bumpMutationEpoch();
      upsertTaskInStore(saved);
      notifyMutated('tasks');
    });
  };

  const toggleTaskDone = async (task: Task): Promise<ToggleTaskDoneResult> => {
    const todayDay = untrack(deps.getTodayDay);
    let savedTask: Task = task;
    let markedDone = false;

    await enqueueDbWrite('toggleTaskDone', async () => {
      const current = untrack(() => store.tasks.find((t) => t.id === task.id)) ?? task;
      const nextDone = getTaskStatus(current) !== 'done';
      markedDone = nextDone;
      savedTask = await deps.db.updateTask(current.id, {
        status: nextDone ? 'done' : 'open',
        done: nextDone,
        completedDay: nextDone ? todayDay : null,
      });
      bumpMutationEpoch();
      upsertTaskInStore(savedTask);
      notifyMutated('tasks');
    });

    return { savedTask, markedDone };
  };

  const deleteTask = async (taskId: string): Promise<void> => {
    return enqueueDbWrite('deleteTask', async () => {
      const deleted = await deps.db.deleteTask(taskId);
      if (deleted) {
        bumpMutationEpoch();
        upsertTaskInStore(deleted);
        notifyMutated('tasks');
      }
    });
  };

  const createReminderSlot = async (input: {
    label: string;
    time: string;
  }): Promise<ReminderSlot> => {
    return enqueueDbWrite('createReminderSlot', async () => {
      const slot = await deps.db.createReminderSlot(input);
      bumpMutationEpoch();
      upsertReminderSlotInStore(slot);
      notifyMutated('slots');
      return slot;
    });
  };

  const updateReminderSlot = async (
    id: string,
    patch: { label?: string; time?: string }
  ): Promise<void> => {
    return enqueueDbWrite('updateReminderSlot', async () => {
      const updated = await deps.db.updateReminderSlot(id, patch);
      bumpMutationEpoch();
      upsertReminderSlotInStore(updated);
      notifyMutated('slots');
    });
  };

  const deleteReminderSlot = async (id: string): Promise<void> => {
    return enqueueDbWrite('deleteReminderSlot', async () => {
      const result = await deps.db.deleteReminderSlot(id);
      bumpMutationEpoch();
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
      });
      notifyMutated('slots');
    });
  };

  const exportBackup = async (): Promise<{ filename: string; bytes: Uint8Array }> => {
    await flushPendingWrites();
    const currentSnapshot = await deps.db.getAllSnapshot();
    const bytes = exportBackupBytes(currentSnapshot);
    const filename = buildBackupFilename(deps.getTodayDay());
    return { filename, bytes };
  };

  const importBackup = async (fileBytes: Uint8Array): Promise<ImportBackupCounts> => {
    let importedHabits = 0;
    let importedTasks = 0;
    await enqueueDbWrite('importBackup', async () => {
      const currentSnapshot = await deps.db.getAllSnapshot();
      const { mergedSnapshot, importedCounts } = importBackupBytes(currentSnapshot, fileBytes);
      importedHabits = importedCounts.habits;
      importedTasks = importedCounts.tasks;
      await deps.db.replaceSnapshot(mergedSnapshot);
      bumpMutationEpoch();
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
