import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const EN = ['Network Overview', 'TCP & Transport', 'TCP vs UDP', 'DNS & ARP', 'DNS Resolution', 'Firewall', 'Routing & ICMP']
const TR = ['Ağ Genel Bakış', 'TCP ve Taşıma', 'TCP ve UDP', 'DNS ve ARP', 'DNS çözümleme', 'Güvenlik duvarı', 'Yönlendirme ve ICMP']
// words that would mean an untranslated English string leaked into the Turkish UI
const ENGLISH = /\b(Packet loss|Drop next|Scenarios?|Controls|Resolve a name|Add rule|Remove rule|Delivered|Retransmissions|Decrypt|Encrypted Payload|Copy link|Nothing learned)\b/

for (const [w, h] of [[1440, 860], [1100, 800], [820, 1000], [390, 844]]) test(`sweep ${w}px: every scenario in 2 languages`, async ({ page }) => {
  test.setTimeout(300000)
  const problems: string[] = []
  const report: string[] = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`console ${m.type()}: ${m.text()}`))
  await page.goto('/')
  let visited = 0
  {
    await page.setViewportSize({ width: w, height: h })
    for (const lang of ['EN', 'TR']) {
      await page.getByRole('button', { name: lang.toLowerCase(), exact: true }).first().click()
      for (const m of lang === 'EN' ? EN : TR) {
        await page.getByRole('button', { name: m, exact: true }).first().click()
        const items = page.locator('ul > li > button:has(div.text-xs.font-medium)')
        const n = await items.count()
        for (let i = 0; i < n; i++) {
          await items.nth(i).click()
          await page.getByRole('slider').first().waitFor()
          visited++
          const ov = await page.evaluate(() => document.documentElement.scrollWidth)
          if (ov > w) report.push(`overflow ${w}px ${lang} ${m} #${i}: ${ov}`)
          if (lang === 'TR') {
            const text = await page.locator('body').innerText()
            const hit = ENGLISH.exec(text)
            if (hit) report.push(`English in TR ${m} #${i}: "${hit[0]}"`)
          }
          if (w === 1440 && lang === 'EN') {
            const ids = (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)
            if (ids.length) report.push(`axe ${m} #${i}: ${ids.join(',')}`)
          }
        }
      }
    }
  }
  console.log(`visited ${visited} scenario views`)
  console.log(report.join('\n') || 'report clean')
  expect(problems).toEqual([])
  expect(report).toEqual([])
})
