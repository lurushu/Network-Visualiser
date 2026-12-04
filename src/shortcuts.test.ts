import { describe, expect, it } from 'vitest'
import { shortcutFor } from './shortcuts'

/** A fake element that is `tag`-like: closest() answers true for selectors listing that tag/role. */
const el = (kind: 'input' | 'select' | 'button' | 'summary' | 'link' | 'svgbutton' | 'div' | 'editable') => ({
  closest: (selector: string) => {
    const hits: Record<string, string[]> = {
      input: ['input'], select: ['select'], button: ['button'], summary: ['summary'], link: ['a[href]'],
      svgbutton: ['[role="button"]'], editable: ['[contenteditable="true"]'], div: [],
    }
    return hits[kind].some((h) => selector.split(',').map((x) => x.trim()).includes(h)) ? {} : null
  },
})
const key = (k: string, kind: Parameters<typeof el>[0] = 'div', code = k === ' ' ? 'Space' : k) => shortcutFor({ key: k, code, target: el(kind) })

describe('keyboard shortcuts', () => {
  it('map keys to playback actions on a neutral target', () => {
    expect(key(' ')).toBe('toggle')
    expect(key('r')).toBe('reset')
    expect(key('R')).toBe('reset')
    expect(key('ArrowRight')).toBe('forward')
    expect(key('ArrowLeft')).toBe('back')
    expect(key('x')).toBeUndefined()
  })
  it('never fire while typing or choosing in a form control', () => {
    for (const kind of ['input', 'select', 'editable'] as const)
      for (const k of [' ', 'r', 'ArrowLeft', 'ArrowRight']) expect(key(k, kind), `${kind} ${k}`).toBeUndefined()
  })
  it('leave Space to focused buttons, links, summaries and role=button (it activates them)', () => {
    for (const kind of ['button', 'link', 'summary', 'svgbutton'] as const) expect(key(' ', kind), kind).toBeUndefined()
  })
  it('still allow the other shortcuts while a button has focus', () => {
    expect(key('r', 'button')).toBe('reset')
    expect(key('ArrowRight', 'button')).toBe('forward')
  })
  it('treat a missing target or window/document (no closest) as neutral', () => {
    expect(shortcutFor({ key: ' ', code: 'Space', target: null })).toBe('toggle')
    expect(shortcutFor({ key: 'r', code: 'KeyR', target: {} })).toBe('reset')
  })
})
