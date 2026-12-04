import { For, JSX, Show, createSignal, onCleanup, onMount } from 'solid-js';
import {
  ProfilerReport,
  getProfilerSnapshot,
  resetProfiler,
  setProfilerEnabled,
  subscribeProfiler,
} from '../utils/profiler';
import { CloseIcon } from './Icons';

interface ProfilerOverlayProps {
  onClose: () => void;
}

function formatMs(value: number): string {
  return `${value.toFixed(2)} ms`;
}

export function ProfilerOverlay(props: ProfilerOverlayProps): JSX.Element {
  const [report, setReport] = createSignal<ProfilerReport>(getProfilerSnapshot());

  let unsubscribe: (() => void) | null = null;

  onMount(() => {
    setReport(getProfilerSnapshot());
    unsubscribe = subscribeProfiler(() => {
      setReport(getProfilerSnapshot());
    });
  });

  onCleanup(() => {
    unsubscribe?.();
    unsubscribe = null;
  });

  const handleToggle = () => {
    setProfilerEnabled(!report().enabled);
  };

  return (
    <aside
      role="region"
      aria-label="Performance Profiler"
      class="fixed right-4 bottom-20 z-50 flex max-h-[75vh] w-[min(92vw,28rem)] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-surface shadow-2xl md:bottom-4"
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
        <div class="min-w-0">
          <h2 class="truncate font-display text-sm font-semibold text-ink">Performance Profiler</h2>
          <p class="text-[11px] text-ink-subtle">Shortcut: Alt+F9</p>
        </div>
        <button
          type="button"
          onClick={() => props.onClose()}
          aria-label="Close profiler"
          class="flex min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-xl text-ink-subtle transition-colors hover:bg-white/[0.06] hover:text-ink"
        >
          <CloseIcon class="h-4 w-4" />
        </button>
      </div>

      <div class="flex items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
        <div class="min-w-0">
          <p class="text-xs font-medium text-ink">Collect Timing Metrics</p>
          <p class="text-[11px] text-ink-subtle">
            {report().enabled
              ? 'Recording IndexedDB, queue, and selector timings.'
              : 'Disabled — zero runtime overhead.'}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={report().enabled}
          aria-label="Toggle performance profiling"
          onClick={handleToggle}
          class={`relative inline-flex min-h-[44px] min-w-[56px] shrink-0 cursor-pointer items-center rounded-xl border px-1.5 transition-colors ${
            report().enabled
              ? 'border-accent/40 bg-accent text-white'
              : 'border-white/[0.12] bg-canvas text-ink-subtle hover:border-white/25'
          }`}
        >
          <span class="w-full text-center font-mono text-xs font-medium">
            {report().enabled ? 'ON' : 'OFF'}
          </span>
        </button>
      </div>

      <Show when={report().enabled || report().stats.length > 0}>
        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-ink-secondary">Recorded Operations</span>
            <button
              type="button"
              onClick={() => resetProfiler()}
              disabled={report().stats.length === 0}
              class="h-8 cursor-pointer rounded-lg border border-white/[0.08] bg-canvas px-2.5 text-[11px] font-medium whitespace-nowrap text-ink-muted transition-colors hover:bg-surface-elevated hover:text-ink disabled:opacity-40"
            >
              Reset
            </button>
          </div>

          <Show
            when={report().stats.length > 0}
            fallback={
              <p class="py-4 text-center text-xs text-ink-subtle">
                Interact with the app to record IndexedDB, queue, and selector timings.
              </p>
            }
          >
            <div class="overflow-x-auto">
              <table class="w-full text-left font-mono text-[11px] tabular-nums">
                <thead>
                  <tr class="border-b border-white/[0.08] text-ink-subtle">
                    <th class="py-1.5 pr-2 font-medium">Metric</th>
                    <th class="px-1.5 py-1.5 text-right font-medium">N</th>
                    <th class="px-1.5 py-1.5 text-right font-medium">Last</th>
                    <th class="px-1.5 py-1.5 text-right font-medium">Avg</th>
                    <th class="py-1.5 pl-1.5 text-right font-medium">Max</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-white/[0.05]">
                  <For each={report().stats}>
                    {(row) => (
                      <tr>
                        <td class="py-1.5 pr-2 break-all text-ink">{row.metric}</td>
                        <td class="px-1.5 py-1.5 text-right text-ink-subtle">{row.count}</td>
                        <td class="px-1.5 py-1.5 text-right text-ink-secondary">
                          {formatMs(row.lastMs)}
                        </td>
                        <td class="px-1.5 py-1.5 text-right text-ink-subtle">
                          {formatMs(row.avgMs)}
                        </td>
                        <td class="py-1.5 pl-1.5 text-right text-ink-secondary">
                          {formatMs(row.maxMs)}
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
          </Show>
        </div>
      </Show>
    </aside>
  );
}
