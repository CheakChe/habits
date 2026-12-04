import type { Habit, HabitCheckin, ReminderSlot, Task } from './domain';
import type { HabitRowTrendInfo, PerfectDaysSummary } from '../utils/charts-analytics';
import type { DayCellTone } from '../utils/date-range';
import type { ResolvedHabitSchedule } from '../utils/habit-schedule';
import type {
  HabitPeriodSummary,
  StreakMetrics,
  StreakUnit,
  WeeklyHabitProgress,
} from '../utils/streaks/types';
import type { TaskOutcomeBucket, TaskRangeSummary } from '../utils/task-analytics';
import type {
  FlexibleWeekStatus,
  TaskStatusBucket,
  TodayTasksPartition,
} from '../utils/today-board';

export type TaskModalMode = 'create' | 'edit' | 'next';

export interface TaskDraftPrefill {
  title: string;
  note: string;
  dueDay: number | null;
  repeatable: boolean;
  reminderSlotIds?: string[];
}

export interface TodayHabitMetrics {
  metrics: StreakMetrics;
  weekly: WeeklyHabitProgress;
  flexStatus: FlexibleWeekStatus | null;
}

export interface TodayViewData {
  scheduledHabits: Habit[];
  partitionedTasks: TodayTasksPartition;
  noDateTasks: Task[];
  checkinMap: Map<string, HabitCheckin>;
  noteMap: Map<string, string>;
  activeSlotMap: Map<string, ReminderSlot>;
  completedHabitsCount: number;
  habitMetricsMap: Map<string, TodayHabitMetrics>;
}

export interface HabitsHabitMetrics {
  metrics: StreakMetrics;
  weekly: WeeklyHabitProgress;
  activeSchedule: ResolvedHabitSchedule;
}

export interface HabitsViewData {
  activeCount: number;
  archivedCount: number;
  activeHabits: Habit[];
  archivedHabits: Habit[];
  activeSlotMap: Map<string, ReminderSlot>;
  habitMetricsMap: Map<string, HabitsHabitMetrics>;
}

export interface TasksViewData {
  visibleTasks: Task[];
  activeSlotMap: Map<string, ReminderSlot>;
  bucketCounts: Record<TaskStatusBucket, number>;
  baseFiltered: Task[];
}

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
  perfectDays: PerfectDaysSummary;
  prevComparison: PeriodComparisonView | null;
  habitTrends: Map<string, HabitRowTrendInfo>;
  taskSummary: TaskRangeSummary;
  taskOutcomeBuckets: TaskOutcomeBucket[];
  habitBreakdown: HabitPeriodSummary[];
  heatmapData: HistoryHeatmapData;
}
