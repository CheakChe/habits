import { DomainSnapshot, Habit, HabitCheckin } from '../types/domain';
import { HabitSchedule } from './habit-schedule';
import { StreakCalculator } from './streak-calculator';
import { computeCrossDomainLoad, computeMultiModeHeatmap } from './analytics/cross-domain';
import {
  computeAtRiskHabits,
  computeBounceBack,
  computeFlexibleInsight,
  computeHabitWeekdayMatrix,
  computeLoggingDiscipline,
  computeMeasuredIntensity,
  computeScheduleImpacts,
} from './analytics/habit-resilience';
import { computeNotesInsights } from './analytics/notes-insights';
import {
  computeBacklogFlowBuckets,
  computeRepeatableTasks,
  computeTaskVelocityAndAging,
  computeWorkloadForecast,
} from './analytics/task-forecast';
import {
  AdvancedAnalyticsReport,
  AdvancedHeatmapMode,
  AdvancedNotesFilter,
  BacklogFlowBucket,
  WorkloadForecastDay,
} from './analytics/types';

export type {
  AdvancedAnalyticsReport,
  AdvancedHeatmapMode,
  AdvancedNotesFilter,
  BacklogFlowBucket,
  WorkloadForecastDay,
};

export class AdvancedAnalytics {
  public static compute(params: {
    snapshot: DomainSnapshot;
    targetHabits: Habit[];
    startDay: number;
    endDay: number;
    todayDay: number;
    timeZone: string;
  }): AdvancedAnalyticsReport {
    const { snapshot, targetHabits, todayDay, timeZone } = params;
    const s = Math.min(params.startDay, params.endDay);
    const e = Math.min(Math.max(params.startDay, params.endDay), todayDay);

    const targetHabitIds = new Set<string>();
    const targetHabitById = new Map<string, Habit>();
    const doneByHabit = new Map<string, Set<number>>();
    const checkinsByHabit = new Map<string, HabitCheckin[]>();

    for (const h of targetHabits) {
      targetHabitIds.add(h.id);
      targetHabitById.set(h.id, h);
      doneByHabit.set(h.id, new Set<number>());
      checkinsByHabit.set(h.id, []);
    }

    for (const c of snapshot.checkins) {
      const h = targetHabitById.get(c.habitId);
      if (!h) continue;
      checkinsByHabit.get(h.id)!.push(c);
      if (HabitSchedule.isCheckinDoneForDay(h, c, c.dayIndex)) {
        doneByHabit.get(h.id)!.add(c.dayIndex);
      }
    }

    const bounceBack = computeBounceBack(targetHabits, doneByHabit, s, e, todayDay);
    const atRiskHabits = computeAtRiskHabits(
      targetHabits,
      snapshot.checkins,
      doneByHabit,
      s,
      e,
      todayDay,
      checkinsByHabit
    );
    const habitWeekdayMatrix = computeHabitWeekdayMatrix(
      targetHabits,
      snapshot.checkins,
      doneByHabit,
      s,
      e,
      todayDay,
      checkinsByHabit
    );
    const flexibleInsight = computeFlexibleInsight(targetHabits, doneByHabit, s, e, todayDay);
    const measuredIntensity = computeMeasuredIntensity(
      targetHabits,
      snapshot.checkins,
      s,
      e,
      checkinsByHabit
    );
    const scheduleImpacts = computeScheduleImpacts(
      targetHabits,
      snapshot.checkins,
      s,
      e,
      todayDay,
      checkinsByHabit
    );
    const loggingDiscipline = computeLoggingDiscipline(
      targetHabits,
      targetHabitIds,
      snapshot.checkins,
      s,
      e,
      timeZone
    );
    const backlogFlowBuckets = computeBacklogFlowBuckets(snapshot.tasks, s, e, 12, timeZone);
    const taskVelocity = computeTaskVelocityAndAging(snapshot.tasks, s, e, todayDay, timeZone);
    const repeatableTasks = computeRepeatableTasks(snapshot.tasks, timeZone);
    const { forecast: workloadForecast, overdueBacklogCount } = computeWorkloadForecast(
      snapshot.habits,
      snapshot.checkins,
      snapshot.tasks,
      todayDay,
      7
    );

    const minHeatmapStart = e - (104 * 7 - 1);
    const clampedHeatmapStart = Math.max(Math.min(s, e), minHeatmapStart);
    const sharedStatsStart = e >= s ? Math.min(s, clampedHeatmapStart) : clampedHeatmapStart;
    const sharedDayStats =
      e >= sharedStatsStart && targetHabits.length > 0
        ? StreakCalculator.getPeriodDayStats(
            targetHabits,
            snapshot.checkins,
            sharedStatsStart,
            e,
            todayDay
          )
        : undefined;

    const crossDomainLoad = computeCrossDomainLoad(
      targetHabits,
      snapshot.checkins,
      snapshot.tasks,
      s,
      e,
      todayDay,
      timeZone,
      sharedDayStats
    );
    const multiHeatmap = computeMultiModeHeatmap(
      targetHabits,
      snapshot.checkins,
      snapshot.tasks,
      s,
      e,
      todayDay,
      timeZone,
      sharedDayStats
    );
    const notesInsights = computeNotesInsights(
      targetHabits,
      targetHabitIds,
      snapshot.notes,
      doneByHabit,
      s,
      e
    );

    return {
      bounceBack,
      atRiskHabits,
      habitWeekdayMatrix,
      flexibleInsight,
      measuredIntensity,
      scheduleImpacts,
      loggingDiscipline,
      backlogFlowBuckets,
      taskVelocity,
      repeatableTasks,
      workloadForecast,
      overdueBacklogCount,
      crossDomainLoad,
      multiHeatmap,
      notesInsights,
    };
  }
}
