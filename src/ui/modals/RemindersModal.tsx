import { For, JSX, Show, createEffect, createMemo, createSignal, untrack } from 'solid-js';
import { CalendarSyncPlan } from '../../types/sync';
import { DomainSnapshot, ReminderSlot, SessionMode } from '../../types/domain';
import {
  normalizeReminderSlotIds,
  normalizeReminderSlotLabel,
  normalizeReminderSlotTime,
} from '../../utils/domain-normalizers';
import {
  BadgePermissionState,
  ReminderPlanner,
  ReminderPreferences,
  TodayPendingSummary,
} from '../../utils/reminder-planner';
import { getTaskStatus } from '../../utils/today-board';
import {
  BellIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  EditIcon,
  PlusIcon,
  TrashIcon,
} from '../Icons';
import { TimePicker } from '../controls/TimePicker';
import { BadgeSettingsCard } from './BadgeSettingsCard';
import { CalendarPushSection, formatSlotItemsSummary } from './CalendarPushSection';
import { ModalHeader, ModalShell } from './ModalShell';

interface RemindersModalProps {
  open: boolean;
  mode: SessionMode;
  hasGoogleToken: boolean;
  googleEmail: string | null;
  snapshot: DomainSnapshot;
  todayDay: number;
  reminderSlots: ReminderSlot[];
  prefs: ReminderPreferences;
  badgePermission: BadgePermissionState;
  pendingToday: TodayPendingSummary;
  trackerTimeZone: string;
  calendarSyncNeeded: boolean;
  busy: boolean;
  error: string | null;
  pendingPlan: CalendarSyncPlan | null;
  confirmDeleteOpen: boolean;
  onClose: () => void;
  onToggleBadge: (enabled: boolean) => void;
  onRequestBadgePermission: () => Promise<void>;
  onCreateSlot: (input: { label: string; time: string }) => Promise<ReminderSlot>;
  onUpdateSlot: (id: string, patch: { label?: string; time?: string }) => Promise<void>;
  onDeleteSlot: (id: string) => Promise<void>;
  onToggleCalendar: (enabled: boolean) => void;
  onChangeHorizon: (days: number) => void;
  onPrepareCalendarSync: () => Promise<void>;
  onConfirmCalendarSync: () => Promise<void>;
  onCancelCalendarSync: () => void;
  onRequestDeleteCalendar: () => void;
  onConfirmDeleteCalendar: () => Promise<void>;
  onCancelDeleteCalendar: () => void;
}

