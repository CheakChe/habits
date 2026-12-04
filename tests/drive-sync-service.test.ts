import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { ConcurrentSyncError, DriveSyncService } from '../src/sync/drive-sync-service';
import { packSnapshot, unpackSnapshot } from '../src/sync/snapshot-codec';
import { DomainSnapshot } from '../src/types/domain';
import { AuthError, NonRetryableError } from '../src/utils/helpers';

function resolveFetchUrl(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function makeSnapshot(overrides?: Partial<DomainSnapshot>): DomainSnapshot {
  return {
    habits: overrides?.habits ?? [
      {
        id: 'h-1',
        name: 'Run',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    checkins: overrides?.checkins ?? [],
    notes: overrides?.notes ?? [],
    tasks: overrides?.tasks ?? [],
  };
}

function extractMultipartPayload(
  body: Uint8Array,
  contentType: string
): {
  metadata: Record<string, unknown>;
  snapshotBytes: Uint8Array;
} {
  const match = /boundary=([^\s;]+)/.exec(contentType);
  assert.ok(match, 'Expected multipart boundary header');
  const boundary = match[1];
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const headerEndMarker = encoder.encode('Content-Type: application/octet-stream\r\n\r\n');
  let octetHeaderIdx = -1;
  for (let i = 0; i <= body.byteLength - headerEndMarker.byteLength; i++) {
    let allMatch = true;
    for (let j = 0; j < headerEndMarker.byteLength; j++) {
      if (body[i + j] !== headerEndMarker[j]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      octetHeaderIdx = i;
      break;
    }
  }
  assert.ok(octetHeaderIdx >= 0, 'Expected octet-stream part header');

  const preambleText = decoder.decode(body.subarray(0, octetHeaderIdx));
  const jsonStart = preambleText.indexOf('{');
  const jsonEnd = preambleText.lastIndexOf('}');
  const metadata = JSON.parse(preambleText.slice(jsonStart, jsonEnd + 1)) as Record<
    string,
    unknown
  >;

  const trailer = encoder.encode(`\r\n--${boundary}--`);
  const payloadStart = octetHeaderIdx + headerEndMarker.byteLength;
  const payloadEnd = body.byteLength - trailer.byteLength;
  const snapshotBytes = body.slice(payloadStart, payloadEnd);
  return { metadata, snapshotBytes };
}

test('DriveSyncService enforces google mode and non-empty access token', async () => {
  const service = new DriveSyncService();
  const snap = makeSnapshot();

  await assert.rejects(
    () => service.prepareSync('guest', 'token', snap),
    (err: unknown) => err instanceof NonRetryableError && /Google Drive mode/.test(err.message)
  );

  await assert.rejects(
    () => service.prepareSync(null, 'token', snap),
    (err: unknown) => err instanceof NonRetryableError
  );

  await assert.rejects(
    () => service.prepareSync('google', null, snap),
    (err: unknown) => err instanceof NonRetryableError && /expired/i.test(err.message)
  );
});

test('DriveSyncService creates remote snapshot via POST on first sync and skips duplicate uploads', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const requests: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: Uint8Array;
  }[] = [];

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body instanceof Uint8Array ? init.body : undefined;
    requests.push({ url, method, headers, body });

    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }
    if (method === 'POST' && url.includes('uploadType=multipart')) {
      return Promise.resolve(
        new Response(JSON.stringify({ id: 'file-123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  const service = new DriveSyncService();
  const local = makeSnapshot();

  const prep = await service.prepareSync('google', 'tok-abc', local);
  assert.equal(prep.status, 'needs-upload-confirm');
  assert.equal(prep.remoteFileId, null);
  assert.equal(prep.localChanged, false);
  assert.equal(prep.summary.habitsCount, 1);

  await service.confirmAndUpload('google', 'tok-abc', prep);

  const postReq = requests.find((r) => r.method === 'POST');
  assert.ok(postReq);
  assert.equal(postReq.headers.Authorization, 'Bearer tok-abc');
  assert.ok(postReq.body);
  const { metadata, snapshotBytes } = extractMultipartPayload(
    postReq.body,
    postReq.headers['Content-Type']
  );
  assert.deepEqual(metadata.parents, ['appDataFolder']);
  assert.equal(metadata.name, 'habits-snapshot.bin');
  assert.deepEqual(unpackSnapshot(snapshotBytes), local);

  // If confirmAndUpload is called again with an existing remoteFileId and identical cached bytes, it is a no-op
  const prepWithId = { ...prep, remoteFileId: 'file-123' };
  const beforeCount = requests.length;
  await service.confirmAndUpload('google', 'tok-abc', prepWithId);
  assert.equal(requests.length, beforeCount);
});

test('DriveSyncService merges remote changes cleanly without uploading when remote already matches merged state', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const remoteSnapshot = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Updated on phone',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 5000,
      },
    ],
  });
  const remoteBytes = packSnapshot(remoteSnapshot);

  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'file-1',
                name: 'habits-snapshot.bin',
                version: '7',
                modifiedTime: '2026-11-20T12:00:00Z',
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (url.includes('/file-1?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(remoteBytes), { status: 200 }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  };

  const service = new DriveSyncService();
  const olderLocal = makeSnapshot();
  const prep = await service.prepareSync('google', 'tok-1', olderLocal);

  assert.equal(prep.status, 'up-to-date');
  assert.equal(prep.localChanged, true);
  assert.equal(prep.mergedSnapshot.habits[0].name, 'Updated on phone');
});

test('DriveSyncService detects optimistic concurrency conflicts before POST/PATCH and on HTTP 412', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  // Case 1: Remote file created while user was confirming initial upload
  let lookupCall = 0;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      lookupCall += 1;
      const files =
        lookupCall === 1 ? [] : [{ id: 'race-file', name: 'habits-snapshot.bin', version: '1' }];
      return Promise.resolve(new Response(JSON.stringify({ files }), { status: 200 }));
    }
    return Promise.reject(new Error(`Should not attempt upload on concurrent create: ${url}`));
  };

  const service = new DriveSyncService();
  const prepNew = await service.prepareSync('google', 'tok', makeSnapshot());
  await assert.rejects(
    () => service.confirmAndUpload('google', 'tok', prepNew),
    (err: unknown) => err instanceof ConcurrentSyncError
  );

  // Case 2: Remote version changed before PATCH
  const remoteBytes = packSnapshot(makeSnapshot());
  let lookupVersionCall = 0;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      lookupVersionCall += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'file-1',
                name: 'habits-snapshot.bin',
                version: lookupVersionCall === 1 ? '10' : '11',
                modifiedTime: '2026-11-20T12:00:00Z',
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (url.includes('alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(remoteBytes), { status: 200 }));
    }
    return Promise.reject(new Error(`Should not PATCH when version changed: ${url}`));
  };

  const localNewer = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Edited locally',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 9000,
      },
    ],
  });
  const service2 = new DriveSyncService();
  const prepPatch = await service2.prepareSync('google', 'tok', localNewer);
  assert.equal(prepPatch.status, 'needs-upload-confirm');
  await assert.rejects(
    () => service2.confirmAndUpload('google', 'tok', prepPatch),
    (err: unknown) => err instanceof ConcurrentSyncError
  );

  // Case 3: HTTP 412 during PATCH
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';
    if (url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [{ id: 'file-1', name: 'habits-snapshot.bin', version: '10' }],
          }),
          { status: 200 }
        )
      );
    }
    if (url.includes('alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(remoteBytes), { status: 200 }));
    }
    if (method === 'PATCH') {
      return Promise.resolve(new Response('Precondition failed', { status: 412 }));
    }
    return Promise.reject(new Error(`Unexpected request: ${method} ${url}`));
  };

  const service3 = new DriveSyncService();
  const prep412 = await service3.prepareSync('google', 'tok', localNewer);
  await assert.rejects(
    () => service3.confirmAndUpload('google', 'tok', prep412),
    (err: unknown) => err instanceof ConcurrentSyncError
  );
});

