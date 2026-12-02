import { Accessor, Setter, createSignal, untrack } from 'solid-js';
import { SessionManager } from '../auth/session-manager';
import { HabitDatabase } from '../db/habit-database';
import { ConcurrentSyncError, DriveSyncService } from '../sync/drive-sync-service';
import { DomainSnapshot, SessionMode, hasMeaningfulTrackerSettings } from '../types/domain';
import {
  DriveRevisionInspectResult,
  DriveRevisionMeta,
  SyncPreparationResult,
} from '../types/sync';
import { PreferencesStorage } from './preferences-store';
import { StatusBanner } from './ui-slice';

export interface DriveSyncSliceDeps {
  db: HabitDatabase;
  session: SessionManager;
  driveSync: DriveSyncService;
  getMode: Accessor<SessionMode | null>;
  getDbReady?: Accessor<boolean>;
  ensureGoogleToken: () => Promise<boolean>;
  handleAuthError: (err: unknown) => boolean;
  reloadFromDb: () => Promise<void>;
  replaceSnapshot?: (snapshot: DomainSnapshot) => Promise<void>;
  readSnapshotWithEpoch?: () => Promise<{ snapshot: DomainSnapshot; epoch: number }>;
  getMutationEpoch?: () => number;
  commitSyncedSnapshotIfUnchanged?: (
    expectedEpoch: number,
    snapshot: DomainSnapshot
  ) => Promise<boolean>;
  flushPendingWrites: () => Promise<void>;
  closeAccountModal: () => void;
  onBanner: (banner: StatusBanner | null) => void;
  onAfterAutoSync?: () => Promise<void> | void;
}

export interface DriveSyncSlice {
  syncBusy: Accessor<boolean>;
  autoSyncEnabled: Accessor<boolean>;
  dirty: Accessor<boolean>;
  lastSyncedAt: Accessor<number | null>;
  lastSyncError: Accessor<string | null>;
  isOnline: Accessor<boolean>;
  pendingSync: Accessor<SyncPreparationResult | null>;
  setPendingSync: Setter<SyncPreparationResult | null>;
  revisionsModalOpen: Accessor<boolean>;
  revisionsLoading: Accessor<boolean>;
  revisionsError: Accessor<string | null>;
  revisionsFileId: Accessor<string | null>;
  revisions: Accessor<DriveRevisionMeta[]>;
  inspectingRevisionId: Accessor<string | null>;
  inspectedRevision: Accessor<DriveRevisionInspectResult | null>;
  restoringRevision: Accessor<boolean>;
  start: () => void;
  dispose: () => void;
  onDbReady: () => void;
  onAuthenticated: () => void;
  markDirty: () => void;
  setAutoSyncEnabled: (enabled: boolean) => void;
  resetSyncState: () => void;
  resetUploadCache: () => void;
  startDriveSync: () => Promise<void>;
  cancelPendingSync: () => void;
  confirmUploadSync: () => Promise<void>;
  closeDriveRevisions: () => void;
  openDriveRevisions: () => Promise<void>;
  inspectDriveRevision: (revisionId: string) => Promise<void>;
  restoreDriveRevision: (revisionId: string) => Promise<void>;
}

const MAX_SYNC_RACE_RETRIES = 4;
const AUTO_SYNC_DEBOUNCE_MS = 3500;
const VISIBILITY_CHECK_THROTTLE_MS = 60_000;
const REVISION_PRUNE_INTERVAL_MS = 10 * 60_000;

function isSnapshotEmpty(snapshot: DomainSnapshot): boolean {
  return (
    snapshot.habits.length === 0 &&
    snapshot.checkins.length === 0 &&
    snapshot.notes.length === 0 &&
    snapshot.tasks.length === 0 &&
    (snapshot.reminderSlots?.length ?? 0) === 0 &&
    (!snapshot.settings || !hasMeaningfulTrackerSettings(snapshot.settings))
  );
}

function readNavigatorOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function createDriveSyncSlice(deps: DriveSyncSliceDeps): DriveSyncSlice {
  const initialLocal = PreferencesStorage.readLocalDriveSyncState();
  const [syncBusy, setSyncBusy] = createSignal(false);
  const [autoSyncEnabled, setAutoSyncEnabledSignal] = createSignal(initialLocal.autoSyncEnabled);
  const [dirty, setDirtySignal] = createSignal(initialLocal.dirty);
  const [lastSyncedAt, setLastSyncedAtSignal] = createSignal<number | null>(
    initialLocal.lastSyncedAt
  );
  const [lastSyncError, setLastSyncError] = createSignal<string | null>(null);
  const [isOnline, setIsOnline] = createSignal(readNavigatorOnline());

  const [pendingState, setPendingState] = createSignal<{
    result: SyncPreparationResult;
    epoch: number;
  } | null>(null);
  const pendingSync = (): SyncPreparationResult | null => pendingState()?.result ?? null;
  const setPendingSync: Setter<SyncPreparationResult | null> = (
    value:
      | SyncPreparationResult
      | null
      | ((prev: SyncPreparationResult | null) => SyncPreparationResult | null)
  ) => {
    const prev = untrack(() => pendingState()?.result ?? null);
    const next = typeof value === 'function' ? value(prev) : value;
    if (next === null) {
      setPendingState(null);
      return null;
    }
    setPendingState({
      result: next,
      epoch: deps.getMutationEpoch?.() ?? 0,
    });
    return next;
  };
  const [revisionsModalOpen, setRevisionsModalOpen] = createSignal(false);
  const [revisionsLoading, setRevisionsLoading] = createSignal(false);
  const [revisionsError, setRevisionsError] = createSignal<string | null>(null);
  const [revisionsFileId, setRevisionsFileId] = createSignal<string | null>(null);
  const [revisions, setRevisions] = createSignal<DriveRevisionMeta[]>([]);
  const [inspectingRevisionId, setInspectingRevisionId] = createSignal<string | null>(null);
  const [inspectedRevision, setInspectedRevision] = createSignal<DriveRevisionInspectResult | null>(
    null
  );
  const [restoringRevision, setRestoringRevision] = createSignal(false);

  let debounceTimer: number | null = null;
  let inFlightSync: Promise<void> | null = null;
  let lastBackgroundCheckAt = 0;
  let lastRevisionPruneAt = 0;
  let listenersAttached = false;
  let disposed = false;

  const persistDriveState = (
    nextAutoSync = untrack(autoSyncEnabled),
    nextDirty = untrack(dirty),
    nextLastSynced = untrack(lastSyncedAt)
  ): void => {
    PreferencesStorage.persistLocalDriveSyncState({
      autoSyncEnabled: nextAutoSync,
      dirty: nextDirty,
      lastSyncedAt: nextLastSynced,
    });
  };

  const setDirty = (value: boolean): void => {
    setDirtySignal(value);
    persistDriveState(untrack(autoSyncEnabled), value, untrack(lastSyncedAt));
  };

  const markSyncedClean = (timestamp: number = Date.now()): void => {
    setDirtySignal(false);
    setLastSyncedAtSignal(timestamp);
    setLastSyncError(null);
    persistDriveState(untrack(autoSyncEnabled), false, timestamp);
  };

  const clearDebounceTimer = (): void => {
    if (debounceTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const resetUploadCache = (): void => {
    deps.driveSync.resetUploadCache();
    lastRevisionPruneAt = 0;
    lastBackgroundCheckAt = 0;
  };

  const resetSyncState = (): void => {
    clearDebounceTimer();
    resetUploadCache();
    setPendingState(null);
    setLastSyncError(null);
    setDirtySignal(false);
    setLastSyncedAtSignal(null);
    persistDriveState(untrack(autoSyncEnabled), false, null);
  };

  const isDbReady = (): boolean => (deps.getDbReady ? deps.getDbReady() : true);

  const applySnapshotReplacement = async (next: DomainSnapshot): Promise<void> => {
    if (deps.replaceSnapshot) {
      await deps.replaceSnapshot(next);
    } else {
      await deps.db.replaceSnapshot(next);
      await deps.reloadFromDb();
    }
  };

  const prepareAndApplyLocalMerge = async (): Promise<{
    result: SyncPreparationResult;
    epoch: number;
  }> => {
    for (let attempt = 0; attempt <= MAX_SYNC_RACE_RETRIES; attempt += 1) {
      let currentSnapshot: DomainSnapshot;
      let epochBefore: number;
      if (deps.readSnapshotWithEpoch) {
        const read = await deps.readSnapshotWithEpoch();
        currentSnapshot = read.snapshot;
        epochBefore = read.epoch;
      } else {
        await deps.flushPendingWrites();
        currentSnapshot = await deps.db.getAllSnapshot();
        epochBefore = deps.getMutationEpoch?.() ?? 0;
      }

      const result = await deps.driveSync.prepareSync(
        deps.getMode(),
        deps.session.getAccessToken(),
        currentSnapshot
      );

      if (result.localChanged) {
        if (deps.commitSyncedSnapshotIfUnchanged) {
          const committed = await deps.commitSyncedSnapshotIfUnchanged(
            epochBefore,
            result.mergedSnapshot
          );
          if (!committed) {
            if (attempt < MAX_SYNC_RACE_RETRIES) {
              continue;
            }
            throw new Error(
              'Local changes kept occurring during Google Drive sync. Please try syncing again.'
            );
          }
        } else {
          await applySnapshotReplacement(result.mergedSnapshot);
        }
        return {
          result,
          epoch: deps.getMutationEpoch?.() ?? epochBefore,
        };
      }

      await deps.flushPendingWrites();
      const currentEpoch = deps.getMutationEpoch?.() ?? epochBefore;
      if (currentEpoch !== epochBefore) {
        if (attempt < MAX_SYNC_RACE_RETRIES) {
          continue;
        }
        throw new Error(
          'Local changes kept occurring during Google Drive sync. Please try syncing again.'
        );
      }

      return { result, epoch: currentEpoch };
    }

    throw new Error('Google Drive sync could not converge due to concurrent local edits.');
  };

  const runSerialized = (task: () => Promise<void>): Promise<void> => {
    const prev = inFlightSync ?? Promise.resolve();
    const next = prev.then(task, task).finally(() => {
      if (inFlightSync === next) {
        inFlightSync = null;
      }
    });
    inFlightSync = next;
    return next;
  };

  const scheduleDebouncedAutoSync = (): void => {
    clearDebounceTimer();
    if (
      disposed ||
      !autoSyncEnabled() ||
      deps.getMode() !== 'google' ||
      !isDbReady() ||
      !deps.session.hasAccessToken() ||
      !isOnline()
    ) {
      return;
    }
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void runAutoSync({ forceFullCheck: true });
    }, AUTO_SYNC_DEBOUNCE_MS);
  };

  const executeAutoSyncPass = async (options: {
    forceFullCheck: boolean;
    interactive: boolean;
  }): Promise<void> => {
    if (
      disposed ||
      deps.getMode() !== 'google' ||
      !isDbReady() ||
      !deps.session.hasAccessToken() ||
      !untrack(isOnline)
    ) {
      return;
    }

    setSyncBusy(true);
    try {
      await deps.flushPendingWrites();

      if (!options.forceFullCheck && !untrack(dirty)) {
        const unchanged =
          (await deps.driveSync.isRemoteUnchanged?.(
            deps.getMode(),
            deps.session.getAccessToken()
          )) ?? false;
        if (unchanged) {
          markSyncedClean();
          lastBackgroundCheckAt = Date.now();
          await deps.onAfterAutoSync?.();
          return;
        }
      }

      let syncedCleanly = false;
      for (let attempt = 0; attempt <= MAX_SYNC_RACE_RETRIES; attempt += 1) {
        const prepared = await prepareAndApplyLocalMerge();

        if (prepared.result.status === 'up-to-date') {
          const currentEpoch = deps.getMutationEpoch?.() ?? prepared.epoch;
          if (currentEpoch === prepared.epoch) {
            markSyncedClean();
            syncedCleanly = true;
          } else {
            setDirty(true);
            scheduleDebouncedAutoSync();
          }
          break;
        }

        if (
          !options.interactive &&
          prepared.result.remoteFileId === null &&
          isSnapshotEmpty(prepared.result.mergedSnapshot)
        ) {
          markSyncedClean();
          syncedCleanly = true;
          break;
        }

        const now = Date.now();
        const shouldPruneRevisions =
          lastRevisionPruneAt === 0 || now - lastRevisionPruneAt >= REVISION_PRUNE_INTERVAL_MS;

        try {
          await deps.driveSync.confirmAndUpload(
            deps.getMode(),
            deps.session.getAccessToken(),
            prepared.result,
            {
              skipPrecheck: true,
              skipRevisionPrune: !shouldPruneRevisions,
            }
          );
          if (shouldPruneRevisions) {
            lastRevisionPruneAt = Date.now();
          }
          const currentEpoch = deps.getMutationEpoch?.() ?? prepared.epoch;
          if (currentEpoch === prepared.epoch) {
            markSyncedClean();
            syncedCleanly = true;
          } else {
            setDirty(true);
            if (attempt < MAX_SYNC_RACE_RETRIES) {
              continue;
            }
            scheduleDebouncedAutoSync();
          }
          break;
        } catch (err) {
          if (err instanceof ConcurrentSyncError && attempt < MAX_SYNC_RACE_RETRIES) {
            continue;
          }
          throw err;
        }
      }

      lastBackgroundCheckAt = Date.now();
      if (syncedCleanly) {
        await deps.onAfterAutoSync?.();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive sync failed.';
      const wasAuthError = deps.handleAuthError(err);
      if (wasAuthError) {
        setLastSyncError(null);
        if (options.interactive) {
          deps.onBanner({ kind: 'error', text: msg });
        }
        return;
      }
      setLastSyncError(msg);
      if (options.interactive) {
        deps.onBanner({ kind: 'error', text: msg });
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const runAutoSync = (options: { forceFullCheck: boolean }): Promise<void> => {
    if (
      disposed ||
      !untrack(autoSyncEnabled) ||
      deps.getMode() !== 'google' ||
      !isDbReady() ||
      !deps.session.hasAccessToken() ||
      !untrack(isOnline)
    ) {
      return Promise.resolve();
    }
    return runSerialized(() =>
      untrack(() =>
        executeAutoSyncPass({ forceFullCheck: options.forceFullCheck, interactive: false })
      )
    );
  };

  const runManualConfirmFlow = async (): Promise<void> => {
    if (deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    await runSerialized(async () => {
      setSyncBusy(true);
      deps.onBanner(null);

      try {
        const prepared = await prepareAndApplyLocalMerge();

        if (prepared.result.status === 'up-to-date') {
          const currentEpoch = deps.getMutationEpoch?.() ?? prepared.epoch;
          if (currentEpoch === prepared.epoch) {
            markSyncedClean();
          }
          deps.onBanner({
            kind: 'success',
            text: prepared.result.localChanged
              ? 'Downloaded and merged snapshot from Google Drive.'
              : 'Already up to date with Google Drive.',
          });
          return;
        }

        setPendingState(prepared);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Drive sync failed.';
        deps.handleAuthError(err);
        setLastSyncError(msg);
        deps.onBanner({ kind: 'error', text: msg });
      } finally {
        setSyncBusy(false);
      }
    });
  };

  const startDriveSync = async (): Promise<void> => {
    if (deps.getMode() !== 'google') return;

    if (!autoSyncEnabled()) {
      await runManualConfirmFlow();
      return;
    }

    clearDebounceTimer();
    if (!(await deps.ensureGoogleToken())) return;
    deps.onBanner(null);
    await runSerialized(() =>
      untrack(() => executeAutoSyncPass({ forceFullCheck: true, interactive: true }))
    );
  };

  const markDirty = (): void => {
    if (deps.getMode() !== 'google') return;
    setDirty(true);
    setLastSyncError(null);
    if (autoSyncEnabled()) {
      scheduleDebouncedAutoSync();
    }
  };

  const setAutoSyncEnabled = (enabled: boolean): void => {
    setAutoSyncEnabledSignal(enabled);
    persistDriveState(enabled, untrack(dirty), untrack(lastSyncedAt));
    if (!enabled) {
      clearDebounceTimer();
      return;
    }
    setPendingState(null);
    if (deps.getMode() === 'google' && isDbReady() && deps.session.hasAccessToken() && isOnline()) {
      void runAutoSync({ forceFullCheck: untrack(dirty) });
    }
  };

  const onDbReady = (): void => {
    if (
      !disposed &&
      autoSyncEnabled() &&
      deps.getMode() === 'google' &&
      deps.session.hasAccessToken() &&
      isOnline()
    ) {
      void runAutoSync({ forceFullCheck: true });
    }
  };

  const onAuthenticated = (): void => {
    if (!disposed && autoSyncEnabled() && isDbReady() && isOnline()) {
      clearDebounceTimer();
      void runAutoSync({ forceFullCheck: true });
    }
  };

  const handleOnline = (): void => {
    setIsOnline(true);
    if (
      !disposed &&
      autoSyncEnabled() &&
      deps.getMode() === 'google' &&
      isDbReady() &&
      deps.session.hasAccessToken()
    ) {
      void runAutoSync({ forceFullCheck: untrack(dirty) });
    }
  };

  const handleOffline = (): void => {
    setIsOnline(false);
    clearDebounceTimer();
  };

  const handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (
      disposed ||
      !autoSyncEnabled() ||
      deps.getMode() !== 'google' ||
      !isDbReady() ||
      !deps.session.hasAccessToken() ||
      !isOnline()
    ) {
      return;
    }

    if (document.visibilityState === 'hidden') {
      if (debounceTimer !== null && untrack(dirty)) {
        clearDebounceTimer();
        void runAutoSync({ forceFullCheck: true });
      }
      return;
    }

    if (document.visibilityState === 'visible') {
      const now = Date.now();
      if (untrack(dirty) || now - lastBackgroundCheckAt >= VISIBILITY_CHECK_THROTTLE_MS) {
        lastBackgroundCheckAt = now;
        void runAutoSync({ forceFullCheck: untrack(dirty) });
      }
    }
  };

  const start = (): void => {
    disposed = false;
    setIsOnline(readNavigatorOnline());
    if (listenersAttached) return;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = true;
  };

  const dispose = (): void => {
    disposed = true;
    clearDebounceTimer();
    if (!listenersAttached) return;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = false;
  };

  const cancelPendingSync = (): void => {
    setPendingState(null);
  };

  const confirmUploadSync = async (): Promise<void> => {
    const state = pendingState();
    if (!state) return;

    setSyncBusy(true);
    deps.onBanner(null);
    try {
      await deps.flushPendingWrites();
      if (deps.getMutationEpoch && deps.getMutationEpoch() !== state.epoch) {
        const refreshed = await prepareAndApplyLocalMerge();
        if (refreshed.result.status === 'up-to-date') {
          setPendingState(null);
          if ((deps.getMutationEpoch?.() ?? refreshed.epoch) === refreshed.epoch) {
            markSyncedClean();
          }
          deps.onBanner({
            kind: 'success',
            text: 'Local changes merged cleanly with Google Drive.',
          });
          return;
        }
        setPendingState(refreshed);
        deps.onBanner({
          kind: 'error',
          text: 'Local changes occurred after preparing sync. Changes were merged — confirm upload again.',
        });
        return;
      }

      await deps.driveSync.confirmAndUpload(
        deps.getMode(),
        deps.session.getAccessToken(),
        state.result
      );
      setPendingState(null);
      if ((deps.getMutationEpoch?.() ?? state.epoch) === state.epoch) {
        markSyncedClean();
      }
      deps.onBanner({
        kind: 'success',
        text: 'Snapshot uploaded to Google Drive.',
      });
    } catch (err) {
      if (err instanceof ConcurrentSyncError) {
        try {
          const rePrepared = await prepareAndApplyLocalMerge();
          if (rePrepared.result.status === 'up-to-date') {
            setPendingState(null);
            if ((deps.getMutationEpoch?.() ?? rePrepared.epoch) === rePrepared.epoch) {
              markSyncedClean();
            }
            deps.onBanner({
              kind: 'success',
              text: 'Another device updated Drive first. Merged remote changes cleanly.',
            });
          } else {
            setPendingState(rePrepared);
            deps.onBanner({
              kind: 'error',
              text: 'Another device updated Drive while you were reviewing. Changes were merged — confirm upload again.',
            });
          }
          return;
        } catch (retryErr) {
          setPendingState(null);
          const retryMsg =
            retryErr instanceof Error
              ? retryErr.message
              : 'Google Drive sync failed after concurrent update.';
          if (!deps.handleAuthError(retryErr)) {
            setLastSyncError(retryMsg);
          }
          deps.onBanner({
            kind: 'error',
            text: retryMsg,
          });
          return;
        }
      }

      const msg = err instanceof Error ? err.message : 'Upload to Google Drive failed.';
      if (!deps.handleAuthError(err)) {
        setLastSyncError(msg);
      }
      setPendingState(null);
      deps.onBanner({ kind: 'error', text: msg });
    } finally {
      setSyncBusy(false);
    }
  };

  const closeDriveRevisions = (): void => {
    setRevisionsModalOpen(false);
    setRevisionsError(null);
    setInspectedRevision(null);
    setInspectingRevisionId(null);
  };

  const openDriveRevisions = async (): Promise<void> => {
    if (deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    deps.closeAccountModal();
    setRevisionsModalOpen(true);
    setRevisionsError(null);
    setInspectedRevision(null);
    setInspectingRevisionId(null);
    setRevisionsLoading(true);

    try {
      const result = await deps.driveSync.listRevisions(
        deps.getMode(),
        deps.session.getAccessToken()
      );
      setRevisionsFileId(result.fileId);
      setRevisions(result.revisions);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Drive version history.';
      deps.handleAuthError(err);
      setRevisionsError(msg);
    } finally {
      setRevisionsLoading(false);
    }
  };

  const inspectDriveRevision = async (revisionId: string): Promise<void> => {
    const fileId = revisionsFileId();
    if (!fileId || deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    setInspectingRevisionId(revisionId);
    setRevisionsError(null);
    try {
      const inspected = await deps.driveSync.inspectRevision(
        deps.getMode(),
        deps.session.getAccessToken(),
        fileId,
        revisionId
      );
      setInspectedRevision(inspected);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to inspect Drive revision.';
      deps.handleAuthError(err);
      setRevisionsError(msg);
      setInspectedRevision(null);
    } finally {
      setInspectingRevisionId(null);
    }
  };

  const restoreDriveRevision = async (revisionId: string): Promise<void> => {
    const fileId = revisionsFileId();
    if (!fileId || deps.getMode() !== 'google') return;
    if (!(await deps.ensureGoogleToken())) return;

    setRestoringRevision(true);
    setRevisionsError(null);
    try {
      await deps.flushPendingWrites();
      const localSnapshot = await deps.db.getAllSnapshot();
      const result = await deps.driveSync.restoreRevision(
        deps.getMode(),
        deps.session.getAccessToken(),
        fileId,
        revisionId,
        localSnapshot
      );
      await applySnapshotReplacement(result.restoredSnapshot);
      markSyncedClean();
      setPendingSync(null);
      closeDriveRevisions();
      deps.onBanner({
        kind: 'success',
        text: `Restored Drive version (${result.summary.habitsCount} habits, ${result.summary.tasksCount} tasks) and saved as latest.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to restore Drive revision.';
      deps.handleAuthError(err);
      setRevisionsError(msg);
    } finally {
      setRestoringRevision(false);
    }
  };

  return {
    syncBusy,
    autoSyncEnabled,
    dirty,
    lastSyncedAt,
    lastSyncError,
    isOnline,
    pendingSync,
    setPendingSync,
    revisionsModalOpen,
    revisionsLoading,
    revisionsError,
    revisionsFileId,
    revisions,
    inspectingRevisionId,
    inspectedRevision,
    restoringRevision,
    start,
    dispose,
    onDbReady,
    onAuthenticated,
    markDirty,
    setAutoSyncEnabled,
    resetSyncState,
    resetUploadCache,
    startDriveSync,
    cancelPendingSync,
    confirmUploadSync,
    closeDriveRevisions,
    openDriveRevisions,
    inspectDriveRevision,
    restoreDriveRevision,
  };
}
