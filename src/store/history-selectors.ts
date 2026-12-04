import type { Accessor } from 'solid-js';
import type { DomainSnapshot, Habit, HabitCheckin, HabitNote, Task } from '../types/domain';
import type {
  HistoryChartsReport,
  HistoryHeatmapData,
  HistorySummaryReport,
  PeriodComparisonView,
} from '../types/views';
import type { DateRangePresetId } from '../utils/date-range';

export type { HistoryChartsReport, HistoryHeatmapData, HistorySummaryReport, PeriodComparisonView };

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
