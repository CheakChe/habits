import { ComponentProps, JSX, createSignal } from 'solid-js';
import {
  createHabitsDataSelector,
  createTasksDataSelector,
  createTodayDataSelector,
} from '../../src/store/board-selectors';
import { createDynamicActiveSelector } from '../../src/store/lazy-memo';
import type { DomainSnapshot } from '../../src/types/domain';
import type {
  HabitsViewData,
  HistoryChartsReport,
  HistorySummaryReport,
  TasksViewData,
  TodayViewData,
} from '../../src/types/views';
import { HabitsView } from '../../src/ui/HabitsView';
import { HistoryView } from '../../src/ui/HistoryView';
import { TasksView } from '../../src/ui/TasksView';
import { TodayView } from '../../src/ui/TodayView';
import type { AdvancedAnalyticsReport } from '../../src/utils/advanced-analytics';
import type { HabitsSortMode, TodayHabitSortMode } from '../../src/utils/today-board';

export function TestTodayView(
  props: Omit<ComponentProps<typeof TodayView>, 'todayData' | 'sortMode' | 'onChangeSortMode'> & {
    snapshot: DomainSnapshot;
    todayData?: TodayViewData | null;
    sortMode?: TodayHabitSortMode;
    onChangeSortMode?: (sort: TodayHabitSortMode) => void;
  }
): JSX.Element {
  const [localSortMode, setLocalSortMode] = createSignal<TodayHabitSortMode>('default');
  const resolvedSortMode = () => props.sortMode ?? localSortMode();

  const localTodayData = createTodayDataSelector({
    isActive: () => props.todayData === undefined,
    snapshot: () => props.snapshot,
    todayDay: () => props.todayDay,
    sortMode: resolvedSortMode,
  });

  const resolvedTodayData = () =>
    props.todayData !== undefined ? props.todayData : localTodayData();

  return (
    <TodayView
      todayDay={props.todayDay}
      goalsExpanded={props.goalsExpanded}
      todayData={resolvedTodayData()}
      sortMode={resolvedSortMode()}
      onChangeSortMode={(next) => {
        if (props.onChangeSortMode) {
          props.onChangeSortMode(next);
        } else {
          setLocalSortMode(next);
        }
      }}
      onToggleGoalsExpanded={props.onToggleGoalsExpanded}
      onToggleCheckin={props.onToggleCheckin}
      onSetCheckinValue={props.onSetCheckinValue}
      onIncrementCheckinValue={props.onIncrementCheckinValue}
      onSaveNote={props.onSaveNote}
      onToggleTask={props.onToggleTask}
      onQuickAddTask={props.onQuickAddTask}
      onScheduleTaskToday={props.onScheduleTaskToday}
      onOpenNewHabit={props.onOpenNewHabit}
      onOpenEditTask={props.onOpenEditTask}
    />
  );
}

export function TestHabitsView(
  props: Omit<ComponentProps<typeof HabitsView>, 'habitsData' | 'sortMode' | 'onChangeSortMode'> & {
    snapshot: DomainSnapshot;
    habitsData?: HabitsViewData | null;
    sortMode?: HabitsSortMode;
    onChangeSortMode?: (sort: HabitsSortMode) => void;
  }
): JSX.Element {
  const [localSortMode, setLocalSortMode] = createSignal<HabitsSortMode>('default');
  const resolvedSortMode = () => props.sortMode ?? localSortMode();

  const localHabitsData = createHabitsDataSelector({
    isActive: () => props.habitsData === undefined,
    snapshot: () => props.snapshot,
    todayDay: () => props.todayDay,
    sortMode: resolvedSortMode,
  });

  const resolvedHabitsData = () =>
    props.habitsData !== undefined ? props.habitsData : localHabitsData();

  return (
    <HabitsView
      todayDay={props.todayDay}
      habitsData={resolvedHabitsData()}
      sortMode={resolvedSortMode()}
      onChangeSortMode={(next) => {
        if (props.onChangeSortMode) {
          props.onChangeSortMode(next);
        } else {
          setLocalSortMode(next);
        }
      }}
      onCreateHabit={props.onCreateHabit}
      onEditHabit={props.onEditHabit}
      onToggleArchive={props.onToggleArchive}
    />
  );
}

export function TestTasksView(
  props: Omit<ComponentProps<typeof TasksView>, 'tasksData'> & {
    snapshot: DomainSnapshot;
    tasksData?: TasksViewData | null;
  }
): JSX.Element {
  const localTasksData = createTasksDataSelector({
    isActive: () => props.tasksData === undefined,
    snapshot: () => props.snapshot,
    todayDay: () => props.todayDay,
    statusFilter: () => props.statusFilter,
    sortMode: () => props.sortMode,
  });

  const resolvedTasksData = () =>
    props.tasksData !== undefined ? props.tasksData : localTasksData();

  return (
    <TasksView
      todayDay={props.todayDay}
      statusFilter={props.statusFilter}
      tasksData={resolvedTasksData()}
      onChangeStatusFilter={props.onChangeStatusFilter}
      sortMode={props.sortMode}
      onChangeSortMode={props.onChangeSortMode}
      onCreateTask={props.onCreateTask}
      onEditTask={props.onEditTask}
      onToggleTask={props.onToggleTask}
      onScheduleTaskToday={props.onScheduleTaskToday}
      onDeleteTask={props.onDeleteTask}
    />
  );
}

