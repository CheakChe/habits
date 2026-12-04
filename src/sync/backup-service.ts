import { DomainSnapshot } from '../types/domain';
import { CivilCalendar } from '../utils/civil-calendar';
import { packSnapshot, unpackSnapshot } from './snapshot-codec';
import { mergeSnapshots } from './snapshot-merger';

export interface BackupImportResult {
  mergedSnapshot: DomainSnapshot;
  importedCounts: {
    habits: number;
    checkins: number;
    notes: number;
    tasks: number;
  };
}

export function buildBackupFilename(todayDay: number): string {
  return `habits-backup-${CivilCalendar.toInputDateValue(todayDay)}.bin`;
}

export function exportBackupBytes(snapshot: DomainSnapshot): Uint8Array {
  return packSnapshot(snapshot);
}

export function importBackupBytes(
  localSnapshot: DomainSnapshot,
  fileBytes: Uint8Array
): BackupImportResult {
  const importedSnapshot = unpackSnapshot(fileBytes);
  const mergedSnapshot = mergeSnapshots(localSnapshot, importedSnapshot);
  return {
    mergedSnapshot,
    importedCounts: {
      habits: importedSnapshot.habits.length,
      checkins: importedSnapshot.checkins.length,
      notes: importedSnapshot.notes.length,
      tasks: importedSnapshot.tasks.filter((t) => t.deletedAt === null).length,
    },
  };
}
