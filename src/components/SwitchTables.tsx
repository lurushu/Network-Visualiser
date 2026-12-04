import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { macTable, natTable, ripTable, routeTable } from '../engine/tables'

export default function SwitchTables() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const switches = scenario.nodes.filter((n) => n.kind === 'switch')
  const routers = scenario.nodes.filter((n) => n.kind === 'router' && n.routes)
  const ripRouters = scenario.nodes.filter((n) => n.connected)
  if (switches.length === 0 && routers.length === 0 && ripRouters.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {switches.map((sw) => {
        const rows = macTable(scenario, sw.id, time)
        return (
          <div key={sw.id} className="min-w-52 rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
            <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">
              {t('table.mac')} · {sw.label}
            </h3>
            {rows.length === 0 ? (
              <p className="text-xs text-muted">{t('table.empty')}</p>
            ) : (
              <table className="font-mono text-[11px]">
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.mac}>
                      <td className="pr-3">{r.mac}</td>
                      <td className="text-accent">{r.port}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )
      })}
      {routers.map((rt) => (
        <div key={rt.id} className="min-w-52 rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
          <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">
            {t('table.route')} · {rt.label}
          </h3>
          <table className="font-mono text-[11px]">
            <tbody>
              {routeTable(scenario, rt.id, time).map((r) => (
                <tr key={r.prefix}>
                  <td className="pr-3">{r.prefix}</td>
                  <td className="pr-3 text-accent">→ {r.via}</td>
                  <td className={r.hits ? 'text-fg' : 'text-muted'}>{r.hits}×</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {ripRouters.map((rt) => (
        <div key={`rip-${rt.id}`} className="min-w-52 rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
          <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">
            {t('table.rip')} · {rt.label}
          </h3>
          <table className="font-mono text-[11px]">
            <tbody>
              {ripTable(scenario, rt.id, time).map((r) => (
                <tr key={r.prefix}>
                  <td className="pr-3">{r.prefix}</td>
                  <td className="pr-3 text-fg">m{r.metric}</td>
                  <td className="text-accent">{r.via === 'direct' ? t('table.direct') : `→ ${r.via}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {scenario.nodes
        .filter((n) => n.natIp)
        .map((rt) => {
          const rows = natTable(scenario, rt.id, time)
          return (
            <div key={`nat-${rt.id}`} className="min-w-52 rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
              <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">
                {t('table.nat')} · {rt.label} · {rt.natIp}
              </h3>
              {rows.length === 0 ? (
                <p className="text-xs text-muted">{t('table.empty')}</p>
              ) : (
                <table className="font-mono text-[11px]">
                  <tbody>
                    {rows.map((r) => (
                      <tr key={`${r.inside}|${r.outside}`}>
                        <td className="pr-2">{r.inside}</td>
                        <td className="pr-2 text-accent">⇄ :{r.outside.split(':')[1]}</td>
                        <td className="text-fg">{r.hits}×</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )
        })}
    </div>
  )
}
