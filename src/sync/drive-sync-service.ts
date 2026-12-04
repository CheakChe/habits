import { DomainSnapshot, SessionMode } from '../types/domain';
import {
  ConfirmUploadOptions,
  DriveRevisionInspectResult,
  DriveRevisionListResult,
  DriveRevisionRestoreResult,
  MAX_REVISIONS_TO_KEEP,
  SnapshotSummary,
  SyncPreparationResult,
} from '../types/sync';
import { NonRetryableError, bytesEqual } from '../utils/helpers';
import {
  ConcurrentSyncError,
  DriveApiClient,
  DriveFileMeta,
  DriveRemoteMeta,
} from './drive-api-client';
import { packSnapshot, unpackSnapshot } from './snapshot-codec';
import { mergeSnapshots, rebaseSnapshotForRestore } from './snapshot-merger';

export { ConcurrentSyncError, MAX_REVISIONS_TO_KEEP };
export type {
  DriveRevisionInspectResult,
  DriveRevisionListResult,
  DriveRevisionRestoreResult,
  SnapshotSummary,
  SyncPreparationResult,
};

export class DriveSyncService {
  private readonly api: DriveApiClient;
  private lastSyncedBytes: Uint8Array | null = null;
  private lastKnownRemoteMeta: DriveRemoteMeta | null = null;

  constructor(api: DriveApiClient = new DriveApiClient()) {
    this.api = api;
  }

  public async isRemoteUnchanged(
    mode: SessionMode | null,
    accessToken: string | null
  ): Promise<boolean> {
    const known = this.lastKnownRemoteMeta;
    if (!known || (!known.version && !known.modifiedTime)) {
      return false;
    }
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const remoteFiles = await this.api.findSnapshotFiles(token);
    if (remoteFiles.length !== 1) {
      return false;
    }
    const primary = remoteFiles[0];
    if (primary.id !== known.fileId) {
      return false;
    }
    if (known.version !== null && primary.version !== known.version) {
      return false;
    }
    if (known.modifiedTime !== null && primary.modifiedTime !== known.modifiedTime) {
      return false;
    }
    return true;
  }

  private buildSummary(snapshot: DomainSnapshot, byteSize: number): SnapshotSummary {
    return {
      habitsCount: snapshot.habits.length,
      checkinsCount: snapshot.checkins.length,
      notesCount: snapshot.notes.length,
      tasksCount: snapshot.tasks.filter((t) => t.deletedAt === null).length,
      byteSize,
    };
  }

  public async prepareSync(
    mode: SessionMode | null,
    accessToken: string | null,
    localSnapshot: DomainSnapshot
  ): Promise<SyncPreparationResult> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const localBytes = packSnapshot(localSnapshot);

    const remoteFiles = await this.api.findSnapshotFiles(token);

    if (remoteFiles.length === 0) {
      return {
        status: 'needs-upload-confirm',
        mergedSnapshot: localSnapshot,
        mergedBytes: localBytes,
        remoteFileId: null,
        remoteVersion: null,
        remoteModifiedTime: null,
        duplicateFileIds: [],
        localChanged: false,
        summary: this.buildSummary(localSnapshot, localBytes.byteLength),
      };
    }

    const decodedFiles: Array<{
      meta: DriveFileMeta;
      bytes: Uint8Array;
      snapshot: DomainSnapshot;
    }> = [];
    const emptyFileIds: string[] = [];

    for (const file of remoteFiles) {
      const remoteBytes = await this.api.downloadSnapshotBytes(token, file.id);
      if (remoteBytes.byteLength === 0) {
        emptyFileIds.push(file.id);
        continue;
      }
      try {
        const snapshot = unpackSnapshot(remoteBytes);
        decodedFiles.push({ meta: file, bytes: remoteBytes, snapshot });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Corrupt snapshot';
        throw new NonRetryableError(
          `Remote Drive snapshot could not be read (${message}). Local data was kept intact.`
        );
      }
    }

