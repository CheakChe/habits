import {
  DEFAULT_TRACKER_SETTINGS,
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
  generateEntityUuid,
  hasMeaningfulTrackerSettings,
  normalizeCheckinValue,
  normalizeDailyTarget,
  normalizeHabitAppearance,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
  normalizeTrackerSettings,
  normalizeWeeklyTarget,
} from '../types/domain';
import { CivilCalendar } from '../utils/civil-calendar';
import { HabitSchedule } from '../utils/habit-schedule';
import { RuntimeProfiler } from '../utils/profiler';

const DB_NAME = 'habits_tracker_db';
const DB_VERSION = 5;
const SETTINGS_RECORD_ID = 'app';

type StoredSettingsRecord = TrackerSettings & { id: string };

export interface CreateHabitInput {
  name: string;
  color: string;
  badge?: HabitBadge | null;
  weekdays: number;
  weeklyTarget?: number | null;
  dailyTarget?: number | null;
  unit?: string | null;
  reminderSlotIds?: string[];
  startDay: number;
}

export interface UpdateHabitPatch {
  name?: string;
  color?: string;
  badge?: HabitBadge | null;
  weekdays?: number;
  weeklyTarget?: number | null;
  dailyTarget?: number | null;
  unit?: string | null;
  reminderSlotIds?: string[];
  startDay?: number;
  scheduleApplyScope?: ScheduleApplyScope;
  scheduleEffectiveFromDay?: number;
}

export interface CreateReminderSlotInput {
  id?: string;
  label: string;
  time: string;
}

export interface UpdateReminderSlotPatch {
  label?: string;
  time?: string;
}

export interface CreateTaskInput {
  title: string;
  note: string;
  dueDay: number | null;
  repeatable?: boolean;
  reminderSlotIds?: string[];
}

export interface UpdateTaskPatch {
  title?: string;
  note?: string;
  dueDay?: number | null;
  done?: boolean;
  status?: TaskStatus;
  completedDay?: number | null;
  repeatable?: boolean;
  reminderSlotIds?: string[];
}

export interface DeleteReminderSlotResult {
  deletedSlot: ReminderSlot | null;
  updatedHabits: Habit[];
  updatedTasks: Task[];
  updatedSettings: TrackerSettings | null;
}

function normalizeHabitRecord(habit: Habit): Habit {
  const norm = HabitSchedule.normalizeHistory(
    habit.startDay,
    habit.weekdays,
    habit.weeklyTarget,
    habit.scheduleHistory,
    habit.dailyTarget
  );
  const appearance = normalizeHabitAppearance(habit.color, habit.badge);
  const {
    scheduleHistory: _ignored,
    dailyTarget: _ignoredDt,
    unit: _ignoredUnit,
    reminderSlotIds: _ignoredSlots,
    badge: _ignoredBadge,
    ...rest
  } = habit;
  const cleaned: Habit = {
    ...rest,
    color: appearance.color,
    weekdays: norm.weekdays,
    weeklyTarget: norm.weeklyTarget,
  };
  if (appearance.badge) {
    cleaned.badge = appearance.badge;
  }
  if (norm.dailyTarget !== null) {
    cleaned.dailyTarget = norm.dailyTarget;
  }
  const hasAnyTarget =
    norm.dailyTarget !== null ||
    (norm.scheduleHistory?.some((entry) => normalizeDailyTarget(entry.dailyTarget) !== null) ??
      false);
  const cleanUnit = normalizeHabitUnit(habit.unit);
  if (hasAnyTarget && cleanUnit !== null) {
    cleaned.unit = cleanUnit;
  }
  if (norm.scheduleHistory && norm.scheduleHistory.length > 1) {
    cleaned.scheduleHistory = norm.scheduleHistory;
  }
  const cleanSlotIds = normalizeReminderSlotIds(habit.reminderSlotIds);
  if (cleanSlotIds.length > 0) {
    cleaned.reminderSlotIds = cleanSlotIds;
  }
  return cleaned;
}

