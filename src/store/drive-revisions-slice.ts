import { Accessor, createSignal } from 'solid-js';
import { SessionManager } from '../auth/session-manager';
import { HabitDatabase } from '../db/habit-database';
import { DriveSyncService } from '../sync/drive-sync-service';
import { DomainSnapshot, SessionMode } from '../types/domain';
import { DriveRevisionInspectResult, DriveRevisionMeta } from '../types/sync';
import { StatusBanner } from './ui-slice';

export interface DriveRevisionsSliceDeps {
  db: HabitDatabase;
  session: SessionManager;
  driveSync: DriveSyncService;
  getMode: Accessor<SessionMode | null>;
  ensureGoogleToken: () => Promise<boolean>;
  handleAuthError: (err: unknown) => boolean;
  flushPendingWrites: () => Promise<void>;
  applySnapshotReplacement: (next: DomainSnapshot) => Promise<void>;
  closeAccountModal: () => void;
  onBanner: (banner: StatusBanner | null) => void;
  onRevisionRestored: () => void;
}

export interface DriveRevisionsSlice {
  revisionsModalOpen: Accessor<boolean>;
  revisionsLoading: Accessor<boolean>;
  revisionsError: Accessor<string | null>;
  revisionsFileId: Accessor<string | null>;
  revisions: Accessor<DriveRevisionMeta[]>;
  inspectingRevisionId: Accessor<string | null>;
  inspectedRevision: Accessor<DriveRevisionInspectResult | null>;
  restoringRevision: Accessor<boolean>;
  closeDriveRevisions: () => void;
  openDriveRevisions: () => Promise<void>;
  inspectDriveRevision: (revisionId: string) => Promise<void>;
  restoreDriveRevision: (revisionId: string) => Promise<void>;
}

export function createDriveRevisionsSlice(deps: DriveRevisionsSliceDeps): DriveRevisionsSlice {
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
      await deps.applySnapshotReplacement(result.restoredSnapshot);
      deps.onRevisionRestored();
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
    revisionsModalOpen,
    revisionsLoading,
    revisionsError,
    revisionsFileId,
    revisions,
    inspectingRevisionId,
    inspectedRevision,
    restoringRevision,
    closeDriveRevisions,
    openDriveRevisions,
    inspectDriveRevision,
    restoreDriveRevision,
  };
}
