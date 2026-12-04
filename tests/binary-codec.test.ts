import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildBackupFilename,
  exportBackupBytes,
  importBackupBytes,
} from '../src/sync/backup-service';
import { SnapshotBytes } from '../src/sync/snapshot-bytes';
import { packSnapshot, unpackSnapshot } from '../src/sync/snapshot-codec';
import { mergeSnapshots, rebaseSnapshotForRestore } from '../src/sync/snapshot-merger';
import { SnapshotReader } from '../src/sync/snapshot-reader';
import { StringTable } from '../src/sync/string-table';
import { DomainSnapshot } from '../src/types/domain';
import { CivilCalendar } from '../src/utils/civil-calendar';
import { bytesEqual } from '../src/utils/helpers';

test('SnapshotBytes and SnapshotReader round-trip primitives, varints, UTF-8, and checksums', () => {
  const writer = new SnapshotBytes(4); // force buffer resizing
  writer.writeUint8(0);
  writer.writeUint8(255);
  writer.writeUint32BE(0xdeadbeef);
  writer.writeFloat64(1_760_123_456_789.5);

  const uintSamples = [0, 1, 127, 128, 16383, 16384, 1_000_000, Number.MAX_SAFE_INTEGER];
  for (const v of uintSamples) {
    writer.writeVarUint(v);
  }

  const intSamples = [0, 1, -1, 2, -2, 123456, -123456, -2000000000];
  for (const v of intSamples) {
    writer.writeVarInt(v);
  }

  const strings = ['', 'Habits', 'Утренняя пробежка 🏃‍♂️', '日本語テスト'];
  for (const s of strings) {
    writer.writeUtf8String(s);
  }

  const payload = writer.toUint8Array();
  const checksum1 = SnapshotBytes.computeChecksum(payload);
  const checksum2 = SnapshotBytes.computeChecksum(payload);
  assert.equal(checksum1, checksum2);

  const modified = payload.slice();
  modified[0] ^= 1;
  assert.notEqual(SnapshotBytes.computeChecksum(modified), checksum1);

  const reader = new SnapshotReader(payload);
  assert.equal(reader.readUint8(), 0);
  assert.equal(reader.readUint8(), 255);
  assert.equal(reader.readUint32BE(), 0xdeadbeef);
  assert.equal(reader.readFloat64(), 1_760_123_456_789.5);

  for (const v of uintSamples) {
    assert.equal(reader.readVarUint(), v);
  }
  for (const v of intSamples) {
    assert.equal(reader.readVarInt(), v);
  }
  for (const s of strings) {
    assert.equal(reader.readUtf8String(), s);
  }
  assert.equal(reader.remaining, 0);

  assert.throws(() => reader.readUint8(), /Unexpected end/);
  assert.throws(() => writer.writeVarUint(-1));
  assert.throws(() => writer.writeVarUint(1.5));
  assert.throws(() => writer.writeVarInt(1.25));
});

test('StringTable deduplicates entries and validates indices', () => {
  const strings = new StringTable();
  const s0 = strings.intern('Run');
  const s1 = strings.intern('Read');
  const s0Dup = strings.intern('Run');
  assert.equal(s0, 0);
  assert.equal(s1, 1);
  assert.equal(s0Dup, 0);
  assert.equal(strings.get(1), 'Read');
  assert.throws(() => strings.get(-1));
  assert.throws(() => strings.get(2));
});