function normalizeReminderSlotRecord(slot: ReminderSlot): ReminderSlot {
  return {
    id: slot.id.trim(),
    label: normalizeReminderSlotLabel(slot.label),
    time: normalizeReminderSlotTime(slot.time),
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
    deletedAt: slot.deletedAt ?? null,
  };
}

function normalizeCheckinRecord(checkin: HabitCheckin): HabitCheckin {
  const cleanValue = normalizeCheckinValue(checkin.value);
  const { value: _ignored, ...rest } = checkin;
  return cleanValue !== undefined ? { ...rest, value: cleanValue } : rest;
}

function normalizeTaskStatus(task: Pick<Task, 'done'> & { status?: TaskStatus }): TaskStatus {
  if (
    task.status === 'open' ||
    task.status === 'done' ||
    task.status === 'not_done' ||
    task.status === 'archived'
  ) {
    return task.status;
  }
  return task.done ? 'done' : 'open';
}

function normalizeTaskRecord(task: Task): Task {
  const status = normalizeTaskStatus(task);
  const done = status === 'done';
  const cleanSlotIds = normalizeReminderSlotIds(task.reminderSlotIds);
  const { reminderSlotIds: _ignoredSlotIds, ...rest } = task;
  const cleaned: Task = {
    ...rest,
    done,
    status,
    completedDay:
      task.completedDay !== undefined
        ? done
          ? task.completedDay
          : null
        : done
          ? CivilCalendar.fromTimestamp(task.updatedAt)
          : null,
    repeatable: Boolean(task.repeatable),
    deletedAt: task.deletedAt ?? null,
  };
  if (cleanSlotIds.length > 0) {
    cleaned.reminderSlotIds = cleanSlotIds;
  }
  return cleaned;
}

export class HabitDatabase {
  private dbPromise: Promise<IDBDatabase> | null = null;

  public open(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains('habits')) {
          db.createObjectStore('habits', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('checkins')) {
          const checkins = db.createObjectStore('checkins', {
            keyPath: ['habitId', 'dayIndex'],
          });
          checkins.createIndex('by_habit', 'habitId', { unique: false });
          checkins.createIndex('by_day', 'dayIndex', { unique: false });
        }

        if (!db.objectStoreNames.contains('notes')) {
          const notes = db.createObjectStore('notes', {
            keyPath: ['habitId', 'dayIndex'],
          });
          notes.createIndex('by_habit', 'habitId', { unique: false });
          notes.createIndex('by_day', 'dayIndex', { unique: false });
        }

        if (!db.objectStoreNames.contains('tasks')) {
          db.createObjectStore('tasks', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('reminderSlots')) {
          db.createObjectStore('reminderSlots', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error('Failed to open IndexedDB'));
      };
    });

