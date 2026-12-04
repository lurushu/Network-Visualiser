// Packet timing, kept free of other engine imports so tcp.ts and others can use it without cycles.
import type { PacketSpec, Scenario } from './types'

/** Index of the last node the packet actually reaches. */
export const lastHop = (p: PacketSpec) => p.dropAtHop ?? p.path.length - 1

/** Ticks packet `p` needs to cross hop `i` (path[i] -> path[i+1]). */
export function hopDuration(s: Scenario, p: PacketSpec, i: number): number {
  const a = p.path[i], b = p.path[i + 1]
  const link = s.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))
  return (link?.latency ?? p.hopTicks) + (p.hopExtra?.[i] ?? 0)
}

/** Tick at which packet `p` arrives at path[i] (i = 0 is the departure tick). */
export function arrivalAt(s: Scenario, p: PacketSpec, i: number): number {
  let t = p.start
  for (let k = 0; k < i; k++) t += hopDuration(s, p, k)
  return t
}