test('SnapshotCodec produces deterministic bytes regardless of input ordering and handles Unicode & sparse days', () => {
  const snapA: DomainSnapshot = {
    habits: [
      {
        id: 'h-5',
        name: 'Вода 💧',
        color: '#14B8A6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20000,
        archivedAt: null,
        createdAt: 5000,
        updatedAt: 5100,
      },
      {
        id: 'h-2',
        name: 'Reading',
        color: '#3B82F6',
        weekdays: 0b0011111,
        weeklyTarget: 3,
        startDay: 19900,
        archivedAt: 9000,
        createdAt: 4000,
        updatedAt: 9000,
      },
    ],
    checkins: [
      { habitId: 'h-2', dayIndex: 20100, done: true, updatedAt: 6000 },
      { habitId: 'h-2', dayIndex: 19895, done: false, updatedAt: 3500 }, // minDay before startDay & updatedAt < createdAt
      { habitId: 'h-5', dayIndex: 20000, done: true, updatedAt: 5050 },
    ],
    notes: [
      { habitId: 'h-5', dayIndex: 20000, text: 'Отличное утро', updatedAt: 5060 },
      { habitId: 'h-2', dayIndex: 19910, text: 'Chapter 1', updatedAt: 4200 },
    ],
    tasks: [
      {
        id: 't-9',
        title: 'Task 9',
        note: 'Details',
        dueDay: null,
        done: false,
        status: 'not_done',
        completedDay: null,
        repeatable: true,
        deletedAt: null,
        createdAt: 7000,
        updatedAt: 7000,
      },
      {
        id: 't-1',
        title: 'Task 1',
        note: '',
        dueDay: 20050,
        done: true,
        status: 'done',
        completedDay: 20049,
        repeatable: false,
        deletedAt: 8000,
        createdAt: 3000,
        updatedAt: 8000,
      },
    ],
  };

  const snapAReordered: DomainSnapshot = {
    habits: [...snapA.habits].reverse(),
    checkins: [...snapA.checkins].reverse(),
    notes: [...snapA.notes].reverse(),
    tasks: [...snapA.tasks].reverse(),
  };

  const bytes1 = packSnapshot(snapA);
  const bytes2 = packSnapshot(snapAReordered);
  assert.equal(bytesEqual(bytes1, bytes2), true);

  const unpacked = unpackSnapshot(bytes1);
  assert.deepEqual(unpacked.habits, [snapA.habits[1], snapA.habits[0]]);
  assert.deepEqual(unpacked.tasks, [snapA.tasks[1], snapA.tasks[0]]);
  assert.equal(unpacked.checkins.length, 3);
  assert.equal(unpacked.notes.length, 2);
});

test('SnapshotCodec rejects invalid headers, non-v13 versions, bad checksums, and trailing bytes', () => {
  const packed = packSnapshot({
    habits: [],
    checkins: [],
    notes: [],
    tasks: [
      {
        id: 't-1',
        title: 'Task v13',
        note: 'Details',
        dueDay: null,
        done: true,
        status: 'done',
        completedDay: CivilCalendar.fromLocalDate(2026, 11, 15),
        repeatable: false,
        deletedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
  });
  assert.equal(packed[4], 13);

  const payload = packed.subarray(0, packed.byteLength - 4);

  const frameWithChecksum = (inner: Uint8Array): Uint8Array => {
    const out = new SnapshotBytes(inner.byteLength + 4);
    out.writeBytes(inner);
    out.writeUint32BE(SnapshotBytes.computeChecksum(inner));
    return out.toUint8Array();
  };

  // Unsupported versions (< 13 legacy and > current) with valid checksum
  const legacyPayload = payload.slice();
  legacyPayload[4] = 12;
  assert.throws(
    () => unpackSnapshot(frameWithChecksum(legacyPayload)),
    /Unsupported snapshot version: 12 \(minimum supported: 13\)/
  );

  const futurePayload = payload.slice();
  futurePayload[4] = 99;
  assert.throws(
    () => unpackSnapshot(frameWithChecksum(futurePayload)),
    /Unsupported snapshot version: 99 \(newer than supported/
  );

  // Bad checksum
  const badCrc = packed.slice();
  badCrc[badCrc.byteLength - 1] ^= 0xff;
  assert.throws(() => unpackSnapshot(badCrc), /checksum/i);

  // Bad magic header with valid checksum
  const badMagicPayload = payload.slice();
  badMagicPayload[0] = 0x58;
  assert.throws(
    () => unpackSnapshot(frameWithChecksum(badMagicPayload)),
    /Invalid snapshot header magic/
  );

  // Trailing unread byte with valid checksum
  const trailingPayload = new SnapshotBytes(payload.byteLength + 1);
  trailingPayload.writeBytes(payload);
  trailingPayload.writeUint8(0xaa);
  assert.throws(
    () => unpackSnapshot(frameWithChecksum(trailingPayload.toUint8Array())),
    /Trailing unread bytes/
  );
});

test('SnapshotMerger is idempotent and preserves remote edits when remote.updatedAt is newer', () => {
  const local: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Local Older',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20000,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 200,
      },
    ],
    checkins: [{ habitId: 'h-1', dayIndex: 20000, done: true, updatedAt: 250 }],
    notes: [{ habitId: 'h-1', dayIndex: 20000, text: 'Local old note', updatedAt: 250 }],
    tasks: [
      {
        id: 't-1',
        title: 'Local active',
        note: '',
        dueDay: 20001,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: null,
        createdAt: 300,
        updatedAt: 350,
      },
    ],
  };

  const remote: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Remote Newer',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20000,
        archivedAt: 500,
        createdAt: 100,
        updatedAt: 500,
      },
    ],
    checkins: [{ habitId: 'h-1', dayIndex: 20000, done: false, updatedAt: 450 }],
    notes: [{ habitId: 'h-1', dayIndex: 20000, text: 'Remote new note', updatedAt: 450 }],
    tasks: [
      {
        id: 't-1',
        title: 'Remote deleted',
        note: '',
        dueDay: 20001,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        deletedAt: 600,
        createdAt: 300,
        updatedAt: 600,
      },
    ],
  };

  const merged = mergeSnapshots(local, remote);
  assert.equal(merged.habits[0].name, 'Remote Newer');
  assert.equal(merged.habits[0].archivedAt, 500);
  assert.equal(merged.checkins[0].done, false);
  assert.equal(merged.notes[0].text, 'Remote new note');
  assert.equal(merged.tasks[0].deletedAt, 600);

  // Idempotency: merging merged with itself changes nothing
  assert.deepEqual(mergeSnapshots(merged, merged), merged);

  // Symmetry on distinct items
  const reverse = mergeSnapshots(remote, local);
  assert.deepEqual(reverse, merged);
});

