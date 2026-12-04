import { arrivalAt, lastHop } from './simulation'
import type { FlowSpec, PacketSpec, Scenario } from './types'

export interface FlowStats {
  flowId: string
  kind: 'tcp' | 'udp'
  segments: number
  /** data packets that have left the sender, retransmissions included */
  sent: number
  /** distinct segments that have reached the receiver */
  delivered: number
  /** data packets that were lost on the way (already dropped by time t) */
  lost: number
  retransmissions: number
  /** tick at which the last missing segment arrived; undefined until everything is delivered */
  completedAt?: number
}

const DATA = /^(.*)-(?:seg|dg)(\d+)(-r\d+)?$/

/** Per-flow counters as of time t, derived from the simulated packets. */
export function flowStats(s: Scenario, f: FlowSpec, t: number): FlowStats {
  const mine = s.packets.flatMap((p) => {
    const m = DATA.exec(p.id)
    return m && m[1] === f.id ? [{ p, seq: Number(m[2]), retx: Boolean(m[3]) }] : []
  })
  const sent = mine.filter(({ p }) => p.start <= t)
  const dropTick = (p: PacketSpec) => arrivalAt(s, p, lastHop(p))
  const firstArrival = new Map<number, number>()
  for (const { p, seq } of mine) {
    if (p.dropAtHop !== undefined) continue
    const at = dropTick(p)
    firstArrival.set(seq, Math.min(at, firstArrival.get(seq) ?? Infinity))
  }
  const delivered = [...firstArrival.values()].filter((at) => at <= t).length
  const all = firstArrival.size === f.segments
  return {
    flowId: f.id,
    kind: f.kind ?? 'tcp',
    segments: f.segments,
    sent: sent.length,
    delivered,
    lost: sent.filter(({ p }) => p.dropAtHop !== undefined && dropTick(p) <= t).length,
    retransmissions: sent.filter((x) => x.retx).length,
    completedAt: all && Math.max(...firstArrival.values()) <= t ? Math.max(...firstArrival.values()) : undefined,
  }
}
