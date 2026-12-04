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

function persistEnabled(next: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (next) {
      localStorage.setItem(PROFILER_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(PROFILER_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

let enabled = readInitialEnabled();
const statsMap = new Map<
  string,
  { count: number; lastMs: number; totalMs: number; maxMs: number }
>();
let recentEvents: ProfilerEvent[] = [];
let nextEventId = 1;
const listeners = new Set<() => void>();
let notifyScheduled = false;

function notifyNow(): void {
  for (const listener of listeners) {
    listener();
  }
}

function scheduleNotify(): void {
  if (listeners.size === 0 || notifyScheduled) return;
  notifyScheduled = true;
  queueMicrotask(() => {
    notifyScheduled = false;
    notifyNow();
  });
}

/**
 * Opt-in runtime profiler.
 * Disabled by default; when disabled, `isProfilerEnabled()` returns false immediately
 * so hot paths perform zero timing calls, zero allocations, and zero UI notifications.
 */
export function isProfilerEnabled(): boolean {
  return enabled;
}

export function setProfilerEnabled(next: boolean): void {
  const normalized = Boolean(next);
  if (enabled === normalized) return;
  enabled = normalized;
  persistEnabled(normalized);
  notifyNow();
}

export function recordProfilerMetric(metric: string, durationMs: number): void {
  if (!enabled) return;
  const cleanMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;

  const existing = statsMap.get(metric);
  if (existing) {
    existing.count += 1;
    existing.lastMs = cleanMs;
    existing.totalMs += cleanMs;
    if (cleanMs > existing.maxMs) {
      existing.maxMs = cleanMs;
    }
  } else {
    statsMap.set(metric, {
      count: 1,
      lastMs: cleanMs,
      totalMs: cleanMs,
      maxMs: cleanMs,
    });
  }

  recentEvents.unshift({
    id: nextEventId++,
    metric,
    durationMs: cleanMs,
    at: Date.now(),
  });
  if (recentEvents.length > MAX_RECENT_EVENTS) {
    recentEvents.length = MAX_RECENT_EVENTS;
  }

  scheduleNotify();
}

export function resetProfiler(): void {
  statsMap.clear();
  recentEvents = [];
  notifyNow();
}

export function getProfilerSnapshot(): ProfilerReport {
  const stats: ProfilerStat[] = [];
  for (const [metric, entry] of statsMap.entries()) {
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
    enabled,
    stats,
    recent: [...recentEvents],
  };
}

export function subscribeProfiler(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
