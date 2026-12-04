import type { PacketHeaders } from './types'

const macBytes = (m: string) => m.split(':').map((h) => parseInt(h, 16))
const ipBytes = (ip: string) => ip.split('.').map(Number)
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]

const ETHERTYPE: Record<string, number> = { ARP: 0x0806 }
const PROTO: Record<string, number> = { ICMP: 1, TCP: 6, UDP: 17, DNS: 17 }
const FLAG_BITS: Record<string, number> = { FIN: 1, SYN: 2, RST: 4, PSH: 8, ACK: 16 }

/**
 * Simplified wire image: Ethernet (14) + IPv4 (20, checksum left 0) + L4 ports/flags + payload.
 * Illustrative, not a full encoder — meant for the inspector's hex view.
 */
export function toBytes(h: PacketHeaders): number[] {
  const arp = h.l3.protocol === 'ARP'
  const eth = [...macBytes(h.l2.dstMac), ...macBytes(h.l2.srcMac), ...be16(arp ? ETHERTYPE.ARP : 0x0800)]
  const payload = [...new TextEncoder().encode(h.payload)]
  if (arp) return [...eth, ...payload]
  const flags = h.l4.flags.split(/[,\s]+/).reduce((acc, f) => acc | (FLAG_BITS[f] ?? 0), 0)
  const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
  const nums = h.l4.seq !== undefined || h.l4.ack !== undefined ? [...be32(h.l4.seq ?? 0), ...be32(h.l4.ack ?? 0)] : []
  const l4 = [...be16(h.l4.srcPort), ...be16(h.l4.dstPort), ...nums, flags]
  const ip = [
    0x45, 0, ...be16(20 + l4.length + payload.length), 0, 0, 0, 0,
    h.l3.ttl, PROTO[h.l3.protocol] ?? 0, 0, 0,
    ...ipBytes(h.l3.srcIp), ...ipBytes(h.l3.dstIp),
  ]
  return [...eth, ...ip, ...l4, ...payload]
}

export interface HexRow { offset: string; hex: string; ascii: string }

export function hexDump(bytes: number[], width = 8): HexRow[] {
  const rows: HexRow[] = []
  for (let i = 0; i < bytes.length; i += width) {
    const chunk = bytes.slice(i, i + width)
    rows.push({
      offset: i.toString(16).padStart(4, '0'),
      hex: chunk.map((b) => b.toString(16).padStart(2, '0')).join(' '),
      ascii: chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''),
    })
  }
  return rows
}
