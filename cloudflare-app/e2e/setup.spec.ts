import { expect, test } from '@playwright/test'
import { observeRecordings, position } from './recording'

for (const recording of [
  { value: 'vipassana', label: 'Vipassana instructions', duration: 156.003265, path: '/audio/instructions.mp3' },
  { value: 'anapana', label: 'Anapana instructions', duration: 434.9, path: '/audio/anapana-instructions.mp3' },
]) {
  test(`custom ${recording.value} selection persists and plays the selected recording`, async ({ page }) => {
    await page.goto('/')
    const instructions = page.getByLabel('Instructions', { exact: true })
    await expect(instructions.locator('option')).toHaveText(['Skip', 'Vipassana', 'Anapana'])
    await instructions.selectOption(recording.value)
    // Omit the opening audio so the first real playback proves the selected
    // instructions reach the existing engine, including after a cookie reload.
    await page.getByRole('button', { name: /Audio & gongs/ }).click()
    await page.getByLabel('Opening gong', { exact: true }).selectOption('skip')
    await page.getByLabel('Intro chanting', { exact: true }).selectOption('skip')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.reload()
    await expect(instructions).toHaveValue(recording.value)
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details')).toContainText(recording.label)
    await expect(page.locator('.details-total')).toContainText('60:00')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    const audioRequest = page.waitForRequest(request => new URL(request.url()).pathname === recording.path)
    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    await audioRequest
    await expect(page.getByRole('heading', { name: recording.label, exact: true })).toBeVisible()
    const progress = page.getByRole('progressbar', { name: 'Recording progress' })
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    // Decoders may differ by an MP3 frame; both must play the complete clip.
    expect(Number(await progress.getAttribute('max'))).toBeCloseTo(recording.duration, 0)
    await page.getByRole('button', { name: 'Skip recording' }).click()
    await expect(page.getByRole('button', { name: 'Skip silent practice' })).toBeVisible()
    await page.getByRole('button', { name: 'End session' }).click()
    await instructions.selectOption('skip')
    await page.reload()
    await expect(instructions).toHaveValue('skip')
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details')).not.toContainText('instructions')
  })
}

test('duration, live finish time and audio choices stay consistent', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-27T19:00:00-07:00') })
  await page.goto('/')
  await expect(page.locator('.finish-preview time')).toHaveText('8:00 PM')
  await page.getByRole('button', { name: '30 min', exact: true }).click()
  await expect(page.locator('.finish-preview time')).toHaveText('7:30 PM')
  await page.clock.fastForward(60_000)
  await expect(page.locator('.finish-preview time')).toHaveText('7:31 PM')
  await page.getByRole('button', { name: 'View session details' }).click()
  await expect(page.getByRole('dialog')).toContainText('Your 30 minutes')
  await expect(page.locator('.details-total')).toContainText('30:00')
  const parts = await page.locator('.session-details dd').allTextContents()
  expect(parts.reduce((sum, text) => { const [min, sec] = text.split(':').map(Number); return sum + min * 60 + sec }, 0)).toBe(30 * 60)
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('button', { name: /Audio & gongs/ }).click()
  await page.getByLabel('Opening gong', { exact: true }).selectOption('skip')
  await page.getByLabel('Mettā', { exact: true }).selectOption('play')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: '30 min', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /Audio & gongs/ })).toContainText('Mettā on')
  await page.getByRole('button', { name: 'View session details' }).click()
  await expect(page.locator('.details-total')).toContainText('30:00')
  await expect(page.locator('.session-details')).not.toContainText('Gong')
})

test('dismissed drafts do not persist and the reminder traps/restores focus', async ({ page, context }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Audio & gongs/ }).click()
  await page.getByLabel('Mettā', { exact: true }).selectOption('play')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /Audio & gongs/ })).toBeFocused()
  await expect(page.getByRole('button', { name: /Audio & gongs/ })).toContainText('Mettā off')
  const start = page.getByRole('button', { name: /Start session/ })
  await start.click()
  const dialog = page.getByRole('dialog', { name: 'Keep the app open' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('checkbox').check()
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(start).toBeFocused()
  const cookie = (await context.cookies()).find(item => item.name === 'daily_vipassana_preferences')!
  expect(JSON.parse(decodeURIComponent(cookie.value)).hideStartReminder).toBe(false)
  await start.click()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
})

