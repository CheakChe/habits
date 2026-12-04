import { JSX, Show, createEffect, createSignal, untrack } from 'solid-js';
import {
  Habit,
  HabitBadge as HabitBadgeType,
  ReminderSlot,
  ScheduleApplyScope,
} from '../../types/domain';
import { CivilCalendar } from '../../utils/civil-calendar';
import {
  normalizeDailyTarget,
  normalizeHabitUnit,
  normalizeReminderSlotIds,
  normalizeWeeklyTarget,
} from '../../utils/domain-normalizers';
import {
  HABIT_EMOJIS,
  HABIT_ICONS,
  HabitAppearance,
  normalizeHabitAppearance,
} from '../../utils/habit-appearance';
import { formatHabitNumericValue, normalizeHabitWeekdays } from '../../utils/habit-schedule';
import { ALL_WEEKDAYS_MASK, DEFAULT_HABIT_COLOR } from '../constants';
import { DatePicker } from '../controls/DatePicker';
import { HabitAppearanceSection } from './HabitAppearanceSection';
import { HabitScheduleSection } from './HabitScheduleSection';
import { ModalHeader, ModalShell } from './ModalShell';
import { ReminderSlotSelector } from './ReminderSlotSelector';

interface HabitModalProps {
  open: boolean;
  editingHabit: Habit | null;
  reminderSlots: ReminderSlot[];
  todayDay: number;
  onClose: () => void;
  onCreateReminderSlot: (input: { label: string; time: string }) => Promise<ReminderSlot>;
  onSave: (data: {
    name: string;
    color: string;
    badge?: HabitBadgeType;
    weekdays: number;
    weeklyTarget: number | null;
    dailyTarget: number | null;
    unit: string | null;
    reminderSlotIds: string[];
    startDay: number;
    scheduleApplyScope?: ScheduleApplyScope;
    scheduleEffectiveFromDay?: number;
  }) => Promise<void>;
}

