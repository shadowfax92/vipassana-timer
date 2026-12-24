import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { defaultPreferences, preferencesCookie, readPreferences } from '../src/lib/preferences'
import type { Preferences } from '../src/lib/preferences'
import { examples, installNative, pushSession, requests, sessionRequests } from './native'

const built = examples['session.start.build-your-own']
const silence = examples['session.state'].snapshot
const idle = { status: 'idle', stepIndex: null, stepId: null, timeRemaining: 0 } as const
const webCalls = (page: Page) => page.evaluate(() => window.fake.webCalls)
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const start = (page: Page) => page.getByRole('button', { name: /Start session/ }).click()
const reply = (page: Page) => page.evaluate(() => window.fake.reply())

for (const sitting of ['custom', 'two-slow-body-scans', 'original-sitting'] as const) {
  test(`Start sends the full ${sitting} plan from the shared examples`, async ({ page }) => {
    await installNative(page)
    if (sitting === 'custom') {
      await page.getByRole('button', { name: /Audio & gongs/ }).click()
      await page.getByLabel('Mettā').selectOption('play')
      await button(page, 'Done').click()
    } else {
      await button(page, 'Guided').click()
      await page.getByRole('combobox', { name: 'Guided session' }).selectOption(sitting)
    }
    await start(page)
    await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click()
    await expect(page.getByRole('status')).toHaveText('Preparing audio…')
    expect(await sessionRequests(page)).toStrictEqual([examples[`session.start.${sitting}`]])
    expect(await webCalls(page)).toEqual([])
  })
}

