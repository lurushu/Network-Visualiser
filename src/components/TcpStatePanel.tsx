import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { TCP_STATES, tcpStates } from '../engine/tcp'

/** Both ends' TCP state machines at once: every state as a chip, the current one lit. */
export default function TcpStatePanel() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const states = tcpStates(scenario, time)
  const nodes = scenario.nodes.filter((n) => n.id in states)
  if (nodes.length === 0) return null
  // two endpoints: every state as a chip. More (e.g. a client and four servers): one compact line each.
  const compact = nodes.length > 2
  return (
    <section aria-label={t('tcp.panel')} className="pointer-events-none flex max-h-60 w-[300px] flex-col gap-2 overflow-hidden rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
      <h3 className="text-[10px] uppercase tracking-wider text-muted">{t('tcp.panel')}</h3>
      {nodes.map((n) => (
        <div key={n.id}>
          {compact ? (
            <div className="flex justify-between font-mono text-[11px]">
              <span className="text-fg">{n.label}</span>
              <span aria-current="true" className={states[n.id] === 'ESTABLISHED' ? 'text-accent' : 'text-[#f5a524]'}>{states[n.id]}</span>
            </div>
          ) : (
          <>
          <div className="mb-1 font-mono text-[11px] text-fg">{n.label}</div>
          <ul className="flex flex-wrap gap-1">
            {TCP_STATES.map((s) => (
              <li
                key={s}
                aria-current={states[n.id] === s ? 'true' : undefined}
                className={`rounded border px-1.5 py-0.5 font-mono text-[9px] ${
                  states[n.id] === s ? 'border-accent bg-accent text-black' : 'border-line text-muted'
                }`}
              >
                {s}
              </li>
            ))}
          </ul>
          </>
          )}
        </div>
      ))}
    </section>
  )
}
