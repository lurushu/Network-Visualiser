import { useState } from 'react'
import { useI18n } from '../i18n'
import { fakeCiphertext, verifyCert } from '../engine/tlscert'
import type { PacketSpec, TlsConfig } from '../engine/types'

/** A TLS record: ciphertext masked until you decrypt it with the session key; the certificate and the client's verdict. */
export default function TlsSection({ pkt, cfg }: { pkt: PacketSpec; cfg?: TlsConfig }) {
  const { t } = useI18n()
  const [shown, setShown] = useState<string | null>(null)
  const r = pkt.tls
  if (!r) return null
  const open = shown === pkt.id
  const verdict = r.cert && cfg ? verifyCert(cfg, r.cert) : undefined
  return (
    <section className="mb-4" aria-label={t('tls.title')}>
      <h3 className="mb-1.5 text-[11px] font-semibold text-accent">{t('tls.title')}</h3>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">{t('tls.record')}</dt>
        <dd className="font-mono">{r.record}</dd>
        {r.alert && (
          <>
            <dt className="text-muted">{t('tls.alert')}</dt>
            <dd className="font-mono text-red-400">{r.alert.name} ({r.alert.code}), fatal</dd>
          </>
        )}
        {r.cert && (
          <>
            <dt className="text-muted">{t('tls.subject')}</dt>
            <dd className="break-all font-mono">{r.cert.subject}</dd>
            <dt className="text-muted">{t('tls.issuer')}</dt>
            <dd className="break-all font-mono">{r.cert.issuer} ({cfg?.trusted.includes(r.cert.issuer) ? t('tls.trusted') : t('tls.untrusted')})</dd>
            <dt className="text-muted">{t('tls.notAfter')}</dt>
            <dd className="font-mono">{r.cert.notAfter}</dd>
            <dt className="text-muted">{t('tls.verdict')}</dt>
            <dd className={`font-mono ${verdict ? 'text-red-400' : 'text-accent'}`}>{verdict ? verdict.name : 'OK'}</dd>
          </>
        )}
      </dl>
      {r.encrypted && (
        <div className="mt-2">
          <p data-testid="tls-body" className="break-all rounded border border-line bg-bg p-2 font-mono text-xs">
            {open ? <><span className="text-muted">{t('tls.plain')}: </span>{r.plaintext}</> : <><span className="text-[#f5a524]">🔒 {t('tls.masked')}</span><br />{fakeCiphertext(pkt.id, r.plaintext ?? '')}</>}
          </p>
          <button className="mt-1.5 rounded border border-line px-2 py-1 text-xs hover:border-[#3a3a42]" onClick={() => setShown(open ? null : pkt.id)}>
            {open ? t('tls.hide') : t('tls.decrypt')}
          </button>
        </div>
      )}
    </section>
  )
}
