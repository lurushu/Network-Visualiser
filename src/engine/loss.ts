import type { PacketSpec, Scenario } from './types'

/** Ticks after the original send at which an unacknowledged TCP segment is retransmitted. */
export const RTO_TICKS = 10
export const MAX_RETRIES = 3

/** Deterministic hash of (seed, key) into [0, 1) — mulberry32 over an FNV-1a string hash. */
export function hash01(seed: number, key: string): number {
  let h = 2166136261 ^ seed
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  let t = (h + 0x6d2b79f5) | 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Index of the node where link loss kills the packet, or undefined if it survives. */
export function lossHop(s: Scenario, p: PacketSpec, seed: number): number | undefined {
  if (s.forcedDrops?.includes(p.id) && p.path.length >= 2) return Math.ceil((p.path.length - 1) / 2) // lost mid-way
  for (let i = 0; i < p.path.length - 1; i++) {
    const a = p.path[i], b = p.path[i + 1]
    const loss = s.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.loss ?? 0
    if (loss > 0 && hash01(seed, `${p.id}:${i}`) < loss) return i + 1
  }
  return undefined
}

/**
 * Apply random link loss to every packet and add TCP retransmissions.
 * Pure and deterministic for a given seed. Packets already carrying `dropAtHop`
 * or marked `lossExempt` are left untouched. Call once on a pristine scenario.
 */
export function resolveLoss(s: Scenario, seed: number): Scenario {
  const out: PacketSpec[] = []
  const settle = (p: PacketSpec, retry: number) => {
    if (p.dropAtHop !== undefined || p.lossExempt) return void out.push(p)
    const drop = lossHop(s, p, seed)
    out.push(drop === undefined ? p : { ...p, dropAtHop: drop })
    if (drop !== undefined && p.headers.l3.protocol === 'TCP' && retry < MAX_RETRIES) {
      const base = p.id.replace(/-r\d+$/, '')
      settle({ ...p, id: `${base}-r${retry + 1}`, start: p.start + RTO_TICKS, dropAtHop: undefined,
        headers: { ...p.headers, payload: `${p.headers.payload} (retransmission #${retry + 1})` } }, retry + 1)
    }
  }
  s.packets.forEach((p) => settle(p, 0))
  return { ...s, packets: out }
}
