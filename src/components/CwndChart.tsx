import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'

const W = 232, H = 96, PAD = { l: 24, r: 6, t: 6, b: 14 }
// one hue per flow; the first stays the accent green used elsewhere
const COLORS = ['#3ecf8e', '#4c9aff', '#f5a524', '#c678dd']

/** Step chart of every flow's cwnd (solid) and ssthresh (dashed) with a cursor at the current tick. */
export default function CwndChart() {
  const { t } = useI18n()
  const { scenario, time, duration } = useSimulation()
  const traces = (scenario.traces ?? []).filter((tr) => tr.points.length > 0)
  if (traces.length === 0) return null

  const yMax = Math.max(...traces.map((tr) => scenario.flows?.find((f) => f.id === tr.flowId)?.window ?? 1))
  const x0 = Math.min(...traces.map((tr) => tr.points[0].tick))
  const x = (tick: number) => PAD.l + ((tick - x0) / Math.max(1, duration - x0)) * (W - PAD.l - PAD.r)
  const y = (v: number) => H - PAD.b - (Math.min(v, yMax) / yMax) * (H - PAD.t - PAD.b)

  const step = (pts: (typeof traces)[number]['points'], key: 'cwnd' | 'ssthresh') =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.tick)},${y(pts[i - 1]?.[key] ?? p[key])} L${x(p.tick)},${y(p[key])}`).join(' ') +
    ` L${x(duration)},${y(pts[pts.length - 1][key])}`

  const cx = Math.min(x(duration), Math.max(x(x0), x(time)))

  return (
    <div className="absolute right-3 top-[132px] rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
      <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">{t('cwnd.title')}</h3>
      <div className="mb-1 flex flex-wrap gap-x-3 font-mono text-[10px]">
        {traces.map((tr, i) => {
          const now = [...tr.points].reverse().find((p) => p.tick <= time)
          return (
            <span key={tr.flowId} style={{ color: COLORS[i % COLORS.length] }}>
              {tr.flowId} {now ? `${now.cwnd.toFixed(1)}/${now.ssthresh}` : '–'}
            </span>
          )
        })}
      </div>
      <svg width={W} height={H} role="img" aria-label={t('cwnd.title')}>
        {[0, yMax / 2, yMax].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#26262b" />
            <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fill="#8b8b93" fontSize={9} fontFamily="monospace">{v}</text>
          </g>
        ))}
        {traces.map((tr, i) => (
          <g key={tr.flowId}>
            <path d={step(tr.points, 'ssthresh')} fill="none" stroke={COLORS[i % COLORS.length]} strokeOpacity={0.45} strokeWidth={1} strokeDasharray="3 3" />
            <path d={step(tr.points, 'cwnd')} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={1.5} />
          </g>
        ))}
        <line x1={cx} x2={cx} y1={PAD.t} y2={H - PAD.b} stroke="#ededef" strokeOpacity={0.5} />
      </svg>
    </div>
  )
}
