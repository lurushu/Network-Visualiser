import { useMemo } from 'react'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { eventsOf, protocolColor } from '../engine/simulation'

export default function EventLog({ onSelect }: { onSelect: (id: string) => void }) {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const done = useMemo(() => eventsOf(scenario), [scenario]).filter((e) => e.tick <= time)
  const shown = done.slice(-5).reverse()
  return (
    <div className="absolute inset-x-3 bottom-8 max-w-md rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
      <h3 className="mb-1 text-[10px] uppercase tracking-wider text-muted">{t('log.title')}</h3>
      {shown.length === 0 ? (
        <p className="text-xs text-muted">{t('log.empty')}</p>
      ) : (
        <ul className="font-mono text-[11px]">
          {shown.map((e) => (
            <li key={`${e.packetId}-${e.tick}-${e.to}`}>
              <button onClick={() => onSelect(e.packetId)} className="flex w-full gap-2 text-left hover:text-white">
                <span className="w-8 text-muted">t={e.tick}</span>
                <span style={{ color: protocolColor(e.protocol) }}>{e.protocol}</span>
                {e.kind === 'drop' ? (
                  <span className={e.reason === 'ttl' ? 'text-amber-400' : 'text-red-400'}>
                    ✕ {t(e.reason === 'ttl' ? 'log.ttl' : 'log.drop')} {e.to}
                  </span>
                ) : (
                  <span className="text-muted">{e.from} → {e.to}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
