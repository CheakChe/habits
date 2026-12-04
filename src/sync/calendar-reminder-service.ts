import type { DomainSnapshot, SessionMode } from '../types/domain';
import type { ReminderPreferences } from '../utils/reminder-planner';
import type {
  CalendarSyncApplyResult,
  CalendarSyncExecutor,
  CalendarSyncPlan,
} from './calendar-sync-executor';

export type { CalendarSyncApplyResult, CalendarSyncPlan };

export class CalendarReminderService {
  private executor: CalendarSyncExecutor | null;
  private executorPromise: Promise<CalendarSyncExecutor> | null = null;

  constructor(executor?: CalendarSyncExecutor) {
    this.executor = executor ?? null;
  }

  private async getExecutor(): Promise<CalendarSyncExecutor> {
    if (this.executor) return this.executor;
    if (!this.executorPromise) {
      this.executorPromise = import('./calendar-sync-executor').then(
        ({ CalendarSyncExecutor: Executor }) => {
          this.executor = new Executor();
          return this.executor;
        }
      );
    }
    return this.executorPromise;
  }

  public async prepareSyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    snapshot: DomainSnapshot,
    todayDay: number,
    prefs: ReminderPreferences,
    trackerTimeZone: string
  ): Promise<CalendarSyncPlan> {
    const executor = await this.getExecutor();
    return executor.prepareSyncPlan(mode, accessToken, snapshot, todayDay, prefs, trackerTimeZone);
  }

  public async applySyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    plan: CalendarSyncPlan
  ): Promise<CalendarSyncApplyResult> {
    const executor = await this.getExecutor();
    return executor.applySyncPlan(mode, accessToken, plan);
  }

  public async deleteReminderCalendar(
    mode: SessionMode | null,
    accessToken: string | null,
    calendarId: string
  ): Promise<void> {
    const executor = await this.getExecutor();
    await executor.deleteReminderCalendar(mode, accessToken, calendarId);
  }

  public async deleteAllAppCalendars(
    mode: SessionMode | null,
    accessToken: string | null,
    knownCalendarId: string | null = null
  ): Promise<number> {
    const executor = await this.getExecutor();
    return executor.deleteAllAppCalendars(mode, accessToken, knownCalendarId);
  }
}
