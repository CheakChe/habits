import { For, JSX, Show, createSignal } from 'solid-js';
import type { Habit, Task } from '../types/domain';
import type { TodayViewData } from '../types/views';
import { CivilCalendar } from '../utils/civil-calendar';
import { TodayHabitSortMode } from '../utils/today-board';
import { Select } from './controls/Select';
import { ArrowUpDownIcon, ChevronDownIcon, PlusIcon } from './Icons';
import { TodayHabitItem } from './today/TodayHabitItem';
import { TodayTaskItem } from './today/TodayTaskItem';

const EMPTY_PARTITIONED_TASKS: TodayViewData['partitionedTasks'] = {
  overdue: [],
  dueToday: [],
};
const EMPTY_CHECKIN_MAP: TodayViewData['checkinMap'] = new Map();
const EMPTY_NOTE_MAP: TodayViewData['noteMap'] = new Map();
const EMPTY_SLOT_MAP: TodayViewData['activeSlotMap'] = new Map();

interface TodayViewProps {
  todayDay: number;
  goalsExpanded: boolean;
  todayData: TodayViewData | null;
  sortMode: TodayHabitSortMode;
  onChangeSortMode: (sort: TodayHabitSortMode) => void;
  onToggleGoalsExpanded: () => void;
  onToggleCheckin: (habitId: string, dayIndex: number, nextDone: boolean) => Promise<void>;
  onSetCheckinValue: (habitId: string, dayIndex: number, value: number) => Promise<void>;
  onIncrementCheckinValue: (habitId: string, dayIndex: number, delta: number) => Promise<void>;
  onSaveNote: (habitId: string, dayIndex: number, text: string) => Promise<void>;
  onToggleTask: (task: Task) => Promise<void>;
  onQuickAddTask: (title: string, dueDay: number | null) => Promise<void>;
  onScheduleTaskToday: (task: Task) => Promise<void>;
  onOpenNewHabit: () => void;
  onOpenEditTask: (task: Task) => void;
}

