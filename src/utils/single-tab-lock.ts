export type TabLockStatus = 'checking' | 'acquired' | 'blocked';

export interface WebLockOptionsLike {
  ifAvailable?: boolean;
  signal?: AbortSignal;
}

export interface WebLockManagerLike {
  request<T = unknown>(
    name: string,
    options: WebLockOptionsLike,
    callback: (lock: object | null) => Promise<T> | T
  ): Promise<T>;
}

export interface SingleTabLockOptions {
  lockName?: string;
  storageKey?: string;
  locks?: WebLockManagerLike | null;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  heartbeatMs?: number;
  leaseTtlMs?: number;
  now?: () => number;
  onStatusChange?: (status: TabLockStatus) => void;
}

interface StoredTabLease {
  tabId: string;
  updatedAt: number;
}

const DEFAULT_LOCK_NAME = 'habits_single_tab_lock';
const DEFAULT_STORAGE_KEY = 'habits.tabLock';
const DEFAULT_HEARTBEAT_MS = 2000;
const DEFAULT_LEASE_TTL_MS = 6000;

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveDefaultLocks(): WebLockManagerLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { locks?: WebLockManagerLike };
  return nav.locks && typeof nav.locks.request === 'function' ? nav.locks : null;
}

function resolveDefaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    if (
      typeof localStorage.getItem !== 'function' ||
      typeof localStorage.setItem !== 'function' ||
      typeof localStorage.removeItem !== 'function'
    ) {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

export class SingleTabLock {
  private readonly lockName: string;
  private readonly storageKey: string;
  private readonly locks: WebLockManagerLike | null;
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  private readonly heartbeatMs: number;
  private readonly leaseTtlMs: number;
  private readonly now: () => number;
  private readonly onStatusChange?: (status: TabLockStatus) => void;
  private readonly tabId: string;

  private status: TabLockStatus = 'checking';
  private started = false;
  private disposed = false;
  private attemptToken = 0;

  private releaseHeldLock: (() => void) | null = null;
  private waitAbortController: AbortController | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setInterval> | null = null;
  private storageListener: ((event: StorageEvent) => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private pageShowListener: ((event: PageTransitionEvent) => void) | null = null;

  constructor(options: SingleTabLockOptions = {}) {
    this.lockName = options.lockName ?? DEFAULT_LOCK_NAME;
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.locks = options.locks !== undefined ? options.locks : resolveDefaultLocks();
    this.storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.leaseTtlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.onStatusChange = options.onStatusChange;
    this.tabId = createTabId();
  }

  public getStatus(): TabLockStatus {
    return this.status;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public start(): TabLockStatus {
    if (this.disposed || this.started) {
      return this.status;
    }
    this.started = true;
    this.attachLifecycleListeners();

    if (this.locks) {
      void this.acquireWithWebLocks(this.locks, false);
      return this.status;
    }

    if (this.storage) {
      this.acquireWithStorage();
      return this.status;
    }

    this.setStatus('acquired');
    return this.status;
  }

  public async retry(): Promise<TabLockStatus> {
    if (this.disposed) {
      return this.status;
    }
    if (!this.started) {
      this.start();
      return this.status;
    }
    if (this.status === 'acquired') {
      return 'acquired';
    }

    if (this.locks) {
      return this.acquireWithWebLocks(this.locks, true);
    }

    if (this.storage) {
      this.acquireWithStorage();
      return this.status;
    }

    this.setStatus('acquired');
    return this.status;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.attemptToken += 1;
    this.releaseWaiter();
    this.releaseWebLock();
    this.clearTimers();
    this.detachListeners();
    this.releaseStorageLeaseIfOwned();
  }

  private setStatus(next: TabLockStatus): void {
    if (this.disposed || this.status === next) {
      return;
    }
    this.status = next;
    this.onStatusChange?.(next);
  }

  private async acquireWithWebLocks(
    locks: WebLockManagerLike,
    preserveBlockedState: boolean
  ): Promise<TabLockStatus> {
    this.attemptToken += 1;
    const token = this.attemptToken;
    this.releaseWaiter();
    if (!preserveBlockedState) {
      this.setStatus('checking');
    }

    let immediateStatus: TabLockStatus = 'blocked';
    try {
      await locks.request(this.lockName, { ifAvailable: true }, (lock) => {
        if (this.disposed || token !== this.attemptToken) {
          return;
        }
        if (!lock) {
          immediateStatus = 'blocked';
          this.setStatus('blocked');
          this.waitForWebLock(locks, token);
          return;
        }
        immediateStatus = 'acquired';
        return this.holdWebLock(token);
      });
    } catch {
      if (this.disposed || token !== this.attemptToken) {
        return this.status;
      }
      if (this.storage) {
        this.acquireWithStorage();
        return this.status;
      }
      this.setStatus('acquired');
      return this.status;
    }

    return immediateStatus;
  }

  private holdWebLock(token: number): Promise<void> {
    if (this.disposed || token !== this.attemptToken) {
      return Promise.resolve();
    }
    this.releaseWaiter();
    this.setStatus('acquired');
    return new Promise<void>((resolve) => {
      this.releaseHeldLock = () => {
        this.releaseHeldLock = null;
        resolve();
      };
    });
  }

  private waitForWebLock(locks: WebLockManagerLike, token: number): void {
    this.releaseWaiter();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.waitAbortController = controller;
    const options: WebLockOptionsLike = controller ? { signal: controller.signal } : {};

    void locks
      .request(this.lockName, options, (lock) => {
        if (this.disposed || token !== this.attemptToken || !lock) {
          return;
        }
        return this.holdWebLock(token);
      })
      .catch(() => {
        // Expected on AbortController abort when retrying or disposing.
      });
  }

  private releaseWaiter(): void {
    if (this.waitAbortController) {
      this.waitAbortController.abort();
      this.waitAbortController = null;
    }
  }

  private releaseWebLock(): void {
    if (this.releaseHeldLock) {
      this.releaseHeldLock();
    }
  }

  private readStorageLease(): StoredTabLease | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredTabLease>;
      if (typeof parsed.tabId === 'string' && typeof parsed.updatedAt === 'number') {
        return { tabId: parsed.tabId, updatedAt: parsed.updatedAt };
      }
    } catch {
      return null;
    }
    return null;
  }

  private writeStorageLease(): void {
    if (!this.storage || this.disposed) return;
    try {
      const payload: StoredTabLease = { tabId: this.tabId, updatedAt: this.now() };
      this.storage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      // Ignore QuotaExceeded / private storage errors.
    }
  }

  private releaseStorageLeaseIfOwned(): void {
    if (!this.storage) return;
    const current = this.readStorageLease();
    if (current && current.tabId === this.tabId) {
      try {
        this.storage.removeItem(this.storageKey);
      } catch {
        // Ignore storage errors on teardown.
      }
    }
  }

  private acquireWithStorage(): void {
    if (this.disposed || !this.storage) return;
    const now = this.now();
    const existing = this.readStorageLease();
    const isHeldByOtherTab =
      existing !== null &&
      existing.tabId !== this.tabId &&
      now - existing.updatedAt < this.leaseTtlMs;

    if (isHeldByOtherTab) {
      this.setStatus('blocked');
      this.ensureStorageBlockedWatchers();
      return;
    }

    this.clearTimers();
    this.detachStorageListener();
    this.writeStorageLease();
    this.heartbeatTimer = setInterval(() => {
      if (!this.disposed && this.status === 'acquired') {
        this.writeStorageLease();
      }
    }, this.heartbeatMs);
    this.setStatus('acquired');
  }

  private ensureStorageBlockedWatchers(): void {
    if (!this.retryTimer) {
      this.retryTimer = setInterval(
        () => {
          if (!this.disposed && this.status === 'blocked') {
            this.acquireWithStorage();
          }
        },
        Math.min(this.heartbeatMs, 1000)
      );
    }

    if (!this.storageListener && typeof window !== 'undefined') {
      this.storageListener = (event: StorageEvent) => {
        if (event.key === this.storageKey && !this.disposed && this.status === 'blocked') {
          this.acquireWithStorage();
        }
      };
      window.addEventListener('storage', this.storageListener);
    }
  }

  private attachLifecycleListeners(): void {
    if (typeof window === 'undefined' || this.pageHideListener) {
      return;
    }
    this.pageHideListener = () => {
      if (!this.locks) {
        this.releaseStorageLeaseIfOwned();
      }
    };
    this.pageShowListener = (event: PageTransitionEvent) => {
      if (event.persisted && !this.disposed && !this.locks && this.storage) {
        this.acquireWithStorage();
      }
    };
    window.addEventListener('pagehide', this.pageHideListener);
    window.addEventListener('pageshow', this.pageShowListener);
  }

  private detachStorageListener(): void {
    if (this.storageListener && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.storageListener);
      this.storageListener = null;
    }
  }

  private detachListeners(): void {
    this.detachStorageListener();
    if (typeof window !== 'undefined') {
      if (this.pageHideListener) {
        window.removeEventListener('pagehide', this.pageHideListener);
        this.pageHideListener = null;
      }
      if (this.pageShowListener) {
        window.removeEventListener('pageshow', this.pageShowListener);
        this.pageShowListener = null;
      }
    }
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
