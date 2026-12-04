import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

for (const [w, h] of [[1440, 860], [1100, 800], [820, 1000], [390, 844]]) {
  test(`accessibility and layout at ${w}px: no axe violations, no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/')
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w)
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  })
}

test('keyboard: Space on a focused button activates it instead of toggling playback', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'TCP & Transport' }).focus()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'TCP & Transport' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible() // still paused
})

test('keyboard: a packet is focusable and Enter selects it', async ({ page }) => {
  await page.goto('/')
  const packet = page.getByRole('button', { name: /^Packet / }).first()
  await packet.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Packet Inspector' })).toBeVisible()
})
