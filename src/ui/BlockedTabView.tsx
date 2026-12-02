import { JSX, Show } from 'solid-js';
import { LayersIcon } from './Icons';

interface BlockedTabViewProps {
  onRetry: () => void;
  retryFeedbackCount: number;
}

export function BlockedTabView(props: BlockedTabViewProps): JSX.Element {
  return (
    <div class="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10 text-ink">
      <header class="mx-auto flex w-full max-w-5xl items-center justify-between">
        <span class="font-display text-lg font-semibold tracking-tight text-ink">Habits</span>
        <span class="text-xs text-ink-subtle">Local-first tracker</span>
      </header>

      <main class="mx-auto my-auto w-full max-w-lg py-12">
        <div class="space-y-6 rounded-3xl border border-white/[0.08] bg-surface p-7 sm:p-8">
          <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-elevated text-accent-soft">
            <LayersIcon class="h-5 w-5" />
          </div>

          <div class="space-y-2.5">
            <h1 class="font-display text-2xl font-semibold tracking-tight text-ink">
              Already open in another tab
            </h1>
            <p class="text-sm leading-relaxed text-ink-muted">
              Habits only runs in one browser tab at a time so local IndexedDB edits and Drive syncs
              cannot conflict.
            </p>
            <p class="text-xs leading-relaxed text-ink-subtle">
              Close the other tab to unlock this window automatically, or check again below.
            </p>
          </div>

          <Show when={props.retryFeedbackCount > 0}>
            <p role="status" class="text-xs text-warning-soft">
              Still open in another tab. Close the other tab first, then try again.
            </p>
          </Show>

          <button
            type="button"
            onClick={() => props.onRetry()}
            class="inline-flex h-11 cursor-pointer items-center justify-center rounded-xl bg-accent px-5 text-sm font-medium whitespace-nowrap text-white transition-colors hover:bg-accent-hover"
          >
            Check again
          </button>
        </div>
      </main>

      <footer class="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 text-xs text-ink-dim">
        <span>Habits</span>
        <span>Offline-capable IndexedDB persistence</span>
      </footer>
    </div>
  );
}
