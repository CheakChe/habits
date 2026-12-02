import { SessionMode } from '../types/domain';
import { AuthError, Helpers, NonRetryableError } from '../utils/helpers';
import { DesiredReminderEvent } from '../utils/reminder-planner';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const SECONDARY_CALENDAR_SUMMARY = 'Habits Reminders';
const SECONDARY_CALENDAR_DESCRIPTION =
  'Smart daily reminders managed by Habits tracker. Completed days are cleared automatically.';

export interface ExistingReminderEvent {
  id: string;
  dayIndex: number | null;
  slotId: string | null;
  summary: string;
  signature: string | null;
  startDateTime: string | null;
}

export interface GoogleCalendarResource {
  id?: string;
  summary?: string;
  description?: string;
  timeZone?: string;
  deleted?: boolean;
}

interface GoogleCalendarListResponse {
  items?: GoogleCalendarResource[];
  nextPageToken?: string;
}

interface GoogleEventListResponse {
  items?: Array<{
    id?: string;
    status?: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    extendedProperties?: {
      private?: Record<string, string>;
    };
  }>;
  nextPageToken?: string;
}

function mapHttpError(status: number, bodyText: string, action: string): Error {
  const details = bodyText.slice(0, 180);
  if (status === 401) {
    return new AuthError(
      'Google authorization expired. Click Reconnect Drive/Google and try again.',
      'expired'
    );
  }
  if (status === 403) {
    if (/insufficient|permission|scope/i.test(bodyText)) {
      return new AuthError(
        'Google Calendar permission is missing. Reconnect your Google account to grant Calendar access.',
        'insufficient_scope'
      );
    }
    if (/rateLimitExceeded|userRateLimitExceeded|quota/i.test(bodyText)) {
      return new Error(`Google Calendar rate limit reached while ${action}. Retrying...`);
    }
    return new NonRetryableError(`Google Calendar denied access (${status}): ${details || action}`);
  }
  if (status === 404 || status === 410) {
    return new NonRetryableError(
      `Google Calendar resource not found (${status}) during ${action}.`
    );
  }
  if (status === 429 || status >= 500) {
    return new Error(`Google Calendar temporary error (${status}) while ${action}.`);
  }
  return new NonRetryableError(`Google Calendar error (${status}) while ${action}: ${details}`);
}