test('DriveSyncService protects local data on corrupt/empty remote snapshots and maps HTTP status errors', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  // Corrupt remote bytes
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(JSON.stringify({ files: [{ id: 'bad-file', name: 'habits-snapshot.bin' }] }), {
          status: 200,
        })
      );
    }
    if (url.includes('alt=media')) {
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4, 5]), { status: 200 }));
    }
    return Promise.reject(new Error(`Unexpected: ${url}`));
  };

  const service = new DriveSyncService();
  await assert.rejects(
    () => service.prepareSync('google', 'tok', makeSnapshot()),
    (err: unknown) => err instanceof NonRetryableError && /could not be read/i.test(err.message)
  );

  // Empty remote file
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ files: [{ id: 'empty-file', name: 'habits-snapshot.bin' }] }),
          { status: 200 }
        )
      );
    }
    if (url.includes('alt=media')) {
      return Promise.resolve(new Response(new Uint8Array([]), { status: 200 }));
    }
    return Promise.reject(new Error(`Unexpected: ${url}`));
  };

  await assert.rejects(
    () => service.prepareSync('google', 'tok', makeSnapshot()),
    (err: unknown) => err instanceof NonRetryableError && /empty/i.test(err.message)
  );

  // 401 unauthorized is non-retryable and triggers authorization error message
  let authAttempts = 0;
  globalThis.fetch = (): Promise<Response> => {
    authAttempts += 1;
    return Promise.resolve(new Response('Unauthorized', { status: 401 }));
  };

  await assert.rejects(
    () => service.prepareSync('google', 'tok', makeSnapshot()),
    (err: unknown) => err instanceof NonRetryableError && /authorization/i.test(err.message)
  );
  assert.equal(authAttempts, 1);
});

