import { useState } from 'react'
import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'

const field = 'w-full rounded border border-line bg-bg px-2 py-1 text-xs text-fg'

export default function PacketBuilder({ onCreated }: { onCreated: (id: string) => void }) {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const hosts = scenario.nodes.filter((n) => n.ip)
  const [src, setSrc] = useState('pc1')
  const [dst, setDst] = useState('srv')
  const [protocol, setProtocol] = useState<'TCP' | 'UDP' | 'ICMP'>('TCP')
  const [flags, setFlags] = useState('SYN')
  const [payload, setPayload] = useState('')
  const [error, setError] = useState<Key | null>(null)

  const submit = () => {
    const r = sim.addPacket({ src, dst, protocol, flags, payload })
    if ('error' in r) return setError(r.error as Key)
    setError(null)
    onCreated(r.id)
    sim.play()
  }

  const Node = ({ value, set }: { value: string; set: (v: string) => void }) => (
    <select className={field} value={value} onChange={(e) => set(e.target.value)}>
      {hosts.map((n) => (
        <option key={n.id} value={n.id}>{n.label} ({n.ip})</option>
      ))}
    </select>
  )

  return (
    <details className="rounded-md border border-line">
      <summary className="cursor-pointer px-2 py-1.5 text-[11px] uppercase tracking-wider text-muted">
        {t('build.title')}
      </summary>
      <div className="grid gap-2 p-2">
        <label className="grid gap-1 text-[11px] text-muted">{t('build.src')}<Node value={src} set={setSrc} /></label>
        <label className="grid gap-1 text-[11px] text-muted">{t('build.dst')}<Node value={dst} set={setDst} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-[11px] text-muted">
            {t('f.protocol')}
            <select className={field} value={protocol} onChange={(e) => setProtocol(e.target.value as typeof protocol)}>
              <option>TCP</option><option>UDP</option><option>ICMP</option>
            </select>
          </label>
          <label className="grid gap-1 text-[11px] text-muted">
            {t('f.flags')}
            <input className={field} value={flags} disabled={protocol !== 'TCP'} onChange={(e) => setFlags(e.target.value)} />
          </label>
        </div>
        <label className="grid gap-1 text-[11px] text-muted">
          {t('insp.payload')}
          <input className={field} value={payload} onChange={(e) => setPayload(e.target.value)} />
        </label>
        {error && <p className="text-xs text-red-400">{t(error)}</p>}
        <button
          onClick={submit}
          className="rounded-md border border-line bg-raised py-1.5 text-xs font-medium hover:border-[#3a3a42]"
        >
          {t('build.send')}
        </button>
      </div>
    </details>
  )
}
