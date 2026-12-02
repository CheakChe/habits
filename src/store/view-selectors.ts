import { Accessor, createRoot } from 'solid-js';
import {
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
import { AdvancedAnalyticsReport } from '../utils/advanced-analytics';
import { DateRangePresetId } from '../utils/date-range';
import { TaskSortMode, TaskStatusFilterSelection } from '../utils/today-board';
import {
  HabitsViewData,
  TasksViewData,
  TodayViewData,
  createHabitsDataSelector,
  createTasksDataSelector,
  createTodayDataSelector,
} from './board-selectors';
import {
  HistoryChartsReport,
  HistorySummaryReport,
  createAdvancedReportSelector,
  createHistoryChartsSelector,
  createHistorySummarySelector,
} from './history-selectors';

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
    });

    const habitsData = createHabitsDataSelector({
      isActive: () => isSessionReady() && deps.activeTab() === 'habits',
      snapshot: deps.snapshot,
      habits: deps.habits,
      checkins: deps.checkins,
      reminderSlots: deps.reminderSlots,
      getHabitCheckins: deps.getHabitCheckins,
      todayDay: deps.todayDay,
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

    const historySummary = createHistorySummarySelector({
      isActive: () =>
        isSessionReady() &&
        deps.activeTab() === 'history' &&
        hasHistoryData() &&
        (deps.historySubTab() === 'calendar' || deps.historySubTab() === 'charts'),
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

    const chartsReport = createHistoryChartsSelector({
      isActive: () =>
        isSessionReady() &&
        deps.activeTab() === 'history' &&
        hasHistoryData() &&
        deps.historySubTab() === 'charts',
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

    const advancedReport = createAdvancedReportSelector({
      isActive: () =>
        isSessionReady() &&
        deps.activeTab() === 'history' &&
        hasHistoryData() &&
        deps.historySubTab() === 'advanced',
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