test('DriveSyncService consolidates duplicate habits-snapshot.bin files and cleans them up after upload', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const snapNewerRemote = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Primary Habit',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
    checkins: [{ habitId: 'h-1', dayIndex: 20770, done: true, updatedAt: 2000 }],
  });

  const snapDuplicateRemote = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Primary Habit',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 1500,
      },
      {
        id: 'h-2',
        name: 'Lost Duplicate Habit',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 3000,
        updatedAt: 3000,
      },
    ],
  });

  const primaryBytes = packSnapshot(snapNewerRemote);
  const dupBytes = packSnapshot(snapDuplicateRemote);
  const deletedFileIds: string[] = [];
  let patchPayload: Uint8Array | undefined;

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';

    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'dup-old',
                name: 'habits-snapshot.bin',
                version: '1',
                modifiedTime: '2026-11-20T10:00:00Z',
              },
              {
                id: 'primary-new',
                name: 'habits-snapshot.bin',
                version: '4',
                modifiedTime: '2026-11-20T12:00:00Z',
              },
              {
                id: 'dup-empty',
                name: 'habits-snapshot.bin',
                version: '1',
                modifiedTime: '2026-11-20T09:00:00Z',
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('/primary-new?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(primaryBytes), { status: 200 }));
    }
    if (method === 'GET' && url.includes('/dup-old?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(dupBytes), { status: 200 }));
    }
    if (method === 'GET' && url.includes('/dup-empty?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array([]), { status: 200 }));
    }
    if (method === 'PATCH' && url.includes('/primary-new?uploadType=multipart')) {
      const { snapshotBytes } = extractMultipartPayload(
        init!.body as Uint8Array,
        (init!.headers as Record<string, string>)['Content-Type']
      );
      patchPayload = snapshotBytes;
      return Promise.resolve(
        new Response(JSON.stringify({ id: 'primary-new', version: '5' }), { status: 200 })
      );
    }
    if (method === 'DELETE' && url.includes('/files/dup-')) {
      deletedFileIds.push(url.split('/files/')[1]);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (method === 'GET' && url.includes('/primary-new/revisions')) {
      return Promise.resolve(
        new Response(JSON.stringify({ revisions: [{ id: '1' }] }), { status: 200 })
      );
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  const service = new DriveSyncService();
  const prep = await service.prepareSync('google', 'tok', makeSnapshot());
  assert.equal(prep.status, 'needs-upload-confirm');
  assert.equal(prep.remoteFileId, 'primary-new');
  assert.deepEqual(prep.duplicateFileIds, ['dup-old', 'dup-empty']);
  assert.equal(prep.mergedSnapshot.habits.length, 2);
  assert.ok(prep.mergedSnapshot.habits.some((h) => h.name === 'Lost Duplicate Habit'));
  assert.equal(prep.mergedSnapshot.checkins.length, 1);

  await service.confirmAndUpload('google', 'tok', prep);
  assert.ok(patchPayload);
  assert.equal(unpackSnapshot(patchPayload).habits.length, 2);
  assert.deepEqual(deletedFileIds.sort(), ['dup-empty', 'dup-old']);
});

test('DriveSyncService prunes old revisions beyond keep limit after PATCH and leaves pinned revisions intact', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const remoteBytes = packSnapshot(makeSnapshot());
  const localNewer = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Updated Habit',
        color: '#3B82F6',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 5000,
      },
    ],
  });

  // 13 revisions returned oldest-first: rev 1..13, with rev-2 pinned keepForever
  const revisions = Array.from({ length: 13 }, (_, idx) => ({
    id: String(idx + 1),
    modifiedTime: new Date(1_700_000_000_000 + idx * 60_000).toISOString(),
    size: '128',
    keepForever: idx + 1 === 2,
  }));

  const deletedRevisionIds: string[] = [];

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';

    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [{ id: 'file-1', name: 'habits-snapshot.bin', version: '13' }],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('/file-1?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(remoteBytes), { status: 200 }));
    }
    if (method === 'PATCH') {
      return Promise.resolve(
        new Response(JSON.stringify({ id: 'file-1', version: '14' }), { status: 200 })
      );
    }
    if (method === 'GET' && url.includes('/file-1/revisions?')) {
      return Promise.resolve(new Response(JSON.stringify({ revisions }), { status: 200 }));
    }
    if (method === 'DELETE' && url.includes('/file-1/revisions/')) {
      deletedRevisionIds.push(url.split('/revisions/')[1]);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  const service = new DriveSyncService();
  const prep = await service.prepareSync('google', 'tok', localNewer);
  await service.confirmAndUpload('google', 'tok', prep);

  // Kept newest 10 (ids 13..4) and pinned id 2 -> only ids 3 and 1 should be deleted
  assert.deepEqual(deletedRevisionIds.sort(), ['1', '3']);
});

