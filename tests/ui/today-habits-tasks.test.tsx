import { createRoot, createSignal } from 'solid-js';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';
import { createHabitsDataSelector, createTodayDataSelector } from '../../src/store/board-selectors';
import { DomainSnapshot, Habit, ReminderSlot, Task } from '../../src/types/domain';
import { TestHabitsView, TestTasksView, TestTodayView } from './view-test-helpers';
import { HabitsView } from '../../src/ui/HabitsView';
import { TasksView } from '../../src/ui/TasksView';
import { TodayView } from '../../src/ui/TodayView';
import { CivilCalendar } from '../../src/utils/civil-calendar';
import { HabitsSortMode, OPEN_TASK_BUCKETS, TodayHabitSortMode } from '../../src/utils/today-board';

const TODAY = CivilCalendar.fromLocalDate(2026, 11, 25);

function makeHabit(overrides: Partial<Habit> & { id: string; name: string }): Habit {
  return {
    color: '#3B82F6',
    weekdays: 0x7f,
    weeklyTarget: null,
    startDay: TODAY - 14,
    archivedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    note: '',
    dueDay: TODAY,
    done: false,
    status: 'open',
    completedDay: null,
    repeatable: false,
    deletedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('TodayView', () => {
  it('renders empty state and triggers onOpenNewHabit', () => {
    const onOpenNewHabit = vi.fn();
    render(() => (
      <TestTodayView
        snapshot={{ habits: [], checkins: [], notes: [], tasks: [] }}
        todayDay={TODAY}
        goalsExpanded={true}
        onToggleGoalsExpanded={() => {}}
        onToggleCheckin={async () => {}}
        onSetCheckinValue={async () => {}}
        onIncrementCheckinValue={async () => {}}
        onSaveNote={async () => {}}
        onToggleTask={async () => {}}
        onQuickAddTask={async () => {}}
        onScheduleTaskToday={async () => {}}
        onOpenNewHabit={onOpenNewHabit}
        onOpenEditTask={() => {}}
      />
    ));

    expect(screen.getByText(/no habits are scheduled for today/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /create first habit/i }));
    expect(onOpenNewHabit).toHaveBeenCalledTimes(1);
  });

  it('handles boolean & measured habits, day notes, quick tasks, overdue tasks, and goals', () => {
    const onToggleCheckin = vi.fn().mockResolvedValue(undefined);
    const onSetCheckinValue = vi.fn().mockResolvedValue(undefined);
    const onIncrementCheckinValue = vi.fn().mockResolvedValue(undefined);
    const onSaveNote = vi.fn().mockResolvedValue(undefined);
    const onToggleTask = vi.fn().mockResolvedValue(undefined);
    const onQuickAddTask = vi.fn().mockResolvedValue(undefined);
    const onScheduleTaskToday = vi.fn().mockResolvedValue(undefined);
    const onToggleGoalsExpanded = vi.fn();
    const onOpenEditTask = vi.fn();

    const snapshot: DomainSnapshot = {
      habits: [
        makeHabit({
          id: 'h-1',
          name: 'Drink Water',
          color: '#22C55E',
          badge: { kind: 'emoji', value: '💧' },
          dailyTarget: 8,
          unit: 'cups',
          reminderSlotIds: ['s1'],
        }),
        makeHabit({
          id: 'h-2',
          name: 'Workout',
          weeklyTarget: 3,
          weekdays: 0x7f,
        }),
      ],
      checkins: [{ habitId: 'h-1', dayIndex: TODAY, done: false, value: 3, updatedAt: 1000 }],
      notes: [{ habitId: 'h-2', dayIndex: TODAY, text: 'Felt strong', updatedAt: 1000 }],
      tasks: [
        makeTask({
          id: 't-10',
          title: 'Pay rent',
          dueDay: TODAY - 2,
          repeatable: true,
          reminderSlotIds: ['s2'],
        }),
        makeTask({ id: 't-11', title: 'Call dentist', dueDay: TODAY, note: 'Morning' }),
        makeTask({ id: 't-12', title: 'Learn Rust', dueDay: null, note: 'Side goal' }),
      ],
      reminderSlots: [
        { id: 's1', label: 'Morning', time: '09:00', deletedAt: null, createdAt: 1, updatedAt: 1 },
        { id: 's2', label: 'Noon', time: '13:00', deletedAt: null, createdAt: 2, updatedAt: 2 },
      ],
    };

    render(() => (
      <TestTodayView
        snapshot={snapshot}
        todayDay={TODAY}
        goalsExpanded={true}
        onToggleGoalsExpanded={onToggleGoalsExpanded}
        onToggleCheckin={onToggleCheckin}
        onSetCheckinValue={onSetCheckinValue}
        onIncrementCheckinValue={onIncrementCheckinValue}
        onSaveNote={onSaveNote}
        onToggleTask={onToggleTask}
        onQuickAddTask={onQuickAddTask}
        onScheduleTaskToday={onScheduleTaskToday}
        onOpenNewHabit={() => {}}
        onOpenEditTask={onOpenEditTask}
      />
    ));

    expect(screen.getByText('Drink Water')).toBeInTheDocument();
    expect(screen.getByText('3/8 cups')).toBeInTheDocument();
    expect(screen.getByText('3× / week')).toBeInTheDocument();
    expect(screen.getByText('09:00 Morning')).toBeInTheDocument();
    expect(screen.getByText('13:00 Noon')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toBeInTheDocument();

    // Measured +1 and toggle complete
    fireEvent.click(screen.getByRole('button', { name: /add 1 cups to drink water/i }));
    expect(onIncrementCheckinValue).toHaveBeenCalledWith('h-1', TODAY, 1);

    fireEvent.click(screen.getByRole('button', { name: /complete drink water/i }));
    expect(onToggleCheckin).toHaveBeenCalledWith('h-1', TODAY, true);

    // Open & save note for Workout
    fireEvent.click(screen.getByRole('button', { name: /day note for workout/i }));
    const noteInput = screen.getByPlaceholderText(/add a note for today/i);
    fireEvent.input(noteInput, { target: { value: 'Great session' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(onSaveNote).toHaveBeenCalledWith('h-2', TODAY, 'Great session');

    // Quick add today task & dateless goal
    const quickTaskInput = screen.getByPlaceholderText(/quick task due today/i);
    fireEvent.input(quickTaskInput, { target: { value: 'Buy milk' } });
    fireEvent.submit(quickTaskInput.closest('form')!);
    expect(onQuickAddTask).toHaveBeenCalledWith('Buy milk', TODAY);

    const quickGoalInput = screen.getByPlaceholderText(/add a goal/i);
    fireEvent.input(quickGoalInput, { target: { value: 'Read 20 books' } });
    fireEvent.submit(quickGoalInput.closest('form')!);
    expect(onQuickAddTask).toHaveBeenCalledWith('Read 20 books', null);

    // Toggle task, edit task, schedule goal today, collapse goals
    fireEvent.click(screen.getByRole('button', { name: /complete task pay rent/i }));
    expect(onToggleTask).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Call dentist').closest('button')!);
    expect(onOpenEditTask).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^today$/i }));
    expect(onScheduleTaskToday).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /goals · no due date/i }));
    expect(onToggleGoalsExpanded).toHaveBeenCalledTimes(1);
  });

  it('sorts scheduled habits via the Today sort selector', () => {
    const snapshot: DomainSnapshot = {
      habits: [
        makeHabit({
          id: 'h-1',
          name: 'Zebra',
          createdAt: 100,
          reminderSlotIds: ['s-late'],
        }),
        makeHabit({
          id: 'h-2',
          name: 'Alpha',
          createdAt: 200,
          reminderSlotIds: ['s-early'],
        }),
      ],
      checkins: [{ habitId: 'h-1', dayIndex: TODAY, done: true, updatedAt: 1000 }],
      notes: [],
      tasks: [],
      reminderSlots: [
        {
          id: 's-late',
          label: 'Night',
          time: '21:00',
          deletedAt: null,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 's-early',
          label: 'Morning',
          time: '07:00',
          deletedAt: null,
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    };

    const getOrder = () => screen.getAllByText(/^(Zebra|Alpha)$/).map((el) => el.textContent);

    render(() => (
      <TestTodayView
        snapshot={snapshot}
        todayDay={TODAY}
        goalsExpanded={true}
        onToggleGoalsExpanded={() => {}}
        onToggleCheckin={async () => {}}
        onSetCheckinValue={async () => {}}
        onIncrementCheckinValue={async () => {}}
        onSaveNote={async () => {}}
        onToggleTask={async () => {}}
        onQuickAddTask={async () => {}}
        onScheduleTaskToday={async () => {}}
        onOpenNewHabit={() => {}}
        onOpenEditTask={() => {}}
      />
    ));

    expect(getOrder()).toEqual(['Zebra', 'Alpha']);

    fireEvent.click(screen.getByRole('button', { name: /sort scheduled habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /unfinished first/i }));
    expect(getOrder()).toEqual(['Alpha', 'Zebra']);

    fireEvent.click(screen.getByRole('button', { name: /sort scheduled habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /default order/i }));
    expect(getOrder()).toEqual(['Zebra', 'Alpha']);

    fireEvent.click(screen.getByRole('button', { name: /sort scheduled habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /reminder time/i }));
    expect(getOrder()).toEqual(['Alpha', 'Zebra']);
  });
});

describe('HabitsView', () => {
  it('filters active vs archived habits and triggers create, edit, and archive/restore', () => {
    const onCreateHabit = vi.fn();
    const onEditHabit = vi.fn();
    const onToggleArchive = vi.fn().mockResolvedValue(undefined);

    const snapshot: DomainSnapshot = {
      habits: [
        makeHabit({
          id: 'h-1',
          name: 'Morning Run',
          dailyTarget: 5,
          unit: 'km',
          reminderSlotIds: ['s1'],
          scheduleHistory: [
            { fromDay: TODAY - 14, weekdays: 0x7f, weeklyTarget: null, dailyTarget: null },
            { fromDay: TODAY - 2, weekdays: 0x7f, weeklyTarget: null, dailyTarget: 5 },
          ],
        }),
        makeHabit({
          id: 'h-2',
          name: 'Flex Reading',
          weeklyTarget: 4,
          weekdays: 0b0011111,
        }),
        makeHabit({
          id: 'h-3',
          name: 'Flex Yoga',
          weeklyTarget: 2,
          weekdays: 0x7f,
        }),
        makeHabit({
          id: 'h-4',
          name: 'Old Habit',
          archivedAt: 5000,
        }),
      ],
      checkins: Array.from({ length: 7 }, (_, i) => ({
        habitId: 'h-1',
        dayIndex: TODAY - i,
        done: true,
        value: 5,
        updatedAt: 1000,
      })),
      notes: [],
      tasks: [],
      reminderSlots: [
        { id: 's1', label: 'Dawn', time: '07:00', deletedAt: null, createdAt: 1, updatedAt: 1 },
      ],
    };

    render(() => (
      <TestHabitsView
        snapshot={snapshot}
        todayDay={TODAY}
        onCreateHabit={onCreateHabit}
        onEditHabit={onEditHabit}
        onToggleArchive={onToggleArchive}
      />
    ));

    expect(screen.getByText('Morning Run')).toBeInTheDocument();
    expect(screen.getByText('Flex Reading')).toBeInTheDocument();
    expect(screen.getByText('Flex Yoga')).toBeInTheDocument();
    expect(screen.queryByText('Old Habit')).not.toBeInTheDocument();
    expect(screen.getByText('Goal 5 km/day')).toBeInTheDocument();
    expect(screen.getByText('4× / week')).toBeInTheDocument();
    expect(screen.getByText('2× / week')).toBeInTheDocument();
    expect(screen.getByLabelText('Allowed weekdays')).toBeInTheDocument();
    expect(screen.getByText('Any day')).toBeInTheDocument();
    expect(screen.getByText('07:00 Dawn')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /new habit/i }));
    expect(onCreateHabit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /edit morning run/i }));
    expect(onEditHabit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /archive morning run/i }));
    expect(onToggleArchive).toHaveBeenCalledTimes(1);

    // Switch to Archived filter
    fireEvent.click(screen.getByRole('button', { name: /^archived$/i }));
    expect(screen.getByText('Old Habit')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /restore old habit/i }));
    expect(onToggleArchive).toHaveBeenCalledTimes(2);
  });

  it('sorts active habits via the Habits sort selector', () => {
    const snapshot: DomainSnapshot = {
      habits: [
        makeHabit({ id: 'h-1', name: 'Zebra', createdAt: 100 }),
        makeHabit({ id: 'h-2', name: 'Alpha', createdAt: 200 }),
      ],
      checkins: [{ habitId: 'h-2', dayIndex: TODAY, done: true, updatedAt: 1000 }],
      notes: [],
      tasks: [],
    };

    const getOrder = () => screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent);

    render(() => (
      <TestHabitsView
        snapshot={snapshot}
        todayDay={TODAY}
        onCreateHabit={() => {}}
        onEditHabit={() => {}}
        onToggleArchive={async () => {}}
      />
    ));

    expect(getOrder()).toEqual(['Zebra', 'Alpha']);

    fireEvent.click(screen.getByRole('button', { name: /sort habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /newest first/i }));
    expect(getOrder()).toEqual(['Alpha', 'Zebra']);

    fireEvent.click(screen.getByRole('button', { name: /sort habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /default order/i }));
    expect(getOrder()).toEqual(['Zebra', 'Alpha']);

    fireEvent.click(screen.getByRole('button', { name: /sort habits/i }));
    fireEvent.click(screen.getByRole('option', { name: /30d rate: highest/i }));
    expect(getOrder()).toEqual(['Alpha', 'Zebra']);
  });
});

