import { arrivalAt, eventsOf, lastHop } from './simulation'
import type { Scenario } from './types'

/**
 * One CSV cell. Quoted when it holds a comma, quote or newline. Cells that a spreadsheet would
 * run as a formula (leading = + @ or a minus followed by text) get a leading apostrophe: imported
 * scenario JSON is untrusted and its payload text ends up in these files.
 */
export function csvCell(v: string | number | undefined): string {
  let s = v === undefined ? '' : String(v)
  if (/^[=+@\t\r]/.test(s) || /^-[^\d.\s]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const csv = (rows: (string | number | undefined)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

/** Every packet of the simulated scenario (retransmissions and flow packets included), one row each. */
export function packetsCsv(s: Scenario): string {
  const header = ['id', 'start', 'end', 'status', 'path', 'src_mac', 'dst_mac', 'ethertype', 'src_ip', 'dst_ip', 'protocol', 'ttl', 'src_port', 'dst_port', 'flags', 'payload']
  const rows = s.packets.map((p) => {
    const dropped = p.dropAtHop !== undefined
    const h = p.headers
    return [
      p.id, p.start, arrivalAt(s, p, lastHop(p)),
      dropped ? `dropped at ${p.path[p.dropAtHop!]}${p.dropReason ? ` (${p.dropReason})` : ''}` : 'delivered',
      p.path.join(' > '),
      h.l2.srcMac, h.l2.dstMac, h.l2.etherType, h.l3.srcIp, h.l3.dstIp, h.l3.protocol, h.l3.ttl,
      h.l4.srcPort, h.l4.dstPort, h.l4.flags, h.payload,
    ]
  })
  return csv([header, ...rows])
}

/** The event log: every hop and drop in time order. */
export function eventsCsv(s: Scenario): string {
  return csv([
    ['tick', 'kind', 'reason', 'packet', 'from', 'to', 'protocol'],
    ...eventsOf(s).map((e) => [e.tick, e.kind, e.reason, e.packetId, e.from, e.to, e.protocol]),
  ])
}
