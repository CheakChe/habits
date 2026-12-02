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
  TaskStatus,
  TrackerSettings,
  compareByCreatedAtAndId,
  compareByHabitIdAndDay,
  hasMeaningfulTrackerSettings,
  normalizeCheckinValue,
  normalizeDailyTarget,
  normalizeHabitAppearance,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
  normalizeTrackerSettings,
  normalizeWeeklyTarget,
} from '../types/domain';
import { HabitSchedule } from '../utils/habit-schedule';
import { SnapshotBytes } from './snapshot-bytes';
import { SnapshotReader } from './snapshot-reader';
import { StringTable } from './string-table';

const MAGIC = [0x48, 0x42, 0x54, 0x31] as const; // "HBT1"
const FORMAT_VERSION = 13;

function encodeScaledTarget(value: number | null | undefined): number {
  const clean = normalizeDailyTarget(value);
  return clean === null ? 0 : Math.round(clean * 100);
}

function decodeScaledTarget(scaled: number): number | null {
  if (!Number.isFinite(scaled) || scaled <= 0) return null;
  return normalizeDailyTarget(scaled / 100);
}

function encodeScaledValue(value: number | undefined): number {
  const clean = normalizeCheckinValue(value);
  return clean === undefined ? 0 : Math.round(clean * 100);
}

function decodeScaledValue(scaled: number): number | undefined {
  if (!Number.isFinite(scaled) || scaled <= 0) return undefined;
  return normalizeCheckinValue(scaled / 100);
}