    if (decodedFiles.length === 0) {
      throw new NonRetryableError('Remote Drive snapshot is empty. Local data was kept intact.');
    }

    const primary = decodedFiles[0];
    const duplicateFileIds = [...decodedFiles.slice(1).map((d) => d.meta.id), ...emptyFileIds];

    let mergedSnapshot = localSnapshot;
    for (const entry of decodedFiles) {
      mergedSnapshot = mergeSnapshots(mergedSnapshot, entry.snapshot);
    }

    const mergedBytes = packSnapshot(mergedSnapshot);

    const localChanged = !bytesEqual(localBytes, mergedBytes);
    const remoteDiffers = !bytesEqual(primary.bytes, mergedBytes);
    const hasDuplicates = duplicateFileIds.length > 0;
    const matchesLastUpload =
      this.lastSyncedBytes !== null && bytesEqual(this.lastSyncedBytes, mergedBytes);

    if (!hasDuplicates && (!remoteDiffers || (matchesLastUpload && !localChanged))) {
      this.lastSyncedBytes = mergedBytes;
      this.lastKnownRemoteMeta = {
        fileId: primary.meta.id,
        version: primary.meta.version ?? null,
        modifiedTime: primary.meta.modifiedTime ?? null,
      };
      return {
        status: 'up-to-date',
        mergedSnapshot,
        mergedBytes,
        remoteFileId: primary.meta.id,
        remoteVersion: primary.meta.version ?? null,
        remoteModifiedTime: primary.meta.modifiedTime ?? null,
        duplicateFileIds: [],
        localChanged,
        summary: this.buildSummary(mergedSnapshot, mergedBytes.byteLength),
      };
    }

