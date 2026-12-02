import { Accessor, Setter, createSignal } from 'solid-js';
import { SessionManager } from '../auth/session-manager';
import { CalendarReminderService } from '../sync/calendar-reminder-service';
import { DomainSnapshot, SessionMode } from '../types/domain';
import { CalendarSyncPlan } from '../types/sync';
import { AuthError } from '../utils/helpers';
import { ReminderPlanner } from '../utils/reminder-planner';
import { RemindersController } from './reminders-controller';

export interface CalendarSyncSliceDeps {
  session: SessionManager;
  calendarSync: CalendarReminderService;
  reminders: RemindersController;
  getMode: Accessor<SessionMode | null>;
  getSnapshot: Accessor<DomainSnapshot>;
  getTodayDay: Accessor<number>;
  getTimeZone: Accessor<string>;
  flushPendingWrites: () => Promise<void>;
  ensureGoogleToken: () => Promise<boolean>;
  handleAuthError: (err: unknown) => boolean;
  closeAccountModal: () => void;
  onSyncSuccessBanner: (text: string) => void;
}

export interface CalendarSyncSlice {
  remindersModalOpen: Accessor<boolean>;
  calendarBusy: Accessor<boolean>;
  calendarError: Accessor<string | null>;
  setCalendarError: Setter<string | null>;
  pendingCalendarPlan: Accessor<CalendarSyncPlan | null>;
  setPendingCalendarPlan: Setter<CalendarSyncPlan | null>;
  confirmDeleteCalendarOpen: Accessor<boolean>;
  setConfirmDeleteCalendarOpen: Setter<boolean>;
  isCalendarSyncNeeded: () => boolean;
  openRemindersModal: () => void;
  closeRemindersModal: () => void;
  prepareCalendarSync: () => Promise<void>;
  syncCalendarQuietlyIfNeeded: () => Promise<void>;
  cancelCalendarSync: () => void;
  confirmCalendarSync: () => Promise<void>;
  requestDeleteCalendar: () => void;
  cancelDeleteCalendar: () => void;
  confirmDeleteCalendar: () => Promise<void>;
}

