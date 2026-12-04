import { DomainSnapshot } from './domain';

export const MAX_REVISIONS_TO_KEEP = 10;

export interface DriveRevisionMeta {
  id: string;
  modifiedTime?: string;
  size?: number;
  keepForever?: boolean;
}

export interface SnapshotSummary {
  habitsCount: number;
  checkinsCount: number;
  notesCount: number;
  tasksCount: number;
  byteSize: number;
}

export interface SyncPreparationResult {
  status: 'up-to-date' | 'needs-upload-confirm';
  mergedSnapshot: DomainSnapshot;
  mergedBytes: Uint8Array;
  remoteFileId: string | null;
  remoteVersion: string | null;
  remoteModifiedTime: string | null;
  duplicateFileIds?: string[];
  localChanged: boolean;
  summary: SnapshotSummary;
}

export interface ConfirmUploadOptions {
  skipPrecheck?: boolean;
  skipRevisionPrune?: boolean;
}

export interface DriveRevisionListResult {
  fileId: string | null;
  revisions: DriveRevisionMeta[];
}

export interface DriveRevisionInspectResult {
  fileId: string;
  revisionId: string;
  snapshot: DomainSnapshot;
  bytes: Uint8Array;
  summary: SnapshotSummary;
}

export interface DriveRevisionRestoreResult {
  fileId: string;
  revisionId: string;
  restoredSnapshot: DomainSnapshot;
  restoredBytes: Uint8Array;
  summary: SnapshotSummary;
}

export interface DesiredReminderEvent {
  dayIndex: number;
  slotId: string;
  slotLabel: string;
  slotTime: string;
  dateStr: string;
  summary: string;
  description: string;
  habitsCount?: number;
  tasksCount?: number;
  startDateTime: string;
  endDateTime: string;
  timeZone: string;
  signature: string;
}

export interface CalendarSyncPlan {
  calendarId: string | null;
  willCreateCalendar: boolean;
  willUpdateCalendarTz: boolean;
  duplicateCalendarIds: string[];
  timeZone: string;
  todayDay: number;
  todayCleared: boolean;
  toCreate: DesiredReminderEvent[];
  toUpdate: { existingId: string; desired: DesiredReminderEvent }[];
  toDelete: { existingId: string; summary: string; dayIndex: number | null }[];
  unchangedCount: number;
  targetSignature: string;
  desiredEvents: DesiredReminderEvent[];
}

export interface CalendarSyncApplyResult {
  calendarId: string;
  timeZone: string;
  created: number;
  updated: number;
  deleted: number;
  duplicatesRemoved: number;
  targetSignature: string;
}
