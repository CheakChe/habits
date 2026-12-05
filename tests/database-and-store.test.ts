import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { SessionManager } from '../src/auth/session-manager';
import { HabitDatabase } from '../src/db/habit-database';
import { CalendarReminderService, CalendarSyncPlan } from '../src/sync/calendar-reminder-service';
import {
  ConcurrentSyncError,
  DriveSyncService,
  SyncPreparationResult,
} from '../src/sync/drive-sync-service';
import { packSnapshot, unpackSnapshot } from '../src/sync/snapshot-codec';
import { mergeSnapshots } from '../src/sync/snapshot-merger';
import { DomainSnapshot } from '../src/types/domain';
import { TrackerStore } from '../src/store/tracker-store';
import { AuthError } from '../src/utils/helpers';
import { ReminderPlanner, ReminderPreferences } from '../src/utils/reminder-planner';
import {
  getProfilerSnapshot,
  isProfilerEnabled,
  recordProfilerMetric,
  resetProfiler,
  setProfilerEnabled,
} from '../src/utils/profiler';
import {
  OPEN_TASK_BUCKETS,
  filterTasksByStatuses,
  normalizeStatusFilterSelection,
} from '../src/utils/today-board';
import { FakeIndexedDBFactory } from './helpers/fake-indexeddb';

function installTestGlobals() {
  const prevIndexedDB = globalThis.indexedDB;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevWindow = (globalThis as Record<string, unknown>).window;

  const fakeDb = new FakeIndexedDBFactory();
  const storageMap = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storageMap.set(k, v);
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
    clear: () => {
      storageMap.clear();
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    value: fakeDb,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
    configurable: true,
    writable: true,
  });

  const restore = () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: prevIndexedDB,
      configurable: true,
      writable: true,
    });
    if (prevLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevLocalStorage,
        configurable: true,
        writable: true,
      });
    }
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  };

  return { fakeDb, storageMap, restore };
}

test('HabitDatabase manages habits, checkins, notes, tasks, monotonic timestamps, and replaceSnapshot', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();

  // Habits CRUD + trimming + weekday masking + archive/unarchive
  const h1 = await db.createHabit({
    name: '  Morning Run  ',
    color: '#3B82F6',
    weekdays: 0xff, // should mask to 0x7f
    startDay: 20770,
  });
  assert.match(h1.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  assert.equal(h1.name, 'Morning Run');
  assert.equal(h1.weekdays, 0x7f);
  assert.equal(h1.weeklyTarget, null);
  assert.equal(h1.archivedAt, null);

  const h1Updated = await db.updateHabit(h1.id, {
    name: '  Evening Run  ',
    weekdays: 0b0000101,
    weeklyTarget: 3,
  });
  assert.equal(h1Updated.name, 'Evening Run');
  assert.equal(h1Updated.weekdays, 0b0000101);
  assert.equal(h1Updated.weeklyTarget, 3);
  assert.ok(h1Updated.updatedAt > h1.updatedAt);

  const h1Archived = await db.setHabitArchived(h1.id, true);
  assert.notEqual(h1Archived.archivedAt, null);
  assert.ok(h1Archived.updatedAt > h1Updated.updatedAt);

  const h1Unarchived = await db.setHabitArchived(h1.id, false);
  assert.equal(h1Unarchived.archivedAt, null);

  await assert.rejects(() => db.updateHabit('missing-habit', { name: 'Nope' }), /not found/);
  await assert.rejects(() => db.setHabitArchived('missing-habit', true), /not found/);

  // Composite-key checkins & notes
  const c1 = await db.upsertCheckin(h1.id, 20770, true);
  const c2 = await db.upsertCheckin(h1.id, 20770, false);
  assert.equal(c2.done, false);
  assert.ok(c2.updatedAt > c1.updatedAt);

  const n1 = await db.upsertNote(h1.id, 20770, '  5km pace  ');
  assert.equal(n1.text, '5km pace');
  const n2 = await db.upsertNote(h1.id, 20770, '6km pace');
  assert.ok(n2.updatedAt > n1.updatedAt);

  // Tasks CRUD + completedDay preservation on edit + soft-delete tombstone
  const t1 = await db.createTask({ title: '  Buy milk ', note: ' 2% ', dueDay: 20770 });
  assert.equal(t1.title, 'Buy milk');
  assert.equal(t1.note, '2%');
  assert.equal(t1.done, false);
  assert.equal(t1.completedDay, null);
  assert.equal(t1.deletedAt, null);

  const t1Done = await db.updateTask(t1.id, { done: true, completedDay: 20765 });
  assert.equal(t1Done.done, true);
  assert.equal(t1Done.completedDay, 20765);
  assert.ok(t1Done.updatedAt > t1.updatedAt);

  // Editing title/note on an already-completed task MUST preserve original completedDay
  const t1Edited = await db.updateTask(t1.id, { title: 'Buy oat milk', note: 'Updated note' });
  assert.equal(t1Edited.completedDay, 20765);
  assert.ok(t1Edited.updatedAt > t1Done.updatedAt);

  // Re-opening clears completedDay, completing again sets today
  const t1Reopened = await db.updateTask(t1.id, { done: false });
  assert.equal(t1Reopened.status, 'open');
  assert.equal(t1Reopened.completedDay, null);
  const t1DoneAgain = await db.updateTask(t1.id, { done: true });
  assert.equal(t1DoneAgain.status, 'done');
  assert.notEqual(t1DoneAgain.completedDay, null);

  // Transitioning to not_done and archived keeps done=false & completedDay=null
  const t1NotDone = await db.updateTask(t1.id, { status: 'not_done' });
  assert.equal(t1NotDone.status, 'not_done');
  assert.equal(t1NotDone.done, false);
  assert.equal(t1NotDone.completedDay, null);

  const t1Archived = await db.updateTask(t1.id, { status: 'archived' });
  assert.equal(t1Archived.status, 'archived');
  assert.equal(t1Archived.done, false);
  assert.equal(t1Archived.completedDay, null);

  await db.deleteTask(t1.id);
  await db.deleteTask('missing-task'); // missing id is a safe no-op
  await assert.rejects(() => db.updateTask('missing-task', { done: true }), /not found/);

  const snapshot = await db.getAllSnapshot();
  assert.equal(snapshot.habits.length, 1);
  assert.equal(snapshot.checkins.length, 1);
  assert.equal(snapshot.notes.length, 1);
  assert.equal(snapshot.tasks.length, 1);
  assert.notEqual(snapshot.tasks[0].deletedAt, null);

  // replaceSnapshot clears existing stores and writes new snapshot cleanly
  const replacement: DomainSnapshot = {
    habits: [
      {
        id: 'h-10',
        name: 'Replaced Habit',
        color: '#22C55E',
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
  await db.replaceSnapshot(replacement);
  assert.deepEqual(await db.getAllSnapshot(), replacement);
});

test('SessionManager remembers mode in localStorage and fails cleanly when Google OAuth is unconfigured', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const session = new SessionManager();
  assert.equal(session.getRememberedMode(), null);

  session.chooseGuest();
  assert.equal(session.getRememberedMode(), 'guest');
  assert.equal(session.hasAccessToken(), false);
  assert.equal(session.getAccessToken(), null);

  session.setRememberedMode('google');
  assert.equal(new SessionManager().getRememberedMode(), 'google');

  await session.clearSessionAndReturnToEntry();
  assert.equal(session.getRememberedMode(), null);

  await assert.rejects(() => session.signInWithGoogle(), /not configured/i);
});

test('TrackerStore executes Guest CRUD lifecycle, backup export/import, and Drive sync conflict recovery', async () => {
  const env = installTestGlobals();
  const store = new TrackerStore();

  try {
    store.init();
    store.auth.selectGuest();
    assert.equal(store.auth.mode(), 'guest');

    // Wait a microtask for reloadFromDb
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(store.domain.dbReady(), true);

    // Default timezone is UTC and setTimeZone persists to localStorage
    assert.equal(store.filters.timeZone(), 'UTC');
    store.filters.setTimeZone('America/New_York');
    assert.equal(store.filters.timeZone(), 'America/New_York');
    assert.equal(env.storageMap.get('habits.timezone'), 'America/New_York');
    store.filters.setTimeZone('Invalid/Zone');
    assert.equal(store.filters.timeZone(), 'UTC');
    assert.equal(env.storageMap.get('habits.timezone'), 'UTC');

    // Create habit & toggle check-in & note
    store.ui.openCreateHabit();
    assert.equal(store.ui.habitModalOpen(), true);
    await store.domain.saveHabit({
      name: 'Read',
      color: '#3B82F6',
      weekdays: 127,
      startDay: store.filters.todayDay(),
    });
    store.ui.closeHabitModal();
    assert.equal(store.ui.habitModalOpen(), false);
    assert.equal(store.domain.snapshot().habits.length, 1);

    const habit = store.domain.snapshot().habits[0];
    store.ui.openEditHabit(habit);
    await store.domain.saveHabit(
      {
        name: 'Read Books',
        color: '#22C55E',
        weekdays: 127,
        startDay: habit.startDay,
      },
      habit.id
    );
    assert.equal(store.domain.snapshot().habits[0].name, 'Read Books');

    await store.domain.toggleCheckin(habit.id, store.filters.todayDay(), true);
    await store.domain.saveNote(habit.id, store.filters.todayDay(), 'Good session');
    await store.domain.toggleArchiveHabit(store.domain.snapshot().habits[0]);
    assert.notEqual(store.domain.snapshot().habits[0].archivedAt, null);

    // Task operations via TrackerStore
    await store.domain.quickAddTask('Quick task', store.filters.todayDay());
    assert.equal(store.domain.snapshot().tasks.length, 1);
    await store.domain.toggleTaskDone(store.domain.snapshot().tasks[0]);
    assert.equal(store.domain.snapshot().tasks[0].done, true);
    assert.equal(store.domain.snapshot().tasks[0].completedDay, store.filters.todayDay());
    await store.domain.deleteTask(store.domain.snapshot().tasks[0].id);
    assert.notEqual(store.domain.snapshot().tasks[0].deletedAt, null);

    // Export backup & import another snapshot into guest workspace
    const exported = await store.domain.exportBackup();
    assert.match(exported.filename, /^habits-backup-\d{4}-\d{2}-\d{2}\.bin$/);
    const unpackedExport = unpackSnapshot(exported.bytes);
    assert.equal(unpackedExport.habits.length, 1);

    const extraBackupBytes = packSnapshot({
      habits: [],
      checkins: [],
      notes: [],
      tasks: [
        {
          id: 't-50',
          title: 'Imported Task',
          note: 'From backup',
          dueDay: store.filters.todayDay(),
          done: false,
          status: 'open',
          completedDay: null,
          repeatable: false,
          deletedAt: null,
          createdAt: 900,
          updatedAt: 900,
        },
      ],
    });
    await store.domain.importBackup(extraBackupBytes);
    assert.equal(store.domain.snapshot().tasks.length, 2);
    assert.ok(store.domain.snapshot().tasks.some((task) => task.title === 'Imported Task'));

    // Simulate Google mode sync + ConcurrentSyncError re-merge flow via DI
    const remoteOnlyHabit: DomainSnapshot = {
      habits: [
        {
          id: 'h-remote-2',
          name: 'Remote Stretch',
          color: '#A855F7',
          weekdays: 127,
          weeklyTarget: null,
          startDay: store.filters.todayDay(),
          archivedAt: null,
          createdAt: 500,
          updatedAt: 500,
        },
      ],
      checkins: [],
      notes: [],
      tasks: [],
    };

    const mergedSnap: DomainSnapshot = {
      habits: [...store.domain.snapshot().habits, ...remoteOnlyHabit.habits],
      checkins: store.domain.snapshot().checkins,
      notes: store.domain.snapshot().notes,
      tasks: store.domain.snapshot().tasks,
    };

    const mergedPrep: SyncPreparationResult = {
      status: 'needs-upload-confirm',
      mergedSnapshot: mergedSnap,
      mergedBytes: packSnapshot(mergedSnap),
      remoteFileId: 'remote-1',
      remoteVersion: '2',
      remoteModifiedTime: '2026-11-20T12:10:00Z',
      localChanged: true,
      summary: {
        habitsCount: mergedSnap.habits.length,
        checkinsCount: mergedSnap.checkins.length,
        notesCount: mergedSnap.notes.length,
        tasksCount: 1,
        byteSize: 100,
      },
    };

    let prepareCalls = 0;
    const fakeSession = {
      getRememberedMode: () => null,
      hasAccessToken: () => true,
      getAccessToken: () => 'fake-token',
      getTokenExpiresAt: () => 0,
      getAccountEmail: () => 'tester@example.com',
      subscribeAuthChanges: () => () => {},
      preloadGisScript: () => Promise.resolve(),
      signInWithGoogle: () => Promise.resolve('fake-token'),
    } as unknown as SessionManager;
    const fakeDriveSync = {
      resetUploadCache: () => {},
      isRemoteUnchanged: () => Promise.resolve(false),
      prepareSync: () => {
        prepareCalls += 1;
        return Promise.resolve(
          prepareCalls === 1
            ? mergedPrep
            : { ...mergedPrep, status: 'up-to-date', localChanged: false }
        );
      },
      confirmAndUpload: () => Promise.reject(new ConcurrentSyncError('Updated concurrently')),
      listRevisions: () =>
        Promise.resolve({
          fileId: 'remote-1',
          revisions: [
            { id: 'rev-2', modifiedTime: '2026-11-20T12:10:00Z', size: 120 },
            { id: 'rev-1', modifiedTime: '2026-11-19T12:10:00Z', size: 90 },
          ],
        }),
      inspectRevision: (_m: unknown, _t: unknown, fileId: string, revisionId: string) =>
        Promise.resolve({
          fileId,
          revisionId,
          snapshot: remoteOnlyHabit,
          bytes: packSnapshot(remoteOnlyHabit),
          summary: {
            habitsCount: 1,
            checkinsCount: 0,
            notesCount: 0,
            tasksCount: 0,
            byteSize: 90,
          },
        }),
      restoreRevision: (_m: unknown, _t: unknown, fileId: string, revisionId: string) =>
        Promise.resolve({
          fileId,
          revisionId,
          restoredSnapshot: remoteOnlyHabit,
          restoredBytes: packSnapshot(remoteOnlyHabit),
          summary: {
            habitsCount: 1,
            checkinsCount: 0,
            notesCount: 0,
            tasksCount: 0,
            byteSize: 90,
          },
        }),
    } as unknown as DriveSyncService;

    store.dispose();
    const googleStore = new TrackerStore({
      session: fakeSession,
      driveSync: fakeDriveSync,
    });
    try {
      googleStore.init();
      googleStore.drive.setAutoSyncEnabled(false);
      await new Promise((r) => setTimeout(r, 15));
      await googleStore.auth.selectGoogle();
      assert.equal(googleStore.auth.mode(), 'google');

      await googleStore.drive.startDriveSync();
      assert.notEqual(googleStore.drive.pendingSync(), null);
      assert.equal(googleStore.domain.snapshot().habits.length, 2);

      await googleStore.drive.confirmUploadSync();
      assert.equal(googleStore.drive.pendingSync(), null);
      assert.equal(googleStore.ui.banner()?.kind, 'success');
      assert.match(googleStore.ui.banner()?.text ?? '', /Merged remote changes/i);

      await googleStore.drive.openDriveRevisions();
      assert.equal(googleStore.drive.revisionsModalOpen(), true);
      assert.equal(googleStore.drive.revisions().length, 2);

      await googleStore.drive.inspectDriveRevision('rev-1');
      assert.equal(googleStore.drive.inspectedRevision()?.revisionId, 'rev-1');

      await googleStore.drive.restoreDriveRevision('rev-1');
      assert.equal(googleStore.drive.revisionsModalOpen(), false);
      assert.equal(googleStore.domain.snapshot().habits.length, 1);
      assert.equal(googleStore.domain.snapshot().habits[0].name, 'Remote Stretch');
      assert.match(googleStore.ui.banner()?.text ?? '', /Restored Drive version/i);
    } finally {
      googleStore.dispose();
    }
  } finally {
    store.dispose();
    env.restore();
  }
});

test('TrackerStore handles repeatable tasks, dateless goal scheduling, and UI state persistence', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    // 1. Persisted Today Goals collapse state
    assert.equal(store.filters.todayGoalsExpanded(), true);
    store.filters.toggleTodayGoalsExpanded();
    assert.equal(store.filters.todayGoalsExpanded(), false);
    assert.equal(env.storageMap.get('habits.todayGoalsExpanded'), 'false');

    // 2. Persisted History Date Range (preset & custom)
    assert.equal(store.filters.historyRangePreset(), 'last_30');
    store.filters.setHistoryRangePreset('prev_month');
    assert.equal(store.filters.historyRangePreset(), 'prev_month');
    const customStart = store.filters.todayDay() - 10;
    const customEnd = store.filters.todayDay() - 2;
    store.filters.setHistoryCustomRange(customStart, customEnd);
    assert.equal(store.filters.historyRangePreset(), 'custom');
    assert.equal(store.filters.historyCustomStartDay(), customStart);
    assert.equal(store.filters.historyCustomEndDay(), customEnd);

    // Re-instantiating TrackerStore reads persisted states back from localStorage
    const store2 = new TrackerStore();
    try {
      assert.equal(store2.filters.todayGoalsExpanded(), false);
      assert.equal(store2.filters.historyRangePreset(), 'custom');
      assert.equal(store2.filters.historyCustomStartDay(), customStart);
      assert.equal(store2.filters.historyCustomEndDay(), customEnd);
    } finally {
      store2.dispose();
    }

    // 3. Dateless goal + 1-click Schedule for Today
    store.ui.openCreateTask({ dueDay: null });
    assert.equal(store.ui.taskModalMode(), 'create');
    assert.equal(store.ui.taskDraftPrefill()?.dueDay, null);
    await store.domain.saveTask({
      title: 'Clean garage',
      note: 'Sort tools',
      dueDay: null,
      repeatable: true,
    });
    store.ui.closeTaskModal();

    const goal = store.domain.snapshot().tasks[0];
    assert.equal(goal.dueDay, null);
    assert.equal(goal.repeatable, true);

    await store.domain.scheduleTaskForDay(goal, store.filters.todayDay());
    const scheduledGoal = store.domain.snapshot().tasks[0];
    assert.equal(scheduledGoal.dueDay, store.filters.todayDay());

    // 4. Completing repeatable task returns result for Schedule Next Occurrence modal
    const scheduledToggle = await store.domain.toggleTaskDone(scheduledGoal);
    assert.equal(store.domain.snapshot().tasks[0].done, true);
    assert.equal(scheduledToggle.markedDone, true);
    store.ui.openNextTaskOccurrence(scheduledToggle.savedTask, store.filters.todayDay());
    assert.equal(store.ui.taskModalOpen(), true);
    assert.equal(store.ui.taskModalMode(), 'next');
    assert.deepEqual(store.ui.taskDraftPrefill(), {
      title: 'Clean garage',
      note: 'Sort tools',
      dueDay: store.filters.todayDay() + 1,
      repeatable: true,
    });

    // Saving next occurrence creates a second open repeatable task
    await store.domain.saveTask({
      title: 'Clean garage',
      note: 'Sort tools',
      dueDay: null,
      repeatable: true,
    });
    store.ui.closeTaskModal();
    assert.equal(store.domain.snapshot().tasks.length, 2);
    assert.equal(store.domain.snapshot().tasks[1].done, false);
    assert.equal(store.domain.snapshot().tasks[1].dueDay, null);
    assert.equal(store.domain.snapshot().tasks[1].repeatable, true);

    // Completing a dateless repeatable task suggests dueDay: null
    const datelessToggle = await store.domain.toggleTaskDone(store.domain.snapshot().tasks[1]);
    store.ui.openNextTaskOccurrence(datelessToggle.savedTask, store.filters.todayDay());
    assert.equal(store.ui.taskModalMode(), 'next');
    assert.equal(store.ui.taskDraftPrefill()?.dueDay, null);
    store.ui.closeTaskModal();

    // 5. Updating task status to not_done and archived through edit flow
    const secondTask = store.domain.snapshot().tasks[1];
    store.ui.openEditTask(secondTask);
    await store.domain.saveTask(
      {
        title: secondTask.title,
        note: 'Did not make it',
        dueDay: secondTask.dueDay,
        repeatable: secondTask.repeatable,
        status: 'not_done',
      },
      secondTask.id
    );
    store.ui.closeTaskModal();
    assert.equal(store.domain.snapshot().tasks[1].status, 'not_done');
    assert.equal(store.domain.snapshot().tasks[1].done, false);
    assert.equal(store.domain.snapshot().tasks[1].completedDay, null);

    store.ui.openEditTask(store.domain.snapshot().tasks[1]);
    await store.domain.saveTask(
      {
        title: secondTask.title,
        note: 'No longer needed',
        dueDay: null,
        repeatable: false,
        status: 'archived',
      },
      secondTask.id
    );
    store.ui.closeTaskModal();
    assert.equal(store.domain.snapshot().tasks[1].status, 'archived');
    assert.equal(store.domain.snapshot().tasks[1].done, false);
    assert.equal(store.domain.snapshot().tasks[1].completedDay, null);
  } finally {
    store.dispose();
  }
});

