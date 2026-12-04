import {
  Accessor,
  createComputed,
  createMemo,
  createRoot,
  createSignal,
  onCleanup,
  untrack,
} from 'solid-js';

/**
 * Lazily computes and caches a derived value while `isActive()` is true.
 * Preserves the cached result across tab/view unmounts as long as tracked
 * dependencies do not change, and avoids recomputing while inactive until
 * the consumer becomes active again.
 */
export function createLazyActiveMemo<T>(
  isActive: Accessor<boolean>,
  trackDeps: () => void,
  compute: () => T
): Accessor<T | null> {
  const version = createMemo<number>((prev = 0) => {
    trackDeps();
    return prev + 1;
  });

  const activeVersion = createMemo<number | null>((prev = null) => (isActive() ? version() : prev));

  return createMemo<T | null>(() => {
    const currentVersion = activeVersion();
    if (currentVersion === null) return null;
    return untrack(compute);
  });
}

/**
 * Lazily loads a selector factory via dynamic import() the first time `isActive()`
 * becomes true, keeping the resulting reactive memo alive for the lifetime of the
 * enclosing reactive root.
 */
export function createDynamicActiveSelector<T>(
  isActive: Accessor<boolean>,
  loadFactory: () => Promise<() => Accessor<T | null>>
): Accessor<T | null> {
  const [selector, setSelector] = createSignal<Accessor<T | null> | null>(null);
  let loading = false;

  createComputed(() => {
    if (!isActive() || selector() !== null || loading) return;
    loading = true;
    void loadFactory()
      .then((factory) => {
        const created = createRoot((dispose) => {
          onCleanup(dispose);
          return factory();
        });
        setSelector(() => created);
      })
      .catch(() => {
        loading = false;
      });
  });

  return createMemo(() => {
    const fn = selector();
    return fn ? fn() : null;
  });
}
