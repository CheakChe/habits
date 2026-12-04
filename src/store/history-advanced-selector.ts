import { Accessor, createMemo } from 'solid-js';
import { AdvancedAnalyticsReport, computeAdvancedAnalytics } from '../utils/advanced-analytics';
import { isProfilerEnabled, recordProfilerMetric } from '../utils/profiler';
import type { HistorySelectorInput } from './history-selectors';
import { resolveHistoryInputs, trackHistoryDeps } from './history-summary-selector';
import { createLazyActiveMemo } from './lazy-memo';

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
      const startMs = isProfilerEnabled() ? performance.now() : 0;
      const ctx = resolveHistoryInputs(input);
      const report = computeAdvancedAnalytics({
        snapshot: ctx.snapshot,
        targetHabits: ctx.targetHabits,
        startDay: ctx.startDay,
        endDay: ctx.endDay,
        todayDay: ctx.todayDay,
        timeZone: ctx.timeZone,
      });
      if (isProfilerEnabled()) {
        recordProfilerMetric('selector.advanced', performance.now() - startMs);
      }
      return report;
    }
  );
}
