import { sim } from '../engine/simulation'

/**
 * The browser's own "leave site?" prompt for a tab close/reload with unsaved edits. Browsers
 * ignore custom text, so this only has to call preventDefault().
 */
export function shouldWarnOnUnload(dirty: boolean, e: { preventDefault(): void; returnValue?: unknown }): boolean {
  if (!dirty) return false
  e.preventDefault()
  e.returnValue = '' // legacy browsers need a value to show the prompt
  return true
}

/**
 * True if it is fine to replace the current scenario: either nothing was edited, or the user
 * agreed to discard the edits. `message` is the already-translated confirmation text.
 */
export function confirmDiscard(message: string): boolean {
  return !sim.getSnapshot().dirty || window.confirm(message)
}
