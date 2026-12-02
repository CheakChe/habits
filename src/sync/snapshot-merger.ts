import {
  DomainSnapshot,
  Habit,
  HabitCheckin,
  HabitNote,
  ReminderSlot,
  Task,
  TrackerSettings,
  compareByCreatedAtAndId,
  compareByHabitIdAndDay,
  hasMeaningfulTrackerSettings,
  normalizeTrackerSettings,
} from '../types/domain';

export class SnapshotMerger {
  private static mergeSettings(
    localRaw: TrackerSettings | undefined,
    remoteRaw: TrackerSettings | undefined,
    mergedSlots: ReminderSlot[]
  ): TrackerSettings | undefined {
    const hasLocal = hasMeaningfulTrackerSettings(localRaw);
    const hasRemote = hasMeaningfulTrackerSettings(remoteRaw);
    if (!hasLocal && !hasRemote) {
      return undefined;
    }

    let merged: TrackerSettings;
    if (hasLocal && !hasRemote) {
      merged = normalizeTrackerSettings(localRaw);
    } else if (!hasLocal && hasRemote) {
      merged = normalizeTrackerSettings(remoteRaw);
    } else {
      const local = normalizeTrackerSettings(localRaw);
      const remote = normalizeTrackerSettings(remoteRaw);

      let timeZone = local.timeZone;
      let timeZoneUpdatedAt = local.timeZoneUpdatedAt;
      if (remote.timeZoneUpdatedAt > local.timeZoneUpdatedAt) {
        timeZone = remote.timeZone;
        timeZoneUpdatedAt = remote.timeZoneUpdatedAt;
      } else if (
        remote.timeZoneUpdatedAt === local.timeZoneUpdatedAt &&
        local.timeZone === 'UTC' &&
        remote.timeZone !== 'UTC'
      ) {
        timeZone = remote.timeZone;
      }

      let remSource = local;
      if (remote.remindersUpdatedAt > local.remindersUpdatedAt) {
        remSource = remote;
      } else if (
        remote.remindersUpdatedAt === local.remindersUpdatedAt &&
        local.calendarId === null &&
        remote.calendarId !== null
      ) {
        remSource = remote;
      }

      merged = {
        timeZone,
        timeZoneUpdatedAt,
        taskReminderSlotId: remSource.taskReminderSlotId,
        horizonDays: remSource.horizonDays,
        calendarEnabled: remSource.calendarEnabled,
        calendarId: remSource.calendarId,
        calendarTimeZone: remSource.calendarTimeZone,
        remindersUpdatedAt: remSource.remindersUpdatedAt,
      };
    }

    if (merged.taskReminderSlotId !== null) {
      const referenced = mergedSlots.find((s) => s.id === merged.taskReminderSlotId);
      if (referenced && referenced.deletedAt !== null) {
        merged = { ...merged, taskReminderSlotId: null };
      }
    }

    return hasMeaningfulTrackerSettings(merged) ? merged : undefined;
  }
  public static merge(local: DomainSnapshot, remote: DomainSnapshot): DomainSnapshot {
    // 1. Merge habits by immutable UUID using LWW on updatedAt
    const habitMap = new Map<string, Habit>();
    for (const rh of remote.habits) {
      habitMap.set(rh.id, rh);
    }
    for (const lh of local.habits) {
      const existing = habitMap.get(lh.id);
      if (!existing || lh.updatedAt >= existing.updatedAt) {
        habitMap.set(lh.id, lh);
      }
    }

    // 2. Merge checkins by (habitId, dayIndex) using LWW on updatedAt
    const checkinMap = new Map<string, HabitCheckin>();
    for (const rc of remote.checkins) {
      checkinMap.set(`${rc.habitId}:${rc.dayIndex}`, rc);
    }
    for (const lc of local.checkins) {
      const key = `${lc.habitId}:${lc.dayIndex}`;
      const existing = checkinMap.get(key);
      if (!existing || lc.updatedAt >= existing.updatedAt) {
        checkinMap.set(key, lc);
      }
    }

    // 3. Merge notes by (habitId, dayIndex) using LWW on updatedAt
    const noteMap = new Map<string, HabitNote>();
    for (const rn of remote.notes) {
      noteMap.set(`${rn.habitId}:${rn.dayIndex}`, rn);
    }
    for (const ln of local.notes) {
      const key = `${ln.habitId}:${ln.dayIndex}`;
      const existing = noteMap.get(key);
      if (!existing || ln.updatedAt >= existing.updatedAt) {
        noteMap.set(key, ln);
      }
    }

    // 4. Merge tasks & tombstones by immutable UUID using LWW on updatedAt
    const taskMap = new Map<string, Task>();
    for (const rt of remote.tasks) {
      taskMap.set(rt.id, rt);
    }
    for (const lt of local.tasks) {
      const existing = taskMap.get(lt.id);
      if (!existing || lt.updatedAt >= existing.updatedAt) {
        taskMap.set(lt.id, lt);
      }
    }

    // 5. Merge reminderSlots by immutable UUID string ID using LWW + tombstones
    const slotMap = new Map<string, ReminderSlot>();
    for (const rs of remote.reminderSlots ?? []) {
      slotMap.set(rs.id, rs);
    }
    for (const ls of local.reminderSlots ?? []) {
      const existing = slotMap.get(ls.id);
      if (!existing || ls.updatedAt >= existing.updatedAt) {
        slotMap.set(ls.id, ls);
      }
    }
    const mergedSlots = Array.from(slotMap.values()).sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
    );

