export interface ProfilerStat {
  metric: string;
  count: number;
  lastMs: number;
  avgMs: number;
  maxMs: number;
  totalMs: number;
}

export interface ProfilerEvent {
  id: number;
  metric: string;
  durationMs: number;
  at: number;
}

export interface ProfilerReport {
  enabled: boolean;
  stats: ProfilerStat[];
  recent: ProfilerEvent[];
}

const PROFILER_STORAGE_KEY = 'habits.profilerEnabled';
const MAX_RECENT_EVENTS = 25;

function readInitialEnabled(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' && localStorage.getItem(PROFILER_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

function persistEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (enabled) {
      localStorage.setItem(PROFILER_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(PROFILER_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Opt-in runtime profiler.
 * Disabled by default; when disabled, `RuntimeProfiler.enabled` is a plain false boolean
 * so hot paths perform zero timing calls, zero allocations, and zero UI notifications.
 */
export class RuntimeProfiler {
  private static _enabled: boolean = readInitialEnabled();
  private static statsMap = new Map<
    string,
    { count: number; lastMs: number; totalMs: number; maxMs: number }
  >();
  private static recentEvents: ProfilerEvent[] = [];
  private static nextEventId = 1;
  private static listeners = new Set<() => void>();
  private static notifyScheduled = false;

  public static get enabled(): boolean {
    return RuntimeProfiler._enabled;
  }

  public static setEnabled(next: boolean): void {
    const normalized = Boolean(next);
    if (RuntimeProfiler._enabled === normalized) return;
    RuntimeProfiler._enabled = normalized;
    persistEnabled(normalized);
    RuntimeProfiler.notifyNow();
  }

  public static record(metric: string, durationMs: number): void {
    if (!RuntimeProfiler._enabled) return;
    const cleanMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;

    const existing = RuntimeProfiler.statsMap.get(metric);
    if (existing) {
      existing.count += 1;
      existing.lastMs = cleanMs;
      existing.totalMs += cleanMs;
      if (cleanMs > existing.maxMs) {
        existing.maxMs = cleanMs;
      }
    } else {
      RuntimeProfiler.statsMap.set(metric, {
        count: 1,
        lastMs: cleanMs,
        totalMs: cleanMs,
        maxMs: cleanMs,
      });
    }

    RuntimeProfiler.recentEvents.unshift({
      id: RuntimeProfiler.nextEventId++,
      metric,
      durationMs: cleanMs,
      at: Date.now(),
    });
    if (RuntimeProfiler.recentEvents.length > MAX_RECENT_EVENTS) {
      RuntimeProfiler.recentEvents.length = MAX_RECENT_EVENTS;
    }

    RuntimeProfiler.scheduleNotify();
  }

  public static reset(): void {
    RuntimeProfiler.statsMap.clear();
    RuntimeProfiler.recentEvents = [];
    RuntimeProfiler.notifyNow();
  }

  public static getSnapshot(): ProfilerReport {
    const stats: ProfilerStat[] = [];
    for (const [metric, entry] of RuntimeProfiler.statsMap.entries()) {
      stats.push({
        metric,
        count: entry.count,
        lastMs: entry.lastMs,
        avgMs: entry.count > 0 ? entry.totalMs / entry.count : 0,
        maxMs: entry.maxMs,
        totalMs: entry.totalMs,
      });
    }
    stats.sort((a, b) => a.metric.localeCompare(b.metric));
    return {
      enabled: RuntimeProfiler._enabled,
      stats,
      recent: [...RuntimeProfiler.recentEvents],
    };
  }

  public static subscribe(listener: () => void): () => void {
    RuntimeProfiler.listeners.add(listener);
    return () => {
      RuntimeProfiler.listeners.delete(listener);
    };
  }

  private static scheduleNotify(): void {
    if (RuntimeProfiler.listeners.size === 0 || RuntimeProfiler.notifyScheduled) return;
    RuntimeProfiler.notifyScheduled = true;
    queueMicrotask(() => {
      RuntimeProfiler.notifyScheduled = false;
      for (const listener of RuntimeProfiler.listeners) {
        listener();
      }
    });
  }

  private static notifyNow(): void {
    for (const listener of RuntimeProfiler.listeners) {
      listener();
    }
  }
}