test('DriveSyncService lists, inspects, and restores historical revisions cleanly', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const rev1Snap = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Clean Old State',
        color: '#22C55E',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      },
    ],
  });
  const rev2HeadSnap = makeSnapshot({
    habits: [
      {
        id: 'h-1',
        name: 'Broken Newer State',
        color: '#EF4444',
        weekdays: 127,
        weeklyTarget: null,
        startDay: 20770,
        archivedAt: 9000,
        createdAt: 1000,
        updatedAt: 9000,
      },
    ],
  });
  const rev1Bytes = packSnapshot(rev1Snap);
  const rev2Bytes = packSnapshot(rev2HeadSnap);
  let restoredPatchBytes: Uint8Array | undefined;

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';

    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [{ id: 'file-1', name: 'habits-snapshot.bin', version: '2' }],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('/file-1/revisions?')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            revisions: [
              {
                id: 'rev-1',
                modifiedTime: '2026-11-19T10:00:00Z',
                size: String(rev1Bytes.byteLength),
              },
              {
                id: 'rev-2',
                modifiedTime: '2026-11-20T10:00:00Z',
                size: String(rev2Bytes.byteLength),
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('/revisions/rev-1?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(rev1Bytes), { status: 200 }));
    }
    if (method === 'GET' && url.includes('/file-1?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(rev2Bytes), { status: 200 }));
    }
    if (method === 'PATCH' && url.includes('/file-1?uploadType=multipart')) {
      const { snapshotBytes } = extractMultipartPayload(
        init!.body as Uint8Array,
        (init!.headers as Record<string, string>)['Content-Type']
      );
      restoredPatchBytes = snapshotBytes;
      return Promise.resolve(
        new Response(JSON.stringify({ id: 'file-1', version: '3' }), { status: 200 })
      );
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  const service = new DriveSyncService();
  const list = await service.listRevisions('google', 'tok');
  assert.equal(list.fileId, 'file-1');
  assert.deepEqual(
    list.revisions.map((r) => r.id),
    ['rev-2', 'rev-1']
  );

  const inspected = await service.inspectRevision('google', 'tok', 'file-1', 'rev-1');
  assert.equal(inspected.summary.habitsCount, 1);
  assert.equal(inspected.snapshot.habits[0].name, 'Clean Old State');

  const restored = await service.restoreRevision('google', 'tok', 'file-1', 'rev-1', rev2HeadSnap);
  assert.equal(restored.restoredSnapshot.habits[0].name, 'Clean Old State');
  assert.ok(restored.restoredSnapshot.habits[0].updatedAt > 9000);
  assert.ok(restoredPatchBytes);
  assert.equal(unpackSnapshot(restoredPatchBytes).habits[0].name, 'Clean Old State');
});

test('DriveSyncService handles revision auth/empty/error states and tolerates cleanup failures', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const service = new DriveSyncService();

  // Mode and token enforcement on revision APIs
  await assert.rejects(() => service.listRevisions('guest', 'tok'), /Google Drive mode/);
  await assert.rejects(
    () => service.inspectRevision('google', null, 'f1', 'r1'),
    /session expired/
  );
  await assert.rejects(
    () => service.restoreRevision('google', '', 'f1', 'r1', makeSnapshot()),
    /session expired/
  );

  // Empty file list in listRevisions
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('spaces=appDataFolder')) {
      return Promise.resolve(new Response(JSON.stringify({ files: [] }), { status: 200 }));
    }
    if (url.includes('/revisions/rev-empty?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(0), { status: 200 }));
    }
    if (url.includes('/revisions/rev-404?alt=media')) {
      return Promise.resolve(new Response('not found', { status: 404 }));
    }
    return Promise.resolve(new Response('server error', { status: 500 }));
  };

  const emptyList = await service.listRevisions('google', 'tok');
  assert.equal(emptyList.fileId, null);
  assert.deepEqual(emptyList.revisions, []);

  await assert.rejects(
    () => service.inspectRevision('google', 'tok', 'file-1', 'rev-empty'),
    /empty/i
  );
  await assert.rejects(() => service.inspectRevision('google', 'tok', 'file-1', 'rev-404'), /404/);
});