describe('TasksView', () => {
  it('renders task statuses, searches, clears search, toggles, schedules, edits, and deletes', () => {
    const onChangeStatusFilter = vi.fn();
    const onChangeSortMode = vi.fn();
    const onCreateTask = vi.fn();
    const onEditTask = vi.fn();
    const onToggleTask = vi.fn().mockResolvedValue(undefined);
    const onScheduleTaskToday = vi.fn().mockResolvedValue(undefined);
    const onDeleteTask = vi.fn().mockResolvedValue(undefined);

    const snapshot: DomainSnapshot = {
      habits: [],
      checkins: [],
      notes: [],
      tasks: [
        makeTask({
          id: 't-1',
          title: 'Overdue report',
          dueDay: TODAY - 1,
          repeatable: true,
          reminderSlotIds: ['s1'],
        }),
        makeTask({ id: 't-2', title: 'Someday goal', dueDay: null, note: 'Backlog' }),
        makeTask({
          id: 't-3',
          title: 'Done task',
          status: 'done',
          done: true,
          completedDay: TODAY,
        }),
        makeTask({ id: 't-4', title: 'Missed task', status: 'not_done', dueDay: TODAY - 3 }),
        makeTask({ id: 't-5', title: 'Archived task', status: 'archived', dueDay: TODAY - 4 }),
      ],
      reminderSlots: [
        { id: 's1', label: 'Evening', time: '18:00', deletedAt: null, createdAt: 1, updatedAt: 1 },
      ],
    };

    render(() => (
      <TestTasksView
        snapshot={snapshot}
        todayDay={TODAY}
        statusFilter={[...OPEN_TASK_BUCKETS]}
        onChangeStatusFilter={onChangeStatusFilter}
        sortMode="default"
        onChangeSortMode={onChangeSortMode}
        onCreateTask={onCreateTask}
        onEditTask={onEditTask}
        onToggleTask={onToggleTask}
        onScheduleTaskToday={onScheduleTaskToday}
        onDeleteTask={onDeleteTask}
      />
    ));

    expect(screen.getByText('Overdue report')).toBeInTheDocument();
    expect(screen.getByText('18:00 Evening')).toBeInTheDocument();
    expect(screen.getByText('Someday goal')).toBeInTheDocument();
    expect(screen.queryByText('Done task')).not.toBeInTheDocument();

    // Search filtering + empty fallback + Clear Search
    const search = screen.getByRole('searchbox', { name: /search tasks or notes/i });
    fireEvent.input(search, { target: { value: 'zzzzz' } });
    expect(screen.getByText(/no tasks match your search/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Clear Search'));
    expect(screen.getByText('Overdue report')).toBeInTheDocument();

    // Actions on tasks
    fireEvent.click(screen.getByRole('button', { name: /mark overdue report as completed/i }));
    expect(onToggleTask).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^today$/i }));
    expect(onScheduleTaskToday).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /edit overdue report/i }));
    expect(onEditTask).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /delete overdue report/i }));
    expect(onDeleteTask).toHaveBeenCalledWith('t-1');

    fireEvent.click(screen.getByRole('button', { name: /new task/i }));
    expect(onCreateTask).toHaveBeenCalledTimes(1);
  });

  it('renders closed-status tasks and empty-selection recovery buttons', () => {
    const onChangeStatusFilter = vi.fn();
    render(() => (
      <TestTasksView
        snapshot={{ habits: [], checkins: [], notes: [], tasks: [] }}
        todayDay={TODAY}
        statusFilter={[]}
        onChangeStatusFilter={onChangeStatusFilter}
        sortMode="title"
        onChangeSortMode={() => {}}
        onCreateTask={() => {}}
        onEditTask={() => {}}
        onToggleTask={async () => {}}
        onScheduleTaskToday={async () => {}}
        onDeleteTask={async () => {}}
      />
    ));

    expect(screen.getByText(/no task statuses selected/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /show open tasks/i }));
    expect(onChangeStatusFilter).toHaveBeenCalledWith([...OPEN_TASK_BUCKETS]);

    fireEvent.click(screen.getByRole('button', { name: /show all statuses/i }));
    expect(onChangeStatusFilter).toHaveBeenCalledWith('all');
  });

  it('renders safely without crashing when view-data props are null', () => {
    const { container } = render(() => (
      <>
        <TodayView
          todayDay={TODAY}
          goalsExpanded={true}
          todayData={null}
          sortMode="default"
          onChangeSortMode={() => {}}
          onToggleGoalsExpanded={() => {}}
          onToggleCheckin={async () => {}}
          onSetCheckinValue={async () => {}}
          onIncrementCheckinValue={async () => {}}
          onSaveNote={async () => {}}
          onToggleTask={async () => {}}
          onQuickAddTask={async () => {}}
          onScheduleTaskToday={async () => {}}
          onOpenNewHabit={() => {}}
          onOpenEditTask={() => {}}
        />
        <HabitsView
          todayDay={TODAY}
          habitsData={null}
          sortMode="default"
          onChangeSortMode={() => {}}
          onCreateHabit={() => {}}
          onEditHabit={() => {}}
          onToggleArchive={async () => {}}
        />
        <TasksView
          todayDay={TODAY}
          statusFilter="all"
          tasksData={null}
          onChangeStatusFilter={() => {}}
          sortMode="default"
          onChangeSortMode={() => {}}
          onCreateTask={() => {}}
          onEditTask={() => {}}
          onToggleTask={async () => {}}
          onScheduleTaskToday={async () => {}}
          onDeleteTask={async () => {}}
        />
      </>
    ));
    expect(container.textContent).toBe('');
  });
});

