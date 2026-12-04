import { useState } from 'react'
import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { useSimulation } from '../engine/useSimulation'
import { FLOW_LIMITS } from '../engine/builder'
import { sim } from '../engine/simulation'

const field = 'w-full rounded border border-line bg-bg px-2 py-1 text-xs text-fg'

export default function FlowBuilder() {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const hosts = scenario.nodes.filter((n) => n.ip)
  const [src, setSrc] = useState('pc1')
  const [dst, setDst] = useState('srv')
  const [segments, setSegments] = useState(20)
  const [window, setWindow] = useState(8)
  const [congestion, setCongestion] = useState(true)
  const [close, setClose] = useState(false)
  const [kind, setKind] = useState<'tcp' | 'udp'>('tcp')
  const [interval, setIv] = useState(4)
  const [error, setError] = useState<Key | null>(null)

  const submit = () => {
    const r = sim.addFlow({ src, dst, kind, segments, window, interval, congestion, close })
    if ('error' in r) return setError(r.error as Key)
    setError(null)
    sim.play()
  }

  const select = (value: string, set: (v: string) => void) => (
    <select className={field} value={value} onChange={(e) => set(e.target.value)}>
      {hosts.map((n) => (
        <option key={n.id} value={n.id}>{n.label} ({n.ip})</option>
      ))}
    </select>
  )

  return (
    <details className="rounded-md border border-line">
      <summary className="cursor-pointer px-2 py-1.5 text-[11px] uppercase tracking-wider text-muted">
        {t('flow.title')}
      </summary>
      <div className="grid gap-2 p-2">
        <label className="grid gap-1 text-[11px] text-muted">{t('build.src')}{select(src, setSrc)}</label>
        <label className="grid gap-1 text-[11px] text-muted">{t('build.dst')}{select(dst, setDst)}</label>
        <label className="grid gap-1 text-[11px] text-muted">
          {t('flow.kind')}
          <select className={field} value={kind} onChange={(e) => setKind(e.target.value as 'tcp' | 'udp')}>
            <option value="tcp">TCP</option>
            <option value="udp">UDP</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-[11px] text-muted">
            {t('flow.segments')}
            <input className={field} type="number" value={segments} min={FLOW_LIMITS.segments[0]} max={FLOW_LIMITS.segments[1]}
              onChange={(e) => setSegments(Number(e.target.value))} />
          </label>
          {kind === 'tcp' ? (
            <label className="grid gap-1 text-[11px] text-muted">
              {t('flow.window')}
              <input className={field} type="number" value={window} min={FLOW_LIMITS.window[0]} max={FLOW_LIMITS.window[1]}
                onChange={(e) => setWindow(Number(e.target.value))} />
            </label>
          ) : (
            <label className="grid gap-1 text-[11px] text-muted">
              {t('flow.interval')}
              <input className={field} type="number" value={interval} min={FLOW_LIMITS.interval[0]} max={FLOW_LIMITS.interval[1]}
                onChange={(e) => setIv(Number(e.target.value))} />
            </label>
          )}
        </div>
        {kind === 'tcp' && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={congestion} onChange={(e) => setCongestion(e.target.checked)} className="accent-[#3ecf8e]" />
            {t('flow.congestion')}
          </label>
        )}
        {kind === 'tcp' && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={close} onChange={(e) => setClose(e.target.checked)} className="accent-[#3ecf8e]" />
            {t('flow.close')}
          </label>
        )}
        {error && <p className="text-xs text-red-400">{t(error)}</p>}
        <button onClick={submit} className="rounded-md border border-line bg-raised py-1.5 text-xs font-medium hover:border-[#3a3a42]">
          {t('flow.start')}
        </button>

        {scenario.flows && scenario.flows.length > 0 && (
          <ul className="mt-1 grid gap-1 border-t border-line pt-2">
            {scenario.flows.map((f) => (
              <li key={f.id} className="flex items-center justify-between font-mono text-[11px]">
                <span>
                  {f.id}: {f.src}→{f.dst} · {f.segments} {f.kind === 'udp' ? `dg · /${f.interval ?? 1}t` : `seg · w${f.window}${f.congestion ? ' · cc' : ''}${f.close ? ' · fin' : ''}`}
                </span>
                <button onClick={() => sim.removeFlow(f.id)} className="text-muted hover:text-red-400" aria-label={t('flow.remove')}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