export function TestHistoryView(
  props: Omit<
    ComponentProps<typeof HistoryView>,
    'analyticsSummary' | 'chartsReport' | 'advancedReport'
  > & {
    analyticsSummary?: HistorySummaryReport | null;
    chartsReport?: HistoryChartsReport | null;
    advancedReport?: AdvancedAnalyticsReport | null;
  }
): JSX.Element {
  const isDatabaseEmpty = () =>
    props.snapshot.habits.length === 0 && props.snapshot.tasks.every((t) => t.deletedAt !== null);

  const isLocalSummaryActive = () =>
    props.analyticsSummary === undefined &&
    !isDatabaseEmpty() &&
    (props.subTab === 'calendar' || props.subTab === 'charts');

  const localSummary = createDynamicActiveSelector(isLocalSummaryActive, async () => {
    const { createHistorySummarySelector } =
      await import('../../src/store/history-summary-selector');
    return () =>
      createHistorySummarySelector({
        isActive: isLocalSummaryActive,
        snapshot: () => props.snapshot,
        habitFilter: () => props.habitFilter,
        rangePreset: () => props.rangePreset,
        customStartDay: () => props.customStartDay,
        customEndDay: () => props.customEndDay,
        todayDay: () => props.todayDay,
        timeZone: () => props.timeZone,
      });
  });

  const isLocalChartsActive = () =>
    props.chartsReport === undefined && !isDatabaseEmpty() && props.subTab === 'charts';

  const localCharts = createDynamicActiveSelector(isLocalChartsActive, async () => {
    const { createHistoryChartsSelector } = await import('../../src/store/history-charts-selector');
    return () =>
      createHistoryChartsSelector({
        isActive: isLocalChartsActive,
        snapshot: () => props.snapshot,
        habitFilter: () => props.habitFilter,
        rangePreset: () => props.rangePreset,
        customStartDay: () => props.customStartDay,
        customEndDay: () => props.customEndDay,
        todayDay: () => props.todayDay,
        timeZone: () => props.timeZone,
        summary: localSummary,
      });
  });

  const isLocalAdvancedActive = () =>
    props.advancedReport === undefined && !isDatabaseEmpty() && props.subTab === 'advanced';

  const localAdvanced = createDynamicActiveSelector(isLocalAdvancedActive, async () => {
    const { createAdvancedReportSelector } =
      await import('../../src/store/history-advanced-selector');
    return () =>
      createAdvancedReportSelector({
        isActive: isLocalAdvancedActive,
        snapshot: () => props.snapshot,
        habitFilter: () => props.habitFilter,
        rangePreset: () => props.rangePreset,
        customStartDay: () => props.customStartDay,
        customEndDay: () => props.customEndDay,
        todayDay: () => props.todayDay,
        timeZone: () => props.timeZone,
      });
  });

  const resolvedSummary = () =>
    props.analyticsSummary !== undefined ? props.analyticsSummary : localSummary();
  const resolvedCharts = () =>
    props.chartsReport !== undefined ? props.chartsReport : localCharts();
  const resolvedAdvanced = () =>
    props.advancedReport !== undefined ? props.advancedReport : localAdvanced();

  return (
    <HistoryView
      snapshot={props.snapshot}
      todayDay={props.todayDay}
      timeZone={props.timeZone}
      subTab={props.subTab}
      onSelectSubTab={props.onSelectSubTab}
      habitFilter={props.habitFilter}
      onChangeHabitFilter={props.onChangeHabitFilter}
      rangePreset={props.rangePreset}
      customStartDay={props.customStartDay}
      customEndDay={props.customEndDay}
      onSelectRangePreset={props.onSelectRangePreset}
      onSelectCustomRange={props.onSelectCustomRange}
      onChangeTimeZone={props.onChangeTimeZone}
      advancedHeatmapMode={props.advancedHeatmapMode}
      onChangeAdvancedHeatmapMode={props.onChangeAdvancedHeatmapMode}
      advancedNotesFilter={props.advancedNotesFilter}
      onChangeAdvancedNotesFilter={props.onChangeAdvancedNotesFilter}
      analyticsSummary={resolvedSummary()}
      chartsReport={resolvedCharts()}
      advancedReport={resolvedAdvanced()}
      onToggleCheckin={props.onToggleCheckin}
      onSetCheckinValue={props.onSetCheckinValue}
      onIncrementCheckinValue={props.onIncrementCheckinValue}
      onSaveNote={props.onSaveNote}
    />
  );
}