function ReminderSlotRow(props: {
  slot: ReminderSlot;
  habitCount: number;
  taskCount: number;
  isEditing: boolean;
  busy: boolean;
  onToggleEdit: (id: string) => void;
  onUpdateLabel: (id: string, label: string) => Promise<void>;
  onUpdateTime: (id: string, time: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}): JSX.Element {
  const [labelDraft, setLabelDraft] = createSignal(untrack(() => props.slot.label));

  createEffect(() => {
    setLabelDraft(props.slot.label);
  });

  const commitLabel = () => {
    const clean = normalizeReminderSlotLabel(labelDraft());
    setLabelDraft(clean);
    if (clean !== props.slot.label) {
      void props.onUpdateLabel(props.slot.id, clean);
    }
  };

  const usageSummary = () => formatSlotItemsSummary(props.habitCount, props.taskCount, 'unused');

  return (
    <div class="transition-colors">
      <div class="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => props.onToggleEdit(props.slot.id)}
          aria-expanded={props.isEditing}
          aria-label={`Edit ${props.slot.label || props.slot.time} slot`}
          class="flex min-h-[36px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
        >
          <span class="shrink-0 font-mono text-xs font-medium text-ink tabular-nums">
            {props.slot.time}
          </span>
          <span
            class={`truncate text-xs ${props.slot.label ? 'text-ink-secondary' : 'text-ink-dim'}`}
          >
            {props.slot.label || 'No label'}
          </span>
        </button>

        <div class="flex shrink-0 items-center gap-1">
          <span class="mr-1 font-mono text-[11px] whitespace-nowrap text-ink-subtle tabular-nums">
            {usageSummary()}
          </span>
          <button
            type="button"
            onClick={() => props.onToggleEdit(props.slot.id)}
            disabled={props.busy}
            aria-label={
              props.isEditing
                ? `Done editing ${props.slot.label || props.slot.time} slot`
                : `Customize ${props.slot.label || props.slot.time} slot`
            }
            class={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:opacity-50 ${
              props.isEditing
                ? 'bg-accent/15 text-accent-soft'
                : 'text-ink-subtle hover:bg-white/[0.06] hover:text-ink'
            }`}
          >
            <Show when={props.isEditing} fallback={<EditIcon class="h-3.5 w-3.5" />}>
              <CheckIcon class="h-3.5 w-3.5" />
            </Show>
          </button>
          <button
            type="button"
            onClick={() => void props.onDelete(props.slot.id)}
            disabled={props.busy}
            aria-label={`Delete ${props.slot.label || props.slot.time} slot`}
            class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-danger/10 hover:text-danger-soft disabled:opacity-50"
          >
            <TrashIcon class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <Show when={props.isEditing}>
        <div class="flex flex-wrap items-center gap-2 border-t border-white/[0.06] bg-surface-subtle px-3 py-2.5 sm:flex-nowrap">
          <div class="w-28 shrink-0">
            <TimePicker
              value={props.slot.time}
              onChange={(val) => void props.onUpdateTime(props.slot.id, val)}
              ariaLabel={`Time for ${props.slot.label || props.slot.time}`}
            />
          </div>
          <input
            type="text"
            value={labelDraft()}
            onInput={(e) => setLabelDraft(e.currentTarget.value)}
            onBlur={() => commitLabel()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
                props.onToggleEdit(props.slot.id);
              }
            }}
            maxlength={32}
            disabled={props.busy}
            placeholder="Slot label (optional)"
            aria-label={`Label for ${props.slot.time} slot`}
            class="h-10 min-w-[120px] flex-1 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => {
              commitLabel();
              props.onToggleEdit(props.slot.id);
            }}
            disabled={props.busy}
            class="h-10 shrink-0 cursor-pointer rounded-xl border border-white/[0.08] bg-surface-elevated px-3 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </Show>
    </div>
  );
}

export function RemindersModal(props: RemindersModalProps): JSX.Element {
  const [newSlotLabel, setNewSlotLabel] = createSignal('');
  const [newSlotTime, setNewSlotTime] = createSignal('09:00');
  const [slotBusy, setSlotBusy] = createSignal(false);
  const [slotError, setSlotError] = createSignal<string | null>(null);
  const [slotsExpanded, setSlotsExpanded] = createSignal(
    untrack(() => props.reminderSlots.length === 0)
  );
  const [editingSlotId, setEditingSlotId] = createSignal<string | null>(null);
  let wasOpen = false;

  const badgeSupported = ReminderPlanner.isAppBadgeSupported();
  const isStandalone = ReminderPlanner.isStandalonePwa();
  const resolvedTz = () => ReminderPlanner.resolveCalendarTimeZone(props.trackerTimeZone);

  const assignedHabitCount = (slotId: string): number => {
    let count = 0;
    for (const habit of props.snapshot.habits) {
      if (habit.archivedAt !== null) continue;
      if (normalizeReminderSlotIds(habit.reminderSlotIds).includes(slotId)) {
        count += 1;
      }
    }
    return count;
  };

  const assignedTaskCount = (slotId: string): number => {
    let count = 0;
    for (const task of props.snapshot.tasks) {
      if (task.deletedAt !== null || getTaskStatus(task) !== 'open') continue;
      if (normalizeReminderSlotIds(task.reminderSlotIds).includes(slotId)) {
        count += 1;
      }
    }
    return count;
  };

  const toggleEditingSlot = (id: string) => {
    setEditingSlotId((prev) => (prev === id ? null : id));
  };

  const todayDesiredEvents = createMemo(() =>
    ReminderPlanner.buildDesiredEvents(
      props.snapshot,
      props.todayDay,
      { horizonDays: 1 },
      props.trackerTimeZone
    )
  );

  const slotLabelById = createMemo(() => {
    const map = new Map<string, string>();
    for (const slot of props.reminderSlots) {
      map.set(slot.id, slot.label);
    }
    return map;
  });

  const handleAddSlot = async (e: SubmitEvent) => {
    e.preventDefault();
    setSlotBusy(true);
    setSlotError(null);
    try {
      await props.onCreateSlot({
        label: normalizeReminderSlotLabel(newSlotLabel()),
        time: normalizeReminderSlotTime(newSlotTime()),
      });
      setNewSlotLabel('');
      setNewSlotTime('09:00');
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to create reminder slot.');
    } finally {
      setSlotBusy(false);
    }
  };

  const handleUpdateSlotLabel = async (id: string, label: string) => {
    setSlotBusy(true);
    setSlotError(null);
    try {
      await props.onUpdateSlot(id, { label });
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to update reminder slot.');
    } finally {
      setSlotBusy(false);
    }
  };

  const handleUpdateSlotTime = async (id: string, time: string) => {
    setSlotBusy(true);
    setSlotError(null);
    try {
      await props.onUpdateSlot(id, { time });
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to update reminder slot.');
    } finally {
      setSlotBusy(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    setSlotBusy(true);
    setSlotError(null);
    try {
      await props.onDeleteSlot(id);
      if (editingSlotId() === id) {
        setEditingSlotId(null);
      }
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to delete reminder slot.');
    } finally {
      setSlotBusy(false);
    }
  };

  createEffect(() => {
    if (!props.open) {
      wasOpen = false;
      return;
    }
    if (!wasOpen) {
      wasOpen = true;
      setSlotsExpanded(untrack(() => props.reminderSlots.length === 0));
      setEditingSlotId(null);
    }
    setSlotError(null);
  });

  return (
    <ModalShell
      open={props.open}
      titleId="reminders-modal-title"
      busy={props.busy || slotBusy()}
      closeOnBackdrop={true}
      maxWidthClass="sm:max-w-lg"
      onClose={() => props.onClose()}
    >
      <ModalHeader
        titleId="reminders-modal-title"
        title="Reminders & App Badge"
        subtitle="Manage reminder slots for habits and tasks, icon badge counts, and Google Calendar pushes."
        icon={<BellIcon class="h-4 w-4" />}
        onClose={() => props.onClose()}
        closeDisabled={props.busy || slotBusy()}
        compactHorizontal={true}
      />

      <Show when={props.error || slotError()}>
        {(msg) => (
          <div class="break-anywhere mx-5 mt-3 shrink-0 rounded-xl border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-xs text-danger-soft sm:mx-6">
            {msg()}
          </div>
        )}
      </Show>

      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        <BadgeSettingsCard
          badgeEnabled={props.prefs.badgeEnabled}
          badgePermission={props.badgePermission}
          badgeSupported={badgeSupported}
          isStandalone={isStandalone}
          pendingToday={props.pendingToday}
          onToggleBadge={props.onToggleBadge}
          onRequestBadgePermission={props.onRequestBadgePermission}
        />

        {/* Dynamic Reminder Slots Section (Collapsible) */}
        <section class="overflow-hidden rounded-2xl border border-white/[0.08] bg-canvas">
          <button
            type="button"
            onClick={() => setSlotsExpanded((prev) => !prev)}
            aria-expanded={slotsExpanded()}
            class="flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-white/[0.02]"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-2">
                <ClockIcon class="h-4 w-4 shrink-0 text-accent-soft" />
                <span class="text-sm font-medium text-ink">Reminder Slots</span>
              </div>
              <Show when={!slotsExpanded() && props.reminderSlots.length > 0}>
                <p class="truncate font-mono text-[11px] text-ink-subtle tabular-nums">
                  {props.reminderSlots
                    .map((s) => (s.label ? `${s.time} ${s.label}` : s.time))
                    .join(' · ')}
                </p>
              </Show>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <span class="font-mono text-xs whitespace-nowrap text-ink-subtle tabular-nums">
                {props.reminderSlots.length} {props.reminderSlots.length === 1 ? 'slot' : 'slots'}
              </span>
              <ChevronDownIcon
                class={`h-4 w-4 text-ink-subtle transition-transform duration-150 ${
                  slotsExpanded() ? '' : '-rotate-90'
                }`}
              />
            </div>
          </button>

          <Show when={slotsExpanded()}>
            <div class="space-y-3 border-t border-white/[0.06] px-4 pt-3 pb-4">
              <p class="text-xs text-ink-subtle">
                Create reusable time slots and assign them when editing habits or tasks. Both have
                no reminders by default until a slot is assigned.
              </p>

              <Show
                when={props.reminderSlots.length > 0}
                fallback={
                  <div class="rounded-xl border border-white/[0.06] bg-surface p-3 text-xs text-ink-subtle">
                    No reminder slots yet. Add a time slot below and assign it to habits or tasks
                    you want reminders for.
                  </div>
                }
              >
                <div class="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-surface">
                  <For each={props.reminderSlots}>
                    {(slot) => (
                      <ReminderSlotRow
                        slot={slot}
                        habitCount={assignedHabitCount(slot.id)}
                        taskCount={assignedTaskCount(slot.id)}
                        isEditing={editingSlotId() === slot.id}
                        busy={props.busy || slotBusy()}
                        onToggleEdit={toggleEditingSlot}
                        onUpdateLabel={handleUpdateSlotLabel}
                        onUpdateTime={handleUpdateSlotTime}
                        onDelete={handleDeleteSlot}
                      />
                    )}
                  </For>
                </div>
              </Show>

              <form
                onSubmit={(e) => void handleAddSlot(e)}
                class="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3 sm:flex-nowrap"
              >
                <div class="w-28 shrink-0">
                  <TimePicker
                    id="new-reminder-slot-time"
                    value={newSlotTime()}
                    onChange={(val) => setNewSlotTime(val)}
                    ariaLabel="New reminder slot time"
                  />
                </div>
                <input
                  type="text"
                  value={newSlotLabel()}
                  onInput={(e) => setNewSlotLabel(e.currentTarget.value)}
                  maxlength={32}
                  placeholder="Label (e.g. Morning, Evening)"
                  aria-label="New reminder slot label"
                  class="h-10 min-w-[130px] flex-1 rounded-xl border border-white/[0.1] bg-surface px-3 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={props.busy || slotBusy()}
                  class="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
                >
                  <PlusIcon class="h-3.5 w-3.5" />
                  <span>Add slot</span>
                </button>
              </form>
            </div>
          </Show>
        </section>

        <CalendarPushSection
          mode={props.mode}
          hasGoogleToken={props.hasGoogleToken}
          googleEmail={props.googleEmail}
          prefs={props.prefs}
          resolvedTimeZone={resolvedTz()}
          todayDesiredEvents={todayDesiredEvents()}
          slotLabelById={slotLabelById()}
          pendingToday={props.pendingToday}
          calendarSyncNeeded={props.calendarSyncNeeded}
          busy={props.busy}
          pendingPlan={props.pendingPlan}
          confirmDeleteOpen={props.confirmDeleteOpen}
          onToggleCalendar={props.onToggleCalendar}
          onChangeHorizon={props.onChangeHorizon}
          onPrepareCalendarSync={props.onPrepareCalendarSync}
          onConfirmCalendarSync={props.onConfirmCalendarSync}
          onCancelCalendarSync={props.onCancelCalendarSync}
          onRequestDeleteCalendar={props.onRequestDeleteCalendar}
          onConfirmDeleteCalendar={props.onConfirmDeleteCalendar}
          onCancelDeleteCalendar={props.onCancelDeleteCalendar}
        />
      </div>

      <div class="flex shrink-0 justify-end border-t border-white/[0.06] bg-surface px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
        <button
          type="button"
          onClick={() => props.onClose()}
          disabled={props.busy || slotBusy()}
          class="h-9 cursor-pointer rounded-xl px-4 text-xs font-medium text-ink-muted transition-colors hover:bg-white/[0.06] hover:text-ink disabled:opacity-50"
        >
          Close
        </button>
      </div>
    </ModalShell>
  );
}
