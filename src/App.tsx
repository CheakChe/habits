import { For, JSX, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { BlockedTabView } from './ui/BlockedTabView';
import { EntryView } from './ui/EntryView';
import { HabitsView } from './ui/HabitsView';
import { HistoryView } from './ui/HistoryView';
import {
  CheckIcon,
  CloseIcon,
  CloudSyncIcon,
  DriveIcon,
  HabitsTabIcon,
  HistoryTabIcon,
  TasksTabIcon,
  TodayTabIcon,
  WifiOffIcon,
} from './ui/Icons';
import { AccountModal } from './ui/modals/AccountModal';
import { DriveRevisionsModal } from './ui/modals/DriveRevisionsModal';
import { HabitModal } from './ui/modals/HabitModal';
import { RemindersModal } from './ui/modals/RemindersModal';
import { SyncConfirmModal } from './ui/modals/SyncConfirmModal';
import { TaskModal } from './ui/modals/TaskModal';
import { TasksView } from './ui/TasksView';
import { TodayView } from './ui/TodayView';
import { Task } from './types/domain';
import { Helpers } from './utils/helpers';
import { OfflineBanner, PWAInstallButton } from './ui/PwaControls';
import { ProfilerOverlay } from './ui/ProfilerOverlay';
import { TrackerStore } from './store/tracker-store';
import { SingleTabLock, TabLockStatus } from './utils/single-tab-lock';

const NAV_ITEMS = [
  { id: 'today', label: 'Today', icon: TodayTabIcon },
  { id: 'habits', label: 'Habits', icon: HabitsTabIcon },
  { id: 'tasks', label: 'Tasks', icon: TasksTabIcon },
  { id: 'history', label: 'Progress', icon: HistoryTabIcon },
] as const;

export default function App(): JSX.Element {
  const store = new TrackerStore();
  const [profilerOpen, setProfilerOpen] = createSignal(false);
  const [tabStatus, setTabStatus] = createSignal<TabLockStatus>('checking');
  const [retryFeedbackCount, setRetryFeedbackCount] = createSignal(0);

  let mounted = false;
  let storeInitialized = false;
  let globalKeyListenerAttached = false;

  const handleSaveHabit = async (
    data: Parameters<typeof store.domain.saveHabit>[0]
  ): Promise<void> => {
    await store.domain.saveHabit(data, store.ui.editingHabit()?.id ?? null);
  };

  const handleSaveTask = async (
    data: Parameters<typeof store.domain.saveTask>[0]
  ): Promise<void> => {
    const targetId =
      store.ui.taskModalMode() === 'edit' ? (store.ui.editingTask()?.id ?? null) : null;
    await store.domain.saveTask(data, targetId);
  };

  const handleToggleTask = async (task: Task): Promise<void> => {
    const { savedTask, markedDone } = await store.domain.toggleTaskDone(task);
    if (markedDone && savedTask.repeatable) {
      store.ui.openNextTaskOccurrence(savedTask, store.filters.todayDay());
    }
  };

  const handleExportBackup = async () => {
    const exported = await store.domain.exportBackup();
    store.ui.showSuccessBanner(
      `Backup exported (${Helpers.formatByteSize(exported.bytes.byteLength)}).`
    );
    return exported;
  };

  const handleImportBackup = async (bytes: Uint8Array): Promise<void> => {
    const { importedHabits, importedTasks } = await store.domain.importBackup(bytes);
    store.ui.showSuccessBanner(
      `Backup merged (${importedHabits} habits, ${importedTasks} tasks imported).`
    );
  };

  const handleClearAllData = async (opts: {
    includeDrive: boolean;
    includeCalendar: boolean;
  }): Promise<void> => {
    await store.clearAllData(opts);
  };

  const handleGlobalKeyDown = (event: KeyboardEvent) => {
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === 'F9' || event.code === 'F9')
    ) {
      event.preventDefault();
      setProfilerOpen((prev) => !prev);
    }
  };

  const ensureStoreInitialized = () => {
    if (storeInitialized || tabLock.isDisposed()) return;
    storeInitialized = true;
    store.init();
    if (typeof window !== 'undefined' && !globalKeyListenerAttached) {
      window.addEventListener('keydown', handleGlobalKeyDown);
      globalKeyListenerAttached = true;
    }
  };

  const tabLock = new SingleTabLock({
    onStatusChange: (status) => {
      setTabStatus(status);
      if (status === 'acquired') {
        setRetryFeedbackCount(0);
        if (mounted) {
          ensureStoreInitialized();
        }
      }
    },
  });
  tabLock.start();

  const handleRetryTabLock = async () => {
    const status = await tabLock.retry();
    if (status === 'blocked') {
      setRetryFeedbackCount((count) => count + 1);
    }
  };

  onMount(() => {
    mounted = true;
    if (tabLock.getStatus() === 'acquired') {
      ensureStoreInitialized();
    }
  });

  onCleanup(() => {
    tabLock.dispose();
    if (globalKeyListenerAttached && typeof window !== 'undefined') {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      globalKeyListenerAttached = false;
    }
    if (storeInitialized) {
      store.dispose();
    }
  });

  return (
    <Show
      when={tabStatus() === 'acquired'}
      fallback={
        <Show
          when={tabStatus() === 'blocked'}
          fallback={<div class="min-h-screen bg-canvas text-ink" />}
        >
          <BlockedTabView
            onRetry={() => void handleRetryTabLock()}
            retryFeedbackCount={retryFeedbackCount()}
          />
        </Show>
      }
    >
      <Show
        when={store.auth.mode() !== null}
        fallback={
          <EntryView
            onSelectGuest={() => store.auth.selectGuest()}
            onSelectGoogle={() => store.auth.selectGoogle()}
            onPreloadGoogle={() => store.auth.preloadGisScript()}
            isSigningIn={store.auth.isSigningIn()}
            error={store.auth.authError()}
          />
        }
      >
        <div class="min-h-screen overflow-x-clip bg-canvas pb-24 text-ink md:pb-12">
          {/* Top Bar Contract: 3 zones separated by gap-8 */}
          <header class="sticky top-0 z-30 h-14 border-b border-white/[0.08] bg-canvas/85 backdrop-blur-md">
            <div class="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
              {/* Zone 1: Brand Wordmark */}
              <button
                type="button"
                onClick={() => store.filters.setActiveTab('today')}
                class="shrink-0 cursor-pointer font-display text-lg font-semibold tracking-tight whitespace-nowrap text-ink"
              >
                Habits
              </button>

              {/* Zone 2: 4 single-line nav links */}
              <nav
                aria-label="Primary navigation"
                class="hidden items-center gap-6 text-sm font-medium md:flex"
              >
                <For each={NAV_ITEMS}>
                  {(item) => (
                    <button
                      type="button"
                      onClick={() => store.filters.setActiveTab(item.id)}
                      class={`shrink-0 cursor-pointer border-b-2 py-1.5 whitespace-nowrap transition-colors ${
                        store.filters.activeTab() === item.id
                          ? 'border-accent text-ink'
                          : 'border-transparent text-ink-subtle hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </button>
                  )}
                </For>
              </nav>

              {/* Zone 3: Primary action (+ optional install trigger when available) */}
              <div class="flex shrink-0 items-center gap-2">
                <PWAInstallButton variant="compact" />
                <Show
                  when={store.auth.mode() === 'google'}
                  fallback={
                    <button
                      type="button"
                      onClick={() => store.auth.setAccountModalOpen(true)}
                      class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-elevated"
                    >
                      <DriveIcon class="h-3.5 w-3.5 text-ink-subtle" />
                      <span>Guest Mode</span>
                    </button>
                  }
                >
                  {(() => {
                    const autoEnabled = () => store.drive.autoSyncEnabled();
                    const busy = () => store.drive.syncBusy();
                    const online = () => store.drive.isOnline();
                    const hasToken = () => store.auth.hasGoogleToken();
                    const dirty = () => store.drive.dirty();
                    const syncErr = () => store.drive.lastSyncError();

                    const buttonClass = () => {
                      if (!autoEnabled()) {
                        return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-accent px-3.5 text-xs font-medium whitespace-nowrap text-white transition-colors hover:bg-accent-hover disabled:opacity-50';
                      }
                      if (busy() || !online()) {
                        return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-secondary transition-colors hover:bg-surface-elevated disabled:opacity-60';
                      }
                      if (!hasToken()) {
                        return dirty()
                          ? 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 text-xs font-medium whitespace-nowrap text-warning-soft transition-colors hover:bg-warning/15'
                          : 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-subtle transition-colors hover:bg-surface-elevated hover:text-ink';
                      }
                      if (syncErr()) {
                        return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3.5 text-xs font-medium whitespace-nowrap text-danger-soft transition-colors hover:bg-danger/15';
                      }
                      if (dirty()) {
                        return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-accent/35 bg-accent/10 px-3.5 text-xs font-medium whitespace-nowrap text-accent-tint transition-colors hover:bg-accent/15';
                      }
                      return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-subtle transition-colors hover:bg-surface-elevated hover:text-ink';
                    };

                    const label = () => {
                      if (!autoEnabled()) {
                        return busy()
                          ? 'Syncing...'
                          : hasToken()
                            ? 'Sync Drive'
                            : 'Reconnect Drive';
                      }
                      if (busy()) return 'Syncing...';
                      if (!online()) return 'Offline';
                      if (!hasToken()) return dirty() ? 'Tap to sync' : 'Drive paused';
                      if (syncErr()) return 'Retry sync';
                      if (dirty()) return 'Saving...';
                      return 'Synced';
                    };

                    const tooltip = () => {
                      if (!autoEnabled()) {
                        return 'Manual Drive sync (right-click for account)';
                      }
                      if (syncErr()) return syncErr()!;
                      if (!online()) return 'Offline — edits saved locally';
                      if (!hasToken()) {
                        return dirty()
                          ? 'Session expired — tap to sign in and sync pending changes'
                          : 'Tap to reconnect Google Drive (right-click for account)';
                      }
                      if (dirty()) return 'Pending sync — tap to sync immediately';
                      const ts = store.drive.lastSyncedAt();
                      return ts
                        ? `Last synced ${new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · Click to sync now, right-click for account`
                        : 'Up to date · Click to sync now, right-click for account';
                    };

                    return (
                      <button
                        type="button"
                        onClick={() => void store.drive.startDriveSync()}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          store.auth.setAccountModalOpen(true);
                        }}
                        disabled={busy()}
                        title={tooltip()}
                        class={buttonClass()}
                      >
                        <Show
                          when={autoEnabled() && !busy() && !online()}
                          fallback={
                            <Show
                              when={
                                autoEnabled() &&
                                !busy() &&
                                online() &&
                                hasToken() &&
                                !dirty() &&
                                !syncErr()
                              }
                              fallback={
                                <CloudSyncIcon
                                  class={`h-3.5 w-3.5 ${busy() ? 'animate-pulse' : ''}`}
                                />
                              }
                            >
                              <CheckIcon class="h-3.5 w-3.5 text-accent-soft" />
                            </Show>
                          }
                        >
                          <WifiOffIcon class="h-3.5 w-3.5 text-warning-soft" />
                        </Show>
                        <span>{label()}</span>
                      </button>
                    );
                  })()}
                </Show>
              </div>
            </div>
          </header>

          {/* Main Viewport */}
          <main class="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6 sm:pt-8">
            <OfflineBanner />

            <Show when={store.auth.mode() === 'google'}>
              <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-ink-subtle">
                <span class="break-anywhere min-w-0">
                  {store.auth.googleEmail()
                    ? `Google Mode (${store.auth.googleEmail()}) · Private Drive snapshots`
                    : 'Google Sync Mode · Snapshot stored in private app folder'}
                </span>
                <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
                  <button
                    type="button"
                    onClick={() => store.calendar.openRemindersModal()}
                    class={`shrink-0 cursor-pointer whitespace-nowrap ${
                      store.calendar.isCalendarSyncNeeded()
                        ? 'text-warning hover:underline'
                        : 'text-ink-subtle hover:text-ink'
                    }`}
                  >
                    {store.calendar.isCalendarSyncNeeded() ? 'Reminders · Sync' : 'Reminders'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void store.drive.openDriveRevisions()}
                    class="shrink-0 cursor-pointer whitespace-nowrap text-ink-subtle hover:text-ink"
                  >
                    Version History
                  </button>
                  <button
                    type="button"
                    onClick={() => store.auth.setAccountModalOpen(true)}
                    class="shrink-0 cursor-pointer whitespace-nowrap text-accent-soft hover:underline"
                  >
                    Account &amp; Mode
                  </button>
                </div>
              </div>
            </Show>

            <Show when={store.ui.banner()}>
              {(banner) => (
                <div
                  role="status"
                  class={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
                    banner().kind === 'error'
                      ? 'border-danger/25 bg-danger/10 text-danger-soft'
                      : 'border-accent/30 bg-accent/10 text-accent-tint'
                  }`}
                >
                  <span class="break-anywhere min-w-0 flex-1">{banner().text}</span>
                  <button
                    type="button"
                    onClick={() => store.ui.clearBanner()}
                    aria-label="Dismiss message"
                    class="shrink-0 cursor-pointer rounded-lg p-1 hover:bg-white/[0.08]"
                  >
                    <CloseIcon class="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </Show>

            <Show
              when={store.domain.dbReady()}
              fallback={
                <div class="rounded-2xl border border-white/[0.08] bg-surface p-12 text-center text-sm text-ink-subtle">
                  Opening local IndexedDB store...
                </div>
              }
            >
              <Switch>
                <Match when={store.filters.activeTab() === 'today'}>
                  <TodayView
                    snapshot={store.domain.snapshot()}
                    todayDay={store.filters.todayDay()}
                    goalsExpanded={store.filters.todayGoalsExpanded()}
                    todayData={store.views.todayData()}
                    onToggleGoalsExpanded={() => store.filters.toggleTodayGoalsExpanded()}
                    onToggleCheckin={(hId, d, next) => store.domain.toggleCheckin(hId, d, next)}
                    onSetCheckinValue={(hId, d, val) => store.domain.setCheckinValue(hId, d, val)}
                    onIncrementCheckinValue={(hId, d, delta) =>
                      store.domain.incrementCheckinValue(hId, d, delta)
                    }
                    onSaveNote={(hId, d, txt) => store.domain.saveNote(hId, d, txt)}
                    onToggleTask={(t) => handleToggleTask(t)}
                    onQuickAddTask={(title, due) => store.domain.quickAddTask(title, due)}
                    onScheduleTaskToday={(t) =>
                      store.domain.scheduleTaskForDay(t, store.filters.todayDay())
                    }
                    onOpenNewHabit={() => store.ui.openCreateHabit()}
                    onOpenEditTask={(t) => store.ui.openEditTask(t)}
                  />
                </Match>
                <Match when={store.filters.activeTab() === 'habits'}>
                  <HabitsView
                    snapshot={store.domain.snapshot()}
                    todayDay={store.filters.todayDay()}
                    habitsData={store.views.habitsData()}
                    onCreateHabit={() => store.ui.openCreateHabit()}
                    onEditHabit={(h) => store.ui.openEditHabit(h)}
                    onToggleArchive={(h) => store.domain.toggleArchiveHabit(h)}
                  />
                </Match>
                <Match when={store.filters.activeTab() === 'tasks'}>
                  <TasksView
                    snapshot={store.domain.snapshot()}
                    todayDay={store.filters.todayDay()}
                    statusFilter={store.filters.tasksStatusFilter()}
                    tasksData={store.views.tasksData()}
                    onChangeStatusFilter={(f) => store.filters.setTasksStatusFilter(f)}
                    sortMode={store.filters.tasksSortMode()}
                    onChangeSortMode={(s) => store.filters.setTasksSortMode(s)}
                    onCreateTask={(opts) => store.ui.openCreateTask(opts)}
                    onEditTask={(t) => store.ui.openEditTask(t)}
                    onToggleTask={(t) => handleToggleTask(t)}
                    onScheduleTaskToday={(t) =>
                      store.domain.scheduleTaskForDay(t, store.filters.todayDay())
                    }
                    onDeleteTask={(id) => store.domain.deleteTask(id)}
                  />
                </Match>
                <Match when={store.filters.activeTab() === 'history'}>
                  <HistoryView
                    snapshot={store.domain.snapshot()}
                    todayDay={store.filters.todayDay()}
                    timeZone={store.filters.timeZone()}
                    subTab={store.filters.historySubTab()}
                    onSelectSubTab={(tab) => store.filters.setHistorySubTab(tab)}
                    habitFilter={store.filters.historyHabitFilter()}
                    onChangeHabitFilter={(f) => store.filters.setHistoryHabitFilter(f)}
                    rangePreset={store.filters.historyRangePreset()}
                    customStartDay={store.filters.historyCustomStartDay()}
                    customEndDay={store.filters.historyCustomEndDay()}
                    onSelectRangePreset={(p) => store.filters.setHistoryRangePreset(p)}
                    onSelectCustomRange={(s, e) => store.filters.setHistoryCustomRange(s, e)}
                    onChangeTimeZone={(tz) => store.filters.setTimeZone(tz)}
                    advancedHeatmapMode={store.filters.advancedHeatmapMode()}
                    onChangeAdvancedHeatmapMode={(m) => store.filters.setAdvancedHeatmapMode(m)}
                    advancedNotesFilter={store.filters.advancedNotesFilter()}
                    onChangeAdvancedNotesFilter={(f) => store.filters.setAdvancedNotesFilter(f)}
                    analyticsSummary={store.views.historySummary()}
                    chartsReport={store.views.chartsReport()}
                    advancedReport={store.views.advancedReport()}
                    onToggleCheckin={(hId, d, next) => store.domain.toggleCheckin(hId, d, next)}
                    onSetCheckinValue={(hId, d, val) => store.domain.setCheckinValue(hId, d, val)}
                    onIncrementCheckinValue={(hId, d, delta) =>
                      store.domain.incrementCheckinValue(hId, d, delta)
                    }
                    onSaveNote={(hId, d, txt) => store.domain.saveNote(hId, d, txt)}
                  />
                </Match>
              </Switch>
            </Show>
          </main>

          {/* Mobile Bottom Tab Bar */}
          <nav
            aria-label="Mobile navigation"
            class="fixed right-0 bottom-0 left-0 z-40 grid h-16 grid-cols-4 items-center border-t border-white/[0.08] bg-canvas/92 backdrop-blur-md md:hidden"
          >
            <For each={NAV_ITEMS}>
              {(item) => (
                <button
                  type="button"
                  onClick={() => store.filters.setActiveTab(item.id)}
                  class={`flex h-full cursor-pointer flex-col items-center justify-center gap-1 text-[11px] font-medium ${
                    store.filters.activeTab() === item.id ? 'text-accent-soft' : 'text-ink-subtle'
                  }`}
                >
                  <Dynamic component={item.icon} class="h-5 w-5" />
                  <span>{item.label}</span>
                </button>
              )}
            </For>
          </nav>

          {/* Modals */}
          <HabitModal
            open={store.ui.habitModalOpen()}
            editingHabit={store.ui.editingHabit()}
            reminderSlots={store.reminders.activeReminderSlots()}
            todayDay={store.filters.todayDay()}
            onClose={() => store.ui.closeHabitModal()}
            onCreateReminderSlot={(input) => store.reminders.createReminderSlot(input)}
            onSave={handleSaveHabit}
          />
          <TaskModal
            open={store.ui.taskModalOpen()}
            mode={store.ui.taskModalMode()}
            editingTask={store.ui.editingTask()}
            prefill={store.ui.taskDraftPrefill()}
            reminderSlots={store.reminders.activeReminderSlots()}
            todayDay={store.filters.todayDay()}
            onClose={() => store.ui.closeTaskModal()}
            onCreateReminderSlot={(input) => store.reminders.createReminderSlot(input)}
            onSave={handleSaveTask}
          />
          <SyncConfirmModal
            pending={store.drive.pendingSync()}
            uploading={store.drive.syncBusy()}
            onCancel={() => store.drive.cancelPendingSync()}
            onConfirm={() => store.drive.confirmUploadSync()}
          />
          <AccountModal
            open={store.auth.accountModalOpen()}
            mode={store.auth.mode()!}
            hasGoogleToken={store.auth.hasGoogleToken()}
            googleEmail={store.auth.googleEmail()}
            autoSyncEnabled={store.drive.autoSyncEnabled()}
            driveDirty={store.drive.dirty()}
            driveLastSyncedAt={store.drive.lastSyncedAt()}
            onToggleAutoSync={(enabled) => store.drive.setAutoSyncEnabled(enabled)}
            onClose={() => store.auth.setAccountModalOpen(false)}
            onConnectGoogle={() =>
              store.auth.reconnectGoogle({ suppressBanner: true, throwOnError: true })
            }
            onSwitchToEntry={() => store.auth.switchToEntry()}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onOpenRevisions={() => store.drive.openDriveRevisions()}
            onOpenReminders={() => store.calendar.openRemindersModal()}
            onClearAllData={handleClearAllData}
          />
          <RemindersModal
            open={store.calendar.remindersModalOpen()}
            mode={store.auth.mode()!}
            hasGoogleToken={store.auth.hasGoogleToken()}
            googleEmail={store.auth.googleEmail()}
            snapshot={store.domain.snapshot()}
            todayDay={store.filters.todayDay()}
            reminderSlots={store.reminders.activeReminderSlots()}
            prefs={store.reminders.reminderPrefs()}
            badgePermission={store.reminders.badgePermission()}
            pendingToday={store.reminders.getTodayPendingSummary()}
            trackerTimeZone={store.filters.timeZone()}
            calendarSyncNeeded={store.calendar.isCalendarSyncNeeded()}
            busy={store.calendar.calendarBusy()}
            error={store.calendar.calendarError()}
            pendingPlan={store.calendar.pendingCalendarPlan()}
            confirmDeleteOpen={store.calendar.confirmDeleteCalendarOpen()}
            onClose={() => store.calendar.closeRemindersModal()}
            onToggleBadge={(enabled) => store.reminders.setBadgeEnabled(enabled)}
            onRequestBadgePermission={() => store.reminders.requestBadgePermissionAndRefresh()}
            onCreateSlot={(input) => store.reminders.createReminderSlot(input)}
            onUpdateSlot={(id, patch) => store.reminders.updateReminderSlot(id, patch)}
            onDeleteSlot={(id) => store.reminders.deleteReminderSlot(id)}
            onToggleCalendar={(enabled) => store.reminders.setCalendarEnabled(enabled)}
            onChangeTaskSlot={(slotId) => store.reminders.setTaskReminderSlotId(slotId)}
            onChangeHorizon={(d) => store.reminders.setReminderHorizonDays(d)}
            onPrepareCalendarSync={() => store.calendar.prepareCalendarSync()}
            onConfirmCalendarSync={() => store.calendar.confirmCalendarSync()}
            onCancelCalendarSync={() => store.calendar.cancelCalendarSync()}
            onRequestDeleteCalendar={() => store.calendar.requestDeleteCalendar()}
            onConfirmDeleteCalendar={() => store.calendar.confirmDeleteCalendar()}
            onCancelDeleteCalendar={() => store.calendar.cancelDeleteCalendar()}
          />
          <DriveRevisionsModal
            open={store.drive.revisionsModalOpen()}
            loading={store.drive.revisionsLoading()}
            error={store.drive.revisionsError()}
            revisions={store.drive.revisions()}
            inspectingRevisionId={store.drive.inspectingRevisionId()}
            inspectedRevision={store.drive.inspectedRevision()}
            restoring={store.drive.restoringRevision()}
            onClose={() => store.drive.closeDriveRevisions()}
            onRefresh={() => store.drive.openDriveRevisions()}
            onInspect={(revId) => store.drive.inspectDriveRevision(revId)}
            onRestore={(revId) => store.drive.restoreDriveRevision(revId)}
          />
        </div>
      </Show>
      <Show when={profilerOpen()}>
        <ProfilerOverlay onClose={() => setProfilerOpen(false)} />
      </Show>
    </Show>
  );
}
