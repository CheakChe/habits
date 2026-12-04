import { Accessor, Setter, batch, createSignal } from 'solid-js';
import { ActiveTab, Habit, HistorySubTab, TrackerSettings } from '../types/domain';
import { AdvancedHeatmapMode, AdvancedNotesFilter } from '../utils/advanced-analytics';
import { CivilCalendar } from '../utils/civil-calendar';
import { DateRangePresetId } from '../utils/date-range';
import {
  HabitsSortMode,
  OPEN_TASK_BUCKETS,
  TaskSortMode,
  TaskStatusFilterSelection,
  TodayHabitSortMode,
  normalizeStatusFilterSelection,
} from '../utils/today-board';
import { PreferencesStorage } from './preferences-store';

export interface FiltersSliceDeps {
  persistTimeZoneToDb: (nextTz: string, updatedAt: number) => void;
  onTimeZoneChanged: () => void;
  getHabitCount?: () => number;
}

export interface FiltersSlice {
  activeTab: Accessor<ActiveTab>;
  setActiveTab: Setter<ActiveTab>;
  todayDay: Accessor<number>;
  setTodayDay: Setter<number>;
  timeZone: Accessor<string>;
  todayGoalsExpanded: Accessor<boolean>;
  historyRangePreset: Accessor<DateRangePresetId>;
  historyCustomStartDay: Accessor<number>;
  historyCustomEndDay: Accessor<number>;
  historySubTab: Accessor<HistorySubTab>;
  historyHabitFilter: Accessor<'all' | string[]>;
  tasksStatusFilter: Accessor<TaskStatusFilterSelection>;
  tasksSortMode: Accessor<TaskSortMode>;
  todayHabitsSortMode: Accessor<TodayHabitSortMode>;
  habitsSortMode: Accessor<HabitsSortMode>;
  advancedHeatmapMode: Accessor<AdvancedHeatmapMode>;
  advancedNotesFilter: Accessor<AdvancedNotesFilter>;
  applyTimeZoneValue: (nextTz: string, updatedAt: number) => void;
  syncTimeZoneFromSettings: (settings?: TrackerSettings) => void;
  setTimeZone: (nextTz: string) => void;
  toggleTodayGoalsExpanded: () => void;
  setTodayGoalsExpanded: (expanded: boolean) => void;
  setHistoryRangePreset: (nextPreset: DateRangePresetId) => void;
  setHistoryCustomRange: (startDay: number, endDay: number) => void;
  setHistorySubTab: (nextTab: HistorySubTab) => void;
  setHistoryHabitFilter: (nextFilter: 'all' | string[], habitCount?: number) => void;
  pruneHabitFilter: (habits: Habit[]) => void;
  setTasksStatusFilter: (nextFilter: TaskStatusFilterSelection) => void;
  setTasksSortMode: (nextSort: TaskSortMode) => void;
  setTodayHabitsSortMode: (nextSort: TodayHabitSortMode) => void;
  setHabitsSortMode: (nextSort: HabitsSortMode) => void;
  setAdvancedHeatmapMode: (mode: AdvancedHeatmapMode) => void;
  setAdvancedNotesFilter: (filter: AdvancedNotesFilter) => void;
  resetPreferencesToDefaults: () => void;
}

