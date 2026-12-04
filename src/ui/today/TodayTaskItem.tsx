import { For, JSX, Show, createMemo } from 'solid-js';
import type { ReminderSlot, Task } from '../../types/domain';
import { CivilCalendar } from '../../utils/civil-calendar';
import { AlertIcon, CheckIcon, ClockIcon, RepeatIcon } from '../Icons';

export type TodayTaskItemVariant = 'overdue' | 'due_today' | 'goal';

export interface TodayTaskItemProps {
  task: Task;
  variant: TodayTaskItemVariant;
  todayDay: number;
  activeSlotMap: Map<string, ReminderSlot>;
  onToggleTask: (task: Task) => Promise<void>;
  onOpenEditTask: (task: Task) => void;
  onScheduleToday?: (task: Task) => Promise<void>;
}

export function TodayTaskItem(props: TodayTaskItemProps): JSX.Element {
  const isGoal = () => props.variant === 'goal';
  const isOverdue = () => props.variant === 'overdue';

  const taskSlots = createMemo(() =>
    (props.task.reminderSlotIds ?? [])
      .map((id) => props.activeSlotMap.get(id))
      .filter((s): s is ReminderSlot => Boolean(s))
      .sort((a, b) => a.time.localeCompare(b.time) || a.label.localeCompare(b.label))
  );

  return (
    <li
      class={`flex transition-colors hover:bg-white/[0.02] ${
        isGoal() ? 'items-center gap-3 px-5 py-3' : 'items-start gap-3.5 px-5 py-3.5'
      }`}
    >
      <button
        type="button"
        onClick={() => void props.onToggleTask(props.task)}
        aria-label={`${isGoal() ? 'Complete goal' : 'Complete task'} ${props.task.title}`}
        class={`flex shrink-0 cursor-pointer items-center justify-center rounded-xl border bg-canvas text-transparent transition-colors ${
          isGoal() ? 'h-10 w-10' : 'h-11 w-11'
        } ${
          isOverdue()
            ? 'border-danger/40 hover:border-danger'
            : 'border-white/[0.12] hover:border-white/30'
        }`}
      >
        <CheckIcon class="h-4 w-4" />
      </button>

      <button
        type="button"
        onClick={() => props.onOpenEditTask(props.task)}
        class="min-w-0 flex-1 cursor-pointer py-0.5 text-left"
      >
        <p class="line-clamp-2 text-sm font-medium break-words text-ink" title={props.task.title}>
          {props.task.title}
        </p>

        <Show when={!isGoal() || props.task.note || props.task.repeatable}>
          <div
            class={`mt-0.5 flex flex-wrap items-center gap-1.5 text-xs ${
              isOverdue() ? 'text-danger-soft' : 'text-ink-subtle'
            }`}
          >
            <Show when={isOverdue()}>
              <AlertIcon class="h-3.5 w-3.5 shrink-0 text-danger" />
              <span class="font-mono tabular-nums">
                Overdue · {CivilCalendar.formatShortDate(props.task.dueDay ?? props.todayDay)}
              </span>
            </Show>

            <Show when={props.variant === 'due_today'}>
              <span>Due today</span>
            </Show>

            <Show when={props.task.repeatable}>
              <Show when={!isGoal()}>
                <span aria-hidden="true" class="text-ink-faint">
                  ·
                </span>
              </Show>
              <span class="inline-flex items-center gap-1 text-accent-soft">
                <RepeatIcon class="h-3 w-3" />
                Repeats
              </span>
            </Show>

            <Show when={!isOverdue() && props.task.note}>
              <Show when={props.variant === 'due_today' || props.task.repeatable}>
                <span aria-hidden="true" class="text-ink-faint">
                  ·
                </span>
              </Show>
              <span class="line-clamp-2 max-w-full break-words" title={props.task.note}>
                {props.task.note}
              </span>
            </Show>
          </div>
        </Show>

        <Show when={taskSlots().length > 0}>
          <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
            <For each={taskSlots()}>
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
      </button>

      <Show when={isGoal() && props.onScheduleToday}>
        <button
          type="button"
          onClick={() => void props.onScheduleToday?.(props.task)}
          title="Schedule for today"
          class="h-8 shrink-0 cursor-pointer rounded-lg border border-white/[0.08] bg-canvas px-2.5 text-[11px] font-medium whitespace-nowrap text-ink-muted transition-colors hover:bg-surface-elevated hover:text-accent-soft"
        >
          Today
        </button>
      </Show>
    </li>
  );
}
