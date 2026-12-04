import type { PacketSpec, Scenario } from './types'

/**
 * TTL of packet `p` after it has been processed at each node of its path (index 0 = as sent).
 * Only routers decrement it, once per forwarding; switches are transparent and the destination
 * does not forward. A router where the packet expires (dropReason 'ttl') decrements to 0.
 * Returns undefined for packets without an IP TTL (ARP).
 */
export function ttlProfile(s: Scenario, p: PacketSpec): number[] | undefined {
  if (p.headers.l3.protocol === 'ARP') return undefined
  const out = [p.headers.l3.ttl]
  for (let i = 1; i < p.path.length; i++) {
    const router = s.nodes.find((n) => n.id === p.path[i])?.kind === 'router'
    const forwards = i < p.path.length - 1 || (p.dropReason === 'ttl' && i === p.dropAtHop)
    out.push(Math.max(0, out[i - 1] - (router && forwards ? 1 : 0)))
  }
  return out
}
