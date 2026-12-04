import { For, JSX, Show, createMemo } from 'solid-js';
import { CivilCalendar } from '../../utils/civil-calendar';
import { formatDateRangeLabel } from '../../utils/date-range';
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from '../Icons';

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface HistoryRangeCalendarProps {
  todayDay: number;
  todayLocalYear: number;
  todayLocalMonth: number;
  viewYear: number;
  viewMonth: number;
  editingEdge: 'start' | 'end' | null;
  draftStartDay: number | null;
  ymPickerOpen: boolean;
  activeVisualRange: { startDay: number; endDay: number };
  onFocusEdge: (edge: 'start' | 'end') => void;
  onToggleYmPicker: () => void;
  onPrevNav: () => void;
  onNextNav: () => void;
  onSelectYear: (year: number) => void;
  onSelectMonth: (month: number) => void;
  onDayClick: (dayIndex: number) => void;
  onDayHover: (dayIndex: number) => void;
}

export function HistoryRangeCalendar(props: HistoryRangeCalendarProps): JSX.Element {
  const monthGrid = createMemo(() => CivilCalendar.getMonthDays(props.viewYear, props.viewMonth));

  const selectableYears = createMemo(() => {
    const maxYear = props.todayLocalYear;
    const minYear = Math.min(props.viewYear, maxYear - 7);
    const years: number[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      years.push(y);
    }
    return years;
  });

  return (
    <>
      <div class="grid grid-cols-2 gap-2">
        <div class="space-y-1">
          <span class="block text-[10px] font-medium tracking-wider text-ink-dim uppercase">
            From
          </span>
          <button
            type="button"
            onClick={() => props.onFocusEdge('start')}
            aria-pressed={props.editingEdge === 'start'}
            class={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border bg-canvas px-2.5 text-left transition-colors ${
              props.editingEdge === 'start'
                ? 'border-accent text-ink ring-1 ring-accent/40'
                : 'border-white/[0.08] text-ink hover:border-white/25'
            }`}
          >
            <CalendarIcon
              class={`h-3.5 w-3.5 shrink-0 ${
                props.editingEdge === 'start' ? 'text-accent-soft' : 'text-ink-subtle'
              }`}
            />
            <span class="truncate font-mono text-xs tabular-nums">
              {CivilCalendar.formatShortDateWithYear(props.activeVisualRange.startDay)}
            </span>
          </button>
        </div>

        <div class="space-y-1">
          <span class="block text-[10px] font-medium tracking-wider text-ink-dim uppercase">
            To
          </span>
          <button
            type="button"
            onClick={() => props.onFocusEdge('end')}
            aria-pressed={props.editingEdge === 'end'}
            class={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border bg-canvas px-2.5 text-left transition-colors ${
              props.editingEdge === 'end'
                ? 'border-accent text-ink ring-1 ring-accent/40'
                : 'border-white/[0.08] text-ink hover:border-white/25'
            }`}
          >
            <CalendarIcon
              class={`h-3.5 w-3.5 shrink-0 ${
                props.editingEdge === 'end' ? 'text-accent-soft' : 'text-ink-subtle'
              }`}
            />
            <span class="truncate font-mono text-xs tabular-nums">
              {CivilCalendar.formatShortDateWithYear(props.activeVisualRange.endDay)}
            </span>
          </button>
        </div>
      </div>

      <div class="space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => props.onToggleYmPicker()}
            aria-expanded={props.ymPickerOpen}
            class="-ml-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 font-display text-sm font-semibold text-ink transition-colors hover:bg-white/[0.06]"
          >
            <span>{CivilCalendar.formatMonthYear(props.viewYear, props.viewMonth)}</span>
            <ChevronDownIcon
              class={`h-3.5 w-3.5 text-ink-subtle transition-transform duration-150 ${
                props.ymPickerOpen ? 'rotate-180 text-accent-soft' : ''
              }`}
            />
          </button>
          <div class="flex items-center gap-1">
            <button
              type="button"
              onClick={() => props.onPrevNav()}
              aria-label={props.ymPickerOpen ? 'Previous year' : 'Previous month'}
              class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-white/[0.08] hover:text-ink"
            >
              <ChevronLeftIcon class="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => props.onNextNav()}
              aria-label={props.ymPickerOpen ? 'Next year' : 'Next month'}
              class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-white/[0.08] hover:text-ink"
            >
              <ChevronRightIcon class="h-4 w-4" />
            </button>
          </div>
        </div>

        <Show
          when={!props.ymPickerOpen}
          fallback={
            <div class="space-y-2.5 rounded-xl border border-white/[0.08] bg-canvas p-2.5">
              <div class="flex items-center gap-1 overflow-x-auto pb-0.5">
                <For each={selectableYears()}>
                  {(yr) => (
                    <button
                      type="button"
                      onClick={() => props.onSelectYear(yr)}
                      class={`shrink-0 cursor-pointer rounded-md px-2 py-1 font-mono text-xs tabular-nums transition-colors ${
                        props.viewYear === yr
                          ? 'bg-accent font-semibold text-white'
                          : 'text-ink-subtle hover:bg-white/[0.06] hover:text-ink'
                      }`}
                    >
                      {yr}
                    </button>
                  )}
                </For>
              </div>

              <div class="grid grid-cols-4 gap-1.5">
                <For each={MONTH_SHORT_NAMES}>
                  {(mLabel, idx) => {
                    const monthNum = () => idx() + 1;
                    const isFutureMonth = () =>
                      props.viewYear > props.todayLocalYear ||
                      (props.viewYear === props.todayLocalYear &&
                        monthNum() > props.todayLocalMonth);
                    const isActiveMonth = () => props.viewMonth === monthNum();
                    return (
                      <button
                        type="button"
                        disabled={isFutureMonth()}
                        onClick={() => props.onSelectMonth(monthNum())}
                        class={`h-8 cursor-pointer rounded-lg text-xs font-medium transition-colors disabled:cursor-default disabled:opacity-25 ${
                          isActiveMonth()
                            ? 'border border-accent/40 bg-accent/20 text-accent-soft'
                            : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
                        }`}
                      >
                        {mLabel}
                      </button>
                    );
                  }}
                </For>
              </div>
            </div>
          }
        >
          <div class="grid grid-cols-7 gap-1 text-center">
            <For each={[0, 1, 2, 3, 4, 5, 6]}>
              {(bit) => (
                <div class="py-0.5 text-[10px] font-medium text-ink-dim">
                  {CivilCalendar.weekdayShortLabel(bit).slice(0, 2)}
                </div>
              )}
            </For>

            <For each={Array.from({ length: monthGrid().leadingEmpty })}>{() => <div />}</For>

            <For each={monthGrid().days}>
              {(dayIndex) => {
                const local = CivilCalendar.toLocalDate(dayIndex);
                const isFuture = () => dayIndex > props.todayDay;
                const isEdge = () =>
                  dayIndex === props.activeVisualRange.startDay ||
                  dayIndex === props.activeVisualRange.endDay;
                const isInRange = () =>
                  dayIndex > props.activeVisualRange.startDay &&
                  dayIndex < props.activeVisualRange.endDay;
                const isToday = () => dayIndex === props.todayDay;

                return (
                  <button
                    type="button"
                    disabled={isFuture()}
                    onClick={() => props.onDayClick(dayIndex)}
                    onMouseEnter={() => {
                      if (!isFuture()) {
                        props.onDayHover(dayIndex);
                      }
                    }}
                    class={`flex h-8 cursor-pointer items-center justify-center rounded-lg font-mono text-xs tabular-nums transition-colors disabled:cursor-default disabled:opacity-25 ${
                      isEdge()
                        ? 'bg-accent font-semibold text-white'
                        : isInRange()
                          ? 'bg-accent/20 text-accent-tint'
                          : isToday()
                            ? 'text-accent-soft ring-1 ring-accent-soft/60 hover:bg-accent/15'
                            : 'text-ink-secondary hover:bg-white/[0.08] hover:text-ink'
                    }`}
                  >
                    {local.day}
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <p class="font-mono text-[11px] text-ink-subtle tabular-nums">
          {props.editingEdge === 'start'
            ? 'Picking start date (From) — click any day'
            : props.editingEdge === 'end'
              ? 'Picking end date (To) — click any day'
              : props.draftStartDay !== null
                ? `Start: ${CivilCalendar.formatShortDateWithYear(props.draftStartDay)} — pick end date`
                : `Range: ${formatDateRangeLabel(
                    props.activeVisualRange.startDay,
                    props.activeVisualRange.endDay
                  )}`}
        </p>
      </div>
    </>
  );
}
