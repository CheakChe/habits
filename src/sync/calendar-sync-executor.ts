import { DomainSnapshot, SessionMode } from '../types/domain';
import { CalendarSyncApplyResult, CalendarSyncPlan } from '../types/sync';
import { Helpers } from '../utils/helpers';
import {
  DesiredReminderEvent,
  ReminderPlanner,
  ReminderPreferences,
} from '../utils/reminder-planner';
import { CalendarApiClient, GoogleCalendarResource } from './calendar-api-client';

export type { CalendarSyncApplyResult, CalendarSyncPlan };

export class CalendarSyncExecutor {
  private readonly api: CalendarApiClient;

  constructor(api: CalendarApiClient = new CalendarApiClient()) {
    this.api = api;
  }

  public async prepareSyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    snapshot: DomainSnapshot,
    todayDay: number,
    prefs: ReminderPreferences,
    trackerTimeZone: string
  ): Promise<CalendarSyncPlan> {
    const token = this.api.assertAuthorized(mode, accessToken);
    const timeZone = ReminderPlanner.resolveCalendarTimeZone(trackerTimeZone);
    const desiredEvents = ReminderPlanner.buildDesiredEvents(
      snapshot,
      todayDay,
      prefs,
      trackerTimeZone
    );
    const targetSignature = ReminderPlanner.computeStateSignature(
      snapshot,
      todayDay,
      prefs,
      trackerTimeZone
    );

    const appCalendars = await this.api.listAppCalendars(token);

    const appCalendarById = new Map<string, GoogleCalendarResource>();
    for (const cal of appCalendars) {
      if (cal.id) appCalendarById.set(cal.id, cal);
    }

    const candidateIds: string[] = [];
    const addCandidate = (id: string | null | undefined) => {
      if (!id) return;
      const trimmed = id.trim();
      if (trimmed && !candidateIds.includes(trimmed)) {
        candidateIds.push(trimmed);
      }
    };

    // Priority: synced snapshot calendarId -> sorted calendarList entries
    addCandidate(prefs.calendarId);
    for (const cal of appCalendars) {
      addCandidate(cal.id);
    }

    const liveCalendars: GoogleCalendarResource[] = [];
    for (const candidateId of candidateIds) {
      const fromList = appCalendarById.get(candidateId);
      if (fromList) {
        liveCalendars.push(fromList);
        continue;
      }
      const meta = await Helpers.withRetry(() => this.api.fetchCalendarMeta(token, candidateId));
      if (meta && !meta.deleted && meta.id) {
        liveCalendars.push(meta);
      }
    }

    const resolvedMeta = liveCalendars[0] ?? null;
    const resolvedCalendarId = resolvedMeta?.id ?? null;
    const willCreateCalendar = resolvedCalendarId === null;
    const willUpdateCalendarTz = resolvedMeta !== null && resolvedMeta.timeZone !== timeZone;
    const duplicateCalendarIds = liveCalendars
      .slice(1)
      .map((c) => c.id)
      .filter((id): id is string => Boolean(id) && id !== resolvedCalendarId);

    const existingEvents = resolvedCalendarId
      ? await this.api.listCalendarEvents(token, resolvedCalendarId)
      : [];

    const desiredByKey = new Map<string, DesiredReminderEvent>();
    let hasDesiredToday = false;
    for (const desired of desiredEvents) {
      desiredByKey.set(`${desired.dayIndex}:${desired.slotId}`, desired);
      if (desired.dayIndex === todayDay) {
        hasDesiredToday = true;
      }
    }

    const toDelete: CalendarSyncPlan['toDelete'] = [];
    const toUpdate: CalendarSyncPlan['toUpdate'] = [];
    const matchedKeys = new Set<string>();
    let unchangedCount = 0;
    let deletedTodayEvent = false;

    for (const existing of existingEvents) {
      if (existing.dayIndex === null || existing.slotId === null || existing.dayIndex < todayDay) {
        if (existing.dayIndex === todayDay && !hasDesiredToday) {
          deletedTodayEvent = true;
        }
        toDelete.push({
          existingId: existing.id,
          summary: existing.summary,
          dayIndex: existing.dayIndex,
        });
        continue;
      }

      const key = `${existing.dayIndex}:${existing.slotId}`;
      if (matchedKeys.has(key)) {
        toDelete.push({
          existingId: existing.id,
          summary: existing.summary,
          dayIndex: existing.dayIndex,
        });
        continue;
      }

      const desired = desiredByKey.get(key);
      if (!desired) {
        if (existing.dayIndex === todayDay) {
          deletedTodayEvent = true;
        }
        toDelete.push({
          existingId: existing.id,
          summary: existing.summary,
          dayIndex: existing.dayIndex,
        });
        continue;
      }

      matchedKeys.add(key);
      if (existing.signature === desired.signature) {
        unchangedCount += 1;
      } else {
        toUpdate.push({ existingId: existing.id, desired });
      }
    }

    const toCreate: DesiredReminderEvent[] = [];
    for (const desired of desiredEvents) {
      const key = `${desired.dayIndex}:${desired.slotId}`;
      if (!matchedKeys.has(key)) {
        toCreate.push(desired);
      }
    }

    const pendingToday = ReminderPlanner.getTodayPendingSummary(snapshot, todayDay);
    const todayCleared =
      !hasDesiredToday && (deletedTodayEvent || pendingToday.totalPendingCount === 0);

    return {
      calendarId: resolvedCalendarId,
      willCreateCalendar,
      willUpdateCalendarTz,
      duplicateCalendarIds,
      timeZone,
      todayDay,
      todayCleared,
      toCreate,
      toUpdate,
      toDelete,
      unchangedCount,
      targetSignature,
      desiredEvents,
    };
  }

  public async applySyncPlan(
    mode: SessionMode | null,
    accessToken: string | null,
    plan: CalendarSyncPlan
  ): Promise<CalendarSyncApplyResult> {
    const token = this.api.assertAuthorized(mode, accessToken);
    let calendarId = plan.calendarId;

    if (!calendarId || plan.willCreateCalendar) {
      calendarId = await this.api.createCalendar(token, plan.timeZone);
    } else if (plan.willUpdateCalendarTz) {
      await this.api.updateCalendarTimeZone(token, calendarId, plan.timeZone);
    }

    const activeCalendarId = calendarId;

    let deleted = 0;
    for (const item of plan.toDelete) {
      await this.api.deleteEvent(token, activeCalendarId, item.existingId);
      deleted += 1;
    }

    let updated = 0;
    for (const item of plan.toUpdate) {
      await this.api.updateEvent(token, activeCalendarId, item.existingId, item.desired);
      updated += 1;
    }

    let created = 0;
    for (const desired of plan.toCreate) {
      await this.api.createEvent(token, activeCalendarId, desired);
      created += 1;
    }

    let duplicatesRemoved = 0;
    for (const dupId of plan.duplicateCalendarIds) {
      if (!dupId || dupId === calendarId) continue;
      await this.api.deleteCalendarResource(token, dupId);
      duplicatesRemoved += 1;
    }

    return {
      calendarId,
      timeZone: plan.timeZone,
      created,
      updated,
      deleted,
      duplicatesRemoved,
      targetSignature: plan.targetSignature,
    };
  }

  public async deleteReminderCalendar(
    mode: SessionMode | null,
    accessToken: string | null,
    calendarId: string
  ): Promise<void> {
    const token = this.api.assertAuthorized(mode, accessToken);
    if (!calendarId.trim()) return;

    await this.api.deleteCalendarResource(token, calendarId);
  }

  public async deleteAllAppCalendars(
    mode: SessionMode | null,
    accessToken: string | null,
    knownCalendarId: string | null = null
  ): Promise<number> {
    const token = this.api.assertAuthorized(mode, accessToken);
    const appCalendars = await this.api.listAppCalendars(token);
    const ids = new Set<string>();
    if (knownCalendarId && knownCalendarId.trim().length > 0) {
      ids.add(knownCalendarId.trim());
    }
    for (const cal of appCalendars) {
      if (cal.id && cal.id.trim().length > 0) {
        ids.add(cal.id.trim());
      }
    }

    let deletedCount = 0;
    for (const id of ids) {
      await this.api.deleteCalendarResource(token, id);
      deletedCount += 1;
    }
    return deletedCount;
  }
}
