import { useI18n } from '../i18n'
import type { DnsMessage, DnsRr } from '../engine/types'

const Records = ({ title, rrs }: { title: string; rrs: DnsRr[] }) =>
  rrs.length === 0 ? null : (
    <div className="mt-2">
      <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">{title}</div>
      <ul className="flex flex-col gap-1 font-mono text-[11px]">
        {rrs.map((r, i) => (
          <li key={i} className="flex flex-wrap gap-x-2 rounded border border-line px-1.5 py-1">
            <span className="text-accent">{r.type}</span>
            <span>{r.name}</span>
            <span className="text-muted">TTL {r.ttl}</span>
            <span className="break-all">{r.data}</span>
          </li>
        ))}
      </ul>
    </div>
  )

/** The DNS message of a packet: question, flags, response code and the record sections. */
export default function DnsSection({ dns }: { dns: DnsMessage }) {
  const { t } = useI18n()
  const flags = [dns.response ? 'QR' : '', dns.aa ? 'AA' : '', dns.rd ? 'RD' : ''].filter(Boolean).join(' ')
  return (
    <section className="mb-4" aria-label="DNS">
      <h3 className="mb-1.5 text-[11px] font-semibold text-accent">DNS</h3>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">{t('dns.id')}</dt>
        <dd className="font-mono">{`0x${dns.id.toString(16)}`}</dd>
        <dt className="text-muted">{t('dns.question')}</dt>
        <dd className="break-all font-mono">{dns.qname} {dns.qtype}</dd>
        <dt className="text-muted">{t('dns.flags')}</dt>
        <dd className="font-mono">{flags || '-'}</dd>
        {dns.response && (
          <>
            <dt className="text-muted">RCODE</dt>
            <dd className={`font-mono ${dns.rcode === 'NXDOMAIN' ? 'text-red-400' : ''}`}>{dns.rcode}</dd>
          </>
        )}
      </dl>
      <Records title={t('dns.answers')} rrs={dns.answers} />
      <Records title={t('dns.authority')} rrs={dns.authority} />
      <Records title={t('dns.additional')} rrs={dns.additional} />
    </section>
  )
}
