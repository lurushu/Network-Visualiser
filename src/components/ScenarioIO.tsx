import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'
import { eventsCsv, packetsCsv } from '../engine/export'
import { confirmDiscard } from './guard'
import { scenarios } from '../engine/scenarios'
import { encodeShare } from '../share'

const btn =
  'flex-1 rounded-md border border-line bg-raised px-3 py-1.5 text-xs font-medium text-fg hover:border-[#3a3a42]'

export default function ScenarioIO({ module }: { module: string }) {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<{ text: string; url: string; copied: boolean } | null>(null)

  const copyLink = async () => {
    const snap = sim.getSnapshot()
    const known = scenarios.some((s) => s.id === snap.scenario.id)
    const hash = encodeShare({
      module,
      scenario: snap.scenario.id,
      lossRate: snap.lossRate,
      seed: snap.seed,
      firewall: snap.scenario.firewall && { rules: snap.scenario.firewall.rules, defaultAction: snap.scenario.firewall.defaultAction },
    })
    const url = `${location.origin}${location.pathname}${hash}`
    const text = snap.dirty || !known ? t('io.linkEdited') : t('io.linkCopied')
    try {
      await navigator.clipboard.writeText(url)
      setLink({ text, url, copied: true })
    } catch {
      setLink({ text: t('io.linkManual'), url, copied: false }) // clipboard blocked: show the link to copy by hand
    }
  }

  const save = (content: string, type: string, filename: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }
  const download = () => save(sim.exportJson(scenario.name ?? t(scenario.nameKey as never)), 'application/json', `${scenario.id}.scenario.json`)
  // BOM so Excel reads the UTF-8 file (Turkish characters) correctly
  const csvFile = (content: string, suffix: string) => save('﻿' + content, 'text/csv;charset=utf-8', `${scenario.id}.${suffix}.csv`)

  const upload = async (file: File) => {
    if (!confirmDiscard(t('warn.discard'))) return
    const r = sim.importJson(await file.text())
    setError('error' in r ? r.error : null)
  }

  return (
    <div>
      <div className="flex gap-2">
        <button className={btn} onClick={download}>{t('io.export')}</button>
        <button className={btn} onClick={() => input.current?.click()}>{t('io.import')}</button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void upload(f)
            e.target.value = ''
          }}
        />
      </div>
      <div className="mt-2 flex gap-2">
        <button className={btn} onClick={() => csvFile(packetsCsv(scenario), 'packets')}>{t('io.packetsCsv')}</button>
        <button className={btn} onClick={() => csvFile(eventsCsv(scenario), 'events')}>{t('io.eventsCsv')}</button>
      </div>
      <div className="mt-2 flex gap-2">
        <button className={btn} onClick={() => void copyLink()}>{t('io.copyLink')}</button>
      </div>
      {link && (
        <p role="status" className="mt-2 break-all text-xs text-muted">
          {link.text}
          {!link.copied && <input readOnly aria-label={t('io.copyLink')} className="mt-1 w-full rounded border border-line bg-bg px-2 py-1 font-mono text-[11px] text-fg" value={link.url} onFocus={(e) => e.currentTarget.select()} />}
        </p>
      )}
      {error && (
        <p className="mt-2 text-xs text-red-400">
          {t('io.invalid')} <span className="font-mono">{error}</span>
        </p>
      )}
    </div>
  )
}