export class CalendarApiClient {
  private authHeaders(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
    };
  }

  public assertAuthorized(mode: SessionMode | null, accessToken: string | null): string {
    if (mode !== 'google') {
      throw new NonRetryableError('Google Calendar reminders require Google Sign-In mode.');
    }
    if (!accessToken) {
      throw new AuthError(
        'Google authorization expired. Click Reconnect Drive/Google and try again.',
        'expired'
      );
    }
    return accessToken;
  }

  public async fetchCalendarMeta(
    accessToken: string,
    calendarId: string
  ): Promise<GoogleCalendarResource | null> {
    const res = await fetch(`${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`, {
      headers: this.authHeaders(accessToken),
    });
    if (res.status === 404 || res.status === 410) {
      return null;
    }
    if (!res.ok) {
      throw mapHttpError(res.status, await res.text(), 'checking reminders calendar');
    }
    return (await res.json()) as GoogleCalendarResource;
  }

  public async listAppCalendars(accessToken: string): Promise<GoogleCalendarResource[]> {
    const matched: GoogleCalendarResource[] = [];
    let pageToken: string | undefined;

    do {
      const qs = new URLSearchParams({
        minAccessRole: 'owner',
        maxResults: '250',
      });
      if (pageToken) {
        qs.set('pageToken', pageToken);
      }
      const url = `${CALENDAR_API_BASE}/users/me/calendarList?${qs.toString()}`;
      const res = await Helpers.withRetry(async () => {
        const response = await fetch(url, {
          headers: this.authHeaders(accessToken),
        });
        if (response.status === 401) {
          throw mapHttpError(401, await response.text(), 'listing app calendars');
        }
        if (response.status === 403) {
          return response;
        }
        if (!response.ok) {
          throw mapHttpError(response.status, await response.text(), 'listing app calendars');
        }
        return response;
      });

      if (res.status === 403) {
        return [];
      }

      const data = (await res.json()) as GoogleCalendarListResponse;
      for (const item of data.items ?? []) {
        if (!item.id || item.deleted) continue;
        if (
          item.summary === SECONDARY_CALENDAR_SUMMARY ||
          item.description === SECONDARY_CALENDAR_DESCRIPTION
        ) {
          matched.push(item);
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return matched.sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
  }

  public async listCalendarEvents(
    accessToken: string,
    calendarId: string
  ): Promise<ExistingReminderEvent[]> {
    const events: ExistingReminderEvent[] = [];
    let pageToken: string | undefined;

    do {
      const qs = new URLSearchParams({
        singleEvents: 'true',
        maxResults: '250',
      });
      if (pageToken) {
        qs.set('pageToken', pageToken);
      }
      const url = `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events?${qs.toString()}`;
      const res = await Helpers.withRetry(async () => {
        const response = await fetch(url, {
          headers: this.authHeaders(accessToken),
        });
        if (!response.ok) {
          throw mapHttpError(response.status, await response.text(), 'listing reminder events');
        }
        return response;
      });

      const data = (await res.json()) as GoogleEventListResponse;
      for (const item of data.items ?? []) {
        if (!item.id || item.status === 'cancelled') continue;
        const priv = item.extendedProperties?.private;
        const rawDay = priv?.habitsDayIndex;
        const parsedDay = rawDay !== undefined && /^-?\d+$/.test(rawDay) ? Number(rawDay) : null;
        const rawSlotId = priv?.habitsSlotId;
        const slotId =
          typeof rawSlotId === 'string' && rawSlotId.trim().length > 0 ? rawSlotId.trim() : null;
        events.push({
          id: item.id,
          dayIndex: parsedDay,
          slotId,
          summary: item.summary ?? 'Habits Reminder',
          signature: priv?.habitsSignature ?? null,
          startDateTime: item.start?.dateTime ?? item.start?.date ?? null,
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return events;
  }

  private buildEventBody(desired: DesiredReminderEvent): Record<string, unknown> {
    return {
      summary: desired.summary,
      description: desired.description,
      start: {
        dateTime: desired.startDateTime,
        timeZone: desired.timeZone,
      },
      end: {
        dateTime: desired.endDateTime,
        timeZone: desired.timeZone,
      },
      transparency: 'transparent',
      reminders: {
        useDefault: false,
        overrides: [{ method: 'popup', minutes: 0 }],
      },
      extendedProperties: {
        private: {
          habitsSource: 'habits',
          habitsDayIndex: String(desired.dayIndex),
          habitsSlotId: desired.slotId,
          habitsSignature: desired.signature,
        },
      },
    };
  }

  public async createCalendar(token: string, timeZone: string): Promise<string> {
    const createdCalRes = await Helpers.withRetry(async () => {
      const res = await fetch(`${CALENDAR_API_BASE}/calendars`, {
        method: 'POST',
        headers: {
          ...this.authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          summary: SECONDARY_CALENDAR_SUMMARY,
          description: SECONDARY_CALENDAR_DESCRIPTION,
          timeZone,
        }),
      });
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'creating reminders calendar');
      }
      return res;
    });
    const createdCal = (await createdCalRes.json()) as GoogleCalendarResource;
    if (!createdCal.id) {
      throw new NonRetryableError('Google Calendar did not return a calendar ID.');
    }
    return createdCal.id;
  }

  public async updateCalendarTimeZone(
    token: string,
    calendarId: string,
    timeZone: string
  ): Promise<void> {
    await Helpers.withRetry(async () => {
      const res = await fetch(`${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`, {
        method: 'PATCH',
        headers: {
          ...this.authHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ timeZone }),
      });
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'updating calendar timezone');
      }
      return res;
    });
  }

  public async deleteEvent(token: string, calendarId: string, eventId: string): Promise<void> {
    await Helpers.withRetry(async () => {
      const res = await fetch(
        `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: this.authHeaders(token),
        }
      );
      if (res.status === 404 || res.status === 410) {
        return res;
      }
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'removing reminder event');
      }
      return res;
    });
  }

  public async updateEvent(
    token: string,
    calendarId: string,
    eventId: string,
    desired: DesiredReminderEvent
  ): Promise<void> {
    await Helpers.withRetry(async () => {
      const res = await fetch(
        `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        {
          method: 'PATCH',
          headers: {
            ...this.authHeaders(token),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(this.buildEventBody(desired)),
        }
      );
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'updating reminder event');
      }
      return res;
    });
  }

  public async createEvent(
    token: string,
    calendarId: string,
    desired: DesiredReminderEvent
  ): Promise<void> {
    await Helpers.withRetry(async () => {
      const res = await fetch(
        `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          method: 'POST',
          headers: {
            ...this.authHeaders(token),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(this.buildEventBody(desired)),
        }
      );
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'creating reminder event');
      }
      return res;
    });
  }

  public async deleteCalendarResource(token: string, calendarId: string): Promise<void> {
    if (!calendarId.trim()) return;

    await Helpers.withRetry(async () => {
      const res = await fetch(`${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}`, {
        method: 'DELETE',
        headers: this.authHeaders(token),
      });
      if (res.status === 404 || res.status === 410) {
        return res;
      }
      if (!res.ok) {
        throw mapHttpError(res.status, await res.text(), 'deleting reminders calendar');
      }
      return res;
    });
  }
}
