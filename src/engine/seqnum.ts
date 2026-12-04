// Pure on purpose: scenarios.ts imports this (no simulation.ts import, to avoid a cycle).
import type { PacketSpec } from './types'

/** Bytes a data (PSH) packet of an authored scenario carries; sequence numbers advance by this much. */
export const AUTHORED_DATA_BYTES = 100

const flagSet = (f: string) => new Set(f.split(/[,\s]+/).filter(Boolean))
const endpoint = (ip: string, port: number) => `${ip}:${port}`

interface Side { isn?: number; next: number }

/**
 * Give the TCP packets of a hand-written scenario realistic sequence and acknowledgment numbers.
 * Packets must be in send order. SYN and FIN use one sequence number, data packets advance it by
 * AUTHORED_DATA_BYTES, a pure ACK or RST uses none. Retransmissions (ids ending -rN, or a repeated
 * SYN / SYN-ACK) reuse the original numbers instead of advancing them. Non-TCP packets and packets
 * that already carry numbers are left alone.
 */
export function numbered(packets: PacketSpec[]): PacketSpec[] {
  const conns = new Map<string, { idx: number; sides: Map<string, Side> }>()
  return packets.map((p) => {
    if (p.headers.l3.protocol !== 'TCP' || p.headers.l4.seq !== undefined) return p
    const src = endpoint(p.headers.l3.srcIp, p.headers.l4.srcPort)
    const dst = endpoint(p.headers.l3.dstIp, p.headers.l4.dstPort)
    const key = [src, dst].sort().join('|')
    let c = conns.get(key)
    if (!c) conns.set(key, (c = { idx: conns.size, sides: new Map() }))
    const side = (k: string) => c!.sides.get(k) ?? (c!.sides.set(k, { next: 0 }), c!.sides.get(k)!)
    const me = side(src), peer = side(dst)
    const flags = flagSet(p.headers.l4.flags)
    const retx = /-r\d+$/.test(p.id)
    const isn = (isClient: boolean) => (isClient ? 1000 : 5000) + c!.idx * 10000
    let seq: number, ack: number | undefined
    if (flags.has('SYN')) {
      if (me.isn === undefined) { me.isn = isn(!flags.has('ACK')); me.next = me.isn + 1 }
      seq = me.isn
      ack = flags.has('ACK') ? peer.next : undefined
    } else {
      seq = retx && me.next >= AUTHORED_DATA_BYTES ? me.next - (flags.has('PSH') ? AUTHORED_DATA_BYTES : flags.has('FIN') ? 1 : 0) : me.next
      ack = flags.has('ACK') ? peer.next : undefined
      if (!retx) me.next += flags.has('PSH') ? AUTHORED_DATA_BYTES : flags.has('FIN') ? 1 : 0
    }
    return { ...p, headers: { ...p.headers, l4: { ...p.headers.l4, seq, ...(ack !== undefined ? { ack } : {}) } } }
  })
}
