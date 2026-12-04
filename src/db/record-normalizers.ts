import { Habit, HabitCheckin, ReminderSlot, Task, TaskStatus } from '../types/domain';
import { CivilCalendar } from '../utils/civil-calendar';
import {
  normalizeCheckinValue,
  normalizeDailyTarget,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
} from '../utils/domain-normalizers';
import { normalizeHabitAppearance } from '../utils/habit-appearance';
import { normalizeHabitScheduleHistory } from '../utils/habit-schedule';

export function normalizeHabitRecord(habit: Habit): Habit {
  const norm = normalizeHabitScheduleHistory(
    habit.startDay,
    habit.weekdays,
    habit.weeklyTarget,
    habit.scheduleHistory,
    habit.dailyTarget
  );
  const appearance = normalizeHabitAppearance(habit.color, habit.badge);
  const {
    scheduleHistory: _ignored,
    dailyTarget: _ignoredDt,
    unit: _ignoredUnit,
    reminderSlotIds: _ignoredSlots,
    badge: _ignoredBadge,
    ...rest
  } = habit;
  const cleaned: Habit = {
    ...rest,
    color: appearance.color,
    weekdays: norm.weekdays,
    weeklyTarget: norm.weeklyTarget,
  };
  if (appearance.badge) {
    cleaned.badge = appearance.badge;
  }
  if (norm.dailyTarget !== null) {
    cleaned.dailyTarget = norm.dailyTarget;
  }
  const hasAnyTarget =
    norm.dailyTarget !== null ||
    (norm.scheduleHistory?.some((entry) => normalizeDailyTarget(entry.dailyTarget) !== null) ??
      false);
  const cleanUnit = normalizeHabitUnit(habit.unit);
  if (hasAnyTarget && cleanUnit !== null) {
    cleaned.unit = cleanUnit;
  }
  if (norm.scheduleHistory && norm.scheduleHistory.length > 1) {
    cleaned.scheduleHistory = norm.scheduleHistory;
  }
  const cleanSlotIds = normalizeReminderSlotIds(habit.reminderSlotIds);
  if (cleanSlotIds.length > 0) {
    cleaned.reminderSlotIds = cleanSlotIds;
  }
  return cleaned;
}

export function normalizeReminderSlotRecord(slot: ReminderSlot): ReminderSlot {
  return {
    id: slot.id.trim(),
    label: normalizeReminderSlotLabel(slot.label),
    time: normalizeReminderSlotTime(slot.time),
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
    deletedAt: slot.deletedAt ?? null,
  };
}

export function normalizeCheckinRecord(checkin: HabitCheckin): HabitCheckin {
  const cleanValue = normalizeCheckinValue(checkin.value);
  const { value: _ignored, ...rest } = checkin;
  return cleanValue !== undefined ? { ...rest, value: cleanValue } : rest;
}

export function normalizeTaskStatus(
  task: Pick<Task, 'done'> & { status?: TaskStatus }
): TaskStatus {
  if (
    task.status === 'open' ||
    task.status === 'done' ||
    task.status === 'not_done' ||
    task.status === 'archived'
  ) {
    return task.status;
  }
  return task.done ? 'done' : 'open';
}

export function normalizeTaskRecord(task: Task): Task {
  const status = normalizeTaskStatus(task);
  const done = status === 'done';
  const cleanSlotIds = normalizeReminderSlotIds(task.reminderSlotIds);
  const { reminderSlotIds: _ignoredSlotIds, ...rest } = task;
  const cleaned: Task = {
    ...rest,
    done,
    status,
    completedDay:
      task.completedDay !== undefined
        ? done
          ? task.completedDay
          : null
        : done
          ? CivilCalendar.fromTimestamp(task.updatedAt)
          : null,
    repeatable: Boolean(task.repeatable),
    deletedAt: task.deletedAt ?? null,
  };
  if (cleanSlotIds.length > 0) {
    cleaned.reminderSlotIds = cleanSlotIds;
  }
  return cleaned;
}
