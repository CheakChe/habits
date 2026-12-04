import { untrack } from 'solid-js';
import { SessionManager } from '../auth/session-manager';
import { HabitDatabase } from '../db/habit-database';
import { CalendarReminderService } from '../sync/calendar-reminder-service';
import { DriveSyncService } from '../sync/drive-sync-service';
import { RemindersController } from './reminders-controller';
import { AuthSlice, createAuthSlice } from './auth-slice';
import { CalendarSyncSlice, createCalendarSyncSlice } from './calendar-sync-slice';
import { DomainSlice, createDomainSlice } from './domain-slice';
import { DriveSyncSlice, createDriveSyncSlice } from './drive-sync-slice';
import { FiltersSlice, createFiltersSlice } from './filters-slice';
import { UiSlice, createUiSlice } from './ui-slice';
import { StoreViewSelectors, createStoreViewSelectors } from './view-selectors';

export interface TrackerStoreDependencies {
  db?: HabitDatabase;
  session?: SessionManager;
  driveSync?: DriveSyncService;
  calendarSync?: CalendarReminderService;
}

export interface ClearAllDataOptions {
  includeDrive: boolean;
  includeCalendar: boolean;
}

export interface ClearAllDataResult {
  clearedDriveFiles: number;
  clearedCalendarCalendars: number;
  switchedToEntry: boolean;
}

/**
 * Thin compositional facade assembling granular domain sub-stores,
 * cross-domain triggers, lifecycle (`init`/`dispose`), and managed view selectors.
 */
export class TrackerStore {
  private readonly db: HabitDatabase;
  private readonly session: SessionManager;
  private readonly driveSync: DriveSyncService;
  private readonly calendarSync: CalendarReminderService;

  public readonly auth: AuthSlice;
  public readonly filters: FiltersSlice;
  public readonly ui: UiSlice;
  public readonly domain: DomainSlice;
  public readonly reminders: RemindersController;
  public readonly calendar: CalendarSyncSlice;
  public readonly drive: DriveSyncSlice;
  public readonly views: StoreViewSelectors;

  constructor(deps: TrackerStoreDependencies = {}) {
    this.db = deps.db ?? new HabitDatabase();
    this.session = deps.session ?? new SessionManager();
    this.driveSync = deps.driveSync ?? new DriveSyncService();
    this.calendarSync = deps.calendarSync ?? new CalendarReminderService();

    this.filters = createFiltersSlice({
      persistTimeZoneToDb: (nextTz, updatedAt) => {
        void this.domain.updateSettings((current) => ({
          timeZone: nextTz,
          timeZoneUpdatedAt: Math.max(updatedAt, current.timeZoneUpdatedAt + 1),
        }));
      },
      onTimeZoneChanged: () => this.reminders.refreshAppBadge(),
      getHabitCount: () => this.domain.snapshot().habits.length,
    });

    this.ui = createUiSlice({
      getTodayDay: this.filters.todayDay,
    });

    this.auth = createAuthSlice({
      session: this.session,
      onResetSyncState: () => {
        this.drive.resetSyncState();
        this.calendar.setPendingCalendarPlan(null);
        this.calendar.setConfirmDeleteCalendarOpen(false);
      },
      onClearSyncBanner: () => this.ui.clearBanner(),
      onSyncErrorBanner: (text) => this.ui.showErrorBanner(text),
      onGoogleAuthenticated: () => this.drive.onAuthenticated(),
    });

    this.domain = createDomainSlice({
      db: this.db,
      getTodayDay: this.filters.todayDay,
      onSnapshotReloaded: (data) => {
        this.filters.syncTimeZoneFromSettings(data.settings);
        this.filters.pruneHabitFilter(data.habits);
        this.reminders.refreshAppBadge();
      },
      onDomainMutated: (kind, currentHabits) => {
        if (kind === 'habits') {
          this.filters.pruneHabitFilter(currentHabits);
        }
        if (kind === 'habits' || kind === 'checkins' || kind === 'tasks' || kind === 'slots') {
          this.reminders.refreshAppBadge();
        }
        this.drive.markDirty();
      },
      onBackupImported: () => {
        this.drive.resetUploadCache();
        this.drive.setPendingSync(null);
        this.drive.markDirty();
      },
    });

    this.reminders = new RemindersController({
      db: this.db,
      getSnapshot: this.domain.snapshot,
      getDbReady: this.domain.dbReady,
      getTodayDay: this.filters.todayDay,
      setTodayDay: this.filters.setTodayDay,
      getTimeZone: this.filters.timeZone,
      reloadFromDb: () => this.domain.reloadFromDb(),
      updateSettings: (mutator) => this.domain.updateSettings(mutator),
      createReminderSlot: (input) => this.domain.createReminderSlot(input),
      updateReminderSlot: (id, patch) => this.domain.updateReminderSlot(id, patch),
      deleteReminderSlot: (id) => this.domain.deleteReminderSlot(id),
      getHabitCheckins: (habitId) => untrack(() => this.domain.getHabitCheckins(habitId)),
      onInvalidateCalendarPlan: () => this.calendar.setPendingCalendarPlan(null),
      onClearCalendarError: () => this.calendar.setCalendarError(null),
    });

    this.calendar = createCalendarSyncSlice({
      session: this.session,
      calendarSync: this.calendarSync,
      reminders: this.reminders,
      getMode: this.auth.mode,
      getSnapshot: this.domain.snapshot,
      getTodayDay: this.filters.todayDay,
      getTimeZone: this.filters.timeZone,
      flushPendingWrites: () => this.domain.flushPendingWrites(),
      ensureGoogleToken: () => this.auth.ensureGoogleToken(),
      handleAuthError: (err) => this.auth.handleAuthError(err),
      closeAccountModal: () => this.auth.setAccountModalOpen(false),
      onSyncSuccessBanner: (text) => this.ui.showSuccessBanner(text),
    });

    this.drive = createDriveSyncSlice({
      db: this.db,
      session: this.session,
      driveSync: this.driveSync,
      getMode: this.auth.mode,
      getDbReady: this.domain.dbReady,
      ensureGoogleToken: () => this.auth.ensureGoogleToken(),
      handleAuthError: (err) => this.auth.handleAuthError(err),
      reloadFromDb: () => this.domain.reloadFromDb(),
      replaceSnapshot: (next) => this.domain.replaceSyncedSnapshot(next),
      readSnapshotWithEpoch: () => this.domain.readSnapshotWithEpoch(),
      getMutationEpoch: () => this.domain.getMutationEpoch(),
      commitSyncedSnapshotIfUnchanged: (expectedEpoch, next) =>
        this.domain.commitSyncedSnapshotIfUnchanged(expectedEpoch, next),
      flushPendingWrites: () => this.domain.flushPendingWrites(),
      closeAccountModal: () => this.auth.setAccountModalOpen(false),
      onBanner: (banner) => this.ui.setBanner(banner),
      onAfterAutoSync: () => this.calendar.syncCalendarQuietlyIfNeeded(),
    });

    this.views = createStoreViewSelectors({
      mode: this.auth.mode,
      dbReady: this.domain.dbReady,
      activeTab: this.filters.activeTab,
      snapshot: this.domain.snapshot,
      habits: this.domain.habits,
      checkins: this.domain.checkins,
      notes: this.domain.notes,
      tasks: this.domain.tasks,
      reminderSlots: this.domain.reminderSlots,
      getHabitCheckins: this.domain.getHabitCheckins,
      todayDay: this.filters.todayDay,
      timeZone: this.filters.timeZone,
      historySubTab: this.filters.historySubTab,
      historyHabitFilter: this.filters.historyHabitFilter,
      historyRangePreset: this.filters.historyRangePreset,
      historyCustomStartDay: this.filters.historyCustomStartDay,
      historyCustomEndDay: this.filters.historyCustomEndDay,
      tasksStatusFilter: this.filters.tasksStatusFilter,
      tasksSortMode: this.filters.tasksSortMode,
      todayHabitsSortMode: this.filters.todayHabitsSortMode,
      habitsSortMode: this.filters.habitsSortMode,
    });
  }

