import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const NO_TIME_LIMIT = 'The full recording plays without a time limit.'
const ESTIMATE = 'The finish time is an estimate.'

const entries = [
  {
    name: 'Vipassana · 3 body scans · 60 min',
    summary: 'Three guided scans, with silence after each.',
    parts: ['Opening gong', 'Settling on the breath', 'Body scan 1 of 3', 'Silent practice', 'Body scan 2 of 3',
      'Silent practice', 'Body scan 3 of 3', 'Silent practice', 'Closing chant'],
    times: ['01:01', '02:00', '10:00', '08:00', '10:00', '08:00', '10:00', '09:27', '01:32'],
    total: '60:00', start: '60 min', startWithoutGong: '59 min', noTimeLimit: false, detailsNote: ESTIMATE,
    afterGong: { label: 'Settling on the breath', path: '/audio/body-scan/settle.mp3', seconds: 120 },
  },
  {
    name: 'Vipassana · 2 slow body scans · 60 min',
    summary: 'Two slow guided scans, with silence after each.',
    parts: ['Opening gong', 'Settling on the breath', 'Body scan 1 of 2', 'Silent practice', 'Body scan 2 of 2',
      'Silent practice', 'Closing chant'],
    times: ['01:01', '02:00', '15:00', '12:00', '15:00', '13:27', '01:32'],
    total: '60:00', start: '60 min', startWithoutGong: '59 min', noTimeLimit: false, detailsNote: ESTIMATE,
    afterGong: { label: 'Settling on the breath', path: '/audio/body-scan/settle.mp3', seconds: 120 },
  },
  {
    name: 'Vipassana · original sitting · 57 min',
    summary: 'One continuous recording of the sitting.',
    parts: ['Opening gong', 'Guided sitting'],
    times: ['01:01', '56:59'],
    total: '58:00', start: '58 min', startWithoutGong: '57 min', noTimeLimit: true,
    detailsNote: `${ESTIMATE} Your full recording will play.`,
    afterGong: { label: 'Guided sitting', path: '/audio/guided/vipassana-iphone-sitting.mp3', seconds: 3419 },
  },
]

async function openGuided(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  return page.getByRole('combobox', { name: 'Guided session' })
}

test('the Guided tab lists every session and starts on three body scans', async ({ page }) => {
  const session = await openGuided(page)
  await expect(session.locator('option')).toHaveText(entries.map(entry => entry.name))
  await expect(session.locator('option:checked')).toHaveText(entries[0].name)
  await expect(page.getByText(entries[0].summary)).toBeVisible()
})

for (const entry of entries) {
  test(`${entry.name}: fixed parts, gong choice and reload`, async ({ page }) => {
    const session = await openGuided(page)
    await session.selectOption({ label: entry.name })
    await expect(page.getByText(entry.summary)).toBeVisible()
    await expect(page.getByText(NO_TIME_LIMIT)).toHaveCount(entry.noTimeLimit ? 1 : 0)
    await expect(page.getByLabel('Instructions', { exact: true })).toHaveCount(0)
    const start = page.getByRole('button', { name: /Start session/ })
    await expect(start).toContainText(entry.start)
    const gong = page.getByLabel('Opening gong', { exact: true })
    await gong.selectOption('skip')
    await expect(start).toContainText(entry.startWithoutGong)
    await gong.selectOption('play')
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details dt')).toHaveText(entry.parts)
    await expect(page.locator('.session-details dd')).toHaveText(entry.times)
    await expect(page.locator('.details-total')).toContainText(entry.total)
    await expect(page.getByRole('dialog').locator('p.supporting')).toHaveText(entry.detailsNote)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.reload()
    await expect(session.locator('option:checked')).toHaveText(entry.name)
    await expect(page.getByText(entry.summary)).toBeVisible()
    await expect(start).toContainText(entry.start)
  })

  test(`${entry.name}: the gong hands over to ${entry.afterGong.label.toLowerCase()}`, async ({ page }) => {
    const session = await openGuided(page)
    await session.selectOption({ label: entry.name })
    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Opening gong', exact: true })).toBeVisible()
    const progress = page.getByRole('progressbar', { name: 'Recording progress' })
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    const next = page.waitForRequest(request => new URL(request.url()).pathname === entry.afterGong.path)
    await page.getByRole('button', { name: 'Skip recording' }).click()
    await next
    await expect(page.getByRole('heading', { name: entry.afterGong.label, exact: true })).toBeVisible()
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    expect(Number(await progress.getAttribute('max'))).toBeCloseTo(entry.afterGong.seconds, 0)
    await page.getByRole('button', { name: 'End session' }).click()
    await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
  })
}
