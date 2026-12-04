import { Habit, HabitCheckin, ReminderSlot, Task, TaskStatus } from '../types/domain';
import { resolveTaskStatus } from './analytics/shared';
import { CivilCalendar } from './civil-calendar';
import { compareByCreatedAtAndId, compareEntityStrings } from './entity-helpers';
import {
  getHabitScheduleAtDay,
  getHabitScheduleSegmentsInRange,
  isHabitCheckinDoneForDay,
} from './habit-schedule';

export type TaskFilterMode =
  'all' | 'today' | 'overdue' | 'nodate' | 'completed' | 'not_done' | 'archived';
export type TaskStatusBucket =
  'overdue' | 'today' | 'upcoming' | 'nodate' | 'completed' | 'not_done' | 'archived';
export type TaskStatusFilterSelection = 'all' | TaskStatusBucket[];

export const TASK_STATUS_BUCKETS: readonly TaskStatusBucket[] = [
  'overdue',
  'today',
  'upcoming',
  'nodate',
  'completed',
  'not_done',
  'archived',
] as const;

export const OPEN_TASK_BUCKETS: TaskStatusBucket[] = ['overdue', 'today', 'upcoming', 'nodate'];

export type TaskSortMode = 'default' | 'due_asc' | 'due_desc' | 'newest' | 'title';

export type TodayHabitSortMode =
  'default' | 'unfinished_first' | 'reminder_time' | 'streak_desc' | 'name';

export type HabitsSortMode =
  'default' | 'newest' | 'reminder_time' | 'streak_desc' | 'rate_desc' | 'name';

export interface TodayTasksPartition {
  overdue: Task[];
  dueToday: Task[];
}

export interface FlexibleWeekStatus {
  target: number;
  effectiveTarget: number;
  doneInWeek: number;
  isDoneOnDay: boolean;
  isEligibleDay: boolean;
  remainingDays: number;
  remainingNeeded: number;
  mustDoToday: boolean;
  isComplete: boolean;
}

export function getTaskStatus(task: Task): TaskStatus {
  return resolveTaskStatus(task);
}

export function getFlexibleWeekStatus(
  habit: Habit,
  checkins: HabitCheckin[],
  dayIndex: number
): FlexibleWeekStatus | null {
  if (habit.startDay > dayIndex) {
    return null;
  }

  const sched = getHabitScheduleAtDay(habit, dayIndex);
  const target = sched.weeklyTarget;
  if (target === null) {
    return null;
  }

  const weekStart = CivilCalendar.startOfWeek(dayIndex);
  const weekEnd = weekStart + 6;
  const effectiveWeekStart = Math.max(weekStart, habit.startDay);
  const segments = getHabitScheduleSegmentsInRange(habit, effectiveWeekStart, weekEnd);
  const activeSeg =
    segments.find((s) => dayIndex >= s.start && dayIndex <= s.end) ?? segments[segments.length - 1];

  const eligibleMask = activeSeg.weekdays & 0x7f || 0x7f;
  const isEligibleDay = CivilCalendar.isScheduled(eligibleMask, dayIndex);
  const availableDays = CivilCalendar.countScheduledInRange(
    eligibleMask,
    activeSeg.start,
    activeSeg.end
  );

  let donePriorInWeek = 0;
  let doneInSeg = 0;
  let isDoneOnDay = false;

  for (const entry of checkins) {
    if (
      entry.habitId !== habit.id ||
      entry.dayIndex < effectiveWeekStart ||
      entry.dayIndex > activeSeg.end ||
      !isHabitCheckinDoneForDay(habit, entry, entry.dayIndex)
    ) {
      continue;
    }
    if (entry.dayIndex >= activeSeg.start) {
      doneInSeg += 1;
      if (entry.dayIndex === dayIndex) {
        isDoneOnDay = true;
      }
    } else {
      const entrySeg = segments.find((s) => entry.dayIndex >= s.start && entry.dayIndex <= s.end);
      if (entrySeg) {
        if (
          entrySeg.weeklyTarget !== null ||
          CivilCalendar.isScheduled(entrySeg.weekdays, entry.dayIndex)
        ) {
          donePriorInWeek += 1;
        }
      }
    }
  }

  const effectiveTarget = Math.min(target, donePriorInWeek + availableDays);
  const doneInWeek = donePriorInWeek + doneInSeg;

  const remainingDays = CivilCalendar.countScheduledInRange(
    eligibleMask,
    Math.max(dayIndex, activeSeg.start),
    activeSeg.end
  );
  const remainingNeeded = Math.max(0, effectiveTarget - doneInWeek);
  const mustDoToday =
    isEligibleDay && !isDoneOnDay && remainingNeeded > 0 && remainingDays <= remainingNeeded;

  return {
    target,
    effectiveTarget,
    doneInWeek,
    isDoneOnDay,
    isEligibleDay,
    remainingDays,
    remainingNeeded,
    mustDoToday,
    isComplete: effectiveTarget > 0 && doneInWeek >= effectiveTarget,
  };
}

