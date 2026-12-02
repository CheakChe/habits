import { JSX, Show, createEffect, createSignal } from 'solid-js';
import { SessionMode } from '../../types/domain';
import {
  BellIcon,
  DownloadIcon,
  DriveIcon,
  HistoryClockIcon,
  SwitchAccountIcon,
  TrashIcon,
  UploadIcon,
} from '../Icons';
import { PWAInstallButton } from '../PwaControls';
import { ModalHeader, ModalShell } from './ModalShell';

interface AccountModalProps {
  open: boolean;
  mode: SessionMode;
  hasGoogleToken: boolean;
  googleEmail: string | null;
  autoSyncEnabled?: boolean;
  driveDirty?: boolean;
  driveLastSyncedAt?: number | null;
  onToggleAutoSync?: (enabled: boolean) => void;
  onClose: () => void;
  onConnectGoogle: () => Promise<boolean | void>;
  onSwitchToEntry: () => Promise<void>;
  onExportBackup: () => Promise<{ filename: string; bytes: Uint8Array }>;
  onImportBackup: (bytes: Uint8Array) => Promise<void>;
  onOpenRevisions?: () => Promise<void>;
  onOpenReminders?: () => void;
  onClearAllData?: (options: { includeDrive: boolean; includeCalendar: boolean }) => Promise<void>;
}

