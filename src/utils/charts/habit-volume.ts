import { Habit, HabitCheckin } from '../../types/domain';
import { CivilCalendar } from '../civil-calendar';
import {
  getHabitCheckinValueForDay,
  getHabitScheduleAtDay,
  getHabitScheduleSegmentsInRange,
} from '../habit-schedule';
import { calculateHabitStreaks } from '../streaks/habit-metrics';
import { buildDateRangeBuckets } from './range-buckets';

export interface HabitVolumeBucket {
  key: string;
  label: string;
  shortLabel: string;
  startDay: number;
  endDay: number;
  actualTotal: number;
  targetTotal: number;
  targetPerDay: number | null;
}

export interface HabitVolumeSummary {
  totalVolume: number;
  totalTargetVolume: number;
  volumeAchievementRate: number | null;
  activeDaysLogged: number;
  averagePerActiveDay: number;
  averagePerScheduledDay: number;
  targetStart: number | null;
  targetEnd: number | null;
  unit: string | null;
}

export function computeHabitVolumeBuckets(
  habit: Habit,
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number,
  maxBuckets: number = 14
): HabitVolumeBucket[] {
  const s = Math.min(startDay, endDay);
  const e = Math.max(startDay, endDay);

  const checkinByDay = new Map<number, HabitCheckin>();
  for (const c of checkins) {
    if (c.habitId === habit.id && c.dayIndex >= s && c.dayIndex <= e) {
      checkinByDay.set(c.dayIndex, c);
    }
  }

  const { buckets } = buildDateRangeBuckets(s, e, maxBuckets);

  return buckets.map((span) => {
    const effectiveStart = Math.max(habit.startDay, span.startDay);
    let actualTotal = 0;
    let targetTotal = 0;
    let targetPerDay: number | null = null;

    if (span.endDay >= effectiveStart) {
      for (let d = effectiveStart; d <= span.endDay; d++) {
        const entry = checkinByDay.get(d);
        if (entry) {
          actualTotal += getHabitCheckinValueForDay(habit, entry, d);
        }
      }

      targetPerDay = getHabitScheduleAtDay(habit, span.endDay).dailyTarget;
      const segments = getHabitScheduleSegmentsInRange(habit, effectiveStart, span.endDay);
      for (const seg of segments) {
        if (seg.dailyTarget === null) continue;
        if (seg.weeklyTarget === null) {
          const schedCount = CivilCalendar.countScheduledInRange(seg.weekdays, seg.start, seg.end);
          targetTotal += schedCount * seg.dailyTarget;
        } else {
          const eligibleMask = seg.weekdays & 0x7f || 0x7f;
          const firstWs = CivilCalendar.startOfWeek(seg.start);
          const lastWs = CivilCalendar.startOfWeek(seg.end);
          for (let ws = firstWs; ws <= lastWs; ws += 7) {
            const weekFullStart = Math.max(habit.startDay, ws);
            const weekFullEnd = ws + 6;
            const sliceStart = Math.max(seg.start, weekFullStart);
            const sliceEnd = Math.min(seg.end, weekFullEnd);
            if (sliceEnd < sliceStart) continue;
            const weekEligible = CivilCalendar.countScheduledInRange(
              eligibleMask,
              weekFullStart,
              weekFullEnd
            );
            if (weekEligible === 0) continue;
            const effWeekTarget = Math.min(seg.weeklyTarget, weekEligible);
            const sliceEligible = CivilCalendar.countScheduledInRange(
              eligibleMask,
              sliceStart,
              sliceEnd
            );
            targetTotal += (sliceEligible / weekEligible) * effWeekTarget * seg.dailyTarget;
          }
        }
      }
    }

    return {
      ...span,
      actualTotal: Math.round(actualTotal * 100) / 100,
      targetTotal: Math.round(targetTotal * 100) / 100,
      targetPerDay,
    };
  });
}

export function summarizeHabitVolume(
  habit: Habit,
  checkins: HabitCheckin[],
  startDay: number,
  endDay: number
): HabitVolumeSummary {
  const s = Math.max(habit.startDay, Math.min(startDay, endDay));
  const e = Math.max(startDay, endDay);
  let totalVolume = 0;
  let activeDaysLogged = 0;

  if (e >= s) {
    for (const c of checkins) {
      if (c.habitId !== habit.id || c.dayIndex < s || c.dayIndex > e) continue;
      const val = getHabitCheckinValueForDay(habit, c, c.dayIndex);
      if (val > 0) {
        totalVolume += val;
        activeDaysLogged += 1;
      }
    }
  }

  const roundedTotal = Math.round(totalVolume * 100) / 100;
  const metrics = calculateHabitStreaks(habit, checkins, s, e, false);
  const buckets = e >= s ? computeHabitVolumeBuckets(habit, checkins, s, e, 1) : [];
  const totalTargetVolume = buckets.length > 0 ? Math.round(buckets[0].targetTotal * 100) / 100 : 0;
  const targetStart =
    e >= s
      ? getHabitScheduleAtDay(habit, s).dailyTarget
      : getHabitScheduleAtDay(habit, habit.startDay).dailyTarget;
  const targetEnd =
    e >= s
      ? getHabitScheduleAtDay(habit, e).dailyTarget
      : getHabitScheduleAtDay(habit, habit.startDay).dailyTarget;

  return {
    totalVolume: roundedTotal,
    totalTargetVolume,
    volumeAchievementRate: totalTargetVolume > 0 ? roundedTotal / totalTargetVolume : null,
    activeDaysLogged,
    averagePerActiveDay:
      activeDaysLogged > 0 ? Math.round((roundedTotal / activeDaysLogged) * 100) / 100 : 0,
    averagePerScheduledDay:
      metrics.scheduledDays > 0
        ? Math.round((roundedTotal / metrics.scheduledDays) * 100) / 100
        : 0,
    targetStart,
    targetEnd,
    unit: habit.unit ?? null,
  };
}
