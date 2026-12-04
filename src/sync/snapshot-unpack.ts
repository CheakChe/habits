import {
  DomainSnapshot,
  Habit,
  HabitBadge,
  HabitCheckin,
  HabitIconId,
  HabitNote,
  HabitScheduleVersion,
  ReminderSlot,
  Task,
  TrackerSettings,
} from '../types/domain';
import {
  hasMeaningfulTrackerSettings,
  normalizeDailyTarget,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
  normalizeTrackerSettings,
} from '../utils/domain-normalizers';
import { compareByCreatedAtAndId, compareByHabitIdAndDay } from '../utils/entity-helpers';
import { normalizeHabitAppearance } from '../utils/habit-appearance';
import { normalizeHabitScheduleHistory, normalizeHabitWeekdays } from '../utils/habit-schedule';
import { SnapshotBytes } from './snapshot-bytes';
import {
  MIN_SUPPORTED_SNAPSHOT_VERSION,
  SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_MAGIC,
  decodeScaledTarget,
  decodeScaledValue,
  decodeTaskStatus,
} from './snapshot-codec-helpers';
import { SnapshotReader } from './snapshot-reader';
import { StringTable } from './string-table';

function unpackV13(reader: SnapshotReader): DomainSnapshot {
  const stringTable = StringTable.readFrom(reader);

  const habitCount = reader.readVarUint();
  if (habitCount > 50_000) {
    throw new Error(`Unreasonable habit count: ${habitCount}`);
  }

  const habits: Habit[] = [];
  const checkins: HabitCheckin[] = [];

  for (let i = 0; i < habitCount; i++) {
    const id = stringTable.get(reader.readVarUint());
    const name = stringTable.get(reader.readVarUint());
    const rawColor = stringTable.get(reader.readVarUint());

    const badgeKind = reader.readUint8();
    let rawBadge: HabitBadge | undefined;
    if (badgeKind === 0) {
      rawBadge = undefined;
    } else if (badgeKind === 1) {
      rawBadge = { kind: 'icon', id: stringTable.get(reader.readVarUint()) as HabitIconId };
    } else if (badgeKind === 2) {
      rawBadge = { kind: 'emoji', value: stringTable.get(reader.readVarUint()) };
    } else {
      throw new Error(`Invalid habit badge kind in snapshot: ${badgeKind}`);
    }
    const appearance = normalizeHabitAppearance(rawColor, rawBadge);

    const weekdays = reader.readUint8();
    if (weekdays > 0x7f) {
      throw new Error(`Invalid weekdays mask: ${weekdays}`);
    }
    const wtByte = reader.readUint8();
    if (wtByte > 7) {
      throw new Error(`Invalid weeklyTarget byte in snapshot: ${wtByte}`);
    }
    const weeklyTarget = wtByte === 0 ? null : wtByte;

    const startDay = reader.readVarInt();
    const hasArchivedAt = reader.readUint8();
    if (hasArchivedAt !== 0 && hasArchivedAt !== 1) {
      throw new Error('Invalid archivedAt flag in snapshot');
    }
    const archivedAt = hasArchivedAt === 1 ? reader.readFloat64() : null;
    const createdAt = reader.readFloat64();
    const updatedAt = reader.readFloat64();

    let scheduleHistory: HabitScheduleVersion[] | undefined;
    const rawHistory: HabitScheduleVersion[] = [];
    const historyCount = reader.readVarUint();
    if (historyCount > 10_000) {
      throw new Error(`Unreasonable scheduleHistory count: ${historyCount}`);
    }
    for (let s = 0; s < historyCount; s++) {
      const fromDay = startDay + reader.readVarInt();
      const sWeekdays = reader.readUint8();
      if (sWeekdays > 0x7f) {
        throw new Error(`Invalid scheduleHistory weekdays mask: ${sWeekdays}`);
      }
      const sWtByte = reader.readUint8();
      if (sWtByte > 7) {
        throw new Error(`Invalid scheduleHistory weeklyTarget byte: ${sWtByte}`);
      }
      const sWeeklyTarget = sWtByte === 0 ? null : sWtByte;
      const sDailyTarget = decodeScaledTarget(reader.readVarUint());
      const entry: HabitScheduleVersion = {
        fromDay,
        weekdays: normalizeHabitWeekdays(sWeekdays, sWeeklyTarget),
        weeklyTarget: sWeeklyTarget,
      };
      if (sDailyTarget !== null) {
        entry.dailyTarget = sDailyTarget;
      }
      rawHistory.push(entry);
    }

    const dailyTarget = decodeScaledTarget(reader.readVarUint());
    const hasMeasuredInHistory = rawHistory.some(
      (entry) => normalizeDailyTarget(entry.dailyTarget) !== null
    );
    const unit =
      dailyTarget !== null || hasMeasuredInHistory
        ? normalizeHabitUnit(stringTable.get(reader.readVarUint()))
        : null;

    if (rawHistory.length > 0) {
      const normalized = normalizeHabitScheduleHistory(
        startDay,
        weekdays,
        weeklyTarget,
        rawHistory,
        dailyTarget
      );
      if (normalized.scheduleHistory && normalized.scheduleHistory.length > 1) {
        scheduleHistory = normalized.scheduleHistory;
      }
    }

    const slotRefCount = reader.readVarUint();
    if (slotRefCount > 1_000) {
      throw new Error(`Unreasonable habit reminderSlotIds count: ${slotRefCount}`);
    }
    const rawHabitSlotIds: string[] = [];
    for (let s = 0; s < slotRefCount; s++) {
      rawHabitSlotIds.push(stringTable.get(reader.readVarUint()));
    }
    const reminderSlotIds = normalizeReminderSlotIds(rawHabitSlotIds);

    const unpackedHabit: Habit = {
      id,
      name,
      color: appearance.color,
      weekdays,
      weeklyTarget,
      startDay,
      archivedAt,
      createdAt,
      updatedAt,
    };
    if (appearance.badge) {
      unpackedHabit.badge = appearance.badge;
    }
    if (dailyTarget !== null) {
      unpackedHabit.dailyTarget = dailyTarget;
    }
    if (unit !== null) {
      unpackedHabit.unit = unit;
    }
    if (scheduleHistory) {
      unpackedHabit.scheduleHistory = scheduleHistory;
    }
    if (reminderSlotIds.length > 0) {
      unpackedHabit.reminderSlotIds = reminderSlotIds;
    }
    habits.push(unpackedHabit);

    const checkinCount = reader.readVarUint();
    if (checkinCount > 0) {
      const minOffsetFromStart = reader.readVarInt();
      const minDay = startDay + minOffsetFromStart;
      const spanDays = reader.readVarUint();
      if (spanDays === 0 || spanDays > 200_000) {
        throw new Error(`Invalid check-in spanDays: ${spanDays}`);
      }
      const bitBytesCount = Math.ceil(spanDays / 8);
      const bitBytes = reader.readBytes(bitBytesCount);

      const habitCheckins: HabitCheckin[] = [];
      for (let c = 0; c < checkinCount; c++) {
        const dayOffset = reader.readVarUint();
        if (dayOffset >= spanDays) {
          throw new Error('Check-in day offset out of bitmask bounds');
        }
        const updatedAtDelta = reader.readVarInt();
        const done = (bitBytes[dayOffset >> 3] & (1 << (dayOffset & 7))) !== 0;
        habitCheckins.push({
          habitId: id,
          dayIndex: minDay + dayOffset,
          done,
          updatedAt: createdAt + updatedAtDelta,
        });
      }

      const valueMode = reader.readUint8();
      if (valueMode !== 0 && valueMode !== 1) {
        throw new Error(`Invalid check-in value mode in snapshot: ${valueMode}`);
      }
      if (valueMode === 1) {
        for (let c = 0; c < checkinCount; c++) {
          const val = decodeScaledValue(reader.readVarUint());
          if (val !== undefined) {
            habitCheckins[c].value = val;
          }
        }
      }

      for (const hc of habitCheckins) {
        checkins.push(hc);
      }
    }
  }

  const noteCount = reader.readVarUint();
  if (noteCount > 100_000) {
    throw new Error(`Unreasonable note count: ${noteCount}`);
  }
  const notes: HabitNote[] = [];
  for (let i = 0; i < noteCount; i++) {
    const habitId = stringTable.get(reader.readVarUint());
    const dayIndex = reader.readVarInt();
    const text = stringTable.get(reader.readVarUint());
    const updatedAt = reader.readFloat64();
    notes.push({ habitId, dayIndex, text, updatedAt });
  }

  const taskCount = reader.readVarUint();
  if (taskCount > 100_000) {
    throw new Error(`Unreasonable task count: ${taskCount}`);
  }
  const tasks: Task[] = [];
  for (let i = 0; i < taskCount; i++) {
    const id = stringTable.get(reader.readVarUint());
    const title = stringTable.get(reader.readVarUint());
    const note = stringTable.get(reader.readVarUint());
    const hasDueDay = reader.readUint8();
    if (hasDueDay !== 0 && hasDueDay !== 1) {
      throw new Error('Invalid dueDay flag in snapshot');
    }
    const dueDay = hasDueDay === 1 ? reader.readVarInt() : null;
    const doneByte = reader.readUint8();
    if (doneByte !== 0 && doneByte !== 1) {
      throw new Error('Invalid task done flag in snapshot');
    }
    const hasDeletedAt = reader.readUint8();
    if (hasDeletedAt !== 0 && hasDeletedAt !== 1) {
      throw new Error('Invalid task deletedAt flag in snapshot');
    }
    const deletedAt = hasDeletedAt === 1 ? reader.readFloat64() : null;
    const hasCompleted = reader.readUint8();
    if (hasCompleted !== 0 && hasCompleted !== 1) {
      throw new Error('Invalid task completedDay flag in snapshot');
    }
    const explicitCompletedDay = hasCompleted === 1 ? reader.readVarInt() : null;
    const repByte = reader.readUint8();
    if (repByte !== 0 && repByte !== 1) {
      throw new Error('Invalid task repeatable flag in snapshot');
    }
    const repeatable = repByte === 1;
    const status = decodeTaskStatus(reader.readUint8());
    const createdAt = reader.readFloat64();
    const updatedAt = reader.readFloat64();

    const slotRefCount = reader.readVarUint();
    if (slotRefCount > 1_000) {
      throw new Error(`Unreasonable task reminderSlotIds count: ${slotRefCount}`);
    }
    const rawTaskSlotIds: string[] = [];
    for (let s = 0; s < slotRefCount; s++) {
      rawTaskSlotIds.push(stringTable.get(reader.readVarUint()));
    }
    const taskReminderSlotIds = normalizeReminderSlotIds(rawTaskSlotIds);

    const done = status === 'done';
    const completedDay = done ? explicitCompletedDay : null;
    const unpackedTask: Task = {
      id,
      title,
      note,
      dueDay,
      done,
      status,
      completedDay,
      repeatable,
      deletedAt,
      createdAt,
      updatedAt,
    };
    if (taskReminderSlotIds.length > 0) {
      unpackedTask.reminderSlotIds = taskReminderSlotIds;
    }
    tasks.push(unpackedTask);
  }

  const reminderSlots: ReminderSlot[] = [];
  const slotCount = reader.readVarUint();
  if (slotCount > 10_000) {
    throw new Error(`Unreasonable reminder slot count: ${slotCount}`);
  }
  for (let i = 0; i < slotCount; i++) {
    const id = stringTable.get(reader.readVarUint()).trim();
    const label = normalizeReminderSlotLabel(stringTable.get(reader.readVarUint()));
    const time = normalizeReminderSlotTime(stringTable.get(reader.readVarUint()));
    const hasDeletedAt = reader.readUint8();
    if (hasDeletedAt !== 0 && hasDeletedAt !== 1) {
      throw new Error('Invalid reminder slot deletedAt flag in snapshot');
    }
    const deletedAt = hasDeletedAt === 1 ? reader.readFloat64() : null;
    const createdAt = reader.readFloat64();
    const updatedAt = reader.readFloat64();
    if (id.length > 0) {
      reminderSlots.push({
        id,
        label,
        time,
        deletedAt,
        createdAt,
        updatedAt,
      });
    }
  }
  reminderSlots.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  let settings: TrackerSettings | undefined;
  const hasSettings = reader.readUint8();
  if (hasSettings !== 0 && hasSettings !== 1) {
    throw new Error('Invalid settings presence flag in snapshot');
  }
  if (hasSettings === 1) {
    const timeZone = stringTable.get(reader.readVarUint());
    const timeZoneUpdatedAt = reader.readFloat64();
    const flags = reader.readUint8();
    if (flags > 0x0f) {
      throw new Error(`Invalid settings flags byte in snapshot: ${flags}`);
    }
    const calendarEnabled = (flags & 1) !== 0;
    const hasLegacyTaskSlotId = (flags & 2) !== 0;
    const hasCalendarId = (flags & 4) !== 0;
    const hasCalendarTimeZone = (flags & 8) !== 0;

    if (hasLegacyTaskSlotId) {
      stringTable.get(reader.readVarUint());
    }
    const horizonDays = reader.readUint8();
    if (horizonDays < 1 || horizonDays > 7) {
      throw new Error(`Invalid settings horizonDays byte in snapshot: ${horizonDays}`);
    }
    const calendarId = hasCalendarId ? stringTable.get(reader.readVarUint()) : null;
    const calendarTimeZone = hasCalendarTimeZone ? stringTable.get(reader.readVarUint()) : null;
    const remindersUpdatedAt = reader.readFloat64();

    const normalized = normalizeTrackerSettings({
      timeZone,
      timeZoneUpdatedAt,
      horizonDays,
      calendarEnabled,
      calendarId,
      calendarTimeZone,
      remindersUpdatedAt,
    });
    if (hasMeaningfulTrackerSettings(normalized)) {
      settings = normalized;
    }
  }

  if (reader.remaining !== 0) {
    throw new Error(`Trailing unread bytes in snapshot: ${reader.remaining}`);
  }

  habits.sort(compareByCreatedAtAndId);
  checkins.sort(compareByHabitIdAndDay);
  notes.sort(compareByHabitIdAndDay);
  tasks.sort(compareByCreatedAtAndId);

  return {
    habits,
    checkins,
    notes,
    tasks,
    ...(reminderSlots.length > 0 ? { reminderSlots } : {}),
    ...(settings ? { settings } : {}),
  };
}

