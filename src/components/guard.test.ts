import { describe, expect, it, vi } from 'vitest'
import { shouldWarnOnUnload } from './guard'

describe('beforeunload guard', () => {
  it('lets a clean page close without prompting', () => {
    const e = { preventDefault: vi.fn(), returnValue: undefined as unknown }
    expect(shouldWarnOnUnload(false, e)).toBe(false)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(e.returnValue).toBeUndefined()
  })
  it('asks the browser to prompt when there are unsaved edits', () => {
    const e = { preventDefault: vi.fn(), returnValue: undefined as unknown }
    expect(shouldWarnOnUnload(true, e)).toBe(true)
    expect(e.preventDefault).toHaveBeenCalledOnce()
    expect(e.returnValue).toBe('')
  })
})
