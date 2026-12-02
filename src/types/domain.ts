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
const HABIT_ICON_ID_SET = new Set<string>(HABIT_ICON_IDS);
const EMOJI_GRAPHEME_REGEX =
  /^(\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)/u;
const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

export function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(text), (seg) => seg.segment);
  }
  return Array.from(text);
}

export function isEmojiGrapheme(grapheme: string): boolean {
  if (!grapheme) return false;
  return EMOJI_GRAPHEME_REGEX.test(grapheme);
}

export function normalizeHabitEmoji(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n\t|]/g, '').trim();
  if (!cleaned) return null;
  const graphemes = segmentGraphemes(cleaned);
  if (graphemes.length === 0) return null;
  const first = graphemes[0];
  return isEmojiGrapheme(first) ? first : null;
}

export function normalizeHabitHex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;

  if (/^[0-9a-fA-F]{3}$/.test(withoutHash)) {
    const expanded = withoutHash
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }

  if (/^[0-9a-fA-F]{6}$/.test(withoutHash)) {
    return `#${withoutHash.toUpperCase()}`;
  }

  return null;
}

export function normalizeHabitBadge(value: unknown): HabitBadge | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as { kind?: unknown; id?: unknown; value?: unknown };
  if (candidate.kind === 'icon') {
    if (typeof candidate.id === 'string' && HABIT_ICON_ID_SET.has(candidate.id)) {
      return { kind: 'icon', id: candidate.id as HabitIconId };
    }
    return undefined;
  }
  if (candidate.kind === 'emoji') {
    const emoji = normalizeHabitEmoji(candidate.value);
    return emoji ? { kind: 'emoji', value: emoji } : undefined;
  }
  return undefined;
}

export function normalizeHabitAppearance(
  rawColor: unknown,
  rawBadge?: unknown
): { color: string; badge?: HabitBadge } {
  const color = normalizeHabitHex(rawColor) ?? DEFAULT_HABIT_HEX;
  const badge = normalizeHabitBadge(rawBadge);
  return badge ? { color, badge } : { color };
}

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

export function normalizeWeeklyTarget(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 7) {
    return value;
  }
  return null;
}

export function normalizeDailyTarget(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? rounded : null;
}

export function normalizeHabitUnit(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 24);
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeCheckinValue(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? rounded : undefined;
}

export function normalizeReminderSlotTime(value: unknown, fallback: string = '20:00'): string {
  if (typeof value !== 'string') return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function normalizeReminderSlotLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 32);
}

export function normalizeReminderSlotIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed.length > 0) {
        seen.add(trimmed);
      }
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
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
  /** Explicitly assigned reminder slot IDs (omitted/empty uses default task reminder slot if configured) */
  reminderSlotIds?: string[];
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TrackerSettings {
  timeZone: string;
  timeZoneUpdatedAt: number;
  taskReminderSlotId: string | null;
  horizonDays: number; // 1..7
  calendarEnabled: boolean;
  calendarId: string | null;
  calendarTimeZone: string | null;
  remindersUpdatedAt: number;
}

export const DEFAULT_TRACKER_SETTINGS: TrackerSettings = {
  timeZone: 'UTC',
  timeZoneUpdatedAt: 0,
  taskReminderSlotId: null,
  horizonDays: 3,
  calendarEnabled: false,
  calendarId: null,
  calendarTimeZone: null,
  remindersUpdatedAt: 0,
};

function isValidTimeZoneName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === 'UTC') return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function normalizeTimestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.trunc(value);
}

function normalizeOptionalNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeTrackerSettings(raw?: Partial<TrackerSettings> | null): TrackerSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TRACKER_SETTINGS };
  }
  const timeZone = isValidTimeZoneName(raw.timeZone) ? raw.timeZone.trim() : 'UTC';
  const horizonRaw =
    typeof raw.horizonDays === 'number' && Number.isFinite(raw.horizonDays)
      ? Math.trunc(raw.horizonDays)
      : DEFAULT_TRACKER_SETTINGS.horizonDays;
  const horizonDays = Math.min(7, Math.max(1, horizonRaw));
  const calendarTimeZoneRaw = normalizeOptionalNonEmptyString(raw.calendarTimeZone);
  return {
    timeZone,
    timeZoneUpdatedAt: normalizeTimestamp(raw.timeZoneUpdatedAt),
    taskReminderSlotId: normalizeOptionalNonEmptyString(raw.taskReminderSlotId),
    horizonDays,
    calendarEnabled: Boolean(raw.calendarEnabled),
    calendarId: normalizeOptionalNonEmptyString(raw.calendarId),
    calendarTimeZone:
      calendarTimeZoneRaw && isValidTimeZoneName(calendarTimeZoneRaw) ? calendarTimeZoneRaw : null,
    remindersUpdatedAt: normalizeTimestamp(raw.remindersUpdatedAt),
  };
}

export function hasMeaningfulTrackerSettings(settings?: Partial<TrackerSettings> | null): boolean {
  if (!settings) return false;
  const norm = normalizeTrackerSettings(settings);
  return (
    norm.timeZoneUpdatedAt > 0 ||
    norm.remindersUpdatedAt > 0 ||
    norm.timeZone !== DEFAULT_TRACKER_SETTINGS.timeZone ||
    norm.taskReminderSlotId !== DEFAULT_TRACKER_SETTINGS.taskReminderSlotId ||
    norm.horizonDays !== DEFAULT_TRACKER_SETTINGS.horizonDays ||
    norm.calendarEnabled !== DEFAULT_TRACKER_SETTINGS.calendarEnabled ||
    norm.calendarId !== DEFAULT_TRACKER_SETTINGS.calendarId ||
    norm.calendarTimeZone !== DEFAULT_TRACKER_SETTINGS.calendarTimeZone
  );
}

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

export function generateEntityUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function compareEntityStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareByCreatedAtAndId(
  a: { createdAt: number; id: string },
  b: { createdAt: number; id: string }
): number {
  return a.createdAt - b.createdAt || compareEntityStrings(a.id, b.id);
}

export function compareByHabitIdAndDay(
  a: { habitId: string; dayIndex: number },
  b: { habitId: string; dayIndex: number }
): number {
  return compareEntityStrings(a.habitId, b.habitId) || a.dayIndex - b.dayIndex;
}