test('TodayBoard filters tasks by arbitrary status combinations and normalizes status selections', () => {
  const today = 20770;
  const tasks = [
    {
      id: 't-1',
      title: 'Overdue task',
      note: '',
      dueDay: today - 2,
      done: false,
      repeatable: false,
      status: 'open' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: 't-2',
      title: 'Today task',
      note: 'important',
      dueDay: today,
      done: false,
      repeatable: false,
      status: 'open' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 200,
      updatedAt: 200,
    },
    {
      id: 't-3',
      title: 'Upcoming task',
      note: '',
      dueDay: today + 3,
      done: false,
      repeatable: false,
      status: 'open' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 300,
      updatedAt: 300,
    },
    {
      id: 't-4',
      title: 'No date goal',
      note: '',
      dueDay: null,
      done: false,
      repeatable: false,
      status: 'open' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 400,
      updatedAt: 400,
    },
    {
      id: 't-5',
      title: 'Finished task',
      note: 'important',
      dueDay: today - 1,
      done: true,
      repeatable: false,
      status: 'done' as const,
      completedDay: today,
      deletedAt: null,
      createdAt: 500,
      updatedAt: 500,
    },
    {
      id: 't-6',
      title: 'Missed task',
      note: '',
      dueDay: today - 1,
      done: false,
      repeatable: false,
      status: 'not_done' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 600,
      updatedAt: 600,
    },
    {
      id: 't-7',
      title: 'Old archived',
      note: '',
      dueDay: null,
      done: false,
      repeatable: false,
      status: 'archived' as const,
      completedDay: null,
      deletedAt: null,
      createdAt: 700,
      updatedAt: 700,
    },
    {
      id: 't-8',
      title: 'Deleted task',
      note: '',
      dueDay: today,
      done: false,
      repeatable: false,
      status: 'open' as const,
      completedDay: null,
      deletedAt: 999,
      createdAt: 800,
      updatedAt: 800,
    },
  ];

  // 'all' includes all non-deleted tasks across open + closed buckets
  assert.deepEqual(
    filterTasksByStatuses(tasks, today, 'all').map((t) => t.id),
    ['t-1', 't-2', 't-3', 't-4', 't-5', 't-6', 't-7']
  );

  // Default open buckets include overdue, today, upcoming, nodate
  assert.deepEqual(
    filterTasksByStatuses(tasks, today, OPEN_TASK_BUCKETS).map((t) => t.id),
    ['t-1', 't-2', 't-3', 't-4']
  );

  // Arbitrary combination: today + completed + not_done, filtered by search query
  assert.deepEqual(
    filterTasksByStatuses(tasks, today, ['today', 'completed', 'not_done']).map((t) => t.id),
    ['t-2', 't-5', 't-6']
  );
  assert.deepEqual(
    filterTasksByStatuses(tasks, today, ['today', 'completed', 'not_done'], 'important').map(
      (t) => t.id
    ),
    ['t-2', 't-5']
  );

  // Empty selection returns []
  assert.deepEqual(filterTasksByStatuses(tasks, today, []), []);

  // Selecting all 7 buckets normalizes to 'all'
  assert.equal(
    normalizeStatusFilterSelection([
      'overdue',
      'today',
      'upcoming',
      'nodate',
      'completed',
      'not_done',
      'archived',
    ]),
    'all'
  );
  assert.deepEqual(normalizeStatusFilterSelection(['today', 'invalid_key', 'today']), ['today']);
});

test('TrackerStore persists History multi-habit filter, Tasks multi-status filter, and Tasks sort mode', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    await store.domain.saveHabit({
      name: 'Run',
      color: '#3B82F6',
      weekdays: 127,
      startDay: store.filters.todayDay(),
    });
    await store.domain.saveHabit({
      name: 'Read',
      color: '#22C55E',
      weekdays: 127,
      startDay: store.filters.todayDay(),
    });
    await store.domain.saveHabit({
      name: 'Meditate',
      color: '#A855F7',
      weekdays: 127,
      startDay: store.filters.todayDay(),
    });

    const ids = store.domain.snapshot().habits.map((h) => h.id);
    assert.equal(store.filters.historyHabitFilter(), 'all');

    // Picking a subset persists across reloads
    store.filters.setHistoryHabitFilter([ids[0], ids[2]]);
    assert.deepEqual(store.filters.historyHabitFilter(), [ids[0], ids[2]]);

    // Selecting all habit IDs normalizes cleanly to 'all'
    store.filters.setHistoryHabitFilter([...ids]);
    assert.equal(store.filters.historyHabitFilter(), 'all');

    // Persist multi-habit subset + multi-status tasks filter + tasks sort mode
    store.filters.setHistoryHabitFilter([ids[0], ids[1]]);
    store.filters.setTasksStatusFilter(['today', 'completed', 'archived']);
    store.filters.setTasksSortMode('due_desc');

    const restored = new TrackerStore();
    try {
      restored.init();
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(restored.filters.historyHabitFilter(), [ids[0], ids[1]]);
      assert.deepEqual(restored.filters.tasksStatusFilter(), ['today', 'completed', 'archived']);
      assert.equal(restored.filters.tasksSortMode(), 'due_desc');

      // Storing 'all' for tasks status filter persists cleanly
      restored.filters.setTasksStatusFilter('all');
      assert.equal(restored.filters.tasksStatusFilter(), 'all');
      const restoredAll = new TrackerStore();
      try {
        assert.equal(restoredAll.filters.tasksStatusFilter(), 'all');
      } finally {
        restoredAll.dispose();
      }
    } finally {
      restored.dispose();
    }
  } finally {
    store.dispose();
  }
});

test('HabitDatabase and TrackerStore persist scheduleHistory scopes, preserve on rename, deduplicate, and reset on entire history', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  const day0 = 20750;
  const h = await db.createHabit({
    name: 'Exercise',
    color: '#3B82F6',
    weekdays: 0b0011111, // Mon-Fri fixed
    weeklyTarget: null,
    startDay: day0,
  });
  assert.equal('scheduleHistory' in h, false);

  // Edit schedule 'from_day' on day0 + 10 -> creates 2-entry scheduleHistory
  const hFlex = await db.updateHabit(h.id, {
    weekdays: 0b1111111,
    weeklyTarget: 3,
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 10,
  });
  assert.equal(hFlex.weeklyTarget, 3);
  assert.equal(hFlex.weekdays, 0b1111111);
  assert.deepEqual(hFlex.scheduleHistory, [
    { fromDay: day0, weekdays: 0b0011111, weeklyTarget: null },
    { fromDay: day0 + 10, weekdays: 0b1111111, weeklyTarget: 3 },
  ]);

  // Same-day overwrite at day0 + 10 replaces that day's version
  const hSameDay = await db.updateHabit(h.id, {
    weekdays: 0b0011111,
    weeklyTarget: 4,
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 10,
  });
  assert.deepEqual(hSameDay.scheduleHistory, [
    { fromDay: day0, weekdays: 0b0011111, weeklyTarget: null },
    { fromDay: day0 + 10, weekdays: 0b0011111, weeklyTarget: 4 },
  ]);

  // Rename / change color without changing schedule -> preserves scheduleHistory!
  const hRenamed = await db.updateHabit(h.id, {
    name: 'Daily Training',
    color: '#22C55E',
    weekdays: 0b0011111,
    weeklyTarget: 4,
  });
  assert.equal(hRenamed.name, 'Daily Training');
  assert.deepEqual(hRenamed.scheduleHistory, hSameDay.scheduleHistory);

  // Reverting on same day (day0 + 10) back to baseline (Mon-Fri fixed) deduplicates and omits scheduleHistory!
  const hCollapsed = await db.updateHabit(h.id, {
    weekdays: 0b0011111,
    weeklyTarget: null,
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 10,
  });
  assert.equal('scheduleHistory' in hCollapsed, false);

  // Create new history, advance startDay past transition -> clamps & omits scheduleHistory
  await db.updateHabit(h.id, {
    weekdays: 0b1111111,
    weeklyTarget: 5,
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 10,
  });
  const hClamped = await db.updateHabit(h.id, {
    startDay: day0 + 12,
    weekdays: 0b1111111,
    weeklyTarget: 5,
  });
  assert.equal('scheduleHistory' in hClamped, false);
  assert.equal(hClamped.weeklyTarget, 5);

  // TrackerStore forwards scheduleApplyScope & scheduleEffectiveFromDay and resets cleanly on 'all'
  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    const start = store.filters.todayDay() - 14;
    await store.domain.saveHabit({
      name: 'Read',
      color: '#A855F7',
      weekdays: 0b1111111,
      weeklyTarget: null,
      startDay: start,
    });
    const created = store.domain.snapshot().habits.find((x) => x.name === 'Read')!;
    store.ui.openEditHabit(created);
    await store.domain.saveHabit(
      {
        name: 'Read',
        color: '#A855F7',
        weekdays: 0b1111111,
        weeklyTarget: 4,
        startDay: start,
        scheduleApplyScope: 'from_day',
        scheduleEffectiveFromDay: store.filters.todayDay(),
      },
      created.id
    );
    const versioned = store.domain.snapshot().habits.find((x) => x.id === created.id)!;
    assert.equal(versioned.scheduleHistory?.length, 2);

    store.ui.openEditHabit(versioned);
    await store.domain.saveHabit(
      {
        name: 'Read',
        color: '#A855F7',
        weekdays: 0b0010101,
        weeklyTarget: null,
        startDay: start,
        scheduleApplyScope: 'all',
      },
      created.id
    );
    const resetHabit = store.domain.snapshot().habits.find((x) => x.id === created.id)!;
    assert.equal('scheduleHistory' in resetHabit, false);
    assert.equal(resetHabit.weekdays, 0b0010101);
    assert.equal(resetHabit.weeklyTarget, null);
  } finally {
    store.dispose();
  }
});

