import { Accessor, createMemo, untrack } from 'solid-js';
import { unwrap } from 'solid-js/store';
import {
  DomainSnapshot,
  Habit,
  HabitCheckin,
  HabitNote,
  ReminderSlot,
  Task,
  compareByCreatedAtAndId,
} from '../types/domain';
import { HabitSchedule } from '../utils/habit-schedule';
import { RuntimeProfiler } from '../utils/profiler';
import { ReminderPlanner } from '../utils/reminder-planner';
import { StreakCalculator } from '../utils/streak-calculator';
import { groupCheckinsByHabit } from '../utils/streaks/helpers';
import {
  TaskSortMode,
  TaskStatusBucket,
  TaskStatusFilterSelection,
  TodayBoard,
} from '../utils/today-board';
import { createLazyActiveMemo } from './lazy-memo';

export interface TodayHabitMetrics {
  metrics: ReturnType<typeof StreakCalculator.calculate>;
  weekly: ReturnType<typeof StreakCalculator.calculateWeeklyProgress>;
  flexStatus: ReturnType<typeof TodayBoard.getFlexibleWeekStatus>;
}

export interface TodayViewData {
  scheduledHabits: Habit[];
  partitionedTasks: ReturnType<typeof TodayBoard.getTodayAndOverdueTasks>;
  noDateTasks: Task[];
  checkinMap: Map<string, HabitCheckin>;
  noteMap: Map<string, string>;
  activeSlotMap: Map<string, ReminderSlot>;
  completedHabitsCount: number;
  habitMetricsMap: Map<string, TodayHabitMetrics>;
}

export interface HabitsHabitMetrics {
  metrics: ReturnType<typeof StreakCalculator.calculate>;
  weekly: ReturnType<typeof StreakCalculator.calculateWeeklyProgress>;
  activeSchedule: ReturnType<typeof HabitSchedule.getAtDay>;
}

export interface HabitsViewData {
  activeCount: number;
  archivedCount: number;
  activeSlotMap: Map<string, ReminderSlot>;
  habitMetricsMap: Map<string, HabitsHabitMetrics>;
}

export interface TasksViewData {
  visibleTasks: Task[];
  activeSlotMap: Map<string, ReminderSlot>;
  bucketCounts: Record<TaskStatusBucket, number>;
  baseFiltered: Task[];
}

export interface GranularBoardDeps {
  snapshot: Accessor<DomainSnapshot>;
  habits?: Accessor<Habit[]>;
  checkins?: Accessor<HabitCheckin[]>;
  notes?: Accessor<HabitNote[]>;
  tasks?: Accessor<Task[]>;
  reminderSlots?: Accessor<ReminderSlot[]>;
  getHabitCheckins?: (habitId: string) => HabitCheckin[];
}

function buildActiveSlotMap(slots: ReminderSlot[]): Map<string, ReminderSlot> {
  const map = new Map<string, ReminderSlot>();
  const active = ReminderPlanner.getActiveSlots({
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: slots,
  });
  for (const slot of active) {
    map.set(slot.id, slot);
  }
  return map;
}

function findCheckinForDay(
  habitCheckins: HabitCheckin[],
  dayIndex: number
): HabitCheckin | undefined {
  for (let i = habitCheckins.length - 1; i >= 0; i--) {
    const entry = habitCheckins[i];
    if (entry.dayIndex === dayIndex) return entry;
    if (entry.dayIndex < dayIndex) break;
  }
  for (let i = 0; i < habitCheckins.length; i++) {
    if (habitCheckins[i].dayIndex === dayIndex) return habitCheckins[i];
  }
  return undefined;
}

interface CachedTodayHabit {
  habit: Habit;
  habitUpdatedAt: number;
  habitCheckins: HabitCheckin[];
  todayDay: number;
  scheduled: boolean;
  checkinEntry: HabitCheckin | undefined;
  isDone: boolean;
  metrics: TodayHabitMetrics | null;
}

interface CachedTodayHabitsResult {
  scheduledHabits: Habit[];
  checkinMap: Map<string, HabitCheckin>;
  completedHabitsCount: number;
  habitMetricsMap: Map<string, TodayHabitMetrics>;
}

