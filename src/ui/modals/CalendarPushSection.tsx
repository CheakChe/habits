import { For, JSX, Show, createMemo, createSignal } from 'solid-js';
import type { SessionMode } from '../../types/domain';
import type { CalendarSyncPlan, DesiredReminderEvent } from '../../types/sync';
import type { ReminderPreferences, TodayPendingSummary } from '../../utils/reminder-planner';
import { CalendarIcon, ChevronDownIcon, TrashIcon } from '../Icons';

const HORIZON_OPTIONS = [
  { days: 1, label: 'Today only' },
  { days: 3, label: '3 days' },
  { days: 7, label: '7 days' },
];

const TODAY_REMINDERS_PREVIEW_COUNT = 3;

export function formatSlotItemsSummary(
  habitsCount: number,
  tasksCount: number,
  emptyLabel: string = ''
): string {
  if (habitsCount > 0 && tasksCount > 0) return `${habitsCount}h · ${tasksCount}t`;
  if (habitsCount > 0) return `${habitsCount} ${habitsCount === 1 ? 'habit' : 'habits'}`;
  if (tasksCount > 0) return `${tasksCount} ${tasksCount === 1 ? 'task' : 'tasks'}`;
  return emptyLabel;
}

export interface CalendarPushSectionProps {
  mode: SessionMode;
  hasGoogleToken: boolean;
  googleEmail: string | null;
  prefs: ReminderPreferences;
  resolvedTimeZone: string;
  todayDesiredEvents: DesiredReminderEvent[];
  slotLabelById: Map<string, string>;
  pendingToday: TodayPendingSummary;
  calendarSyncNeeded: boolean;
  busy: boolean;
  pendingPlan: CalendarSyncPlan | null;
  confirmDeleteOpen: boolean;
  onToggleCalendar: (enabled: boolean) => void;
  onChangeHorizon: (days: number) => void;
  onPrepareCalendarSync: () => Promise<void>;
  onConfirmCalendarSync: () => Promise<void>;
  onCancelCalendarSync: () => void;
  onRequestDeleteCalendar: () => void;
  onConfirmDeleteCalendar: () => Promise<void>;
  onCancelDeleteCalendar: () => void;
}

