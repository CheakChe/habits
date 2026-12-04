import { For, JSX, Show } from 'solid-js';
import type { HabitBadge as HabitBadgeType } from '../../types/domain';
import { HABIT_EMOJIS, HABIT_ICONS, HabitAppearance } from '../../utils/habit-appearance';
import { HABIT_COLORS } from '../constants';
import { HabitBadge, HabitIconSvg } from '../HabitBadge';
import { CheckIcon } from '../Icons';

export interface HabitAppearanceSectionProps {
  habitName: string;
  accentColor: string;
  hexInput: string;
  isHexInputValid: boolean;
  badge: HabitBadgeType;
  badgeTab: 'none' | 'icon' | 'emoji';
  customEmojiInput: string;
  isCustomEmojiValid: boolean;
  onApplyColor: (hex: string) => void;
  onHexInput: (raw: string) => void;
  onHexBlur: () => void;
  onSelectBadgeTab: (tab: 'none' | 'icon' | 'emoji') => void;
  onSelectBadge: (badge: HabitBadgeType) => void;
  onCustomEmojiInput: (raw: string) => void;
  onCustomEmojiBlur: () => void;
}

export function HabitAppearanceSection(props: HabitAppearanceSectionProps): JSX.Element {
  return (
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="block shrink-0 text-xs font-medium text-ink-muted">Color &amp; Icon</span>
        <div class="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs text-ink-secondary">
          <HabitBadge color={props.accentColor} badge={props.badge} size="sm" />
          <span class="max-w-[200px] truncate" title={props.habitName.trim() || 'Preview'}>
            {props.habitName.trim() || 'Preview'}
          </span>
          <span
            class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
            style={{
              'background-color': props.accentColor,
              color: HabitAppearance.getContrastTextColor(props.accentColor),
            }}
            aria-hidden="true"
          >
            <CheckIcon class="h-3 w-3" />
          </span>
        </div>
      </div>

      {/* Preset swatches + native color picker + hex input */}
      <div class="flex flex-wrap items-center gap-2">
        <For each={HABIT_COLORS}>
          {(preset) => {
            const selected = () => props.accentColor.toLowerCase() === preset.hex.toLowerCase();
            return (
              <button
                type="button"
                onClick={() => props.onApplyColor(preset.hex)}
                aria-label={preset.label}
                aria-pressed={selected()}
                class={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform ${
                  selected()
                    ? 'scale-105 ring-2 ring-white ring-offset-2 ring-offset-surface'
                    : 'opacity-80 hover:opacity-100'
                }`}
                style={{ 'background-color': preset.hex }}
              />
            );
          }}
        </For>

        <label
          title="Pick custom color"
          class="relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full ring-1 ring-white/25 transition-all hover:ring-white/60"
          style={{
            background:
              'conic-gradient(from 0deg, #EF4444, #F59E0B, #22C55E, #14B8A6, #3B82F6, #A855F7, #F43F5E, #EF4444)',
          }}
        >
          <input
            type="color"
            aria-label="Custom color picker"
            value={props.accentColor}
            onInput={(e) => props.onApplyColor(e.currentTarget.value)}
            class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
          <span
            class="pointer-events-none h-3.5 w-3.5 rounded-full border border-black/40"
            style={{ 'background-color': props.accentColor }}
          />
        </label>

        <input
          type="text"
          value={props.hexInput}
          onInput={(e) => props.onHexInput(e.currentTarget.value)}
          onBlur={() => props.onHexBlur()}
          maxlength={7}
          spellcheck={false}
          aria-label="Hex color code"
          placeholder="#3B82F6"
          class={`ml-auto h-8 w-24 rounded-lg border bg-canvas px-2.5 font-mono text-xs text-ink uppercase focus:outline-none ${
            props.isHexInputValid
              ? 'border-white/[0.1] focus:border-accent'
              : 'border-danger/60 focus:border-danger'
          }`}
        />
      </div>

      {/* Badge mode: Dot / Built-in Icons / Emoji */}
      <div class="space-y-2.5 rounded-2xl border border-white/[0.08] bg-canvas p-2.5">
        <div class="grid grid-cols-3 gap-1 rounded-xl bg-surface p-0.5">
          <button
            type="button"
            onClick={() => props.onSelectBadgeTab('none')}
            class={`h-7 cursor-pointer rounded-lg text-xs font-medium transition-colors ${
              props.badgeTab === 'none'
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-subtle hover:text-ink'
            }`}
          >
            Color Dot
          </button>
          <button
            type="button"
            onClick={() => props.onSelectBadgeTab('icon')}
            class={`h-7 cursor-pointer rounded-lg text-xs font-medium transition-colors ${
              props.badgeTab === 'icon'
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-subtle hover:text-ink'
            }`}
          >
            Icons
          </button>
          <button
            type="button"
            onClick={() => props.onSelectBadgeTab('emoji')}
            class={`h-7 cursor-pointer rounded-lg text-xs font-medium transition-colors ${
              props.badgeTab === 'emoji'
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-subtle hover:text-ink'
            }`}
          >
            Emoji
          </button>
        </div>

        <Show when={props.badgeTab === 'icon'}>
          <div class="grid grid-cols-8 gap-1.5">
            <For each={HABIT_ICONS}>
              {(opt) => {
                const selected = () =>
                  props.badge.kind === 'icon' &&
                  (props.badge as { kind: 'icon'; id: string }).id === opt.id;
                return (
                  <button
                    type="button"
                    title={opt.label}
                    aria-label={`Icon ${opt.label}`}
                    aria-pressed={selected()}
                    onClick={() => props.onSelectBadge({ kind: 'icon', id: opt.id })}
                    class={`flex h-9 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                      selected()
                        ? 'border-accent bg-surface-elevated'
                        : 'border-white/[0.06] bg-surface text-ink-muted hover:border-white/20 hover:text-ink'
                    }`}
                    style={selected() ? { color: props.accentColor } : undefined}
                  >
                    <HabitIconSvg id={opt.id} class="h-4 w-4" />
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <Show when={props.badgeTab === 'emoji'}>
          <div class="space-y-2">
            <div class="grid grid-cols-6 gap-1.5 sm:grid-cols-9">
              <For each={HABIT_EMOJIS}>
                {(em) => {
                  const selected = () => {
                    const badge = props.badge;
                    return badge.kind === 'emoji' && badge.value === em;
                  };
                  return (
                    <button
                      type="button"
                      aria-label={`Emoji ${em}`}
                      aria-pressed={selected()}
                      onClick={() => {
                        props.onSelectBadge({ kind: 'emoji', value: em });
                      }}
                      class={`flex h-9 cursor-pointer items-center justify-center rounded-lg border text-base transition-colors ${
                        selected()
                          ? 'border-accent bg-surface-elevated'
                          : 'border-white/[0.06] bg-surface hover:border-white/20'
                      }`}
                    >
                      {em}
                    </button>
                  );
                }}
              </For>
            </div>

            <div class="flex items-center gap-2 pt-0.5">
              <input
                type="text"
                value={props.customEmojiInput}
                onInput={(e) => props.onCustomEmojiInput(e.currentTarget.value)}
                onBlur={() => props.onCustomEmojiBlur()}
                aria-label="Custom emoji"
                placeholder="Or paste / type any emoji..."
                class={`h-9 min-w-0 flex-1 rounded-lg border bg-surface px-3 text-sm text-ink placeholder:text-xs placeholder:text-ink-faint focus:outline-none ${
                  props.isCustomEmojiValid
                    ? 'border-white/[0.08] focus:border-accent'
                    : 'border-danger/60 focus:border-danger'
                }`}
              />
              <span class="shrink-0 text-[11px] text-ink-subtle">Any Unicode emoji</span>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
