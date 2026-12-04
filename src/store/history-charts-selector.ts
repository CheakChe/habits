import { Accessor, createMemo, untrack } from 'solid-js';
import { HabitCheckin } from '../types/domain';
import { computeHabitTrendDeltas, computePerfectDaysSummary } from '../utils/charts-analytics';
import { CivilCalendar } from '../utils/civil-calendar';
import { classifyDayCellTone, getPreviousPeriodRange } from '../utils/date-range';
import { isProfilerEnabled, recordProfilerMetric } from '../utils/profiler';
import { calculateHabitStreaks } from '../utils/streaks/habit-metrics';
import { groupCheckinsByHabit } from '../utils/streaks/helpers';
import { computePeriodDayStats, summarizeHabitsForRange } from '../utils/streaks/period-stats';
import { computeTaskOutcomeBuckets, summarizeTaskRange } from '../utils/task-analytics';
import type {
  HistoryChartsReport,
  HistoryHeatmapData,
  HistorySelectorInput,
  HistorySummaryReport,
  PeriodComparisonView,
} from './history-selectors';
import {
  ResolvedHistoryInputs,
  computeHistorySummary,
  resolveHistoryInputs,
  trackHistoryDeps,
} from './history-summary-selector';
import { createLazyActiveMemo } from './lazy-memo';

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
    computePeriodDayStats(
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
      const tone = classifyDayCellTone(dayIndex, ctx.todayDay, scheduled, done);
      days.push({ dayIndex, inRange: true, done, scheduled, tone });
    }
    weeks.push({ weekStart, monthLabel, days });
  }

  return { weeks, totalDone, clampedStart, effectiveEnd, isCapped };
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
      const startMs = isProfilerEnabled() ? performance.now() : 0;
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
          ? computePeriodDayStats(
              ctx.targetHabits,
              ctx.snapshot.checkins,
              statsStart,
              e,
              ctx.todayDay
            )
          : new Map<number, { scheduled: number; done: number }>();

      const perfectDays = computePerfectDaysSummary(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        sharedDayStats
      );
      const habitTrends = computeHabitTrendDeltas(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        checkinsByHabit
      );
      const habitBreakdown = summarizeHabitsForRange(
        ctx.targetHabits,
        ctx.snapshot.checkins,
        ctx.startDay,
        ctx.endDay,
        ctx.todayDay,
        checkinsByHabit
      );
      const taskSummary = summarizeTaskRange(
        ctx.snapshot.tasks,
        ctx.startDay,
        ctx.endDay,
        ctx.timeZone
      );
      const taskOutcomeBuckets = computeTaskOutcomeBuckets(
        ctx.snapshot.tasks,
        ctx.startDay,
        ctx.endDay,
        12,
        ctx.timeZone
      );
      const heatmapData = computeHeatmapData(ctx, sharedDayStats);

      let prevComparison: PeriodComparisonView | null = null;
      const prev = getPreviousPeriodRange(ctx.rangePreset, ctx.startDay, ctx.endDay);
      if (prev) {
        let prevScheduled = 0;
        let prevCompleted = 0;
        for (const h of ctx.targetHabits) {
          const habitCheckins = checkinsByHabit.get(h.id) ?? [];
          const m = calculateHabitStreaks(h, habitCheckins, prev.startDay, prev.endDay, false);
          prevScheduled += m.scheduledDays;
          prevCompleted += m.completedScheduledDays;
        }

        const habitRateDeltaPct =
          prevScheduled > 0 && curHabitsSummary.scheduledDays > 0
            ? Math.round((curHabitsSummary.completionRate - prevCompleted / prevScheduled) * 100)
            : null;

        const prevTasks = summarizeTaskRange(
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
      if (isProfilerEnabled()) {
        recordProfilerMetric('selector.charts', performance.now() - startMs);
      }
      return result;
    }
  );
}
