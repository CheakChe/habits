import { For, JSX, Show, createMemo } from 'solid-js';
import type { Habit, HabitCheckin, ReminderSlot } from '../../types/domain';
import type { TodayHabitMetrics } from '../../types/views';
import { HabitAppearance } from '../../utils/habit-appearance';
import {
  formatHabitNumericValue,
  getHabitCheckinValueForDay,
  getHabitScheduleAtDay,
  isHabitCheckinDoneForDay,
} from '../../utils/habit-schedule';
import { getStreakMilestone, isExactStreakMilestone } from '../../utils/streaks/habit-metrics';
import { MeasuredQuickControls } from '../controls/MeasuredQuickControls';
import { HabitBadge } from '../HabitBadge';
import { CheckIcon, ClockIcon, NoteIcon } from '../Icons';

export interface TodayHabitItemProps {
  habit: Habit;
  todayDay: number;
  checkinEntry: HabitCheckin | undefined;
  existingNote: string;
  habitMetrics: TodayHabitMetrics;
  activeSlotMap: Map<string, ReminderSlot>;
  isNoteOpen: boolean;
  noteDraft: string;
  onToggleCheckin: (habitId: string, dayIndex: number, nextDone: boolean) => Promise<void>;
  onSetCheckinValue: (habitId: string, dayIndex: number, value: number) => Promise<void>;
  onIncrementCheckinValue: (habitId: string, dayIndex: number, delta: number) => Promise<void>;
  onToggleNoteEditor: (habit: Habit) => void;
  onChangeNoteDraft: (text: string) => void;
  onSaveNote: (habitId: string) => Promise<void>;
}