function formatSyncTimestamp(ts: number | null | undefined): string {
  if (!ts) return 'Not synced in this session';
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function AccountModal(props: AccountModalProps): JSX.Element {
  const [busy, setBusy] = createSignal(false);
  const [backupError, setBackupError] = createSignal<string | null>(null);
  const [connectError, setConnectError] = createSignal<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = createSignal(false);
  const [clearDrive, setClearDrive] = createSignal(false);
  const [clearCalendar, setClearCalendar] = createSignal(false);
  const [clearError, setClearError] = createSignal<string | null>(null);
  let fileInputRef: HTMLInputElement | undefined;

  const isAutoSyncOn = () => props.autoSyncEnabled ?? true;

  createEffect(() => {
    if (props.open) {
      setBackupError(null);
      setConnectError(null);
      setConfirmClearOpen(false);
      setClearDrive(false);
      setClearCalendar(false);
      setClearError(null);
    }
  });

  const handleConnect = async () => {
    setBusy(true);
    setConnectError(null);
    try {
      await props.onConnectGoogle();
      props.onClose();
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Could not reconnect Google account.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitch = async () => {
    setBusy(true);
    try {
      await props.onSwitchToEntry();
      props.onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    setBusy(true);
    setBackupError(null);
    try {
      const { filename, bytes } = await props.onExportBackup();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      props.onClose();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Failed to export backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    setBusy(true);
    setBackupError(null);
    try {
      const buffer = await file.arrayBuffer();
      await props.onImportBackup(new Uint8Array(buffer));
      props.onClose();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Could not read backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmClear = async () => {
    if (!props.onClearAllData) return;
    setBusy(true);
    setClearError(null);
    try {
      await props.onClearAllData({
        includeDrive: props.mode === 'google' && clearDrive(),
        includeCalendar: props.mode === 'google' && clearCalendar(),
      });
      setConfirmClearOpen(false);
      props.onClose();
    } catch (err) {
      setClearError(err instanceof Error ? err.message : 'Failed to clear data.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open={props.open}
      titleId="account-modal-title"
      busy={busy()}
      closeOnBackdrop={true}
      maxWidthClass="sm:max-w-sm"
      onClose={() => props.onClose()}
    >
      <ModalHeader
        titleId="account-modal-title"
        title="Workspace & Sync Mode"
        onClose={() => props.onClose()}
      />

      <div class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6">
        <div class="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-canvas p-4">
          <DriveIcon class="mt-0.5 h-5 w-5 shrink-0 text-accent-soft" />
          <div class="min-w-0 flex-1 space-y-1">
            <p class="text-sm font-medium text-ink">
              {props.mode === 'google' ? 'Google Drive & Calendar Mode' : 'Local Guest Mode'}
            </p>
            <Show when={props.mode === 'google' && props.googleEmail}>
              <p class="break-anywhere font-mono text-xs text-accent-soft">{props.googleEmail}</p>
            </Show>
            <p class="text-xs leading-relaxed text-ink-subtle">
              {props.mode === 'google'
                ? props.hasGoogleToken
                  ? isAutoSyncOn()
                    ? 'Automatic Drive sync is active. Local changes save to IndexedDB and sync quietly in the background.'
                    : 'Connected to Google Drive and Calendar. Local edits stay in IndexedDB until you sync manually.'
                  : 'Local IndexedDB is active. Tap Sync or Reconnect whenever you want to refresh Google authorization.'
                : 'All habits, check-ins, notes, and tasks are stored solely in your browser IndexedDB.'}
            </p>
          </div>
        </div>

        <Show when={props.mode === 'google' && props.onToggleAutoSync}>
          <div class="space-y-3 rounded-2xl border border-white/[0.08] bg-canvas p-4">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-xs font-medium text-ink">Automatic Drive Sync</p>
                <p class="text-[11px] leading-relaxed text-ink-subtle">
                  Sync changes automatically in the background without confirmation popups. Turn off
                  to review snapshots manually.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isAutoSyncOn()}
                aria-label="Automatic Drive Sync"
                onClick={() => props.onToggleAutoSync?.(!isAutoSyncOn())}
                disabled={busy()}
                class={`h-8 shrink-0 cursor-pointer rounded-xl border px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
                  isAutoSyncOn()
                    ? 'border-accent/50 bg-accent/15 text-accent-tint'
                    : 'border-white/[0.08] bg-surface text-ink-subtle hover:text-ink'
                }`}
              >
                {isAutoSyncOn() ? 'On' : 'Off'}
              </button>
            </div>
            <div class="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[11px]">
              <span class="text-ink-subtle">
                {props.driveDirty ? 'Local changes pending sync' : 'Last synced'}
              </span>
              <span
                class={`font-mono tabular-nums ${props.driveDirty ? 'text-warning-soft' : 'text-ink-secondary'}`}
              >
                {props.driveDirty ? 'Pending' : formatSyncTimestamp(props.driveLastSyncedAt)}
              </span>
            </div>
          </div>
        </Show>

        <div class="space-y-3 rounded-2xl border border-white/[0.08] bg-canvas p-4">
          <div class="space-y-0.5">
            <p class="text-xs font-medium text-ink">Local Backup (.bin)</p>
            <p class="text-[11px] text-ink-subtle">
              Export a snapshot file or safely merge an existing backup into this device.
            </p>
          </div>

          <Show when={backupError()}>
            {(msg) => (
              <div class="break-anywhere rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger-soft">
                {msg()}
              </div>
            )}
          </Show>

          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={busy()}
              class="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-elevated disabled:opacity-50"
            >
              <DownloadIcon class="h-3.5 w-3.5 text-accent-soft" />
              <span>Export .bin</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef?.click()}
              disabled={busy()}
              class="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface px-3 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-elevated disabled:opacity-50"
            >
              <UploadIcon class="h-3.5 w-3.5 text-accent-soft" />
              <span>Import .bin</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".bin,application/octet-stream"
              onChange={(e) => void handleFileChange(e)}
              class="hidden"
            />
          </div>
        </div>

        <div class="space-y-2.5">
          <Show when={connectError()}>
            {(msg) => (
              <div
                role="alert"
                class="break-anywhere rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger-soft"
              >
                {msg()}
              </div>
            )}
          </Show>
          <Show when={props.mode === 'google' && !props.hasGoogleToken}>
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={busy()}
              class="h-11 w-full cursor-pointer rounded-xl bg-accent text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {busy()
                ? 'Connecting...'
                : props.googleEmail
                  ? `Reconnect (${props.googleEmail})`
                  : 'Reconnect Google Account'}
            </button>
          </Show>
          <Show when={props.onOpenReminders}>
            <button
              type="button"
              onClick={() => props.onOpenReminders?.()}
              disabled={busy()}
              class="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-surface-elevated text-sm font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              <BellIcon class="h-4 w-4 text-accent-soft" />
              <span>Reminders &amp; App Badge</span>
            </button>
          </Show>
          <Show when={props.mode === 'google' && props.onOpenRevisions}>
            <button
              type="button"
              onClick={() => void props.onOpenRevisions?.()}
              disabled={busy()}
              class="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-surface-elevated text-sm font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              <HistoryClockIcon class="h-4 w-4 text-accent-soft" />
              <span>Drive Version History</span>
            </button>
          </Show>
          <PWAInstallButton variant="full" />
          <button
            type="button"
            onClick={() => void handleSwitch()}
            disabled={busy()}
            class="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-surface-elevated text-sm font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
          >
            <SwitchAccountIcon class="h-4 w-4 text-ink-subtle" />
            <span>Switch Account or Mode</span>
          </button>

          <Show when={props.onClearAllData}>
            <div class="rounded-2xl border border-danger/20 bg-canvas p-4">
              <Show
                when={confirmClearOpen()}
                fallback={
                  <div class="space-y-3">
                    <div class="space-y-0.5">
                      <p class="text-xs font-medium text-ink">Reset &amp; Clear Data</p>
                      <p class="text-[11px] leading-relaxed text-ink-subtle">
                        {props.mode === 'google'
                          ? 'Erase local IndexedDB and saved preferences on this device, with optional Google Drive and Calendar cleanup.'
                          : 'Erase all habits, check-ins, notes, tasks, and preferences stored on this device.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setClearError(null);
                        setConfirmClearOpen(true);
                      }}
                      disabled={busy()}
                      class="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-danger/30 bg-danger/10 text-xs font-medium text-danger-soft transition-colors hover:bg-danger/15 disabled:opacity-50"
                    >
                      <TrashIcon class="h-3.5 w-3.5" />
                      <span>Reset &amp; Clear Data</span>
                    </button>
                  </div>
                }
              >
                <div class="space-y-3">
                  <div class="space-y-1">
                    <p class="text-xs font-medium text-danger-soft">Confirm Data Reset</p>
                    <p class="text-[11px] leading-relaxed text-ink-subtle">
                      This permanently deletes local IndexedDB data and resets saved preferences on
                      this device.
                      {props.mode === 'google' && !clearDrive()
                        ? ' Keeping Drive intact will return you to the entry screen so cloud data is not re-downloaded.'
                        : ''}
                    </p>
                  </div>

                  <Show when={props.mode === 'google'}>
                    <div class="space-y-2 rounded-xl border border-white/[0.06] bg-surface p-3">
                      <label class="flex cursor-pointer items-start gap-2.5 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={clearDrive()}
                          disabled={busy()}
                          onChange={(e) => setClearDrive(e.currentTarget.checked)}
                          class="mt-0.5 h-3.5 w-3.5 rounded accent-danger"
                        />
                        <span class="leading-snug">
                          Also delete Google Drive snapshot &amp; version history
                        </span>
                      </label>
                      <label class="flex cursor-pointer items-start gap-2.5 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={clearCalendar()}
                          disabled={busy()}
                          onChange={(e) => setClearCalendar(e.currentTarget.checked)}
                          class="mt-0.5 h-3.5 w-3.5 rounded accent-danger"
                        />
                        <span class="leading-snug">
                          Also delete Habits Reminders calendar from Google Calendar
                        </span>
                      </label>
                    </div>
                  </Show>

                  <Show when={clearError()}>
                    {(msg) => (
                      <div
                        role="alert"
                        class="break-anywhere rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger-soft"
                      >
                        {msg()}
                      </div>
                    )}
                  </Show>

                  <div class="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearOpen(false);
                        setClearError(null);
                      }}
                      disabled={busy()}
                      class="h-10 cursor-pointer rounded-xl border border-white/[0.08] bg-surface text-xs font-medium text-ink transition-colors hover:bg-surface-elevated disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConfirmClear()}
                      disabled={busy()}
                      class="h-10 cursor-pointer rounded-xl bg-danger text-xs font-medium text-white transition-colors hover:bg-danger/90 disabled:opacity-50"
                    >
                      {busy() ? 'Clearing...' : 'Clear Data'}
                    </button>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          <div class="pt-1 text-center">
            <a
              href="./privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              class="text-xs text-ink-subtle hover:text-ink hover:underline"
            >
              Privacy Policy
            </a>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
