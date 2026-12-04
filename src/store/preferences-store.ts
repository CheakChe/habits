import { HistorySubTab } from '../types/domain';
import { AdvancedHeatmapMode, AdvancedNotesFilter } from '../utils/advanced-analytics';
import { CivilCalendar } from '../utils/civil-calendar';
import { DATE_RANGE_PRESETS, DateRangePresetId } from '../utils/date-range';
import {
  HabitsSortMode,
  OPEN_TASK_BUCKETS,
  TaskSortMode,
  TaskStatusFilterSelection,
  TodayHabitSortMode,
  normalizeStatusFilterSelection,
} from '../utils/today-board';

export interface LocalReminderState {
  badgeEnabled: boolean;
  lastSyncedSignature: string | null;
  lastSyncedAt: number | null;
}

export const DEFAULT_LOCAL_REMINDER_STATE: LocalReminderState = {
  badgeEnabled: true,
  lastSyncedSignature: null,
  lastSyncedAt: null,
};

export interface LocalDriveSyncState {
  autoSyncEnabled: boolean;
  dirty: boolean;
  lastSyncedAt: number | null;
}

export const DEFAULT_LOCAL_DRIVE_SYNC_STATE: LocalDriveSyncState = {
  autoSyncEnabled: true,
  dirty: false,
  lastSyncedAt: null,
};

export class PreferencesStorage {
  private static readonly TIMEZONE_CACHE_KEY = 'habits.timezone';
  private static readonly TODAY_GOALS_EXPANDED_KEY = 'habits.todayGoalsExpanded';
  private static readonly HISTORY_RANGE_STORAGE_KEY = 'habits.historyRange';
  private static readonly HISTORY_SUBTAB_STORAGE_KEY = 'habits.historySubTab';
  private static readonly HISTORY_HABIT_FILTER_KEY = 'habits.historyHabitFilter';
  private static readonly ADVANCED_HEATMAP_MODE_KEY = 'habits.advancedHeatmapMode';
  private static readonly ADVANCED_NOTES_FILTER_KEY = 'habits.advancedNotesFilter';
  private static readonly TASKS_STATUS_FILTER_KEY = 'habits.tasksStatusFilter';
  private static readonly TASKS_SORT_MODE_KEY = 'habits.tasksSortMode';
  private static readonly TODAY_HABITS_SORT_MODE_KEY = 'habits.todayHabitsSortMode';
  private static readonly HABITS_SORT_MODE_KEY = 'habits.habitsSortMode';
  private static readonly REMINDERS_STORAGE_KEY = 'habits.reminders';
  private static readonly DRIVE_SYNC_STORAGE_KEY = 'habits.driveSync';

