import { Accessor, createMemo, untrack } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { DomainSnapshot, Habit, HabitCheckin, HabitNote, Task } from '../types/domain';
import { AdvancedAnalytics, AdvancedAnalyticsReport } from '../utils/advanced-analytics';
import { ChartsAnalytics } from '../utils/charts-analytics';
import { CivilCalendar } from '../utils/civil-calendar';
import {
  DateRangePresetId,
  DateRangeResolver,
  DayCellClassifier,
  DayCellTone,
} from '../utils/date-range';
import { RuntimeProfiler } from '../utils/profiler';
import { StreakCalculator, StreakUnit } from '../utils/streak-calculator';
import { groupCheckinsByHabit } from '../utils/streaks/helpers';
import { TaskAnalytics } from '../utils/task-analytics';
import { createLazyActiveMemo } from './lazy-memo';

export interface PeriodComparisonView {
  prevLabel: string;
  habitRateDeltaPct: number | null;
  taskDoneDelta: number | null;
  taskRateDeltaPct: number | null;
}

export interface HistorySummaryReport {
  currentStreak: number;
  currentStreakUnit: StreakUnit;
  longestStreak: number;
  longestStreakUnit: StreakUnit;
  completionRate: number;
  scheduledDays: number;
  completedScheduledDays: number;
  missedScheduledDays: number;
}

export interface HistoryHeatmapData {
  weeks: {
    weekStart: number;
    monthLabel: string;
    days: {
      dayIndex: number;
      inRange: boolean;
      done: number;
      scheduled: number;
      tone: DayCellTone;
    }[];
  }[];
  totalDone: number;
  clampedStart: number;
  effectiveEnd: number;
  isCapped: boolean;
}

export interface HistoryChartsReport {
  perfectDays: ReturnType<typeof ChartsAnalytics.perfectDaysSummary>;
  prevComparison: PeriodComparisonView | null;
  habitTrends: ReturnType<typeof ChartsAnalytics.habitTrendDeltas>;
  taskSummary: ReturnType<typeof TaskAnalytics.summarizeRange>;
  taskOutcomeBuckets: ReturnType<typeof TaskAnalytics.rangeOutcomeBuckets>;
  habitBreakdown: ReturnType<typeof StreakCalculator.summarizeHabitsForRange>;
  heatmapData: HistoryHeatmapData;
}

export interface HistorySelectorInput {
  isActive: Accessor<boolean>;
  snapshot: Accessor<DomainSnapshot>;
  habits?: Accessor<Habit[]>;
  checkins?: Accessor<HabitCheckin[]>;
  notes?: Accessor<HabitNote[]>;
  tasks?: Accessor<Task[]>;
  getHabitCheckins?: (habitId: string) => HabitCheckin[];
  habitFilter: Accessor<'all' | string[]>;
  rangePreset: Accessor<DateRangePresetId>;
  customStartDay: Accessor<number>;
  customEndDay: Accessor<number>;
  todayDay: Accessor<number>;
  timeZone: Accessor<string>;
}

interface ResolvedHistoryInputs {
  snapshot: DomainSnapshot;
  targetHabits: Habit[];
  rangePreset: DateRangePresetId;
  startDay: number;
  endDay: number;
  todayDay: number;
  timeZone: string;
}

function resolveHistoryInputs(input: HistorySelectorInput): ResolvedHistoryInputs {
  const raw =
    input.habits && input.checkins && input.notes && input.tasks
      ? {
          habits: untrack(input.habits),
          checkins: untrack(input.checkins),
          notes: untrack(input.notes),
          tasks: untrack(input.tasks),
        }
      : untrack(input.snapshot);

  const snapshot: DomainSnapshot = {
    ...raw,
    habits: unwrap(raw.habits),
    checkins: unwrap(raw.checkins),
    notes: unwrap(raw.notes),
    tasks: unwrap(raw.tasks),
  };

  const todayDay = untrack(input.todayDay);
  const timeZone = untrack(input.timeZone);
  const rangePreset = untrack(input.rangePreset);
  const resolved = DateRangeResolver.resolve(rangePreset, todayDay, {
    customStartDay: untrack(input.customStartDay),
    customEndDay: untrack(input.customEndDay),
    snapshot,
    timeZone,
  });
  const endDay = Math.min(resolved.endDay, todayDay);
  const startDay = Math.min(resolved.startDay, endDay);
  const filter = untrack(input.habitFilter);
  let targetHabits = snapshot.habits;
  if (filter !== 'all') {
    const allowed = new Set(filter);
    targetHabits = snapshot.habits.filter((h) => allowed.has(h.id));
  }
  return { snapshot, targetHabits, rangePreset, startDay, endDay, todayDay, timeZone };
}

