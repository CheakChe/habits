import { DEFAULT_TRACKER_SETTINGS, TrackerSettings } from '../types/domain';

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
    norm.horizonDays !== DEFAULT_TRACKER_SETTINGS.horizonDays ||
    norm.calendarEnabled !== DEFAULT_TRACKER_SETTINGS.calendarEnabled ||
    norm.calendarId !== DEFAULT_TRACKER_SETTINGS.calendarId ||
    norm.calendarTimeZone !== DEFAULT_TRACKER_SETTINGS.calendarTimeZone
  );
}
