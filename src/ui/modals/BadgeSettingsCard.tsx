import { JSX, Show } from 'solid-js';
import type { BadgePermissionState, TodayPendingSummary } from '../../utils/reminder-planner';

export interface BadgeSettingsCardProps {
  badgeEnabled: boolean;
  badgePermission: BadgePermissionState;
  badgeSupported: boolean;
  isStandalone: boolean;
  pendingToday: TodayPendingSummary;
  onToggleBadge: (enabled: boolean) => void;
  onRequestBadgePermission: () => Promise<void>;
}

export function BadgeSettingsCard(props: BadgeSettingsCardProps): JSX.Element {
  return (
    <section class="space-y-3 rounded-2xl border border-white/[0.08] bg-canvas p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1 space-y-1">
          <p class="text-sm font-medium text-ink">PWA Icon Badge</p>
          <p class="text-xs text-ink-subtle">
            Displays unfinished habits and open tasks due today/overdue directly on your installed
            app icon.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={props.badgeEnabled}
          onClick={() => props.onToggleBadge(!props.badgeEnabled)}
          class={`h-8 shrink-0 cursor-pointer rounded-xl border px-3 text-xs font-medium transition-colors ${
            props.badgeEnabled
              ? 'border-accent/50 bg-accent/15 text-accent-tint'
              : 'border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
          }`}
        >
          {props.badgeEnabled ? 'On' : 'Off'}
        </button>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-xs">
        <span class="text-ink-subtle">Current pending today:</span>
        <span class="font-mono font-medium text-ink tabular-nums">
          {props.pendingToday.totalPendingCount === 0
            ? '0 (All clear)'
            : `${props.pendingToday.totalPendingCount} (${props.pendingToday.unfinishedHabitsCount} habits · ${props.pendingToday.openTasksCount} tasks)`}
        </span>
      </div>

      <Show when={props.badgeSupported && props.badgePermission === 'default'}>
        <div class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent/30 bg-surface p-3">
          <p class="min-w-0 flex-1 text-[11px] text-ink-secondary">
            On iPhone (iOS 16.4+), icon badges stay hidden until Notifications/Badges are allowed
            for this Home Screen app.
          </p>
          <button
            type="button"
            onClick={() => void props.onRequestBadgePermission()}
            class="h-8 shrink-0 cursor-pointer rounded-lg bg-accent px-3 text-xs font-medium text-white transition-colors hover:bg-accent-hover"
          >
            Allow Badge Permission
          </button>
        </div>
      </Show>

      <Show when={props.badgeSupported && props.badgePermission === 'granted'}>
        <p class="text-[11px] text-accent-soft">
          System badge permission granted. Icon count updates automatically on open &amp; edits.
        </p>
      </Show>

      <Show when={props.badgeSupported && props.badgePermission === 'denied'}>
        <p class="text-[11px] text-danger-soft">
          Notifications/Badges are blocked in system settings. Enable them in iPhone Settings →
          Notifications → Habits (or browser site settings) to display the icon counter.
        </p>
      </Show>

      <Show when={!props.badgeSupported || !props.isStandalone}>
        <p class="text-[11px] text-ink-subtle">
          {!props.badgeSupported
            ? 'This browser view does not expose App Badging. On iPhone/iOS 16.4+, tap Share → Add to Home Screen in Safari and launch Habits from the Home Screen icon.'
            : 'Tip for iPhone/mobile: to see the counter on your Home Screen icon, make sure you added Habits via Share → Add to Home Screen and launched it from that icon.'}
        </p>
      </Show>
    </section>
  );
}