test('HabitDatabase and TrackerStore support measured habits, stepped dailyTarget scopes, and +1/+5/manual logging', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  const day0 = 20740;

  // Create measured habit: 15 min/day
  const h = await db.createHabit({
    name: 'Focus',
    color: '#3B82F6',
    weekdays: 0b1111111,
    weeklyTarget: null,
    dailyTarget: 15,
    unit: ' min ',
    startDay: day0,
  });
  assert.equal(h.dailyTarget, 15);
  assert.equal(h.unit, 'min');
  assert.equal('scheduleHistory' in h, false);

  // Step up dailyTarget 15 -> 30 from day0 + 10 using 'from_day'
  const stepped = await db.updateHabit(h.id, {
    weekdays: 0b1111111,
    weeklyTarget: null,
    dailyTarget: 30,
    unit: 'min',
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 10,
  });
  assert.equal(stepped.dailyTarget, 30);
  assert.equal(stepped.unit, 'min');
  assert.deepEqual(stepped.scheduleHistory, [
    { fromDay: day0, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 15 },
    { fromDay: day0 + 10, weekdays: 0b1111111, weeklyTarget: null, dailyTarget: 30 },
  ]);

  // Switch back to check-off from day0 + 20 using 'from_day' -> keeps unit for earlier measured segments!
  const revertedPartial = await db.updateHabit(h.id, {
    weekdays: 0b1111111,
    weeklyTarget: null,
    dailyTarget: null,
    unit: null,
    scheduleApplyScope: 'from_day',
    scheduleEffectiveFromDay: day0 + 20,
  });
  assert.equal('dailyTarget' in revertedPartial, false);
  assert.equal(revertedPartial.unit, 'min');
  assert.equal(revertedPartial.scheduleHistory?.length, 3);

  // Switch to check-off for 'all' -> strips dailyTarget, unit, and scheduleHistory
  const revertedAll = await db.updateHabit(h.id, {
    weekdays: 0b1111111,
    weeklyTarget: null,
    dailyTarget: null,
    unit: null,
    scheduleApplyScope: 'all',
  });
  assert.equal('dailyTarget' in revertedAll, false);
  assert.equal('unit' in revertedAll, false);
  assert.equal('scheduleHistory' in revertedAll, false);

  // Direct db.upsertCheckin stores and strips numeric value cleanly
  await db.upsertCheckin(h.id, day0, false, 12.5);
  let snap = await db.getAllSnapshot();
  assert.equal(snap.checkins[0].value, 12.5);
  assert.equal(snap.checkins[0].done, false);

  await db.upsertCheckin(h.id, day0, false, 0);
  snap = await db.getAllSnapshot();
  assert.equal('value' in snap.checkins[0], false);

  // TrackerStore quick-logging and toggle behavior
  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    const today = store.filters.todayDay();
    await store.domain.saveHabit({
      name: 'Meditation',
      color: '#22C55E',
      weekdays: 0b1111111,
      weeklyTarget: null,
      dailyTarget: 15,
      unit: 'min',
      startDay: today - 10,
    });
    const med = store.domain.snapshot().habits.find((x) => x.name === 'Meditation')!;

    // +5, +5, +1 => 11/15 (partial, done === false)
    await store.domain.incrementCheckinValue(med.id, today, 5);
    await store.domain.incrementCheckinValue(med.id, today, 5);
    await store.domain.incrementCheckinValue(med.id, today, 1);
    let c = store.domain
      .snapshot()
      .checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.value, 11);
    assert.equal(c.done, false);

    // +5 => 16 >= 15 => done === true
    await store.domain.incrementCheckinValue(med.id, today, 5);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.value, 16);
    assert.equal(c.done, true);

    // toggleCheckin(false) resets to 0 & done === false
    await store.domain.toggleCheckin(med.id, today, false);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.done, false);
    assert.equal('value' in c, false);

    // toggleCheckin(true) from 0 completes full active dailyTarget (15)
    await store.domain.toggleCheckin(med.id, today, true);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.done, true);
    assert.equal(c.value, 15);

    // Bump today's target to 30 from today
    store.ui.openEditHabit(med);
    await store.domain.saveHabit(
      {
        name: 'Meditation',
        color: '#22C55E',
        weekdays: 0b1111111,
        weeklyTarget: null,
        dailyTarget: 30,
        unit: 'min',
        startDay: today - 10,
        scheduleApplyScope: 'from_day',
        scheduleEffectiveFromDay: today,
      },
      med.id
    );

    // toggleCheckin(true) when value (15) < new active target (30) fills up to 30!
    await store.domain.toggleCheckin(med.id, today, true);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.done, true);
    assert.equal(c.value, 30);

    // Manual entry below/above target
    await store.domain.setCheckinValue(med.id, today, 22.5);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.value, 22.5);
    assert.equal(c.done, false);

    await store.domain.setCheckinValue(med.id, today, 30);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.value, 30);
    assert.equal(c.done, true);

    // Rapid unawaited calls serialize cleanly without losing updates
    await Promise.all([
      store.domain.setCheckinValue(med.id, today, 10),
      store.domain.incrementCheckinValue(med.id, today, 5),
      store.domain.incrementCheckinValue(med.id, today, 1),
    ]);
    c = store.domain.snapshot().checkins.find((x) => x.habitId === med.id && x.dayIndex === today)!;
    assert.equal(c.value, 16);
    assert.equal(c.done, false);
  } finally {
    store.dispose();
  }
});

test('HabitDatabase and TrackerStore manage reminderSlots CRUD, habit reminderSlotIds, and deletion cleanup', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();

  // Default habit has no reminderSlotIds
  const hDefault = await db.createHabit({
    name: 'No Reminder By Default',
    color: '#3B82F6',
    weekdays: 127,
    startDay: 20770,
  });
  assert.equal('reminderSlotIds' in hDefault, false);

  // Create slots & assign them explicitly to a habit
  const morning = await db.createReminderSlot({ label: '  Morning ', time: '8:05' });
  assert.equal(morning.label, 'Morning');
  assert.equal(morning.time, '08:05');
  assert.equal(morning.deletedAt, null);

  const evening = await db.createReminderSlot({ label: 'Evening', time: '21:00' });

  const hWithSlots = await db.createHabit({
    name: 'Vitamins',
    color: '#22C55E',
    weekdays: 127,
    startDay: 20770,
    reminderSlotIds: [morning.id, evening.id, morning.id],
  });
  assert.deepEqual(hWithSlots.reminderSlotIds, [morning.id, evening.id].sort());

  const updatedMorning = await db.updateReminderSlot(morning.id, {
    label: 'Early Morning',
    time: '7:30',
  });
  assert.equal(updatedMorning.label, 'Early Morning');
  assert.equal(updatedMorning.time, '07:30');
  assert.ok(updatedMorning.updatedAt >= morning.updatedAt);

  // Deleting a slot tombstones it and strips its id from affected habits atomically
  await db.deleteReminderSlot(morning.id);
  const dbSnap = await db.getAllSnapshot();
  const tombstone = dbSnap.reminderSlots?.find((s) => s.id === morning.id);
  assert.notEqual(tombstone?.deletedAt, null);

  const reloadedVitamins = dbSnap.habits.find((h) => h.id === hWithSlots.id)!;
  assert.deepEqual(reloadedVitamins.reminderSlotIds, [evening.id]);

  // Removing remaining slot omits reminderSlotIds from persisted Habit record
  const clearedVitamins = await db.updateHabit(hWithSlots.id, { reminderSlotIds: [] });
  assert.equal('reminderSlotIds' in clearedVitamins, false);

  // Tasks also support explicit reminderSlotIds CRUD + deletion cascade
  const tSlot = await db.createReminderSlot({ label: 'Task Slot', time: '15:00' });
  const tWithSlots = await db.createTask({
    title: 'Pay invoice',
    note: '',
    dueDay: 20770,
    reminderSlotIds: [evening.id, tSlot.id, evening.id],
  });
  assert.deepEqual(tWithSlots.reminderSlotIds, [evening.id, tSlot.id].sort());

  await db.deleteReminderSlot(tSlot.id);
  const afterTaskSlotDelete = await db.getAllSnapshot();
  const reloadedTask = afterTaskSlotDelete.tasks.find((task) => task.id === tWithSlots.id)!;
  assert.deepEqual(reloadedTask.reminderSlotIds, [evening.id]);

  const clearedTask = await db.updateTask(tWithSlots.id, { reminderSlotIds: [] });
  assert.equal('reminderSlotIds' in clearedTask, false);

  await db.replaceSnapshot({ habits: [], checkins: [], notes: [], tasks: [] });

  // TrackerStore integration: create/update/delete slots, task slots, & repeatable prefill
  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    const slotA = await store.reminders.createReminderSlot({ label: 'Work', time: '10:00' });
    const slotB = await store.reminders.createReminderSlot({ label: 'Night', time: '22:15' });
    assert.deepEqual(
      store.reminders.activeReminderSlots().map((s) => s.id),
      [slotA.id, slotB.id]
    );

    await store.domain.saveHabit({
      name: 'Stretch',
      color: '#A855F7',
      weekdays: 127,
      startDay: store.filters.todayDay(),
      reminderSlotIds: [slotA.id, slotB.id],
    });
    const stretch = store.domain.snapshot().habits.find((h) => h.name === 'Stretch')!;
    assert.deepEqual(stretch.reminderSlotIds, [slotA.id, slotB.id].sort());

    store.ui.openCreateTask();
    await store.domain.saveTask({
      title: 'Weekly Review',
      note: '',
      dueDay: store.filters.todayDay(),
      repeatable: true,
      reminderSlotIds: [slotA.id, slotB.id],
    });
    store.ui.closeTaskModal();
    const reviewTask = store.domain
      .snapshot()
      .tasks.find((task) => task.title === 'Weekly Review')!;
    assert.deepEqual(reviewTask.reminderSlotIds, [slotA.id, slotB.id].sort());

    // Completing repeatable task with slots pre-fills reminderSlotIds for the next occurrence
    const reviewToggle = await store.domain.toggleTaskDone(reviewTask);
    store.ui.openNextTaskOccurrence(reviewToggle.savedTask, store.filters.todayDay());
    assert.deepEqual(store.ui.taskDraftPrefill()?.reminderSlotIds, [slotA.id, slotB.id].sort());
    store.ui.closeTaskModal();

    await store.reminders.updateReminderSlot(slotA.id, { label: 'Focus', time: '09:00' });
    assert.equal(
      store.reminders.activeReminderSlots().find((s) => s.id === slotA.id)?.label,
      'Focus'
    );

    // Deleting slotA removes it from activeReminderSlots and strips it from Stretch and Weekly Review
    await store.reminders.deleteReminderSlot(slotA.id);
    assert.deepEqual(
      store.reminders.activeReminderSlots().map((s) => s.id),
      [slotB.id]
    );
    assert.deepEqual(
      store.domain.snapshot().habits.find((h) => h.id === stretch.id)?.reminderSlotIds,
      [slotB.id]
    );
    assert.deepEqual(
      store.domain.snapshot().tasks.find((t) => t.id === reviewTask.id)?.reminderSlotIds,
      [slotB.id]
    );
  } finally {
    store.dispose();
  }
});

