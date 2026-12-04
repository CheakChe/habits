import {
  DomainSnapshot,
  Habit,
  HabitCheckin,
  HabitNote,
  ReminderSlot,
  Task,
  TrackerSettings,
} from '../types/domain';
import {
  hasMeaningfulTrackerSettings,
  normalizeTrackerSettings,
} from '../utils/domain-normalizers';
import {
  compareByCreatedAtAndId,
  compareByHabitIdAndDay,
  compareEntityStrings,
} from '../utils/entity-helpers';

function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return value === undefined ? 'undefined' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalSerialize(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort(compareEntityStrings);
  const parts: string[] = [];
  for (const key of keys) {
    const prop = obj[key];
    if (prop !== undefined) {
      parts.push(`${JSON.stringify(key)}:${canonicalSerialize(prop)}`);
    }
  }
  return `{${parts.join(',')}}`;
}

function pickLwwRecord<T extends { updatedAt: number }>(
  existing: T | undefined,
  candidate: T,
  priority?: (item: T) => number
): T {
  if (!existing) {
    return candidate;
  }
  if (candidate.updatedAt !== existing.updatedAt) {
    return candidate.updatedAt > existing.updatedAt ? candidate : existing;
  }
  if (priority) {
    const candidatePriority = priority(candidate);
    const existingPriority = priority(existing);
    if (candidatePriority !== existingPriority) {
      return candidatePriority > existingPriority ? candidate : existing;
    }
  }
  return compareEntityStrings(canonicalSerialize(candidate), canonicalSerialize(existing)) > 0
    ? candidate
    : existing;
}

function tombstonePriority(item: { deletedAt: number | null }): number {
  return item.deletedAt !== null ? 1 : 0;
}

function reminderSettingsTieKey(s: TrackerSettings): string {
  return canonicalSerialize({
    horizonDays: s.horizonDays,
    calendarEnabled: s.calendarEnabled,
    calendarId: s.calendarId,
    calendarTimeZone: s.calendarTimeZone,
  });
}

function pickReminderSettings(
  current: TrackerSettings,
  candidate: TrackerSettings
): TrackerSettings {
  if (candidate.remindersUpdatedAt !== current.remindersUpdatedAt) {
    return candidate.remindersUpdatedAt > current.remindersUpdatedAt ? candidate : current;
  }
  return compareEntityStrings(reminderSettingsTieKey(candidate), reminderSettingsTieKey(current)) >
    0
    ? candidate
    : current;
}

function pickTimeZone(
  aZone: string,
  aUpdatedAt: number,
  bZone: string,
  bUpdatedAt: number
): { timeZone: string; timeZoneUpdatedAt: number } {
  if (bUpdatedAt !== aUpdatedAt) {
    return bUpdatedAt > aUpdatedAt
      ? { timeZone: bZone, timeZoneUpdatedAt: bUpdatedAt }
      : { timeZone: aZone, timeZoneUpdatedAt: aUpdatedAt };
  }
  const aNonUtc = aZone !== 'UTC' ? 1 : 0;
  const bNonUtc = bZone !== 'UTC' ? 1 : 0;
  if (bNonUtc !== aNonUtc) {
    return bNonUtc > aNonUtc
      ? { timeZone: bZone, timeZoneUpdatedAt: bUpdatedAt }
      : { timeZone: aZone, timeZoneUpdatedAt: aUpdatedAt };
  }
  return compareEntityStrings(bZone, aZone) > 0
    ? { timeZone: bZone, timeZoneUpdatedAt: bUpdatedAt }
    : { timeZone: aZone, timeZoneUpdatedAt: aUpdatedAt };
}