function trackHistoryDeps(
  input: HistorySelectorInput,
  habitFilterKey: Accessor<string>,
  options: { includeTasks: boolean; includeNotes: boolean }
): () => void {
  const hasGranular = Boolean(input.habits && input.checkins && input.notes && input.tasks);
  return () => {
    const preset = input.rangePreset();
    if (hasGranular) {
      input.habits!();
      input.checkins!();
      if (options.includeTasks || preset === 'all_time') {
        input.tasks!();
      }
      if (options.includeNotes) {
        input.notes!();
      }
    } else {
      input.snapshot();
    }
    habitFilterKey();
    if (preset === 'custom') {
      input.customStartDay();
      input.customEndDay();
    }
    input.todayDay();
    input.timeZone();
  };
}

function computeHistorySummary(
  ctx: ResolvedHistoryInputs,
  getHabitCheckins?: (habitId: string) => HabitCheckin[]
): HistorySummaryReport {
  const habits = ctx.targetHabits;
  if (habits.length === 0) {
    return {
      currentStreak: 0,
      currentStreakUnit: 'days',
      longestStreak: 0,
      longestStreakUnit: 'days',
      completionRate: 0,
      scheduledDays: 0,
      completedScheduledDays: 0,
      missedScheduledDays: 0,
    };
  }

  let bestCurrent = 0;
  let bestCurrentEquiv = -1;
  let bestCurrentUnit: StreakUnit = 'days';
  let bestLongest = 0;
  let bestLongestEquiv = -1;
  let bestLongestUnit: StreakUnit = 'days';
  let totalScheduled = 0;
  let totalCompleted = 0;
  const allowPending = ctx.endDay >= ctx.todayDay;
  const checkinsByHabit = getHabitCheckins ? null : groupCheckinsByHabit(ctx.snapshot.checkins);

  for (const habit of habits) {
    const habitCheckins = getHabitCheckins
      ? untrack(() => getHabitCheckins(habit.id))
      : (checkinsByHabit!.get(habit.id) ?? []);
    const m = StreakCalculator.calculate(
      habit,
      habitCheckins,
      ctx.startDay,
      ctx.endDay,
      allowPending
    );
    const currEquiv = m.streakUnit === 'weeks' ? m.currentStreak * 7 : m.currentStreak;
    if (currEquiv > bestCurrentEquiv) {
      bestCurrentEquiv = currEquiv;
      bestCurrent = m.currentStreak;
      bestCurrentUnit = m.streakUnit;
    }
    const longEquiv = m.streakUnit === 'weeks' ? m.longestStreak * 7 : m.longestStreak;
    if (longEquiv > bestLongestEquiv) {
      bestLongestEquiv = longEquiv;
      bestLongest = m.longestStreak;
      bestLongestUnit = m.streakUnit;
    }
    totalScheduled += m.scheduledDays;
    totalCompleted += m.completedScheduledDays;
  }

  return {
    currentStreak: bestCurrent,
    currentStreakUnit: bestCurrentUnit,
    longestStreak: bestLongest,
    longestStreakUnit: bestLongestUnit,
    completionRate: totalScheduled === 0 ? 0 : totalCompleted / totalScheduled,
    scheduledDays: totalScheduled,
    completedScheduledDays: totalCompleted,
    missedScheduledDays: Math.max(0, totalScheduled - totalCompleted),
  };
}