  public init(): void {
    this.auth.start();
    this.drive.start();
    this.reminders.start();

    void this.domain
      .initializeFromDb()
      .then(() => {
        this.drive.onDbReady();
      })
      .catch((err) => {
        this.ui.showErrorBanner(
          err instanceof Error ? err.message : 'Failed to open local IndexedDB.'
        );
        this.domain.setDbReady(true);
      });
  }

  public async clearAllData(options: ClearAllDataOptions): Promise<ClearAllDataResult> {
    await this.domain.flushPendingWrites();

    const mode = this.auth.mode();
    let clearedDriveFiles = 0;
    let clearedCalendarCalendars = 0;

    if (mode === 'google' && (options.includeDrive || options.includeCalendar)) {
      if (!this.session.hasAccessToken()) {
        await this.auth.reconnectGoogle({ suppressBanner: true, throwOnError: true });
      }
      const accessToken = this.session.getAccessToken();
      try {
        if (options.includeCalendar) {
          clearedCalendarCalendars = await this.calendarSync.deleteAllAppCalendars(
            mode,
            accessToken,
            this.reminders.reminderPrefs().calendarId
          );
        }
        if (options.includeDrive) {
          clearedDriveFiles = await this.driveSync.deleteAllRemoteData(mode, accessToken);
        }
      } catch (err) {
        this.auth.handleAuthError(err);
        throw err;
      }
    }

    await this.domain.clearLocalDatabase();
    this.drive.resetSyncState();
    this.calendar.setPendingCalendarPlan(null);
    this.calendar.setConfirmDeleteCalendarOpen(false);
    this.calendar.setCalendarError(null);
    this.reminders.resetLocalState();
    this.filters.resetPreferencesToDefaults();

    if (mode === 'google' && !options.includeDrive) {
      await this.auth.switchToEntry();
      this.filters.resetPreferencesToDefaults();
      return {
        clearedDriveFiles: 0,
        clearedCalendarCalendars,
        switchedToEntry: true,
      };
    }

    const clearedParts: string[] = ['local device data'];
    if (mode === 'google' && options.includeDrive) {
      clearedParts.push(
        clearedDriveFiles > 0
          ? `Google Drive (${clearedDriveFiles} ${clearedDriveFiles === 1 ? 'file' : 'files'})`
          : 'Google Drive app folder'
      );
    }
    if (mode === 'google' && options.includeCalendar) {
      clearedParts.push(
        clearedCalendarCalendars > 0
          ? `Google Calendar (${clearedCalendarCalendars} ${clearedCalendarCalendars === 1 ? 'calendar' : 'calendars'})`
          : 'Google Calendar reminders'
      );
    }

    const summary =
      clearedParts.length === 1
        ? `Cleared all ${clearedParts[0]}.`
        : clearedParts.length === 2
          ? `Cleared ${clearedParts[0]} and ${clearedParts[1]}.`
          : `Cleared ${clearedParts.slice(0, -1).join(', ')}, and ${clearedParts[clearedParts.length - 1]}.`;

    this.ui.showSuccessBanner(summary);

    return {
      clearedDriveFiles,
      clearedCalendarCalendars,
      switchedToEntry: false,
    };
  }

  public dispose(): void {
    this.drive.dispose();
    this.auth.dispose();
    this.reminders.dispose();
    this.views.dispose();
  }
}
