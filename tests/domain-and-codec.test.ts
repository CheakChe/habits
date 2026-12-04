import assert from 'node:assert/strict';
import { test } from 'vitest';
import { packSnapshot, unpackSnapshot } from '../src/sync/snapshot-codec';
import { mergeSnapshots, rebaseSnapshotForRestore } from '../src/sync/snapshot-merger';
import { DomainSnapshot, Habit, HabitCheckin, Task } from '../src/types/domain';
import { CivilCalendar } from '../src/utils/civil-calendar';
import { calculateHabitStreaks } from '../src/utils/streaks/habit-metrics';
import { weeklyCompletedTaskCounts } from '../src/utils/task-analytics';
import { getTodayAndOverdueTasks } from '../src/utils/today-board';

test('CivilCalendar handles month boundaries, leap days, and weekday bits', () => {
  const feb28 = CivilCalendar.fromLocalDate(2024, 2, 28);
  const feb29 = CivilCalendar.fromLocalDate(2024, 2, 29);
  const mar1 = CivilCalendar.fromLocalDate(2024, 3, 1);

  assert.equal(feb29 - feb28, 1);
  assert.equal(mar1 - feb29, 1);
  assert.deepEqual(CivilCalendar.toLocalDate(feb29), { year: 2024, month: 2, day: 29 });

  const nov20 = CivilCalendar.fromLocalDate(2026, 11, 20);
  assert.equal(CivilCalendar.weekdayBit(nov20), 4);
  assert.equal(CivilCalendar.shiftDays(nov20, 3), CivilCalendar.fromLocalDate(2026, 11, 23));
});

test('StreakCalculator skips unscheduled days and handles zero scheduled days', () => {
  const startMon = CivilCalendar.fromLocalDate(2026, 11, 2);
  const wed = startMon + 2;
  const nextMon = startMon + 7;

  const habit: Habit = {
    id: 'h-1',
    name: 'Strength',
    color: '#3B82F6',
    weekdays: 0b0000101,
    weeklyTarget: null,
    startDay: startMon,
    archivedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
  };

  const checkins: HabitCheckin[] = [
    { habitId: 'h-1', dayIndex: startMon, done: true, updatedAt: 1001 },
    { habitId: 'h-1', dayIndex: wed, done: true, updatedAt: 1002 },
    { habitId: 'h-1', dayIndex: nextMon, done: true, updatedAt: 1003 },
  ];

  const metrics = calculateHabitStreaks(habit, checkins, startMon, nextMon, false);
  assert.equal(metrics.currentStreak, 3);
  assert.equal(metrics.longestStreak, 3);
  assert.equal(metrics.scheduledDays, 3);
  assert.equal(metrics.completedScheduledDays, 3);
  assert.equal(metrics.completionRate, 1);

  const thu = startMon + 3;
  const sun = startMon + 6;
  const zeroScheduled = calculateHabitStreaks(habit, checkins, thu, sun, false);
  assert.equal(zeroScheduled.scheduledDays, 0);
  assert.equal(zeroScheduled.completionRate, 0);

  const emptyPeriod = calculateHabitStreaks(habit, checkins, nextMon + 5, nextMon + 1, false);
  assert.equal(emptyPeriod.scheduledDays, 0);
  assert.equal(emptyPeriod.completionRate, 0);
});

