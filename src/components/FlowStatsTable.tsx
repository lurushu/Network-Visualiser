import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { flowStats } from '../engine/flowstats'

export default function FlowStatsTable() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const flows = scenario.flows ?? []
  if (flows.length === 0) return null
  const th = 'px-1 py-0.5 text-right font-normal text-muted'
  const td = 'px-1 py-0.5 text-right'
  return (
    <div>
      <h3 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('stats.title')}</h3>
      <table className="w-full font-mono text-[11px]">
        <thead>
          <tr>
            <th className="px-1 py-0.5 text-left font-normal text-muted">{t('stats.flow')}</th>
            <th className={th}>{t('stats.delivered')}</th>
            <th className={th}>{t('stats.sent')}</th>
            <th className={th}>{t('stats.lost')}</th>
            <th className={th}>{t('stats.retx')}</th>
            <th className={th}>{t('stats.done')}</th>
          </tr>
        </thead>
        <tbody>
          {flows.map((f) => {
            const st = flowStats(scenario, f, time)
            return (
              <tr key={f.id} className="border-t border-line">
                <td className="px-1 py-0.5">{f.id} <span className="text-muted">{st.kind}</span></td>
                <td className={td}>{st.delivered}/{st.segments}</td>
                <td className={td}>{st.sent}</td>
                <td className={`${td} ${st.lost ? 'text-red-400' : ''}`}>{st.lost}</td>
                <td className={td}>{st.kind === 'udp' ? '–' : st.retransmissions}</td>
                <td className={`${td} ${st.completedAt !== undefined ? 'text-accent' : 'text-muted'}`}>{st.completedAt ?? '…'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