test('TrackerStore persists UI preferences, handles corrupt localStorage, caches AdvancedAnalytics, and exports/imports backups', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  // Seed corrupt / edge localStorage values before constructing TrackerStore
  env.storageMap.set('habits.timezone', 'Invalid/Zone');
  env.storageMap.set('habits.todayGoalsExpanded', 'false');
  env.storageMap.set('habits.historyRange', '{broken json');
  env.storageMap.set('habits.historySubTab', 'advanced');
  env.storageMap.set('habits.historyHabitFilter', '["h-1", "", "h-1", "   ", 2, "h-2"]');
  env.storageMap.set('habits.advancedHeatmapMode', 'tasks');
  env.storageMap.set('habits.advancedNotesFilter', 'missed');
  env.storageMap.set('habits.tasksStatusFilter', 'invalid-json');
  env.storageMap.set('habits.tasksSortMode', 'due_desc');
  env.storageMap.set('habits.todayHabitsSortMode', 'unfinished_first');
  env.storageMap.set('habits.habitsSortMode', 'bogus_mode');
  env.storageMap.set('habits.reminders', '{broken');

  const store = new TrackerStore();
  try {
    assert.equal(store.filters.timeZone(), 'UTC');
    assert.equal(store.filters.todayGoalsExpanded(), false);
    assert.equal(store.filters.historyRangePreset(), 'last_30');
    assert.equal(store.filters.historySubTab(), 'advanced');
    assert.deepEqual(store.filters.historyHabitFilter(), ['h-1', 'h-2']);
    assert.equal(store.filters.advancedHeatmapMode(), 'tasks');
    assert.equal(store.filters.advancedNotesFilter(), 'missed');
    assert.deepEqual(store.filters.tasksStatusFilter(), [...OPEN_TASK_BUCKETS]);
    assert.equal(store.filters.tasksSortMode(), 'due_desc');
    assert.equal(store.filters.todayHabitsSortMode(), 'unfinished_first');
    assert.equal(store.filters.habitsSortMode(), 'default');

    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    store.filters.setTimeZone('America/New_York');
    assert.equal(store.filters.timeZone(), 'America/New_York');
    store.filters.setTimeZone('Not/A_Zone');
    assert.equal(store.filters.timeZone(), 'UTC');

    store.filters.toggleTodayGoalsExpanded();
    assert.equal(store.filters.todayGoalsExpanded(), true);
    store.filters.setHistoryRangePreset('last_7');
    assert.equal(store.filters.historyRangePreset(), 'last_7');
    const today = store.filters.todayDay();
    store.filters.setHistoryCustomRange(today + 10, today - 5);
    assert.equal(store.filters.historyRangePreset(), 'custom');
    assert.equal(store.filters.historyCustomStartDay(), today - 5);
    assert.equal(store.filters.historyCustomEndDay(), today);

    store.filters.setHistorySubTab('charts');
    assert.equal(store.filters.historySubTab(), 'charts');
    store.filters.setAdvancedHeatmapMode('habits');
    assert.equal(store.filters.advancedHeatmapMode(), 'habits');
    store.filters.setAdvancedNotesFilter('done');
    assert.equal(store.filters.advancedNotesFilter(), 'done');
    store.filters.setTasksStatusFilter(['completed']);
    assert.deepEqual(store.filters.tasksStatusFilter(), ['completed']);
    store.filters.setTasksSortMode('title');
    assert.equal(store.filters.tasksSortMode(), 'title');
    store.filters.setTodayHabitsSortMode('name');
    assert.equal(store.filters.todayHabitsSortMode(), 'name');
    assert.equal(env.storageMap.get('habits.todayHabitsSortMode'), 'name');
    store.filters.setHabitsSortMode('rate_desc');
    assert.equal(store.filters.habitsSortMode(), 'rate_desc');
    assert.equal(env.storageMap.get('habits.habitsSortMode'), 'rate_desc');

    // Create two habits & verify historyHabitFilter normalization + reloadFromDb pruning
    await store.domain.saveHabit({
      name: 'Habit One',
      color: '#3B82F6',
      weekdays: 127,
      startDay: today - 3,
    });
    await store.domain.saveHabit({
      name: 'Habit Two',
      color: '#22C55E',
      weekdays: 127,
      startDay: today - 3,
    });
    const habits = store.domain.snapshot().habits;
    store.filters.setHistoryHabitFilter([habits[0].id, habits[1].id]);
    assert.equal(store.filters.historyHabitFilter(), 'all'); // all habits selected collapses to 'all'
    store.filters.setHistoryHabitFilter([habits[0].id, habits[0].id]);
    assert.deepEqual(store.filters.historyHabitFilter(), [habits[0].id]);

    // Backup export & import
    await store.domain.quickAddTask('Backup Task', today);
    const exported = await store.domain.exportBackup();
    assert.match(exported.filename, /\.bin$/);
    assert.ok(exported.bytes.byteLength > 0);

    const extraSnap: DomainSnapshot = {
      habits: [
        {
          id: 'h-99',
          name: 'Imported Habit',
          color: '#A855F7',
          weekdays: 127,
          weeklyTarget: null,
          startDay: today,
          archivedAt: null,
          createdAt: 9999999999999,
          updatedAt: 9999999999999,
        },
      ],
      checkins: [],
      notes: [],
      tasks: [],
    };
    const imported = await store.domain.importBackup(packSnapshot(extraSnap));
    assert.ok(store.domain.snapshot().habits.some((h) => h.name === 'Imported Habit'));
    assert.deepEqual(imported, { importedHabits: 1, importedTasks: 0 });
  } finally {
    store.dispose();
  }
});

test('TrackerStore Google mode: auth, Drive sync, ConcurrentSyncError recovery, Revisions, and Calendar reminders', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevNav = (globalThis as Record<string, unknown>).navigator;
  const docListeners = new Map<string, Array<() => void>>();
  let visibilityState = 'hidden';

  Object.defineProperty(globalThis, 'document', {
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type: string, fn: () => void) {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.set(
          type,
          (docListeners.get(type) ?? []).filter((f) => f !== fn)
        );
      },
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      setAppBadge: async () => {},
      clearAppBadge: async () => {},
    },
    configurable: true,
    writable: true,
  });
  onTestFinished(() => {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
    if (prevNav === undefined) delete (globalThis as Record<string, unknown>).navigator;
    else Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
  });

  // Mock SessionManager
  let token: string | null = null;
  let email: string | null = null;
  let expiresAt = 0;
  let signInError: Error | null = null;
  const listeners = new Set<(s: { hasToken: boolean; email: string | null }) => void>();

  const mockSession = {
    getRememberedMode: () => null,
    hasAccessToken: () => Boolean(token),
    getAccessToken: () => token,
    getTokenExpiresAt: () => expiresAt,
    getAccountEmail: () => email,
    subscribeAuthChanges(fn: (s: { hasToken: boolean; email: string | null }) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    preloadGisScript: () => Promise.resolve(),
    chooseGuest() {
      token = null;
      email = null;
      for (const fn of listeners) fn({ hasToken: false, email: null });
    },
    signInWithGoogle() {
      if (signInError) return Promise.reject(signInError);
      token = 'tok-google';
      email = 'user@example.com';
      expiresAt = Date.now() + 60_000;
      for (const fn of listeners) fn({ hasToken: true, email });
      return Promise.resolve(token);
    },
    clearAccessTokenOnly() {
      token = null;
      expiresAt = 0;
      for (const fn of listeners) fn({ hasToken: false, email });
    },
    clearSessionAndReturnToEntry() {
      token = null;
      email = null;
      expiresAt = 0;
      for (const fn of listeners) fn({ hasToken: false, email: null });
      return Promise.resolve();
    },
  } as unknown as SessionManager;

  let prepareMode: 'up-to-date' | 'needs-upload' | 'local-changed-up-to-date' | 'auth-error' =
    'up-to-date';
  let confirmMode: 'ok' | 'concurrent-merged' | 'concurrent-reprepare' | 'concurrent-fail' | 'err' =
    'ok';

  const mockDriveSync = {
    resetUploadCache() {},
    isRemoteUnchanged: () => Promise.resolve(false),
    prepareSync(_mode: unknown, _tok: unknown, local: DomainSnapshot) {
      if (prepareMode === 'auth-error') {
        return Promise.reject(new AuthError('401 Authorization expired', 'expired'));
      }
      if (prepareMode === 'local-changed-up-to-date') {
        return Promise.resolve({
          status: 'up-to-date',
          remoteFileId: 'file-1',
          remoteVersion: '1',
          remoteModifiedTime: null,
          localChanged: true,
          mergedSnapshot: local,
          mergedBytes: new Uint8Array([1, 2, 3]),
          summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 32 },
        } satisfies SyncPreparationResult);
      }
      if (prepareMode === 'up-to-date') {
        const mergedWithSettings: DomainSnapshot = {
          ...local,
          settings: {
            timeZone: 'Europe/Paris',
            timeZoneUpdatedAt: Date.now() + 1000,
            horizonDays: 7,
            calendarEnabled: true,
            calendarId: 'cal-remote-1',
            calendarTimeZone: 'Europe/Paris',
            remindersUpdatedAt: Date.now() + 1000,
          },
        };
        return Promise.resolve({
          status: 'up-to-date',
          remoteFileId: 'file-1',
          remoteVersion: '1',
          remoteModifiedTime: null,
          localChanged: true,
          mergedSnapshot: mergedWithSettings,
          mergedBytes: new Uint8Array([1, 2, 3]),
          summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 32 },
        } satisfies SyncPreparationResult);
      }
      return Promise.resolve({
        status: 'needs-upload-confirm',
        remoteFileId: 'file-1',
        remoteVersion: '1',
        remoteModifiedTime: null,
        localChanged: false,
        mergedSnapshot: local,
        mergedBytes: new Uint8Array([1, 2, 3]),
        summary: { habitsCount: 1, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 40 },
      } satisfies SyncPreparationResult);
    },
    confirmAndUpload() {
      if (confirmMode === 'concurrent-merged') {
        prepareMode = 'up-to-date';
        return Promise.reject(new ConcurrentSyncError('conflict'));
      }
      if (confirmMode === 'concurrent-reprepare') {
        prepareMode = 'needs-upload';
        return Promise.reject(new ConcurrentSyncError('conflict'));
      }
      if (confirmMode === 'concurrent-fail') {
        prepareMode = 'auth-error';
        return Promise.reject(new ConcurrentSyncError('conflict'));
      }
      if (confirmMode === 'err') {
        return Promise.reject(new AuthError('403 Forbidden permission', 'insufficient_scope'));
      }
      return Promise.resolve();
    },
    listRevisions() {
      return Promise.resolve({
        fileId: 'file-1',
        revisions: [{ id: 'rev-2', modifiedTime: '2026-11-25T00:00:00Z', size: 120 }],
      });
    },
    inspectRevision() {
      return Promise.resolve({
        revisionId: 'rev-2',
        snapshot: { habits: [], checkins: [], notes: [], tasks: [] },
        summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 32 },
      });
    },
    restoreRevision() {
      return Promise.resolve({
        restoredSnapshot: { habits: [], checkins: [], notes: [], tasks: [] },
        summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 32 },
      });
    },
  } as unknown as DriveSyncService;

  let calPlanHasMutations = false;
  let calSyncError: Error | null = null;
  const mockCalendarSync = {
    prepareSyncPlan(
      _mode: unknown,
      _tok: unknown,
      snap: DomainSnapshot,
      today: number,
      prefs: ReminderPreferences,
      tz: string
    ) {
      if (calSyncError) return Promise.reject(calSyncError);
      return Promise.resolve({
        calendarId: 'cal-remote-1',
        willCreateCalendar: false,
        willUpdateCalendarTz: false,
        duplicateCalendarIds: [],
        timeZone: tz,
        todayDay: today,
        todayCleared: false,
        targetSignature: ReminderPlanner.computeStateSignature(snap, today, prefs, tz),
        toCreate: calPlanHasMutations
          ? [
              {
                dayIndex: 20770,
                slotId: 's1',
                slotLabel: 'Morning',
                slotTime: '09:00',
                dateStr: '2026-11-25',
                summary: 'Habits',
                description: 'Desc',
                startDateTime: '2026-11-25T09:00:00',
                endDateTime: '2026-11-25T09:15:00',
                timeZone: tz,
                signature: 'sig-ev',
              },
            ]
          : [],
        toUpdate: [],
        toDelete: [],
        unchangedCount: 0,
        desiredEvents: [],
      } satisfies CalendarSyncPlan);
    },
    applySyncPlan() {
      return Promise.resolve({
        calendarId: 'cal-remote-1',
        timeZone: 'Europe/Paris',
        targetSignature: 'sig-1',
        created: 1,
        updated: 0,
        deleted: 0,
        duplicatesRemoved: 1,
      });
    },
    deleteReminderCalendar() {
      return Promise.resolve();
    },
  } as unknown as CalendarReminderService;

  const store = new TrackerStore({
    session: mockSession,
    driveSync: mockDriveSync,
    calendarSync: mockCalendarSync,
  });

  try {
    store.init();
    store.drive.setAutoSyncEnabled(false);
    await new Promise((r) => setTimeout(r, 15));

    // Visibility change triggers badge refresh
    visibilityState = 'visible';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();

    // Sign in failure -> authError
    signInError = new Error('Popup closed');
    await store.auth.selectGoogle();
    assert.equal(store.auth.authError(), 'Popup closed');
    assert.equal(store.auth.mode(), null);

    // Sign in success
    signInError = null;
    await store.auth.selectGoogle();
    assert.equal(store.auth.mode(), 'google');
    assert.equal(store.auth.hasGoogleToken(), true);
    assert.equal(store.auth.googleEmail(), 'user@example.com');

    // Reconnect error & success
    signInError = new Error('Reconnect failed');
    await store.auth.reconnectGoogle();
    assert.equal(store.ui.banner()?.kind, 'error');
    signInError = null;
    await store.auth.reconnectGoogle();

    // Drive Sync: up-to-date + pulls remote calendar meta & timezone
    prepareMode = 'up-to-date';
    await store.drive.startDriveSync();
    assert.equal(store.ui.banner()?.kind, 'success');
    assert.equal(store.filters.timeZone(), 'Europe/Paris');
    assert.equal(store.reminders.reminderPrefs().calendarId, 'cal-remote-1');

    // Drive Sync: localChanged
    prepareMode = 'local-changed-up-to-date';
    await store.drive.startDriveSync();
    assert.match(store.ui.banner()?.text ?? '', /Downloaded and merged/);

    // Drive Sync: auth error clears token
    prepareMode = 'auth-error';
    await store.drive.startDriveSync();
    assert.equal(store.auth.hasGoogleToken(), false);
    assert.equal(store.ui.banner()?.kind, 'error');

    // Re-auth & prepare upload + cancelPendingSync
    prepareMode = 'needs-upload';
    await store.drive.startDriveSync();
    assert.ok(store.drive.pendingSync());
    store.drive.cancelPendingSync();
    assert.equal(store.drive.pendingSync(), null);

    // confirmUploadSync: success
    await store.drive.startDriveSync();
    confirmMode = 'ok';
    await store.drive.confirmUploadSync();
    assert.match(store.ui.banner()?.text ?? '', /Snapshot uploaded/);

    // confirmUploadSync: ConcurrentSyncError -> merged cleanly
    await store.drive.startDriveSync();
    confirmMode = 'concurrent-merged';
    await store.drive.confirmUploadSync();
    assert.match(store.ui.banner()?.text ?? '', /Merged remote changes cleanly/);

    // confirmUploadSync: ConcurrentSyncError -> re-prepared pendingSync
    prepareMode = 'needs-upload';
    await store.drive.startDriveSync();
    confirmMode = 'concurrent-reprepare';
    await store.drive.confirmUploadSync();
    assert.ok(store.drive.pendingSync());
    assert.equal(store.ui.banner()?.kind, 'error');

    // confirmUploadSync: ConcurrentSyncError -> retry failure
    confirmMode = 'concurrent-fail';
    await store.drive.confirmUploadSync();
    assert.equal(store.drive.pendingSync(), null);
    assert.equal(store.ui.banner()?.kind, 'error');

    // confirmUploadSync: generic auth error
    prepareMode = 'needs-upload';
    await store.drive.startDriveSync();
    confirmMode = 'err';
    await store.drive.confirmUploadSync();
    assert.equal(store.auth.hasGoogleToken(), false);

    // Drive Revisions: open, inspect, restore, close
    await store.drive.openDriveRevisions();
    assert.equal(store.drive.revisionsModalOpen(), true);
    assert.equal(store.drive.revisions().length, 1);
    await store.drive.inspectDriveRevision('rev-2');
    assert.equal(store.drive.inspectedRevision()?.revisionId, 'rev-2');
    await store.drive.restoreDriveRevision('rev-2');
    assert.equal(store.drive.revisionsModalOpen(), false);
    assert.match(store.ui.banner()?.text ?? '', /Restored Drive version/);
    store.drive.closeDriveRevisions();

    // Reminders & Calendar sync
    store.calendar.openRemindersModal();
    assert.equal(store.calendar.remindersModalOpen(), true);
    store.reminders.setBadgeEnabled(true);
    await store.reminders.requestBadgePermissionAndRefresh();
    store.reminders.setCalendarEnabled(true);
    store.reminders.setReminderHorizonDays(3);
    assert.equal(store.calendar.isCalendarSyncNeeded(), true);

    calPlanHasMutations = false;
    await store.calendar.prepareCalendarSync();
    assert.equal(store.calendar.pendingCalendarPlan(), null);
    assert.equal(store.calendar.isCalendarSyncNeeded(), false);

    calPlanHasMutations = true;
    await store.calendar.prepareCalendarSync();
    assert.ok(store.calendar.pendingCalendarPlan());
    await store.calendar.confirmCalendarSync();
    assert.match(store.ui.banner()?.text ?? '', /1 duplicate calendar removed/);

    calSyncError = new AuthError('401 unauthorized', 'expired');
    await store.calendar.prepareCalendarSync();
    assert.equal(store.auth.hasGoogleToken(), false);
    assert.match(store.calendar.calendarError() ?? '', /401/);
    calSyncError = null;
    store.calendar.cancelCalendarSync();

    store.calendar.requestDeleteCalendar();
    assert.equal(store.calendar.confirmDeleteCalendarOpen(), true);
    store.calendar.cancelDeleteCalendar();
    assert.equal(store.calendar.confirmDeleteCalendarOpen(), false);

    store.calendar.requestDeleteCalendar();
    await store.calendar.confirmDeleteCalendar();
    assert.equal(store.reminders.reminderPrefs().calendarId, null);
    assert.equal(store.reminders.reminderPrefs().calendarEnabled, false);
    store.calendar.closeRemindersModal();

    await store.auth.switchToEntry();
    assert.equal(store.auth.mode(), null);
  } finally {
    store.dispose();
  }
});