export function CalendarPushSection(props: CalendarPushSectionProps): JSX.Element {
  const [todayRemindersExpanded, setTodayRemindersExpanded] = createSignal(false);

  const visibleTodayEvents = createMemo(() => {
    const events = props.todayDesiredEvents;
    return todayRemindersExpanded() ? events : events.slice(0, TODAY_REMINDERS_PREVIEW_COUNT);
  });

  const hiddenTodayEventsCount = () =>
    Math.max(0, props.todayDesiredEvents.length - TODAY_REMINDERS_PREVIEW_COUNT);

  return (
    <section class="space-y-4 rounded-2xl border border-white/[0.08] bg-canvas p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <CalendarIcon class="h-4 w-4 shrink-0 text-accent-soft" />
            <p class="text-sm font-medium text-ink">Google Calendar Smart Push</p>
          </div>
          <p class="text-xs text-ink-subtle">
            Creates a dedicated <strong class="text-ink-secondary">Habits Reminders</strong>{' '}
            secondary calendar (never touches your personal calendars) and clears completed slots
            automatically.
          </p>
        </div>
        <Show when={props.mode === 'google'}>
          <button
            type="button"
            role="switch"
            aria-checked={props.prefs.calendarEnabled}
            onClick={() => props.onToggleCalendar(!props.prefs.calendarEnabled)}
            disabled={props.busy}
            class={`h-8 shrink-0 cursor-pointer rounded-xl border px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
              props.prefs.calendarEnabled
                ? 'border-accent/50 bg-accent/15 text-accent-tint'
                : 'border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
            }`}
          >
            {props.prefs.calendarEnabled ? 'On' : 'Off'}
          </button>
        </Show>
      </div>

      <Show
        when={props.mode === 'google'}
        fallback={
          <div class="rounded-xl border border-white/[0.08] bg-surface p-3 text-xs text-ink-subtle">
            Calendar Push is available in Google Sign-In mode. Your reminder slots above are still
            saved locally and included in .bin backups.
          </div>
        }
      >
        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-ink-muted">Schedule window</span>
          <div class="grid grid-cols-3 gap-1.5">
            <For each={HORIZON_OPTIONS}>
              {(opt) => {
                const active = () => props.prefs.horizonDays === opt.days;
                return (
                  <button
                    type="button"
                    onClick={() => props.onChangeHorizon(opt.days)}
                    aria-pressed={active()}
                    class={`h-10 cursor-pointer rounded-xl border px-2 text-[11px] font-medium transition-colors ${
                      active()
                        ? 'border-accent/60 bg-accent/15 text-ink'
                        : 'border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        <p class="text-[11px] text-ink-subtle">
          Schedule window controls how many upcoming days of reminders are pre-created in Calendar
          for habits and tasks with assigned slots.
        </p>

        <div class="divide-y divide-white/[0.06] rounded-xl border border-white/[0.06] bg-surface px-3 text-xs">
          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <span class="shrink-0 text-ink-subtle">Calendar timezone</span>
            <span class="break-anywhere text-right font-mono text-ink">
              {props.resolvedTimeZone}
            </span>
          </div>

          <div class="py-2.5">
            <div class="flex items-baseline justify-between gap-3">
              <span class="shrink-0 text-ink-subtle">Today&apos;s reminders</span>
              <span
                class={`text-right font-mono tabular-nums ${
                  props.todayDesiredEvents.length === 0 ? 'text-accent-soft' : 'text-ink'
                }`}
              >
                {props.todayDesiredEvents.length > 0
                  ? `${props.todayDesiredEvents.length} ${props.todayDesiredEvents.length === 1 ? 'slot' : 'slots'}`
                  : props.pendingToday.totalPendingCount === 0
                    ? 'Cleared (all done today)'
                    : 'None assigned'}
              </span>
            </div>

            <Show when={props.todayDesiredEvents.length > 0}>
              <div
                class={`mt-2 divide-y divide-white/[0.05] border-t border-white/[0.06] ${
                  todayRemindersExpanded() ? 'max-h-48 overflow-y-auto overscroll-contain' : ''
                }`}
              >
                <For each={visibleTodayEvents()}>
                  {(ev) => {
                    const label = () =>
                      props.slotLabelById.get(ev.slotId) ??
                      (ev.slotLabel !== ev.slotTime ? ev.slotLabel : '');
                    const itemsSummary = () =>
                      formatSlotItemsSummary(ev.habitsCount ?? 0, ev.tasksCount ?? 0);
                    return (
                      <div class="flex items-center justify-between gap-3 py-1.5">
                        <div class="flex min-w-0 items-center gap-2.5">
                          <span class="w-11 shrink-0 font-mono text-[11px] font-medium text-ink tabular-nums">
                            {ev.slotTime}
                          </span>
                          <Show
                            when={label()}
                            fallback={
                              <span class="truncate text-[11px] text-ink-dim">No label</span>
                            }
                          >
                            {(text) => (
                              <span class="truncate text-[11px] text-ink-secondary">{text()}</span>
                            )}
                          </Show>
                        </div>
                        <Show when={itemsSummary()}>
                          {(summary) => (
                            <span class="shrink-0 font-mono text-[11px] text-ink-subtle tabular-nums">
                              {summary()}
                            </span>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>

              <Show when={hiddenTodayEventsCount() > 0}>
                <button
                  type="button"
                  onClick={() => setTodayRemindersExpanded((prev) => !prev)}
                  aria-expanded={todayRemindersExpanded()}
                  class="mt-0.5 flex min-h-[36px] w-full cursor-pointer items-center justify-between border-t border-white/[0.06] text-[11px] font-medium text-accent-soft transition-colors hover:text-accent-tint"
                >
                  <span>
                    {todayRemindersExpanded()
                      ? 'Show fewer'
                      : `Show all ${props.todayDesiredEvents.length} slots (+${hiddenTodayEventsCount()} more)`}
                  </span>
                  <ChevronDownIcon
                    class={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                      todayRemindersExpanded() ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </Show>
            </Show>
          </div>

          <div class="flex items-baseline justify-between gap-3 py-2.5">
            <span class="shrink-0 text-ink-subtle">Calendar status</span>
            <span
              class={`text-right font-mono ${
                props.calendarSyncNeeded
                  ? 'text-warning'
                  : props.prefs.calendarId
                    ? 'text-accent-soft'
                    : 'text-ink-subtle'
              }`}
            >
              {!props.prefs.calendarId
                ? 'Not created yet'
                : props.calendarSyncNeeded
                  ? 'Update needed'
                  : 'Synced'}
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void props.onPrepareCalendarSync()}
            disabled={props.busy}
            class="inline-flex min-h-10 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-center text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            <CalendarIcon class="h-3.5 w-3.5 shrink-0" />
            <span class="break-anywhere">
              {props.busy
                ? 'Checking Calendar...'
                : props.hasGoogleToken
                  ? 'Review & Sync Calendar'
                  : props.googleEmail
                    ? `Connect (${props.googleEmail}) & Review`
                    : 'Connect Google & Review'}
            </span>
          </button>

          <Show when={props.prefs.calendarId}>
            <button
              type="button"
              onClick={() => props.onRequestDeleteCalendar()}
              disabled={props.busy}
              class="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium text-danger-soft transition-colors hover:border-danger/40 hover:bg-danger/10 disabled:opacity-50"
            >
              <TrashIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Delete Calendar</span>
            </button>
          </Show>
        </div>

        {/* Explicit User Confirmation Dialog for Calendar Updates */}
        <Show when={props.pendingPlan}>
          {(plan) => (
            <div class="space-y-3 rounded-xl border border-accent/45 bg-surface-info p-4">
              <div class="space-y-1">
                <p class="text-xs font-semibold text-ink">Confirm Google Calendar Changes</p>
                <p class="text-xs leading-relaxed text-ink-secondary">
                  Review what will change inside your dedicated{' '}
                  <strong class="text-ink">Habits Reminders</strong> calendar:
                </p>
              </div>

              <ul class="list-inside list-disc space-y-1 font-mono text-xs text-ink-secondary tabular-nums">
                <Show when={plan().willCreateCalendar}>
                  <li>
                    Create secondary calendar &quot;Habits Reminders&quot; ({plan().timeZone})
                  </li>
                </Show>
                <Show when={!plan().willCreateCalendar && plan().calendarId}>
                  <li>Reuse existing &quot;Habits Reminders&quot; calendar ({plan().timeZone})</li>
                </Show>
                <Show when={plan().willUpdateCalendarTz}>
                  <li>Update calendar timezone to {plan().timeZone}</li>
                </Show>
                <Show when={plan().duplicateCalendarIds.length > 0}>
                  <li>
                    Remove {plan().duplicateCalendarIds.length} duplicate &quot;Habits
                    Reminders&quot; calendar(s)
                  </li>
                </Show>
                <Show when={plan().toCreate.length > 0}>
                  <li>Add {plan().toCreate.length} upcoming reminder event(s)</li>
                </Show>
                <Show when={plan().toUpdate.length > 0}>
                  <li>Update {plan().toUpdate.length} existing reminder event(s)</li>
                </Show>
                <Show when={plan().toDelete.length > 0}>
                  <li>
                    Remove {plan().toDelete.length} completed or past event(s)
                    {plan().todayCleared ? ' (clears today)' : ''}
                  </li>
                </Show>
              </ul>

              <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => props.onCancelCalendarSync()}
                  disabled={props.busy}
                  class="h-9 cursor-pointer rounded-xl px-3.5 text-xs font-medium text-ink-secondary hover:bg-white/[0.06] hover:text-ink disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void props.onConfirmCalendarSync()}
                  disabled={props.busy}
                  class="h-9 cursor-pointer rounded-xl bg-accent px-4 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {props.busy ? 'Updating...' : 'Confirm Calendar Update'}
                </button>
              </div>
            </div>
          )}
        </Show>

        {/* Explicit User Confirmation Dialog for Deleting Calendar */}
        <Show when={props.confirmDeleteOpen}>
          <div class="space-y-3 rounded-xl border border-danger/45 bg-surface-danger p-4">
            <div class="space-y-1">
              <p class="text-xs font-semibold text-danger-soft">
                Delete &quot;Habits Reminders&quot; Calendar?
              </p>
              <p class="text-xs leading-relaxed text-danger-tint">
                This permanently deletes the secondary Habits Reminders calendar and all its
                reminder events from your Google Calendar. Your personal calendars, habits, and
                Google Drive backups will not be touched.
              </p>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => props.onCancelDeleteCalendar()}
                disabled={props.busy}
                class="h-9 cursor-pointer rounded-xl px-3.5 text-xs font-medium text-ink-secondary hover:bg-white/[0.06] hover:text-ink disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void props.onConfirmDeleteCalendar()}
                disabled={props.busy}
                class="h-9 cursor-pointer rounded-xl bg-danger px-4 text-xs font-medium text-white hover:bg-danger-hover disabled:opacity-50"
              >
                {props.busy ? 'Deleting...' : 'Delete Calendar'}
              </button>
            </div>
          </div>
        </Show>
      </Show>
    </section>
  );
}
