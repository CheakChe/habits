const AUTO_SYNC_DEBOUNCE_MS = 3500;
const VISIBILITY_CHECK_THROTTLE_MS = 60_000;

export function readNavigatorOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export interface DriveSyncLifecycleDeps {
  canScheduleAutoSync: () => boolean;
  isDirty: () => boolean;
  onOnlineChange: (online: boolean) => void;
  onTriggerAutoSync: (forceFullCheck: boolean) => void;
}

export interface DriveSyncLifecycle {
  isDisposed: () => boolean;
  clearDebounceTimer: () => void;
  scheduleDebouncedAutoSync: () => void;
  markBackgroundCheckNow: () => void;
  resetBackgroundCheck: () => void;
  start: () => void;
  dispose: () => void;
}

export function createDriveSyncLifecycle(deps: DriveSyncLifecycleDeps): DriveSyncLifecycle {
  let debounceTimer: number | null = null;
  let lastBackgroundCheckAt = 0;
  let listenersAttached = false;
  let disposed = false;

  const clearDebounceTimer = (): void => {
    if (debounceTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const scheduleDebouncedAutoSync = (): void => {
    clearDebounceTimer();
    if (disposed || !deps.canScheduleAutoSync()) {
      return;
    }
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      deps.onTriggerAutoSync(true);
    }, AUTO_SYNC_DEBOUNCE_MS);
  };

  const handleOnline = (): void => {
    deps.onOnlineChange(true);
    if (!disposed && deps.canScheduleAutoSync()) {
      deps.onTriggerAutoSync(deps.isDirty());
    }
  };

  const handleOffline = (): void => {
    deps.onOnlineChange(false);
    clearDebounceTimer();
  };

  const handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (disposed || !deps.canScheduleAutoSync()) {
      return;
    }

    if (document.visibilityState === 'hidden') {
      if (debounceTimer !== null && deps.isDirty()) {
        clearDebounceTimer();
        deps.onTriggerAutoSync(true);
      }
      return;
    }

    if (document.visibilityState === 'visible') {
      const now = Date.now();
      const dirtyNow = deps.isDirty();
      if (dirtyNow || now - lastBackgroundCheckAt >= VISIBILITY_CHECK_THROTTLE_MS) {
        lastBackgroundCheckAt = now;
        deps.onTriggerAutoSync(dirtyNow);
      }
    }
  };

  const start = (): void => {
    disposed = false;
    deps.onOnlineChange(readNavigatorOnline());
    if (listenersAttached) return;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = true;
  };

  const dispose = (): void => {
    disposed = true;
    clearDebounceTimer();
    if (!listenersAttached) return;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    listenersAttached = false;
  };

  return {
    isDisposed: () => disposed,
    clearDebounceTimer,
    scheduleDebouncedAutoSync,
    markBackgroundCheckNow: () => {
      lastBackgroundCheckAt = Date.now();
    },
    resetBackgroundCheck: () => {
      lastBackgroundCheckAt = 0;
    },
    start,
    dispose,
  };
}