test('DriveSyncService.deleteAllRemoteData deletes paginated appDataFolder files, tolerates 404, and resets upload cache', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  const service = new DriveSyncService();
  const snap = makeSnapshot();
  const snapBytes = packSnapshot(snap);
  const deletedIds: string[] = [];

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';

    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      if (url.includes('pageToken=page-2')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              files: [{ id: 'extra-2', name: 'old-extra.bin' }],
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('pageSize=100')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              files: [
                { id: 'snap-1', name: 'habits-snapshot.bin' },
                { id: 'extra-1', name: 'duplicate.bin' },
              ],
              nextPageToken: 'page-2',
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'snap-1',
                name: 'habits-snapshot.bin',
                version: '5',
                modifiedTime: '2026-12-01T10:00:00Z',
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.endsWith('/drive/v3/files/snap-1?alt=media')) {
      return Promise.resolve(new Response(new Uint8Array(snapBytes), { status: 200 }));
    }
    if (method === 'DELETE' && url.includes('/drive/v3/files/')) {
      const id = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? '';
      deletedIds.push(id);
      if (id === 'extra-1') {
        return Promise.resolve(new Response('Not found', { status: 404 }));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(new Response('unexpected', { status: 500 }));
  };

  // Prime remote cache via up-to-date prepareSync
  const prep = await service.prepareSync('google', 'tok', snap);
  assert.equal(prep.status, 'up-to-date');
  assert.equal(await service.isRemoteUnchanged('google', 'tok'), true);

  const count = await service.deleteAllRemoteData('google', 'tok');
  assert.equal(count, 3);
  assert.deepEqual(deletedIds, ['snap-1', 'extra-1', 'extra-2']);
  assert.equal(await service.isRemoteUnchanged('google', 'tok'), false);

  // Empty appDataFolder returns 0 cleanly
  globalThis.fetch = (): Promise<Response> =>
    Promise.resolve(new Response(JSON.stringify({ files: [] }), { status: 200 }));
  assert.equal(await service.deleteAllRemoteData('google', 'tok'), 0);

  // 401 surfaces AuthError
  globalThis.fetch = (): Promise<Response> =>
    Promise.resolve(new Response('Unauthorized', { status: 401 }));
  await assert.rejects(
    () => service.deleteAllRemoteData('google', 'tok'),
    (err: unknown) => err instanceof AuthError && err.reason === 'expired'
  );
});

