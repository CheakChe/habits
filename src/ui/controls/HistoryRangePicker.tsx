import {
  For,
  JSX,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from 'solid-js';
import { Portal } from 'solid-js/web';
import { CivilCalendar } from '../../utils/civil-calendar';
import {
  DATE_RANGE_PRESETS,
  DateRangePresetId,
  ResolvedDateRange,
  formatDateRangeLabel,
} from '../../utils/date-range';
import { CalendarIcon, CheckIcon, ChevronDownIcon, CloseIcon } from '../Icons';
import { useBodyScrollLock } from '../scroll-lock';
import { HistoryRangeCalendar } from './HistoryRangeCalendar';
import { HistoryRangeTimezone } from './HistoryRangeTimezone';
import { usePopoverDismiss } from './use-popover-dismiss';

interface HistoryRangePickerProps {
  preset: DateRangePresetId;
  customStartDay: number;
  customEndDay: number;
  resolvedRange: ResolvedDateRange;
  todayDay: number;
  timeZone: string;
  onSelectPreset: (preset: DateRangePresetId) => void;
  onSelectCustomRange: (startDay: number, endDay: number) => void;
  onChangeTimeZone: (timeZone: string) => void;
}

export function HistoryRangePicker(props: HistoryRangePickerProps): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const initialDate = untrack(() =>
    CivilCalendar.toLocalDate(Math.min(props.resolvedRange.endDay, props.todayDay))
  );
  const [viewYear, setViewYear] = createSignal(initialDate.year);
  const [viewMonth, setViewMonth] = createSignal(initialDate.month);
  const [draftStartDay, setDraftStartDay] = createSignal<number | null>(null);
  const [editingEdge, setEditingEdge] = createSignal<'start' | 'end' | null>(null);
  const [hoverDay, setHoverDay] = createSignal<number | null>(null);
  const [ymPickerOpen, setYmPickerOpen] = createSignal(false);
  const [tzExpanded, setTzExpanded] = createSignal(false);
  const [tzQuery, setTzQuery] = createSignal('');
  const [clockNow, setClockNow] = createSignal(new Date());
  const [popoverMode, setPopoverMode] = createSignal<'modal' | 'popover'>('modal');
  const [popoverStyle, setPopoverStyle] = createSignal<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({ top: 16, left: 16, width: 660, maxHeight: 560 });
  let containerRef: HTMLDivElement | undefined;
  let popoverRef: HTMLDivElement | undefined;

  const closePicker = () => {
    setOpen(false);
    setTzExpanded(false);
    setYmPickerOpen(false);
    setEditingEdge(null);
    setDraftStartDay(null);
    setHoverDay(null);
  };

  useBodyScrollLock(() => open() && popoverMode() === 'modal');

  const updatePopoverLayout = () => {
    const vw = window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    if (!containerRef || vw < 700) {
      setPopoverMode('modal');
      return;
    }
    const rect = containerRef.getBoundingClientRect();
    const width = Math.min(660, vw - 32);
    const fitsRight = rect.right >= width + 16;
    const fitsLeft = vw - rect.left >= width + 16;
    if (!fitsRight && !fitsLeft) {
      setPopoverMode('modal');
      return;
    }
    const left = fitsRight
      ? rect.right - width
      : Math.max(16, Math.min(rect.left, vw - width - 16));
    const spaceBelow = vh - rect.bottom - 16;
    const spaceAbove = rect.top - 16;
    let top: number;
    let maxHeight: number;
    if (spaceBelow >= 360 || spaceBelow >= spaceAbove) {
      top = Math.max(16, rect.bottom + 8);
      maxHeight = Math.max(240, vh - top - 16);
    } else {
      maxHeight = Math.max(240, Math.min(600, spaceAbove - 8));
      top = Math.max(16, rect.top - maxHeight - 8);
    }
    setPopoverMode('popover');
    setPopoverStyle({ top, left, width, maxHeight });
  };

  createEffect(() => {
    if (!open()) return;
    const anchorDay = Math.min(props.resolvedRange.endDay, props.todayDay);
    const target = CivilCalendar.toLocalDate(anchorDay);
    setViewYear(target.year);
    setViewMonth(target.month);
    setDraftStartDay(null);
    setEditingEdge(null);
    setHoverDay(null);
    setYmPickerOpen(false);
    setClockNow(new Date());

    updatePopoverLayout();
    const rafId = window.requestAnimationFrame(() => updatePopoverLayout());
    const timer = window.setInterval(() => setClockNow(new Date()), 30_000);

    onCleanup(() => {
      window.cancelAnimationFrame(rafId);
      window.clearInterval(timer);
    });
  });

  usePopoverDismiss({
    open,
    getContainer: () => containerRef,
    getPopover: () => popoverRef,
    onDismiss: closePicker,
    onEscape: () => {
      if (ymPickerOpen()) {
        setYmPickerOpen(false);
      } else if (editingEdge() !== null) {
        setEditingEdge(null);
        setHoverDay(null);
      } else if (draftStartDay() !== null) {
        setDraftStartDay(null);
        setHoverDay(null);
      } else {
        closePicker();
      }
    },
    onReposition: () => updatePopoverLayout(),
    listenVisualViewport: true,
  });

  const goPrevMonth = () => {
    if (viewMonth() === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth() === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const baseRange = createMemo(() => ({
    startDay:
      props.preset === 'custom'
        ? Math.min(props.customStartDay, props.todayDay)
        : props.resolvedRange.startDay,
    endDay:
      props.preset === 'custom'
        ? Math.min(props.customEndDay, props.todayDay)
        : Math.min(props.resolvedRange.endDay, props.todayDay),
  }));

  const activeVisualRange = createMemo(() => {
    const draft = draftStartDay();
    if (draft !== null) {
      const hover = hoverDay() ?? draft;
      return {
        startDay: Math.min(draft, hover),
        endDay: Math.max(draft, hover),
      };
    }
    const base = baseRange();
    const edge = editingEdge();
    const hover = hoverDay();
    if (edge === 'start' && hover !== null) {
      return {
        startDay: Math.min(hover, base.endDay),
        endDay: Math.max(hover, base.endDay),
      };
    }
    if (edge === 'end' && hover !== null) {
      return {
        startDay: Math.min(base.startDay, hover),
        endDay: Math.max(base.startDay, hover),
      };
    }
    return base;
  });

  const tzChipLabel = createMemo(() => {
    const tz = props.timeZone;
    if (tz === 'UTC') return 'UTC';
    if (tz === 'local') return 'Local';
    const tail = tz.split('/').pop() ?? tz;
    return tail.replace(/_/g, ' ');
  });

  const todayLocal = createMemo(() => CivilCalendar.toLocalDate(props.todayDay));

  const focusEdge = (edge: 'start' | 'end') => {
    setDraftStartDay(null);
    setHoverDay(null);
    setYmPickerOpen(false);
    if (editingEdge() === edge) {
      setEditingEdge(null);
      return;
    }
    setEditingEdge(edge);
    const base = baseRange();
    const targetDay = edge === 'start' ? base.startDay : base.endDay;
    const target = CivilCalendar.toLocalDate(targetDay);
    setViewYear(target.year);
    setViewMonth(target.month);
  };

  const handleDayClick = (dayIndex: number) => {
    const edge = editingEdge();
    if (edge === 'start') {
      const end = baseRange().endDay;
      props.onSelectCustomRange(Math.min(dayIndex, end), Math.max(dayIndex, end));
      setEditingEdge(null);
      setHoverDay(null);
      return;
    }
    if (edge === 'end') {
      const start = baseRange().startDay;
      props.onSelectCustomRange(Math.min(start, dayIndex), Math.max(start, dayIndex));
      setEditingEdge(null);
      setHoverDay(null);
      return;
    }

    const draft = draftStartDay();
    if (draft === null) {
      setDraftStartDay(dayIndex);
      setHoverDay(dayIndex);
      return;
    }
    const start = Math.min(draft, dayIndex);
    const end = Math.max(draft, dayIndex);
    setDraftStartDay(null);
    setHoverDay(null);
    props.onSelectCustomRange(start, end);
    setOpen(false);
    setTzExpanded(false);
  };

  const renderPickerBody = () => (
    <div class="grid grid-cols-1 sm:grid-cols-12">
      <div class="max-h-48 space-y-0.5 overflow-y-auto overscroll-contain border-b border-white/[0.08] p-2.5 sm:col-span-5 sm:max-h-[430px] sm:border-r sm:border-b-0">
        <p class="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-ink-dim uppercase">
          Presets
        </p>
        <For each={DATE_RANGE_PRESETS}>
          {(option) => {
            const isActive = () => props.preset === option.id;
            return (
              <button
                type="button"
                onClick={() => {
                  setDraftStartDay(null);
                  setEditingEdge(null);
                  setHoverDay(null);
                  setYmPickerOpen(false);
                  props.onSelectPreset(option.id);
                  if (option.id !== 'custom') {
                    setOpen(false);
                    setTzExpanded(false);
                  }
                }}
                class={`flex min-h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                  isActive()
                    ? 'bg-accent/15 font-medium text-ink'
                    : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
                }`}
              >
                <span>{option.label}</span>
                <Show when={isActive()}>
                  <CheckIcon class="h-3.5 w-3.5 shrink-0 text-accent-soft" />
                </Show>
              </button>
            );
          }}
        </For>
      </div>

      <div class="space-y-4 p-4 sm:col-span-7">
        <HistoryRangeCalendar
          todayDay={props.todayDay}
          todayLocalYear={todayLocal().year}
          todayLocalMonth={todayLocal().month}
          viewYear={viewYear()}
          viewMonth={viewMonth()}
          editingEdge={editingEdge()}
          draftStartDay={draftStartDay()}
          ymPickerOpen={ymPickerOpen()}
          activeVisualRange={activeVisualRange()}
          onFocusEdge={focusEdge}
          onToggleYmPicker={() => setYmPickerOpen((v) => !v)}
          onPrevNav={() => {
            if (ymPickerOpen()) {
              setViewYear((y) => y - 1);
            } else {
              goPrevMonth();
            }
          }}
          onNextNav={() => {
            if (ymPickerOpen()) {
              setViewYear((y) => Math.min(todayLocal().year, y + 1));
            } else {
              goNextMonth();
            }
          }}
          onSelectYear={(yr) => {
            setViewYear(yr);
            if (yr === todayLocal().year && viewMonth() > todayLocal().month) {
              setViewMonth(todayLocal().month);
            }
          }}
          onSelectMonth={(month) => {
            setViewMonth(month);
            setYmPickerOpen(false);
          }}
          onDayClick={handleDayClick}
          onDayHover={(dayIndex) => {
            if (draftStartDay() !== null || editingEdge() !== null) {
              setHoverDay(dayIndex);
            }
          }}
        />

        <HistoryRangeTimezone
          timeZone={props.timeZone}
          clockNow={clockNow()}
          expanded={tzExpanded()}
          query={tzQuery()}
          onToggleExpanded={() => setTzExpanded((v) => !v)}
          onChangeQuery={setTzQuery}
          onChangeTimeZone={(tz) => props.onChangeTimeZone(tz)}
          onSelectFromList={(tz) => {
            props.onChangeTimeZone(tz);
            setTzExpanded(false);
          }}
        />
      </div>
    </div>
  );

  return (
    <div ref={containerRef} class="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open()}
        onClick={() => setOpen((v) => !v)}
        class={`flex h-10 max-w-full shrink-0 cursor-pointer items-center gap-2 rounded-xl border bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink transition-colors sm:gap-2.5 ${
          open() ? 'border-accent' : 'border-white/[0.08] hover:border-white/20'
        }`}
      >
        <CalendarIcon class="h-3.5 w-3.5 shrink-0 text-accent-soft" />
        <span class="min-w-0 truncate">{props.resolvedRange.label}</span>
        <span class="hidden text-ink-dim sm:inline" aria-hidden="true">
          ·
        </span>
        <span class="hidden font-mono text-ink-muted tabular-nums sm:inline">
          {formatDateRangeLabel(
            props.resolvedRange.startDay,
            Math.min(props.resolvedRange.endDay, props.todayDay)
          )}
        </span>
        <span class="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
          {tzChipLabel()}
        </span>
        <ChevronDownIcon
          class={`h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform duration-150 ${
            open() ? 'rotate-180 text-accent-soft' : ''
          }`}
        />
      </button>

      <Show when={open()}>
        <Portal>
          <Show
            when={popoverMode() === 'modal'}
            fallback={
              <div
                ref={popoverRef}
                role="dialog"
                aria-label="Choose date range and timezone"
                style={{
                  top: `${popoverStyle().top}px`,
                  left: `${popoverStyle().left}px`,
                  width: `${popoverStyle().width}px`,
                  'max-height': `${popoverStyle().maxHeight}px`,
                }}
                class="fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-surface-popover/95 shadow-2xl shadow-black/75 backdrop-blur-xl"
              >
                <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {renderPickerBody()}
                </div>
              </div>
            }
          >
            <div
              class="fixed inset-0 z-50 flex items-end justify-center overscroll-none bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  closePicker();
                }
              }}
            >
              <div
                ref={popoverRef}
                role="dialog"
                aria-modal="true"
                aria-label="Choose date range and timezone"
                class="max-h-modal flex w-full flex-col overflow-hidden rounded-t-3xl border border-white/[0.1] bg-surface-popover shadow-2xl shadow-black/75 sm:max-w-[660px] sm:rounded-2xl"
              >
                <div class="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 py-3 sm:px-5">
                  <span class="font-display text-sm font-semibold text-ink">
                    Date Range &amp; Timezone
                  </span>
                  <button
                    type="button"
                    onClick={closePicker}
                    aria-label="Close date range picker"
                    class="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-white/[0.06] hover:text-ink"
                  >
                    <CloseIcon class="h-4 w-4" />
                  </button>
                </div>
                <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] sm:pb-0">
                  {renderPickerBody()}
                </div>
              </div>
            </div>
          </Show>
        </Portal>
      </Show>
    </div>
  );
}
