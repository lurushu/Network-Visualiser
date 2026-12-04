import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { dict, type Key, type Lang } from './dict'

interface Ctx {
  lang: Lang
  setLang: (l: Lang) => void
  t: (k: Key) => string
}

const I18n = createContext<Ctx>(null!)

const initial = (): Lang => {
  const saved = localStorage.getItem('lang')
  if (saved === 'tr' || saved === 'en') return saved
  return navigator.language.startsWith('tr') ? 'tr' : 'en'
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initial)
  useEffect(() => {
    localStorage.setItem('lang', lang)
    document.documentElement.lang = lang
  }, [lang])
  const t = useCallback((k: Key) => dict[lang][k], [lang])
  const value = useMemo(() => ({ lang, setLang, t }), [lang, t])
  return <I18n.Provider value={value}>{children}</I18n.Provider>
}

export const useI18n = () => useContext(I18n)
