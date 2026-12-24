import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { FocusOutcome, FocusState } from '../src/host/contract'
import { examples, installNative, requests } from './native'

const bell = (page: Page) => page.getByRole('button', { name: /^Do Not Disturb during sessions/ })
const focusRequests = async (page: Page) => (await requests(page)).filter(r => r.type.startsWith('focus.'))
const pushFocus = (page: Page, patch: Partial<FocusState>) => page.evaluate(
  focus => window.fake.push({ type: 'focus.state', focus }), { ...examples['focus.state'].focus, ...patch })

test('the browser has no Do Not Disturb controls or copy', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Daily Vipassana' })).toBeVisible()
  await expect(bell(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(/Do Not Disturb|Shortcuts/)
})

test('the iOS bell mirrors theme, starts off and follows native consent through reload', async ({ page }, info) => {
  await installNative(page)
  await expect(bell(page)).toHaveAccessibleName(/, off$/)
  const left = (await bell(page).boundingBox())!
  const right = (await page.getByRole('button', { name: /Switch to light theme/ }).boundingBox())!
  expect(left).toEqual({ ...right, x: page.viewportSize()!.width - right.x - right.width })
  await page.screenshot({ path: info.outputPath('bell-off.png') })
  await bell(page).click()
  const sheet = page.getByRole('dialog', { name: 'Do Not Disturb' })
  await expect(sheet).toBeVisible()
  for (const text of ['iPhone doesn’t let apps', 'calls may still ring', 'Daily Vipassana Focus',
    'Shortcut Input', 'Get Current Focus', 'Adjust Date', 'Current Date', 'Set Focus',
    'until Adjusted Date', 'Stop and Output “kept”', 'Stop and Output “on”', 'Stop and Output “off”']) {
    await expect(sheet).toContainText(text)
  }
  const control = sheet.getByLabel('During sessions')
  await expect(control).toHaveValue('off')
  await expect(sheet.getByRole('status')).toContainText('No tests')
  await page.screenshot({ path: info.outputPath('focus-setup.png') })
  expect(await focusRequests(page)).toEqual([])
  await control.selectOption('on')
  expect(await focusRequests(page)).toEqual([examples['focus.setEnabled']])
  // No optimistic consent. The native side might be unable to open Shortcuts.
  await expect(control).toHaveValue('off')
  await pushFocus(page, { lastOutcome: null, checkedAt: null })
  await expect(control).toHaveValue('on')
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(bell(page)).toBeFocused()
  await page.reload()
  await expect(bell(page)).toHaveAccessibleName(/, on$/)
  await page.screenshot({ path: info.outputPath('bell-on.png') })
  await bell(page).click()
  await control.selectOption('off')
  expect(await focusRequests(page)).toEqual([{ type: 'focus.setEnabled', enabled: false }])
  await pushFocus(page, { enabled: false, lastOutcome: null, checkedAt: null })
  await page.keyboard.press('Escape')
  await expect(bell(page)).toHaveAccessibleName(/, off$/)
})

test('setup and both tests are explicit and independent of opt-in', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ colorScheme: 'light' })
  await installNative(page)
  await bell(page).click()
  const sheet = page.getByRole('dialog')
  expect(await sheet.evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
  await sheet.getByRole('button', { name: 'Open Shortcuts' }).click()
  const on = sheet.getByRole('button', { name: 'Test: on for 1 minute' })
  const off = sheet.getByRole('button', { name: 'Test: off' })
  await on.click()
  await pushFocus(page, { enabled: false, lastOutcome: 'waiting' })
  await expect(on).toBeDisabled()
  await expect(off).toBeDisabled()
  await pushFocus(page, { enabled: false, lastOutcome: 'on' })
  await off.click()
  await page.screenshot({ path: info.outputPath('focus-small.png') })
  expect(await focusRequests(page)).toEqual([examples['focus.openShortcuts'], examples['focus.test'],
    { type: 'focus.test', action: 'off' }])
  await expect(sheet.getByLabel('During sessions')).toHaveValue('off')
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(bell(page)).toBeFocused()
})

test('each Shortcut outcome shows a dated report and a next step where needed', async ({ page }, info) => {
  await installNative(page)
  await bell(page).click()
  const status = page.getByRole('dialog').getByRole('status')
  const messages: Record<FocusOutcome, string> = {
    waiting: 'Waiting for Shortcuts', on: 'turned on Do Not Disturb', kept: 'left it alone', off: 'turned off Do Not Disturb',
    cancelled: 'allow it to finish', error: 'Check its name and actions', unexpected: 'Check the Stop and Output',
    mismatch: 'Ignored a reply', noAnswer: 'No reply from Shortcuts', inactive: 'wasn’t active',
    expired: 'time limit passed', unowned: 'Nothing to switch off', busy: 'End your session',
    rehearsal: 'disabled in rehearsal', unavailable: 'Install Apple’s Shortcuts app',
  }
  for (const lastOutcome of Object.keys(messages) as FocusOutcome[]) {
    await pushFocus(page, { lastOutcome, lastError: lastOutcome === 'error' ? 'Shortcut not found' : null,
      enabled: lastOutcome !== 'unavailable' })
    await expect(status).toContainText(messages[lastOutcome])
    await expect(status.locator('time')).toHaveAttribute('datetime', examples['focus.state'].focus.checkedAt!)
    await expect(status.locator('time')).toContainText('2026')
    if (lastOutcome === 'error') await expect(status).toContainText('Shortcut not found')
    else await expect(status).not.toContainText('Shortcut not found')
  }
  await expect(page.getByLabel('During sessions', { exact: true })).toHaveValue('off')
  await page.screenshot({ path: info.outputPath('focus-unavailable.png') })
  await page.reload()
  await bell(page).click()
  await expect(status).toContainText(messages.unavailable)
})

test('opening the sheet during a session cannot run tests or issue playback commands', async ({ page }) => {
  await installNative(page, {
    session: { plan: examples['session.start.build-your-own'].plan, snapshot: examples['session.state'].snapshot },
    focus: examples['focus.state'].focus,
  })
  await bell(page).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Test: on for 1 minute' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Test: off' })).toBeDisabled()
  await expect(dialog).toContainText('End your session before testing.')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('08:09')).toBeVisible()
  expect((await requests(page)).filter(r => /^(session|focus)\./.test(r.type))).toEqual([])
})
