import { useState } from 'react'
import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'

const field = 'w-full rounded border border-line bg-bg px-2 py-1 text-xs text-fg'
const btn = 'flex-1 rounded-md border border-line bg-raised py-1.5 text-xs font-medium hover:border-[#3a3a42]'

export default function Diagnostics({ onCreated }: { onCreated: (id: string) => void }) {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const nodes = scenario.nodes.filter((n) => n.ip)
  const [src, setSrc] = useState('pc1')
  const [dst, setDst] = useState('srv')
  const [error, setError] = useState<Key | null>(null)

  const run = (kind: 'ping' | 'traceroute') => {
    const r = sim.addDiagnostic(kind, src, dst)
    if ('error' in r) return setError(r.error as Key)
    setError(null)
    onCreated(r.id)
    sim.play()
  }

  const select = (value: string, set: (v: string) => void) => (
    <select className={field} value={value} onChange={(e) => set(e.target.value)}>
      {nodes.map((n) => (
        <option key={n.id} value={n.id}>{n.label} ({n.ip})</option>
      ))}
    </select>
  )

  return (
    <details className="rounded-md border border-line">
      <summary className="cursor-pointer px-2 py-1.5 text-[11px] uppercase tracking-wider text-muted">
        {t('diag.title')}
      </summary>
      <div className="grid gap-2 p-2">
        <label className="grid gap-1 text-[11px] text-muted">{t('build.src')}{select(src, setSrc)}</label>
        <label className="grid gap-1 text-[11px] text-muted">{t('build.dst')}{select(dst, setDst)}</label>
        {error && <p className="text-xs text-red-400">{t(error)}</p>}
        <div className="flex gap-2">
          <button className={btn} onClick={() => run('ping')}>{t('diag.ping')}</button>
          <button className={btn} onClick={() => run('traceroute')}>{t('diag.trace')}</button>
        </div>
      </div>
    </details>
  )
}