test('SnapshotCodec round-trip preserves all domain fields including tombstones and throws on corrupt bytes', () => {
  const startDay = CivilCalendar.fromLocalDate(2026, 10, 1);
  const checkins: HabitCheckin[] = [];
  for (let i = 0; i < 30; i++) {
    checkins.push({
      habitId: 'h-1',
      dayIndex: startDay + i,
      done: i % 3 !== 0,
      updatedAt: 1_760_000_000_000 + i * 1000,
    });
  }

  const domain: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Read 20 pages',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay,
        archivedAt: null,
        createdAt: 1_760_000_000_000,
        updatedAt: 1_760_000_050_000,
      },
      {
        id: 'h-2',
        name: 'Evening stretch',
        color: '#3B82F6',
        weekdays: 0b0101010,
        weeklyTarget: 3,
        startDay: startDay + 5,
        archivedAt: 1_760_100_000_000,
        createdAt: 1_760_000_000_500,
        updatedAt: 1_760_100_000_000,
      },
    ],
    checkins,
    notes: [
      {
        habitId: 'h-1',
        dayIndex: startDay + 2,
        text: 'Finished chapter 4',
        updatedAt: 1_760_000_090_000,
      },
    ],
    tasks: [
      {
        id: 't-1',
        title: 'Submit tax form',
        note: 'Include PDF receipt',
        dueDay: startDay + 10,
        done: true,
        status: 'done',
        completedDay: startDay + 10,
        repeatable: true,
        deletedAt: null,
        createdAt: 1_760_000_010_000,
        updatedAt: 1_760_000_200_000,
      },
      {
        id: 't-2',
        title: 'Deleted errand',
        note: '',
        dueDay: null,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: 1_760_000_300_000,
        createdAt: 1_760_000_020_000,
        updatedAt: 1_760_000_300_000,
      },
      {
        id: 't-3',
        title: 'Missed webinar',
        note: 'Event ended',
        dueDay: startDay + 4,
        done: false,
        status: 'not_done',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 1_760_000_030_000,
        updatedAt: 1_760_000_250_000,
      },
      {
        id: 't-4',
        title: 'Old goal no longer relevant',
        note: 'Decided not to pursue',
        dueDay: null,
        done: false,
        status: 'archived',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 1_760_000_040_000,
        updatedAt: 1_760_000_260_000,
      },
    ],
  };

  const packed = packSnapshot(domain);
  const unpacked = unpackSnapshot(packed);
  assert.deepEqual(unpacked, domain);

  const empty: DomainSnapshot = { habits: [], checkins: [], notes: [], tasks: [] };
  assert.deepEqual(unpackSnapshot(packSnapshot(empty)), empty);

  const tampered = packed.slice();
  tampered[tampered.length - 6] ^= 0xff;
  assert.throws(() => unpackSnapshot(tampered));
  assert.throws(() => unpackSnapshot(new Uint8Array([1, 2, 3])));
});

