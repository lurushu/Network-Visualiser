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

for (const [module, scenario] of [['DNS & ARP', /DHCP Lease/], ['DNS & ARP', /NAT \/ PAT/], ['TCP & Transport', /Two flows/]] as const) {
  test(`accessibility: ${scenario} scenario, mid-run, has no axe violations`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: module }).click()
    await page.getByRole('button', { name: scenario }).click()
    for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Step', exact: true }).click()
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([])
  })
}

test('closing the tab with unsaved edits asks for confirmation; a clean page closes silently', async ({ page }) => {
  await page.goto('/')
  let prompted = 0
  page.on('dialog', async (d) => {
    if (d.type() === 'beforeunload') prompted++
    await d.dismiss()
  })
  await page.close({ runBeforeUnload: true }) // clean: no dialog
  expect(prompted).toBe(0)
})

test('with unsaved edits, beforeunload is cancelled (the browser would prompt)', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Edit topology' }).click()
  await page.getByRole('button', { name: '+ Host' }).click()
  const prevented = await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  })
  expect(prevented).toBe(true)
  await page.getByRole('button', { name: 'Edit topology' }).click()
})