export function createTodayDataSelector(
  input: GranularBoardDeps & {
    isActive: Accessor<boolean>;
    todayDay: Accessor<number>;
  }
): Accessor<TodayViewData | null> {
  const getHabits = input.habits ?? (() => input.snapshot().habits);
  const getCheckins = input.checkins ?? (() => input.snapshot().checkins);
  const getNotes = input.notes ?? (() => input.snapshot().notes);
  const getTasks = input.tasks ?? (() => input.snapshot().tasks);
  const getSlots = input.reminderSlots ?? (() => input.snapshot().reminderSlots ?? []);

  const tasksVer = createMemo<number>((prev) => {
    getTasks();
    input.todayDay();
    return prev + 1;
  }, 0);

  const notesVer = createMemo<number>((prev) => {
    getNotes();
    input.todayDay();
    return prev + 1;
  }, 0);

  const slotsVer = createMemo<number>((prev) => {
    getSlots();
    return prev + 1;
  }, 0);

  const habitsVer = createMemo<number>((prev) => {
    const habits = getHabits();
    input.todayDay();
    if (input.getHabitCheckins) {
      for (const h of habits) {
        void input.getHabitCheckins(h.id);
      }
    } else {
      getCheckins();
    }
    return prev + 1;
  }, 0);

  let cachedTasksVer = -1;
  let cachedTasksResult: {
    partitionedTasks: ReturnType<typeof TodayBoard.getTodayAndOverdueTasks>;
    noDateTasks: Task[];
  } = {
    partitionedTasks: { overdue: [], dueToday: [] },
    noDateTasks: [],
  };

  let cachedNotesVer = -1;
  let cachedNotesResult = new Map<string, string>();

  let cachedSlotsVer = -1;
  let cachedSlotsResult = new Map<string, ReminderSlot>();

  let cachedHabitsVer = -1;
  const habitCache = new Map<string, CachedTodayHabit>();
  let cachedHabitsResult: CachedTodayHabitsResult = {
    scheduledHabits: [],
    checkinMap: new Map(),
    completedHabitsCount: 0,
    habitMetricsMap: new Map(),
  };

  return createLazyActiveMemo(
    input.isActive,
    () => {
      tasksVer();
      notesVer();
      slotsVer();
      habitsVer();
    },
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const todayDay = untrack(input.todayDay);

      const curTasksVer = untrack(tasksVer);
      if (curTasksVer !== cachedTasksVer) {
        const tasks = unwrap(untrack(getTasks));
        cachedTasksResult = {
          partitionedTasks: TodayBoard.getTodayAndOverdueTasks(tasks, todayDay),
          noDateTasks: TodayBoard.getNoDateTasks(tasks),
        };
        cachedTasksVer = curTasksVer;
      }

      const curNotesVer = untrack(notesVer);
      if (curNotesVer !== cachedNotesVer) {
        const notes = unwrap(untrack(getNotes));
        const noteMap = new Map<string, string>();
        for (const n of notes) {
          if (n.dayIndex === todayDay) {
            noteMap.set(n.habitId, n.text);
          }
        }
        cachedNotesResult = noteMap;
        cachedNotesVer = curNotesVer;
      }

      const curSlotsVer = untrack(slotsVer);
      if (curSlotsVer !== cachedSlotsVer) {
        cachedSlotsResult = buildActiveSlotMap(unwrap(untrack(getSlots)));
        cachedSlotsVer = curSlotsVer;
      }

      const curHabitsVer = untrack(habitsVer);
      if (curHabitsVer !== cachedHabitsVer) {
        const habits = unwrap(untrack(getHabits));
        const fallbackGrouped = input.getHabitCheckins
          ? null
          : groupCheckinsByHabit(unwrap(untrack(getCheckins)));

        const scheduledHabits: Habit[] = [];
        const checkinMap = new Map<string, HabitCheckin>();
        const habitMetricsMap = new Map<string, TodayHabitMetrics>();
        let completedHabitsCount = 0;

        const seenIds = new Set<string>();
        for (const habit of habits) {
          seenIds.add(habit.id);
          const habitCheckins = input.getHabitCheckins
            ? untrack(() => input.getHabitCheckins!(habit.id))
            : (fallbackGrouped!.get(habit.id) ?? []);

          const prev = habitCache.get(habit.id);
          let entry: CachedTodayHabit;
          if (
            prev &&
            prev.habit === habit &&
            prev.habitUpdatedAt === habit.updatedAt &&
            prev.habitCheckins === habitCheckins &&
            prev.todayDay === todayDay
          ) {
            entry = prev;
          } else {
            const checkinEntry = findCheckinForDay(habitCheckins, todayDay);
            const scheduled =
              TodayBoard.getScheduledHabits([habit], todayDay, habitCheckins).length > 0;
            const isDone = scheduled
              ? HabitSchedule.isCheckinDoneForDay(habit, checkinEntry, todayDay)
              : false;
            const metrics: TodayHabitMetrics | null = scheduled
              ? {
                  metrics: StreakCalculator.calculate(
                    habit,
                    habitCheckins,
                    todayDay - 29,
                    todayDay,
                    true
                  ),
                  weekly: StreakCalculator.calculateWeeklyProgress(habit, habitCheckins, todayDay),
                  flexStatus: TodayBoard.getFlexibleWeekStatus(habit, habitCheckins, todayDay),
                }
              : null;
            entry = {
              habit,
              habitUpdatedAt: habit.updatedAt,
              habitCheckins,
              todayDay,
              scheduled,
              checkinEntry,
              isDone,
              metrics,
            };
            habitCache.set(habit.id, entry);
          }

          if (entry.checkinEntry) {
            checkinMap.set(habit.id, entry.checkinEntry);
          }
          if (entry.scheduled && entry.metrics) {
            scheduledHabits.push(habit);
            habitMetricsMap.set(habit.id, entry.metrics);
            if (entry.isDone) {
              completedHabitsCount += 1;
            }
          }
        }

        if (habitCache.size > seenIds.size) {
          for (const key of habitCache.keys()) {
            if (!seenIds.has(key)) habitCache.delete(key);
          }
        }

        scheduledHabits.sort(compareByCreatedAtAndId);

        cachedHabitsResult = {
          scheduledHabits,
          checkinMap,
          completedHabitsCount,
          habitMetricsMap,
        };
        cachedHabitsVer = curHabitsVer;
      }

      const result: TodayViewData = {
        scheduledHabits: cachedHabitsResult.scheduledHabits,
        partitionedTasks: cachedTasksResult.partitionedTasks,
        noDateTasks: cachedTasksResult.noDateTasks,
        checkinMap: cachedHabitsResult.checkinMap,
        noteMap: cachedNotesResult,
        activeSlotMap: cachedSlotsResult,
        completedHabitsCount: cachedHabitsResult.completedHabitsCount,
        habitMetricsMap: cachedHabitsResult.habitMetricsMap,
      };
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.today', performance.now() - startMs);
      }
      return result;
    }
  );
}

