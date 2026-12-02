import { Accessor, Setter, createSignal } from 'solid-js';
import { Habit, Task } from '../types/domain';
import { TodayBoard } from '../utils/today-board';

export type TaskModalMode = 'create' | 'edit' | 'next';

export interface TaskDraftPrefill {
  title: string;
  note: string;
  dueDay: number | null;
  repeatable: boolean;
  reminderSlotIds?: string[];
}

export interface StatusBanner {
  kind: 'success' | 'error';
  text: string;
}

export interface UiSliceDeps {
  getTodayDay: Accessor<number>;
}

export interface UiSlice {
  banner: Accessor<StatusBanner | null>;
  setBanner: Setter<StatusBanner | null>;
  showSuccessBanner: (text: string) => void;
  showErrorBanner: (text: string) => void;
  clearBanner: () => void;
  habitModalOpen: Accessor<boolean>;
  editingHabit: Accessor<Habit | null>;
  taskModalOpen: Accessor<boolean>;
  taskModalMode: Accessor<TaskModalMode>;
  taskDraftPrefill: Accessor<TaskDraftPrefill | null>;
  editingTask: Accessor<Task | null>;
  openCreateHabit: () => void;
  openEditHabit: (habit: Habit) => void;
  closeHabitModal: () => void;
  openCreateTask: (options?: { dueDay?: number | null; reminderSlotIds?: string[] }) => void;
  openEditTask: (task: Task) => void;
  openNextTaskOccurrence: (completedTask: Task, todayDay: number) => void;
  closeTaskModal: () => void;
}

export function createUiSlice(deps: UiSliceDeps): UiSlice {
  const [banner, setBanner] = createSignal<StatusBanner | null>(null);
  const [habitModalOpen, setHabitModalOpen] = createSignal(false);
  const [editingHabit, setEditingHabit] = createSignal<Habit | null>(null);
  const [taskModalOpen, setTaskModalOpen] = createSignal(false);
  const [taskModalMode, setTaskModalMode] = createSignal<TaskModalMode>('create');
  const [taskDraftPrefill, setTaskDraftPrefill] = createSignal<TaskDraftPrefill | null>(null);
  const [editingTask, setEditingTask] = createSignal<Task | null>(null);

  const showSuccessBanner = (text: string): void => {
    setBanner({ kind: 'success', text });
  };

  const showErrorBanner = (text: string): void => {
    setBanner({ kind: 'error', text });
  };

  const clearBanner = (): void => {
    setBanner(null);
  };

  const openCreateHabit = (): void => {
    setEditingHabit(null);
    setHabitModalOpen(true);
  };

  const openEditHabit = (habit: Habit): void => {
    setEditingHabit(habit);
    setHabitModalOpen(true);
  };

  const closeHabitModal = (): void => {
    setHabitModalOpen(false);
  };

  const openCreateTask = (options?: {
    dueDay?: number | null;
    reminderSlotIds?: string[];
  }): void => {
    setEditingTask(null);
    setTaskModalMode('create');
    const cleanSlots = options?.reminderSlotIds?.filter((s) => s.trim().length > 0) ?? [];
    setTaskDraftPrefill({
      title: '',
      note: '',
      dueDay: options?.dueDay !== undefined ? options.dueDay : deps.getTodayDay(),
      repeatable: false,
      ...(cleanSlots.length > 0 ? { reminderSlotIds: cleanSlots } : {}),
    });
    setTaskModalOpen(true);
  };

  const openEditTask = (task: Task): void => {
    setEditingTask(task);
    setTaskModalMode('edit');
    setTaskDraftPrefill(null);
    setTaskModalOpen(true);
  };

  const openNextTaskOccurrence = (completedTask: Task, todayDay: number): void => {
    setEditingTask(null);
    setTaskModalMode('next');
    const inheritedSlots = completedTask.reminderSlotIds?.filter((s) => s.trim().length > 0) ?? [];
    setTaskDraftPrefill({
      title: completedTask.title,
      note: completedTask.note,
      dueDay: TodayBoard.suggestNextOccurrenceDueDay(completedTask, todayDay),
      repeatable: true,
      ...(inheritedSlots.length > 0 ? { reminderSlotIds: inheritedSlots } : {}),
    });
    setTaskModalOpen(true);
  };

  const closeTaskModal = (): void => {
    setTaskModalOpen(false);
    setTaskDraftPrefill(null);
  };

  return {
    banner,
    setBanner,
    showSuccessBanner,
    showErrorBanner,
    clearBanner,
    habitModalOpen,
    editingHabit,
    taskModalOpen,
    taskModalMode,
    taskDraftPrefill,
    editingTask,
    openCreateHabit,
    openEditHabit,
    closeHabitModal,
    openCreateTask,
    openEditTask,
    openNextTaskOccurrence,
    closeTaskModal,
  };
}
