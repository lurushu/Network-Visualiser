import { describe, expect, it } from 'vitest'
import { hexDump, toBytes } from './hex'
import { placeholderScenario } from './scenarios'

describe('hex view', () => {
  const h = placeholderScenario.packets[0].headers
  const bytes = toBytes(h)
  it('builds Ethernet + IPv4 + TCP image with correct length', () => {
    expect(bytes.length).toBe(14 + 20 + 5 + h.payload.length)
    expect(bytes.slice(12, 14)).toEqual([0x08, 0x00])
    expect(bytes[14]).toBe(0x45)
    expect(bytes.slice(26, 30)).toEqual([10, 0, 0, 11]) // src IP
    expect(bytes[38]).toBe(2) // SYN flag
  })
  it('formats rows with offset, hex and ascii', () => {
    const [row] = hexDump([0x41, 0x42, 0x00])
    expect(row).toEqual({ offset: '0000', hex: '41 42 00', ascii: 'AB.' })
  })
})
