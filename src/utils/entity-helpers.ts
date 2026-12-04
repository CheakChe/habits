export function generateEntityUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function compareEntityStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareByCreatedAtAndId(
  a: { createdAt: number; id: string },
  b: { createdAt: number; id: string }
): number {
  return a.createdAt - b.createdAt || compareEntityStrings(a.id, b.id);
}

export function compareByHabitIdAndDay(
  a: { habitId: string; dayIndex: number },
  b: { habitId: string; dayIndex: number }
): number {
  return compareEntityStrings(a.habitId, b.habitId) || a.dayIndex - b.dayIndex;
}
