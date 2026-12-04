// Pure; no simulation.ts import (scenarios.ts imports this).
import { arrivalAt, lastHop } from './timing'
import type { Scenario, TlsCert, TlsConfig } from './types'

export interface TlsAlert {
  code: number
  name: string
}

/**
 * What a client does with a presented certificate: the first problem found, or null if it is acceptable.
 * Order follows what a browser reports: who signed it, whether it is still valid, then whether it is for this site.
 */
export function verifyCert(cfg: Pick<TlsConfig, 'sni' | 'today' | 'trusted'>, cert: TlsCert): TlsAlert | null {
  if (!cfg.trusted.includes(cert.issuer)) return { code: 48, name: 'unknown_ca' }
  if (cert.notAfter < cfg.today) return { code: 45, name: 'certificate_expired' }
  if (cert.subject.toLowerCase() !== cfg.sni.toLowerCase()) return { code: 42, name: 'bad_certificate' }
  return null
}

export type TlsStatus = 'none' | 'handshaking' | 'secure' | 'failed'

/** The state of the TLS session at time t, from the records that have travelled. */
export function tlsStatus(s: Scenario, t: number): TlsStatus {
  const recs = s.packets.filter((p) => p.tls)
  if (recs.length === 0) return 'none'
  const arrived = (p: (typeof recs)[number]) => arrivalAt(s, p, lastHop(p)) <= t
  if (recs.some((p) => p.tls!.record === 'Alert' && p.start <= t)) return 'failed'
  if (recs.some((p) => p.tls!.record === 'Finished' && arrived(p))) return 'secure'
  return recs.some((p) => p.start <= t) ? 'handshaking' : 'none'
}

/** The node path the TLS session runs over (the ClientHello's path), for drawing the tunnel. */
export function tlsPath(s: Scenario): string[] {
  return s.packets.find((p) => p.tls?.record === 'ClientHello')?.path ?? []
}

/** Deterministic stand-in for ciphertext: hex bytes derived from the packet id and plaintext (not real crypto). */
export function fakeCiphertext(id: string, plaintext: string, bytes = 24): string {
  let h = 2166136261
  for (const c of id + '|' + plaintext) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  const out: string[] = []
  for (let i = 0; i < bytes; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
    h = (h + 0x9e3779b9) >>> 0
    out.push(((h >>> 8) & 0xff).toString(16).padStart(2, '0'))
  }
  return out.join(' ')
}