export function getScheduledHabits(
  habits: Habit[],
  dayIndex: number,
  checkins: HabitCheckin[] = []
): Habit[] {
  const weekStart = CivilCalendar.startOfWeek(dayIndex);
  const weekEnd = weekStart + 6;
  let weekCheckinsByHabit: Map<string, HabitCheckin[]> | null = null;
  if (checkins.length > 0) {
    for (const habit of habits) {
      if (habit.archivedAt !== null || habit.startDay > dayIndex) continue;
      if (getHabitScheduleAtDay(habit, dayIndex).weeklyTarget !== null) {
        weekCheckinsByHabit = new Map<string, HabitCheckin[]>();
        for (const entry of checkins) {
          if (entry.dayIndex < weekStart || entry.dayIndex > weekEnd) continue;
          let list = weekCheckinsByHabit.get(entry.habitId);
          if (!list) {
            list = [];
            weekCheckinsByHabit.set(entry.habitId, list);
          }
          list.push(entry);
        }
        break;
      }
    }
  }

  return habits
    .filter((habit) => {
      if (habit.archivedAt !== null || habit.startDay > dayIndex) {
        return false;
      }
      const flex = getFlexibleWeekStatus(habit, weekCheckinsByHabit?.get(habit.id) ?? [], dayIndex);
      if (flex !== null) {
        return flex.isDoneOnDay || (flex.isEligibleDay && flex.doneInWeek < flex.effectiveTarget);
      }
      const sched = getHabitScheduleAtDay(habit, dayIndex);
      return CivilCalendar.isScheduled(sched.weekdays, dayIndex);
    })
    .sort(compareByCreatedAtAndId);
}

export function getTodayAndOverdueTasks(tasks: Task[], todayDay: number): TodayTasksPartition {
  const overdue: Task[] = [];
  const dueToday: Task[] = [];

  for (const task of tasks) {
    if (task.deletedAt !== null || getTaskStatus(task) !== 'open' || task.dueDay === null) {
      continue;
    }
    if (task.dueDay < todayDay) {
      overdue.push(task);
    } else if (task.dueDay === todayDay) {
      dueToday.push(task);
    }
  }

  overdue.sort((a, b) => (a.dueDay ?? 0) - (b.dueDay ?? 0) || compareByCreatedAtAndId(a, b));
  dueToday.sort(compareByCreatedAtAndId);

  return { overdue, dueToday };
}

export function getNoDateTasks(tasks: Task[]): Task[] {
  return tasks
    .filter(
      (task) => task.deletedAt === null && getTaskStatus(task) === 'open' && task.dueDay === null
    )
    .sort(compareByCreatedAtAndId);
}

export function suggestNextOccurrenceDueDay(task: Task, todayDay: number): number | null {
  if (task.dueDay === null) return null;
  return Math.max(todayDay + 1, task.dueDay + 1);
}

export function filterTasks(
  tasks: Task[],
  todayDay: number,
  filter: TaskFilterMode,
  searchQuery: string = '',
  sort: TaskSortMode = 'default'
): Task[] {
  const q = searchQuery.trim().toLowerCase();

  return tasks
    .filter((task) => {
      if (task.deletedAt !== null) return false;
      const status = getTaskStatus(task);

      if (filter === 'completed') {
        if (status !== 'done') return false;
      } else if (filter === 'not_done') {
        if (status !== 'not_done') return false;
      } else if (filter === 'archived') {
        if (status !== 'archived') return false;
      } else if (filter === 'today') {
        if (status !== 'open' || task.dueDay !== todayDay) return false;
      } else if (filter === 'overdue') {
        if (status !== 'open' || task.dueDay === null || task.dueDay >= todayDay) return false;
      } else if (filter === 'nodate') {
        if (status !== 'open' || task.dueDay !== null) return false;
      } else {
        if (status !== 'open') return false;
      }

      if (q.length > 0) {
        const inTitle = task.title.toLowerCase().includes(q);
        const inNote = task.note.toLowerCase().includes(q);
        if (!inTitle && !inNote) return false;
      }

      return true;
    })
    .sort((a, b) => {
      if (sort === 'title') {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : compareByCreatedAtAndId(a, b);
      }
      if (sort === 'newest') {
        return b.createdAt - a.createdAt || compareEntityStrings(b.id, a.id);
      }
      if (sort === 'due_asc') {
        if (a.dueDay === null && b.dueDay !== null) return 1;
        if (a.dueDay !== null && b.dueDay === null) return -1;
        if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
          return a.dueDay - b.dueDay;
        }
        return compareByCreatedAtAndId(a, b);
      }
      if (sort === 'due_desc') {
        if (a.dueDay === null && b.dueDay !== null) return 1;
        if (a.dueDay !== null && b.dueDay === null) return -1;
        if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
          return b.dueDay - a.dueDay;
        }
        return compareByCreatedAtAndId(a, b);
      }

      if (filter === 'completed') {
        const dayDiff = (b.completedDay ?? 0) - (a.completedDay ?? 0);
        if (dayDiff !== 0) return dayDiff;
        return b.updatedAt - a.updatedAt;
      }
      if (filter === 'not_done' || filter === 'archived') {
        return b.updatedAt - a.updatedAt || compareEntityStrings(b.id, a.id);
      }
      if (a.dueDay === null && b.dueDay !== null) return 1;
      if (a.dueDay !== null && b.dueDay === null) return -1;
      if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
        return a.dueDay - b.dueDay;
      }
      return compareByCreatedAtAndId(a, b);
    });
}