function mergeSettings(
  localRaw: TrackerSettings | undefined,
  remoteRaw: TrackerSettings | undefined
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

    const { timeZone, timeZoneUpdatedAt } = pickTimeZone(
      local.timeZone,
      local.timeZoneUpdatedAt,
      remote.timeZone,
      remote.timeZoneUpdatedAt
    );

    const remSource = pickReminderSettings(local, remote);

    merged = {
      timeZone,
      timeZoneUpdatedAt,
      horizonDays: remSource.horizonDays,
      calendarEnabled: remSource.calendarEnabled,
      calendarId: remSource.calendarId,
      calendarTimeZone: remSource.calendarTimeZone,
      remindersUpdatedAt: remSource.remindersUpdatedAt,
    };
  }

  return hasMeaningfulTrackerSettings(merged) ? merged : undefined;
}

export function mergeSnapshots(local: DomainSnapshot, remote: DomainSnapshot): DomainSnapshot {
  // 1. Merge habits by immutable UUID using LWW on updatedAt (+ symmetric tie-break)
  const habitMap = new Map<string, Habit>();
  for (const rh of remote.habits) {
    habitMap.set(rh.id, pickLwwRecord(habitMap.get(rh.id), rh));
  }
  for (const lh of local.habits) {
    habitMap.set(lh.id, pickLwwRecord(habitMap.get(lh.id), lh));
  }

  // 2. Merge checkins by (habitId, dayIndex) using LWW on updatedAt (+ symmetric tie-break)
  const checkinMap = new Map<string, HabitCheckin>();
  for (const rc of remote.checkins) {
    const key = `${rc.habitId}:${rc.dayIndex}`;
    checkinMap.set(key, pickLwwRecord(checkinMap.get(key), rc));
  }
  for (const lc of local.checkins) {
    const key = `${lc.habitId}:${lc.dayIndex}`;
    checkinMap.set(key, pickLwwRecord(checkinMap.get(key), lc));
  }

  // 3. Merge notes by (habitId, dayIndex) using LWW on updatedAt (+ symmetric tie-break)
  const noteMap = new Map<string, HabitNote>();
  for (const rn of remote.notes) {
    const key = `${rn.habitId}:${rn.dayIndex}`;
    noteMap.set(key, pickLwwRecord(noteMap.get(key), rn));
  }
  for (const ln of local.notes) {
    const key = `${ln.habitId}:${ln.dayIndex}`;
    noteMap.set(key, pickLwwRecord(noteMap.get(key), ln));
  }

  // 4. Merge tasks & tombstones by immutable UUID using LWW on updatedAt (+ tombstone-first tie-break)
  const taskMap = new Map<string, Task>();
  for (const rt of remote.tasks) {
    taskMap.set(rt.id, pickLwwRecord(taskMap.get(rt.id), rt, tombstonePriority));
  }
  for (const lt of local.tasks) {
    taskMap.set(lt.id, pickLwwRecord(taskMap.get(lt.id), lt, tombstonePriority));
  }

  // 5. Merge reminderSlots by immutable UUID string ID using LWW + tombstones (+ tombstone-first tie-break)
  const slotMap = new Map<string, ReminderSlot>();
  for (const rs of remote.reminderSlots ?? []) {
    slotMap.set(rs.id, pickLwwRecord(slotMap.get(rs.id), rs, tombstonePriority));
  }
  for (const ls of local.reminderSlots ?? []) {
    slotMap.set(ls.id, pickLwwRecord(slotMap.get(ls.id), ls, tombstonePriority));
  }
  const mergedSlots = Array.from(slotMap.values()).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  );

  const mergedSettings = mergeSettings(local.settings, remote.settings);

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
export function rebaseSnapshotForRestore(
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
    liveSettings = liveSettings ? pickReminderSettings(liveSettings, cand) : cand;
  }

  let restoredSettings: TrackerSettings | undefined;
  if (hasMeaningfulTrackerSettings(target.settings)) {
    const targetNorm = normalizeTrackerSettings(target.settings);
    restoredSettings = {
      timeZone: targetNorm.timeZone,
      timeZoneUpdatedAt: restoreTs,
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