interface CachedHabitsHabit {
  habit: Habit;
  habitUpdatedAt: number;
  habitCheckins: HabitCheckin[];
  todayDay: number;
  metrics: HabitsHabitMetrics;
}

export function createHabitsDataSelector(
  input: GranularBoardDeps & {
    isActive: Accessor<boolean>;
    todayDay: Accessor<number>;
  }
): Accessor<HabitsViewData | null> {
  const getHabits = input.habits ?? (() => input.snapshot().habits);
  const getCheckins = input.checkins ?? (() => input.snapshot().checkins);
  const getSlots = input.reminderSlots ?? (() => input.snapshot().reminderSlots ?? []);

  const slotsVer = createMemo<number>((prev) => {
    getSlots();
    return prev + 1;
  }, 0);

  const habitsVer = createMemo<number>((prev) => {
    const habits = getHabits();
    input.todayDay();
    if (input.getHabitCheckins) {
      for (const h of habits) {
        void input.getHabitCheckins(h.id);
      }
    } else {
      getCheckins();
    }
    return prev + 1;
  }, 0);

  let cachedSlotsVer = -1;
  let cachedSlotsResult = new Map<string, ReminderSlot>();

  let cachedHabitsVer = -1;
  const habitCache = new Map<string, CachedHabitsHabit>();
  let cachedHabitsResult: {
    activeCount: number;
    archivedCount: number;
    habitMetricsMap: Map<string, HabitsHabitMetrics>;
  } = {
    activeCount: 0,
    archivedCount: 0,
    habitMetricsMap: new Map(),
  };

  return createLazyActiveMemo(
    input.isActive,
    () => {
      slotsVer();
      habitsVer();
    },
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const todayDay = untrack(input.todayDay);

      const curSlotsVer = untrack(slotsVer);
      if (curSlotsVer !== cachedSlotsVer) {
        cachedSlotsResult = buildActiveSlotMap(unwrap(untrack(getSlots)));
        cachedSlotsVer = curSlotsVer;
      }

      const curHabitsVer = untrack(habitsVer);
      if (curHabitsVer !== cachedHabitsVer) {
        const habits = unwrap(untrack(getHabits));
        const fallbackGrouped = input.getHabitCheckins
          ? null
          : groupCheckinsByHabit(unwrap(untrack(getCheckins)));
        let activeCount = 0;
        const habitMetricsMap = new Map<string, HabitsHabitMetrics>();
        const seenIds = new Set<string>();

        for (const habit of habits) {
          seenIds.add(habit.id);
          if (habit.archivedAt === null) {
            activeCount += 1;
          }
          const habitCheckins = input.getHabitCheckins
            ? untrack(() => input.getHabitCheckins!(habit.id))
            : (fallbackGrouped!.get(habit.id) ?? []);

          const prev = habitCache.get(habit.id);
          let entry: CachedHabitsHabit;
          if (
            prev &&
            prev.habit === habit &&
            prev.habitUpdatedAt === habit.updatedAt &&
            prev.habitCheckins === habitCheckins &&
            prev.todayDay === todayDay
          ) {
            entry = prev;
          } else {
            entry = {
              habit,
              habitUpdatedAt: habit.updatedAt,
              habitCheckins,
              todayDay,
              metrics: {
                metrics: StreakCalculator.calculate(
                  habit,
                  habitCheckins,
                  todayDay - 29,
                  todayDay,
                  true
                ),
                weekly: StreakCalculator.calculateWeeklyProgress(habit, habitCheckins, todayDay),
                activeSchedule: HabitSchedule.getAtDay(habit, todayDay),
              },
            };
            habitCache.set(habit.id, entry);
          }
          habitMetricsMap.set(habit.id, entry.metrics);
        }

        if (habitCache.size > seenIds.size) {
          for (const key of habitCache.keys()) {
            if (!seenIds.has(key)) habitCache.delete(key);
          }
        }

        cachedHabitsResult = {
          activeCount,
          archivedCount: habits.length - activeCount,
          habitMetricsMap,
        };
        cachedHabitsVer = curHabitsVer;
      }

      const result: HabitsViewData = {
        activeCount: cachedHabitsResult.activeCount,
        archivedCount: cachedHabitsResult.archivedCount,
        activeSlotMap: cachedSlotsResult,
        habitMetricsMap: cachedHabitsResult.habitMetricsMap,
      };
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.habits', performance.now() - startMs);
      }
      return result;
    }
  );
}