  private static getItem(key: string): string | null {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  private static setItem(key: string, value: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, value);
      }
    } catch {
      // ignore storage errors
    }
  }

  private static removeItem(key: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  }

  /**
   * Synchronous read-only startup cache so the first frame uses the last known
   * timeZone before IndexedDB finishes opening.
   */
  public static readCachedTimeZone(): string {
    const saved = PreferencesStorage.getItem(PreferencesStorage.TIMEZONE_CACHE_KEY);
    if (saved && CivilCalendar.isValidTimeZone(saved)) {
      return saved;
    }
    return 'UTC';
  }

  public static writeCachedTimeZone(nextTz: string): string {
    const normalized = CivilCalendar.isValidTimeZone(nextTz) ? nextTz : 'UTC';
    PreferencesStorage.setItem(PreferencesStorage.TIMEZONE_CACHE_KEY, normalized);
    return normalized;
  }

  public static clearAllPreferences(): void {
    PreferencesStorage.removeItem(PreferencesStorage.TIMEZONE_CACHE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.TODAY_GOALS_EXPANDED_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.HISTORY_RANGE_STORAGE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.HISTORY_SUBTAB_STORAGE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.HISTORY_HABIT_FILTER_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.ADVANCED_HEATMAP_MODE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.ADVANCED_NOTES_FILTER_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.TASKS_STATUS_FILTER_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.TASKS_SORT_MODE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.TODAY_HABITS_SORT_MODE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.HABITS_SORT_MODE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.REMINDERS_STORAGE_KEY);
    PreferencesStorage.removeItem(PreferencesStorage.DRIVE_SYNC_STORAGE_KEY);
  }

  public static readStoredTodayGoalsExpanded(): boolean {
    const saved = PreferencesStorage.getItem(PreferencesStorage.TODAY_GOALS_EXPANDED_KEY);
    if (saved === 'false') return false;
    if (saved === 'true') return true;
    return true;
  }

  public static persistTodayGoalsExpanded(expanded: boolean): void {
    PreferencesStorage.setItem(
      PreferencesStorage.TODAY_GOALS_EXPANDED_KEY,
      expanded ? 'true' : 'false'
    );
  }

  public static readStoredHistoryRange(defaultTodayDay: number): {
    preset: DateRangePresetId;
    customStartDay: number;
    customEndDay: number;
  } {
    const fallback = {
      preset: 'last_30' as DateRangePresetId,
      customStartDay: defaultTodayDay - 29,
      customEndDay: defaultTodayDay,
    };
    try {
      const raw = PreferencesStorage.getItem(PreferencesStorage.HISTORY_RANGE_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as {
        preset?: unknown;
        customStartDay?: unknown;
        customEndDay?: unknown;
      };
      const isValidPreset = DATE_RANGE_PRESETS.some((p) => p.id === parsed.preset);
      const preset = isValidPreset ? (parsed.preset as DateRangePresetId) : fallback.preset;
      const customStartDay = Number.isInteger(parsed.customStartDay)
        ? (parsed.customStartDay as number)
        : fallback.customStartDay;
      const customEndDay = Number.isInteger(parsed.customEndDay)
        ? (parsed.customEndDay as number)
        : fallback.customEndDay;
      return {
        preset,
        customStartDay: Math.min(customStartDay, customEndDay),
        customEndDay: Math.max(customStartDay, customEndDay),
      };
    } catch {
      return fallback;
    }
  }

  public static persistHistoryRange(
    preset: DateRangePresetId,
    customStartDay: number,
    customEndDay: number
  ): void {
    PreferencesStorage.setItem(
      PreferencesStorage.HISTORY_RANGE_STORAGE_KEY,
      JSON.stringify({ preset, customStartDay, customEndDay })
    );
  }

  public static readStoredHistorySubTab(): HistorySubTab {
    const saved = PreferencesStorage.getItem(PreferencesStorage.HISTORY_SUBTAB_STORAGE_KEY);
    if (saved === 'charts' || saved === 'calendar' || saved === 'advanced') {
      return saved;
    }
    return 'calendar';
  }

  public static persistHistorySubTab(nextTab: HistorySubTab): void {
    PreferencesStorage.setItem(PreferencesStorage.HISTORY_SUBTAB_STORAGE_KEY, nextTab);
  }

  public static readStoredAdvancedHeatmapMode(): AdvancedHeatmapMode {
    const saved = PreferencesStorage.getItem(PreferencesStorage.ADVANCED_HEATMAP_MODE_KEY);
    if (saved === 'habits' || saved === 'tasks' || saved === 'combined') {
      return saved;
    }
    return 'combined';
  }

  public static persistAdvancedHeatmapMode(mode: AdvancedHeatmapMode): void {
    PreferencesStorage.setItem(PreferencesStorage.ADVANCED_HEATMAP_MODE_KEY, mode);
  }

  public static readStoredAdvancedNotesFilter(): AdvancedNotesFilter {
    const saved = PreferencesStorage.getItem(PreferencesStorage.ADVANCED_NOTES_FILTER_KEY);
    if (saved === 'all' || saved === 'missed' || saved === 'done') {
      return saved;
    }
    return 'all';
  }

  public static persistAdvancedNotesFilter(filter: AdvancedNotesFilter): void {
    PreferencesStorage.setItem(PreferencesStorage.ADVANCED_NOTES_FILTER_KEY, filter);
  }

  public static readStoredHistoryHabitFilter(): 'all' | string[] {
    try {
      const raw = PreferencesStorage.getItem(PreferencesStorage.HISTORY_HABIT_FILTER_KEY);
      if (!raw) return 'all';
      const parsed = JSON.parse(raw) as unknown;
      if (parsed === 'all') return 'all';
      if (Array.isArray(parsed)) {
        const ids: string[] = [];
        for (const item of parsed) {
          if (typeof item === 'string') {
            const trimmed = item.trim();
            if (trimmed.length > 0 && !ids.includes(trimmed)) {
              ids.push(trimmed);
            }
          }
        }
        if (parsed.length > 0 && ids.length === 0) {
          return 'all';
        }
        return ids;
      }
    } catch {
      // ignore storage errors
    }
    return 'all';
  }

  public static persistHistoryHabitFilter(filter: 'all' | string[]): void {
    PreferencesStorage.setItem(PreferencesStorage.HISTORY_HABIT_FILTER_KEY, JSON.stringify(filter));
  }

  public static readStoredTasksStatusFilter(): TaskStatusFilterSelection {
    try {
      const raw = PreferencesStorage.getItem(PreferencesStorage.TASKS_STATUS_FILTER_KEY);
      if (!raw) return [...OPEN_TASK_BUCKETS];
      return normalizeStatusFilterSelection(JSON.parse(raw));
    } catch {
      return [...OPEN_TASK_BUCKETS];
    }
  }

  public static persistTasksStatusFilter(filter: TaskStatusFilterSelection): void {
    PreferencesStorage.setItem(PreferencesStorage.TASKS_STATUS_FILTER_KEY, JSON.stringify(filter));
  }

  public static readStoredTasksSortMode(): TaskSortMode {
    const saved = PreferencesStorage.getItem(PreferencesStorage.TASKS_SORT_MODE_KEY);
    if (
      saved === 'default' ||
      saved === 'due_asc' ||
      saved === 'due_desc' ||
      saved === 'newest' ||
      saved === 'title'
    ) {
      return saved;
    }
    return 'default';
  }

  public static persistTasksSortMode(sortMode: TaskSortMode): void {
    PreferencesStorage.setItem(PreferencesStorage.TASKS_SORT_MODE_KEY, sortMode);
  }

  public static readStoredTodayHabitsSortMode(): TodayHabitSortMode {
    const saved = PreferencesStorage.getItem(PreferencesStorage.TODAY_HABITS_SORT_MODE_KEY);
    if (
      saved === 'default' ||
      saved === 'unfinished_first' ||
      saved === 'reminder_time' ||
      saved === 'streak_desc' ||
      saved === 'name'
    ) {
      return saved;
    }
    return 'default';
  }

  public static persistTodayHabitsSortMode(sortMode: TodayHabitSortMode): void {
    PreferencesStorage.setItem(PreferencesStorage.TODAY_HABITS_SORT_MODE_KEY, sortMode);
  }

  public static readStoredHabitsSortMode(): HabitsSortMode {
    const saved = PreferencesStorage.getItem(PreferencesStorage.HABITS_SORT_MODE_KEY);
    if (
      saved === 'default' ||
      saved === 'newest' ||
      saved === 'reminder_time' ||
      saved === 'streak_desc' ||
      saved === 'rate_desc' ||
      saved === 'name'
    ) {
      return saved;
    }
    return 'default';
  }

  public static persistHabitsSortMode(sortMode: HabitsSortMode): void {
    PreferencesStorage.setItem(PreferencesStorage.HABITS_SORT_MODE_KEY, sortMode);
  }

  public static readLocalReminderState(): LocalReminderState {
    try {
      const raw = PreferencesStorage.getItem(PreferencesStorage.REMINDERS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_LOCAL_REMINDER_STATE };
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') return { ...DEFAULT_LOCAL_REMINDER_STATE };
      return {
        badgeEnabled: typeof obj.badgeEnabled === 'boolean' ? obj.badgeEnabled : true,
        lastSyncedSignature:
          typeof obj.lastSyncedSignature === 'string' && obj.lastSyncedSignature.length > 0
            ? obj.lastSyncedSignature
            : null,
        lastSyncedAt:
          typeof obj.lastSyncedAt === 'number' && Number.isFinite(obj.lastSyncedAt)
            ? obj.lastSyncedAt
            : null,
      };
    } catch {
      return { ...DEFAULT_LOCAL_REMINDER_STATE };
    }
  }

  public static persistLocalReminderState(state: LocalReminderState): void {
    PreferencesStorage.setItem(
      PreferencesStorage.REMINDERS_STORAGE_KEY,
      JSON.stringify({
        badgeEnabled: Boolean(state.badgeEnabled),
        lastSyncedSignature: state.lastSyncedSignature ?? null,
        lastSyncedAt: state.lastSyncedAt ?? null,
      })
    );
  }

  public static readLocalDriveSyncState(): LocalDriveSyncState {
    try {
      const raw = PreferencesStorage.getItem(PreferencesStorage.DRIVE_SYNC_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_LOCAL_DRIVE_SYNC_STATE };
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') return { ...DEFAULT_LOCAL_DRIVE_SYNC_STATE };
      return {
        autoSyncEnabled: typeof obj.autoSyncEnabled === 'boolean' ? obj.autoSyncEnabled : true,
        dirty: typeof obj.dirty === 'boolean' ? obj.dirty : false,
        lastSyncedAt:
          typeof obj.lastSyncedAt === 'number' && Number.isFinite(obj.lastSyncedAt)
            ? obj.lastSyncedAt
            : null,
      };
    } catch {
      return { ...DEFAULT_LOCAL_DRIVE_SYNC_STATE };
    }
  }

  public static persistLocalDriveSyncState(state: LocalDriveSyncState): void {
    PreferencesStorage.setItem(
      PreferencesStorage.DRIVE_SYNC_STORAGE_KEY,
      JSON.stringify({
        autoSyncEnabled: Boolean(state.autoSyncEnabled),
        dirty: Boolean(state.dirty),
        lastSyncedAt: state.lastSyncedAt ?? null,
      })
    );
  }
}