    return this.dbPromise;
  }

  private promisifyRequest<T>(request: IDBRequest): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
  }

  private promisifyTx(tx: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  public async getAllSnapshot(): Promise<DomainSnapshot> {
    const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
    const db = await this.open();
    const tx = db.transaction(
      ['habits', 'checkins', 'notes', 'tasks', 'reminderSlots', 'settings'],
      'readonly'
    );

    const [habits, checkins, notes, tasks, reminderSlots, rawSettings] = await Promise.all([
      this.promisifyRequest<Habit[]>(tx.objectStore('habits').getAll()),
      this.promisifyRequest<HabitCheckin[]>(tx.objectStore('checkins').getAll()),
      this.promisifyRequest<HabitNote[]>(tx.objectStore('notes').getAll()),
      this.promisifyRequest<Task[]>(tx.objectStore('tasks').getAll()),
      this.promisifyRequest<ReminderSlot[]>(tx.objectStore('reminderSlots').getAll()),
      this.promisifyRequest<StoredSettingsRecord | undefined>(
        tx.objectStore('settings').get(SETTINGS_RECORD_ID)
      ),
    ]);

    const sortedSlots = reminderSlots
      .map((s) => normalizeReminderSlotRecord(s))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

    const settings =
      rawSettings && hasMeaningfulTrackerSettings(rawSettings)
        ? normalizeTrackerSettings(rawSettings)
        : undefined;

    const result: DomainSnapshot = {
      habits: habits.map((h) => normalizeHabitRecord(h)).sort(compareByCreatedAtAndId),
      checkins: checkins.map((c) => normalizeCheckinRecord(c)).sort(compareByHabitIdAndDay),
      notes: notes.sort(compareByHabitIdAndDay),
      tasks: tasks.map((t) => normalizeTaskRecord(t)).sort(compareByCreatedAtAndId),
      ...(sortedSlots.length > 0 ? { reminderSlots: sortedSlots } : {}),
      ...(settings ? { settings } : {}),
    };
    if (RuntimeProfiler.enabled) {
      RuntimeProfiler.record('db.getAllSnapshot', performance.now() - startMs);
    }
    return result;
  }

  public async getSettings(): Promise<TrackerSettings | null> {
    const db = await this.open();
    const tx = db.transaction('settings', 'readonly');
    const raw = await this.promisifyRequest<StoredSettingsRecord | undefined>(
      tx.objectStore('settings').get(SETTINGS_RECORD_ID)
    );
    return raw ? normalizeTrackerSettings(raw) : null;
  }

  public async updateSettings(
    mutator: (current: TrackerSettings) => Partial<TrackerSettings>
  ): Promise<TrackerSettings> {
    const db = await this.open();
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const existing = await this.promisifyRequest<StoredSettingsRecord | undefined>(
      store.get(SETTINGS_RECORD_ID)
    );
    const current = existing ? normalizeTrackerSettings(existing) : { ...DEFAULT_TRACKER_SETTINGS };
    const patch = mutator(current);
    const next = normalizeTrackerSettings({ ...current, ...patch });
    store.put({ id: SETTINGS_RECORD_ID, ...next });
    await this.promisifyTx(tx);
    return next;
  }

  private nextTimestamp(previousUpdatedAt?: number): number {
    const now = Date.now();
    if (previousUpdatedAt === undefined) return now;
    return Math.max(now, previousUpdatedAt + 1);
  }

  public async replaceSnapshot(snapshot: DomainSnapshot): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(
      ['habits', 'checkins', 'notes', 'tasks', 'reminderSlots', 'settings'],
      'readwrite'
    );

    const habitsStore = tx.objectStore('habits');
    const checkinsStore = tx.objectStore('checkins');
    const notesStore = tx.objectStore('notes');
    const tasksStore = tx.objectStore('tasks');
    const slotsStore = tx.objectStore('reminderSlots');
    const settingsStore = tx.objectStore('settings');

    habitsStore.clear();
    checkinsStore.clear();
    notesStore.clear();
    tasksStore.clear();
    slotsStore.clear();
    settingsStore.clear();

    for (const habit of snapshot.habits) {
      habitsStore.put(normalizeHabitRecord(habit));
    }
    for (const checkin of snapshot.checkins) {
      checkinsStore.put(normalizeCheckinRecord(checkin));
    }
    for (const note of snapshot.notes) {
      notesStore.put(note);
    }
    for (const task of snapshot.tasks) {
      tasksStore.put(normalizeTaskRecord(task));
    }
    for (const slot of snapshot.reminderSlots ?? []) {
      slotsStore.put(normalizeReminderSlotRecord(slot));
    }
    if (snapshot.settings && hasMeaningfulTrackerSettings(snapshot.settings)) {
      settingsStore.put({
        id: SETTINGS_RECORD_ID,
        ...normalizeTrackerSettings(snapshot.settings),
      });
    }

    await this.promisifyTx(tx);
  }

  public async deleteAllData(): Promise<void> {
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        if (typeof db.close === 'function') {
          db.close();
        }
      } catch {
        // ignore if opening previously failed
      } finally {
        this.dbPromise = null;
      }
    }

    if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
      const deleted = await new Promise<boolean>((resolve, reject) => {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error ?? new Error('Failed to delete IndexedDB'));
        req.onblocked = () => resolve(false);
      });
      if (deleted) {
        return;
      }
    }

    await this.replaceSnapshot({
      habits: [],
      checkins: [],
      notes: [],
      tasks: [],
    });
  }

  public async createHabit(input: CreateHabitInput): Promise<Habit> {
    const db = await this.open();
    const now = this.nextTimestamp();
    const tx = db.transaction('habits', 'readwrite');
    const store = tx.objectStore('habits');
    const appearance = normalizeHabitAppearance(input.color, input.badge);
    const weeklyTarget = normalizeWeeklyTarget(input.weeklyTarget);
    const dailyTarget = normalizeDailyTarget(input.dailyTarget);
    const cleanUnit = dailyTarget !== null ? normalizeHabitUnit(input.unit) : null;
    const maskedWeekdays = input.weekdays & 0x7f;
    const cleanSlotIds = normalizeReminderSlotIds(input.reminderSlotIds);
    const record: Habit = {
      id: generateEntityUuid(),
      name: input.name.trim(),
      color: appearance.color,
      ...(appearance.badge ? { badge: appearance.badge } : {}),
      weekdays: weeklyTarget !== null && maskedWeekdays === 0 ? 0x7f : maskedWeekdays,
      weeklyTarget,
      startDay: input.startDay,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      ...(dailyTarget !== null ? { dailyTarget } : {}),
      ...(cleanUnit !== null ? { unit: cleanUnit } : {}),
      ...(cleanSlotIds.length > 0 ? { reminderSlotIds: cleanSlotIds } : {}),
    };
    store.add(record);
    await this.promisifyTx(tx);
    return record;
  }

  public async updateHabit(id: string, patch: UpdateHabitPatch): Promise<Habit> {
    const db = await this.open();
    const tx = db.transaction('habits', 'readwrite');
    const store = tx.objectStore('habits');
    const rawExisting = await this.promisifyRequest<Habit | undefined>(store.get(id));
    if (!rawExisting) {
      throw new Error(`Habit ${id} not found`);
    }
    const existing = normalizeHabitRecord(rawExisting);
    const nextStartDay = patch.startDay !== undefined ? patch.startDay : existing.startDay;
    const rawNextWt =
      patch.weeklyTarget !== undefined
        ? normalizeWeeklyTarget(patch.weeklyTarget)
        : normalizeWeeklyTarget(existing.weeklyTarget);
    const rawNextWd =
      patch.weekdays !== undefined ? patch.weekdays & 0x7f : existing.weekdays & 0x7f;
    const rawNextDt =
      patch.dailyTarget !== undefined
        ? normalizeDailyTarget(patch.dailyTarget)
        : normalizeDailyTarget(existing.dailyTarget);

    const scheduleResult = HabitSchedule.applyEdit({
      existing,
      nextWeekdays: rawNextWd,
      nextWeeklyTarget: rawNextWt,
      nextDailyTarget: rawNextDt,
      nextStartDay,
      scope: patch.scheduleApplyScope,
      effectiveFromDay: patch.scheduleEffectiveFromDay,
    });

    const hasAnyTarget =
      scheduleResult.dailyTarget !== null ||
      (scheduleResult.scheduleHistory?.some(
        (entry) => normalizeDailyTarget(entry.dailyTarget) !== null
      ) ??
        false);
    const candidateUnit =
      patch.unit !== undefined ? normalizeHabitUnit(patch.unit) : normalizeHabitUnit(existing.unit);
    const resolvedUnit = hasAnyTarget
      ? (candidateUnit ??
        (scheduleResult.dailyTarget === null ? normalizeHabitUnit(existing.unit) : null))
      : null;

    const resolvedSlotIds =
      patch.reminderSlotIds !== undefined
        ? normalizeReminderSlotIds(patch.reminderSlotIds)
        : normalizeReminderSlotIds(existing.reminderSlotIds);

    const nextAppearance = normalizeHabitAppearance(
      patch.color !== undefined ? patch.color : existing.color,
      patch.badge !== undefined ? patch.badge : existing.badge
    );

    const {
      scheduleHistory: _prevHistory,
      dailyTarget: _prevDt,
      unit: _prevUnit,
      reminderSlotIds: _prevSlotIds,
      badge: _prevBadge,
      ...existingWithoutExtras
    } = existing;
    const updated: Habit = {
      ...existingWithoutExtras,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      color: nextAppearance.color,
      weekdays: scheduleResult.weekdays,
      weeklyTarget: scheduleResult.weeklyTarget,
      startDay: nextStartDay,
      updatedAt: this.nextTimestamp(existing.updatedAt),
    };
    if (nextAppearance.badge) {
      updated.badge = nextAppearance.badge;
    }
    if (scheduleResult.dailyTarget !== null) {
      updated.dailyTarget = scheduleResult.dailyTarget;
    }
    if (resolvedUnit !== null) {
      updated.unit = resolvedUnit;
    }
    if (scheduleResult.scheduleHistory && scheduleResult.scheduleHistory.length > 1) {
      updated.scheduleHistory = scheduleResult.scheduleHistory;
    }
    if (resolvedSlotIds.length > 0) {
      updated.reminderSlotIds = resolvedSlotIds;
    }
    store.put(updated);
    await this.promisifyTx(tx);
    return updated;
  }

  public async setHabitArchived(id: string, archived: boolean): Promise<Habit> {
    const db = await this.open();
    const tx = db.transaction('habits', 'readwrite');
    const store = tx.objectStore('habits');
    const existing = await this.promisifyRequest<Habit | undefined>(store.get(id));
    if (!existing) {
      throw new Error(`Habit ${id} not found`);
    }
    const now = this.nextTimestamp(existing.updatedAt);
    const updated: Habit = {
      ...existing,
      archivedAt: archived ? now : null,
      updatedAt: now,
    };
    store.put(updated);
    await this.promisifyTx(tx);
    return updated;
  }

  public async upsertCheckin(
    habitId: string,
    dayIndex: number,
    done: boolean,
    value?: number
  ): Promise<HabitCheckin> {
    const db = await this.open();
    const tx = db.transaction('checkins', 'readwrite');
    const store = tx.objectStore('checkins');
    const existing = await this.promisifyRequest<HabitCheckin | undefined>(
      store.get([habitId, dayIndex])
    );
    const cleanValue = normalizeCheckinValue(value);
    const record: HabitCheckin = {
      habitId,
      dayIndex,
      done,
      ...(cleanValue !== undefined ? { value: cleanValue } : {}),
      updatedAt: this.nextTimestamp(existing?.updatedAt),
    };
    store.put(record);
    await this.promisifyTx(tx);
    return record;
  }

  public async upsertNote(habitId: string, dayIndex: number, text: string): Promise<HabitNote> {
    const db = await this.open();
    const tx = db.transaction('notes', 'readwrite');
    const store = tx.objectStore('notes');
    const existing = await this.promisifyRequest<HabitNote | undefined>(
      store.get([habitId, dayIndex])
    );
    const record: HabitNote = {
      habitId,
      dayIndex,
      text: text.trim(),
      updatedAt: this.nextTimestamp(existing?.updatedAt),
    };
    store.put(record);
    await this.promisifyTx(tx);
    return record;
  }

  public async createTask(input: CreateTaskInput): Promise<Task> {
    const db = await this.open();
    const now = this.nextTimestamp();
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');
    const cleanSlotIds = normalizeReminderSlotIds(input.reminderSlotIds);
    const record: Task = {
      id: generateEntityUuid(),
      title: input.title.trim(),
      note: input.note.trim(),
      dueDay: input.dueDay,
      done: false,
      status: 'open',
      completedDay: null,
      repeatable: Boolean(input.repeatable),
      ...(cleanSlotIds.length > 0 ? { reminderSlotIds: cleanSlotIds } : {}),
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    store.add(record);
    await this.promisifyTx(tx);
    return record;
  }

  public async updateTask(id: string, patch: UpdateTaskPatch): Promise<Task> {
    const db = await this.open();
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');
    const existing = await this.promisifyRequest<Task | undefined>(store.get(id));
    if (!existing) {
      throw new Error(`Task ${id} not found`);
    }
    const existingStatus = normalizeTaskStatus(existing);
    const existingCompletedDay =
      existing.completedDay !== undefined
        ? existing.completedDay
        : existingStatus === 'done'
          ? CivilCalendar.fromTimestamp(existing.updatedAt)
          : null;

    let nextStatus: TaskStatus;
    if (patch.status !== undefined) {
      nextStatus = patch.status;
    } else if (patch.done !== undefined) {
      nextStatus = patch.done ? 'done' : 'open';
    } else {
      nextStatus = existingStatus;
    }

    const nextDone = nextStatus === 'done';
    let nextCompletedDay: number | null;
    if (!nextDone) {
      nextCompletedDay = null;
    } else if (patch.completedDay !== undefined) {
      nextCompletedDay = patch.completedDay;
    } else if (existingStatus !== 'done') {
      nextCompletedDay = CivilCalendar.todayDayIndex();
    } else {
      nextCompletedDay = existingCompletedDay;
    }

    const resolvedSlotIds =
      patch.reminderSlotIds !== undefined
        ? normalizeReminderSlotIds(patch.reminderSlotIds)
        : normalizeReminderSlotIds(existing.reminderSlotIds);

    const { reminderSlotIds: _prevSlotIds, ...existingWithoutSlotIds } = existing;
    const updated: Task = {
      ...existingWithoutSlotIds,
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      note: patch.note !== undefined ? patch.note.trim() : existing.note,
      dueDay: patch.dueDay !== undefined ? patch.dueDay : existing.dueDay,
      done: nextDone,
      status: nextStatus,
      completedDay: nextCompletedDay,
      repeatable: patch.repeatable !== undefined ? patch.repeatable : Boolean(existing.repeatable),
      deletedAt: existing.deletedAt ?? null,
      updatedAt: this.nextTimestamp(existing.updatedAt),
    };
    if (resolvedSlotIds.length > 0) {
      updated.reminderSlotIds = resolvedSlotIds;
    }
    store.put(updated);
    await this.promisifyTx(tx);
    return updated;
  }

  public async deleteTask(id: string): Promise<Task | null> {
    const db = await this.open();
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');
    const existing = await this.promisifyRequest<Task | undefined>(store.get(id));
    if (!existing) {
      await this.promisifyTx(tx);
      return null;
    }
    const now = this.nextTimestamp(existing.updatedAt);
    const deleted: Task = normalizeTaskRecord({
      ...existing,
      completedDay:
        existing.completedDay !== undefined
          ? existing.completedDay
          : existing.done
            ? CivilCalendar.fromTimestamp(existing.updatedAt)
            : null,
      repeatable: Boolean(existing.repeatable),
      deletedAt: now,
      updatedAt: now,
    });
    store.put(deleted);
    await this.promisifyTx(tx);
    return deleted;
  }

  private generateSlotId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `slot_${crypto.randomUUID()}`;
    }
    return `slot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  public async createReminderSlot(input: CreateReminderSlotInput): Promise<ReminderSlot> {
    const db = await this.open();
    const now = this.nextTimestamp();
    const tx = db.transaction('reminderSlots', 'readwrite');
    const store = tx.objectStore('reminderSlots');
    const id = input.id && input.id.trim().length > 0 ? input.id.trim() : this.generateSlotId();
    const slot: ReminderSlot = {
      id,
      label: normalizeReminderSlotLabel(input.label),
      time: normalizeReminderSlotTime(input.time),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    store.put(slot);
    await this.promisifyTx(tx);
    return slot;
  }

  public async updateReminderSlot(
    id: string,
    patch: UpdateReminderSlotPatch
  ): Promise<ReminderSlot> {
    const db = await this.open();
    const tx = db.transaction('reminderSlots', 'readwrite');
    const store = tx.objectStore('reminderSlots');
    const existing = await this.promisifyRequest<ReminderSlot | undefined>(store.get(id));
    if (!existing) {
      throw new Error(`Reminder slot ${id} not found`);
    }
    const updated: ReminderSlot = {
      ...existing,
      label:
        patch.label !== undefined
          ? normalizeReminderSlotLabel(patch.label)
          : normalizeReminderSlotLabel(existing.label),
      time:
        patch.time !== undefined
          ? normalizeReminderSlotTime(patch.time)
          : normalizeReminderSlotTime(existing.time),
      updatedAt: this.nextTimestamp(existing.updatedAt),
    };
    store.put(updated);
    await this.promisifyTx(tx);
    return updated;
  }

  public async deleteReminderSlot(id: string): Promise<DeleteReminderSlotResult> {
    const db = await this.open();
    const tx = db.transaction(['reminderSlots', 'habits', 'tasks', 'settings'], 'readwrite');
    const slotsStore = tx.objectStore('reminderSlots');
    const habitsStore = tx.objectStore('habits');
    const tasksStore = tx.objectStore('tasks');
    const settingsStore = tx.objectStore('settings');
    const [existingSlot, allHabits, allTasks, existingSettings] = await Promise.all([
      this.promisifyRequest<ReminderSlot | undefined>(slotsStore.get(id)),
      this.promisifyRequest<Habit[]>(habitsStore.getAll()),
      this.promisifyRequest<Task[]>(tasksStore.getAll()),
      this.promisifyRequest<StoredSettingsRecord | undefined>(
        settingsStore.get(SETTINGS_RECORD_ID)
      ),
    ]);
    const now = this.nextTimestamp(existingSlot?.updatedAt);
    let deletedSlot: ReminderSlot | null = null;
    if (existingSlot) {
      deletedSlot = normalizeReminderSlotRecord({
        ...existingSlot,
        deletedAt: now,
        updatedAt: now,
      });
      slotsStore.put(deletedSlot);
    }
    let updatedSettings: TrackerSettings | null = null;
    if (existingSettings && existingSettings.taskReminderSlotId === id) {
      const normalizedSettings = normalizeTrackerSettings(existingSettings);
      updatedSettings = {
        ...normalizedSettings,
        taskReminderSlotId: null,
        remindersUpdatedAt: this.nextTimestamp(normalizedSettings.remindersUpdatedAt),
      };
      settingsStore.put({
        id: SETTINGS_RECORD_ID,
        ...updatedSettings,
      });
    }
    const updatedHabits: Habit[] = [];
    for (const habit of allHabits) {
      const currentIds = normalizeReminderSlotIds(habit.reminderSlotIds);
      if (currentIds.includes(id)) {
        const nextIds = currentIds.filter((slotId) => slotId !== id);
        const normalized = normalizeHabitRecord({
          ...habit,
          reminderSlotIds: nextIds,
          updatedAt: this.nextTimestamp(habit.updatedAt),
        });
        habitsStore.put(normalized);
        updatedHabits.push(normalized);
      }
    }
    const updatedTasks: Task[] = [];
    for (const task of allTasks) {
      const currentIds = normalizeReminderSlotIds(task.reminderSlotIds);
      if (currentIds.includes(id)) {
        const nextIds = currentIds.filter((slotId) => slotId !== id);
        const normalized = normalizeTaskRecord({
          ...task,
          reminderSlotIds: nextIds,
          updatedAt: this.nextTimestamp(task.updatedAt),
        });
        tasksStore.put(normalized);
        updatedTasks.push(normalized);
      }
    }
    await this.promisifyTx(tx);
    return { deletedSlot, updatedHabits, updatedTasks, updatedSettings };
  }
}
