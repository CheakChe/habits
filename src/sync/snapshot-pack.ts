import { DomainSnapshot, HabitBadge, HabitCheckin } from '../types/domain';
import {
  hasMeaningfulTrackerSettings,
  normalizeCheckinValue,
  normalizeDailyTarget,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
  normalizeTrackerSettings,
  normalizeWeeklyTarget,
} from '../utils/domain-normalizers';
import { compareByCreatedAtAndId, compareByHabitIdAndDay } from '../utils/entity-helpers';
import { normalizeHabitAppearance } from '../utils/habit-appearance';
import { hasHabitDailyTarget, normalizeHabitScheduleHistory } from '../utils/habit-schedule';
import { SnapshotBytes } from './snapshot-bytes';
import {
  SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_MAGIC,
  encodeScaledTarget,
  encodeScaledValue,
  encodeTaskStatus,
} from './snapshot-codec-helpers';
import { StringTable } from './string-table';

export function packSnapshot(snapshot: DomainSnapshot): Uint8Array {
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
    if (hasHabitDailyTarget(habit)) {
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
  for (const m of SNAPSHOT_MAGIC) {
    body.writeUint8(m);
  }
  body.writeUint8(SNAPSHOT_FORMAT_VERSION);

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

    const normalizedHistory = normalizeHabitScheduleHistory(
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
      (historyEntries?.some((entry) => normalizeDailyTarget(entry.dailyTarget) !== null) ?? false);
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
      (normalizedSettings.calendarId !== null ? 4 : 0) |
      (normalizedSettings.calendarTimeZone !== null ? 8 : 0);
    body.writeUint8(flags);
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
