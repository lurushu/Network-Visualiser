import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { dnsCaches } from '../engine/dns'

/** The client's and the resolver's caches right now, with every record's remaining TTL counting down. */
export default function DnsCaches() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const cfg = scenario.dns
  if (!cfg) return null
  const caches = dnsCaches(scenario, time)
  const box = (node: string, titleKey: 'dns.clientCache' | 'dns.resolverCache') => {
    const rows = caches[node] ?? []
    return (
      <section key={node} aria-label={t(titleKey)} className="min-w-52 max-w-[300px] rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
        <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">{t(titleKey)}</h3>
        {rows.length === 0 ? (
          <p className="text-xs text-muted">{t('table.empty')}</p>
        ) : (
          <table className="w-full font-mono text-[11px]">
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.name}|${r.type}|${r.data}`}>
                  <td className="pr-2 text-accent">{r.type}</td>
                  <td className="pr-2">{r.name}</td>
                  <td className="pr-2 text-muted">{r.data}</td>
                  <td className={`text-right ${r.remaining <= 10 ? 'text-[#f5a524]' : 'text-fg'}`}>{Math.ceil(r.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {box(cfg.client, 'dns.clientCache')}
      {box(cfg.resolver, 'dns.resolverCache')}
    </div>
  )
}
