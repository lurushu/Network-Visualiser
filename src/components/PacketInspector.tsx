import { useMemo } from 'react'
import { hexDump, toBytes } from '../engine/hex'
import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { useSimulation } from '../engine/useSimulation'
import { lastPacket } from '../engine/simulation'

function Section({ title, rows }: { title: string; rows: [Key, string | number][] }) {
  const { t } = useI18n()
  return (
    <section className="mb-4">
      <h4 className="mb-1.5 text-[11px] font-semibold text-accent">{title}</h4>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{t(k)}</dt>
            <dd className="break-all font-mono">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export default function PacketInspector({ selected }: { selected: string | null }) {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const pkt = scenario.packets.find((p) => p.id === selected) ?? lastPacket(scenario, time)

  const rows = useMemo(() => (pkt ? hexDump(toBytes(pkt.headers)) : []), [pkt])

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-line">
      <h2 className="flex items-center justify-between px-4 py-3 text-[11px] uppercase tracking-wider text-muted">
        {t('insp.title')}
        {pkt && <span className="font-mono normal-case text-fg">#{pkt.id}</span>}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {!pkt ? (
          <p className="text-xs text-muted">{t('insp.empty')}</p>
        ) : (
          <>
            <Section
              title={t('insp.l2')}
              rows={[['f.srcMac', pkt.headers.l2.srcMac], ['f.dstMac', pkt.headers.l2.dstMac], ['f.etherType', pkt.headers.l2.etherType]]}
            />
            <Section
              title={t('insp.l3')}
              rows={[['f.srcIp', pkt.headers.l3.srcIp], ['f.dstIp', pkt.headers.l3.dstIp], ['f.protocol', pkt.headers.l3.protocol], ['f.ttl', pkt.headers.l3.ttl]]}
            />
            <Section
              title={t('insp.l4')}
              rows={[['f.srcPort', pkt.headers.l4.srcPort], ['f.dstPort', pkt.headers.l4.dstPort], ['f.flags', pkt.headers.l4.flags]]}
            />
            <section>
              <h4 className="mb-1.5 text-[11px] font-semibold text-accent">{t('insp.payload')}</h4>
              <p className="rounded border border-line bg-bg p-2 font-mono text-xs">{pkt.headers.payload}</p>
            </section>
            <section className="mt-4">
              <h4 className="mb-1.5 text-[11px] font-semibold text-accent">{t('insp.hex')}</h4>
              <pre className="overflow-x-auto rounded border border-line bg-bg p-2 font-mono text-[11px] leading-5 text-muted">
                {rows.map((r) => (
                  <div key={r.offset}>
                    <span>{r.offset}  </span>
                    <span className="text-fg">{r.hex.padEnd(23)}</span>
                    <span>  {r.ascii}</span>
                  </div>
                ))}
              </pre>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
