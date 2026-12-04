import { For, JSX, Show, createMemo } from 'solid-js';
import { CivilCalendar } from '../../utils/civil-calendar';
import { CheckIcon, GlobeIcon, SearchIcon } from '../Icons';

export interface HistoryRangeTimezoneProps {
  timeZone: string;
  clockNow: Date;
  expanded: boolean;
  query: string;
  onToggleExpanded: () => void;
  onChangeQuery: (query: string) => void;
  onChangeTimeZone: (timeZone: string) => void;
  onSelectFromList: (timeZone: string) => void;
}

export function HistoryRangeTimezone(props: HistoryRangeTimezoneProps): JSX.Element {
  const allTimeZones = createMemo(() => CivilCalendar.getAvailableTimeZones());
  const deviceTimeZone = createMemo(() => CivilCalendar.getDeviceTimeZone());

  const filteredTimeZones = createMemo(() => {
    const q = props.query.trim().toLowerCase();
    const list = allTimeZones();
    if (!q) return list.slice(0, 80);
    return list.filter((tz) => tz.toLowerCase().includes(q)).slice(0, 80);
  });

  return (
    <div class="space-y-2 border-t border-white/[0.08] pt-3">
      <div class="flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
          <GlobeIcon class="h-3.5 w-3.5 text-accent-soft" />
          <span>Timezone</span>
        </span>
        <span class="font-mono text-[11px] text-ink-subtle tabular-nums">
          {CivilCalendar.formatClockInTimeZone(props.clockNow, props.timeZone)}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => props.onChangeTimeZone('UTC')}
          class={`h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-medium transition-colors ${
            props.timeZone === 'UTC'
              ? 'border-accent/50 bg-accent/15 text-ink'
              : 'border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
          }`}
        >
          UTC
        </button>
        <button
          type="button"
          onClick={() => props.onChangeTimeZone('local')}
          class={`h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-medium transition-colors ${
            props.timeZone === 'local'
              ? 'border-accent/50 bg-accent/15 text-ink'
              : 'border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
          }`}
        >
          Local ({deviceTimeZone().split('/').pop()?.replace(/_/g, ' ')})
        </button>
        <button
          type="button"
          onClick={() => props.onToggleExpanded()}
          class={`ml-auto h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-medium transition-colors ${
            props.expanded || (props.timeZone !== 'UTC' && props.timeZone !== 'local')
              ? 'border-white/20 bg-surface-elevated text-ink'
              : 'border-white/[0.08] bg-canvas text-ink-subtle hover:text-ink'
          }`}
        >
          {props.timeZone !== 'UTC' && props.timeZone !== 'local' ? props.timeZone : 'All Zones'}
        </button>
      </div>

      <Show when={props.expanded}>
        <div class="space-y-1.5 pt-1">
          <div class="relative">
            <SearchIcon class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-dim" />
            <input
              type="text"
              value={props.query}
              onInput={(e) => props.onChangeQuery(e.currentTarget.value)}
              placeholder="Search IANA timezone (e.g. Europe/Kyiv)..."
              class="h-8 w-full rounded-lg border border-white/[0.08] bg-canvas pr-2.5 pl-8 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>
          <div class="max-h-32 space-y-0.5 overflow-y-auto overscroll-contain rounded-lg border border-white/[0.08] bg-canvas p-1">
            <For each={filteredTimeZones()}>
              {(tz) => (
                <button
                  type="button"
                  onClick={() => props.onSelectFromList(tz)}
                  class={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-xs ${
                    props.timeZone === tz
                      ? 'bg-accent/20 text-ink'
                      : 'text-ink-muted hover:bg-white/[0.06] hover:text-ink'
                  }`}
                >
                  <span class="truncate">{tz}</span>
                  <Show when={props.timeZone === tz}>
                    <CheckIcon class="h-3 w-3 shrink-0 text-accent-soft" />
                  </Show>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