export function TodayView(props: TodayViewProps): JSX.Element {
  const [expandedNoteHabitId, setExpandedNoteHabitId] = createSignal<string | null>(null);
  const [noteDraft, setNoteDraft] = createSignal('');
  const [quickTaskTitle, setQuickTaskTitle] = createSignal('');
  const [addingTask, setAddingTask] = createSignal(false);
  const [quickGoalTitle, setQuickGoalTitle] = createSignal('');
  const [addingGoal, setAddingGoal] = createSignal(false);

  const todayData = () => props.todayData;
  const scheduledHabits = () => todayData()?.scheduledHabits ?? [];
  const partitionedTasks = () => todayData()?.partitionedTasks ?? EMPTY_PARTITIONED_TASKS;
  const noDateTasks = () => todayData()?.noDateTasks ?? [];
  const checkinMap = () => todayData()?.checkinMap ?? EMPTY_CHECKIN_MAP;
  const noteMap = () => todayData()?.noteMap ?? EMPTY_NOTE_MAP;
  const activeSlotMap = () => todayData()?.activeSlotMap ?? EMPTY_SLOT_MAP;
  const completedHabitsCount = () => todayData()?.completedHabitsCount ?? 0;

  const openNoteEditor = (habit: Habit) => {
    if (expandedNoteHabitId() === habit.id) {
      setExpandedNoteHabitId(null);
      return;
    }
    setNoteDraft(noteMap().get(habit.id) ?? '');
    setExpandedNoteHabitId(habit.id);
  };

  const handleSaveNote = async (habitId: string) => {
    await props.onSaveNote(habitId, props.todayDay, noteDraft());
    setExpandedNoteHabitId(null);
  };

  const handleQuickTaskSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = quickTaskTitle().trim();
    if (!trimmed) return;
    setAddingTask(true);
    try {
      await props.onQuickAddTask(trimmed, props.todayDay);
      setQuickTaskTitle('');
    } finally {
      setAddingTask(false);
    }
  };

  const handleQuickGoalSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = quickGoalTitle().trim();
    if (!trimmed) return;
    setAddingGoal(true);
    try {
      await props.onQuickAddTask(trimmed, null);
      setQuickGoalTitle('');
    } finally {
      setAddingGoal(false);
    }
  };

  return (
    <Show when={props.todayData}>
      <div class="space-y-8">
        <div class="flex flex-col justify-between gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-end">
          <div class="space-y-1">
            <h1 class="font-display text-3xl font-semibold tracking-tight text-ink">Today</h1>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-ink-subtle">
              <span>{CivilCalendar.formatFullDate(props.todayDay)}</span>
              <span aria-hidden="true">·</span>
              <span class="font-mono tabular-nums">
                {completedHabitsCount()}/{scheduledHabits().length} habits done
              </span>
              <Show when={partitionedTasks().overdue.length > 0}>
                <span aria-hidden="true">·</span>
                <span class="font-mono text-warning tabular-nums">
                  {partitionedTasks().overdue.length} overdue
                </span>
              </Show>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => props.onOpenNewHabit()}
              class="inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface-elevated px-4 text-sm font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-hover"
            >
              <PlusIcon class="h-4 w-4 text-accent-soft" />
              <span>New Habit</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <section class="overflow-hidden rounded-2xl border border-white/[0.08] bg-surface lg:col-span-7">
            <div class="flex items-center justify-between gap-2 border-b border-white/[0.06] px-5 py-3.5 sm:px-6">
              <div class="flex min-w-0 items-baseline gap-2 sm:gap-2.5">
                <h2 class="truncate font-display text-base font-semibold text-ink">
                  Scheduled Habits
                </h2>
                <span class="shrink-0 font-mono text-xs text-ink-subtle tabular-nums">
                  {scheduledHabits().length === 0
                    ? 'None today'
                    : `${completedHabitsCount()} of ${scheduledHabits().length}`}
                </span>
              </div>

              <Select<TodayHabitSortMode>
                ariaLabel="Sort scheduled habits"
                compact={true}
                portal={true}
                icon={<ArrowUpDownIcon class="h-3.5 w-3.5 text-ink-subtle" />}
                value={props.sortMode}
                options={[
                  { value: 'default', label: 'Default Order', shortLabel: 'Default' },
                  {
                    value: 'unfinished_first',
                    label: 'Unfinished First',
                    shortLabel: 'Unfinished',
                  },
                  { value: 'reminder_time', label: 'Reminder Time', shortLabel: 'Reminder' },
                  { value: 'streak_desc', label: 'Streak: Highest', shortLabel: 'Streak' },
                  { value: 'name', label: 'Name A–Z' },
                ]}
                onChange={(next) => props.onChangeSortMode(next)}
              />
            </div>

            <Show
              when={scheduledHabits().length > 0}
              fallback={
                <div class="space-y-4 px-6 py-12 text-center">
                  <p class="mx-auto max-w-sm text-sm text-ink-subtle">
                    No habits are scheduled for today. Create a daily habit or adjust an existing
                    schedule.
                  </p>
                  <button
                    type="button"
                    onClick={() => props.onOpenNewHabit()}
                    class="h-10 cursor-pointer rounded-xl bg-accent px-5 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
                  >
                    Create First Habit
                  </button>
                </div>
              }
            >
              <ul class="divide-y divide-white/[0.06]">
                <For each={scheduledHabits()}>
                  {(habit) => (
                    <TodayHabitItem
                      habit={habit}
                      todayDay={props.todayDay}
                      checkinEntry={checkinMap().get(habit.id)}
                      existingNote={noteMap().get(habit.id) ?? ''}
                      habitMetrics={todayData()!.habitMetricsMap.get(habit.id)!}
                      activeSlotMap={activeSlotMap()}
                      isNoteOpen={expandedNoteHabitId() === habit.id}
                      noteDraft={noteDraft()}
                      onToggleCheckin={props.onToggleCheckin}
                      onSetCheckinValue={props.onSetCheckinValue}
                      onIncrementCheckinValue={props.onIncrementCheckinValue}
                      onToggleNoteEditor={openNoteEditor}
                      onChangeNoteDraft={setNoteDraft}
                      onSaveNote={handleSaveNote}
                    />
                  )}
                </For>
              </ul>
            </Show>
          </section>

          <div class="space-y-6 lg:col-span-5">
            <section class="overflow-hidden rounded-2xl border border-white/[0.08] bg-surface">
              <div class="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
                <h2 class="font-display text-base font-semibold text-ink">
                  Tasks Due &amp; Overdue
                </h2>
                <span class="font-mono text-xs text-ink-subtle tabular-nums">
                  {partitionedTasks().overdue.length + partitionedTasks().dueToday.length} open
                </span>
              </div>

              <form
                onSubmit={(e) => void handleQuickTaskSubmit(e)}
                class="flex items-center gap-2 border-b border-white/[0.06] px-5 py-3.5"
              >
                <input
                  type="text"
                  value={quickTaskTitle()}
                  onInput={(e) => setQuickTaskTitle(e.currentTarget.value)}
                  placeholder="Quick task due today..."
                  class="h-10 flex-1 rounded-xl border border-white/[0.1] bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={addingTask() || quickTaskTitle().trim() === ''}
                  class="h-10 shrink-0 cursor-pointer rounded-xl bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-40"
                >
                  Add
                </button>
              </form>

              <Show
                when={
                  partitionedTasks().overdue.length > 0 || partitionedTasks().dueToday.length > 0
                }
                fallback={
                  <div class="px-6 py-10 text-center">
                    <p class="text-sm text-ink-subtle">
                      No tasks due today or overdue. Add one above or manage all tasks in the Tasks
                      view.
                    </p>
                  </div>
                }
              >
                <ul class="divide-y divide-white/[0.06]">
                  <For each={partitionedTasks().overdue}>
                    {(task) => (
                      <TodayTaskItem
                        task={task}
                        variant="overdue"
                        todayDay={props.todayDay}
                        activeSlotMap={activeSlotMap()}
                        onToggleTask={props.onToggleTask}
                        onOpenEditTask={props.onOpenEditTask}
                      />
                    )}
                  </For>

                  <For each={partitionedTasks().dueToday}>
                    {(task) => (
                      <TodayTaskItem
                        task={task}
                        variant="due_today"
                        todayDay={props.todayDay}
                        activeSlotMap={activeSlotMap()}
                        onToggleTask={props.onToggleTask}
                        onOpenEditTask={props.onOpenEditTask}
                      />
                    )}
                  </For>
                </ul>
              </Show>
            </section>

            {/* Collapsible Goals / No Due Date list */}
            <section class="overflow-hidden rounded-2xl border border-white/[0.08] bg-surface">
              <button
                type="button"
                onClick={() => props.onToggleGoalsExpanded()}
                aria-expanded={props.goalsExpanded}
                class="flex w-full cursor-pointer items-center justify-between gap-3 px-6 py-4 text-left transition-colors hover:bg-white/[0.02]"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <h2 class="truncate font-display text-base font-semibold text-ink">
                    Goals · No Due Date
                  </h2>
                </div>
                <div class="flex shrink-0 items-center gap-2.5">
                  <span class="font-mono text-xs text-ink-subtle tabular-nums">
                    {noDateTasks().length} open
                  </span>
                  <ChevronDownIcon
                    class={`h-4 w-4 text-ink-subtle transition-transform duration-150 ${
                      props.goalsExpanded ? '' : '-rotate-90'
                    }`}
                  />
                </div>
              </button>

              <Show when={props.goalsExpanded}>
                <div class="border-t border-white/[0.06]">
                  <form
                    onSubmit={(e) => void handleQuickGoalSubmit(e)}
                    class="flex items-center gap-2 border-b border-white/[0.06] px-5 py-3.5"
                  >
                    <input
                      type="text"
                      value={quickGoalTitle()}
                      onInput={(e) => setQuickGoalTitle(e.currentTarget.value)}
                      placeholder="Add a goal (no due date)..."
                      class="h-10 flex-1 rounded-xl border border-white/[0.1] bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={addingGoal() || quickGoalTitle().trim() === ''}
                      class="h-10 shrink-0 cursor-pointer rounded-xl border border-white/[0.08] bg-surface-elevated px-4 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
                    >
                      Add
                    </button>
                  </form>

                  <Show
                    when={noDateTasks().length > 0}
                    fallback={
                      <div class="px-6 py-7 text-center">
                        <p class="text-xs text-ink-subtle">
                          No dateless goals yet. Add one above for things without a fixed deadline.
                        </p>
                      </div>
                    }
                  >
                    <ul class="divide-y divide-white/[0.06]">
                      <For each={noDateTasks()}>
                        {(task) => (
                          <TodayTaskItem
                            task={task}
                            variant="goal"
                            todayDay={props.todayDay}
                            activeSlotMap={activeSlotMap()}
                            onToggleTask={props.onToggleTask}
                            onOpenEditTask={props.onOpenEditTask}
                            onScheduleToday={props.onScheduleTaskToday}
                          />
                        )}
                      </For>
                    </ul>
                  </Show>
                </div>
              </Show>
            </section>
          </div>
        </div>
      </div>
    </Show>
  );
}
