import { Task, TaskStatus } from '../types/domain';
import { normalizeCheckinValue, normalizeDailyTarget } from '../utils/domain-normalizers';

export const SNAPSHOT_MAGIC = [0x48, 0x42, 0x54, 0x31] as const; // "HBT1"
export const MIN_SUPPORTED_SNAPSHOT_VERSION = 13;
export const SNAPSHOT_FORMAT_VERSION = 13;

export function encodeScaledTarget(value: number | null | undefined): number {
  const clean = normalizeDailyTarget(value);
  return clean === null ? 0 : Math.round(clean * 100);
}

export function decodeScaledTarget(scaled: number): number | null {
  if (!Number.isFinite(scaled) || scaled <= 0) return null;
  return normalizeDailyTarget(scaled / 100);
}

export function encodeScaledValue(value: number | undefined): number {
  const clean = normalizeCheckinValue(value);
  return clean === undefined ? 0 : Math.round(clean * 100);
}

export function decodeScaledValue(scaled: number): number | undefined {
  if (!Number.isFinite(scaled) || scaled <= 0) return undefined;
  return normalizeCheckinValue(scaled / 100);
}

export function encodeTaskStatus(task: Task): number {
  const status = task.status ?? (task.done ? 'done' : 'open');
  switch (status) {
    case 'open':
      return 0;
    case 'done':
      return 1;
    case 'not_done':
      return 2;
    case 'archived':
      return 3;
  }
}

export function decodeTaskStatus(byte: number): TaskStatus {
  switch (byte) {
    case 0:
      return 'open';
    case 1:
      return 'done';
    case 2:
      return 'not_done';
    case 3:
      return 'archived';
    default:
      throw new Error(`Invalid task status byte in snapshot: ${byte}`);
  }
}
