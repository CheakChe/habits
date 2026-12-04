import { SessionManager } from '../auth/session-manager';
import { HabitDatabase } from '../db/habit-database';
import { DriveSyncService } from '../sync/drive-sync-service';
import { DomainSnapshot, SessionMode } from '../types/domain';
import { SyncPreparationResult } from '../types/sync';
import { hasMeaningfulTrackerSettings } from '../utils/domain-normalizers';

export const MAX_SYNC_RACE_RETRIES = 4;

export interface PendingSyncState {
  result: SyncPreparationResult;
  epoch: number;
}

export interface DriveSyncMergeDeps {
  db: HabitDatabase;
  session: SessionManager;
  driveSync: DriveSyncService;
  getMode: () => SessionMode | null;
  reloadFromDb: () => Promise<void>;
  replaceSnapshot?: (snapshot: DomainSnapshot) => Promise<void>;
  readSnapshotWithEpoch?: () => Promise<{ snapshot: DomainSnapshot; epoch: number }>;
  getMutationEpoch?: () => number;
  commitSyncedSnapshotIfUnchanged?: (
    expectedEpoch: number,
    snapshot: DomainSnapshot
  ) => Promise<boolean>;
  flushPendingWrites: () => Promise<void>;
}

export function isSnapshotEmpty(snapshot: DomainSnapshot): boolean {
  return (
    snapshot.habits.length === 0 &&
    snapshot.checkins.length === 0 &&
    snapshot.notes.length === 0 &&
    snapshot.tasks.length === 0 &&
    (snapshot.reminderSlots?.length ?? 0) === 0 &&
    (!snapshot.settings || !hasMeaningfulTrackerSettings(snapshot.settings))
  );
}

export async function applySnapshotReplacement(
  deps: Pick<DriveSyncMergeDeps, 'db' | 'reloadFromDb' | 'replaceSnapshot'>,
  next: DomainSnapshot
): Promise<void> {
  if (deps.replaceSnapshot) {
    await deps.replaceSnapshot(next);
  } else {
    await deps.db.replaceSnapshot(next);
    await deps.reloadFromDb();
  }
}

export async function prepareAndApplyLocalMerge(
  deps: DriveSyncMergeDeps
): Promise<PendingSyncState> {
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
        await applySnapshotReplacement(deps, result.mergedSnapshot);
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
}
