import { Accessor, Setter, createSignal, untrack } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { HabitDatabase } from '../db/habit-database';
import {
  DEFAULT_TRACKER_SETTINGS,
  DomainSnapshot,
  HabitCheckin,
  ReminderSlot,
  TrackerSettings,
} from '../types/domain';
import { CivilCalendar } from '../utils/civil-calendar';
import {
  BadgePermissionState,
  ReminderPlanner,
  ReminderPreferences,
  TodayPendingSummary,
} from '../utils/reminder-planner';
import {
  DEFAULT_LOCAL_REMINDER_STATE,
  LocalReminderState,
  PreferencesStorage,
} from './preferences-store';

export interface RemindersControllerDependencies {
  db: HabitDatabase;
  getSnapshot: Accessor<DomainSnapshot>;
  getDbReady: Accessor<boolean>;
  getTodayDay: Accessor<number>;
  setTodayDay: Setter<number>;
  getTimeZone: Accessor<string>;
  reloadFromDb: () => Promise<void>;
  updateSettings: (
    mutator: (current: TrackerSettings) => Partial<TrackerSettings>
  ) => Promise<TrackerSettings>;
  createReminderSlot?: (input: { label: string; time: string }) => Promise<ReminderSlot>;
  updateReminderSlot?: (id: string, patch: { label?: string; time?: string }) => Promise<void>;
  deleteReminderSlot?: (id: string) => Promise<void>;
  getHabitCheckins?: (habitId: string) => HabitCheckin[];
  onInvalidateCalendarPlan?: () => void;
  onClearCalendarError?: () => void;
}

export class RemindersController {
  private readonly deps: RemindersControllerDependencies;

  private readonly localState: Accessor<LocalReminderState>;
  private readonly setLocalStateSignal: Setter<LocalReminderState>;

  public readonly reminderPrefs: Accessor<ReminderPreferences>;

  public readonly badgePermission: Accessor<BadgePermissionState>;
  private readonly setBadgePermission: Setter<BadgePermissionState>;

  private midnightTimer: number | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(deps: RemindersControllerDependencies) {
    this.deps = deps;
    /* eslint-disable solid/reactivity -- class fields initialized via createSignal destructuring */
    [this.localState, this.setLocalStateSignal] = createSignal<LocalReminderState>(
      PreferencesStorage.readLocalReminderState()
    );
    [this.badgePermission, this.setBadgePermission] = createSignal<BadgePermissionState>(
      ReminderPlanner.getNotificationPermission()
    );
    /* eslint-enable solid/reactivity */

    this.reminderPrefs = () => {
      const settings = this.deps.getSnapshot().settings;
      const local = this.localState();
      return {
        badgeEnabled: local.badgeEnabled,
        calendarEnabled: settings?.calendarEnabled ?? DEFAULT_TRACKER_SETTINGS.calendarEnabled,
        taskReminderSlotId:
          settings?.taskReminderSlotId ?? DEFAULT_TRACKER_SETTINGS.taskReminderSlotId,
        horizonDays: settings?.horizonDays ?? DEFAULT_TRACKER_SETTINGS.horizonDays,
        calendarId: settings?.calendarId ?? DEFAULT_TRACKER_SETTINGS.calendarId,
        calendarTimeZone: settings?.calendarTimeZone ?? DEFAULT_TRACKER_SETTINGS.calendarTimeZone,
        lastSyncedSignature: local.lastSyncedSignature,
        lastSyncedAt: local.lastSyncedAt,
      };
    };
  }

  private persistLocalState(next: LocalReminderState): void {
    PreferencesStorage.persistLocalReminderState(next);
    this.setLocalStateSignal(next);
  }

  public updateLocalSyncCache(
    lastSyncedSignature: string | null,
    lastSyncedAt: number | null
  ): void {
    this.persistLocalState({
      ...this.localState(),
      lastSyncedSignature,
      lastSyncedAt,
    });
  }

  public resetLocalState(): void {
    this.setLocalStateSignal({ ...DEFAULT_LOCAL_REMINDER_STATE });
    this.refreshAppBadge();
  }

  public async updateCalendarSettings(
    patch: Partial<Pick<TrackerSettings, 'calendarEnabled' | 'calendarId' | 'calendarTimeZone'>>,
    bumpTimestamp: boolean = true
  ): Promise<void> {
    await this.deps.updateSettings((current) => ({
      ...patch,
      ...(bumpTimestamp
        ? { remindersUpdatedAt: Math.max(Date.now(), current.remindersUpdatedAt + 1) }
        : {}),
    }));
  }

  public syncBadgePermission(): void {
    this.setBadgePermission(ReminderPlanner.getNotificationPermission());
  }

  private getUnwrappedPendingSnapshot(): DomainSnapshot {
    const snap = untrack(this.deps.getSnapshot);
    return {
      ...snap,
      habits: unwrap(snap.habits),
      checkins: this.deps.getHabitCheckins ? snap.checkins : unwrap(snap.checkins),
      tasks: unwrap(snap.tasks),
    };
  }