export function HabitModal(props: HabitModalProps): JSX.Element {
  const [name, setName] = createSignal('');
  const [accentColor, setAccentColor] = createSignal(DEFAULT_HABIT_COLOR);
  const [hexInput, setHexInput] = createSignal(DEFAULT_HABIT_COLOR);
  const [badge, setBadge] = createSignal<HabitBadgeType>({ kind: 'none' });
  const [badgeTab, setBadgeTab] = createSignal<'none' | 'icon' | 'emoji'>('none');
  const [customEmojiInput, setCustomEmojiInput] = createSignal('');
  const [goalMode, setGoalMode] = createSignal<'checkoff' | 'measured'>('checkoff');
  const [dailyTargetInput, setDailyTargetInput] = createSignal('15');
  const [unitInput, setUnitInput] = createSignal('');
  const [scheduleMode, setScheduleMode] = createSignal<'weekdays' | 'weekly_target'>('weekdays');
  const [weekdays, setWeekdays] = createSignal(ALL_WEEKDAYS_MASK);
  const [weeklyTarget, setWeeklyTarget] = createSignal(3);
  const [selectedSlotIds, setSelectedSlotIds] = createSignal<string[]>([]);
  const [startDay, setStartDay] = createSignal<number>(untrack(() => props.todayDay));
  const [applyScope, setApplyScope] = createSignal<ScheduleApplyScope>('from_day');
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    if (!props.open) return;
    const habit = props.editingHabit;
    const activeIds = new Set(untrack(() => props.reminderSlots).map((s) => s.id));
    if (habit) {
      const appearance = normalizeHabitAppearance(habit.color, habit.badge);
      const resolvedBadge: HabitBadgeType = appearance.badge ?? { kind: 'none' };
      const dt = normalizeDailyTarget(habit.dailyTarget);
      setName(habit.name);
      setAccentColor(appearance.color);
      setHexInput(appearance.color);
      setBadge(resolvedBadge);
      setBadgeTab(resolvedBadge.kind);
      setCustomEmojiInput(resolvedBadge.kind === 'emoji' ? resolvedBadge.value : '');
      setGoalMode(dt !== null ? 'measured' : 'checkoff');
      setDailyTargetInput(dt !== null ? formatHabitNumericValue(dt) : '15');
      setUnitInput(habit.unit ?? '');
      setScheduleMode(habit.weeklyTarget !== null ? 'weekly_target' : 'weekdays');
      setWeekdays(habit.weekdays);
      setWeeklyTarget(habit.weeklyTarget ?? 3);
      setSelectedSlotIds(
        normalizeReminderSlotIds(habit.reminderSlotIds).filter((id) => activeIds.has(id))
      );
      setStartDay(habit.startDay);
    } else {
      setName('');
      setAccentColor(DEFAULT_HABIT_COLOR);
      setHexInput(DEFAULT_HABIT_COLOR);
      setBadge({ kind: 'none' });
      setBadgeTab('none');
      setCustomEmojiInput('');
      setGoalMode('checkoff');
      setDailyTargetInput('15');
      setUnitInput('');
      setScheduleMode('weekdays');
      setWeekdays(ALL_WEEKDAYS_MASK);
      setWeeklyTarget(3);
      setSelectedSlotIds([]);
      setStartDay(props.todayDay);
    }
    setApplyScope('from_day');
    setError(null);
  });

  const applyColor = (hex: string) => {
    const normalized = HabitAppearance.normalizeHex(hex);
    if (!normalized) return;
    setAccentColor(normalized);
    setHexInput(normalized);
  };

  const handleHexInput = (raw: string) => {
    setHexInput(raw);
    const normalized = HabitAppearance.normalizeHex(raw);
    if (normalized) {
      setAccentColor(normalized);
    }
  };

  const handleHexBlur = () => {
    const normalized = HabitAppearance.normalizeHex(hexInput());
    if (normalized) {
      setAccentColor(normalized);
      setHexInput(normalized);
    } else {
      setHexInput(accentColor());
    }
  };

  const handleSelectBadgeTab = (tab: 'none' | 'icon' | 'emoji') => {
    setBadgeTab(tab);
    if (tab === 'none') {
      setBadge({ kind: 'none' });
      return;
    }
    if (tab === 'icon') {
      if (badge().kind !== 'icon') {
        setBadge({ kind: 'icon', id: HABIT_ICONS[0].id });
      }
      return;
    }
    const current = badge();
    if (current.kind !== 'emoji') {
      setBadge({ kind: 'emoji', value: HABIT_EMOJIS[0] });
      setCustomEmojiInput(HABIT_EMOJIS[0]);
    } else {
      setCustomEmojiInput(current.value);
    }
  };

  const handleSelectBadge = (next: HabitBadgeType) => {
    setBadge(next);
    if (next.kind === 'emoji') {
      setCustomEmojiInput(next.value);
    }
  };

  const handleCustomEmojiInput = (raw: string) => {
    const extracted = HabitAppearance.extractEmojiInput(raw);
    if (extracted) {
      setCustomEmojiInput(extracted);
      setBadge({ kind: 'emoji', value: extracted });
    } else {
      setCustomEmojiInput(raw);
    }
  };

  const handleCustomEmojiBlur = () => {
    const extracted = HabitAppearance.extractEmojiInput(customEmojiInput());
    if (extracted) {
      setCustomEmojiInput(extracted);
      setBadge({ kind: 'emoji', value: extracted });
    } else if (badge().kind === 'emoji') {
      setCustomEmojiInput((badge() as { kind: 'emoji'; value: string }).value);
    } else {
      setCustomEmojiInput('');
    }
  };

  const isCustomEmojiValid = () => {
    const raw = customEmojiInput().trim();
    return raw.length === 0 || HabitAppearance.extractEmojiInput(raw) !== null;
  };

  const isHexInputValid = () => HabitAppearance.normalizeHex(hexInput()) !== null;

  const handleChangeScheduleMode = (mode: 'weekdays' | 'weekly_target') => {
    setScheduleMode(mode);
    if (mode === 'weekly_target' && (weekdays() & 0x7f) === 0) {
      setWeekdays(ALL_WEEKDAYS_MASK);
    }
  };

  const toggleWeekday = (bit: number) => {
    setWeekdays((prev) => prev ^ (1 << bit));
  };

  const parsedDailyTarget = () => {
    if (goalMode() !== 'measured') return null;
    const raw = dailyTargetInput().trim().replace(',', '.');
    if (!raw) return null;
    return normalizeDailyTarget(Number(raw));
  };

  const hasExistingHistory = () =>
    Boolean(props.editingHabit?.scheduleHistory && props.editingHabit.scheduleHistory.length > 1);

  const scheduleChanged = () => {
    const habit = props.editingHabit;
    if (!habit) return false;
    const prevWt = normalizeWeeklyTarget(habit.weeklyTarget);
    const prevWd = normalizeHabitWeekdays(habit.weekdays, prevWt);
    const prevDt = normalizeDailyTarget(habit.dailyTarget);
    const nextWt =
      scheduleMode() === 'weekly_target' ? normalizeWeeklyTarget(weeklyTarget()) : null;
    const nextWd = normalizeHabitWeekdays(weekdays(), nextWt);
    const nextDt = parsedDailyTarget();
    return nextWd !== prevWd || nextWt !== prevWt || nextDt !== prevDt;
  };

  const showApplyScopeSelector = () =>
    Boolean(
      props.editingHabit &&
      scheduleChanged() &&
      (startDay() < props.todayDay || hasExistingHistory())
    );

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = name().trim();
    if (!trimmed) {
      setError('Enter a habit name.');
      return;
    }
    const normalizedHex = HabitAppearance.normalizeHex(hexInput());
    if (!normalizedHex) {
      setError('Enter a valid hex color (e.g. #3B82F6).');
      return;
    }
    const nextDailyTarget = parsedDailyTarget();
    if (goalMode() === 'measured' && nextDailyTarget === null) {
      setError('Enter a positive daily target (e.g. 15).');
      return;
    }
    const maskedWeekdays = weekdays() & 0x7f;
    if (maskedWeekdays === 0) {
      setError(
        scheduleMode() === 'weekly_target'
          ? 'Select at least one allowed day.'
          : 'Select at least one scheduled day.'
      );
      return;
    }
    if (
      scheduleMode() === 'weekly_target' &&
      weeklyTarget() > CivilCalendar.countScheduledDays(maskedWeekdays)
    ) {
      setError('Weekly target cannot exceed the number of selected days.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const isFlexible = scheduleMode() === 'weekly_target';
      const editing = props.editingHabit;
      const scopeNeeded = showApplyScopeSelector();
      const changed = scheduleChanged();
      const nextUnit =
        goalMode() === 'measured' ? normalizeHabitUnit(unitInput()) : (editing?.unit ?? null);
      const activeSlotIds = new Set(props.reminderSlots.map((s) => s.id));
      const cleanSlotIds = normalizeReminderSlotIds(selectedSlotIds()).filter((id) =>
        activeSlotIds.has(id)
      );
      await props.onSave({
        name: trimmed,
        color: normalizedHex,
        badge: badge(),
        weekdays: maskedWeekdays,
        weeklyTarget: isFlexible ? weeklyTarget() : null,
        dailyTarget: nextDailyTarget,
        unit: nextUnit,
        reminderSlotIds: cleanSlotIds,
        startDay: startDay(),
        ...(editing && scopeNeeded
          ? {
              scheduleApplyScope: applyScope(),
              scheduleEffectiveFromDay: applyScope() === 'from_day' ? props.todayDay : undefined,
            }
          : editing && changed
            ? { scheduleApplyScope: 'all' }
            : {}),
      });
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save habit.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open={props.open}
      titleId="habit-modal-title"
      busy={saving()}
      onClose={() => props.onClose()}
    >
      <ModalHeader
        titleId="habit-modal-title"
        title={props.editingHabit ? 'Edit Habit' : 'New Habit'}
        onClose={() => props.onClose()}
      />

      <form onSubmit={(e) => void handleSubmit(e)} class="flex min-h-0 flex-1 flex-col">
        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-4">
          <Show when={error()}>
            {(msg) => (
              <div class="rounded-xl border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-xs text-danger-soft">
                {msg()}
              </div>
            )}
          </Show>

          <div class="space-y-1.5">
            <label for="habit-name" class="block text-xs font-medium text-ink-muted">
              Name
            </label>
            <input
              id="habit-name"
              type="text"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="Morning run, Read 20 pages..."
              autofocus
              class="h-11 w-full rounded-xl border border-white/[0.1] bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>

          <HabitAppearanceSection
            habitName={name()}
            accentColor={accentColor()}
            hexInput={hexInput()}
            isHexInputValid={isHexInputValid()}
            badge={badge()}
            badgeTab={badgeTab()}
            customEmojiInput={customEmojiInput()}
            isCustomEmojiValid={isCustomEmojiValid()}
            onApplyColor={applyColor}
            onHexInput={handleHexInput}
            onHexBlur={handleHexBlur}
            onSelectBadgeTab={handleSelectBadgeTab}
            onSelectBadge={handleSelectBadge}
            onCustomEmojiInput={handleCustomEmojiInput}
            onCustomEmojiBlur={handleCustomEmojiBlur}
          />

          <HabitScheduleSection
            scheduleMode={scheduleMode()}
            weekdays={weekdays()}
            weeklyTarget={weeklyTarget()}
            goalMode={goalMode()}
            dailyTargetInput={dailyTargetInput()}
            unitInput={unitInput()}
            applyScope={applyScope()}
            showApplyScopeSelector={showApplyScopeSelector()}
            hasExistingHistory={hasExistingHistory()}
            scheduleHistory={props.editingHabit?.scheduleHistory}
            todayDay={props.todayDay}
            startDay={startDay()}
            onChangeScheduleMode={handleChangeScheduleMode}
            onSetWeekdays={setWeekdays}
            onToggleWeekday={toggleWeekday}
            onChangeWeeklyTarget={setWeeklyTarget}
            onChangeGoalMode={setGoalMode}
            onChangeDailyTargetInput={setDailyTargetInput}
            onChangeUnitInput={setUnitInput}
            onChangeApplyScope={setApplyScope}
          />

          <div class="space-y-1.5">
            <label for="habit-start" class="block text-xs font-medium text-ink-muted">
              Start date
            </label>
            <DatePicker
              id="habit-start"
              value={startDay()}
              todayDay={props.todayDay}
              onChange={(d) => {
                if (d !== null) setStartDay(d);
              }}
              placement="top"
            />
          </div>

          {/* Explicit Reminder Slots Assignment */}
          <ReminderSlotSelector
            idPrefix="habit"
            groupLabel="Habit reminder slots"
            emptyText="No reminder slots created yet. Habits have no reminders by default unless a slot is assigned."
            unselectedHint="No reminder assigned (default). Select one or more slots to receive reminders."
            open={props.open}
            reminderSlots={props.reminderSlots}
            selectedSlotIds={selectedSlotIds()}
            onChangeSelected={setSelectedSlotIds}
            onCreateReminderSlot={props.onCreateReminderSlot}
            onError={setError}
          />
        </div>

        <div class="flex shrink-0 items-center justify-end gap-3 border-t border-white/[0.06] bg-surface px-6 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-6">
          <button
            type="button"
            onClick={() => props.onClose()}
            class="h-10 cursor-pointer rounded-xl px-4 text-sm font-medium text-ink-muted transition-colors hover:bg-white/[0.06] hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving()}
            class="h-10 cursor-pointer rounded-xl bg-accent px-5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {saving() ? 'Saving...' : props.editingHabit ? 'Save Changes' : 'Create Habit'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
