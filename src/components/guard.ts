import { sim } from '../engine/simulation'

/**
 * True if it is fine to replace the current scenario: either nothing was edited, or the user
 * agreed to discard the edits. `message` is the already-translated confirmation text.
 */
export function confirmDiscard(message: string): boolean {
  return !sim.getSnapshot().dirty || window.confirm(message)
}