    const mergedSettings = SnapshotMerger.mergeSettings(
      local.settings,
      remote.settings,
      mergedSlots
    );

    return {
      habits: Array.from(habitMap.values()).sort(compareByCreatedAtAndId),
      checkins: Array.from(checkinMap.values()).sort(compareByHabitIdAndDay),
      notes: Array.from(noteMap.values()).sort(compareByHabitIdAndDay),
      tasks: Array.from(taskMap.values()).sort(compareByCreatedAtAndId),
      ...(mergedSlots.length > 0 ? { reminderSlots: mergedSlots } : {}),
      ...(mergedSettings ? { settings: mergedSettings } : {}),
    };
  }

  /**
   * Rebases updatedAt timestamps on a restored historical snapshot so it stays
   * strictly newer than any known local or remote edits in LWW merges, while
   * preserving immutable createdAt identities, completedDay history, and the
   * current live Google Calendar binding (calendarId/calendarTimeZone).
   */
  public static rebaseForRestore(
    target: DomainSnapshot,
    againstSnapshots: DomainSnapshot[] = [],
    now: number = Date.now()
  ): DomainSnapshot {
    let maxUpdatedAt = 0;
    const scan = (snap: DomainSnapshot) => {
      for (const h of snap.habits) {
        if (h.updatedAt > maxUpdatedAt) maxUpdatedAt = h.updatedAt;
      }
      for (const c of snap.checkins) {
        if (c.updatedAt > maxUpdatedAt) maxUpdatedAt = c.updatedAt;
      }
      for (const n of snap.notes) {
        if (n.updatedAt > maxUpdatedAt) maxUpdatedAt = n.updatedAt;
      }
      for (const t of snap.tasks) {
        if (t.updatedAt > maxUpdatedAt) maxUpdatedAt = t.updatedAt;
      }
      for (const s of snap.reminderSlots ?? []) {
        if (s.updatedAt > maxUpdatedAt) maxUpdatedAt = s.updatedAt;
      }
      if (snap.settings) {
        if (snap.settings.timeZoneUpdatedAt > maxUpdatedAt) {
          maxUpdatedAt = snap.settings.timeZoneUpdatedAt;
        }
        if (snap.settings.remindersUpdatedAt > maxUpdatedAt) {
          maxUpdatedAt = snap.settings.remindersUpdatedAt;
        }
      }
    };

    scan(target);
    for (const snap of againstSnapshots) {
      scan(snap);
    }

    const restoreTs = Math.max(now, maxUpdatedAt + 1);

    let liveSettings: TrackerSettings | undefined;
    for (const snap of againstSnapshots) {
      if (!hasMeaningfulTrackerSettings(snap.settings)) continue;
      const cand = normalizeTrackerSettings(snap.settings);
      if (
        !liveSettings ||
        cand.remindersUpdatedAt > liveSettings.remindersUpdatedAt ||
        (cand.remindersUpdatedAt === liveSettings.remindersUpdatedAt &&
          liveSettings.calendarId === null &&
          cand.calendarId !== null)
      ) {
        liveSettings = cand;
      }
    }

    let restoredSettings: TrackerSettings | undefined;
    if (hasMeaningfulTrackerSettings(target.settings)) {
      const targetNorm = normalizeTrackerSettings(target.settings);
      const targetSlotDeleted =
        targetNorm.taskReminderSlotId !== null &&
        (target.reminderSlots ?? []).some(
          (s) => s.id === targetNorm.taskReminderSlotId && s.deletedAt !== null
        );
      restoredSettings = {
        timeZone: targetNorm.timeZone,
        timeZoneUpdatedAt: restoreTs,
        taskReminderSlotId: targetSlotDeleted ? null : targetNorm.taskReminderSlotId,
        horizonDays: targetNorm.horizonDays,
        calendarEnabled: targetNorm.calendarEnabled,
        calendarId: liveSettings?.calendarId ?? null,
        calendarTimeZone: liveSettings?.calendarTimeZone ?? null,
        remindersUpdatedAt: restoreTs,
      };
    } else if (liveSettings) {
      restoredSettings = liveSettings;
    }

    return {
      habits: target.habits.map((h) => ({ ...h, updatedAt: restoreTs })),
      checkins: target.checkins.map((c) => ({ ...c, updatedAt: restoreTs })),
      notes: target.notes.map((n) => ({ ...n, updatedAt: restoreTs })),
      tasks: target.tasks.map((t) => ({ ...t, updatedAt: restoreTs })),
      ...(target.reminderSlots && target.reminderSlots.length > 0
        ? {
            reminderSlots: target.reminderSlots.map((s) => ({ ...s, updatedAt: restoreTs })),
          }
        : {}),
      ...(restoredSettings ? { settings: restoredSettings } : {}),
    };
  }
}