describe('Board selectors reactive habit sorting', () => {
  it('re-sorts Today and Habits selectors reactively on sortMode and slot time changes', () => {
    createRoot((dispose) => {
      try {
        const habits: Habit[] = [
          makeHabit({
            id: 'h-z',
            name: 'Zeta',
            createdAt: 100,
            startDay: TODAY - 5,
            reminderSlotIds: ['s-z'],
          }),
          makeHabit({
            id: 'h-a',
            name: 'Alpha',
            createdAt: 200,
            startDay: TODAY - 5,
            reminderSlotIds: ['s-a'],
          }),
        ];
        const [slots, setSlots] = createSignal<ReminderSlot[]>([
          { id: 's-z', label: 'Late', time: '20:00', deletedAt: null, createdAt: 1, updatedAt: 1 },
          { id: 's-a', label: 'Early', time: '07:00', deletedAt: null, createdAt: 2, updatedAt: 2 },
        ]);
        const [snapshot] = createSignal<DomainSnapshot>({
          habits,
          checkins: [
            { habitId: 'h-z', dayIndex: TODAY, done: true, updatedAt: 1 },
            { habitId: 'h-a', dayIndex: TODAY - 1, done: true, updatedAt: 2 },
            { habitId: 'h-a', dayIndex: TODAY - 2, done: true, updatedAt: 3 },
          ],
          notes: [],
          tasks: [],
        });

        const [todaySort, setTodaySort] = createSignal<TodayHabitSortMode>('default');
        const [habitsSort, setHabitsSort] = createSignal<HabitsSortMode>('default');

        const todaySelector = createTodayDataSelector({
          isActive: () => true,
          snapshot,
          reminderSlots: slots,
          todayDay: () => TODAY,
          sortMode: todaySort,
        });
        const habitsSelector = createHabitsDataSelector({
          isActive: () => true,
          snapshot,
          reminderSlots: slots,
          todayDay: () => TODAY,
          sortMode: habitsSort,
        });

        expect(todaySelector()?.scheduledHabits.map((h) => h.id)).toEqual(['h-z', 'h-a']);
        setTodaySort('unfinished_first');
        expect(todaySelector()?.scheduledHabits.map((h) => h.id)).toEqual(['h-a', 'h-z']);

        setTodaySort('reminder_time');
        expect(todaySelector()?.scheduledHabits.map((h) => h.id)).toEqual(['h-a', 'h-z']);

        // Updating reminder slot time re-sorts without mutating habits
        setSlots([
          { id: 's-z', label: 'Dawn', time: '05:30', deletedAt: null, createdAt: 1, updatedAt: 3 },
          { id: 's-a', label: 'Early', time: '07:00', deletedAt: null, createdAt: 2, updatedAt: 2 },
        ]);
        expect(todaySelector()?.scheduledHabits.map((h) => h.id)).toEqual(['h-z', 'h-a']);

        expect(habitsSelector()?.activeHabits.map((h) => h.id)).toEqual(['h-z', 'h-a']);
        setHabitsSort('newest');
        expect(habitsSelector()?.activeHabits.map((h) => h.id)).toEqual(['h-a', 'h-z']);
        setHabitsSort('rate_desc');
        expect(habitsSelector()?.activeHabits.map((h) => h.id)).toEqual(['h-a', 'h-z']);
        setHabitsSort('reminder_time');
        expect(habitsSelector()?.activeHabits.map((h) => h.id)).toEqual(['h-z', 'h-a']);
      } finally {
        dispose();
      }
    });
  });
});