test('SnapshotMerger keeps newest updatedAt, propagates task tombstones, and merges distinct offline UUIDs cleanly', () => {
  const day1 = 20770;
  const day2 = 20771;

  const local: DomainSnapshot = {
    habits: [
      {
        id: 'h-run',
        name: 'Run',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'h-local-meditate',
        name: 'Local Meditate',
        color: '#A855F7',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 1500,
        updatedAt: 1600,
      },
    ],
    checkins: [
      { habitId: 'h-run', dayIndex: day1, done: true, updatedAt: 500 },
      { habitId: 'h-run', dayIndex: day2, done: false, updatedAt: 300 },
      { habitId: 'h-local-meditate', dayIndex: day1, done: true, updatedAt: 1600 },
    ],
    notes: [
      { habitId: 'h-local-meditate', dayIndex: day1, text: '10 mins breathing', updatedAt: 1600 },
    ],
    tasks: [
      {
        id: 't-shared',
        title: 'Old local',
        note: '',
        dueDay: null,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 10,
        updatedAt: 50,
      },
      {
        id: 't-local-offline',
        title: 'Local offline task',
        note: '',
        dueDay: day1,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 2000,
        updatedAt: 2000,
      },
    ],
  };

  const remote: DomainSnapshot = {
    habits: [
      {
        id: 'h-run',
        name: 'Morning Run',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 400,
      },
      {
        id: 'h-remote-hydrate',
        name: 'Remote Hydrate',
        color: '#14B8A6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 1200,
        updatedAt: 1300,
      },
    ],
    checkins: [
      { habitId: 'h-run', dayIndex: day1, done: false, updatedAt: 100 },
      { habitId: 'h-run', dayIndex: day2 + 1, done: true, updatedAt: 600 },
      { habitId: 'h-remote-hydrate', dayIndex: day2, done: true, updatedAt: 1300 },
    ],
    notes: [{ habitId: 'h-run', dayIndex: day2 + 1, text: 'Felt great', updatedAt: 600 }],
    tasks: [
      {
        id: 't-shared',
        title: 'Deleted on remote',
        note: 'Removed',
        dueDay: day2,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: 900,
        createdAt: 10,
        updatedAt: 900,
      },
      {
        id: 't-remote-offline',
        title: 'Remote offline task',
        note: '',
        dueDay: day2,
        done: true,
        status: 'done',
        completedDay: day2,
        repeatable: false,
        deletedAt: null,
        createdAt: 1800,
        updatedAt: 1850,
      },
    ],
  };

  const merged = mergeSnapshots(local, remote);

  assert.equal(merged.habits.length, 3);
  assert.equal(merged.habits.find((h) => h.id === 'h-run')?.name, 'Morning Run');
  assert.equal(merged.habits.find((h) => h.id === 'h-remote-hydrate')?.name, 'Remote Hydrate');
  assert.equal(merged.habits.find((h) => h.id === 'h-local-meditate')?.name, 'Local Meditate');

  assert.equal(
    merged.checkins.find((c) => c.habitId === 'h-local-meditate' && c.dayIndex === day1)?.done,
    true
  );
  assert.equal(
    merged.checkins.find((c) => c.habitId === 'h-remote-hydrate' && c.dayIndex === day2)?.done,
    true
  );
  assert.equal(
    merged.notes.find((n) => n.habitId === 'h-local-meditate' && n.dayIndex === day1)?.text,
    '10 mins breathing'
  );

  assert.equal(merged.tasks.length, 3);
  assert.equal(merged.tasks.find((t) => t.id === 't-shared')?.deletedAt, 900);
  assert.equal(merged.tasks.find((t) => t.id === 't-remote-offline')?.title, 'Remote offline task');
  assert.equal(merged.tasks.find((t) => t.id === 't-local-offline')?.title, 'Local offline task');
});

test('SnapshotMerger eliminates A->B->A habit and task duplication across offline multi-device sync round-trips', () => {
  const day1 = 20770;
  const day2 = 20771;

  // Step 1: Device A creates Run (newer createdAt=200) and Task A offline, and uploads first.
  const deviceA: DomainSnapshot = {
    habits: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Run',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 200,
        updatedAt: 200,
      },
    ],
    checkins: [
      {
        habitId: '11111111-1111-4111-8111-111111111111',
        dayIndex: day1,
        done: true,
        updatedAt: 210,
      },
    ],
    notes: [],
    tasks: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        title: 'Task A',
        note: '',
        dueDay: day1,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 200,
        updatedAt: 200,
      },
    ],
  };
  let cloud = unpackSnapshot(packSnapshot(deviceA));

  // Step 2: Device B offline creates Read (earlier createdAt=100) and Task B, then syncs with cloud.
  const deviceB: DomainSnapshot = {
    habits: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Read',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 100,
      },
    ],
    checkins: [
      {
        habitId: '22222222-2222-4222-8222-222222222222',
        dayIndex: day1,
        done: true,
        updatedAt: 110,
      },
    ],
    notes: [],
    tasks: [
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        title: 'Task B',
        note: '',
        dueDay: day1,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 100,
        updatedAt: 100,
      },
    ],
  };
  const bMerged = mergeSnapshots(deviceB, cloud);
  assert.deepEqual(
    bMerged.habits.map((h) => h.name),
    ['Read', 'Run']
  );
  assert.deepEqual(
    bMerged.tasks.map((t) => t.title),
    ['Task B', 'Task A']
  );
  cloud = unpackSnapshot(packSnapshot(bMerged));

  // Step 3: Device A logs an offline check-in & note on Run before syncing back with cloud.
  const deviceALater: DomainSnapshot = {
    ...deviceA,
    checkins: [
      ...deviceA.checkins,
      {
        habitId: '11111111-1111-4111-8111-111111111111',
        dayIndex: day2,
        done: true,
        updatedAt: 350,
      },
    ],
    notes: [
      {
        habitId: '11111111-1111-4111-8111-111111111111',
        dayIndex: day2,
        text: 'Second run',
        updatedAt: 350,
      },
    ],
  };

  const aMerged = mergeSnapshots(deviceALater, cloud);
  assert.equal(aMerged.habits.length, 2);
  assert.deepEqual(
    aMerged.habits.map((h) => [h.id, h.name]),
    [
      ['22222222-2222-4222-8222-222222222222', 'Read'],
      ['11111111-1111-4111-8111-111111111111', 'Run'],
    ]
  );
  assert.equal(aMerged.tasks.length, 2);
  assert.deepEqual(
    aMerged.tasks.map((t) => [t.id, t.title]),
    [
      ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Task B'],
      ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Task A'],
    ]
  );
  assert.equal(
    aMerged.checkins.filter((c) => c.habitId === '11111111-1111-4111-8111-111111111111').length,
    2
  );
  assert.equal(aMerged.notes[0].text, 'Second run');

  // Step 4: Repeated merge remains strictly idempotent
  assert.deepEqual(mergeSnapshots(aMerged, cloud), aMerged);
});