export function createCalendarSyncSlice(deps: CalendarSyncSliceDeps): CalendarSyncSlice {
  const [remindersModalOpen, setRemindersModalOpen] = createSignal(false);
  const [calendarBusy, setCalendarBusy] = createSignal(false);
  const [calendarError, setCalendarError] = createSignal<string | null>(null);
  const [pendingCalendarPlan, setPendingCalendarPlan] = createSignal<CalendarSyncPlan | null>(null);
  const [confirmDeleteCalendarOpen, setConfirmDeleteCalendarOpen] = createSignal(false);

  const isCalendarSyncNeeded = (): boolean => {
    const prefs = deps.reminders.reminderPrefs();
    if (deps.getMode() !== 'google' || !prefs.calendarEnabled) {
      return false;
    }
    if (!prefs.calendarId || !prefs.lastSyncedSignature) {
      return true;
    }
    const currentSignature = ReminderPlanner.computeStateSignature(
      deps.getSnapshot(),
      deps.getTodayDay(),
      prefs,
      deps.getTimeZone()
    );
    return currentSignature !== prefs.lastSyncedSignature;
  };

  const openRemindersModal = (): void => {
    deps.closeAccountModal();
    setCalendarError(null);
    setPendingCalendarPlan(null);
    setConfirmDeleteCalendarOpen(false);
    deps.reminders.syncBadgePermission();
    setRemindersModalOpen(true);
  };

  const closeRemindersModal = (): void => {
    if (calendarBusy()) return;
    setRemindersModalOpen(false);
    setPendingCalendarPlan(null);
    setConfirmDeleteCalendarOpen(false);
    setCalendarError(null);
  };

  const prepareCalendarSync = async (): Promise<void> => {
    if (deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    setCalendarBusy(true);
    setCalendarError(null);
    setConfirmDeleteCalendarOpen(false);

    try {
      await deps.flushPendingWrites();

      const prefs = deps.reminders.reminderPrefs();
      const plan = await deps.calendarSync.prepareSyncPlan(
        deps.getMode(),
        deps.session.getAccessToken(),
        deps.getSnapshot(),
        deps.getTodayDay(),
        prefs,
        deps.getTimeZone()
      );

      const hasMutations =
        plan.willCreateCalendar ||
        plan.willUpdateCalendarTz ||
        plan.duplicateCalendarIds.length > 0 ||
        plan.toCreate.length > 0 ||
        plan.toUpdate.length > 0 ||
        plan.toDelete.length > 0;

      if (!hasMutations && plan.calendarId) {
        if (prefs.calendarId !== plan.calendarId || prefs.calendarTimeZone !== plan.timeZone) {
          await deps.reminders.updateCalendarSettings(
            { calendarId: plan.calendarId, calendarTimeZone: plan.timeZone },
            true
          );
        }
        deps.reminders.updateLocalSyncCache(plan.targetSignature, Date.now());
        setPendingCalendarPlan(null);
        deps.onSyncSuccessBanner('Google Calendar reminders are already up to date.');
        return;
      }

      setPendingCalendarPlan(plan);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to prepare Google Calendar sync.';
      deps.handleAuthError(err);
      setCalendarError(msg);
    } finally {
      setCalendarBusy(false);
    }
  };

  const syncCalendarQuietlyIfNeeded = async (): Promise<void> => {
    const prefs = deps.reminders.reminderPrefs();
    if (
      deps.getMode() !== 'google' ||
      !deps.session.hasAccessToken() ||
      !prefs.calendarEnabled ||
      !prefs.calendarId ||
      !prefs.lastSyncedSignature ||
      calendarBusy()
    ) {
      return;
    }
    if (!isCalendarSyncNeeded()) {
      return;
    }

    try {
      await deps.flushPendingWrites();
      const latestPrefs = deps.reminders.reminderPrefs();
      if (
        !latestPrefs.calendarEnabled ||
        !latestPrefs.calendarId ||
        !latestPrefs.lastSyncedSignature
      ) {
        return;
      }

      const plan = await deps.calendarSync.prepareSyncPlan(
        deps.getMode(),
        deps.session.getAccessToken(),
        deps.getSnapshot(),
        deps.getTodayDay(),
        latestPrefs,
        deps.getTimeZone()
      );

      if (plan.willCreateCalendar || plan.duplicateCalendarIds.length > 0) {
        return;
      }

      const hasMutations =
        plan.willUpdateCalendarTz ||
        plan.toCreate.length > 0 ||
        plan.toUpdate.length > 0 ||
        plan.toDelete.length > 0;

      if (!hasMutations && plan.calendarId) {
        deps.reminders.updateLocalSyncCache(plan.targetSignature, Date.now());
        return;
      }

      const result = await deps.calendarSync.applySyncPlan(
        deps.getMode(),
        deps.session.getAccessToken(),
        plan
      );
      if (
        latestPrefs.calendarId !== result.calendarId ||
        latestPrefs.calendarTimeZone !== result.timeZone
      ) {
        await deps.reminders.updateCalendarSettings(
          {
            calendarEnabled: true,
            calendarId: result.calendarId,
            calendarTimeZone: result.timeZone,
          },
          true
        );
      }
      deps.reminders.updateLocalSyncCache(result.targetSignature, Date.now());
      setPendingCalendarPlan(null);
    } catch (err) {
      if (err instanceof AuthError) {
        deps.handleAuthError(err);
      }
    }
  };

  const cancelCalendarSync = (): void => {
    if (calendarBusy()) return;
    setPendingCalendarPlan(null);
  };

  const confirmCalendarSync = async (): Promise<void> => {
    const plan = pendingCalendarPlan();
    if (!plan || deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    setCalendarBusy(true);
    setCalendarError(null);
    try {
      const result = await deps.calendarSync.applySyncPlan(
        deps.getMode(),
        deps.session.getAccessToken(),
        plan
      );
      const now = Date.now();
      await deps.reminders.updateCalendarSettings(
        {
          calendarEnabled: true,
          calendarId: result.calendarId,
          calendarTimeZone: result.timeZone,
        },
        true
      );
      deps.reminders.updateLocalSyncCache(result.targetSignature, now);
      setPendingCalendarPlan(null);
      const dupText =
        result.duplicatesRemoved > 0
          ? `, ${result.duplicatesRemoved} duplicate calendar${result.duplicatesRemoved === 1 ? '' : 's'} removed`
          : '';
      deps.onSyncSuccessBanner(
        `Google Calendar updated (${result.created} added, ${result.updated} updated, ${result.deleted} cleared${dupText}).`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update Google Calendar reminders.';
      deps.handleAuthError(err);
      setCalendarError(msg);
    } finally {
      setCalendarBusy(false);
    }
  };

  const requestDeleteCalendar = (): void => {
    setPendingCalendarPlan(null);
    setCalendarError(null);
    setConfirmDeleteCalendarOpen(true);
  };

  const cancelDeleteCalendar = (): void => {
    if (calendarBusy()) return;
    setConfirmDeleteCalendarOpen(false);
  };

  const confirmDeleteCalendar = async (): Promise<void> => {
    const calId = deps.reminders.reminderPrefs().calendarId;
    if (!calId || deps.getMode() !== 'google') {
      setConfirmDeleteCalendarOpen(false);
      return;
    }
    if (!(await deps.ensureGoogleToken())) return;

    setCalendarBusy(true);
    setCalendarError(null);
    try {
      await deps.calendarSync.deleteReminderCalendar(
        deps.getMode(),
        deps.session.getAccessToken(),
        calId
      );
      await deps.reminders.updateCalendarSettings(
        {
          calendarEnabled: false,
          calendarId: null,
          calendarTimeZone: null,
        },
        true
      );
      deps.reminders.updateLocalSyncCache(null, null);
      setConfirmDeleteCalendarOpen(false);
      setPendingCalendarPlan(null);
      deps.onSyncSuccessBanner('Habits Reminders calendar deleted from your Google Calendar.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete Google Calendar.';
      deps.handleAuthError(err);
      setCalendarError(msg);
    } finally {
      setCalendarBusy(false);
    }
  };

  return {
    remindersModalOpen,
    calendarBusy,
    calendarError,
    setCalendarError,
    pendingCalendarPlan,
    setPendingCalendarPlan,
    confirmDeleteCalendarOpen,
    setConfirmDeleteCalendarOpen,
    isCalendarSyncNeeded,
    openRemindersModal,
    closeRemindersModal,
    prepareCalendarSync,
    syncCalendarQuietlyIfNeeded,
    cancelCalendarSync,
    confirmCalendarSync,
    requestDeleteCalendar,
    cancelDeleteCalendar,
    confirmDeleteCalendar,
  };
}
