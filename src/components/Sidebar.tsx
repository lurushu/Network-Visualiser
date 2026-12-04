import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'

const modules: { key: Key; active?: boolean }[] = [
  { key: 'module.overview', active: true },
  { key: 'module.tcp' },
  { key: 'module.dns' },
  { key: 'module.routing' },
]
const shortcuts: [string, Key][] = [
  ['Space', 'key.space'],
  ['R', 'key.reset'],
  ['← →', 'key.arrows'],
]

const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg">{children}</kbd>
)

export default function Sidebar() {
  const { t, lang, setLang } = useI18n()
  return (
    <aside className="flex flex-col gap-6 border-r border-line bg-panel p-4">
      <h1 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight">
        <span className="size-2 rounded-full bg-accent" />
        {t('app.title')}
      </h1>

      <nav>
        <h2 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('sidebar.modules')}</h2>
        <ul className="flex flex-col gap-0.5">
          {modules.map((m) => (
            <li key={m.key}>
              <button
                disabled={!m.active}
                className={`w-full rounded-md px-2 py-1.5 text-left ${
                  m.active ? 'bg-raised text-fg' : 'cursor-not-allowed text-muted'
                }`}
              >
                {t(m.key)}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section>
        <h2 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('sidebar.language')}</h2>
        <div className="inline-flex rounded-md border border-line p-0.5">
          {(['tr', 'en'] as const).map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              className={`rounded px-3 py-1 text-xs font-medium uppercase ${
                lang === l ? 'bg-fg text-bg' : 'text-muted hover:text-fg'
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-auto">
        <h2 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('sidebar.shortcuts')}</h2>
        <ul className="flex flex-col gap-1.5 text-xs text-muted">
          {shortcuts.map(([k, label]) => (
            <li key={k} className="flex items-center justify-between">
              <span>{t(label)}</span>
              <Kbd>{k}</Kbd>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  )
}
