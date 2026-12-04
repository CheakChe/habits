import { DEFAULT_HABIT_HEX, HABIT_ICON_IDS, HabitBadge, HabitIconId } from '../types/domain';

export type { HabitIconId };

export interface HabitIconOption {
  id: HabitIconId;
  label: string;
}

export const HABIT_ICONS: HabitIconOption[] = [
  { id: 'run', label: 'Run' },
  { id: 'dumbbell', label: 'Workout' },
  { id: 'droplet', label: 'Water' },
  { id: 'book', label: 'Read' },
  { id: 'brain', label: 'Focus' },
  { id: 'moon', label: 'Sleep' },
  { id: 'sun', label: 'Morning' },
  { id: 'heart', label: 'Health' },
  { id: 'pill', label: 'Supplement' },
  { id: 'leaf', label: 'Nutrition' },
  { id: 'code', label: 'Code' },
  { id: 'music', label: 'Music' },
  { id: 'brush', label: 'Clean' },
  { id: 'target', label: 'Goal' },
  { id: 'flame', label: 'Streak' },
  { id: 'sparkles', label: 'Mindful' },
];

export const HABIT_EMOJIS = [
  '💪',
  '🏃',
  '💧',
  '📖',
  '🧘',
  '😴',
  '💊',
  '🥗',
  '🧠',
  '✍️',
  '🎯',
  '🔥',
  '☀️',
  '🎵',
  '🧹',
  '💻',
  '🦷',
  '🚶',
] as const;

const HABIT_ICON_ID_SET = new Set<string>(HABIT_ICON_IDS);
const EMOJI_GRAPHEME_REGEX =
  /^(\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)/u;
const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(text), (seg) => seg.segment);
  }
  return Array.from(text);
}

function isEmojiGrapheme(grapheme: string): boolean {
  if (!grapheme) return false;
  return EMOJI_GRAPHEME_REGEX.test(grapheme);
}

function normalizeHabitEmoji(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n\t|]/g, '').trim();
  if (!cleaned) return null;
  const graphemes = segmentGraphemes(cleaned);
  if (graphemes.length === 0) return null;
  const first = graphemes[0];
  return isEmojiGrapheme(first) ? first : null;
}

function normalizeHabitHex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;

  if (/^[0-9a-fA-F]{3}$/.test(withoutHash)) {
    const expanded = withoutHash
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }

  if (/^[0-9a-fA-F]{6}$/.test(withoutHash)) {
    return `#${withoutHash.toUpperCase()}`;
  }

  return null;
}

function normalizeHabitBadge(value: unknown): HabitBadge | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as { kind?: unknown; id?: unknown; value?: unknown };
  if (candidate.kind === 'icon') {
    if (typeof candidate.id === 'string' && HABIT_ICON_ID_SET.has(candidate.id)) {
      return { kind: 'icon', id: candidate.id as HabitIconId };
    }
    return undefined;
  }
  if (candidate.kind === 'emoji') {
    const emoji = normalizeHabitEmoji(candidate.value);
    return emoji ? { kind: 'emoji', value: emoji } : undefined;
  }
  return undefined;
}

export function normalizeHabitAppearance(
  rawColor: unknown,
  rawBadge?: unknown
): { color: string; badge?: HabitBadge } {
  const color = normalizeHabitHex(rawColor) ?? DEFAULT_HABIT_HEX;
  const badge = normalizeHabitBadge(rawBadge);
  return badge ? { color, badge } : { color };
}

export class HabitAppearance {
  public static normalizeHex(raw: string): string | null {
    return normalizeHabitHex(raw);
  }

  /**
   * Extracts a single valid Unicode emoji grapheme cluster from user input (supports ZWJ, skin tones, flags, keycaps).
   * When multiple emoji graphemes are present (e.g. appending from an OS emoji picker), returns the last valid emoji.
   */
  public static extractEmojiInput(raw: string): string | null {
    const cleaned = raw.replace(/[\r\n\t|]/g, '').trim();
    if (!cleaned) return null;
    const graphemes = segmentGraphemes(cleaned);
    if (graphemes.length === 0) return null;
    if (graphemes.every((g) => isEmojiGrapheme(g))) {
      return graphemes[graphemes.length - 1];
    }
    return normalizeHabitEmoji(cleaned);
  }

  public static getContrastTextColor(hex: string): '#FFFFFF' | '#0A0B0E' {
    const normalized = normalizeHabitHex(hex) ?? DEFAULT_HABIT_HEX;
    const r = Number.parseInt(normalized.slice(1, 3), 16);
    const g = Number.parseInt(normalized.slice(3, 5), 16);
    const b = Number.parseInt(normalized.slice(5, 7), 16);
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    return luminance > 175 ? '#0A0B0E' : '#FFFFFF';
  }
}
