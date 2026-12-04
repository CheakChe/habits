import { CivilCalendar } from '../civil-calendar';

export type DateRangeBucketMode = 'daily' | 'weekly' | 'monthly' | 'range';

export interface DateRangeBucketSpan {
  key: string;
  label: string;
  shortLabel: string;
  startDay: number;
  endDay: number;
}

export interface DateRangeBucketsResult {
  mode: DateRangeBucketMode;
  buckets: DateRangeBucketSpan[];
}

export function buildDateRangeBuckets(
  startDay: number,
  endDay: number,
  maxBuckets: number = 14
): DateRangeBucketsResult {
  const s = Math.min(startDay, endDay);
  const e = Math.max(startDay, endDay);
  const cap = Math.max(1, maxBuckets);
  const totalDays = e - s + 1;

  if (totalDays <= cap) {
    const buckets: DateRangeBucketSpan[] = [];
    for (let d = s; d <= e; d++) {
      const formatted = CivilCalendar.formatShortDate(d);
      buckets.push({
        key: `d:${d}`,
        label: formatted,
        shortLabel: formatted.split(' ')[1] ?? formatted,
        startDay: d,
        endDay: d,
      });
    }
    return { mode: 'daily', buckets };
  }

  const firstWeek = CivilCalendar.startOfWeek(s);
  const lastWeek = CivilCalendar.startOfWeek(e);
  const weekCount = Math.floor((lastWeek - firstWeek) / 7) + 1;

  if (weekCount <= cap) {
    const buckets: DateRangeBucketSpan[] = [];
    for (let w = 0; w < weekCount; w++) {
      const ws = firstWeek + w * 7;
      const bucketStart = Math.max(s, ws);
      const bucketEnd = Math.min(e, ws + 6);
      const formatted = CivilCalendar.formatShortDate(bucketStart);
      buckets.push({
        key: `w:${ws}`,
        label: `${CivilCalendar.formatShortDate(bucketStart)} – ${CivilCalendar.formatShortDate(bucketEnd)}`,
        shortLabel: formatted.split(' ')[1] ?? formatted,
        startDay: bucketStart,
        endDay: bucketEnd,
      });
    }
    return { mode: 'weekly', buckets };
  }

  const startLocal = CivilCalendar.toLocalDate(s);
  const endLocal = CivilCalendar.toLocalDate(e);
  const monthCount =
    (endLocal.year - startLocal.year) * 12 + (endLocal.month - startLocal.month) + 1;

  if (monthCount <= cap) {
    const buckets: DateRangeBucketSpan[] = [];
    for (let m = 0; m < monthCount; m++) {
      const total = startLocal.year * 12 + (startLocal.month - 1) + m;
      const year = Math.floor(total / 12);
      const month = (((total % 12) + 12) % 12) + 1;
      const monthStart = CivilCalendar.fromLocalDate(year, month, 1);
      const daysInMonth = CivilCalendar.getMonthDays(year, month).days.length;
      const monthEnd = monthStart + daysInMonth - 1;
      buckets.push({
        key: `m:${year}-${month}`,
        label: CivilCalendar.formatMonthYear(year, month),
        shortLabel: CivilCalendar.formatShortDate(monthStart).split(' ')[0],
        startDay: Math.max(s, monthStart),
        endDay: Math.min(e, monthEnd),
      });
    }
    return { mode: 'monthly', buckets };
  }

  const step = Math.ceil(totalDays / cap);
  const buckets: DateRangeBucketSpan[] = [];
  for (let cursor = s; cursor <= e; cursor += step) {
    const bucketEnd = Math.min(e, cursor + step - 1);
    buckets.push({
      key: `r:${cursor}-${bucketEnd}`,
      label: `${CivilCalendar.formatShortDate(cursor)} – ${CivilCalendar.formatShortDate(bucketEnd)}`,
      shortLabel: CivilCalendar.formatShortDate(cursor).split(' ')[0],
      startDay: cursor,
      endDay: bucketEnd,
    });
  }
  return { mode: 'range', buckets };
}
