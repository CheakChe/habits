export function promisifyIdbRequest<T>(request: IDBRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function promisifyIdbTx(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function ensureHabitDatabaseSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains('habits')) {
    db.createObjectStore('habits', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('checkins')) {
    const checkins = db.createObjectStore('checkins', {
      keyPath: ['habitId', 'dayIndex'],
    });
    checkins.createIndex('by_habit', 'habitId', { unique: false });
    checkins.createIndex('by_day', 'dayIndex', { unique: false });
  }

  if (!db.objectStoreNames.contains('notes')) {
    const notes = db.createObjectStore('notes', {
      keyPath: ['habitId', 'dayIndex'],
    });
    notes.createIndex('by_habit', 'habitId', { unique: false });
    notes.createIndex('by_day', 'dayIndex', { unique: false });
  }

  if (!db.objectStoreNames.contains('tasks')) {
    db.createObjectStore('tasks', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('reminderSlots')) {
    db.createObjectStore('reminderSlots', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('settings')) {
    db.createObjectStore('settings', { keyPath: 'id' });
  }
}