test('native starts once, waits for the reply, and updates the sitting only from newer snapshots', async ({ page }) => {
  await installNative(page, { preferences: examples['preferences.save'].value })
  await expect(page.locator('html')).toHaveAttribute('data-host', 'ios')
  await start(page)
  const reminder = page.getByRole('dialog')
  await expect(reminder).toContainText('Check your volume')
  await expect(reminder).toContainText('If headphones disconnect, audio may play on the speaker.')
  await expect(reminder).toContainText('You can lock your screen')
  await expect(reminder).toContainText('Don’t swipe the app away')
  await reminder.getByRole('button', { name: 'Start session', exact: true }).click()
  const status = page.getByRole('status')
  await expect(status).toHaveText('Preparing audio…')
  expect(await sessionRequests(page)).toStrictEqual([built])
  await pushSession(page, silence)
  await expect(status).toHaveText('Preparing audio…')
  await reply(page)
  await expect(page.getByRole('heading', { name: 'Silent practice' })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText('08:09')
  await expect(page.getByRole('progressbar')).toHaveCount(0)
  await expect(page.getByText('You can lock your screen. Your session keeps playing.')).toBeVisible()
  const parts = page.getByRole('list', { name: 'Your session' })
  await expect(parts.locator('.part-done')).toContainText('Body scan · head to feet')
  await expect(parts.locator('[aria-current="step"]')).toContainText('Silent practice')
  await expect(parts.locator('.part-upcoming')).toHaveCount(2)
  await button(page, 'Skip silent practice').click()
  await pushSession(page, { seq: 41, status: 'complete' })
  await pushSession(page, { seq: 42, timeRemaining: 1 })
  await expect(page.getByRole('timer')).toHaveText('08:09')

  const recording = { stepIndex: 4, stepId: 'part_3', timeRemaining: 0 }
  const progress = { current: 122.5, duration: 1200 }
  await pushSession(page, { ...recording, seq: 43, progress: { ...progress, recovery: 'resume' } })
  await expect(page.getByRole('heading', { name: 'Body scan · feet to head' })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText('17:58')
  await expect(page.getByRole('progressbar')).toHaveAttribute('value', '122.5')
  await expect(page.getByRole('progressbar')).toHaveAttribute('max', '1200')
  await expect(parts.locator('[aria-current="step"]')).toContainText('Body scan · feet to head')
  await expect(status).toHaveText('Recording paused')
  await button(page, 'Resume recording').click()
  await pushSession(page, { ...recording, seq: 44, progress: { ...progress, recovery: 'retry' } })
  await expect(status).toHaveText('Waiting for audio…')
  await button(page, 'Retry recording').click()
  await pushSession(page, { ...recording, seq: 45, progress: { ...progress, current: 131, recovery: null } })
  await expect(page.getByRole('timer')).toHaveText('17:49')
  await expect(status).toBeEmpty()
  await button(page, 'Skip recording').click()
  await button(page, 'End session').click()
  expect(await sessionRequests(page)).toEqual([built, examples['session.skip'], examples['session.recover'],
    examples['session.recover'], examples['session.skip'], examples['session.stop']])
  await pushSession(page, { ...idle, seq: 46 })
  await pushSession(page, { seq: 45 })
  await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
  expect(await webCalls(page)).toEqual([])
})

test('a reload restores the native plan, position and recovery even when setup differs', async ({ page }) => {
  await installNative(page, { session: { plan: built.plan, snapshot: silence } })
  await expect(page.getByRole('timer')).toHaveText('08:09')
  await pushSession(page, { seq: 43, stepIndex: 5, stepId: 'part_4', timeRemaining: 0,
    progress: { current: 12, duration: 600, recovery: 'resume' } })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Anapana instructions' })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText('09:48')
  await expect(button(page, 'Resume recording')).toBeVisible()
  await expect(page.locator('[aria-current="step"]')).toContainText('Anapana instructions')
  await page.evaluate(event => window.fake.push(event), examples['focus.state'])
  await pushSession(page, { seq: 43, status: 'error' })
  await expect(page.getByRole('timer')).toHaveText('09:48')
  expect(await sessionRequests(page)).toEqual([])
  await pushSession(page, { ...idle, seq: 44, status: 'complete' })
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  await page.reload()
  await button(page, 'New session').click()
  expect(await sessionRequests(page)).toEqual([examples['session.stop']])
  await pushSession(page, { ...idle, seq: 45 })
  await expect(button(page, '60 min')).toHaveAttribute('aria-pressed', 'true')
  expect(await webCalls(page)).toEqual([])
})

test('failed starts display native errors and Back to setup stops the player', async ({ page }) => {
  await installNative(page)
  await start(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click()
  await pushSession(page, { ...idle, status: 'error', errorMessage: 'Recording unavailable.' })
  await reply(page)
  await expect(page.getByRole('alert')).toContainText('Session interrupted')
  await expect(page.getByRole('alert')).toContainText('Recording unavailable.')
  expect(await webCalls(page)).toEqual([])
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Recording unavailable.')
  await button(page, 'Back to setup').click()
  expect(await sessionRequests(page)).toEqual([examples['session.stop']])
  await pushSession(page, { ...idle, seq: 43 })
  await expect(button(page, '60 min')).toBeVisible()
})

test('a rejected start returns through the error screen without switching players', async ({ page }) => {
  await installNative(page)
  await page.evaluate(() => {
    const handler = window.webkit!.messageHandlers!.dailyVipassana!
    const post = handler.postMessage
    handler.postMessage = request => request.type === 'session.start' ? Promise.reject(new Error('Rejected')) : post(request)
  })
  await start(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click()
  await expect(page.getByRole('alert')).toContainText('Session interrupted')
  await button(page, 'Back to setup').click()
  await expect(button(page, '60 min')).toBeVisible()
  expect(await sessionRequests(page)).toEqual([examples['session.stop']])
  expect(await webCalls(page)).toEqual([])
})

test('every saved choice round trips through native storage, with a theme message on launch and change', async ({ page }) => {
  await installNative(page)
  let expected = defaultPreferences()
  const saves = async () => (await requests(page)).filter(r => r.type === 'preferences.save')
  const appearance = async () => (await requests(page)).filter(r => r.type === 'appearance.set')
  const saved = async (patch: Partial<Preferences>) => {
    expected = { ...expected, ...patch }
    await expect.poll(async () => (await saves()).at(-1)?.value).toBe(preferencesCookie(expected, false))
  }
  await expect(button(page, '60 min')).toHaveAttribute('aria-pressed', 'true')
  expect(await appearance()).toEqual([examples['appearance.set']])
  await button(page, 'Switch to light theme').click()
  await saved({ theme: 'light' })
  const light = { type: 'appearance.set', theme: 'light' }
  expect(await appearance()).toEqual([examples['appearance.set'], light])
  await button(page, '30 min').click()
  await saved({ totalMinutes: 30 })
  await page.getByLabel('Instructions').selectOption('anapana')
  await saved({ customInstructionType: 'anapana' })
  await page.getByLabel('Instructions').selectOption('skip')
  await saved({ enableInstructions: false })
  await page.getByRole('button', { name: /Audio & gongs/ }).click()
  for (const field of ['Opening gong', 'Intro chanting', 'Outro chanting']) await page.getByLabel(field).selectOption('skip')
  await page.getByLabel('Mettā').selectOption('play')
  await button(page, 'Done').click()
  await saved({ enableGong: false, introDuration: 'none', outroDuration: 'none', enableMetta: true })
  await button(page, 'Guided').click()
  await saved({ mode: 'guided' })
  await page.getByRole('combobox', { name: 'Guided session' }).selectOption('build-your-own')
  await saved({ guidedSession: 'build-your-own' })
  await page.getByLabel('Opening prayer').selectOption('play')
  await saved({ enableOpeningPrayer: true })
  await page.getByLabel('Closing prayer').selectOption('play')
  await saved({ enableClosingPrayer: true })
  await page.getByRole('button', { name: /Your session/ }).click()
  await button(page, 'Anapana instructions').click()
  await button(page, 'Done').click()
  await saved({ builtSession: [{ kind: 'anapana', minutes: 10 }] })
  await start(page)
  await page.getByRole('checkbox').check()
  await page.getByRole('dialog').getByRole('button', { name: 'Start session' }).click()
  await saved({ hideStartReminder: true })
  expect(readPreferences((await saves()).at(-1)!.value)).toEqual(expected)
  expect(await webCalls(page)).toEqual([])
  await page.reload()
  await expect(button(page, 'Switch to dark theme')).toBeVisible()
  expect(await appearance()).toEqual([light])
  await expect(page.getByRole('combobox', { name: 'Guided session' })).toHaveValue('build-your-own')
  await expect(page.getByText('Anapana instructions')).toBeVisible()
  for (const field of ['Opening prayer', 'Closing prayer']) await expect(page.getByLabel(field)).toHaveValue('play')
  await expect(page.getByLabel('Opening gong')).toHaveValue('skip')
  await page.getByRole('navigation').getByText('Custom').click()
  await saved({ mode: 'custom' })
  await expect(button(page, '30 min')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Instructions')).toHaveValue('skip')
  await expect(page.getByRole('button', { name: /Audio & gongs/ })).toContainText('Mettā on')
  await start(page)
  await expect(page.getByRole('status')).toHaveText('Preparing audio…')
  expect(await webCalls(page)).toEqual([])
})

test('corrupt native storage uses defaults without consulting cookies', async ({ page }) => {
  await installNative(page, { preferences: 'daily_vipassana_preferences=%' })
  await expect(button(page, '60 min')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Instructions')).toHaveValue('vipassana')
  await expect(button(page, 'Switch to light theme')).toBeVisible()
  await start(page)
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await webCalls(page)).toEqual([])
})

for (const marker of ['boot', 'handler']) {
  test(`the ${marker} alone leaves the page in browser mode`, async ({ page }) => {
    await page.addInitScript(({ marker, boot }) => {
      if (marker === 'boot') window.__DV_NATIVE__ = boot
      else window.webkit = { messageHandlers: { dailyVipassana: { postMessage: async () => null } } }
    }, { marker, boot: examples.boot })
    await page.goto('/')
    await start(page)
    await expect(page.getByRole('dialog', { name: 'Keep the app open' })).toContainText('Keep your screen unlocked')
    expect(await page.locator('html').getAttribute('data-host')).toBeNull()
  })
}