test('TrackerStore handles Drive revision errors, calendar confirmation errors, and task deletion', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  let failRevisions = false;
  let failInspect = false;
  let failRestore = false;
  let failApplyCal = false;
  let failDeleteCal = false;

  const mockSession = {
    getRememberedMode: () => 'google' as const,
    hasAccessToken: () => true,
    getAccessToken: () => 'tok-1',
    getTokenExpiresAt: () => Date.now() + 60_000,
    getAccountEmail: () => 'alex@example.com',
    subscribeAuthChanges: () => () => {},
    preloadGisScript: () => Promise.resolve(),
    chooseGuest() {},
    signInWithGoogle() {
      return Promise.resolve('tok-1');
    },
    clearAccessTokenOnly() {},
    clearSessionAndReturnToEntry() {
      return Promise.resolve();
    },
  } as unknown as SessionManager;

  const mockDriveSync = {
    resetUploadCache() {},
    isRemoteUnchanged: () => Promise.resolve(false),
    prepareSync(_m: unknown, _t: unknown, local: DomainSnapshot) {
      return Promise.resolve({
        status: 'up-to-date',
        remoteFileId: 'f1',
        remoteVersion: '1',
        remoteModifiedTime: null,
        localChanged: false,
        mergedSnapshot: local,
        mergedBytes: new Uint8Array([1]),
        summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 16 },
      } satisfies SyncPreparationResult);
    },
    confirmAndUpload() {
      return Promise.resolve();
    },
    listRevisions() {
      if (failRevisions) return Promise.reject(new Error('401 Authorization expired'));
      return Promise.resolve({
        fileId: 'f1',
        revisions: [{ id: 'rev-1', modifiedTime: '2026-11-25T00:00:00Z' }],
      });
    },
    inspectRevision() {
      if (failInspect) return Promise.reject(new Error('401 expired'));
      return Promise.resolve({
        fileId: 'f1',
        revisionId: 'rev-1',
        snapshot: { habits: [], checkins: [], notes: [], tasks: [] },
        bytes: new Uint8Array([1]),
        summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 16 },
      });
    },
    restoreRevision() {
      if (failRestore) return Promise.reject(new Error('403 Forbidden permission'));
      return Promise.resolve({
        fileId: 'f1',
        restoredSnapshot: { habits: [], checkins: [], notes: [], tasks: [] },
        summary: { habitsCount: 0, checkinsCount: 0, notesCount: 0, tasksCount: 0, byteSize: 16 },
      });
    },
  } as unknown as DriveSyncService;

  const mockCalendarSync = {
    prepareSyncPlan() {
      return Promise.resolve({
        calendarId: 'cal-1',
        willCreateCalendar: false,
        willUpdateCalendarTz: false,
        duplicateCalendarIds: [],
        timeZone: 'UTC',
        todayDay: 20770,
        todayCleared: false,
        targetSignature: 'sig',
        toCreate: [
          {
            dayIndex: 20770,
            slotId: 's1',
            slotLabel: 'Morning',
            slotTime: '09:00',
            dateStr: '2026-11-25',
            summary: 'Habits',
            description: 'Desc',
            startDateTime: '2026-11-25T09:00:00',
            endDateTime: '2026-11-25T09:15:00',
            timeZone: 'UTC',
            signature: 's',
          },
        ],
        toUpdate: [],
        toDelete: [],
        unchangedCount: 0,
        desiredEvents: [],
      } satisfies CalendarSyncPlan);
    },
    applySyncPlan() {
      if (failApplyCal) return Promise.reject(new Error('401 expired'));
      return Promise.resolve({
        calendarId: 'cal-1',
        timeZone: 'UTC',
        targetSignature: 'sig',
        created: 0,
        updated: 0,
        deleted: 0,
        duplicatesRemoved: 0,
      });
    },
    deleteReminderCalendar() {
      if (failDeleteCal) return Promise.reject(new Error('403 permission error'));
      return Promise.resolve();
    },
  } as unknown as CalendarReminderService;

  const store = new TrackerStore({
    session: mockSession,
    driveSync: mockDriveSync,
    calendarSync: mockCalendarSync,
  });

  try {
    store.init();
    await new Promise((r) => setTimeout(r, 15));

    // Task creation & soft delete
    await store.domain.quickAddTask('Temporary', store.filters.todayDay());
    const added = store.domain.snapshot().tasks.find((task) => task.title === 'Temporary')!;
    await store.domain.deleteTask(added.id);
    assert.notEqual(
      store.domain.snapshot().tasks.find((task) => task.id === added.id)?.deletedAt,
      null
    );

    // Revisions error paths
    failRevisions = true;
    await store.drive.openDriveRevisions();
    assert.match(store.drive.revisionsError() ?? '', /401/);

    failRevisions = false;
    failInspect = true;
    await store.drive.openDriveRevisions();
    await store.drive.inspectDriveRevision('rev-1');
    assert.match(store.drive.revisionsError() ?? '', /401/);

    failInspect = false;
    failRestore = true;
    await store.drive.restoreDriveRevision('rev-1');
    assert.match(store.drive.revisionsError() ?? '', /403/);
    store.drive.closeDriveRevisions();

    // Calendar confirm/delete paths
    await store.calendar.prepareCalendarSync();
    await store.calendar.confirmCalendarSync();
    assert.equal(store.reminders.reminderPrefs().calendarId, 'cal-1');

    failApplyCal = true;
    await store.calendar.prepareCalendarSync();
    await store.calendar.confirmCalendarSync();
    assert.match(store.calendar.calendarError() ?? '', /401/);
    store.calendar.cancelCalendarSync();

    failDeleteCal = true;
    store.calendar.requestDeleteCalendar();
    await store.calendar.confirmDeleteCalendar();
    assert.match(store.calendar.calendarError() ?? '', /403/);
    store.calendar.cancelDeleteCalendar();
  } finally {
    store.dispose();
  }
});

test('HabitDatabase v5 manages settings, atomic deleteReminderSlot, Habit.badge, UUID keys, and deleteAllData', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  const idb = await db.open();
  assert.equal(idb.version, 5);
  assert.equal(idb.objectStoreNames.contains('habits'), true);
  assert.equal(idb.objectStoreNames.contains('checkins'), true);
  assert.equal(idb.objectStoreNames.contains('notes'), true);
  assert.equal(idb.objectStoreNames.contains('tasks'), true);
  assert.equal(idb.objectStoreNames.contains('reminderSlots'), true);
  assert.equal(idb.objectStoreNames.contains('settings'), true);

  const slot = await db.createReminderSlot({
    id: 'slot-task-check',
    label: 'Evening',
    time: '19:00',
  });
  const taskWithSlot = await db.createTask({
    title: 'Check slots',
    note: '',
    dueDay: 20700,
    reminderSlotIds: [slot.id],
  });
  await db.updateSettings(() => ({
    timeZone: 'America/New_York',
    timeZoneUpdatedAt: 1000,
    horizonDays: 5,
    calendarEnabled: true,
    calendarId: 'cal-db-1',
    calendarTimeZone: 'America/New_York',
    remindersUpdatedAt: 2000,
  }));

  let snap = await db.getAllSnapshot();
  assert.equal(snap.settings?.timeZone, 'America/New_York');
  assert.deepEqual(snap.tasks.find((t) => t.id === taskWithSlot.id)?.reminderSlotIds, [slot.id]);

  await db.deleteReminderSlot(slot.id);
  snap = await db.getAllSnapshot();
  assert.equal(
    'reminderSlotIds' in (snap.tasks.find((t) => t.id === taskWithSlot.id) ?? {}),
    false
  );

  // Habit badges and UUID generation
  const created = await db.createHabit({
    name: 'Code',
    color: '#10b981',
    badge: { kind: 'emoji', value: '👨‍💻' },
    weekdays: 0x7f,
    startDay: 20700,
  });
  assert.match(created.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  assert.equal(created.color, '#10B981');
  assert.deepEqual(created.badge, { kind: 'emoji', value: '👨‍💻' });

  const cleared = await db.updateHabit(created.id, { badge: { kind: 'none' } });
  assert.equal(cleared.color, '#10B981');
  assert.equal('badge' in cleared, false);

  const createdTask = await db.createTask({
    title: 'UUID Task',
    note: '',
    dueDay: 20770,
  });
  assert.match(createdTask.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

  // deleteAllData removes DB and subsequent open starts completely empty
  await db.deleteAllData();
  const afterClear = await db.getAllSnapshot();
  assert.equal(afterClear.habits.length, 0);
  assert.equal(afterClear.tasks.length, 0);
  assert.equal(afterClear.reminderSlots?.length ?? 0, 0);
  assert.equal(afterClear.settings, undefined);
});

test('TrackerStore.clearAllData wipes local IDB & preferences in Guest mode, switches to Entry when keeping Drive, or wipes Drive + Calendar when requested', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  // 1. Guest mode clear wipes IDB, localStorage preferences, and resets UI state
  env.storageMap.set('habits.timezone', 'Europe/Paris');
  env.storageMap.set('habits.historyRange', 'last_90');
  env.storageMap.set('habits.reminders', JSON.stringify({ badgeEnabled: false }));
  env.storageMap.set('habits.driveSync', JSON.stringify({ autoSyncEnabled: false, dirty: true }));

  const guestDb = new HabitDatabase();
  const guestStore = new TrackerStore({ db: guestDb });
  try {
    guestStore.init();
    guestStore.auth.selectGuest();
    await guestStore.domain.flushPendingWrites();

    await guestStore.domain.saveHabit({
      name: 'Guest Habit',
      color: '#3B82F6',
      weekdays: 127,
      startDay: guestStore.filters.todayDay(),
    });
    guestStore.filters.setActiveTab('history');

    const res = await guestStore.clearAllData({ includeDrive: false, includeCalendar: false });
    assert.deepEqual(res, {
      clearedDriveFiles: 0,
      clearedCalendarCalendars: 0,
      switchedToEntry: false,
    });
    assert.equal(guestStore.auth.mode(), 'guest');
    assert.equal(guestStore.domain.habits().length, 0);
    assert.equal(guestStore.filters.activeTab(), 'today');
    assert.equal(guestStore.filters.timeZone(), 'UTC');
    assert.equal(env.storageMap.get('habits.timezone'), undefined);
    assert.equal(env.storageMap.get('habits.historyRange'), undefined);
    assert.equal(env.storageMap.get('habits.reminders'), undefined);
    assert.equal(env.storageMap.get('habits.driveSync'), undefined);
    assert.match(guestStore.ui.banner()?.text ?? '', /Cleared all local device data/i);

    const dbSnap = await guestDb.getAllSnapshot();
    assert.equal(dbSnap.habits.length, 0);
  } finally {
    guestStore.dispose();
  }

  // 2. Google mode: local-only clear leaves Drive untouched and switches to Entry screen
  const fakeSession = new SessionManager();
  let currentToken: string | null = 'tok-google';
  let clearedAuth = false;
  fakeSession.getRememberedMode = () => 'google';
  fakeSession.hasAccessToken = () => Boolean(currentToken);
  fakeSession.getAccessToken = () => currentToken;
  fakeSession.getAccountEmail = () => (clearedAuth ? null : 'user@example.com');
  fakeSession.clearSessionAndReturnToEntry = () => {
    currentToken = null;
    clearedAuth = true;
    env.storageMap.delete('habits_session_mode');
    env.storageMap.delete('habits_google_email');
    return Promise.resolve();
  };

  let driveDeleteCalls = 0;
  let calendarDeleteCalls = 0;
  const fakeDrive = new DriveSyncService();
  fakeDrive.deleteAllRemoteData = () => {
    driveDeleteCalls += 1;
    return Promise.resolve(1);
  };
  const fakeCal = new CalendarReminderService();
  fakeCal.deleteAllAppCalendars = () => {
    calendarDeleteCalls += 1;
    return Promise.resolve(1);
  };

  env.storageMap.set('habits_session_mode', 'google');
  env.storageMap.set('habits_google_email', 'user@example.com');
  env.storageMap.set('habits.timezone', 'Asia/Tokyo');

  const localOnlyStore = new TrackerStore({
    db: new HabitDatabase(),
    session: fakeSession,
    driveSync: fakeDrive,
    calendarSync: fakeCal,
  });
  try {
    localOnlyStore.init();
    await localOnlyStore.domain.flushPendingWrites();
    await localOnlyStore.domain.saveHabit({
      name: 'Cloud Habit',
      color: '#22C55E',
      weekdays: 127,
      startDay: localOnlyStore.filters.todayDay(),
    });

    const res = await localOnlyStore.clearAllData({
      includeDrive: false,
      includeCalendar: false,
    });
    assert.deepEqual(res, {
      clearedDriveFiles: 0,
      clearedCalendarCalendars: 0,
      switchedToEntry: true,
    });
    assert.equal(driveDeleteCalls, 0);
    assert.equal(calendarDeleteCalls, 0);
    assert.equal(localOnlyStore.auth.mode(), null);
    assert.equal(localOnlyStore.domain.habits().length, 0);
    assert.equal(env.storageMap.get('habits.timezone'), undefined);
    assert.equal(env.storageMap.get('habits.driveSync'), undefined);
  } finally {
    localOnlyStore.dispose();
  }

  // 3. Google mode: failure during cloud clear aborts cleanly without wiping local data
  currentToken = 'tok-google';
  clearedAuth = false;
  let failDrive = true;
  fakeDrive.deleteAllRemoteData = () => {
    if (failDrive) {
      return Promise.reject(new AuthError('Token expired', 'expired'));
    }
    driveDeleteCalls += 1;
    return Promise.resolve(2);
  };
  fakeCal.deleteAllAppCalendars = () => {
    calendarDeleteCalls += 1;
    return Promise.resolve(1);
  };

  const everywhereDb = new HabitDatabase();
  const everywhereStore = new TrackerStore({
    db: everywhereDb,
    session: fakeSession,
    driveSync: fakeDrive,
    calendarSync: fakeCal,
  });
  try {
    everywhereStore.init();
    await everywhereStore.domain.flushPendingWrites();
    await everywhereStore.domain.saveHabit({
      name: 'Kept Habit',
      color: '#F59E0B',
      weekdays: 127,
      startDay: everywhereStore.filters.todayDay(),
    });

    await assert.rejects(
      () => everywhereStore.clearAllData({ includeDrive: true, includeCalendar: true }),
      /Token expired/
    );
    // Local habit was NOT wiped when cloud deletion failed
    assert.equal(everywhereStore.domain.habits().length, 1);

    // Succeeds when Drive succeeds; deletes Drive + Calendar + local IDB and stays in Google mode
    failDrive = false;
    const res = await everywhereStore.clearAllData({ includeDrive: true, includeCalendar: true });
    assert.deepEqual(res, {
      clearedDriveFiles: 2,
      clearedCalendarCalendars: 1,
      switchedToEntry: false,
    });
    assert.equal(everywhereStore.auth.mode(), 'google');
    assert.equal(everywhereStore.domain.habits().length, 0);
    assert.equal(everywhereStore.drive.dirty(), false);
    assert.equal((await everywhereDb.getAllSnapshot()).habits.length, 0);
    assert.match(everywhereStore.ui.banner()?.text ?? '', /Google Drive \(2 files\)/i);
    assert.match(everywhereStore.ui.banner()?.text ?? '', /Google Calendar \(1 calendar\)/i);
  } finally {
    everywhereStore.dispose();
  }
});

