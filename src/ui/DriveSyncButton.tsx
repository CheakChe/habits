import { JSX, Show } from 'solid-js';
import { CheckIcon, CloudSyncIcon, WifiOffIcon } from './Icons';

export interface DriveSyncButtonProps {
  autoEnabled: boolean;
  busy: boolean;
  online: boolean;
  hasToken: boolean;
  dirty: boolean;
  syncError: string | null;
  lastSyncedAt: number | null;
  onSync: () => void;
  onOpenAccount: () => void;
}

export function DriveSyncButton(props: DriveSyncButtonProps): JSX.Element {
  const buttonClass = () => {
    if (!props.autoEnabled) {
      return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-accent px-3.5 text-xs font-medium whitespace-nowrap text-white transition-colors hover:bg-accent-hover disabled:opacity-50';
    }
    if (props.busy || !props.online) {
      return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-secondary transition-colors hover:bg-surface-elevated disabled:opacity-60';
    }
    if (!props.hasToken) {
      return props.dirty
        ? 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 text-xs font-medium whitespace-nowrap text-warning-soft transition-colors hover:bg-warning/15'
        : 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-subtle transition-colors hover:bg-surface-elevated hover:text-ink';
    }
    if (props.syncError) {
      return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3.5 text-xs font-medium whitespace-nowrap text-danger-soft transition-colors hover:bg-danger/15';
    }
    if (props.dirty) {
      return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-accent/35 bg-accent/10 px-3.5 text-xs font-medium whitespace-nowrap text-accent-tint transition-colors hover:bg-accent/15';
    }
    return 'inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-white/[0.08] bg-surface px-3.5 text-xs font-medium whitespace-nowrap text-ink-subtle transition-colors hover:bg-surface-elevated hover:text-ink';
  };

  const label = () => {
    if (!props.autoEnabled) {
      return props.busy ? 'Syncing...' : props.hasToken ? 'Sync Drive' : 'Reconnect Drive';
    }
    if (props.busy) return 'Syncing...';
    if (!props.online) return 'Offline';
    if (!props.hasToken) return props.dirty ? 'Tap to sync' : 'Drive paused';
    if (props.syncError) return 'Retry sync';
    if (props.dirty) return 'Saving...';
    return 'Synced';
  };

  const tooltip = () => {
    if (!props.autoEnabled) {
      return 'Manual Drive sync (right-click for account)';
    }
    if (props.syncError) return props.syncError;
    if (!props.online) return 'Offline — edits saved locally';
    if (!props.hasToken) {
      return props.dirty
        ? 'Session expired — tap to sign in and sync pending changes'
        : 'Tap to reconnect Google Drive (right-click for account)';
    }
    if (props.dirty) return 'Pending sync — tap to sync immediately';
    const ts = props.lastSyncedAt;
    return ts
      ? `Last synced ${new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · Click to sync now, right-click for account`
      : 'Up to date · Click to sync now, right-click for account';
  };

  return (
    <button
      type="button"
      onClick={() => props.onSync()}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onOpenAccount();
      }}
      disabled={props.busy}
      title={tooltip()}
      class={buttonClass()}
    >
      <Show
        when={props.autoEnabled && !props.busy && !props.online}
        fallback={
          <Show
            when={
              props.autoEnabled &&
              !props.busy &&
              props.online &&
              props.hasToken &&
              !props.dirty &&
              !props.syncError
            }
            fallback={<CloudSyncIcon class={`h-3.5 w-3.5 ${props.busy ? 'animate-pulse' : ''}`} />}
          >
            <CheckIcon class="h-3.5 w-3.5 text-accent-soft" />
          </Show>
        }
      >
        <WifiOffIcon class="h-3.5 w-3.5 text-warning-soft" />
      </Show>
      <span>{label()}</span>
    </button>
  );
}