function computeHeatmapData(
  ctx: ResolvedHistoryInputs,
  precomputedDayStats?: Map<number, { scheduled: number; done: number }>
): HistoryHeatmapData {
  const effectiveEnd = ctx.endDay;
  const effectiveStart = ctx.startDay;
  const maxWeeks = 104;
  const minAllowedStart = effectiveEnd - (maxWeeks * 7 - 1);
  const clampedStart = Math.max(effectiveStart, minAllowedStart);
  const isCapped = clampedStart > effectiveStart;

  const firstWeekStart = CivilCalendar.startOfWeek(clampedStart);
  const endWeekStart = CivilCalendar.startOfWeek(effectiveEnd);
  const weeksCount = Math.max(1, Math.floor((endWeekStart - firstWeekStart) / 7) + 1);
  const dayStats =
    precomputedDayStats ??
    StreakCalculator.getPeriodDayStats(
      ctx.targetHabits,
      ctx.snapshot.checkins,
      clampedStart,
      effectiveEnd,
      ctx.todayDay
    );

  const weeks: HistoryHeatmapData['weeks'] = [];
  let lastMonth = -1;
  let totalDone = 0;

  for (let w = 0; w < weeksCount; w++) {
    const weekStart = firstWeekStart + w * 7;
    const startLocal = CivilCalendar.toLocalDate(weekStart);
    let monthLabel = '';
    if (startLocal.month !== lastMonth) {
      const shortMonth = CivilCalendar.formatShortDate(weekStart).split(' ')[0];
      if (w === 0 && weeksCount > 4) {
        const nextLocal = CivilCalendar.toLocalDate(weekStart + 7);
        if (nextLocal.month === startLocal.month) {
          monthLabel = shortMonth;
        }
      } else {
        monthLabel = shortMonth;
      }
      lastMonth = startLocal.month;
    }

    const days: HistoryHeatmapData['weeks'][number]['days'] = [];
    for (let d = 0; d < 7; d++) {
      const dayIndex = weekStart + d;
      if (dayIndex < clampedStart || dayIndex > effectiveEnd) {
        days.push({
          dayIndex,
          inRange: false,
          done: 0,
          scheduled: 0,
          tone: 'future',
        });
        continue;
      }
      const entry = dayStats.get(dayIndex);
      const scheduled = entry?.scheduled ?? 0;
      const done = entry?.done ?? 0;
      totalDone += done;
      const tone = DayCellClassifier.classify(dayIndex, ctx.todayDay, scheduled, done);
      days.push({ dayIndex, inRange: true, done, scheduled, tone });
    }
    weeks.push({ weekStart, monthLabel, days });
  }

  return { weeks, totalDone, clampedStart, effectiveEnd, isCapped };
}

export function createHistorySummarySelector(
  input: HistorySelectorInput
): Accessor<HistorySummaryReport | null> {
  const habitFilterKey = createMemo(() => {
    const filter = input.habitFilter();
    return filter === 'all' ? 'all' : filter.join(',');
  });

  return createLazyActiveMemo(
    input.isActive,
    trackHistoryDeps(input, habitFilterKey, { includeTasks: false, includeNotes: false }),
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const report = computeHistorySummary(resolveHistoryInputs(input), input.getHabitCheckins);
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.historySummary', performance.now() - startMs);
      }
      return report;
    }
  );
}