test('TaskAnalytics and TodayBoard ignore deleted tombstone tasks', () => {
  const today = CivilCalendar.fromLocalDate(2026, 11, 20);
  const tsToday = new Date(2026, 10, 20, 12, 0, 0).getTime();
  const tasks: Task[] = [
    {
      id: 't-1',
      title: 'A',
      note: '',
      dueDay: today,
      done: true,
      status: 'done',
      completedDay: today,
      repeatable: false,
      deletedAt: null,
      createdAt: tsToday,
      updatedAt: tsToday,
    },
    {
      id: 't-2',
      title: 'Deleted completed',
      note: '',
      dueDay: today,
      done: true,
      status: 'done',
      completedDay: today,
      repeatable: false,
      deletedAt: tsToday,
      createdAt: tsToday,
      updatedAt: tsToday,
    },
    {
      id: 't-3',
      title: 'Deleted overdue',
      note: '',
      dueDay: today - 2,
      done: false,
      status: 'open',
      completedDay: null,
      repeatable: false,
      deletedAt: tsToday,
      createdAt: tsToday,
      updatedAt: tsToday,
    },
  ];
  const buckets = weeklyCompletedTaskCounts(tasks, today, 4);
  assert.equal(buckets[3].count, 1);

  const board = getTodayAndOverdueTasks(tasks, today);
  assert.equal(board.overdue.length, 0);
  assert.equal(board.dueToday.length, 0);
});

test('SnapshotMerger.rebaseForRestore ensures restored historical records beat newer unwanted edits on future LWW merges', () => {
  const day1 = 20770;
  const oldGoodRevision: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Good Name',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 500,
      },
    ],
    checkins: [{ habitId: 'h-1', dayIndex: day1, done: true, updatedAt: 500 }],
    notes: [{ habitId: 'h-1', dayIndex: day1, text: 'Keep me', updatedAt: 500 }],
    tasks: [
      {
        id: 't-1',
        title: 'Alive Task',
        note: '',
        dueDay: day1,
        done: true,
        status: 'done',
        completedDay: day1,
        repeatable: false,
        deletedAt: null,
        createdAt: 200,
        updatedAt: 500,
      },
    ],
  };

  const badNewerOtherDevice: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Corrupted Name',
        color: '#EF4444',
        weekdays: 127,
        weeklyTarget: null,
        startDay: day1,
        archivedAt: 99999,
        createdAt: 100,
        updatedAt: 99999,
      },
    ],
    checkins: [{ habitId: 'h-1', dayIndex: day1, done: false, updatedAt: 99999 }],
    notes: [{ habitId: 'h-1', dayIndex: day1, text: 'Wiped', updatedAt: 99999 }],
    tasks: [
      {
        id: 't-1',
        title: 'Alive Task',
        note: '',
        dueDay: day1,
        done: true,
        status: 'done',
        completedDay: day1,
        repeatable: false,
        deletedAt: 99999,
        createdAt: 200,
        updatedAt: 99999,
      },
    ],
  };

  const rebased = rebaseSnapshotForRestore(oldGoodRevision, [badNewerOtherDevice], 1000);
  assert.equal(rebased.habits[0].updatedAt, 100000);
  assert.equal(rebased.habits[0].createdAt, 100);
  assert.equal(rebased.tasks[0].completedDay, day1);

  // When another device with bad newer edits syncs later, restored revision wins!
  const mergedLater = mergeSnapshots(badNewerOtherDevice, rebased);
  assert.equal(mergedLater.habits[0].name, 'Good Name');
  assert.equal(mergedLater.habits[0].archivedAt, null);
  assert.equal(mergedLater.checkins[0].done, true);
  assert.equal(mergedLater.notes[0].text, 'Keep me');
  assert.equal(mergedLater.tasks[0].deletedAt, null);
});