export function getTaskBucket(task: Task, todayDay: number): TaskStatusBucket {
  const status = getTaskStatus(task);
  if (status === 'done') return 'completed';
  if (status === 'not_done') return 'not_done';
  if (status === 'archived') return 'archived';
  if (task.dueDay === null) return 'nodate';
  if (task.dueDay < todayDay) return 'overdue';
  if (task.dueDay === todayDay) return 'today';
  return 'upcoming';
}

export function normalizeStatusFilterSelection(raw: unknown): TaskStatusFilterSelection {
  if (raw === 'all') return 'all';
  if (!Array.isArray(raw)) {
    return [...OPEN_TASK_BUCKETS];
  }
  const allowed = new Set<TaskStatusBucket>(TASK_STATUS_BUCKETS);
  const deduped: TaskStatusBucket[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && allowed.has(item as TaskStatusBucket)) {
      const bucket = item as TaskStatusBucket;
      if (!deduped.includes(bucket)) {
        deduped.push(bucket);
      }
    }
  }
  if (deduped.length === TASK_STATUS_BUCKETS.length) {
    return 'all';
  }
  return deduped;
}

export function filterTasksByStatuses(
  tasks: Task[],
  todayDay: number,
  selection: TaskStatusFilterSelection,
  searchQuery: string = '',
  sort: TaskSortMode = 'default'
): Task[] {
  const q = searchQuery.trim().toLowerCase();
  const activeSet = selection === 'all' ? null : new Set<TaskStatusBucket>(selection);

  if (activeSet && activeSet.size === 0) {
    return [];
  }

  return tasks
    .filter((task) => {
      if (task.deletedAt !== null) return false;
      if (activeSet) {
        const bucket = getTaskBucket(task, todayDay);
        if (!activeSet.has(bucket)) return false;
      }
      if (q.length > 0) {
        const inTitle = task.title.toLowerCase().includes(q);
        const inNote = task.note.toLowerCase().includes(q);
        if (!inTitle && !inNote) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sort === 'title') {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : compareByCreatedAtAndId(a, b);
      }
      if (sort === 'newest') {
        return b.createdAt - a.createdAt || compareEntityStrings(b.id, a.id);
      }
      if (sort === 'due_asc') {
        if (a.dueDay === null && b.dueDay !== null) return 1;
        if (a.dueDay !== null && b.dueDay === null) return -1;
        if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
          return a.dueDay - b.dueDay;
        }
        return compareByCreatedAtAndId(a, b);
      }
      if (sort === 'due_desc') {
        if (a.dueDay === null && b.dueDay !== null) return 1;
        if (a.dueDay !== null && b.dueDay === null) return -1;
        if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
          return b.dueDay - a.dueDay;
        }
        return compareByCreatedAtAndId(a, b);
      }

      const sa = getTaskStatus(a);
      const sb = getTaskStatus(b);
      const rank = (s: TaskStatus): number =>
        s === 'open' ? 0 : s === 'done' ? 1 : s === 'not_done' ? 2 : 3;
      const ra = rank(sa);
      const rb = rank(sb);
      if (ra !== rb) return ra - rb;

      if (sa === 'open') {
        if (a.dueDay === null && b.dueDay !== null) return 1;
        if (a.dueDay !== null && b.dueDay === null) return -1;
        if (a.dueDay !== null && b.dueDay !== null && a.dueDay !== b.dueDay) {
          return a.dueDay - b.dueDay;
        }
        return compareByCreatedAtAndId(a, b);
      }
      if (sa === 'done') {
        const dayDiff = (b.completedDay ?? 0) - (a.completedDay ?? 0);
        if (dayDiff !== 0) return dayDiff;
        return b.updatedAt - a.updatedAt || compareEntityStrings(b.id, a.id);
      }
      return b.updatedAt - a.updatedAt || compareEntityStrings(b.id, a.id);
    });
}

