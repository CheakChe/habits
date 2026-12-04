export interface HabitScheduleVersion {
  /** Local civil dayIndex from which this schedule takes effect (inclusive) */
  fromDay: number;
  /** 7-bit mask: bit 0 = Monday .. bit 6 = Sunday */
  weekdays: number;
  /** Flexible weekly goal (1..7 times per week, Mon–Sun), or null for fixed weekdays */
  weeklyTarget: number | null;
  /** Optional quantitative daily goal (positive number, e.g. 15 min, 20 pages) */
  dailyTarget?: number | null;
}

export type ScheduleApplyScope = 'all' | 'from_day';

export interface ReminderSlot {
  id: string;
  label: string;
  /** 24-hour local time HH:MM */
  time: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export const HABIT_ICON_IDS = [
  'run',
  'dumbbell',
  'droplet',
  'book',
  'brain',
  'moon',
  'sun',
  'heart',
  'pill',
  'leaf',
  'code',
  'music',
  'brush',
  'target',
  'flame',
  'sparkles',
] as const;

export type HabitIconId = (typeof HABIT_ICON_IDS)[number];

export type HabitBadge =
  { kind: 'none' } | { kind: 'icon'; id: HabitIconId } | { kind: 'emoji'; value: string };

export const DEFAULT_HABIT_HEX = '#3B82F6';

export interface Habit {
  id: string;
  name: string;
  /** Normalized 6-digit uppercase hex color (e.g. "#3B82F6") */
  color: string;
  /** Optional icon or emoji badge; omitted when no badge (plain color dot) */
  badge?: HabitBadge;
  /** Current 7-bit mask: bit 0 = Monday .. bit 6 = Sunday */
  weekdays: number;
  /** Current flexible weekly goal (1..7 times per week, Mon–Sun), or null for fixed weekdays */
  weeklyTarget: number | null;
  /** Current quantitative daily target (positive number), or null/omitted for check-off habits */
  dailyTarget?: number | null;
  /** Optional unit label for quantitative habits (e.g. "min", "pages", "reps") */
  unit?: string | null;
  /** Chronological schedule versions when a habit's schedule or target changed from a specific day */
  scheduleHistory?: HabitScheduleVersion[];
  /** Explicitly assigned reminder slot IDs (omitted/empty means no reminder by default) */
  reminderSlotIds?: string[];
  /** Local civil dayIndex when the habit starts */
  startDay: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface HabitCheckin {
  habitId: string;
  dayIndex: number;
  done: boolean;
  /** Optional recorded numeric value for measured habits */
  value?: number;
  updatedAt: number;
}

export interface HabitNote {
  habitId: string;
  dayIndex: number;
  text: string;
  updatedAt: number;
}

export type TaskStatus = 'open' | 'done' | 'not_done' | 'archived';

export interface Task {
  id: string;
  title: string;
  note: string;
  dueDay: number | null;
  done: boolean;
  status: TaskStatus;
  completedDay: number | null;
  repeatable: boolean;
  /** Explicitly assigned reminder slot IDs (omitted/empty means no reminder by default) */
  reminderSlotIds?: string[];
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TrackerSettings {
  timeZone: string;
  timeZoneUpdatedAt: number;
  horizonDays: number; // 1..7
  calendarEnabled: boolean;
  calendarId: string | null;
  calendarTimeZone: string | null;
  remindersUpdatedAt: number;
}

export const DEFAULT_TRACKER_SETTINGS: TrackerSettings = {
  timeZone: 'UTC',
  timeZoneUpdatedAt: 0,
  horizonDays: 3,
  calendarEnabled: false,
  calendarId: null,
  calendarTimeZone: null,
  remindersUpdatedAt: 0,
};

export interface DomainSnapshot {
  habits: Habit[];
  checkins: HabitCheckin[];
  notes: HabitNote[];
  tasks: Task[];
  reminderSlots?: ReminderSlot[];
  settings?: TrackerSettings;
}

export type SessionMode = 'guest' | 'google';

export type ActiveTab = 'today' | 'habits' | 'tasks' | 'history';

export type HistorySubTab = 'calendar' | 'charts' | 'advanced';