test('BackupService builds dated filenames, exports binary snapshots, and safely merges imports', () => {
  const today = CivilCalendar.fromLocalDate(2026, 11, 20);
  assert.equal(buildBackupFilename(today), 'habits-backup-2026-11-20.bin');

  const localSnap: DomainSnapshot = {
    habits: [
      {
        id: 'h-local',
        name: 'Local Habit',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: today,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 100,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
  };

  const backupSnap: DomainSnapshot = {
    habits: [
      {
        id: 'h-backup',
        name: 'Backup Distinct Habit',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: 4,
        startDay: today,
        archivedAt: null,
        createdAt: 500,
        updatedAt: 500,
      },
    ],
    checkins: [{ habitId: 'h-backup', dayIndex: today, done: true, updatedAt: 500 }],
    notes: [],
    tasks: [
      {
        id: 't-backup',
        title: 'Backup task',
        note: '',
        dueDay: today,
        done: true,
        status: 'done',
        completedDay: today - 2,
        repeatable: false,
        deletedAt: null,
        createdAt: 500,
        updatedAt: 500,
      },
    ],
  };

  const bytes = exportBackupBytes(backupSnap);
  const imported = importBackupBytes(localSnap, bytes);
  assert.equal(imported.importedCounts.habits, 1);
  assert.equal(imported.importedCounts.tasks, 1);
  assert.equal(imported.mergedSnapshot.habits.length, 2);
  assert.equal(imported.mergedSnapshot.habits[1].weeklyTarget, 4);
  assert.equal(imported.mergedSnapshot.tasks[0].completedDay, today - 2);

  assert.throws(() => importBackupBytes(localSnap, new Uint8Array([9, 9, 9])));
});

test('SnapshotCodec encodes/decodes scheduleHistory deterministically and omits single-period history', () => {
  const baseDay = CivilCalendar.fromLocalDate(2026, 11, 2);
  const snapA: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Versioned Habit',
        color: '#3B82F6',
        weekdays: 0b0010101,
        weeklyTarget: null,
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 3000,
        scheduleHistory: [
          // Intentionally unsorted + duplicate same-day + consecutive duplicate + pre-startDay
          { fromDay: baseDay + 14, weekdays: 0b0010101, weeklyTarget: null },
          { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: 3 },
          { fromDay: baseDay - 2, weekdays: 0b0011111, weeklyTarget: null },
          { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: 4 }, // overwrites baseDay+7=3
          { fromDay: baseDay + 14, weekdays: 0b0010101, weeklyTarget: null },
        ],
      },
      {
        id: 'h-2',
        name: 'Single Schedule Habit',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: 5,
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
        scheduleHistory: [{ fromDay: baseDay, weekdays: 127, weeklyTarget: 5 }],
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
  };

  const snapCanonical: DomainSnapshot = {
    ...snapA,
    habits: [
      {
        ...snapA.habits[0],
        scheduleHistory: [
          { fromDay: baseDay, weekdays: 0b0011111, weeklyTarget: null },
          { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: 4 },
          { fromDay: baseDay + 14, weekdays: 0b0010101, weeklyTarget: null },
        ],
      },
      {
        id: 'h-2',
        name: 'Single Schedule Habit',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: 5,
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
  };

  const bytesA = packSnapshot(snapA);
  const bytesCanonical = packSnapshot(snapCanonical);
  assert.equal(bytesEqual(bytesA, bytesCanonical), true);

  const unpacked = unpackSnapshot(bytesA);
  assert.deepEqual(unpacked.habits[0].scheduleHistory, [
    { fromDay: baseDay, weekdays: 0b0011111, weeklyTarget: null },
    { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: 4 },
    { fromDay: baseDay + 14, weekdays: 0b0010101, weeklyTarget: null },
  ]);
  assert.equal('scheduleHistory' in unpacked.habits[1], false);
});

test('SnapshotCodec round-trips measured habits, versioned dailyTarget, and checkin values', () => {
  const baseDay = CivilCalendar.fromLocalDate(2026, 11, 1);

  const snap: DomainSnapshot = {
    habits: [
      {
        id: 'h-10',
        name: 'Meditation',
        color: '#3B82F6',
        weekdays: 0b1111111,
        weeklyTarget: null,
        dailyTarget: 30,
        unit: 'min',
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 3000,
        scheduleHistory: [
          { fromDay: baseDay, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 15 },
          { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 30 },
        ],
      },
      {
        id: 'h-11',
        name: 'Running',
        color: '#22C55E',
        weekdays: 0b1111111,
        weeklyTarget: 3,
        dailyTarget: 2.5,
        unit: 'km',
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'h-12',
        name: 'Reverted Habit',
        color: '#F59E0B',
        weekdays: 0b1111111,
        weeklyTarget: null,
        dailyTarget: null,
        unit: 'pages',
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2500,
        scheduleHistory: [
          { fromDay: baseDay, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 20 },
          { fromDay: baseDay + 5, weekdays: 0b1111111, weeklyTarget: null },
        ],
      },
      {
        id: 'h-13',
        name: 'Plain Checkoff',
        color: '#A855F7',
        weekdays: 0b0011111,
        weeklyTarget: null,
        startDay: baseDay,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 1500,
      },
    ],
    checkins: [
      { habitId: 'h-10', dayIndex: baseDay, done: true, value: 15, updatedAt: 1100 },
      { habitId: 'h-10', dayIndex: baseDay + 1, done: false, value: 10.5, updatedAt: 1200 },
      { habitId: 'h-10', dayIndex: baseDay + 7, done: true, value: 32.25, updatedAt: 3100 },
      { habitId: 'h-11', dayIndex: baseDay + 2, done: false, updatedAt: 2100 },
      { habitId: 'h-13', dayIndex: baseDay, done: true, updatedAt: 1600 },
    ],
    notes: [],
    tasks: [],
  };

  const bytes1 = packSnapshot(snap);
  const bytes2 = packSnapshot(snap);
  assert.equal(bytesEqual(bytes1, bytes2), true);

  const unpacked = unpackSnapshot(bytes1);
  assert.equal(unpacked.habits.length, 4);

  const u10 = unpacked.habits.find((h) => h.id === 'h-10')!;
  assert.equal(u10.dailyTarget, 30);
  assert.equal(u10.unit, 'min');
  assert.deepEqual(u10.scheduleHistory, [
    { fromDay: baseDay, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 15 },
    { fromDay: baseDay + 7, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 30 },
  ]);

  const u11 = unpacked.habits.find((h) => h.id === 'h-11')!;
  assert.equal(u11.dailyTarget, 2.5);
  assert.equal(u11.unit, 'km');
  assert.equal('scheduleHistory' in u11, false);

  const u12 = unpacked.habits.find((h) => h.id === 'h-12')!;
  assert.equal('dailyTarget' in u12, false);
  assert.equal(u12.unit, 'pages');
  assert.deepEqual(u12.scheduleHistory, [
    { fromDay: baseDay, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 20 },
    { fromDay: baseDay + 5, weekdays: 0b1111111, weeklyTarget: null },
  ]);

  const u13 = unpacked.habits.find((h) => h.id === 'h-13')!;
  assert.equal('dailyTarget' in u13, false);
  assert.equal('unit' in u13, false);
  assert.equal('scheduleHistory' in u13, false);

  assert.deepEqual(
    unpacked.checkins.find((c) => c.habitId === 'h-10' && c.dayIndex === baseDay + 1),
    { habitId: 'h-10', dayIndex: baseDay + 1, done: false, value: 10.5, updatedAt: 1200 }
  );
  assert.deepEqual(
    unpacked.checkins.find((c) => c.habitId === 'h-10' && c.dayIndex === baseDay + 7),
    { habitId: 'h-10', dayIndex: baseDay + 7, done: true, value: 32.25, updatedAt: 3100 }
  );
  const c11 = unpacked.checkins.find((c) => c.habitId === 'h-11')!;
  assert.equal('value' in c11, false);
  const c13 = unpacked.checkins.find((c) => c.habitId === 'h-13')!;
  assert.equal('value' in c13, false);
});

test('SnapshotCodec encodes/decodes reminderSlots & Habit.reminderSlotIds deterministically and omits when empty', () => {
  const baseDay = CivilCalendar.fromLocalDate(2026, 11, 1);

  const snap: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Vitamins',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: baseDay,
        archivedAt: null,
        reminderSlotIds: ['slot-b', 'slot-a', 'slot-b', '  '],
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'h-2',
        name: 'No Slots Habit',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: baseDay,
        archivedAt: null,
        reminderSlotIds: [],
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [
      {
        id: 'slot-b',
        label: '  Evening  ',
        time: '21:05',
        createdAt: 200,
        updatedAt: 300,
        deletedAt: null,
      },
      {
        id: 'slot-a',
        label: 'Morning',
        time: '08:30',
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        id: 'slot-deleted',
        label: 'Retired',
        time: '14:00',
        createdAt: 150,
        updatedAt: 500,
        deletedAt: 500,
      },
    ],
  };

  const reorderedSnap: DomainSnapshot = {
    ...snap,
    reminderSlots: [...(snap.reminderSlots ?? [])].reverse(),
  };

  const bytes1 = packSnapshot(snap);
  const bytes2 = packSnapshot(reorderedSnap);
  assert.equal(bytesEqual(bytes1, bytes2), true);

  const unpacked = unpackSnapshot(bytes1);
  assert.deepEqual(unpacked.habits[0].reminderSlotIds, ['slot-a', 'slot-b']);
  assert.equal('reminderSlotIds' in unpacked.habits[1], false);
  assert.deepEqual(unpacked.reminderSlots, [
    {
      id: 'slot-a',
      label: 'Morning',
      time: '08:30',
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    {
      id: 'slot-deleted',
      label: 'Retired',
      time: '14:00',
      createdAt: 150,
      updatedAt: 500,
      deletedAt: 500,
    },
    {
      id: 'slot-b',
      label: 'Evening',
      time: '21:05',
      createdAt: 200,
      updatedAt: 300,
      deletedAt: null,
    },
  ]);

  // Empty reminderSlots omitted cleanly on unpack
  const emptySlotsBytes = packSnapshot({
    habits: [unpacked.habits[1]],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [],
  });
  const unpackedEmptySlots = unpackSnapshot(emptySlotsBytes);
  assert.equal('reminderSlots' in unpackedEmptySlots, false);
});

test('SnapshotMerger, rebaseForRestore, and BackupService merge and preserve reminderSlots & tombstones', () => {
  const local: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Drink Water',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20700,
        archivedAt: null,
        reminderSlotIds: ['slot-1'],
        createdAt: 100,
        updatedAt: 200,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [
      {
        id: 'slot-1',
        label: 'Morning Old',
        time: '08:00',
        createdAt: 100,
        updatedAt: 200,
        deletedAt: null,
      },
      {
        id: 'slot-2',
        label: 'Deleted Locally',
        time: '13:00',
        createdAt: 150,
        updatedAt: 900,
        deletedAt: 900,
      },
    ],
  };

  const remote: DomainSnapshot = {
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [
      {
        id: 'slot-1',
        label: 'Morning Updated',
        time: '09:15',
        createdAt: 100,
        updatedAt: 500,
        deletedAt: null,
      },
      {
        id: 'slot-2',
        label: 'Still Active Remote',
        time: '13:00',
        createdAt: 150,
        updatedAt: 300,
        deletedAt: null,
      },
      {
        id: 'slot-3',
        label: 'Evening',
        time: '21:00',
        createdAt: 400,
        updatedAt: 400,
        deletedAt: null,
      },
    ],
  };

  const merged = mergeSnapshots(local, remote);
  assert.equal(merged.reminderSlots?.length, 3);
  assert.equal(merged.reminderSlots?.find((s) => s.id === 'slot-1')?.label, 'Morning Updated');
  assert.equal(merged.reminderSlots?.find((s) => s.id === 'slot-1')?.time, '09:15');
  assert.equal(merged.reminderSlots?.find((s) => s.id === 'slot-2')?.deletedAt, 900);
  assert.equal(merged.reminderSlots?.find((s) => s.id === 'slot-3')?.time, '21:00');
  assert.deepEqual(mergeSnapshots(merged, merged), merged);

  const rebased = rebaseSnapshotForRestore(local, [remote], 500);
  assert.equal(rebased.reminderSlots?.[0].updatedAt, 901);
  assert.equal(rebased.habits[0].updatedAt, 901);

  const bytes = exportBackupBytes(remote);
  const imported = importBackupBytes(local, bytes);
  assert.equal(imported.mergedSnapshot.reminderSlots?.length, 3);
  assert.equal(
    imported.mergedSnapshot.reminderSlots?.find((s) => s.id === 'slot-1')?.time,
    '09:15'
  );
  assert.deepEqual(imported.mergedSnapshot.habits[0].reminderSlotIds, ['slot-1']);
});

test('SnapshotCodec encodes/decodes Task.reminderSlotIds deterministically and omits when empty', () => {
  const baseDay = CivilCalendar.fromLocalDate(2026, 11, 1);

  const snap: DomainSnapshot = {
    habits: [],
    checkins: [],
    notes: [],
    tasks: [
      {
        id: 't-1',
        title: 'Task with slots',
        note: 'Details',
        dueDay: baseDay,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: true,
        reminderSlotIds: ['slot-b', 'slot-a', 'slot-b', ' '],
        deletedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 't-2',
        title: 'Task without slots',
        note: '',
        dueDay: null,
        done: false,
        status: 'open',
        completedDay: null,
        repeatable: false,
        reminderSlotIds: [],
        deletedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    reminderSlots: [
      {
        id: 'slot-a',
        label: 'Morning',
        time: '08:30',
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        id: 'slot-b',
        label: 'Evening',
        time: '21:00',
        createdAt: 200,
        updatedAt: 200,
        deletedAt: null,
      },
    ],
  };

  const reordered: DomainSnapshot = {
    ...snap,
    tasks: [{ ...snap.tasks[1] }, { ...snap.tasks[0], reminderSlotIds: ['slot-a', 'slot-b'] }],
  };

  const bytes1 = packSnapshot(snap);
  const bytes2 = packSnapshot(reordered);
  assert.equal(bytesEqual(bytes1, bytes2), true);

  const unpacked = unpackSnapshot(bytes1);
  assert.deepEqual(unpacked.tasks[0].reminderSlotIds, ['slot-a', 'slot-b']);
  assert.equal('reminderSlotIds' in unpacked.tasks[1], false);
});

test('SnapshotCodec encodes/decodes TrackerSettings deterministically and omits defaults', () => {
  const snapWithSettings: DomainSnapshot = {
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
    settings: {
      timeZone: 'Europe/Berlin',
      timeZoneUpdatedAt: 5000,
      horizonDays: 5,
      calendarEnabled: true,
      calendarId: 'cal-abc@group.calendar.google.com',
      calendarTimeZone: 'Europe/Berlin',
      remindersUpdatedAt: 6000,
    },
  };

  const bytes1 = packSnapshot(snapWithSettings);
  const bytes2 = packSnapshot(snapWithSettings);
  assert.equal(bytesEqual(bytes1, bytes2), true);
  assert.equal(bytes1[4], 13);

  const decoded = unpackSnapshot(bytes1);
  assert.deepEqual(decoded.settings, snapWithSettings.settings);

  // Default settings are omitted cleanly on unpack
  const defaultBytes = packSnapshot({
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
    settings: {
      timeZone: 'UTC',
      timeZoneUpdatedAt: 0,
      horizonDays: 3,
      calendarEnabled: false,
      calendarId: null,
      calendarTimeZone: null,
      remindersUpdatedAt: 0,
    },
  });
  const decodedDefault = unpackSnapshot(defaultBytes);
  assert.equal('settings' in decodedDefault, false);
});

test('SnapshotMerger merges v11 settings via independent LWW, clears tombstoned slots, and preserves live calendarId on restore', () => {
  const local: DomainSnapshot = {
    habits: [
      {
        id: 'h-1',
        name: 'Read',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20700,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 500,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [
      {
        id: 'slot-old',
        label: 'Old',
        time: '08:00',
        createdAt: 100,
        updatedAt: 900,
        deletedAt: 900,
      },
    ],
    settings: {
      timeZone: 'Europe/Moscow',
      timeZoneUpdatedAt: 800,
      horizonDays: 3,
      calendarEnabled: false,
      calendarId: 'cal-live-1',
      calendarTimeZone: 'Europe/Moscow',
      remindersUpdatedAt: 400,
    },
  };

  const remote: DomainSnapshot = {
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
    reminderSlots: [],
    settings: {
      timeZone: 'Asia/Tokyo',
      timeZoneUpdatedAt: 300,
      horizonDays: 6,
      calendarEnabled: true,
      calendarId: 'cal-remote-2',
      calendarTimeZone: 'Asia/Tokyo',
      remindersUpdatedAt: 700,
    },
  };

  // Independent LWW: local timeZone (800 > 300) wins; remote reminders (700 > 400) win.
  const merged = mergeSnapshots(local, remote);
  assert.equal(merged.settings?.timeZone, 'Europe/Moscow');
  assert.equal(merged.settings?.timeZoneUpdatedAt, 800);
  assert.equal(merged.settings?.horizonDays, 6);
  assert.equal(merged.settings?.calendarEnabled, true);
  assert.equal(merged.settings?.calendarId, 'cal-remote-2');
  assert.deepEqual(mergeSnapshots(merged, merged), merged);

  // Merging v11 with legacy v10 (no settings) preserves v11 settings
  const legacyV10: DomainSnapshot = {
    habits: [],
    checkins: [],
    notes: [],
    tasks: [],
  };
  const mergedWithV10 = mergeSnapshots(legacyV10, remote);
  assert.equal(mergedWithV10.settings?.timeZone, 'Asia/Tokyo');
  assert.equal(mergedWithV10.settings?.calendarId, 'cal-remote-2');

  // Rebase historical v11 revision restores portable settings but keeps live calendarId & calendarTimeZone
  const rebasedV11 = rebaseSnapshotForRestore(remote, [local], 2000);
  assert.equal(rebasedV11.settings?.timeZone, 'Asia/Tokyo');
  assert.equal(rebasedV11.settings?.horizonDays, 6);
  assert.equal(rebasedV11.settings?.calendarEnabled, true);
  assert.equal(rebasedV11.settings?.calendarId, 'cal-live-1');
  assert.equal(rebasedV11.settings?.calendarTimeZone, 'Europe/Moscow');
  assert.equal(rebasedV11.settings?.timeZoneUpdatedAt, 2000);
  assert.equal(rebasedV11.settings?.remindersUpdatedAt, 2000);

  // Rebase historical v10 revision preserves current live settings intact
  const rebasedV10 = rebaseSnapshotForRestore(legacyV10, [local], 2000);
  assert.equal(rebasedV10.settings?.calendarId, 'cal-live-1');
  assert.equal(rebasedV10.settings?.timeZone, 'Europe/Moscow');
});

test('SnapshotCodec v13 stores separated color and badge deterministically and normalizes hex/none badges', () => {
  const snap: DomainSnapshot = {
    habits: [
      {
        id: 'h-run',
        name: 'Run',
        color: '#3b82f6',
        badge: { kind: 'icon', id: 'run' },
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20700,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'h-water',
        name: 'Water',
        color: '#06b6d4',
        badge: { kind: 'emoji', value: '💧' },
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20700,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'h-read',
        name: 'Read',
        color: '#10b981',
        badge: { kind: 'none' },
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20700,
        archivedAt: null,
        createdAt: 100,
        updatedAt: 200,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
  };

  const bytes = packSnapshot(snap);
  assert.equal(bytes[4], 13);

  const unpacked = unpackSnapshot(bytes);
  const byName = new Map(unpacked.habits.map((h) => [h.name, h]));
  assert.equal(byName.get('Run')?.color, '#3B82F6');
  assert.deepEqual(byName.get('Run')?.badge, { kind: 'icon', id: 'run' });
  assert.equal(byName.get('Water')?.color, '#06B6D4');
  assert.deepEqual(byName.get('Water')?.badge, { kind: 'emoji', value: '💧' });
  assert.equal(byName.get('Read')?.color, '#10B981');
  assert.equal('badge' in (byName.get('Read') ?? {}), false);
  assert.equal(bytesEqual(bytes, packSnapshot(unpacked)), true);
});

test('SnapshotCodec unpacks legacy v13 snapshots containing deprecated bit-2 taskReminderSlotId cleanly', () => {
  const stringTable = new StringTable();
  const tzIdx = stringTable.intern('Europe/Berlin');
  const legacySlotIdx = stringTable.intern('slot-legacy-task');
  const calIdIdx = stringTable.intern('cal-legacy');

  const body = new SnapshotBytes(128);
  body.writeUint8(0x48);
  body.writeUint8(0x42);
  body.writeUint8(0x54);
  body.writeUint8(0x31);
  body.writeUint8(13);
  stringTable.writeTo(body);
  body.writeVarUint(0); // habits
  body.writeVarUint(0); // notes
  body.writeVarUint(0); // tasks
  body.writeVarUint(0); // reminderSlots
  body.writeUint8(1); // hasSettings
  body.writeVarUint(tzIdx);
  body.writeFloat64(5000);
  body.writeUint8(1 | 2 | 4); // calendarEnabled + legacy taskReminderSlotId + calendarId
  body.writeVarUint(legacySlotIdx);
  body.writeUint8(5); // horizonDays
  body.writeVarUint(calIdIdx);
  body.writeFloat64(6000);

  const payload = body.toUint8Array();
  const checksum = SnapshotBytes.computeChecksum(payload);
  const full = new SnapshotBytes(payload.byteLength + 4);
  full.writeBytes(payload);
  full.writeUint32BE(checksum);

  const decoded = unpackSnapshot(full.toUint8Array());
  assert.deepEqual(decoded.settings, {
    timeZone: 'Europe/Berlin',
    timeZoneUpdatedAt: 5000,
    horizonDays: 5,
    calendarEnabled: true,
    calendarId: 'cal-legacy',
    calendarTimeZone: null,
    remindersUpdatedAt: 6000,
  });
});

test('SnapshotCodec unpacks frozen v13 binary snapshot fixture cleanly', () => {
  // Hand-assembled frozen v13 payload (version byte = 13) representing a minimal valid v13 archive
  // with 1 habit, 1 check-in, 1 note, 1 task, 1 reminder slot, and settings.
  const stringTable = new StringTable();
  const hId = stringTable.intern('h-v13');
  const hName = stringTable.intern('Read');
  const hColor = stringTable.intern('#3B82F6');
  const hBadge = stringTable.intern('book');
  const hUnit = stringTable.intern('pages');
  const sId = stringTable.intern('slot-13');
  const sLabel = stringTable.intern('Evening');
  const sTime = stringTable.intern('20:30');
  const nText = stringTable.intern('Focused');
  const tId = stringTable.intern('t-v13');
  const tTitle = stringTable.intern('Review');
  const tNote = stringTable.intern('Notes');
  const tzIdx = stringTable.intern('UTC');

  const body = new SnapshotBytes(256);
  body.writeUint8(0x48);
  body.writeUint8(0x42);
  body.writeUint8(0x54);
  body.writeUint8(0x31);
  body.writeUint8(13); // v13
  stringTable.writeTo(body);

  // 1 habit
  body.writeVarUint(1);
  body.writeVarUint(hId);
  body.writeVarUint(hName);
  body.writeVarUint(hColor);
  body.writeUint8(1); // icon badge
  body.writeVarUint(hBadge);
  body.writeUint8(0x7f); // weekdays
  body.writeUint8(0); // weeklyTarget null
  body.writeVarInt(20_000); // startDay
  body.writeUint8(0); // archivedAt null
  body.writeFloat64(1000); // createdAt
  body.writeFloat64(2000); // updatedAt
  body.writeVarUint(0); // scheduleHistory omitted
  body.writeVarUint(2000); // dailyTarget = 20.00
  body.writeVarUint(hUnit);
  body.writeVarUint(1); // reminderSlotIds count
  body.writeVarUint(sId);
  // 1 checkin
  body.writeVarUint(1);
  body.writeVarInt(0); // minOffsetFromStart
  body.writeVarUint(1); // spanDays
  body.writeBytes(new Uint8Array([1])); // bitmask: done=true
  body.writeVarUint(0); // dayOffset
  body.writeVarInt(500); // updatedAtDelta
  body.writeUint8(1); // hasValues
  body.writeVarUint(2500); // value = 25.00

  // 1 note
  body.writeVarUint(1);
  body.writeVarUint(hId);
  body.writeVarInt(20_000);
  body.writeVarUint(nText);
  body.writeFloat64(1600);

  // 1 task
  body.writeVarUint(1);
  body.writeVarUint(tId);
  body.writeVarUint(tTitle);
  body.writeVarUint(tNote);
  body.writeUint8(1);
  body.writeVarInt(20_001);
  body.writeUint8(0); // done
  body.writeUint8(0); // deletedAt
  body.writeUint8(0); // completedDay
  body.writeUint8(0); // repeatable
  body.writeUint8(0); // status 'open'
  body.writeFloat64(1100);
  body.writeFloat64(1200);
  body.writeVarUint(1);
  body.writeVarUint(sId);

  // 1 reminderSlot
  body.writeVarUint(1);
  body.writeVarUint(sId);
  body.writeVarUint(sLabel);
  body.writeVarUint(sTime);
  body.writeUint8(0);
  body.writeFloat64(900);
  body.writeFloat64(950);

  // settings
  body.writeUint8(1);
  body.writeVarUint(tzIdx);
  body.writeFloat64(3000);
  body.writeUint8(0);
  body.writeUint8(3);
  body.writeFloat64(3100);

  const payload = body.toUint8Array();
  const full = new SnapshotBytes(payload.byteLength + 4);
  full.writeBytes(payload);
  full.writeUint32BE(SnapshotBytes.computeChecksum(payload));

  const decoded = unpackSnapshot(full.toUint8Array());
  assert.equal(decoded.habits.length, 1);
  assert.equal(decoded.habits[0].name, 'Read');
  assert.equal(decoded.habits[0].dailyTarget, 20);
  assert.equal(decoded.habits[0].unit, 'pages');
  assert.deepEqual(decoded.habits[0].badge, { kind: 'icon', id: 'book' });
  assert.deepEqual(decoded.habits[0].reminderSlotIds, ['slot-13']);
  assert.equal(decoded.checkins[0].value, 25);
  assert.equal(decoded.notes[0].text, 'Focused');
  assert.equal(decoded.tasks[0].title, 'Review');
  assert.deepEqual(decoded.tasks[0].reminderSlotIds, ['slot-13']);
  assert.equal(decoded.reminderSlots?.[0].time, '20:30');
  assert.equal(decoded.settings?.horizonDays, 3);
});