test('confirmed reminder preference survives reload and starts the existing audio', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await page.getByRole('button', { name: /Start session/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Start session', exact: true }).click()
  await expect(page.getByRole('button', { name: 'End session' })).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'Recording progress' })).toBeVisible()
  await expect.poll(async () => Number(await page.getByRole('progressbar', { name: 'Recording progress' }).getAttribute('value'))).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Skip recording' }).click()
  await expect(page.getByRole('heading', { name: 'Intro Chanting', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'End session' }).click()
  await page.reload()
  await page.getByRole('button', { name: /Start session/ }).click()
  await expect(page.getByRole('button', { name: 'End session' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('unchecked confirmation shows the reminder next time', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /Start session/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
  // Exercise the UI after playback begins; rapid cancellation during audio.load
  // belongs to the existing engine, which this UI change deliberately preserves.
  await expect.poll(async () => Number(await page.getByRole('progressbar', { name: 'Recording progress' }).getAttribute('value'))).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'End session' }).click()
  await page.getByRole('button', { name: /Start session/ }).click()
  await expect(page.getByRole('dialog', { name: 'Keep the app open' })).toBeVisible()
})

test('short custom durations require room for recordings; guided sessions keep their fixed length', async ({ page }) => {
  await page.goto('/')
  await page.locator('.duration-presets').getByRole('button', { name: 'Custom', exact: true }).click()
  await page.getByLabel('Minutes', { exact: true }).fill('1')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Choose at least 12 minutes')
  await expect(page.getByRole('button', { name: /Start session/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  await expect(page.getByRole('button', { name: /Start session/ })).toBeEnabled()
  await expect(page.getByRole('button', { name: /Start session/ })).toContainText('60 min')
})

test('theme persists and layouts fit small screens', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.screenshot({ path: testInfo.outputPath('setup-dark.png'), fullPage: true })
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.screenshot({ path: testInfo.outputPath('setup-light.png'), fullPage: true })
  await page.getByRole('button', { name: /Start session/ }).click()
  await page.screenshot({ path: testInfo.outputPath('reminder-light.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await page.getByRole('button', { name: /Start session/ }).click()
  await page.screenshot({ path: testInfo.outputPath('reminder-dark.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Audio & gongs/ }).click()
  await page.screenshot({ path: testInfo.outputPath('audio-sheet.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 320, height: 568 })
  await page.getByRole('button', { name: /Start session/ }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('reminder-small.png'), fullPage: true })
})


test('custom duration restores focus on Escape and Done', async ({ page }) => {
  await page.goto('/')
  const trigger = page.locator('.duration-presets button').last()
  await trigger.click()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.getByLabel('Minutes', { exact: true }).fill('45')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(trigger).toHaveText('45 min')
  await expect(trigger).toBeFocused()
})

for (const settlement of ['fulfillment', 'rejection']) {
  test(`late ${settlement} from a fading intro leaves the next recording alone`, async ({ page }) => {
    // Delay just the promise delivered to the player. The intro plays and is
    // skipped normally before its outstanding callback can affect instructions.
    await page.addInitScript(settlement => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        const started = play.call(this)
        if (this.src.endsWith('/instructions.mp3')) window.recording = this
        if (!this.src.endsWith('/default-intro.mp3')) return started
        return started.then(() => new Promise<void>((resolve, reject) => {
          window.releaseIntro = () => settlement === 'fulfillment' ? resolve() : reject(new Error('Late rejection'))
        }))
      }
    }, settlement)
    await page.goto('/')
    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    const skip = page.getByRole('button', { name: 'Skip recording' })
    await skip.click()
    await expect(page.getByRole('heading', { name: 'Intro Chanting' })).toBeVisible()
    await page.waitForFunction(() => !!window.releaseIntro)
    await skip.click()
    await expect(page.getByRole('heading', { name: 'Vipassana instructions' })).toBeVisible()
    await page.evaluate(() => window.releaseIntro())
    await expect.poll(() => page.evaluate(() => window.recording.currentTime)).toBeGreaterThan(0.5)
    expect(await page.evaluate(() => window.recording.volume)).toBe(1)
    await expect(page.getByRole('heading', { name: 'Vipassana instructions' })).toBeVisible()
  })
}

for (const order of ['normal', 'delayed']) {
  test(`external resume restores the intro fade with a ${order} pause rejection`, async ({ page }) => {
    await observeRecordings(page)
    await page.goto('/')
    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    await expect.poll(() => position(page)).toBeGreaterThan(0)
    if (order === 'delayed') {
      // Deliver the pending play's actual AbortError only after external play
      // has already resumed. Live paused will then be false.
      await page.evaluate(() => {
        const play = HTMLMediaElement.prototype.play
        HTMLMediaElement.prototype.play = function () {
          const started = play.call(this)
          if (!this.src.endsWith('/default-intro.mp3')) return started
          HTMLMediaElement.prototype.play = play
          return started.catch(error => new Promise<never>((_, reject) => {
            window.releaseIntro = () => reject(error)
          }))
        }
      })
    }
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    await page.route('**/default-intro.mp3', async route => {
      await gate
      await route.continue()
    })
    try {
      const pending = page.waitForRequest('**/default-intro.mp3')
      await page.getByRole('button', { name: 'Skip recording' }).click()
      await pending
      await page.evaluate(() => window.recording.pause())
      await expect(page.getByRole('button', { name: 'Resume recording' })).toBeVisible()
      await page.evaluate(() => { void window.recording.play() })
    } finally {
      release()
    }
    await expect.poll(() => position(page)).toBeGreaterThan(0.5)
    if (order === 'delayed') {
      await page.waitForFunction(() => !!window.releaseIntro)
      await page.evaluate(() => window.releaseIntro())
      await expect(page.getByRole('heading', { name: 'Intro Chanting' })).toBeVisible()
      await expect.poll(() => position(page)).toBeGreaterThan(1)
    }
    await expect.poll(() => page.evaluate(() => window.recording.volume)).toBeGreaterThan(0)
    expect(await page.evaluate(() => window.recording.volume)).toBeLessThan(1)
  })
}