export function createHistoryChartsSelector(
  input: HistorySelectorInput & { summary?: Accessor<HistorySummaryReport | null> }
): Accessor<HistoryChartsReport | null> {
  const habitFilterKey = createMemo(() => {
    const filter = input.habitFilter();
    return filter === 'all' ? 'all' : filter.join(',');
  });

  return createLazyActiveMemo(
    input.isActive,
    trackHistoryDeps(input, habitFilterKey, { includeTasks: true, includeNotes: false }),
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const ctx = resolveHistoryInputs(input);
      const curHabitsSummary =
        input.summary?.() ?? computeHistorySummary(ctx, input.getHabitCheckins);

      const checkinsByHabit = new Map<string, HabitCheckin[]>();
      if (input.getHabitCheckins) {
        for (const h of ctx.targetHabits) {
          checkinsByHabit.set(
            h.id,
            untrack(() => input.getHabitCheckins!(h.id))
          );
        }
      } else {
        const grouped = groupCheckinsByHabit(ctx.snapshot.checkins);
        for (const h of ctx.targetHabits) {
          checkinsByHabit.set(h.id, grouped.get(h.id) ?? []);
        }
      }

      const s = Math.min(ctx.startDay, ctx.endDay);
      const e = Math.min(Math.max(ctx.startDay, ctx.endDay), ctx.todayDay);
      const minHabitStart =
        ctx.targetHabits.length > 0
          ? ctx.targetHabits.reduce(
              (min, h) => (h.startDay < min ? h.startDay : min),
              ctx.targetHabits[0].startDay
            )
          : s;
      const statsStart = Math.min(s, minHabitStart);
      const sharedDayStats =
        e >= s && ctx.targetHabits.length > 0
          ? StreakCalculator.getPeriodDayStats(
              ctx.targetHabits,
              ctx.snapshot.checkins,
              statsStart,
              e,
              ctx.todayDay
            )
          : new Map<number, { scheduled: number; done: number }>();

      const perfectDays = ChartsAnalytics.perfectDaysSummary(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        sharedDayStats
      );
      const habitTrends = ChartsAnalytics.habitTrendDeltas(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        checkinsByHabit
      );
      const habitBreakdown = StreakCalculator.summarizeHabitsForRange(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        checkinsByHabit
      );
      const taskSummary = TaskAnalytics.summarizeRange(
        ctx.snapshot.tasks,
        ctx.startDay,
        ctx.endDay,
        ctx.timeZone
      );
      const taskOutcomeBuckets = TaskAnalytics.rangeOutcomeBuckets(
        ctx.snapshot.tasks,
        ctx.startDay,
        ctx.endDay,
        12,
        ctx.timeZone
      );
      const heatmapData = computeHeatmapData(ctx, sharedDayStats);

      let prevComparison: PeriodComparisonView | null = null;
      const prev = DateRangeResolver.previousPeriod(ctx.rangePreset, ctx.startDay, ctx.endDay);
      if (prev) {
        let prevScheduled = 0;
        let prevCompleted = 0;
        for (const h of ctx.targetHabits) {
          const habitCheckins = checkinsByHabit.get(h.id) ?? [];
          const m = StreakCalculator.calculate(h, habitCheckins, prev.startDay, prev.endDay, false);
          prevScheduled += m.scheduledDays;
          prevCompleted += m.completedScheduledDays;
        }

        const habitRateDeltaPct =
          prevScheduled > 0 && curHabitsSummary.scheduledDays > 0
            ? Math.round((curHabitsSummary.completionRate - prevCompleted / prevScheduled) * 100)
            : null;

        const prevTasks = TaskAnalytics.summarizeRange(
          ctx.snapshot.tasks,
          prev.startDay,
          prev.endDay,
          ctx.timeZone
        );
        const taskDoneDelta =
          prevTasks.doneCount > 0 || taskSummary.doneCount > 0
            ? taskSummary.doneCount - prevTasks.doneCount
            : null;
        const taskRateDeltaPct =
          prevTasks.completionRate !== null && taskSummary.completionRate !== null
            ? Math.round((taskSummary.completionRate - prevTasks.completionRate) * 100)
            : null;

        prevComparison = {
          prevLabel: prev.label,
          habitRateDeltaPct,
          taskDoneDelta,
          taskRateDeltaPct,
        };
      }

      const result: HistoryChartsReport = {
        perfectDays,
        prevComparison,
        habitTrends,
        taskSummary,
        taskOutcomeBuckets,
        habitBreakdown,
        heatmapData,
      };
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.charts', performance.now() - startMs);
      }
      return result;
    }
  );
}

export function createAdvancedReportSelector(
  input: HistorySelectorInput
): Accessor<AdvancedAnalyticsReport | null> {
  const habitFilterKey = createMemo(() => {
    const filter = input.habitFilter();
    return filter === 'all' ? 'all' : filter.join(',');
  });

  return createLazyActiveMemo(
    input.isActive,
    trackHistoryDeps(input, habitFilterKey, { includeTasks: true, includeNotes: true }),
    () => {
      const startMs = RuntimeProfiler.enabled ? performance.now() : 0;
      const ctx = resolveHistoryInputs(input);
      const report = AdvancedAnalytics.compute({
        snapshot: ctx.snapshot,
        targetHabits: ctx.targetHabits,
        startDay: ctx.startDay,
        endDay: ctx.endDay,
        todayDay: ctx.todayDay,
        timeZone: ctx.timeZone,
      });
      if (RuntimeProfiler.enabled) {
        RuntimeProfiler.record('selector.advanced', performance.now() - startMs);
      }
      return report;
    }
  );
}
