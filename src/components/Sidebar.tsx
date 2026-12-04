import { useI18n } from '../i18n'
import type { Key } from '../i18n/dict'
import { MODULES } from '../modules'

const shortcuts: [string, Key][] = [
  ['Space', 'key.space'],
  ['R', 'key.reset'],
  ['← →', 'key.arrows'],
]

const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg">{children}</kbd>
)

export default function Sidebar({ module, onModule }: { module: string; onModule: (id: string) => void }) {
  const { t, lang, setLang } = useI18n()
  return (
    <aside
      aria-label={t('aria.sidebar')}
      className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-panel px-4 py-2 lg:min-h-0 lg:flex-col lg:items-stretch lg:gap-6 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-4"
    >
      <h1 className="flex items-center gap-2 text-[13px] font-semibold tracking-tight">
        <span className="size-2 rounded-full bg-accent" />
        {t('app.title')}
      </h1>

      <nav>
        <h2 className="mb-2 text-[11px] uppercase tracking-wider text-muted sr-only lg:not-sr-only">{t('sidebar.modules')}</h2>
        <ul className="flex flex-wrap gap-0.5 lg:flex-col">
          {MODULES.map((m) => (
            <li key={m.id}>
              <button
                onClick={() => onModule(m.id)}
                aria-current={m.id === module ? 'page' : undefined}
                className={`w-full whitespace-nowrap rounded-md px-2 py-1.5 text-left ${
                  m.id === module ? 'bg-raised text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                {t(m.labelKey)}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section>
        <h2 className="mb-2 text-[11px] uppercase tracking-wider text-muted sr-only lg:not-sr-only">{t('sidebar.language')}</h2>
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

      <section className="mt-auto hidden lg:block">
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
