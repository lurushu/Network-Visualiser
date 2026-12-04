import { parseRules } from './engine/serialize'
import type { FwAction, FwRule } from './engine/types'

export interface ShareState {
  module: string
  scenario: string
  lossRate?: number
  seed?: number
  firewall?: { rules: FwRule[]; defaultAction: FwAction }
}

const b64 = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'))

/** The URL hash that reopens this module, scenario, loss rate, seed and firewall rules. */
export function encodeShare(s: ShareState): string {
  const q = new URLSearchParams({ m: s.module, s: s.scenario })
  if (s.lossRate) q.set('loss', String(Math.round(s.lossRate * 100) / 100))
  if (s.seed !== undefined) q.set('seed', String(s.seed))
  if (s.firewall) q.set('fw', b64(JSON.stringify(s.firewall)))
  return '#' + q.toString()
}

/** Read a share hash. Anything unknown or malformed yields null (the app then starts normally). */
export function decodeShare(hash: string, known: { modules: string[]; scenarios: string[] }): ShareState | null {
  try {
    const q = new URLSearchParams(hash.replace(/^#/, ''))
    const module = q.get('m'), scenario = q.get('s')
    if (!module || !scenario || !known.modules.includes(module) || !known.scenarios.includes(scenario)) return null
    const out: ShareState = { module, scenario }
    const loss = q.get('loss')
    if (loss !== null) {
      const n = Number(loss)
      if (!Number.isFinite(n) || n < 0 || n > 0.4) return null
      out.lossRate = n
    }
    const seed = q.get('seed')
    if (seed !== null) {
      const n = Number(seed)
      if (!Number.isInteger(n) || n < 0 || n > 1e9) return null
      out.seed = n
    }
    const fw = q.get('fw')
    if (fw !== null) {
      if (fw.length > 4000) return null
      const r = parseRules(JSON.parse(unb64(fw)))
      if ('error' in r) return null
      out.firewall = r
    }
    return out
  } catch {
    return null
  }
}
