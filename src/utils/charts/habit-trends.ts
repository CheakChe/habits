import { Habit, HabitCheckin, Task } from '../../types/domain';
import { resolveTaskStatus } from '../analytics/shared';
import { CivilCalendar } from '../civil-calendar';
import { getHabitScheduleAtDay, isHabitCheckinDoneForDay } from '../habit-schedule';
import { calculateHabitStreaks } from '../streaks/habit-metrics';
import { groupCheckinsByHabit } from '../streaks/helpers';
import { computePeriodDayStats } from '../streaks/period-stats';
import { buildDateRangeBuckets } from './range-buckets';

export interface HabitTrendBucket {
  key: string;
  label: string;
  shortLabel: string;
  startDay: number;
  endDay: number;
  scheduledCount: number;
  doneCount: number;
  rate: number | null;
  movingAvgRate: number | null;
}

export interface PerfectDaysSummary {
  perfectDays: number;
  scheduledDaysWithHabits: number;
  perfectRate: number | null;
  currentPerfectStreak: number;
  longestPerfectStreak: number;
}

export interface HabitRowTrendInfo {
  deltaPct: number | null;
  bonusCount: number;
}

export interface WeekdayHabitStat {
  weekdayBit: number;
  label: string;
  scheduledCount: number;
  doneCount: number;
  rate: number | null;
}

export interface WeekdayTaskStat {
  weekdayBit: number;
  label: string;
  doneCount: number;
  notDoneCount: number;
  totalCount: number;
  rate: number | null;
}

function countHabitRange(
  habits: Habit[],
  checkinsByHabit: Map<string, HabitCheckin[]>,
  dayStats: Map<number, { scheduled: number; done: number }>,
  startDay: number,
  endDay: number
): { scheduledCount: number; doneCount: number; rate: number | null } {
  let scheduledCount = 0;
  let doneCount = 0;

  if (startDay === endDay) {
    const entry = dayStats.get(startDay);
    if (entry) {
      scheduledCount = entry.scheduled;
      doneCount = entry.done;
    }
  } else {
    for (const h of habits) {
      const m = calculateHabitStreaks(h, checkinsByHabit.get(h.id) ?? [], startDay, endDay, false);
      scheduledCount += m.scheduledDays;
      doneCount += m.completedScheduledDays;
    }
  }

  return {
    scheduledCount,
    doneCount,
    rate: scheduledCount === 0 ? null : doneCount / scheduledCount,
  };
}

function attachMovingAverage(
  buckets: Omit<HabitTrendBucket, 'movingAvgRate'>[],
  windowSize: number
): HabitTrendBucket[] {
  const w = Math.max(2, windowSize);
  const recentRates: number[] = [];
  return buckets.map((bucket) => {
    if (bucket.rate === null) {
      return { ...bucket, movingAvgRate: null };
    }
    recentRates.push(bucket.rate);
    if (recentRates.length > w) {
      recentRates.shift();
    }
    const avg = recentRates.reduce((acc, val) => acc + val, 0) / recentRates.length;
    return { ...bucket, movingAvgRate: avg };
  });
}

export function computeHabitTrendBuckets(
  habits: Habit[],
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number,
  maxBuckets: number = 14
): HabitTrendBucket[] {
  const s = Math.min(startDay, endDay);
  const e = Math.max(startDay, endDay);
  const { mode, buckets } = buildDateRangeBuckets(s, e, maxBuckets);
  const isDaily = mode === 'daily';

  const dayStats = isDaily
    ? computePeriodDayStats(habits, checkins, s, e, e)
    : new Map<number, { scheduled: number; done: number }>();
  const checkinsByHabit = isDaily
    ? new Map<string, HabitCheckin[]>()
    : groupCheckinsByHabit(checkins);

  const rawBuckets = buckets.map((span) => ({
    ...span,
    ...countHabitRange(habits, checkinsByHabit, dayStats, span.startDay, span.endDay),
  }));

  return attachMovingAverage(rawBuckets, isDaily ? 5 : 3);
}

export function computePerfectDaysSummary(
  habits: Habit[],
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number,
  todayDay: number,
  precomputedDayStats?: Map<number, { scheduled: number; done: number }>
): PerfectDaysSummary {
  const s = Math.min(startDay, endDay);
  const e = Math.min(Math.max(startDay, endDay), todayDay);
  if (e < s || habits.length === 0) {
    return {
      perfectDays: 0,
      scheduledDaysWithHabits: 0,
      perfectRate: null,
      currentPerfectStreak: 0,
      longestPerfectStreak: 0,
    };
  }

  const minHabitStart = habits.reduce(
    (min, h) => (h.startDay < min ? h.startDay : min),
    habits[0].startDay
  );
  const statsStart = Math.min(s, minHabitStart);
  const dayStats =
    precomputedDayStats ?? computePeriodDayStats(habits, checkins, statsStart, e, todayDay);

  let perfectDays = 0;
  let scheduledDaysWithHabits = 0;

  for (let d = s; d <= e; d++) {
    const entry = dayStats.get(d);
    if (!entry || entry.scheduled <= 0) continue;
    scheduledDaysWithHabits += 1;
    if (entry.done >= entry.scheduled) {
      perfectDays += 1;
    }
  }

  let longestPerfectStreak = 0;
  let running = 0;
  for (let d = minHabitStart; d <= e; d++) {
    const entry = dayStats.get(d);
    if (!entry || entry.scheduled <= 0) continue;
    if (entry.done >= entry.scheduled) {
      running += 1;
      if (running > longestPerfectStreak) {
        longestPerfectStreak = running;
      }
    } else {
      running = 0;
    }
  }

  let currentPerfectStreak = 0;
  for (let d = e; d >= minHabitStart; d--) {
    const entry = dayStats.get(d);
    if (!entry || entry.scheduled <= 0) continue;
    if (entry.done >= entry.scheduled) {
      currentPerfectStreak += 1;
    } else if (d === todayDay) {
      // Pending today (even with partial progress) doesn't break yesterday's perfect streak
      continue;
    } else {
      break;
    }
  }

  return {
    perfectDays,
    scheduledDaysWithHabits,
    perfectRate: scheduledDaysWithHabits === 0 ? null : perfectDays / scheduledDaysWithHabits,
    currentPerfectStreak,
    longestPerfectStreak,
  };
}

