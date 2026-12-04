import type { Accessor } from 'solid-js';
import { createRoot } from 'solid-js';
import type {
  ActiveTab,
  DomainSnapshot,
  Habit,
  HabitCheckin,
  HabitNote,
  HistorySubTab,
  ReminderSlot,
  SessionMode,
  Task,
} from '../types/domain';
import type { AdvancedAnalyticsReport } from '../utils/advanced-analytics';
import type { DateRangePresetId } from '../utils/date-range';
import type {
  HabitsSortMode,
  TaskSortMode,
  TaskStatusFilterSelection,
  TodayHabitSortMode,
} from '../utils/today-board';
import {
  HabitsViewData,
  TasksViewData,
  TodayViewData,
  createHabitsDataSelector,
  createTasksDataSelector,
  createTodayDataSelector,
} from './board-selectors';
import type { HistoryChartsReport, HistorySummaryReport } from './history-selectors';
import { createDynamicActiveSelector } from './lazy-memo';

export interface StoreViewSelectorsDeps {
  mode: Accessor<SessionMode | null>;
  dbReady: Accessor<boolean>;
  activeTab: Accessor<ActiveTab>;
  snapshot: Accessor<DomainSnapshot>;
  habits?: Accessor<Habit[]>;
  checkins?: Accessor<HabitCheckin[]>;
  notes?: Accessor<HabitNote[]>;
  tasks?: Accessor<Task[]>;
  reminderSlots?: Accessor<ReminderSlot[]>;
  getHabitCheckins?: (habitId: string) => HabitCheckin[];
  todayDay: Accessor<number>;
  timeZone: Accessor<string>;
  historySubTab: Accessor<HistorySubTab>;
  historyHabitFilter: Accessor<'all' | string[]>;
  historyRangePreset: Accessor<DateRangePresetId>;
  historyCustomStartDay: Accessor<number>;
  historyCustomEndDay: Accessor<number>;
  tasksStatusFilter: Accessor<TaskStatusFilterSelection>;
  tasksSortMode: Accessor<TaskSortMode>;
  todayHabitsSortMode: Accessor<TodayHabitSortMode>;
  habitsSortMode: Accessor<HabitsSortMode>;
}

export interface StoreViewSelectors {
  todayData: Accessor<TodayViewData | null>;
  habitsData: Accessor<HabitsViewData | null>;
  tasksData: Accessor<TasksViewData | null>;
  historySummary: Accessor<HistorySummaryReport | null>;
  chartsReport: Accessor<HistoryChartsReport | null>;
  advancedReport: Accessor<AdvancedAnalyticsReport | null>;
  dispose: () => void;
}

export function createStoreViewSelectors(deps: StoreViewSelectorsDeps): StoreViewSelectors {
  return createRoot((dispose) => {
    const isSessionReady = () => deps.mode() !== null && deps.dbReady();
    const hasHistoryData = () => {
      const habits = deps.habits ? deps.habits() : deps.snapshot().habits;
      if (habits.length > 0) return true;
      const tasks = deps.tasks ? deps.tasks() : deps.snapshot().tasks;
      return tasks.some((t) => t.deletedAt === null);
    };

    const todayData = createTodayDataSelector({
      isActive: () => isSessionReady() && deps.activeTab() === 'today',
      snapshot: deps.snapshot,
      habits: deps.habits,
      checkins: deps.checkins,
      notes: deps.notes,
      tasks: deps.tasks,
      reminderSlots: deps.reminderSlots,
      getHabitCheckins: deps.getHabitCheckins,
      todayDay: deps.todayDay,
      sortMode: deps.todayHabitsSortMode,
    });

    const habitsData = createHabitsDataSelector({
      isActive: () => isSessionReady() && deps.activeTab() === 'habits',
      snapshot: deps.snapshot,
      habits: deps.habits,
      checkins: deps.checkins,
      reminderSlots: deps.reminderSlots,
      getHabitCheckins: deps.getHabitCheckins,
      todayDay: deps.todayDay,
      sortMode: deps.habitsSortMode,
    });

    const tasksData = createTasksDataSelector({
      isActive: () => isSessionReady() && deps.activeTab() === 'tasks',
      snapshot: deps.snapshot,
      tasks: deps.tasks,
      reminderSlots: deps.reminderSlots,
      todayDay: deps.todayDay,
      statusFilter: deps.tasksStatusFilter,
      sortMode: deps.tasksSortMode,
    });

    const isHistorySummaryActive = () =>
      isSessionReady() &&
      deps.activeTab() === 'history' &&
      hasHistoryData() &&
      (deps.historySubTab() === 'calendar' || deps.historySubTab() === 'charts');

    const historySummary = createDynamicActiveSelector(isHistorySummaryActive, async () => {
      const { createHistorySummarySelector } = await import('./history-summary-selector');
      return () =>
        createHistorySummarySelector({
          isActive: isHistorySummaryActive,
          snapshot: deps.snapshot,
          habits: deps.habits,
          checkins: deps.checkins,
          notes: deps.notes,
          tasks: deps.tasks,
          getHabitCheckins: deps.getHabitCheckins,
          habitFilter: deps.historyHabitFilter,
          rangePreset: deps.historyRangePreset,
          customStartDay: deps.historyCustomStartDay,
          customEndDay: deps.historyCustomEndDay,
          todayDay: deps.todayDay,
          timeZone: deps.timeZone,
        });
    });

    const isChartsActive = () =>
      isSessionReady() &&
      deps.activeTab() === 'history' &&
      hasHistoryData() &&
      deps.historySubTab() === 'charts';

    const chartsReport = createDynamicActiveSelector(isChartsActive, async () => {
      const { createHistoryChartsSelector } = await import('./history-charts-selector');
      return () =>
        createHistoryChartsSelector({
          isActive: isChartsActive,
          snapshot: deps.snapshot,
          habits: deps.habits,
          checkins: deps.checkins,
          notes: deps.notes,
          tasks: deps.tasks,
          getHabitCheckins: deps.getHabitCheckins,
          habitFilter: deps.historyHabitFilter,
          rangePreset: deps.historyRangePreset,
          customStartDay: deps.historyCustomStartDay,
          customEndDay: deps.historyCustomEndDay,
          todayDay: deps.todayDay,
          timeZone: deps.timeZone,
          summary: historySummary,
        });
    });

    const isAdvancedActive = () =>
      isSessionReady() &&
      deps.activeTab() === 'history' &&
      hasHistoryData() &&
      deps.historySubTab() === 'advanced';

    const advancedReport = createDynamicActiveSelector(isAdvancedActive, async () => {
      const { createAdvancedReportSelector } = await import('./history-advanced-selector');
      return () =>
        createAdvancedReportSelector({
          isActive: isAdvancedActive,
          snapshot: deps.snapshot,
          habits: deps.habits,
          checkins: deps.checkins,
          notes: deps.notes,
          tasks: deps.tasks,
          getHabitCheckins: deps.getHabitCheckins,
          habitFilter: deps.historyHabitFilter,
          rangePreset: deps.historyRangePreset,
          customStartDay: deps.historyCustomStartDay,
          customEndDay: deps.historyCustomEndDay,
          todayDay: deps.todayDay,
          timeZone: deps.timeZone,
        });
    });

    return {
      todayData,
      habitsData,
      tasksData,
      historySummary,
      chartsReport,
      advancedReport,
      dispose,
    };
  });
}
