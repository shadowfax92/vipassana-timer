import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const bodyScans = [
  {
    name: 'Vipassana · 3 body scans · 60 min',
    summary: 'Three guided scans, with silence after each.',
    parts: ['Opening gong', 'Settling on the breath', 'Body scan 1 of 3', 'Silent practice', 'Body scan 2 of 3',
      'Silent practice', 'Body scan 3 of 3', 'Silent practice', 'Closing chant'],
    times: ['01:01', '02:00', '10:00', '08:00', '10:00', '08:00', '10:00', '09:27', '01:32'],
  },
  {
    name: 'Vipassana · 2 slow body scans · 60 min',
    summary: 'Two slow guided scans, with silence after each.',
    parts: ['Opening gong', 'Settling on the breath', 'Body scan 1 of 2', 'Silent practice', 'Body scan 2 of 2',
      'Silent practice', 'Closing chant'],
    times: ['01:01', '02:00', '15:00', '12:00', '15:00', '13:27', '01:32'],
  },
]

async function openGuided(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  return page.getByRole('combobox', { name: 'Guided session' })
}

test('the Guided tab lists every session and starts on three body scans', async ({ page }) => {
  const session = await openGuided(page)
  await expect(session.locator('option')).toHaveText([...bodyScans.map(entry => entry.name), 'Vipassana · full sitting'])
  await expect(session.locator('option:checked')).toHaveText(bodyScans[0].name)
  await expect(page.getByText(bodyScans[0].summary)).toBeVisible()
})

for (const entry of bodyScans) {
  test(`${entry.name}: fixed parts, gong choice and reload`, async ({ page }) => {
    const session = await openGuided(page)
    await session.selectOption({ label: entry.name })
    await expect(page.getByText(entry.summary)).toBeVisible()
    await expect(page.getByLabel('Instructions', { exact: true })).toHaveCount(0)
    const start = page.getByRole('button', { name: /Start session/ })
    await expect(start).toContainText('60 min')
    const gong = page.getByLabel('Opening gong', { exact: true })
    await gong.selectOption('skip')
    await expect(start).toContainText('59 min')
    await gong.selectOption('play')
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details dt')).toHaveText(entry.parts)
    await expect(page.locator('.session-details dd')).toHaveText(entry.times)
    await expect(page.locator('.details-total')).toContainText('60:00')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.reload()
    await expect(session.locator('option:checked')).toHaveText(entry.name)
    await expect(page.getByText(entry.summary)).toBeVisible()
    await expect(start).toContainText('60 min')
  })

  test(`${entry.name}: the gong hands over to settling on the breath`, async ({ page }) => {
    const session = await openGuided(page)
    await session.selectOption({ label: entry.name })
    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Opening gong', exact: true })).toBeVisible()
    const progress = page.getByRole('progressbar', { name: 'Recording progress' })
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    const settle = page.waitForRequest(request => new URL(request.url()).pathname === '/audio/body-scan/settle.mp3')
    await page.getByRole('button', { name: 'Skip recording' }).click()
    await settle
    await expect(page.getByRole('heading', { name: 'Settling on the breath', exact: true })).toBeVisible()
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    expect(Number(await progress.getAttribute('max'))).toBeCloseTo(120, 0)
    await page.getByRole('button', { name: 'End session' }).click()
    await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
  })
}