test('TrackerStore serializes all mutations via unified queue and uses post-write updates without getAllSnapshot', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  let getAllSnapshotCalls = 0;
  const origGetAllSnapshot = db.getAllSnapshot.bind(db);
  db.getAllSnapshot = async () => {
    getAllSnapshotCalls += 1;
    return origGetAllSnapshot();
  };

  const store = new TrackerStore({ db });
  try {
    store.init();
    store.auth.selectGuest();
    await store.domain.flushPendingWrites();

    // Only the initial startup load reads the full snapshot
    assert.equal(getAllSnapshotCalls, 1);

    const today = store.filters.todayDay();

    // Concurrent mixed mutations (habits, checkins, notes, tasks, reminderSlots, settings)
    const slotPromise = store.reminders.createReminderSlot({ label: 'Morning', time: '08:00' });
    const habitPromise = store.domain.saveHabit({
      name: 'Water',
      color: '#3B82F6',
      weekdays: 127,
      dailyTarget: 2,
      unit: 'L',
      startDay: today - 5,
    });
    const taskPromise = store.domain.quickAddTask('Buy filter', today);
    store.reminders.setReminderHorizonDays(5);

    const [slot] = await Promise.all([slotPromise, habitPromise, taskPromise]);
    await store.domain.flushPendingWrites();

    const water = store.domain.snapshot().habits.find((h) => h.name === 'Water')!;
    const task = store.domain.snapshot().tasks.find((item) => item.title === 'Buy filter')!;
    assert.ok(water);
    assert.ok(task);
    assert.equal(store.reminders.reminderPrefs().horizonDays, 5);

    await Promise.all([
      store.domain.incrementCheckinValue(water.id, today, 1),
      store.domain.incrementCheckinValue(water.id, today, 1.5),
      store.domain.saveNote(water.id, today, 'Hydrated'),
      store.domain.toggleTaskDone(task),
      store.reminders.updateReminderSlot(slot.id, { label: 'Dawn', time: '07:00' }),
    ]);
    await store.domain.flushPendingWrites();

    const checkin = store.domain.getHabitCheckins(water.id).find((c) => c.dayIndex === today)!;
    assert.equal(checkin.value, 2.5);
    assert.equal(checkin.done, true);
    assert.equal(
      store.domain.snapshot().notes.find((n) => n.habitId === water.id && n.dayIndex === today)
        ?.text,
      'Hydrated'
    );
    assert.equal(store.domain.snapshot().tasks.find((x) => x.id === task.id)?.done, true);
    assert.equal(
      store.reminders.activeReminderSlots().find((s) => s.id === slot.id)?.label,
      'Dawn'
    );

    // Delete task + delete reminderSlot also update post-write without full snapshot reload
    await store.domain.deleteTask(task.id);
    await store.reminders.deleteReminderSlot(slot.id);
    assert.notEqual(store.domain.snapshot().tasks.find((x) => x.id === task.id)?.deletedAt, null);
    assert.equal(store.reminders.activeReminderSlots().length, 0);

    // Zero extra getAllSnapshot() calls across all of these mutations!
    assert.equal(getAllSnapshotCalls, 1);

    // Clearing optional checkin value strips 'value' key post-write
    await store.domain.toggleCheckin(water.id, today, false);
    const clearedCheckin = store.domain
      .snapshot()
      .checkins.find((c) => c.habitId === water.id && c.dayIndex === today)!;
    assert.equal('value' in clearedCheckin, false);
    assert.equal(getAllSnapshotCalls, 1);
  } finally {
    store.dispose();
  }
});

test('TrackerStore rolls back optimistic settings when updateSettings fails in IndexedDB', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  const store = new TrackerStore({ db });
  try {
    store.init();
    store.auth.selectGuest();
    await store.domain.flushPendingWrites();

    await store.domain.updateSettings(() => ({ horizonDays: 4 }));
    assert.equal(store.reminders.reminderPrefs().horizonDays, 4);

    const origUpdateSettings = db.updateSettings.bind(db);
    db.updateSettings = () => Promise.reject(new Error('Disk write error'));

    await assert.rejects(
      () => store.domain.updateSettings(() => ({ horizonDays: 7 })),
      /Disk write error/
    );
    assert.equal(store.reminders.reminderPrefs().horizonDays, 4);
    db.updateSettings = origUpdateSettings;
  } finally {
    store.dispose();
  }
});

test('RuntimeProfiler stays zero-overhead when OFF and records stats cleanly when ON', () => {
  const env = installTestGlobals();
  onTestFinished(() => {
    setProfilerEnabled(false);
    resetProfiler();
    env.restore();
  });

  setProfilerEnabled(false);
  resetProfiler();
  assert.equal(isProfilerEnabled(), false);
  recordProfilerMetric('write.toggleCheckin', 12.34);
  assert.equal(getProfilerSnapshot().stats.length, 0);
  assert.equal(getProfilerSnapshot().recent.length, 0);

  setProfilerEnabled(true);
  assert.equal(isProfilerEnabled(), true);
  recordProfilerMetric('write.toggleCheckin', 5);
  recordProfilerMetric('write.toggleCheckin', 15);
  const snap = getProfilerSnapshot();
  assert.equal(snap.stats.length, 1);
  assert.equal(snap.stats[0].metric, 'write.toggleCheckin');
  assert.equal(snap.stats[0].count, 2);
  assert.equal(snap.stats[0].lastMs, 15);
  assert.equal(snap.stats[0].avgMs, 10);
  assert.equal(snap.stats[0].maxMs, 15);

  resetProfiler();
  assert.equal(getProfilerSnapshot().stats.length, 0);
});

test('DriveSyncSlice preserves concurrent local mutations made while prepareSync or confirmUploadSync is in flight', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  const mockSession = {
    getRememberedMode: () => 'google' as const,
    hasAccessToken: () => true,
    getAccessToken: () => 'tok-race',
    getTokenExpiresAt: () => Date.now() + 60_000,
    getAccountEmail: () => 'race@example.com',
    subscribeAuthChanges: () => () => {},
    preloadGisScript: () => Promise.resolve(),
    chooseGuest() {},
    signInWithGoogle() {
      return Promise.resolve('tok-race');
    },
    clearAccessTokenOnly() {},
    clearSessionAndReturnToEntry() {
      return Promise.resolve();
    },
  } as unknown as SessionManager;

  const remoteSnapshot: DomainSnapshot = {
    habits: [
      {
        id: 'h-remote-race',
        name: 'Evening Stretch',
        color: '#A855F7',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 500,
        updatedAt: 500,
      },
    ],
    checkins: [],
    notes: [],
    tasks: [],
  };

  let prepareMode: 'race-local-changed' | 'race-up-to-date' | 'normal' = 'race-local-changed';
  let prepareCalls = 0;
  let confirmUploadCalls = 0;
  let firstPrepareStarted!: () => void;
  let firstPrepareGate = new Promise<void>((resolve) => {
    firstPrepareStarted = resolve;
  });
  let releaseFirstPrepare!: () => void;
  let firstPrepareReleaseGate = new Promise<void>((resolve) => {
    releaseFirstPrepare = resolve;
  });
  let lastUploadedSnapshot: DomainSnapshot | null = null;

  const resetGates = () => {
    firstPrepareGate = new Promise<void>((resolve) => {
      firstPrepareStarted = resolve;
    });
    firstPrepareReleaseGate = new Promise<void>((resolve) => {
      releaseFirstPrepare = resolve;
    });
  };

  const mockDriveSync = {
    resetUploadCache() {},
    isRemoteUnchanged: () => Promise.resolve(false),
    async prepareSync(_m: unknown, _t: unknown, localSnapshot: DomainSnapshot) {
      prepareCalls += 1;
      const callIndex = prepareCalls;
      if (callIndex === 1 && prepareMode !== 'normal') {
        firstPrepareStarted();
        await firstPrepareReleaseGate;
      }

      if (prepareMode === 'race-up-to-date' && callIndex === 1) {
        return {
          status: 'up-to-date',
          mergedSnapshot: localSnapshot,
          mergedBytes: packSnapshot(localSnapshot),
          remoteFileId: 'remote-1',
          remoteVersion: '1',
          remoteModifiedTime: '2026-11-25T10:00:00Z',
          localChanged: false,
          summary: {
            habitsCount: localSnapshot.habits.length,
            checkinsCount: localSnapshot.checkins.length,
            notesCount: localSnapshot.notes.length,
            tasksCount: localSnapshot.tasks.length,
            byteSize: 64,
          },
        } satisfies SyncPreparationResult;
      }

      const merged =
        prepareMode === 'race-up-to-date'
          ? localSnapshot
          : mergeSnapshots(localSnapshot, remoteSnapshot);
      const localBytes = packSnapshot(localSnapshot);
      const mergedBytes = packSnapshot(merged);
      const localChanged =
        !localBytes.every((b, idx) => mergedBytes[idx] === b) ||
        localBytes.length !== mergedBytes.length;

      return {
        status: 'needs-upload-confirm',
        mergedSnapshot: merged,
        mergedBytes,
        remoteFileId: 'remote-1',
        remoteVersion: '1',
        remoteModifiedTime: '2026-11-25T10:00:00Z',
        localChanged,
        summary: {
          habitsCount: merged.habits.length,
          checkinsCount: merged.checkins.length,
          notesCount: merged.notes.length,
          tasksCount: merged.tasks.length,
          byteSize: mergedBytes.byteLength,
        },
      } satisfies SyncPreparationResult;
    },
    confirmAndUpload(_m: unknown, _t: unknown, prep: SyncPreparationResult) {
      confirmUploadCalls += 1;
      lastUploadedSnapshot = prep.mergedSnapshot;
      return Promise.resolve();
    },
  } as unknown as DriveSyncService;

  const store = new TrackerStore({
    db,
    session: mockSession,
    driveSync: mockDriveSync,
  });

  try {
    store.init();
    store.drive.setAutoSyncEnabled(false);
    await store.domain.flushPendingWrites();

    const today = store.filters.todayDay();
    const localHabit = await store.domain.saveHabit({
      name: 'Morning Run',
      color: '#3B82F6',
      weekdays: 127,
      startDay: today,
    });

    // Case 1: localChanged === true on remote merge while local checkin & note commit mid-flight
    prepareMode = 'race-local-changed';
    prepareCalls = 0;
    resetGates();
    const syncPromise1 = store.drive.startDriveSync();
    await firstPrepareGate;

    await store.domain.toggleCheckin(localHabit.id, today, true);
    await store.domain.saveNote(localHabit.id, today, 'Mid-sync note');
    releaseFirstPrepare();
    await syncPromise1;

    assert.equal(prepareCalls, 2);
    const afterRace1Db = await db.getAllSnapshot();
    assert.deepEqual(store.domain.snapshot(), afterRace1Db);
    assert.equal(afterRace1Db.habits.length, 2);
    assert.ok(afterRace1Db.habits.some((h) => h.name === 'Evening Stretch'));
    assert.equal(
      afterRace1Db.checkins.find((c) => c.habitId === localHabit.id && c.dayIndex === today)?.done,
      true
    );
    assert.equal(
      afterRace1Db.notes.find((n) => n.habitId === localHabit.id && n.dayIndex === today)?.text,
      'Mid-sync note'
    );

    // Case 2: first prepareSync sees 'up-to-date' (localChanged: false), but local task added mid-flight
    store.drive.cancelPendingSync();
    prepareMode = 'race-up-to-date';
    prepareCalls = 0;
    resetGates();
    const syncPromise2 = store.drive.startDriveSync();
    await firstPrepareGate;

    await store.domain.quickAddTask('Mid-sync task', today);
    releaseFirstPrepare();
    await syncPromise2;

    assert.equal(prepareCalls, 2);
    assert.equal(store.drive.pendingSync()?.status, 'needs-upload-confirm');
    assert.ok(
      store.drive.pendingSync()?.mergedSnapshot.tasks.some((task) => task.title === 'Mid-sync task')
    );

    // Case 3: local mutation made while confirmation modal is open forces safe re-prepare before upload
    prepareMode = 'normal';
    const prepareBeforeConfirm = prepareCalls;
    await store.domain.quickAddTask('Edited during review', today);
    await store.drive.confirmUploadSync();
    assert.equal(confirmUploadCalls, 0);
    assert.equal(prepareCalls, prepareBeforeConfirm + 1);
    assert.ok(
      store.drive
        .pendingSync()
        ?.mergedSnapshot.tasks.some((task) => task.title === 'Edited during review')
    );

    // Confirming with no new local edits uploads the complete merged snapshot
    await store.drive.confirmUploadSync();
    assert.equal(confirmUploadCalls, 1);
    assert.ok(lastUploadedSnapshot);
    assert.deepEqual(store.domain.snapshot(), await db.getAllSnapshot());
  } finally {
    store.dispose();
  }
});

