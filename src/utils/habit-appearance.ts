import {
  DEFAULT_HABIT_HEX,
  HabitIconId,
  isEmojiGrapheme,
  normalizeHabitEmoji,
  normalizeHabitHex,
  segmentGraphemes,
} from '../types/domain';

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