function encodeTaskStatus(task: Task): number {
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

function decodeTaskStatus(byte: number): TaskStatus {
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

export class SnapshotCodec {
  public static pack(snapshot: DomainSnapshot): Uint8Array {
    const stringTable = new StringTable();

    const sortedHabits = [...snapshot.habits].sort(compareByCreatedAtAndId);
    const sortedNotes = [...snapshot.notes].sort(compareByHabitIdAndDay);
    const sortedTasks = [...snapshot.tasks].sort(compareByCreatedAtAndId);
    const sortedSlots = [...(snapshot.reminderSlots ?? [])]
      .map((s) => ({
        ...s,
        id: s.id.trim(),
        label: normalizeReminderSlotLabel(s.label),
        time: normalizeReminderSlotTime(s.time),
        deletedAt: s.deletedAt ?? null,
      }))
      .filter((s) => s.id.length > 0)
      .sort((a, b) => a.id.localeCompare(b.id));

    const habitAppearances = new Map<string, { color: string; badge?: HabitBadge }>();
    for (const habit of sortedHabits) {
      const appearance = normalizeHabitAppearance(habit.color, habit.badge);
      habitAppearances.set(habit.id, appearance);
      stringTable.intern(habit.id);
      stringTable.intern(habit.name);
      stringTable.intern(appearance.color);
      if (appearance.badge?.kind === 'icon') {
        stringTable.intern(appearance.badge.id);
      } else if (appearance.badge?.kind === 'emoji') {
        stringTable.intern(appearance.badge.value);
      }
      if (HabitSchedule.hasAnyDailyTarget(habit)) {
        stringTable.intern(normalizeHabitUnit(habit.unit) ?? '');
      }
      for (const slotId of normalizeReminderSlotIds(habit.reminderSlotIds)) {
        stringTable.intern(slotId);
      }
    }
    for (const note of sortedNotes) {
      stringTable.intern(note.habitId);
      stringTable.intern(note.text);
    }
    for (const task of sortedTasks) {
      stringTable.intern(task.id);
      stringTable.intern(task.title);
      stringTable.intern(task.note);
      for (const slotId of normalizeReminderSlotIds(task.reminderSlotIds)) {
        stringTable.intern(slotId);
      }
    }
    for (const slot of sortedSlots) {
      stringTable.intern(slot.id);
      stringTable.intern(slot.label);
      stringTable.intern(slot.time);
    }

    const hasSettings = hasMeaningfulTrackerSettings(snapshot.settings);
    const normalizedSettings = hasSettings ? normalizeTrackerSettings(snapshot.settings) : null;
    if (normalizedSettings) {
      stringTable.intern(normalizedSettings.timeZone);
      if (normalizedSettings.taskReminderSlotId !== null) {
        stringTable.intern(normalizedSettings.taskReminderSlotId);
      }
      if (normalizedSettings.calendarId !== null) {
        stringTable.intern(normalizedSettings.calendarId);
      }
      if (normalizedSettings.calendarTimeZone !== null) {
        stringTable.intern(normalizedSettings.calendarTimeZone);
      }
    }

    const checkinsByHabit = new Map<string, HabitCheckin[]>();
    for (const checkin of snapshot.checkins) {
      const list = checkinsByHabit.get(checkin.habitId) ?? [];
      list.push(checkin);
      checkinsByHabit.set(checkin.habitId, list);
    }

    const body = new SnapshotBytes(512);
    for (const m of MAGIC) {
      body.writeUint8(m);
    }
    body.writeUint8(FORMAT_VERSION);

    stringTable.writeTo(body);

    // Habits + bitmasked check-ins per habit
    body.writeVarUint(sortedHabits.length);
    for (const habit of sortedHabits) {
      const appearance = habitAppearances.get(habit.id)!;
      body.writeVarUint(stringTable.intern(habit.id));
      body.writeVarUint(stringTable.intern(habit.name));
      body.writeVarUint(stringTable.intern(appearance.color));
      if (!appearance.badge) {
        body.writeUint8(0);
      } else if (appearance.badge.kind === 'icon') {
        body.writeUint8(1);
        body.writeVarUint(stringTable.intern(appearance.badge.id));
      } else if (appearance.badge.kind === 'emoji') {
        body.writeUint8(2);
        body.writeVarUint(stringTable.intern(appearance.badge.value));
      } else {
        body.writeUint8(0);
      }
      body.writeUint8(habit.weekdays & 0x7f);
      body.writeUint8(normalizeWeeklyTarget(habit.weeklyTarget) ?? 0);
      body.writeVarInt(habit.startDay);

      if (habit.archivedAt !== null) {
        body.writeUint8(1);
        body.writeFloat64(habit.archivedAt);
      } else {
        body.writeUint8(0);
      }

      body.writeFloat64(habit.createdAt);
      body.writeFloat64(habit.updatedAt);

      const normalizedHistory = HabitSchedule.normalizeHistory(
        habit.startDay,
        habit.weekdays,
        habit.weeklyTarget,
        habit.scheduleHistory,
        habit.dailyTarget
      );
      const historyEntries = normalizedHistory.scheduleHistory;
      if (!historyEntries || historyEntries.length <= 1) {
        body.writeVarUint(0);
      } else {
        body.writeVarUint(historyEntries.length);
        for (const entry of historyEntries) {
          body.writeVarInt(entry.fromDay - habit.startDay);
          body.writeUint8(entry.weekdays & 0x7f);
          body.writeUint8(normalizeWeeklyTarget(entry.weeklyTarget) ?? 0);
          body.writeVarUint(encodeScaledTarget(entry.dailyTarget));
        }
      }

      const cleanDailyTarget = normalizedHistory.dailyTarget;
      body.writeVarUint(encodeScaledTarget(cleanDailyTarget));
      const hasMeasured =
        cleanDailyTarget !== null ||
        (historyEntries?.some((entry) => normalizeDailyTarget(entry.dailyTarget) !== null) ??
          false);
      if (hasMeasured) {
        body.writeVarUint(stringTable.intern(normalizeHabitUnit(habit.unit) ?? ''));
      }

      const habitSlotIds = normalizeReminderSlotIds(habit.reminderSlotIds);
      body.writeVarUint(habitSlotIds.length);
      for (const slotId of habitSlotIds) {
        body.writeVarUint(stringTable.intern(slotId));
      }

      const habitCheckins = (checkinsByHabit.get(habit.id) ?? []).sort(
        (a, b) => a.dayIndex - b.dayIndex
      );

      if (habitCheckins.length === 0) {
        body.writeVarUint(0);
      } else {
        const minDay = habitCheckins[0].dayIndex;
        const maxDay = habitCheckins[habitCheckins.length - 1].dayIndex;
        const spanDays = maxDay - minDay + 1;
        const bitBytesCount = Math.ceil(spanDays / 8);
        const bitBytes = new Uint8Array(bitBytesCount);

        let hasValues = false;
        for (const entry of habitCheckins) {
          if (entry.done) {
            const bitPos = entry.dayIndex - minDay;
            bitBytes[bitPos >> 3] |= 1 << (bitPos & 7);
          }
          if (normalizeCheckinValue(entry.value) !== undefined) {
            hasValues = true;
          }
        }

        body.writeVarUint(habitCheckins.length);
        body.writeVarInt(minDay - habit.startDay);
        body.writeVarUint(spanDays);
        body.writeBytes(bitBytes);

        for (const entry of habitCheckins) {
          body.writeVarUint(entry.dayIndex - minDay);
          body.writeVarInt(entry.updatedAt - habit.createdAt);
        }

        if (hasValues) {
          body.writeUint8(1);
          for (const entry of habitCheckins) {
            body.writeVarUint(encodeScaledValue(entry.value));
          }
        } else {
          body.writeUint8(0);
        }
      }
    }

    // Habit day notes
    body.writeVarUint(sortedNotes.length);
    for (const note of sortedNotes) {
      body.writeVarUint(stringTable.intern(note.habitId));
      body.writeVarInt(note.dayIndex);
      body.writeVarUint(stringTable.intern(note.text));
      body.writeFloat64(note.updatedAt);
    }

    // Tasks
    body.writeVarUint(sortedTasks.length);
    for (const task of sortedTasks) {
      body.writeVarUint(stringTable.intern(task.id));
      body.writeVarUint(stringTable.intern(task.title));
      body.writeVarUint(stringTable.intern(task.note));
      if (task.dueDay !== null) {
        body.writeUint8(1);
        body.writeVarInt(task.dueDay);
      } else {
        body.writeUint8(0);
      }
      body.writeUint8(task.done ? 1 : 0);
      if (task.deletedAt !== null) {
        body.writeUint8(1);
        body.writeFloat64(task.deletedAt);
      } else {
        body.writeUint8(0);
      }
      if (task.completedDay !== null) {
        body.writeUint8(1);
        body.writeVarInt(task.completedDay);
      } else {
        body.writeUint8(0);
      }
      body.writeUint8(task.repeatable ? 1 : 0);
      body.writeUint8(encodeTaskStatus(task));
      body.writeFloat64(task.createdAt);
      body.writeFloat64(task.updatedAt);
      const taskSlotIds = normalizeReminderSlotIds(task.reminderSlotIds);
      body.writeVarUint(taskSlotIds.length);
      for (const slotId of taskSlotIds) {
        body.writeVarUint(stringTable.intern(slotId));
      }
    }

    // Reminder slots (v9+)
    body.writeVarUint(sortedSlots.length);
    for (const slot of sortedSlots) {
      body.writeVarUint(stringTable.intern(slot.id));
      body.writeVarUint(stringTable.intern(slot.label));
      body.writeVarUint(stringTable.intern(slot.time));
      if (slot.deletedAt !== null) {
        body.writeUint8(1);
        body.writeFloat64(slot.deletedAt);
      } else {
        body.writeUint8(0);
      }
      body.writeFloat64(slot.createdAt);
      body.writeFloat64(slot.updatedAt);
    }

    // Portable settings (v11+)
    if (normalizedSettings) {
      body.writeUint8(1);
      body.writeVarUint(stringTable.intern(normalizedSettings.timeZone));
      body.writeFloat64(normalizedSettings.timeZoneUpdatedAt);
      const flags =
        (normalizedSettings.calendarEnabled ? 1 : 0) |
        (normalizedSettings.taskReminderSlotId !== null ? 2 : 0) |
        (normalizedSettings.calendarId !== null ? 4 : 0) |
        (normalizedSettings.calendarTimeZone !== null ? 8 : 0);
      body.writeUint8(flags);
      if (normalizedSettings.taskReminderSlotId !== null) {
        body.writeVarUint(stringTable.intern(normalizedSettings.taskReminderSlotId));
      }
      body.writeUint8(normalizedSettings.horizonDays);
      if (normalizedSettings.calendarId !== null) {
        body.writeVarUint(stringTable.intern(normalizedSettings.calendarId));
      }
      if (normalizedSettings.calendarTimeZone !== null) {
        body.writeVarUint(stringTable.intern(normalizedSettings.calendarTimeZone));
      }
      body.writeFloat64(normalizedSettings.remindersUpdatedAt);
    } else {
      body.writeUint8(0);
    }

    const payload = body.toUint8Array();
    const checksum = SnapshotBytes.computeChecksum(payload);
    const out = new SnapshotBytes(payload.byteLength + 4);
    out.writeBytes(payload);
    out.writeUint32BE(checksum);
    return out.toUint8Array();
  }

  public static unpack(bytes: Uint8Array): DomainSnapshot {
    if (bytes.byteLength < MAGIC.length + 1 + 4) {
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
    for (let i = 0; i < MAGIC.length; i++) {
      if (reader.readUint8() !== MAGIC[i]) {
        throw new Error('Invalid snapshot header magic');
      }
    }
    const version = reader.readUint8();
    if (version !== FORMAT_VERSION) {
      throw new Error(`Unsupported snapshot version: ${version}`);
    }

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
          weekdays: HabitSchedule.normalizeWeekdays(sWeekdays, sWeeklyTarget),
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
        const normalized = HabitSchedule.normalizeHistory(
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
      const hasTaskSlotId = (flags & 2) !== 0;
      const hasCalendarId = (flags & 4) !== 0;
      const hasCalendarTimeZone = (flags & 8) !== 0;

      const taskReminderSlotId = hasTaskSlotId ? stringTable.get(reader.readVarUint()) : null;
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
        taskReminderSlotId,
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
}