export function getEarliestHabitReminderTime(
  habit: Habit,
  activeSlotMap: ReadonlyMap<string, ReminderSlot>
): string | null {
  const slotIds = habit.reminderSlotIds;
  if (!slotIds || slotIds.length === 0 || activeSlotMap.size === 0) {
    return null;
  }
  let earliest: string | null = null;
  for (const id of slotIds) {
    const slot = activeSlotMap.get(id);
    if (!slot) continue;
    if (earliest === null || slot.time < earliest) {
      earliest = slot.time;
    }
  }
  return earliest;
}

function normalizeStreakToDays(
  streak: { currentStreak: number; streakUnit: 'days' | 'weeks' } | undefined
): number {
  if (!streak) return 0;
  return streak.streakUnit === 'weeks' ? streak.currentStreak * 7 : streak.currentStreak;
}

export function sortTodayHabits(
  habits: readonly Habit[],
  sort: TodayHabitSortMode = 'default',
  context: {
    isDone?: (habit: Habit) => boolean;
    activeSlotMap?: ReadonlyMap<string, ReminderSlot>;
    getStreak?: (
      habit: Habit
    ) => { currentStreak: number; streakUnit: 'days' | 'weeks' } | undefined;
  } = {}
): Habit[] {
  const list = habits.slice();
  if (sort === 'default') {
    return list.sort(compareByCreatedAtAndId);
  }

  const activeSlotMap = context.activeSlotMap;
  return list.sort((a, b) => {
    if (sort === 'unfinished_first') {
      const aDone = context.isDone?.(a) ? 1 : 0;
      const bDone = context.isDone?.(b) ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'reminder_time') {
      const ta = activeSlotMap ? getEarliestHabitReminderTime(a, activeSlotMap) : null;
      const tb = activeSlotMap ? getEarliestHabitReminderTime(b, activeSlotMap) : null;
      if (ta === null && tb !== null) return 1;
      if (ta !== null && tb === null) return -1;
      if (ta !== null && tb !== null && ta !== tb) {
        return compareEntityStrings(ta, tb);
      }
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'streak_desc') {
      const sa = normalizeStreakToDays(context.getStreak?.(a));
      const sb = normalizeStreakToDays(context.getStreak?.(b));
      if (sa !== sb) return sb - sa;
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'name') {
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      return cmp !== 0 ? cmp : compareByCreatedAtAndId(a, b);
    }

    return compareByCreatedAtAndId(a, b);
  });
}

export function sortHabits(
  habits: readonly Habit[],
  sort: HabitsSortMode = 'default',
  context: {
    activeSlotMap?: ReadonlyMap<string, ReminderSlot>;
    getMetrics?: (
      habit: Habit
    ) =>
      { currentStreak: number; streakUnit: 'days' | 'weeks'; completionRate: number } | undefined;
  } = {}
): Habit[] {
  const list = habits.slice();
  if (sort === 'default') {
    return list.sort(compareByCreatedAtAndId);
  }

  const activeSlotMap = context.activeSlotMap;
  return list.sort((a, b) => {
    if (sort === 'newest') {
      return b.createdAt - a.createdAt || compareEntityStrings(b.id, a.id);
    }

    if (sort === 'reminder_time') {
      const ta = activeSlotMap ? getEarliestHabitReminderTime(a, activeSlotMap) : null;
      const tb = activeSlotMap ? getEarliestHabitReminderTime(b, activeSlotMap) : null;
      if (ta === null && tb !== null) return 1;
      if (ta !== null && tb === null) return -1;
      if (ta !== null && tb !== null && ta !== tb) {
        return compareEntityStrings(ta, tb);
      }
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'streak_desc') {
      const ma = context.getMetrics?.(a);
      const mb = context.getMetrics?.(b);
      const sa = normalizeStreakToDays(ma);
      const sb = normalizeStreakToDays(mb);
      if (sa !== sb) return sb - sa;
      const ra = ma?.completionRate ?? 0;
      const rb = mb?.completionRate ?? 0;
      if (ra !== rb) return rb - ra;
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'rate_desc') {
      const ma = context.getMetrics?.(a);
      const mb = context.getMetrics?.(b);
      const ra = ma?.completionRate ?? 0;
      const rb = mb?.completionRate ?? 0;
      if (ra !== rb) return rb - ra;
      const sa = normalizeStreakToDays(ma);
      const sb = normalizeStreakToDays(mb);
      if (sa !== sb) return sb - sa;
      return compareByCreatedAtAndId(a, b);
    }

    if (sort === 'name') {
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      return cmp !== 0 ? cmp : compareByCreatedAtAndId(a, b);
    }

    return compareByCreatedAtAndId(a, b);
  });
}
