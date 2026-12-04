import { For, JSX, Show } from 'solid-js';
import type { HabitScheduleVersion, ScheduleApplyScope } from '../../types/domain';
import { CivilCalendar } from '../../utils/civil-calendar';
import { ALL_WEEKDAYS_MASK, WEEKDAYS_ONLY_MASK, WEEKENDS_MASK } from '../constants';

export interface HabitScheduleSectionProps {
  scheduleMode: 'weekdays' | 'weekly_target';
  weekdays: number;
  weeklyTarget: number;
  goalMode: 'checkoff' | 'measured';
  dailyTargetInput: string;
  unitInput: string;
  applyScope: ScheduleApplyScope;
  showApplyScopeSelector: boolean;
  hasExistingHistory: boolean;
  scheduleHistory?: readonly HabitScheduleVersion[];
  todayDay: number;
  startDay: number;
  onChangeScheduleMode: (mode: 'weekdays' | 'weekly_target') => void;
  onSetWeekdays: (mask: number) => void;
  onToggleWeekday: (bit: number) => void;
  onChangeWeeklyTarget: (count: number) => void;
  onChangeGoalMode: (mode: 'checkoff' | 'measured') => void;
  onChangeDailyTargetInput: (val: string) => void;
  onChangeUnitInput: (val: string) => void;
  onChangeApplyScope: (scope: ScheduleApplyScope) => void;
}

