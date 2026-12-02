import {
  Habit,
  HabitCheckin,
  Task,
  TaskStatus,
  compareByCreatedAtAndId,
  compareEntityStrings,
} from '../types/domain';
import { CivilCalendar } from './civil-calendar';
import { HabitSchedule } from './habit-schedule';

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

export class TodayBoard {
  public static getStatus(task: Task): TaskStatus {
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

  public static getFlexibleWeekStatus(
    habit: Habit,
    checkins: HabitCheckin[],
    dayIndex: number
  ): FlexibleWeekStatus | null {
    if (habit.startDay > dayIndex) {
      return null;
    }

    const sched = HabitSchedule.getAtDay(habit, dayIndex);
    const target = sched.weeklyTarget;
    if (target === null) {
      return null;
    }

    const weekStart = CivilCalendar.startOfWeek(dayIndex);
    const weekEnd = weekStart + 6;
    const effectiveWeekStart = Math.max(weekStart, habit.startDay);
    const segments = HabitSchedule.getSegmentsInRange(habit, effectiveWeekStart, weekEnd);
    const activeSeg =
      segments.find((s) => dayIndex >= s.start && dayIndex <= s.end) ??
      segments[segments.length - 1];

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
        !HabitSchedule.isCheckinDoneForDay(habit, entry, entry.dayIndex)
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

  public static getScheduledHabits(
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
        if (HabitSchedule.getAtDay(habit, dayIndex).weeklyTarget !== null) {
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
        const flex = TodayBoard.getFlexibleWeekStatus(
          habit,
          weekCheckinsByHabit?.get(habit.id) ?? [],
          dayIndex
        );
        if (flex !== null) {
          return flex.isDoneOnDay || (flex.isEligibleDay && flex.doneInWeek < flex.effectiveTarget);
        }
        const sched = HabitSchedule.getAtDay(habit, dayIndex);
        return CivilCalendar.isScheduled(sched.weekdays, dayIndex);
      })
      .sort(compareByCreatedAtAndId);
  }

  public static getTodayAndOverdueTasks(tasks: Task[], todayDay: number): TodayTasksPartition {
    const overdue: Task[] = [];
    const dueToday: Task[] = [];

    for (const task of tasks) {
      if (
        task.deletedAt !== null ||
        TodayBoard.getStatus(task) !== 'open' ||
        task.dueDay === null
      ) {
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

  public static getNoDateTasks(tasks: Task[]): Task[] {
    return tasks
      .filter(
        (task) =>
          task.deletedAt === null && TodayBoard.getStatus(task) === 'open' && task.dueDay === null
      )
      .sort(compareByCreatedAtAndId);
  }

  public static suggestNextOccurrenceDueDay(task: Task, todayDay: number): number | null {
    if (task.dueDay === null) return null;
    return Math.max(todayDay + 1, task.dueDay + 1);
  }

  public static filterTasks(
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
        const status = TodayBoard.getStatus(task);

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

  public static getTaskBucket(task: Task, todayDay: number): TaskStatusBucket {
    const status = TodayBoard.getStatus(task);
    if (status === 'done') return 'completed';
    if (status === 'not_done') return 'not_done';
    if (status === 'archived') return 'archived';
    if (task.dueDay === null) return 'nodate';
    if (task.dueDay < todayDay) return 'overdue';
    if (task.dueDay === todayDay) return 'today';
    return 'upcoming';
  }

  public static normalizeStatusFilterSelection(raw: unknown): TaskStatusFilterSelection {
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

  public static filterTasksByStatuses(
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
          const bucket = TodayBoard.getTaskBucket(task, todayDay);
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

        // Default ordering across arbitrary status combinations:
        // Open tasks first (dueDay ascending, null dueDay last), then Completed, Not Done, Archived.
        const sa = TodayBoard.getStatus(a);
        const sb = TodayBoard.getStatus(b);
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
}
