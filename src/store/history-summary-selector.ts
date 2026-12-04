import { Accessor, createMemo, untrack } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { DomainSnapshot, Habit, HabitCheckin } from '../types/domain';
import { DateRangePresetId, resolveDateRange } from '../utils/date-range';
import { isProfilerEnabled, recordProfilerMetric } from '../utils/profiler';
import { calculateHabitStreaks } from '../utils/streaks/habit-metrics';
import { groupCheckinsByHabit } from '../utils/streaks/helpers';
import type { StreakUnit } from '../utils/streaks/types';
import type { HistorySelectorInput, HistorySummaryReport } from './history-selectors';
import { createLazyActiveMemo } from './lazy-memo';

export interface ResolvedHistoryInputs {
  snapshot: DomainSnapshot;
  targetHabits: Habit[];
  rangePreset: DateRangePresetId;
  startDay: number;
  endDay: number;
  todayDay: number;
  timeZone: string;
}

export function resolveHistoryInputs(input: HistorySelectorInput): ResolvedHistoryInputs {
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
  const resolved = resolveDateRange(rangePreset, todayDay, {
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

export function trackHistoryDeps(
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

export function computeHistorySummary(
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
    const m = calculateHabitStreaks(habit, habitCheckins, ctx.startDay, ctx.endDay, allowPending);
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
      const startMs = isProfilerEnabled() ? performance.now() : 0;
      const report = computeHistorySummary(resolveHistoryInputs(input), input.getHabitCheckins);
      if (isProfilerEnabled()) {
        recordProfilerMetric('selector.historySummary', performance.now() - startMs);
      }
      return report;
    }
  );
}