  public refreshAppBadge(): void {
    const prefs = this.reminderPrefs();
    if (!prefs.badgeEnabled || !this.deps.getDbReady()) {
      void ReminderPlanner.syncAppBadge(null);
      return;
    }
    const summary = ReminderPlanner.getTodayPendingSummary(
      this.getUnwrappedPendingSnapshot(),
      untrack(this.deps.getTodayDay),
      this.deps.getHabitCheckins
    );
    void ReminderPlanner.syncAppBadge(summary.totalPendingCount);
  }

  public getTodayPendingSummary(): TodayPendingSummary {
    return ReminderPlanner.getTodayPendingSummary(
      this.getUnwrappedPendingSnapshot(),
      this.deps.getTodayDay(),
      this.deps.getHabitCheckins
    );
  }

  public setBadgeEnabled(enabled: boolean): void {
    this.persistLocalState({
      ...this.localState(),
      badgeEnabled: enabled,
    });
    this.refreshAppBadge();
    if (enabled && ReminderPlanner.getNotificationPermission() === 'default') {
      void this.requestBadgePermissionAndRefresh();
    }
  }

  public async requestBadgePermissionAndRefresh(): Promise<void> {
    const perm = await ReminderPlanner.requestBadgePermission();
    this.setBadgePermission(perm);
    if (perm === 'granted' && !this.localState().badgeEnabled) {
      this.persistLocalState({
        ...this.localState(),
        badgeEnabled: true,
      });
    }
    this.refreshAppBadge();
  }

  public setCalendarEnabled(enabled: boolean): void {
    void this.deps.updateSettings((current) => ({
      calendarEnabled: enabled,
      remindersUpdatedAt: Math.max(Date.now(), current.remindersUpdatedAt + 1),
    }));
    this.deps.onInvalidateCalendarPlan?.();
    this.deps.onClearCalendarError?.();
  }

  public activeReminderSlots(): ReminderSlot[] {
    return ReminderPlanner.getActiveSlots(this.deps.getSnapshot());
  }

  public async createReminderSlot(input: { label: string; time: string }): Promise<ReminderSlot> {
    const slot = this.deps.createReminderSlot
      ? await this.deps.createReminderSlot(input)
      : await (async () => {
          const created = await this.deps.db.createReminderSlot(input);
          await this.deps.reloadFromDb();
          return created;
        })();
    this.deps.onInvalidateCalendarPlan?.();
    return slot;
  }

  public async updateReminderSlot(
    id: string,
    patch: { label?: string; time?: string }
  ): Promise<void> {
    if (this.deps.updateReminderSlot) {
      await this.deps.updateReminderSlot(id, patch);
    } else {
      await this.deps.db.updateReminderSlot(id, patch);
      await this.deps.reloadFromDb();
    }
    this.deps.onInvalidateCalendarPlan?.();
  }

  public async deleteReminderSlot(id: string): Promise<void> {
    if (this.deps.deleteReminderSlot) {
      await this.deps.deleteReminderSlot(id);
    } else {
      await this.deps.db.deleteReminderSlot(id);
      await this.deps.reloadFromDb();
    }
    this.deps.onInvalidateCalendarPlan?.();
  }

  public setTaskReminderSlotId(slotId: string | null): void {
    const normalized = ReminderPlanner.normalizeTaskReminderSlotId(slotId);
    void this.deps.updateSettings((current) => ({
      taskReminderSlotId: normalized,
      remindersUpdatedAt: Math.max(Date.now(), current.remindersUpdatedAt + 1),
    }));
    this.deps.onInvalidateCalendarPlan?.();
  }

  public setReminderHorizonDays(days: number): void {
    const normalized = ReminderPlanner.normalizeHorizonDays(days);
    void this.deps.updateSettings((current) => ({
      horizonDays: normalized,
      remindersUpdatedAt: Math.max(Date.now(), current.remindersUpdatedAt + 1),
    }));
    this.deps.onInvalidateCalendarPlan?.();
  }

  public start(): void {
    this.dispose();

    if (typeof window !== 'undefined') {
      this.midnightTimer = window.setInterval(() => {
        const current = CivilCalendar.todayDayIndex(new Date(), this.deps.getTimeZone());
        if (current !== this.deps.getTodayDay()) {
          this.deps.setTodayDay(current);
          this.refreshAppBadge();
        }
      }, 30_000);
    }

    if (typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (document.visibilityState === 'visible') {
          const current = CivilCalendar.todayDayIndex(new Date(), this.deps.getTimeZone());
          if (current !== this.deps.getTodayDay()) {
            this.deps.setTodayDay(current);
          }
          this.syncBadgePermission();
          this.refreshAppBadge();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  public dispose(): void {
    if (this.midnightTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.midnightTimer);
      this.midnightTimer = null;
    }
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
  }
}
