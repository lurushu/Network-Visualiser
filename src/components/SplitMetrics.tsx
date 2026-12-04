import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { flowStats } from '../engine/flowstats'

/** Two flows over identical links, side by side: what loss costs each protocol. */
export default function SplitMetrics() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const c = scenario.compare
  const flows = scenario.flows ?? []
  const fa = flows.find((f) => f.id === c?.a), fb = flows.find((f) => f.id === c?.b)
  if (!c || !fa || !fb) return null
  const cols = [fa, fb].map((f) => ({ f, st: flowStats(scenario, f, time) }))
  const pct = (d: number, n: number) => Math.round((d / n) * 100)
  const rows: { label: string; cell: (st: (typeof cols)[number]['st']) => string; bad?: (st: (typeof cols)[number]['st']) => boolean }[] = [
    { label: t('split.delivered'), cell: (s) => `${s.delivered}/${s.segments} (${pct(s.delivered, s.segments)}%)` },
    { label: t('split.sent'), cell: (s) => String(s.sent) },
    { label: t('split.lost'), cell: (s) => String(s.lost), bad: (s) => s.lost > 0 },
    { label: t('split.retx'), cell: (s) => (s.kind === 'udp' ? t('split.never') : String(s.retransmissions)) },
    { label: t('split.done'), cell: (s) => (s.completedAt !== undefined ? `t=${s.completedAt}` : '…') },
  ]
  return (
    <section aria-label={t('split.title')} data-testid="split-metrics" className="w-60 rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
      <h3 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('split.title')}</h3>
      <table className="w-full font-mono text-[11px]">
        <thead>
          <tr>
            <th scope="col" className="px-1 py-0.5 text-left font-normal text-muted"><span className="sr-only">{t('split.metric')}</span></th>
            {cols.map(({ f, st }) => (
              <th key={f.id} scope="col" className="px-1 py-0.5 text-right font-semibold uppercase text-accent">{st.kind}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <th scope="row" className="px-1 py-0.5 text-left font-normal text-muted">{r.label}</th>
              {cols.map(({ f, st }) => (
                <td key={f.id} className={`px-1 py-0.5 text-right ${r.bad?.(st) ? 'text-red-400' : ''}`}>{r.cell(st)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
