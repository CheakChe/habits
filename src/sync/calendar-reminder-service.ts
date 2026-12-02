import { DomainSnapshot, SessionMode } from '../types/domain';
import { ReminderPreferences } from '../utils/reminder-planner';
import {
  CalendarSyncApplyResult,
  CalendarSyncExecutor,
  CalendarSyncPlan,
} from './calendar-sync-executor';

export type { CalendarSyncApplyResult, CalendarSyncPlan };

export class CalendarReminderService {
  private readonly executor: CalendarSyncExecutor;

  constructor(executor: CalendarSyncExecutor = new CalendarSyncExecutor()) {
    this.executor = executor;
  }

  public async prepareSyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    snapshot: DomainSnapshot,
    todayDay: number,
    prefs: ReminderPreferences,
    trackerTimeZone: string
  ): Promise<CalendarSyncPlan> {
    return this.executor.prepareSyncPlan(
      mode,
      accessToken,
      snapshot,
      todayDay,
      prefs,
      trackerTimeZone
    );
  }

  public async applySyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    plan: CalendarSyncPlan
  ): Promise<CalendarSyncApplyResult> {
    return this.executor.applySyncPlan(mode, accessToken, plan);
  }

  public async deleteReminderCalendar(
    mode: SessionMode | null,
    accessToken: string | null,
    calendarId: string
  ): Promise<void> {
    await this.executor.deleteReminderCalendar(mode, accessToken, calendarId);
  }

  public async deleteAllAppCalendars(
    mode: SessionMode | null,
    accessToken: string | null,
    knownCalendarId: string | null = null
  ): Promise<number> {
    return this.executor.deleteAllAppCalendars(mode, accessToken, knownCalendarId);
  }
}
