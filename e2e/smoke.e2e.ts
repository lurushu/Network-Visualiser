import { expect, test, type Page } from '@playwright/test'

/** Every test fails on uncaught errors or console errors: a blank/crashing UI must not pass. */
test.beforeEach(async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`))
  ;(page as Page & { problems: string[] }).problems = problems
  await page.goto('/')
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { problems: string[] }).problems).toEqual([])
})

const tick = (page: Page) => page.getByText(/^\d+\.\d \/ \d+$/)

test('renders the three-panel layout with the placeholder network', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Network & Packet Visualizer' })).toBeVisible()
  for (const label of ['PC-1', 'PC-2', 'Switch', 'Router', 'Web']) await expect(page.locator('svg').getByText(label, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  await expect(page.getByText('Packet Inspector')).toBeVisible()
  await expect(tick(page)).toHaveText(/^0\.0 \/ 20$/)
})

test('play advances the timeline and pause stops it', async ({ page }) => {
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(tick(page)).not.toHaveText(/^0\.0 /)
  await page.getByRole('button', { name: 'Pause' }).click()
  const frozen = await tick(page).textContent()
  await page.waitForTimeout(400)
  await expect(tick(page)).toHaveText(frozen!)
})

test('step and reset move the playhead by whole ticks', async ({ page }) => {
  await page.getByRole('button', { name: 'Step' }).click()
  await page.getByRole('button', { name: 'Step' }).click()
  await expect(tick(page)).toHaveText(/^2\.0 \//)
  await page.getByRole('button', { name: 'Reset', exact: true }).click() // not "Reset layout"
  await expect(tick(page)).toHaveText(/^0\.0 \//)
})

test('keyboard shortcuts: Space, arrows and R', async ({ page }) => {
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(tick(page)).toHaveText(/^3\.0 \//)
  await page.keyboard.press('ArrowLeft')
  await expect(tick(page)).toHaveText(/^2\.0 \//)
  await page.keyboard.press('r')
  await expect(tick(page)).toHaveText(/^0\.0 \//)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
})

test('language switch translates the UI and survives a reload', async ({ page }) => {
  await page.getByRole('button', { name: /^tr$/i }).click()
  await expect(page.getByRole('heading', { name: 'Ağ & Paket Simülatörü' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Oynat' })).toBeVisible()
  await expect(page.getByText('Paket İnceleyici')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Oynat' })).toBeVisible()
  await page.getByRole('button', { name: /^en$/i }).click()
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
})

test('clicking a packet shows its L2/L3/L4 headers in the inspector', async ({ page }) => {
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.locator('svg circle.cursor-pointer').first().click({ force: true })
  await expect(page.getByText('#p1')).toBeVisible()
  // the packet builder has fields with the same labels, so look inside the inspector only
  const inspector = page.locator('div', { has: page.getByRole('heading', { name: 'Packet Inspector' }) }).last()
  for (const f of ['Src MAC', 'Dst IP', 'Protocol', 'Src Port', 'Flags', 'Hex view', 'TTL per hop']) await expect(inspector.getByText(f, { exact: true })).toBeVisible()
  await expect(inspector.getByText('10.0.0.11', { exact: true }).first()).toBeVisible()
  await expect(inspector.getByText('TCP handshake: SYN')).toBeVisible()
})