test('SnapshotMerger resolves equal updatedAt ties commutatively, associatively, and tombstone-first across all entities and settings', () => {
  const day1 = 20770;
  const ts = 50000;

  const snapA: DomainSnapshot = {
    habits: [
      {
        id: 'h-tie',
        name: 'Alpha Run',
        color: '#3B82F6',
        badge: { kind: 'icon', id: 'run' },
        weekdays: 127,
        weeklyTarget: null,
        dailyTarget: 10,
        unit: 'km',
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: ts,
      },
    ],
    checkins: [{ habitId: 'h-tie', dayIndex: day1, done: true, value: 10, updatedAt: ts }],
    notes: [{ habitId: 'h-tie', dayIndex: day1, text: 'First note', updatedAt: ts }],
    tasks: [
      {
        id: 't-tie-alive',
        title: 'Task Alpha',
        note: 'A',
        dueDay: day1,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 100,
        updatedAt: ts,
      },
      {
        id: 't-tie-del',
        title: 'Edited on A',
        note: '',
        dueDay: day1,
        done: true,
        status: 'done',
        completedDay: day1,
        repeatable: false,
        deletedAt: null,
        createdAt: 150,
        updatedAt: ts,
      },
    ],
    reminderSlots: [
      {
        id: 'slot-alive',
        label: 'Morning A',
        time: '08:00',
        createdAt: 100,
        updatedAt: ts,
        deletedAt: null,
      },
      {
        id: 'slot-del',
        label: 'Deleted Slot',
        time: '09:00',
        createdAt: 120,
        updatedAt: ts,
        deletedAt: null,
      },
    ],
    settings: {
      timeZone: 'UTC',
      timeZoneUpdatedAt: ts,
      horizonDays: 3,
      calendarEnabled: false,
      calendarId: null,
      calendarTimeZone: null,
      remindersUpdatedAt: ts,
    },
  };

  const snapB: DomainSnapshot = {
    habits: [
      {
        id: 'h-tie',
        updatedAt: ts,
        createdAt: 100,
        archivedAt: null,
        startDay: day1,
        weeklyTarget: null,
        weekdays: 127,
        color: '#22C55E',
        name: 'Beta Run',
        badge: { kind: 'emoji', value: '🏃' },
        dailyTarget: 12,
        unit: 'km',
      },
    ],
    checkins: [{ habitId: 'h-tie', dayIndex: day1, done: false, value: 4, updatedAt: ts }],
    notes: [{ habitId: 'h-tie', dayIndex: day1, text: 'Second note', updatedAt: ts }],
    tasks: [
      {
        id: 't-tie-alive',
        title: 'Task Beta',
        note: 'B',
        dueDay: day1 + 1,
        done: true,
        status: 'done',
        completedDay: day1,
        repeatable: false,
        deletedAt: null,
        createdAt: 100,
        updatedAt: ts,
      },
      {
        id: 't-tie-del',
        title: 'Deleted on B',
        note: '',
        dueDay: day1,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: ts,
        createdAt: 150,
        updatedAt: ts,
      },
    ],
    reminderSlots: [
      {
        id: 'slot-alive',
        label: 'Morning B',
        time: '08:30',
        createdAt: 100,
        updatedAt: ts,
        deletedAt: null,
      },
      {
        id: 'slot-del',
        label: 'Deleted Slot',
        time: '09:00',
        createdAt: 120,
        updatedAt: ts,
        deletedAt: ts,
      },
    ],
    settings: {
      timeZone: 'Europe/Berlin',
      timeZoneUpdatedAt: ts,
      horizonDays: 5,
      calendarEnabled: true,
      calendarId: 'cal-b',
      calendarTimeZone: 'Europe/Berlin',
      remindersUpdatedAt: ts,
    },
  };

  const snapC: DomainSnapshot = {
    habits: [
      {
        id: 'h-tie',
        name: 'Gamma Run',
        color: '#A855F7',
        weekdays: 127,
        weeklyTarget: null,
        dailyTarget: 8,
        unit: 'km',
        startDay: day1,
        archivedAt: null,
        createdAt: 100,
        updatedAt: ts,
      },
    ],
    checkins: [{ habitId: 'h-tie', dayIndex: day1, done: true, value: 8, updatedAt: ts }],
    notes: [{ habitId: 'h-tie', dayIndex: day1, text: 'Third note', updatedAt: ts }],
    tasks: [
      {
        id: 't-tie-alive',
        title: 'Task Gamma',
        note: 'C',
        dueDay: null,
        done: false,
        status: 'not_done',
        completedDay: null,
        repeatable: true,
        deletedAt: null,
        createdAt: 100,
        updatedAt: ts,
      },
    ],
    reminderSlots: [],
    settings: {
      timeZone: 'America/New_York',
      timeZoneUpdatedAt: ts,
      horizonDays: 2,
      calendarEnabled: true,
      calendarId: 'cal-c',
      calendarTimeZone: 'America/New_York',
      remindersUpdatedAt: ts,
    },
  };

  // Commutativity: merge(A, B) === merge(B, A)
  const ab = mergeSnapshots(snapA, snapB);
  const ba = mergeSnapshots(snapB, snapA);
  assert.deepEqual(ab, ba);
  assert.deepEqual(mergeSnapshots(ab, ab), ab);

  // Semantic checks inside tie-break:
  // - Tombstones win on equal updatedAt regardless of argument order
  assert.equal(ab.tasks.find((t) => t.id === 't-tie-del')?.deletedAt, ts);
  assert.equal(ab.reminderSlots?.find((s) => s.id === 'slot-del')?.deletedAt, ts);
  assert.equal(ab.settings?.timeZone, 'Europe/Berlin');
  assert.equal(ab.settings?.calendarId, 'cal-b');

  // Commutativity between two non-UTC timezones and two non-null calendar settings
  const bc = mergeSnapshots(snapB, snapC);
  const cb = mergeSnapshots(snapC, snapB);
  assert.deepEqual(bc, cb);

  // Associativity across 3 conflicting snapshots at identical updatedAt
  const ab_c = mergeSnapshots(ab, snapC);
  const a_bc = mergeSnapshots(snapA, bc);
  assert.deepEqual(ab_c, a_bc);
  assert.deepEqual(mergeSnapshots(snapC, ab), ab_c);

  // rebaseForRestore liveSettings selection is also order-independent on equal remindersUpdatedAt
  const rebasedBC = rebaseSnapshotForRestore(
    { habits: [], checkins: [], notes: [], tasks: [] },
    [snapB, snapC],
    ts + 100
  );
  const rebasedCB = rebaseSnapshotForRestore(
    { habits: [], checkins: [], notes: [], tasks: [] },
    [snapC, snapB],
    ts + 100
  );
  assert.deepEqual(rebasedBC.settings, rebasedCB.settings);
});