test('DriveSyncService distinguishes AuthError (401/403 scope) from retryable 403 rateLimitExceeded and supports isRemoteUnchanged + skipPrecheck/skipRevisionPrune', async () => {
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
  });

  // 1. 401 -> AuthError('expired'); 403 permission -> AuthError('insufficient_scope')
  globalThis.fetch = (): Promise<Response> =>
    Promise.resolve(new Response('Unauthorized', { status: 401 }));
  const service = new DriveSyncService();
  await assert.rejects(
    () => service.prepareSync('google', 'tok', makeSnapshot()),
    (err: unknown) => err instanceof AuthError && err.reason === 'expired'
  );

  globalThis.fetch = (): Promise<Response> =>
    Promise.resolve(new Response('Forbidden insufficientPermissions', { status: 403 }));
  await assert.rejects(
    () => service.prepareSync('google', 'tok', makeSnapshot()),
    (err: unknown) => err instanceof AuthError && err.reason === 'insufficient_scope'
  );

  // 2. 403 rateLimitExceeded -> retryable Error (NOT AuthError, NOT NonRetryableError)
  let rateAttempts = 0;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (url.includes('habits-snapshot.bin')) {
      rateAttempts += 1;
      if (rateAttempts === 1) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }),
            { status: 403 }
          )
        );
      }
    }
    return Promise.resolve(new Response(JSON.stringify({ files: [] }), { status: 200 }));
  };
  const recoveredPrep = await service.prepareSync('google', 'tok', makeSnapshot());
  assert.equal(rateAttempts, 2);
  assert.equal(recoveredPrep.status, 'needs-upload-confirm');

  // 3. isRemoteUnchanged + confirmAndUpload skipPrecheck / skipRevisionPrune
  const serviceFast = new DriveSyncService();
  const snap = makeSnapshot();
  let mediaDownloadCount = 0;
  let revisionsListCount = 0;
  let metaQueryCount = 0;
  let remoteVersion = '10';
  let remoteModified = '2026-12-01T10:00:00Z';

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    const method = init?.method ?? 'GET';
    if (method === 'GET' && url.includes('spaces=appDataFolder')) {
      metaQueryCount += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'file-fast',
                name: 'habits-snapshot.bin',
                version: remoteVersion,
                modifiedTime: remoteModified,
              },
            ],
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('alt=media')) {
      mediaDownloadCount += 1;
      return Promise.resolve(new Response(new Uint8Array(packSnapshot(snap)), { status: 200 }));
    }
    if (method === 'PATCH' && url.includes('/upload/drive/v3/files/file-fast')) {
      remoteVersion = '11';
      remoteModified = '2026-12-01T10:05:00Z';
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'file-fast',
            version: remoteVersion,
            modifiedTime: remoteModified,
          }),
          { status: 200 }
        )
      );
    }
    if (method === 'GET' && url.includes('/revisions')) {
      revisionsListCount += 1;
      return Promise.resolve(new Response(JSON.stringify({ revisions: [] }), { status: 200 }));
    }
    return Promise.reject(new Error(`Unexpected: ${method} ${url}`));
  };

  // Before any sync, remote unchanged is false
  assert.equal(await serviceFast.isRemoteUnchanged('google', 'tok'), false);

  // Sync up-to-date caches remote metadata
  const upToDate = await serviceFast.prepareSync('google', 'tok', snap);
  assert.equal(upToDate.status, 'up-to-date');
  assert.equal(mediaDownloadCount, 1);

  // Matching version + modifiedTime returns true without alt=media download
  assert.equal(await serviceFast.isRemoteUnchanged('google', 'tok'), true);
  assert.equal(mediaDownloadCount, 1);

  // Upload with skipPrecheck + skipRevisionPrune skips precheck metadata query and revision pruning
  const localUpdated = makeSnapshot({
    habits: [{ ...snap.habits[0], name: 'Updated Fast', updatedAt: 9999 }],
  });
  const prepUpload = await serviceFast.prepareSync('google', 'tok', localUpdated);
  const metaBeforeUpload = metaQueryCount;
  await serviceFast.confirmAndUpload('google', 'tok', prepUpload, {
    skipPrecheck: true,
    skipRevisionPrune: true,
  });
  assert.equal(metaQueryCount, metaBeforeUpload);
  assert.equal(revisionsListCount, 0);

  // Cached metadata was updated from upload response, so isRemoteUnchanged is still true
  assert.equal(await serviceFast.isRemoteUnchanged('google', 'tok'), true);

  // Remote change invalidates isRemoteUnchanged; resetUploadCache clears metadata too
  remoteVersion = '12';
  assert.equal(await serviceFast.isRemoteUnchanged('google', 'tok'), false);
  serviceFast.resetUploadCache();
  assert.equal(await serviceFast.isRemoteUnchanged('google', 'tok'), false);
});