export function computeHabitTrendDeltas(
  habits: Habit[],
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number,
  todayDay: number,
  preGrouped?: Map<string, HabitCheckin[]>
): Map<string, HabitRowTrendInfo> {
  const s = Math.min(startDay, endDay);
  const e = Math.min(Math.max(startDay, endDay), todayDay);
  const map = new Map<string, HabitRowTrendInfo>();
  if (e < s) return map;

  const doneByHabit = new Map<string, Set<number>>();
  const checkinsByHabit = preGrouped ?? groupCheckinsByHabit(checkins);
  for (const h of habits) {
    const habitCheckins = checkinsByHabit.get(h.id);
    if (!habitCheckins || habitCheckins.length === 0) continue;
    let set: Set<number> | null = null;
    for (const c of habitCheckins) {
      if (!isHabitCheckinDoneForDay(h, c, c.dayIndex)) continue;
      if (!set) {
        set = new Set<number>();
        doneByHabit.set(h.id, set);
      }
      set.add(c.dayIndex);
    }
  }

  for (const habit of habits) {
    const habitCheckins = checkinsByHabit.get(habit.id) ?? [];
    const effStart = Math.max(habit.startDay, s);
    let deltaPct: number | null = null;
    if (e - effStart + 1 >= 6) {
      const mid = Math.floor((effStart + e) / 2);
      const firstHalf = calculateHabitStreaks(habit, habitCheckins, effStart, mid, false);
      const secondHalf = calculateHabitStreaks(habit, habitCheckins, mid + 1, e, e >= todayDay);
      if (firstHalf.scheduledDays >= 2 && secondHalf.scheduledDays >= 2) {
        deltaPct = Math.round((secondHalf.completionRate - firstHalf.completionRate) * 100);
      }
    }

    let bonusCount = 0;
    const doneSet = doneByHabit.get(habit.id);
    if (doneSet && e >= effStart) {
      const firstWs = CivilCalendar.startOfWeek(effStart);
      const lastWs = CivilCalendar.startOfWeek(e);
      for (let ws = firstWs; ws <= lastWs; ws += 7) {
        const wStart = Math.max(effStart, ws);
        const wEnd = Math.min(e, ws + 6);
        if (wEnd < wStart) continue;
        const sched = getHabitScheduleAtDay(habit, wEnd);
        if (sched.weeklyTarget === null) continue;
        let doneInWeek = 0;
        for (let d = Math.max(habit.startDay, ws); d <= Math.min(ws + 6, e); d++) {
          if (doneSet.has(d)) doneInWeek += 1;
        }
        if (doneInWeek > sched.weeklyTarget) {
          bonusCount += doneInWeek - sched.weeklyTarget;
        }
      }
    }

    map.set(habit.id, { deltaPct, bonusCount });
  }

  return map;
}

export function computeWeekdayHabitStats(
  habits: Habit[],
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number
): WeekdayHabitStat[] {
  const s = Math.min(startDay, endDay);
  const e = Math.max(startDay, endDay);
  const dayStats = computePeriodDayStats(habits, checkins, s, e, e);

  const scheduled = new Array<number>(7).fill(0);
  const done = new Array<number>(7).fill(0);

  for (let d = s; d <= e; d++) {
    const entry = dayStats.get(d);
    if (!entry) continue;
    const bit = CivilCalendar.weekdayBit(d);
    scheduled[bit] += entry.scheduled;
    done[bit] += entry.done;
  }

  return [0, 1, 2, 3, 4, 5, 6].map((bit) => ({
    weekdayBit: bit,
    label: CivilCalendar.weekdayShortLabel(bit),
    scheduledCount: scheduled[bit],
    doneCount: done[bit],
    rate: scheduled[bit] === 0 ? null : done[bit] / scheduled[bit],
  }));
}

export function computeWeekdayTaskStats(
  tasks: Task[],
  startDay: number,
  endDay: number,
  timeZone?: string
): WeekdayTaskStat[] {
  const s = Math.min(startDay, endDay);
  const e = Math.max(startDay, endDay);

  const done = new Array<number>(7).fill(0);
  const notDone = new Array<number>(7).fill(0);

  for (const task of tasks) {
    if (task.deletedAt !== null) continue;
    const status = resolveTaskStatus(task);
    if (status !== 'done' && status !== 'not_done') continue;

    const dayIndex =
      status === 'done'
        ? (task.completedDay ?? CivilCalendar.fromTimestamp(task.updatedAt, timeZone))
        : (task.dueDay ?? CivilCalendar.fromTimestamp(task.updatedAt, timeZone));

    if (dayIndex < s || dayIndex > e) continue;

    const bit = CivilCalendar.weekdayBit(dayIndex);
    if (status === 'done') {
      done[bit] += 1;
    } else {
      notDone[bit] += 1;
    }
  }

  return [0, 1, 2, 3, 4, 5, 6].map((bit) => {
    const total = done[bit] + notDone[bit];
    return {
      weekdayBit: bit,
      label: CivilCalendar.weekdayShortLabel(bit),
      doneCount: done[bit],
      notDoneCount: notDone[bit],
      totalCount: total,
      rate: total === 0 ? null : done[bit] / total,
    };
  });
}
