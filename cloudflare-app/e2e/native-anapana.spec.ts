import { expect, test } from '@playwright/test'
import { examples, installNative, sessionRequests } from './native'

const anapana = 'Anapana instructions'
const scan = 'Body scan · head to feet'

const closings = [
  { last: anapana, prayer: null, chant: 'outro-fade-in.mp3' },
  { last: anapana, prayer: 'closing-prayer-fade-in.mp3', chant: 'outro.mp3' },
  { last: scan, prayer: null, chant: 'outro.mp3' },
  { last: scan, prayer: 'closing-prayer.mp3', chant: 'outro.mp3' },
]

for (const { last, prayer, chant } of closings) {
  const voice = prayer ? 'prayer' : 'chant'
  test(`iOS builder sends matching totals and the right closing ${voice} after ${last}`, async ({ page }) => {
    await installNative(page)
    await page.getByRole('button', { name: 'Guided', exact: true }).click()
    await page.getByRole('combobox', { name: 'Guided session' }).selectOption('build-your-own')
    await page.getByLabel('Opening gong').selectOption('skip')
    if (prayer) await page.getByLabel('Closing prayer').selectOption('play')
    await page.getByRole('button', { name: /Your session/ }).click()
    const add = page.getByRole('group', { name: 'Add a part' })
    await add.getByRole('button', { name: anapana }).click()
    if (last === scan) await add.getByRole('button', { name: scan }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).click()

    const start = page.getByRole('button', { name: /Start session/ })
    const setup = await start.locator('span').last().innerText()
    await page.getByRole('button', { name: 'View session details' }).click()
    const rows = page.locator('.session-details')
    await expect(rows.locator('dt').first()).toHaveText(anapana)
    await expect(rows.locator('dd').first()).toHaveText('10:00')
    const total = await page.locator('.details-total span').last().innerText()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await start.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click()

    await expect(page.getByRole('status')).toHaveText('Preparing audio…')
    const messages = await sessionRequests(page)
    expect(messages).toHaveLength(1)
    const [request] = messages
    if (request.type !== 'session.start') throw new Error(`Unexpected ${request.type}`)
    if (last === anapana && !prayer) expect(request).toStrictEqual(examples['session.start.anapana'])

    // The recorded silence stays inside part_1. Only the voice immediately
    // after it uses a pre-faded file, never a second fade applied by iOS.
    const { steps, outline, totalSeconds } = request.plan
    expect(outline).toEqual(last === scan ? ['part_1', 'part_2'] : ['part_1'])
    expect(steps[0]).toMatchObject({
      id: 'part_1', label: anapana, type: 'audio', durationSeconds: 600, endsInSilentPractice: true,
    })
    expect(steps.map(step => step.audioSrc)).toEqual([
      '/audio/anapana-instructions-10min.mp3',
      ...last === scan ? ['/audio/body-scan/scan-first-20min.mp3'] : [],
      ...prayer ? [`/audio/chanting/${prayer}`] : [],
      `/audio/${chant}`,
    ])
    expect(steps.every(step => step.type === 'audio' && !step.fadeInSeconds)).toBe(true)

    // Setup rounds up to minutes. Details rounds up to whole seconds.
    expect(totalSeconds).toBeCloseTo(steps.reduce((sum, step) => sum + step.durationSeconds, 0), 6)
    expect(setup).toBe(`${Math.ceil(totalSeconds / 60)} min`)
    const [minutes, seconds] = total.split(':').map(Number)
    expect(minutes * 60 + seconds).toBe(Math.ceil(totalSeconds))
  })
}