export function TodayHabitItem(props: TodayHabitItemProps): JSX.Element {
  const activeSchedule = () => getHabitScheduleAtDay(props.habit, props.todayDay);
  const activeTarget = () => activeSchedule().dailyTarget;
  const currentValue = () =>
    getHabitCheckinValueForDay(props.habit, props.checkinEntry, props.todayDay);
  const isDone = () => isHabitCheckinDoneForDay(props.habit, props.checkinEntry, props.todayDay);
  const isPartial = () => {
    const target = activeTarget();
    return target !== null && !isDone() && currentValue() > 0;
  };
  const partialPct = () => {
    const target = activeTarget();
    if (target === null || target <= 0) return 0;
    return Math.min(100, Math.round((currentValue() / target) * 100));
  };
  const accentColor = () => props.habit.color;
  const metrics = () => props.habitMetrics.metrics;
  const weekly = () => props.habitMetrics.weekly;
  const flexStatus = () => props.habitMetrics.flexStatus;
  const streakUnitShort = () => (metrics().streakUnit === 'weeks' ? 'w' : 'd');
  const streakUnitLong = () => (metrics().streakUnit === 'weeks' ? 'week' : 'day');
  const milestone = () => getStreakMilestone(metrics().currentStreak);
  const exactMilestone = () => isExactStreakMilestone(metrics().currentStreak);

  const streakToneClass = () => {
    const m = milestone();
    if (m === 100) return 'text-milestone-gold';
    if (m === 30) return 'text-accent-tint';
    if (m === 7) return 'text-accent-soft';
    return '';
  };

  const assignedSlots = createMemo(() =>
    (props.habit.reminderSlotIds ?? [])
      .map((id) => props.activeSlotMap.get(id))
      .filter((s): s is ReminderSlot => Boolean(s))
      .sort((a, b) => a.time.localeCompare(b.time) || a.label.localeCompare(b.label))
  );

  return (
    <li
      class={`transition-colors hover:bg-white/[0.02] ${
        exactMilestone() ? 'bg-white/[0.015]' : ''
      }`}
    >
      <div class="flex min-h-[60px] items-center gap-3.5 px-5 py-3.5">
        <button
          type="button"
          onClick={() => void props.onToggleCheckin(props.habit.id, props.todayDay, !isDone())}
          aria-pressed={isDone()}
          aria-label={
            activeTarget() !== null
              ? isDone()
                ? `Reset ${props.habit.name} to 0`
                : `Complete ${props.habit.name} (${formatHabitNumericValue(activeTarget()!)}${props.habit.unit ? ` ${props.habit.unit}` : ''})`
              : `Mark ${props.habit.name} as ${isDone() ? 'not done' : 'done'}`
          }
          class={`relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border transition-all duration-150 ${
            isDone()
              ? 'border-transparent'
              : isPartial()
                ? 'border-white/[0.22] bg-canvas text-ink-secondary hover:border-white/40'
                : 'border-white/[0.12] bg-canvas text-transparent hover:border-white/30'
          }`}
          style={
            isDone()
              ? {
                  'background-color': accentColor(),
                  color: HabitAppearance.getContrastTextColor(accentColor()),
                }
              : undefined
          }
        >
          <Show when={isPartial()}>
            <span
              aria-hidden="true"
              class="absolute inset-x-0 bottom-0 opacity-25 transition-all"
              style={{
                height: `${partialPct()}%`,
                'background-color': accentColor(),
              }}
            />
          </Show>
          <CheckIcon class="relative z-10 h-5 w-5" />
        </button>

        <div class="min-w-0 flex-1">
          <div class="flex items-start gap-2.5">
            <HabitBadge color={props.habit.color} badge={props.habit.badge} size="sm" />
            <p
              class={`line-clamp-2 text-sm font-medium break-words transition-colors ${
                isDone() ? 'text-ink-subtle line-through' : 'text-ink'
              }`}
              title={props.habit.name}
            >
              {props.habit.name}
            </p>
          </div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-subtle">
            <Show when={activeTarget() !== null}>
              <span
                class={`font-mono tabular-nums ${
                  isDone() ? 'text-accent-soft' : 'text-ink-secondary'
                }`}
              >
                {formatHabitNumericValue(currentValue())}/{formatHabitNumericValue(activeTarget()!)}
                {props.habit.unit ? ` ${props.habit.unit}` : ''}
              </span>
              <span aria-hidden="true">·</span>
            </Show>
            <span
              class={`font-mono tabular-nums ${streakToneClass()}`}
              title={
                milestone() ? `${milestone()}-${streakUnitLong()} streak milestone` : undefined
              }
            >
              {metrics().currentStreak}
              {streakUnitShort()} streak
              <Show when={exactMilestone()}>
                <span>
                  {' '}
                  · {metrics().currentStreak}
                  {streakUnitShort()} milestone
                </span>
              </Show>
            </span>
            <Show when={weekly().scheduledDays > 0}>
              <span aria-hidden="true">·</span>
              <span
                class={`font-mono tabular-nums ${weekly().isComplete ? 'text-accent-soft' : ''}`}
              >
                {weekly().isComplete
                  ? `Week complete (${weekly().completedDays}/${weekly().scheduledDays})`
                  : `${weekly().completedDays}/${weekly().scheduledDays} this week`}
              </span>
            </Show>
            <Show when={flexStatus()?.mustDoToday}>
              <span aria-hidden="true">·</span>
              <span class="font-mono text-warning tabular-nums">
                {flexStatus()!.remainingDays === 1
                  ? 'Last day this week'
                  : `${flexStatus()!.remainingDays}d left for ${flexStatus()!.remainingNeeded}`}
              </span>
            </Show>
            <span aria-hidden="true">·</span>
            <span class="font-mono tabular-nums">
              {Math.round(metrics().completionRate * 100)}% (30d)
            </span>
            <Show when={props.existingNote && !props.isNoteOpen}>
              <span aria-hidden="true">·</span>
              <span
                class="line-clamp-2 max-w-full break-words text-ink-muted"
                title={props.existingNote}
              >
                {props.existingNote}
              </span>
            </Show>
          </div>
          <Show when={activeSchedule().weeklyTarget !== null || assignedSlots().length > 0}>
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Show when={activeSchedule().weeklyTarget !== null}>
                <span
                  class="inline-flex items-center rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-ink-secondary tabular-nums"
                  aria-label="Flexible weekly schedule"
                >
                  {activeSchedule().weeklyTarget}× / week
                </span>
              </Show>
              <For each={assignedSlots()}>
                {(slot) => (
                  <span class="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-1.5 py-0.5 font-mono text-[11px] text-accent-tint tabular-nums">
                    <ClockIcon class="h-3 w-3 shrink-0 text-accent-soft" />
                    <span>
                      {slot.time}
                      {slot.label ? ` ${slot.label}` : ''}
                    </span>
                  </span>
                )}
              </For>
            </div>
          </Show>
        </div>

        <button
          type="button"
          onClick={() => props.onToggleNoteEditor(props.habit)}
          aria-expanded={props.isNoteOpen}
          aria-label={`Day note for ${props.habit.name}`}
          class={`flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            props.existingNote || props.isNoteOpen
              ? 'bg-accent/10 text-accent-soft'
              : 'text-ink-subtle hover:bg-white/[0.05] hover:text-ink'
          }`}
        >
          <NoteIcon class="h-4 w-4" />
        </button>
      </div>

      <Show when={activeTarget() !== null}>
        <div class="px-5 pb-3.5 pl-[4.75rem]">
          <MeasuredQuickControls
            habitName={props.habit.name}
            accentColor={accentColor()}
            unit={props.habit.unit}
            value={currentValue()}
            target={activeTarget()!}
            onIncrement={(delta) =>
              props.onIncrementCheckinValue(props.habit.id, props.todayDay, delta)
            }
            onSetValue={(val) => props.onSetCheckinValue(props.habit.id, props.todayDay, val)}
          />
        </div>
      </Show>

      <Show when={props.isNoteOpen}>
        <div class="flex items-center gap-2.5 px-5 pt-1 pb-4">
          <input
            type="text"
            value={props.noteDraft}
            onInput={(e) => props.onChangeNoteDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void props.onSaveNote(props.habit.id);
              }
            }}
            placeholder="Add a note for today..."
            autofocus
            class="h-10 flex-1 rounded-xl border border-white/[0.1] bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void props.onSaveNote(props.habit.id)}
            class="h-10 shrink-0 cursor-pointer rounded-xl bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-hover"
          >
            Save
          </button>
        </div>
      </Show>
    </li>
  );
}
