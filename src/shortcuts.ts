export type ShortcutAction = 'toggle' | 'reset' | 'forward' | 'back'

/** Elements the user types into or picks from: they own every key, so no global shortcut may fire. */
const TEXT_LIKE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
/** Elements that Space/Enter activate natively: Space must reach them instead of toggling playback. */
const ACTIVATABLE = 'button, a[href], summary, [role="button"]'

/** The event target is an EventTarget: it can be `window`/`document`, which have no closest(). */
const matches = (target: unknown, selector: string): boolean =>
  typeof (target as { closest?: unknown } | null)?.closest === 'function' &&
  Boolean((target as { closest(s: string): unknown }).closest(selector))

/**
 * Which playback action (if any) a key press means. Pure so it can be tested without a DOM:
 * `target` only needs a `closest()` (anything else, e.g. `window`, counts as a neutral target).
 */
export function shortcutFor(e: { key: string; code: string; target: unknown }): ShortcutAction | undefined {
  if (matches(e.target, TEXT_LIKE)) return undefined
  if (e.code === 'Space') return matches(e.target, ACTIVATABLE) ? undefined : 'toggle'
  if (e.key === 'r' || e.key === 'R') return 'reset'
  if (e.key === 'ArrowRight') return 'forward'
  if (e.key === 'ArrowLeft') return 'back'
  return undefined
}