export function createFiltersSlice(deps: FiltersSliceDeps): FiltersSlice {
  const [activeTab, setActiveTab] = createSignal<ActiveTab>('today');
  const initialTz = PreferencesStorage.readCachedTimeZone();
  const [timeZone, setTimeZoneSignal] = createSignal(initialTz);
  const initialTodayDay = CivilCalendar.todayDayIndex(new Date(), initialTz);
  const [todayDay, setTodayDay] = createSignal(initialTodayDay);
  const [todayGoalsExpanded, setTodayGoalsExpandedSignal] = createSignal(
    PreferencesStorage.readStoredTodayGoalsExpanded()
  );
  const storedRange = PreferencesStorage.readStoredHistoryRange(initialTodayDay);
  const [historyRangePreset, setHistoryRangePresetSignal] = createSignal(storedRange.preset);
  const [historyCustomStartDay, setHistoryCustomStartDaySignal] = createSignal(
    storedRange.customStartDay
  );
  const [historyCustomEndDay, setHistoryCustomEndDaySignal] = createSignal(
    storedRange.customEndDay
  );
  const [historySubTab, setHistorySubTabSignal] = createSignal<HistorySubTab>(
    PreferencesStorage.readStoredHistorySubTab()
  );
  const [historyHabitFilter, setHistoryHabitFilterSignal] = createSignal<'all' | string[]>(
    PreferencesStorage.readStoredHistoryHabitFilter()
  );
  const [tasksStatusFilter, setTasksStatusFilterSignal] = createSignal<TaskStatusFilterSelection>(
    PreferencesStorage.readStoredTasksStatusFilter()
  );
  const [tasksSortMode, setTasksSortModeSignal] = createSignal<TaskSortMode>(
    PreferencesStorage.readStoredTasksSortMode()
  );
  const [todayHabitsSortMode, setTodayHabitsSortModeSignal] = createSignal<TodayHabitSortMode>(
    PreferencesStorage.readStoredTodayHabitsSortMode()
  );
  const [habitsSortMode, setHabitsSortModeSignal] = createSignal<HabitsSortMode>(
    PreferencesStorage.readStoredHabitsSortMode()
  );
  const [advancedHeatmapMode, setAdvancedHeatmapModeSignal] = createSignal<AdvancedHeatmapMode>(
    PreferencesStorage.readStoredAdvancedHeatmapMode()
  );
  const [advancedNotesFilter, setAdvancedNotesFilterSignal] = createSignal<AdvancedNotesFilter>(
    PreferencesStorage.readStoredAdvancedNotesFilter()
  );

  const syncTimeZoneFromSettings = (settings?: TrackerSettings): void => {
    const resolved =
      settings && CivilCalendar.isValidTimeZone(settings.timeZone) ? settings.timeZone : 'UTC';
    PreferencesStorage.writeCachedTimeZone(resolved);
    if (resolved !== timeZone()) {
      setTimeZoneSignal(resolved);
      setTodayDay(CivilCalendar.todayDayIndex(new Date(), resolved));
      deps.onTimeZoneChanged();
    }
  };

  const applyTimeZoneValue = (nextTz: string, updatedAt: number): void => {
    const normalized = PreferencesStorage.writeCachedTimeZone(nextTz);
    setTimeZoneSignal(normalized);
    setTodayDay(CivilCalendar.todayDayIndex(new Date(), normalized));
    deps.persistTimeZoneToDb(normalized, updatedAt);
    deps.onTimeZoneChanged();
  };

  const setTimeZone = (nextTz: string): void => {
    applyTimeZoneValue(nextTz, Date.now());
  };

  const setTodayGoalsExpanded = (expanded: boolean): void => {
    PreferencesStorage.persistTodayGoalsExpanded(expanded);
    setTodayGoalsExpandedSignal(expanded);
  };

  const toggleTodayGoalsExpanded = (): void => {
    setTodayGoalsExpanded(!todayGoalsExpanded());
  };

  const setHistoryRangePreset = (nextPreset: DateRangePresetId): void => {
    setHistoryRangePresetSignal(nextPreset);
    PreferencesStorage.persistHistoryRange(
      nextPreset,
      historyCustomStartDay(),
      historyCustomEndDay()
    );
  };

  const setHistoryCustomRange = (startDay: number, endDay: number): void => {
    const s = Math.min(startDay, endDay);
    const e = Math.min(Math.max(startDay, endDay), todayDay());
    batch(() => {
      setHistoryCustomStartDaySignal(s);
      setHistoryCustomEndDaySignal(e);
      setHistoryRangePresetSignal('custom');
    });
    PreferencesStorage.persistHistoryRange('custom', s, e);
  };

  const setHistorySubTab = (nextTab: HistorySubTab): void => {
    PreferencesStorage.persistHistorySubTab(nextTab);
    setHistorySubTabSignal(nextTab);
  };

  const setHistoryHabitFilter = (
    nextFilter: 'all' | string[],
    habitCount: number = deps.getHabitCount?.() ?? 0
  ): void => {
    let normalized: 'all' | string[] = 'all';
    if (nextFilter !== 'all') {
      const deduped: string[] = [];
      for (const id of nextFilter) {
        if (typeof id === 'string') {
          const trimmed = id.trim();
          if (trimmed.length > 0 && !deduped.includes(trimmed)) {
            deduped.push(trimmed);
          }
        }
      }
      normalized = habitCount > 0 && deduped.length === habitCount ? 'all' : deduped;
    }
    PreferencesStorage.persistHistoryHabitFilter(normalized);
    setHistoryHabitFilterSignal(normalized);
  };

  const pruneHabitFilter = (habits: Habit[]): void => {
    const currentHabitFilter = historyHabitFilter();
    if (currentHabitFilter !== 'all' && currentHabitFilter.length > 0) {
      const validSet = new Set(habits.map((h) => h.id));
      const surviving = currentHabitFilter.filter((id) => validSet.has(id));
      if (surviving.length === 0) {
        setHistoryHabitFilter('all', habits.length);
      } else if (surviving.length !== currentHabitFilter.length) {
        setHistoryHabitFilter(surviving, habits.length);
      }
    }
  };

  const setTasksStatusFilter = (nextFilter: TaskStatusFilterSelection): void => {
    const normalized = normalizeStatusFilterSelection(nextFilter);
    PreferencesStorage.persistTasksStatusFilter(normalized);
    setTasksStatusFilterSignal(normalized);
  };

  const setTasksSortMode = (nextSort: TaskSortMode): void => {
    PreferencesStorage.persistTasksSortMode(nextSort);
    setTasksSortModeSignal(nextSort);
  };

  const setTodayHabitsSortMode = (nextSort: TodayHabitSortMode): void => {
    PreferencesStorage.persistTodayHabitsSortMode(nextSort);
    setTodayHabitsSortModeSignal(nextSort);
  };

  const setHabitsSortMode = (nextSort: HabitsSortMode): void => {
    PreferencesStorage.persistHabitsSortMode(nextSort);
    setHabitsSortModeSignal(nextSort);
  };

  const setAdvancedHeatmapMode = (mode: AdvancedHeatmapMode): void => {
    PreferencesStorage.persistAdvancedHeatmapMode(mode);
    setAdvancedHeatmapModeSignal(mode);
  };

  const setAdvancedNotesFilter = (filter: AdvancedNotesFilter): void => {
    PreferencesStorage.persistAdvancedNotesFilter(filter);
    setAdvancedNotesFilterSignal(filter);
  };

  const resetPreferencesToDefaults = (): void => {
    PreferencesStorage.clearAllPreferences();
    const defaultToday = CivilCalendar.todayDayIndex(new Date(), 'UTC');
    batch(() => {
      setActiveTab('today');
      setTimeZoneSignal('UTC');
      setTodayDay(defaultToday);
      setTodayGoalsExpandedSignal(true);
      setHistoryRangePresetSignal('last_30');
      setHistoryCustomStartDaySignal(defaultToday - 29);
      setHistoryCustomEndDaySignal(defaultToday);
      setHistorySubTabSignal('calendar');
      setHistoryHabitFilterSignal('all');
      setTasksStatusFilterSignal([...OPEN_TASK_BUCKETS]);
      setTasksSortModeSignal('default');
      setTodayHabitsSortModeSignal('default');
      setHabitsSortModeSignal('default');
      setAdvancedHeatmapModeSignal('combined');
      setAdvancedNotesFilterSignal('all');
    });
    deps.onTimeZoneChanged();
  };

  return {
    activeTab,
    setActiveTab,
    todayDay,
    setTodayDay,
    timeZone,
    todayGoalsExpanded,
    historyRangePreset,
    historyCustomStartDay,
    historyCustomEndDay,
    historySubTab,
    historyHabitFilter,
    tasksStatusFilter,
    tasksSortMode,
    todayHabitsSortMode,
    habitsSortMode,
    advancedHeatmapMode,
    advancedNotesFilter,
    applyTimeZoneValue,
    syncTimeZoneFromSettings,
    setTimeZone,
    toggleTodayGoalsExpanded,
    setTodayGoalsExpanded,
    setHistoryRangePreset,
    setHistoryCustomRange,
    setHistorySubTab,
    setHistoryHabitFilter,
    pruneHabitFilter,
    setTasksStatusFilter,
    setTasksSortMode,
    setTodayHabitsSortMode,
    setHabitsSortMode,
    setAdvancedHeatmapMode,
    setAdvancedNotesFilter,
    resetPreferencesToDefaults,
  };
}
