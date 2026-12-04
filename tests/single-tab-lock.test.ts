import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  SingleTabLock,
  TabLockStatus,
  WebLockManagerLike,
  WebLockOptionsLike,
} from '../src/utils/single-tab-lock';

class FakeLockManager implements WebLockManagerLike {
  private readonly held = new Set<string>();
  private readonly waiters = new Map<
    string,
    Array<{
      signal?: AbortSignal;
      run: () => void;
      reject: (err: Error) => void;
    }>
  >();

  public request<T = unknown>(
    name: string,
    options: WebLockOptionsLike,
    callback: (lock: object | null) => Promise<T> | T
  ): Promise<T> {
    if (!this.held.has(name)) {
      this.held.add(name);
      return Promise.resolve(callback({ name })).finally(() => {
        this.held.delete(name);
        this.wakeNext(name);
      });
    }

    if (options.ifAvailable) {
      return Promise.resolve(callback(null));
    }

    if (options.signal?.aborted) {
      const err = new Error('The request was aborted.');
      err.name = 'AbortError';
      return Promise.reject(err);
    }

    return new Promise<T>((resolve, reject) => {
      const list = this.waiters.get(name) ?? [];
      const entry = {
        signal: options.signal,
        run: () => {
          this.held.add(name);
          Promise.resolve(callback({ name }))
            .then(resolve, reject)
            .finally(() => {
              this.held.delete(name);
              this.wakeNext(name);
            });
        },
        reject,
      };
      list.push(entry);
      this.waiters.set(name, list);

      options.signal?.addEventListener(
        'abort',
        () => {
          const current = this.waiters.get(name);
          if (current) {
            const idx = current.indexOf(entry);
            if (idx >= 0) current.splice(idx, 1);
          }
          const err = new Error('The request was aborted.');
          err.name = 'AbortError';
          reject(err);
        },
        { once: true }
      );
    });
  }

  private wakeNext(name: string): void {
    const list = this.waiters.get(name);
    if (!list || list.length === 0 || this.held.has(name)) return;
    while (list.length > 0) {
      const next = list.shift()!;
      if (!next.signal?.aborted) {
        next.run();
        return;
      }
    }
  }
}

test('SingleTabLock enforces single-tab exclusivity via Web Locks and wakes waiter on release', async () => {
  const fakeLocks = new FakeLockManager();
  const statuses1: TabLockStatus[] = [];
  const statuses2: TabLockStatus[] = [];

  const tab1 = new SingleTabLock({
    locks: fakeLocks,
    storage: null,
    onStatusChange: (s) => statuses1.push(s),
  });
  const tab2 = new SingleTabLock({
    locks: fakeLocks,
    storage: null,
    onStatusChange: (s) => statuses2.push(s),
  });

  try {
    tab1.start();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(tab1.getStatus(), 'acquired');
    assert.deepEqual(statuses1, ['acquired']);

    tab2.start();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(tab2.getStatus(), 'blocked');
    assert.deepEqual(statuses2, ['blocked']);

    // Manual retry while Tab 1 holds the lock reports 'blocked'
    const retryStatus = await tab2.retry();
    assert.equal(retryStatus, 'blocked');
    assert.equal(tab2.getStatus(), 'blocked');

    // Disposing Tab 1 releases the Web Lock and automatically unlocks Tab 2
    tab1.dispose();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(tab2.getStatus(), 'acquired');
    assert.deepEqual(statuses2, ['blocked', 'acquired']);
  } finally {
    tab1.dispose();
    tab2.dispose();
  }
});

test('SingleTabLock enforces single-tab lease via localStorage fallback and recovers stale or released locks', async () => {
  const storageMap = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, v);
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
  };

  let currentTime = 1_000_000;
  const tab1 = new SingleTabLock({
    locks: null,
    storage: fakeStorage,
    heartbeatMs: 5000,
    leaseTtlMs: 6000,
    now: () => currentTime,
  });
  const tab2 = new SingleTabLock({
    locks: null,
    storage: fakeStorage,
    heartbeatMs: 5000,
    leaseTtlMs: 6000,
    now: () => currentTime,
  });

  try {
    // Tab 1 acquires synchronously
    assert.equal(tab1.start(), 'acquired');
    assert.equal(tab2.start(), 'blocked');
    assert.equal(await tab2.retry(), 'blocked');

    // Releasing Tab 1 frees the lease for Tab 2
    tab1.dispose();
    assert.equal(await tab2.retry(), 'acquired');

    // Stale lease (e.g. crashed tab) beyond TTL can be claimed by a new tab
    currentTime += 10_000;
    const tab3 = new SingleTabLock({
      locks: null,
      storage: fakeStorage,
      heartbeatMs: 5000,
      leaseTtlMs: 6000,
      now: () => currentTime,
    });
    try {
      assert.equal(tab3.start(), 'acquired');
    } finally {
      tab3.dispose();
    }
  } finally {
    tab1.dispose();
    tab2.dispose();
  }
});

test('SingleTabLock acquires immediately when neither Web Locks nor localStorage exist', () => {
  const tab = new SingleTabLock({
    locks: null,
    storage: null,
  });
  try {
    assert.equal(tab.start(), 'acquired');
    assert.equal(tab.getStatus(), 'acquired');
  } finally {
    tab.dispose();
  }
});