    return {
      status: 'needs-upload-confirm',
      mergedSnapshot,
      mergedBytes,
      remoteFileId: primary.meta.id,
      remoteVersion: primary.meta.version ?? null,
      remoteModifiedTime: primary.meta.modifiedTime ?? null,
      duplicateFileIds,
      localChanged,
      summary: this.buildSummary(mergedSnapshot, mergedBytes.byteLength),
    };
  }

  public async confirmAndUpload(
    mode: SessionMode | null,
    accessToken: string | null,
    preparation: SyncPreparationResult,
    options: ConfirmUploadOptions = {}
  ): Promise<void> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const {
      mergedBytes,
      remoteFileId,
      remoteVersion,
      remoteModifiedTime,
      duplicateFileIds = [],
    } = preparation;

    if (
      this.lastSyncedBytes &&
      bytesEqual(this.lastSyncedBytes, mergedBytes) &&
      remoteFileId &&
      duplicateFileIds.length === 0
    ) {
      return;
    }

    // Pre-upload check closes the modal review window by verifying remote metadata
    // right before PATCH; any residual ~100-300ms network race is recoverable via
    // preserved Drive revisions (MAX_REVISIONS_TO_KEEP) and snapshot merging on next sync.
    if (!options.skipPrecheck) {
      const latestFiles = await this.api.findSnapshotFiles(token);
      if (remoteFileId === null && latestFiles.length > 0) {
        throw new ConcurrentSyncError(
          'Another device created a Google Drive snapshot while you were reviewing.'
        );
      }
      if (remoteFileId !== null) {
        const latestPrimary = latestFiles.find((f) => f.id === remoteFileId);
        if (!latestPrimary) {
          throw new ConcurrentSyncError(
            'Remote Google Drive snapshot changed. Re-merging changes.'
          );
        }
        const versionChanged =
          remoteVersion !== null &&
          latestPrimary.version !== undefined &&
          latestPrimary.version !== remoteVersion;
        const timeChanged =
          remoteModifiedTime !== null &&
          latestPrimary.modifiedTime !== undefined &&
          latestPrimary.modifiedTime !== remoteModifiedTime;
        const knownDuplicates = new Set(duplicateFileIds);
        const unexpectedDuplicate = latestFiles.some(
          (f) => f.id !== remoteFileId && !knownDuplicates.has(f.id)
        );
        if (versionChanged || timeChanged || unexpectedDuplicate) {
          throw new ConcurrentSyncError(
            'Another device updated Google Drive while you were reviewing.'
          );
        }
      }
    }

    const uploadedMeta = await this.api.uploadMultipartSnapshot(token, remoteFileId, mergedBytes);
    this.lastSyncedBytes = mergedBytes;
    if (uploadedMeta) {
      this.lastKnownRemoteMeta = uploadedMeta;
    } else if (remoteFileId) {
      this.lastKnownRemoteMeta = null;
    }

    for (const dupId of duplicateFileIds) {
      await this.api.deleteDriveFileBestEffort(token, dupId);
    }

    if (remoteFileId !== null && !options.skipRevisionPrune) {
      await this.api.pruneOldRevisionsBestEffort(token, remoteFileId, MAX_REVISIONS_TO_KEEP);
    }
  }

  public async listRevisions(
    mode: SessionMode | null,
    accessToken: string | null
  ): Promise<DriveRevisionListResult> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const remoteFiles = await this.api.findSnapshotFiles(token);
    if (remoteFiles.length === 0) {
      return { fileId: null, revisions: [] };
    }
    const primary = remoteFiles[0];
    const revisions = await this.api.fetchRevisionsForFile(token, primary.id);
    return { fileId: primary.id, revisions };
  }

  public async inspectRevision(
    mode: SessionMode | null,
    accessToken: string | null,
    fileId: string,
    revisionId: string
  ): Promise<DriveRevisionInspectResult> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const bytes = await this.api.downloadRevisionBytes(token, fileId, revisionId);
    if (bytes.byteLength === 0) {
      throw new NonRetryableError('Selected Drive revision is empty.');
    }

    let snapshot: DomainSnapshot;
    try {
      snapshot = unpackSnapshot(bytes);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Corrupt revision';
      throw new NonRetryableError(`Selected Drive revision could not be read (${message}).`);
    }

    return {
      fileId,
      revisionId,
      snapshot,
      bytes,
      summary: this.buildSummary(snapshot, bytes.byteLength),
    };
  }

  public async restoreRevision(
    mode: SessionMode | null,
    accessToken: string | null,
    fileId: string,
    revisionId: string,
    localSnapshot: DomainSnapshot
  ): Promise<DriveRevisionRestoreResult> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const inspected = await this.inspectRevision(mode, accessToken, fileId, revisionId);

    const againstSnapshots: DomainSnapshot[] = [localSnapshot];
    try {
      const headBytes = await this.api.downloadSnapshotBytes(token, fileId);
      if (headBytes.byteLength > 0) {
        againstSnapshots.push(unpackSnapshot(headBytes));
      }
    } catch {
      // Current remote HEAD might be the corrupted file we are rolling back from.
    }

    const restoredSnapshot = rebaseSnapshotForRestore(inspected.snapshot, againstSnapshots);
    const restoredBytes = packSnapshot(restoredSnapshot);

    const uploadedMeta = await this.api.uploadMultipartSnapshot(token, fileId, restoredBytes);
    this.lastSyncedBytes = restoredBytes;
    this.lastKnownRemoteMeta = uploadedMeta ?? null;
    await this.api.pruneOldRevisionsBestEffort(token, fileId, MAX_REVISIONS_TO_KEEP);

    return {
      fileId,
      revisionId,
      restoredSnapshot,
      restoredBytes,
      summary: this.buildSummary(restoredSnapshot, restoredBytes.byteLength),
    };
  }

  public async deleteAllRemoteData(
    mode: SessionMode | null,
    accessToken: string | null
  ): Promise<number> {
    const token = this.api.ensureGoogleAccess(mode, accessToken);
    const deletedCount = await this.api.deleteAllAppDataFiles(token);
    this.resetUploadCache();
    return deletedCount;
  }

  public resetUploadCache(): void {
    this.lastSyncedBytes = null;
    this.lastKnownRemoteMeta = null;
  }
}