test('TrackerStore maintains exact store === IndexedDB invariant across randomized mixed operations', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const db = new HabitDatabase();
  let getAllSnapshotCalls = 0;
  const origGetAllSnapshot = db.getAllSnapshot.bind(db);
  db.getAllSnapshot = async () => {
    getAllSnapshotCalls += 1;
    return origGetAllSnapshot();
  };

  const store = new TrackerStore({ db });
  try {
    store.init();
    store.auth.selectGuest();
    await store.domain.flushPendingWrites();
    assert.equal(getAllSnapshotCalls, 1);

    // Seeded deterministic PRNG (Mulberry32)
    let state = 0x5f3759df;
    const rand = (): number => {
      state = (state + 0x6d2b79f5) | 0;
      let z = state;
      z = Math.imul(z ^ (z >>> 15), z | 1);
      z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
    const randInt = (min: number, max: number): number =>
      Math.floor(rand() * (max - min + 1)) + min;
    const pick = <T>(items: T[]): T => items[randInt(0, items.length - 1)];

    const assertStoreMatchesDb = async () => {
      await store.domain.flushPendingWrites();
      const canonical = await origGetAllSnapshot();
      assert.deepEqual(store.domain.snapshot(), canonical);
      assert.deepEqual(store.domain.habits(), canonical.habits);
      assert.deepEqual(store.domain.checkins(), canonical.checkins);
      assert.deepEqual(store.domain.notes(), canonical.notes);
      assert.deepEqual(store.domain.tasks(), canonical.tasks);
      assert.deepEqual(store.domain.reminderSlots(), canonical.reminderSlots ?? []);
      for (const h of canonical.habits) {
        assert.deepEqual(
          store.domain.getHabitCheckins(h.id),
          canonical.checkins.filter((c) => c.habitId === h.id)
        );
      }
    };

    const readAllViews = async () => {
      const prevTab = store.filters.activeTab();
      const prevSub = store.filters.historySubTab();

      store.filters.setActiveTab('today');
      const todayData = structuredClone(store.views.todayData());

      store.filters.setActiveTab('habits');
      const habitsData = structuredClone(store.views.habitsData());

      store.filters.setActiveTab('tasks');
      const tasksData = structuredClone(store.views.tasksData());

      store.filters.setActiveTab('history');
      store.filters.setHistorySubTab('charts');
      await new Promise((r) => setTimeout(r, 20));
      const historySummary = structuredClone(store.views.historySummary());
      const chartsReport = structuredClone(store.views.chartsReport());

      store.filters.setHistorySubTab('advanced');
      await new Promise((r) => setTimeout(r, 20));
      const advancedReport = structuredClone(store.views.advancedReport());

      store.filters.setHistorySubTab(prevSub);
      store.filters.setActiveTab(prevTab);
      return { todayData, habitsData, tasksData, historySummary, chartsReport, advancedReport };
    };

    const today = store.filters.todayDay();
    const colors = ['#3B82F6', '#22C55E', '#A855F7', '#F59E0B'];
    const zones = ['UTC', 'America/New_York', 'Europe/Berlin', 'Asia/Tokyo'];
    const badges = [
      { kind: 'none' as const },
      { kind: 'icon' as const, id: 'run' as const },
      { kind: 'icon' as const, id: 'book' as const },
      { kind: 'emoji' as const, value: '💧' },
    ];
    const trackedHabitIds = new Set<string>();

    // Seed initial entities so all branches activate early
    const seedFixed = await store.domain.saveHabit({
      name: 'Seed Fixed',
      color: '#3B82F6',
      badge: { kind: 'icon', id: 'run' },
      weekdays: 0x7f,
      startDay: today - 14,
    });
    const seedMeasured = await store.domain.saveHabit({
      name: 'Seed Measured',
      color: '#22C55E',
      badge: { kind: 'emoji', value: '⏱️' },
      weekdays: 0x7f,
      dailyTarget: 10,
      unit: 'min',
      startDay: today - 14,
    });
    trackedHabitIds.add(seedFixed.id);
    trackedHabitIds.add(seedMeasured.id);
    await store.domain.createReminderSlot({ label: 'Morning', time: '08:00' });
    await store.domain.quickAddTask('Seed Task', today);

    for (let step = 0; step < 90; step += 1) {
      const pendingOps: Promise<unknown>[] = [];
      const burstSize = step % 5 === 0 ? 3 : 1;

      for (let b = 0; b < burstSize; b += 1) {
        const snap = store.domain.snapshot();
        const activeSlots = (snap.reminderSlots ?? []).filter((s) => s.deletedAt === null);
        const pickSlotIds = (): string[] => {
          if (activeSlots.length === 0 || rand() < 0.45) return [];
          const count = randInt(1, Math.min(2, activeSlots.length));
          const chosen: string[] = [];
          for (let i = 0; i < count; i += 1) {
            chosen.push(pick(activeSlots).id);
          }
          return chosen;
        };
        const op = randInt(0, 12);

        if (op === 0 || snap.habits.length === 0) {
          const isMeasured = rand() < 0.4;
          pendingOps.push(
            store.domain
              .saveHabit({
                name: `Habit ${step}-${b}`,
                color: pick(colors),
                badge: pick(badges),
                weekdays: randInt(1, 127),
                weeklyTarget: isMeasured || rand() < 0.5 ? null : randInt(2, 6),
                dailyTarget: isMeasured ? randInt(5, 30) : null,
                unit: isMeasured ? 'min' : null,
                reminderSlotIds: pickSlotIds(),
                startDay: today - randInt(0, 20),
              })
              .then((created) => {
                trackedHabitIds.add(created.id);
              })
          );
        } else if (op === 1) {
          const h = pick(snap.habits);
          // Explicitly allow flipping between measured and check-off + stripping badge/slots
          const nextMeasured = rand() < 0.5;
          const applyAll = rand() < 0.5;
          pendingOps.push(
            store.domain.saveHabit(
              {
                name: `${h.name} *`,
                color: pick(colors),
                badge: pick(badges),
                weekdays: randInt(1, 127),
                weeklyTarget: nextMeasured || rand() < 0.5 ? null : randInt(1, 5),
                dailyTarget: nextMeasured ? randInt(5, 40) : null,
                unit: nextMeasured ? (rand() < 0.7 ? 'pts' : null) : null,
                reminderSlotIds: pickSlotIds(),
                startDay: h.startDay,
                scheduleApplyScope: applyAll ? 'all' : 'from_day',
                scheduleEffectiveFromDay: today - randInt(0, 5),
              },
              h.id
            )
          );
        } else if (op === 2) {
          pendingOps.push(store.domain.toggleArchiveHabit(pick(snap.habits)));
        } else if (op === 3 || op === 4) {
          const h = pick(snap.habits);
          const day = today - randInt(0, 7);
          pendingOps.push(store.domain.toggleCheckin(h.id, day, rand() < 0.6));
        } else if (op === 5) {
          const h = pick(snap.habits);
          const day = today - randInt(0, 5);
          pendingOps.push(store.domain.setCheckinValue(h.id, day, randInt(0, 35) * 0.5));
        } else if (op === 6) {
          const h = pick(snap.habits);
          const day = today - randInt(0, 5);
          pendingOps.push(store.domain.incrementCheckinValue(h.id, day, pick([1, 5, -2])));
        } else if (op === 7) {
          const h = pick(snap.habits);
          const day = today - randInt(0, 5);
          pendingOps.push(
            store.domain.saveNote(h.id, day, rand() < 0.25 ? '' : `Note ${step}-${b}`)
          );
        } else if (op === 8 || snap.tasks.length === 0) {
          pendingOps.push(
            store.domain.quickAddTask(
              `Task ${step}-${b}`,
              rand() < 0.3 ? null : today + randInt(-3, 5),
              rand() < 0.3
            )
          );
        } else if (op === 9) {
          const tItem = pick(snap.tasks);
          const mode = randInt(0, 3);
          if (mode === 0) {
            pendingOps.push(store.domain.toggleTaskDone(tItem));
          } else if (mode === 1) {
            pendingOps.push(
              store.domain.scheduleTaskForDay(tItem, rand() < 0.3 ? null : today + randInt(-2, 4))
            );
          } else if (mode === 2) {
            pendingOps.push(
              store.domain.saveTask(
                {
                  title: `${tItem.title} edited`,
                  note: `n-${step}`,
                  dueDay: rand() < 0.2 ? null : tItem.dueDay,
                  repeatable: !tItem.repeatable,
                  reminderSlotIds: pickSlotIds(),
                  status: pick(['open', 'done', 'not_done', 'archived']),
                },
                tItem.id
              )
            );
          } else {
            pendingOps.push(store.domain.deleteTask(tItem.id));
          }
        } else if (op === 10) {
          if (activeSlots.length === 0 || rand() < 0.45) {
            pendingOps.push(
              store.domain.createReminderSlot({
                label: `Slot ${step}-${b}`,
                time: `${String(randInt(6, 22)).padStart(2, '0')}:15`,
              })
            );
          } else if (rand() < 0.5) {
            pendingOps.push(
              store.domain.updateReminderSlot(pick(activeSlots).id, {
                label: `Slot upd ${step}`,
                time: `${String(randInt(6, 22)).padStart(2, '0')}:45`,
              })
            );
          } else {
            pendingOps.push(store.domain.deleteReminderSlot(pick(activeSlots).id));
          }
        } else {
          // Alternate between non-default updates and resetting to defaults
          if (rand() < 0.25) {
            pendingOps.push(
              store.domain.updateSettings(() => ({
                timeZone: 'UTC',
                timeZoneUpdatedAt: 0,
                horizonDays: 3,
                calendarEnabled: false,
                calendarId: null,
                calendarTimeZone: null,
                remindersUpdatedAt: 0,
              }))
            );
          } else {
            pendingOps.push(
              store.domain.updateSettings((cur) => ({
                horizonDays: randInt(1, 7),
                timeZone: pick(zones),
                calendarEnabled: rand() < 0.5,
                timeZoneUpdatedAt: cur.timeZoneUpdatedAt + 1,
                remindersUpdatedAt: cur.remindersUpdatedAt + 1,
              }))
            );
          }
        }
      }

      await Promise.all(pendingOps);
      if (step % 15 === 14) {
        await assertStoreMatchesDb();
      }
    }

    await assertStoreMatchesDb();
    // All Phase 1 incremental updates ran with zero full snapshot reloads
    assert.equal(getAllSnapshotCalls, 1);

    // Phase 1b: reactive view selectors after incremental mutations match a clean reloadFromDb()
    const viewsBeforeReload = await readAllViews();
    await store.domain.reloadFromDb();
    const viewsAfterReload = await readAllViews();
    assert.deepEqual(viewsBeforeReload, viewsAfterReload);

    // Phase 2: interleave full-snapshot sync/backup operations, settings write error rollback, and clearLocalDatabase
    const importedSnap: DomainSnapshot = {
      habits: [
        {
          id: 'h-imported-1',
          name: 'Imported Habit',
          color: '#A855F7',
          badge: { kind: 'icon', id: 'book' },
          weekdays: 127,
          weeklyTarget: null,
          dailyTarget: 20,
          unit: 'pages',
          startDay: today - 7,
          archivedAt: null,
          createdAt: 500,
          updatedAt: 500,
        },
      ],
      checkins: [
        { habitId: 'h-imported-1', dayIndex: today, done: false, value: 10, updatedAt: 550 },
      ],
      notes: [],
      tasks: [],
    };
    trackedHabitIds.add('h-imported-1');
    await store.domain.importBackup(packSnapshot(importedSnap));
    await assertStoreMatchesDb();

    // Concurrent optimistic updateSettings failure while other mutations run
    const origUpdateSettings = db.updateSettings.bind(db);
    db.updateSettings = () => Promise.reject(new Error('Injected settings write failure'));
    const failedSettingsOp: Promise<unknown> = store.domain
      .updateSettings(() => ({ horizonDays: 6 }))
      .catch((e: unknown) => e);
    const concurrentCheckinOp = store.domain.incrementCheckinValue('h-imported-1', today, 5);
    const [errResult] = await Promise.all([failedSettingsOp, concurrentCheckinOp]);
    assert.match(String(errResult), /Injected settings write failure/);
    db.updateSettings = origUpdateSettings;
    await assertStoreMatchesDb();

    // commitSyncedSnapshotIfUnchanged + replaceSyncedSnapshot + clearLocalDatabase
    const { epoch, snapshot: readSnap } = await store.domain.readSnapshotWithEpoch();
    const committed = await store.domain.commitSyncedSnapshotIfUnchanged(epoch, readSnap);
    assert.equal(committed, true);
    await assertStoreMatchesDb();

    await store.domain.clearLocalDatabase();
    await assertStoreMatchesDb();
    for (const hid of trackedHabitIds) {
      assert.deepEqual(store.domain.getHabitCheckins(hid), []);
    }
    const viewsAfterClear = await readAllViews();
    await store.domain.reloadFromDb();
    assert.deepEqual(viewsAfterClear, await readAllViews());
  } finally {
    store.dispose();
  }
});