export function HabitScheduleSection(props: HabitScheduleSectionProps): JSX.Element {
  const selectedWeekdaysCount = () => CivilCalendar.countScheduledDays(props.weekdays);

  const selectedWeekdaySummary = () => {
    const mask = props.weekdays & 0x7f;
    if (mask === ALL_WEEKDAYS_MASK) return 'Mon–Sun';
    if (mask === WEEKDAYS_ONLY_MASK) return 'Mon–Fri';
    if (mask === WEEKENDS_MASK) return 'Sat–Sun';
    const labels: string[] = [];
    for (let bit = 0; bit < 7; bit++) {
      if ((mask & (1 << bit)) !== 0) {
        labels.push(CivilCalendar.weekdayShortLabel(bit));
      }
    }
    return labels.join(', ');
  };

  const latestHistoryEntry = () => {
    const history = props.scheduleHistory;
    if (!history || history.length === 0) return null;
    return history[history.length - 1];
  };

  return (
    <div class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="block text-xs font-medium text-ink-muted">Schedule</span>
        <div class="inline-flex items-center rounded-xl border border-white/[0.08] bg-canvas p-0.5">
          <button
            type="button"
            onClick={() => props.onChangeScheduleMode('weekdays')}
            aria-pressed={props.scheduleMode === 'weekdays'}
            class={`h-7 cursor-pointer rounded-lg px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
              props.scheduleMode === 'weekdays'
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-subtle hover:text-ink'
            }`}
          >
            Specific days
          </button>
          <button
            type="button"
            onClick={() => props.onChangeScheduleMode('weekly_target')}
            aria-pressed={props.scheduleMode === 'weekly_target'}
            class={`h-7 cursor-pointer rounded-lg px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
              props.scheduleMode === 'weekly_target'
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-subtle hover:text-ink'
            }`}
          >
            Times per week
          </button>
        </div>
      </div>

      <Show
        when={props.scheduleMode === 'weekdays'}
        fallback={
          <div class="space-y-3">
            <div class="grid grid-cols-7 gap-1.5" role="group" aria-label="Weekly target count">
              <For each={[1, 2, 3, 4, 5, 6, 7]}>
                {(count) => {
                  const active = () => props.weeklyTarget === count;
                  return (
                    <button
                      type="button"
                      onClick={() => props.onChangeWeeklyTarget(count)}
                      aria-pressed={active()}
                      aria-label={`${count} times per week`}
                      class={`min-h-[40px] cursor-pointer rounded-xl font-mono text-xs font-medium tabular-nums transition-colors ${
                        active()
                          ? 'bg-accent text-white'
                          : 'border border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
                      }`}
                    >
                      {count}×
                    </button>
                  );
                }}
              </For>
            </div>

            <div class="space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-medium text-ink-muted">Allowed days</span>
                <div class="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => props.onSetWeekdays(ALL_WEEKDAYS_MASK)}
                    class={`cursor-pointer ${
                      (props.weekdays & 0x7f) === ALL_WEEKDAYS_MASK
                        ? 'text-accent-soft'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    All
                  </button>
                  <span aria-hidden="true" class="text-ink-faint">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => props.onSetWeekdays(WEEKDAYS_ONLY_MASK)}
                    class={`cursor-pointer ${
                      (props.weekdays & 0x7f) === WEEKDAYS_ONLY_MASK
                        ? 'text-accent-soft'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Mon–Fri
                  </button>
                  <span aria-hidden="true" class="text-ink-faint">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => props.onSetWeekdays(WEEKENDS_MASK)}
                    class={`cursor-pointer ${
                      (props.weekdays & 0x7f) === WEEKENDS_MASK
                        ? 'text-accent-soft'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Sat–Sun
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-7 gap-1.5" role="group" aria-label="Allowed weekdays">
                <For each={[0, 1, 2, 3, 4, 5, 6]}>
                  {(bit) => {
                    const active = () => (props.weekdays & (1 << bit)) !== 0;
                    return (
                      <button
                        type="button"
                        onClick={() => props.onToggleWeekday(bit)}
                        aria-pressed={active()}
                        class={`min-h-[40px] cursor-pointer rounded-xl text-xs font-medium transition-colors ${
                          active()
                            ? 'bg-accent text-white'
                            : 'border border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
                        }`}
                      >
                        {CivilCalendar.weekdayShortLabel(bit)}
                      </button>
                    );
                  }}
                </For>
              </div>
            </div>

            <p
              class={`text-[11px] ${
                selectedWeekdaysCount() === 0 || props.weeklyTarget > selectedWeekdaysCount()
                  ? 'text-danger-soft'
                  : 'text-ink-subtle'
              }`}
            >
              {selectedWeekdaysCount() === 0
                ? 'Select at least one allowed day of the week.'
                : props.weeklyTarget > selectedWeekdaysCount()
                  ? `Weekly target (${props.weeklyTarget}×) exceeds the ${selectedWeekdaysCount()} selected ${
                      selectedWeekdaysCount() === 1 ? 'day' : 'days'
                    }.`
                  : (props.weekdays & 0x7f) === ALL_WEEKDAYS_MASK
                    ? `Complete ${props.weeklyTarget}× on any days each week (Mon–Sun). Once finished, it clears from Today until next week.`
                    : `Complete ${props.weeklyTarget}× on ${selectedWeekdaySummary()} each week. Clears from Today on off-days and once finished.`}
            </p>
          </div>
        }
      >
        <div class="grid grid-cols-7 gap-1.5">
          <For each={[0, 1, 2, 3, 4, 5, 6]}>
            {(bit) => {
              const active = () => (props.weekdays & (1 << bit)) !== 0;
              return (
                <button
                  type="button"
                  onClick={() => props.onToggleWeekday(bit)}
                  aria-pressed={active()}
                  class={`min-h-[40px] cursor-pointer rounded-xl text-xs font-medium transition-colors ${
                    active()
                      ? 'bg-accent text-white'
                      : 'border border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
                  }`}
                >
                  {CivilCalendar.weekdayShortLabel(bit)}
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      {/* Daily Goal: Check-off vs Measured */}
      <div class="space-y-2.5 pt-1">
        <div class="flex items-center justify-between gap-2">
          <span class="block text-xs font-medium text-ink-muted">Daily goal</span>
          <div class="inline-flex items-center rounded-xl border border-white/[0.08] bg-canvas p-0.5">
            <button
              type="button"
              onClick={() => props.onChangeGoalMode('checkoff')}
              aria-pressed={props.goalMode === 'checkoff'}
              class={`h-7 cursor-pointer rounded-lg px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                props.goalMode === 'checkoff'
                  ? 'bg-surface-elevated text-ink'
                  : 'text-ink-subtle hover:text-ink'
              }`}
            >
              Check-off
            </button>
            <button
              type="button"
              onClick={() => props.onChangeGoalMode('measured')}
              aria-pressed={props.goalMode === 'measured'}
              class={`h-7 cursor-pointer rounded-lg px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                props.goalMode === 'measured'
                  ? 'bg-surface-elevated text-ink'
                  : 'text-ink-subtle hover:text-ink'
              }`}
            >
              Measured
            </button>
          </div>
        </div>

        <Show when={props.goalMode === 'measured'}>
          <div class="space-y-2.5 rounded-2xl border border-white/[0.08] bg-canvas p-3">
            <div class="grid grid-cols-2 gap-2.5">
              <div class="space-y-1">
                <label
                  for="habit-daily-target"
                  class="block text-[11px] font-medium text-ink-muted"
                >
                  Target
                </label>
                <input
                  id="habit-daily-target"
                  type="number"
                  inputmode="decimal"
                  min="0.01"
                  step="any"
                  value={props.dailyTargetInput}
                  onInput={(e) => props.onChangeDailyTargetInput(e.currentTarget.value)}
                  placeholder="15"
                  class="h-10 w-full rounded-xl border border-white/[0.1] bg-surface px-3 font-mono text-sm text-ink tabular-nums placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </div>
              <div class="space-y-1">
                <label for="habit-unit" class="block text-[11px] font-medium text-ink-muted">
                  Unit (optional)
                </label>
                <input
                  id="habit-unit"
                  type="text"
                  maxlength={24}
                  value={props.unitInput}
                  onInput={(e) => props.onChangeUnitInput(e.currentTarget.value)}
                  placeholder="e.g. min, pages"
                  class="h-10 w-full rounded-xl border border-white/[0.1] bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <p class="text-[11px] text-ink-subtle">
              Quick logging on Today &amp; Progress: +1, +5, and manual input.
            </p>
          </div>
        </Show>
      </div>

      <Show when={props.showApplyScopeSelector}>
        <div class="space-y-2.5 rounded-2xl border border-white/[0.08] bg-canvas p-3">
          <span class="block text-xs font-medium text-ink-muted">Apply change</span>
          <div class="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Apply change">
            <button
              type="button"
              role="radio"
              aria-checked={props.applyScope === 'from_day'}
              onClick={() => props.onChangeApplyScope('from_day')}
              class={`min-h-[40px] cursor-pointer rounded-xl px-3 text-xs font-medium transition-colors ${
                props.applyScope === 'from_day'
                  ? 'bg-accent text-white'
                  : 'border border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
              }`}
            >
              From today
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={props.applyScope === 'all'}
              onClick={() => props.onChangeApplyScope('all')}
              class={`min-h-[40px] cursor-pointer rounded-xl px-3 text-xs font-medium transition-colors ${
                props.applyScope === 'all'
                  ? 'bg-accent text-white'
                  : 'border border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
              }`}
            >
              Entire history
            </button>
          </div>
          <p class="text-[11px] text-ink-subtle">
            {props.applyScope === 'from_day'
              ? `Keeps past history intact before ${CivilCalendar.formatShortDate(props.todayDay)}.`
              : `Replaces the schedule and target from ${CivilCalendar.formatShortDate(props.startDay)} and recalculates past stats.`}
          </p>
        </div>
      </Show>

      <Show
        when={!props.showApplyScopeSelector && props.hasExistingHistory && latestHistoryEntry()}
      >
        {(latest) => (
          <p class="text-[11px] text-ink-subtle">
            Updated {CivilCalendar.formatShortDate(latest().fromDay)} ·{' '}
            <span class="font-mono tabular-nums">{props.scheduleHistory?.length ?? 0}</span> periods
            preserved
          </p>
        )}
      </Show>
    </div>
  );
}
