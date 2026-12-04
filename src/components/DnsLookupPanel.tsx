import { useState } from 'react'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'
import { DNS_PRESETS } from '../engine/dns'
import type { Key } from '../i18n/dict'

const field = 'rounded border border-line bg-bg px-2 py-1.5 font-mono text-xs text-fg'

/** Type or pick a domain name and resolve it from the playhead. */
export default function DnsLookupPanel() {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const [name, setName] = useState('example.com')
  const [bypass, setBypass] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  if (!scenario.dns) return null
  const go = () => {
    const r = sim.addDnsLookup(name, bypass)
    if ('error' in r) return setMsg({ text: t(r.error as Key), error: true })
    setMsg({ text: t(`dns.outcome.${r.outcome}` as Key), error: false })
    if (r.outcome !== 'client-cache') sim.play()
  }
  return (
    <div>
      <h3 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('dns.lookup')}</h3>
      <div className="flex flex-col gap-2">
        <input
          list="dns-presets"
          aria-label={t('dns.name')}
          className={field}
          value={name}
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && go()}
        />
        <datalist id="dns-presets">{DNS_PRESETS.map((n) => <option key={n} value={n} />)}</datalist>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={bypass} onChange={(e) => setBypass(e.target.checked)} className="accent-[#3ecf8e]" />
          {t('dns.bypass')}
        </label>
        <button onClick={go} className="rounded-md border border-line bg-raised py-1.5 text-xs font-medium hover:border-[#3a3a42]">
          {t('dns.query')}
        </button>
        {msg && <p role="status" className={`text-xs ${msg.error ? 'text-red-400' : 'text-muted'}`}>{msg.text}</p>}
      </div>
    </div>
  )
}