test('TrackerStore executes automatic Drive sync lifecycle, empty-snapshot skip, visibility flush, error handling, toggle, and quiet Calendar sync', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const prevDoc = (globalThis as Record<string, unknown>).document;
  const docListeners = new Map<string, Array<() => void>>();
  const winListeners = new Map<string, Array<() => void>>();
  let visibilityState = 'visible';

  const origWin = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    value: {
      setInterval: origWin.setInterval.bind(origWin),
      clearInterval: origWin.clearInterval.bind(origWin),
      setTimeout: origWin.setTimeout.bind(origWin),
      clearTimeout: origWin.clearTimeout.bind(origWin),
      addEventListener(type: string, fn: () => void) {
        const list = winListeners.get(type) ?? [];
        list.push(fn);
        winListeners.set(type, list);
      },
      removeEventListener(type: string, fn: () => void) {
        winListeners.set(
          type,
          (winListeners.get(type) ?? []).filter((f) => f !== fn)
        );
      },
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type: string, fn: () => void) {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.set(
          type,
          (docListeners.get(type) ?? []).filter((f) => f !== fn)
        );
      },
    },
    configurable: true,
    writable: true,
  });
  onTestFinished(() => {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
  });

  let token: string | null = null;
  let email: string | null = null;
  let preloadCalls = 0;
  const authListeners = new Set<(s: { hasToken: boolean; email: string | null }) => void>();

  const mockSession = {
    getRememberedMode: () => null as 'google' | 'guest' | null,
    hasAccessToken: () => Boolean(token),
    getAccessToken: () => token,
    getTokenExpiresAt: () => (token ? Date.now() + 60_000 : 0),
    getAccountEmail: () => email,
    preloadGisScript: () => {
      preloadCalls += 1;
      return Promise.resolve();
    },
    subscribeAuthChanges: (fn: (s: { hasToken: boolean; email: string | null }) => void) => {
      authListeners.add(fn);
      return () => authListeners.delete(fn);
    },
    chooseGuest: () => {
      token = null;
      email = null;
    },
    signInWithGoogle: () => {
      token = 'auto-tok';
      email = 'auto@example.com';
      for (const fn of authListeners) fn({ hasToken: true, email });
      return Promise.resolve('auto-tok');
    },
    clearAccessTokenOnly: () => {
      token = null;
      for (const fn of authListeners) fn({ hasToken: false, email });
    },
    clearSessionAndReturnToEntry: () => {
      token = null;
      email = null;
      return Promise.resolve();
    },
  } as unknown as SessionManager;

  let remoteExists = false;
  let remoteUnchanged = false;
  let nextPrepareBehavior: 'normal' | 'concurrent-once' | 'auth-error' | 'rate-limit' = 'normal';
  let confirmUploadCalls = 0;
  let prepareCalls = 0;
  const uploadedSnaps: DomainSnapshot[] = [];
  let lastUploadOpts: { skipPrecheck?: boolean; skipRevisionPrune?: boolean } | undefined;

  const mockDriveSync = {
    resetUploadCache: () => {},
    isRemoteUnchanged: () => Promise.resolve(remoteUnchanged),
    prepareSync: (_m: unknown, _t: unknown, local: DomainSnapshot) => {
      prepareCalls += 1;
      if (nextPrepareBehavior === 'auth-error') {
        return Promise.reject(new AuthError('401 Token expired', 'expired'));
      }
      if (nextPrepareBehavior === 'rate-limit') {
        return Promise.reject(new Error('Drive API 403 userRateLimitExceeded'));
      }
      return Promise.resolve({
        status: 'needs-upload-confirm',
        remoteFileId: remoteExists ? 'drive-auto-1' : null,
        remoteVersion: remoteExists ? '2' : null,
        remoteModifiedTime: null,
        localChanged: false,
        mergedSnapshot: local,
        mergedBytes: packSnapshot(local),
        summary: {
          habitsCount: local.habits.length,
          checkinsCount: local.checkins.length,
          notesCount: local.notes.length,
          tasksCount: local.tasks.length,
          byteSize: 64,
        },
      } satisfies SyncPreparationResult);
    },
    confirmAndUpload: (
      _m: unknown,
      _t: unknown,
      prep: SyncPreparationResult,
      opts?: { skipPrecheck?: boolean; skipRevisionPrune?: boolean }
    ) => {
      if (nextPrepareBehavior === 'concurrent-once') {
        nextPrepareBehavior = 'normal';
        return Promise.reject(new ConcurrentSyncError('concurrent conflict'));
      }
      confirmUploadCalls += 1;
      remoteExists = true;
      uploadedSnaps.push(prep.mergedSnapshot);
      lastUploadOpts = opts;
      return Promise.resolve();
    },
  } as unknown as DriveSyncService;

  let calApplyCount = 0;
  let calDuplicateIds: string[] = [];
  const mockCalendarSync = {
    prepareSyncPlan: (
      _m: unknown,
      _t: unknown,
      snap: DomainSnapshot,
      today: number,
      prefs: ReminderPreferences,
      tz: string
    ) =>
      Promise.resolve({
        calendarId: 'cal-auto-1',
        willCreateCalendar: false,
        willUpdateCalendarTz: false,
        duplicateCalendarIds: calDuplicateIds,
        timeZone: tz,
        todayDay: today,
        todayCleared: false,
        targetSignature: ReminderPlanner.computeStateSignature(snap, today, prefs, tz),
        toCreate: [
          {
            dayIndex: today,
            slotId: 's1',
            slotLabel: 'Morning',
            slotTime: '08:00',
            dateStr: '2026-12-01',
            summary: 'Habits',
            description: 'D',
            startDateTime: '2026-12-01T08:00:00',
            endDateTime: '2026-12-01T08:15:00',
            timeZone: tz,
            signature: 'sig-c',
          },
        ],
        toUpdate: [],
        toDelete: [],
        unchangedCount: 0,
        desiredEvents: [],
      } satisfies CalendarSyncPlan),
    applySyncPlan: () => {
      calApplyCount += 1;
      return Promise.resolve({
        calendarId: 'cal-auto-1',
        timeZone: 'UTC',
        targetSignature: 'sig-applied',
        created: 1,
        updated: 0,
        deleted: 0,
        duplicatesRemoved: 0,
      });
    },
  } as unknown as CalendarReminderService;

  const db = new HabitDatabase();
  const store = new TrackerStore({
    db,
    session: mockSession,
    driveSync: mockDriveSync,
    calendarSync: mockCalendarSync,
  });

  try {
    store.init();
    await store.domain.flushPendingWrites();

    // Auto-sync is ON by default; guest mode does not preload GIS
    assert.equal(store.drive.autoSyncEnabled(), true);
    assert.equal(preloadCalls, 0);

    // 1. Initial Google sign-in with empty DB & no remote snapshot skips creating empty Drive file
    await store.auth.selectGoogle();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(prepareCalls, 1);
    assert.equal(confirmUploadCalls, 0);
    assert.equal(store.drive.dirty(), false);
    assert.equal(store.ui.banner(), null);

    // 2. Local mutation marks dirty in store & localStorage, and hiding the tab flushes debounced sync immediately
    await store.domain.saveHabit({
      name: 'Auto Habit',
      color: '#3B82F6',
      weekdays: 127,
      startDay: store.filters.todayDay(),
    });
    assert.equal(store.drive.dirty(), true);
    assert.equal(
      (JSON.parse(env.storageMap.get('habits.driveSync') ?? '{}') as { dirty?: boolean }).dirty,
      true
    );

    nextPrepareBehavior = 'concurrent-once';
    visibilityState = 'hidden';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    await new Promise((r) => setTimeout(r, 30));

    // ConcurrentSyncError retried automatically, uploaded cleanly, NO modal & NO banner
    assert.equal(confirmUploadCalls, 1);
    assert.equal(uploadedSnaps.at(-1)?.habits.length, 1);
    assert.equal(lastUploadOpts?.skipPrecheck, true);
    assert.equal(store.drive.dirty(), false);
    assert.ok(store.drive.lastSyncedAt() !== null);
    assert.equal(store.drive.pendingSync(), null);
    assert.equal(store.ui.banner(), null);

    // 3. Configure Calendar once, then trigger auto-sync after mutation -> updates Calendar quietly without banners
    await store.reminders.updateCalendarSettings(
      { calendarEnabled: true, calendarId: 'cal-auto-1', calendarTimeZone: 'UTC' },
      true
    );
    store.reminders.updateLocalSyncCache('old-sig', Date.now() - 1000);
    calDuplicateIds = ['cal-dup']; // duplicate calendars skip quiet auto-apply
    await store.drive.startDriveSync();
    assert.equal(calApplyCount, 0);

    calDuplicateIds = [];
    await store.drive.startDriveSync();
    assert.equal(calApplyCount, 1);
    assert.equal(store.ui.banner(), null);

    // 4. Background sync errors: rate-limit 403 preserves token & sets lastSyncError; AuthError clears token silently
    await store.domain.quickAddTask('Task dirty', store.filters.todayDay());
    nextPrepareBehavior = 'rate-limit';
    visibilityState = 'visible';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.auth.hasGoogleToken(), true);
    assert.match(store.drive.lastSyncError() ?? '', /userRateLimitExceeded/);
    assert.equal(store.drive.dirty(), true);

    nextPrepareBehavior = 'auth-error';
    for (const fn of winListeners.get('online') ?? []) fn();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.auth.hasGoogleToken(), false);
    assert.equal(store.drive.lastSyncError(), null);
    assert.equal(store.drive.dirty(), true);
    assert.equal(store.ui.banner(), null);

    // 5. Disabling autoSyncEnabled persists setting and restores SyncConfirmModal manual confirmation
    nextPrepareBehavior = 'normal';
    await store.auth.reconnectGoogle();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.drive.dirty(), false);

    store.drive.setAutoSyncEnabled(false);
    assert.equal(
      (
        JSON.parse(env.storageMap.get('habits.driveSync') ?? '{}') as {
          autoSyncEnabled?: boolean;
        }
      ).autoSyncEnabled,
      false
    );

    await store.drive.startDriveSync();
    assert.notEqual(store.drive.pendingSync(), null);

    // Re-enabling autoSyncEnabled clears pendingSync and runs background check
    remoteUnchanged = true;
    store.drive.setAutoSyncEnabled(true);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.drive.pendingSync(), null);
    assert.equal(store.drive.dirty(), false);
  } finally {
    store.dispose();
  }
});

test('TrackerStore persists Today and Habits sort modes and resetPreferencesToDefaults clears them', async () => {
  const env = installTestGlobals();
  onTestFinished(env.restore);

  const store = new TrackerStore();
  try {
    store.init();
    store.auth.selectGuest();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(store.filters.todayHabitsSortMode(), 'default');
    assert.equal(store.filters.habitsSortMode(), 'default');

    store.filters.setTodayHabitsSortMode('unfinished_first');
    store.filters.setHabitsSortMode('rate_desc');
    assert.equal(store.filters.todayHabitsSortMode(), 'unfinished_first');
    assert.equal(store.filters.habitsSortMode(), 'rate_desc');
    assert.equal(env.storageMap.get('habits.todayHabitsSortMode'), 'unfinished_first');
    assert.equal(env.storageMap.get('habits.habitsSortMode'), 'rate_desc');

    const restored = new TrackerStore();
    try {
      restored.init();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(restored.filters.todayHabitsSortMode(), 'unfinished_first');
      assert.equal(restored.filters.habitsSortMode(), 'rate_desc');

      restored.filters.setTodayHabitsSortMode('reminder_time');
      restored.filters.setHabitsSortMode('newest');
      assert.equal(restored.filters.todayHabitsSortMode(), 'reminder_time');
      assert.equal(restored.filters.habitsSortMode(), 'newest');

      restored.filters.resetPreferencesToDefaults();
      assert.equal(restored.filters.todayHabitsSortMode(), 'default');
      assert.equal(restored.filters.habitsSortMode(), 'default');
      assert.equal(env.storageMap.has('habits.todayHabitsSortMode'), false);
      assert.equal(env.storageMap.has('habits.habitsSortMode'), false);
    } finally {
      restored.dispose();
    }
  } finally {
    store.dispose();
  }
});

test('TrackerStore updates hasGoogleToken immediately when token expires during sleep and preserves dirty during isRemoteUnchanged', async () => {
  const env = installTestGlobals();
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevNav = (globalThis as Record<string, unknown>).navigator;

  const docListeners = new Map<string, Set<() => void>>();
  const winListeners = new Map<string, Set<() => void>>();
  let visibilityState: 'visible' | 'hidden' = 'visible';

  const winObj = globalThis.window as unknown as Record<string, unknown>;
  winObj.addEventListener = (type: string, fn: () => void) => {
    const set = winListeners.get(type) ?? new Set();
    set.add(fn);
    winListeners.set(type, set);
  };
  winObj.removeEventListener = (type: string, fn: () => void) => {
    winListeners.get(type)?.delete(fn);
  };

  Object.defineProperty(globalThis, 'document', {
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, fn: () => void) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true },
    configurable: true,
    writable: true,
  });

  onTestFinished(() => {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
    if (prevNav === undefined) delete (globalThis as Record<string, unknown>).navigator;
    else Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    env.restore();
  });

  let now = 1_000_000;
  const session = new SessionManager({
    oauthClientId: 'test-client-id',
    nowFn: () => now,
    fetchFn: () => Promise.resolve(new Response(JSON.stringify({}), { status: 200 })),
    getGisOAuth2: () => ({
      initTokenClient: (cfg) => ({
        requestAccessToken: () =>
          cfg.callback({
            access_token: 'tok-sleep-test',
            expires_in: 3600,
            scope:
              'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.app.created',
          }),
      }),
      hasGrantedAllScopes: () => true,
    }),
  });

  let resolveUnchanged: ((val: boolean) => void) | null = null;
  let confirmUploadCalls = 0;
  const mockDriveSync = {
    resetUploadCache: () => {},
    isRemoteUnchanged: () =>
      new Promise<boolean>((resolve) => {
        resolveUnchanged = resolve;
      }),
    prepareSync: (_m: unknown, _t: unknown, local: DomainSnapshot) =>
      Promise.resolve({
        status: 'needs-upload-confirm',
        remoteFileId: null,
        remoteVersion: null,
        remoteModifiedTime: null,
        localChanged: false,
        mergedSnapshot: local,
        mergedBytes: packSnapshot(local),
        summary: {
          habitsCount: local.habits.length,
          checkinsCount: local.checkins.length,
          notesCount: local.notes.length,
          tasksCount: local.tasks.length,
          byteSize: 64,
        },
      } satisfies SyncPreparationResult),
    confirmAndUpload: () => {
      confirmUploadCalls += 1;
      return Promise.resolve();
    },
  } as unknown as DriveSyncService;

  const store = new TrackerStore({
    db: new HabitDatabase(),
    session,
    driveSync: mockDriveSync,
  });

  try {
    store.init();
    await store.domain.flushPendingWrites();
    await store.auth.selectGoogle();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.auth.hasGoogleToken(), true);
    assert.equal(store.drive.dirty(), false);

    // 1. Mutation made while isRemoteUnchanged() is in flight must not be wiped to dirty=false
    for (const fn of winListeners.get('online') ?? []) fn();
    await new Promise((r) => setTimeout(r, 10));
    const resolveCheck = resolveUnchanged as ((val: boolean) => void) | null;
    assert.ok(resolveCheck);

    await store.domain.quickAddTask('Edited mid-check', store.filters.todayDay());
    assert.equal(store.drive.dirty(), true);
    resolveCheck(true);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(confirmUploadCalls, 1);
    assert.equal(store.drive.dirty(), false);

    // 2. Simulate OS sleep past token expiry without the long setTimeout firing:
    // mutating immediately syncs hasGoogleToken -> false instead of sticking in "Saving..."
    now += 3600 * 1000;
    await store.domain.quickAddTask('After sleep edit', store.filters.todayDay());
    assert.equal(store.drive.dirty(), true);
    assert.equal(store.auth.hasGoogleToken(), false);

    // 3. Reconnect, sleep past expiry again, and return tab to visible without any edit:
    // visibilitychange immediately flips hasGoogleToken -> false
    await store.auth.reconnectGoogle();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(store.auth.hasGoogleToken(), true);
    assert.equal(store.drive.dirty(), false);

    now += 3600 * 1000;
    visibilityState = 'visible';
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    assert.equal(store.auth.hasGoogleToken(), false);
  } finally {
    store.dispose();
  }
});