export function createTasksDataSelector(
  input: GranularBoardDeps & {
    isActive: Accessor<boolean>;
    todayDay: Accessor<number>;
    statusFilter: Accessor<TaskStatusFilterSelection>;
    sortMode: Accessor<TaskSortMode>;
  }
): Accessor<TasksViewData | null> {
  const getTasks = input.tasks ?? (() => input.snapshot().tasks);
  const getSlots = input.reminderSlots ?? (() => input.snapshot().reminderSlots ?? []);

  const statusFilterKey = createMemo(() => {
    const sel = input.statusFilter();
    return sel === 'all' ? 'all' : sel.join(',');
  });

  const slotsVer = createMemo<number>((prev) => {
    getSlots();
    return prev + 1;
  }, 0);

  let cachedSlotsVer = -1;
  let cachedSlotsResult = new Map<string, ReminderSlot>();

  return createLazyActiveMemo(
    input.isActive,
    () => {
      getTasks();
      slotsVer();
      input.todayDay();
      statusFilterKey();
      input.sortMode();
    },
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const tasks = unwrap(untrack(getTasks));
      const todayDay = untrack(input.todayDay);
      const curSlotsVer = untrack(slotsVer);
      if (curSlotsVer !== cachedSlotsVer) {
        cachedSlotsResult = buildActiveSlotMap(unwrap(untrack(getSlots)));
        cachedSlotsVer = curSlotsVer;
      }

      const visibleTasks = tasks.filter((task) => task.deletedAt === null);
      const bucketCounts: Record<TaskStatusBucket, number> = {
        overdue: 0,
        today: 0,
        upcoming: 0,
        nodate: 0,
        completed: 0,
        not_done: 0,
        archived: 0,
      };
      for (const task of visibleTasks) {
        const bucket = TodayBoard.getTaskBucket(task, todayDay);
        bucketCounts[bucket] += 1;
      }

      const result: TasksViewData = {
        visibleTasks,
        activeSlotMap: cachedSlotsResult,
        bucketCounts,
        baseFiltered: TodayBoard.filterTasksByStatuses(
          tasks,
          todayDay,
          untrack(input.statusFilter),
          '',
          untrack(input.sortMode)
        ),
      };
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.tasks', performance.now() - startMs);
      }
      return result;
    }
  );
}
