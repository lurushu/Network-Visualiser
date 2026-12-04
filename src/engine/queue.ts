import { arrivalAt } from './simulation'
import type { NetLink, Scenario } from './types'

/** Packets queued or in service on a bottleneck link at time t (derived from the packets' hopExtra). */
export function queueDepth(s: Scenario, link: NetLink, t: number): number {
  if (!link.serviceTicks) return 0
  let depth = 0
  for (const p of s.packets) {
    if (!p.hopExtra) continue
    for (let i = 0; i < p.hopExtra.length; i++) {
      const a = p.path[i], b = p.path[i + 1]
      if (!((a === link.a && b === link.b) || (a === link.b && b === link.a))) continue
      const enter = arrivalAt(s, p, i)
      if (p.hopExtra[i] > 0 && enter <= t && t < enter + p.hopExtra[i]) depth++
    }
  }
  return depth
}
