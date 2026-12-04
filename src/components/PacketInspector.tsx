import { useMemo } from 'react'
import { hexDump, toBytes } from '../engine/hex'
import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { useSimulation } from '../engine/useSimulation'
import { arrivalAt, lastHop, lastPacket } from '../engine/simulation'
import { ttlProfile } from '../engine/ttl'
import DnsSection from './DnsSection'
import TlsSection from './TlsSection'

function Section({ title, rows }: { title: string; rows: [Key, string | number][] }) {
  const { t } = useI18n()
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[11px] font-semibold text-accent">{title}</h3>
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

  // TTL after each node of the path, and the last node the packet has reached at the current tick
  const ttl = pkt ? ttlProfile(scenario, pkt) : undefined
  let reached = -1
  if (pkt) for (let i = 0; i <= lastHop(pkt); i++) if (arrivalAt(scenario, pkt, i) <= time) reached = i
  const label = (id: string) => scenario.nodes.find((n) => n.id === id)?.label ?? id

  const rows = useMemo(() => (pkt ? hexDump(toBytes(pkt.headers)) : []), [pkt])

  return (
    <div className="flex flex-col border-t border-line md:min-h-[240px] md:flex-[4]">
      <h2 className="flex items-center justify-between px-4 py-3 text-[11px] uppercase tracking-wider text-muted">
        {t('insp.title')}
        {pkt && <span className="font-mono normal-case text-fg">#{pkt.id}</span>}
      </h2>
      <div
        // keyboard users must be able to scroll this region (axe: scrollable-region-focusable)
        tabIndex={0}
        role="region"
        aria-label={t('insp.title')}
        className="px-4 pb-4 md:min-h-0 md:flex-1 md:overflow-y-auto"
      >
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
              rows={[
                ['f.srcPort', pkt.headers.l4.srcPort], ['f.dstPort', pkt.headers.l4.dstPort], ['f.flags', pkt.headers.l4.flags],
                ...(pkt.headers.l4.seq !== undefined ? [['f.seq', pkt.headers.l4.seq] as [Key, number]] : []),
                ...(pkt.headers.l4.ack !== undefined ? [['f.ack', pkt.headers.l4.ack] as [Key, number]] : []),
              ]}
            />
            {pkt.dns && <DnsSection dns={pkt.dns} />}
            {pkt.tls && <TlsSection pkt={pkt} cfg={scenario.tls} />}
            {ttl && (
              <section className="mb-4">
                <h3 className="mb-1.5 text-[11px] font-semibold text-accent">{t('insp.ttl')}</h3>
                <ol className="flex flex-wrap items-center gap-x-1 gap-y-1 font-mono text-[11px]">
                  {pkt.path.map((id, i) => (
                    <li key={i} className={`flex items-center gap-1 ${i > lastHop(pkt) ? 'opacity-30' : ''}`}>
                      {i > 0 && <span className="text-muted">→</span>}
                      <span className={`rounded border px-1.5 py-0.5 ${i === reached ? 'border-accent text-fg' : 'border-line text-muted'}`}>
                        {label(id)} <span className={ttl[i] === 0 ? 'text-amber-400' : 'text-fg'}>{ttl[i]}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <section>
              <h3 className="mb-1.5 text-[11px] font-semibold text-accent">{t('insp.payload')}</h3>
              <p className="rounded border border-line bg-bg p-2 font-mono text-xs">{pkt.tls?.encrypted ? t('tls.masked') : pkt.headers.payload}</p>
            </section>
            <section className="mt-4">
              <h3 className="mb-1.5 text-[11px] font-semibold text-accent">{t('insp.hex')}</h3>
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