export function unpackSnapshot(bytes: Uint8Array): DomainSnapshot {
  if (bytes.byteLength < SNAPSHOT_MAGIC.length + 1 + 4) {
    throw new Error('Snapshot is too short or empty');
  }

  const payloadEnd = bytes.byteLength - 4;
  const payload = bytes.subarray(0, payloadEnd);
  const expectedChecksum = SnapshotBytes.computeChecksum(payload);
  const checksumView = new DataView(bytes.buffer, bytes.byteOffset + payloadEnd, 4);
  const actualChecksum = checksumView.getUint32(0, false);
  if (actualChecksum !== expectedChecksum) {
    throw new Error('Snapshot checksum mismatch (corrupt data)');
  }

  const reader = new SnapshotReader(payload);
  for (let i = 0; i < SNAPSHOT_MAGIC.length; i++) {
    if (reader.readUint8() !== SNAPSHOT_MAGIC[i]) {
      throw new Error('Invalid snapshot header magic');
    }
  }
  const version = reader.readUint8();
  if (version < MIN_SUPPORTED_SNAPSHOT_VERSION) {
    throw new Error(
      `Unsupported snapshot version: ${version} (minimum supported: ${MIN_SUPPORTED_SNAPSHOT_VERSION})`
    );
  }
  if (version > SNAPSHOT_FORMAT_VERSION) {
    throw new Error(
      `Unsupported snapshot version: ${version} (newer than supported ${SNAPSHOT_FORMAT_VERSION}; please update the app)`
    );
  }

  switch (version) {
    case 13:
      return unpackV13(reader);
    default:
      throw new Error(`Unsupported snapshot version: ${version}`);
  }
}
