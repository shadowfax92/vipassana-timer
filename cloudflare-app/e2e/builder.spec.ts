import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { finishRecording, holdScan, observeRecordings, position } from './recording'

const viewports = [{ name: 'phone', width: 402, height: 874 }, { name: 'desktop', width: 1440, height: 1000 }] as const
const EMPTY = 'Nothing here yet. Tap Customize to add silence, Anapana instructions and body scans.'
const TOO_LONG = 'Your session is longer than 180 minutes. Remove a part or shorten a silence.'

async function openBuilder(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  await page.getByRole('combobox', { name: 'Guided session' }).selectOption({ label: 'Build your own' })
}

async function customize(page: Page) {
  await page.getByRole('button', { name: /Your session/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Your session' })
  await expect(dialog).toBeVisible()
  return dialog
}

const add = (dialog: Locator, label: string) => dialog.getByRole('group', { name: 'Add a part' }).getByRole('button', { name: label, exact: true }).click()
const handles = (dialog: Locator) => dialog.getByRole('button', { name: /^Move / })
const order = (dialog: Locator) => handles(dialog).evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
const parts = (dialog: Locator) => dialog.locator('.part-row').evaluateAll(rows => rows.map(row =>
  [row.querySelector('.part-label')!.textContent, row.querySelector('select')?.value].filter(Boolean).join(' ')))
const minutes = (dialog: Locator, part: number) => dialog.getByRole('combobox', { name: new RegExp(`^Minutes of .+, part ${part}$`) })

async function buildExample(dialog: Locator) {
  await add(dialog, 'Silent practice')
  await add(dialog, 'Body scan · head to feet')
  await add(dialog, 'Silent practice')
  await add(dialog, 'Body scan · feet to head')
}

/** Chromium takes real touches; Playwright has no touch move for WebKit, so it gets touch pointer events. */
async function touchDrag(page: Page, handle: Locator, dy: number, browserName: string, held = async () => {}) {
  const box = (await handle.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const path = Array.from({ length: 8 }, (_, step) => y + dy * (step + 1) / 8)
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const clientY of path) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: clientY }] })
    await held()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    return
  }
  const fire = (events: [string, number][]) => handle.evaluate(async (element, { x, events }) => {
    for (const [type, clientY] of events) {
      element.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY,
        bubbles: true, cancelable: true }))
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  }, { x, events })
  await fire([['pointerdown', y], ...path.map(clientY => ['pointermove', clientY] as [string, number])])
  await held()
  await fire([['pointerup', y + dy]])
}

async function mouseDrag(page: Page, handle: Locator, dy: number, held = async () => {}) {
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 8 })
  await held()
  await page.mouse.up()
}

test('an empty session cannot start and says how to begin', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-27T19:00:00-07:00'))
  await openBuilder(page)
  await expect(page.getByText(EMPTY)).toBeVisible()
  await expect(page.locator('.finish-preview time')).toHaveText('—')
  await expect(page.getByRole('button', { name: 'View session details' })).toBeDisabled()
  const start = page.getByRole('button', { name: /Start session/ })
  await expect(start).toBeDisabled()
  await expect(start).toHaveText('Start session')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Your session/ })).toHaveAttribute('aria-haspopup', 'dialog')
  const dialog = await customize(page)
  await expect(dialog.locator('.details-total')).toHaveText('Total duration—')
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled()
})

for (const viewport of viewports) {
  test(`${viewport.name}: build, save, reload, review and start a session`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await page.clock.install({ time: new Date('2026-09-27T19:00:00-07:00') })
    await openBuilder(page)
    let dialog = await customize(page)
    await add(dialog, 'Silent practice')
    await expect(minutes(dialog, 1)).toHaveValue('10')
    await expect(dialog.locator('.details-total')).toHaveText('Total duration12:33')
    await page.screenshot({ path: testInfo.outputPath('editor-one.png') })
    await add(dialog, 'Body scan · head to feet')
    await add(dialog, 'Silent practice')
    await add(dialog, 'Body scan · feet to head')
    expect(await order(dialog)).toEqual(['Move Silent practice, part 1 of 4', 'Move Body scan · head to feet, part 2 of 4',
      'Move Silent practice, part 3 of 4', 'Move Body scan · feet to head, part 4 of 4'])
    await expect(dialog.getByRole('combobox', { name: 'Minutes of Body scan · head to feet, part 2' })).toHaveValue('20')
    await expect(dialog.getByRole('combobox', { name: 'Minutes of Body scan · feet to head, part 4' })).toHaveValue('20')
    await expect(dialog.locator('.details-total')).toHaveText('Total duration62:33')
    await page.screenshot({ path: testInfo.outputPath('editor-four.png') })
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Your session/ })).toBeFocused()

    const labels = ['Silent practice', 'Body scan · head to feet', 'Silent practice', 'Body scan · feet to head']
    const check = async () => {
      await expect(page.locator('.built-session .part-label')).toHaveText(labels)
      await expect(page.locator('.built-session .part-minutes')).toHaveText(['10 min', '20 min', '10 min', '20 min'])
      await expect(page.getByRole('button', { name: /Start session/ })).toContainText('63 min')
      await expect(page.locator('.finish-preview time')).toHaveText('8:02 PM')
    }
    await check()
    await page.screenshot({ path: testInfo.outputPath('page.png'), fullPage: true })
    await page.reload()
    await check()
    await page.clock.fastForward(60_000)
    await expect(page.locator('.finish-preview time')).toHaveText('8:03 PM')

    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details dt')).toHaveText(['Opening gong', ...labels, 'Closing chant'])
    await expect(page.locator('.session-details dd')).toHaveText(['01:01', '10:00', '20:00', '10:00', '20:00', '01:32'])
    await expect(page.locator('.details-total')).toContainText('62:33')
    await page.getByRole('button', { name: 'Done', exact: true }).click()

    await page.getByLabel('Opening gong', { exact: true }).selectOption('skip')
    await expect(page.getByRole('button', { name: /Start session/ })).toContainText('62 min')
    dialog = await customize(page)
    await expect(dialog.locator('.details-total')).toHaveText('Total duration61:33')
    await page.keyboard.press('Escape')
    await page.getByLabel('Opening gong', { exact: true }).selectOption('play')

    await page.getByRole('button', { name: /Start session/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Opening gong', exact: true })).toBeVisible()
    const parts = page.getByRole('list', { name: 'Your session' }).getByRole('listitem')
    await expect(parts).toHaveText(labels.map((label, index) => new RegExp(`${label}${index % 2 ? 20 : 10} min$`)))
    await expect(parts.and(page.locator('[aria-current="step"]'))).toHaveCount(0)
    const progress = page.getByRole('progressbar', { name: 'Recording progress' })
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    await page.getByRole('button', { name: 'Skip recording' }).click()
    await expect(page.getByRole('heading', { name: 'Silent practice', exact: true })).toBeVisible()
    await expect(parts.nth(0)).toHaveAttribute('aria-current', 'step')
    await page.getByRole('button', { name: 'Skip silent practice' }).click()
    await expect(page.getByRole('heading', { name: 'Body scan · head to feet', exact: true })).toBeVisible()
    await expect(parts.nth(0)).not.toHaveAttribute('aria-current')
    await expect(parts.nth(0).locator('svg')).toHaveCount(1)
    await expect(parts.nth(1)).toHaveAttribute('aria-current', 'step')
    await expect(parts.nth(2)).toContainText('3')
    await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
    await page.screenshot({ path: testInfo.outputPath('playing.png'), fullPage: true })
    await page.getByRole('button', { name: 'End session' }).click()
    await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
  })

  test(`${viewport.name}: change minutes, remove, reorder by mouse and keyboard`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await openBuilder(page)
    const dialog = await customize(page)
    await buildExample(dialog)
    await minutes(dialog, 1).selectOption('20')
    await expect(minutes(dialog, 1)).toHaveValue('20')
    await expect(dialog.locator('.details-total')).toHaveText('Total duration72:33')

    await minutes(dialog, 3).focus()
    await minutes(dialog, 3).selectOption('other')
    const other = page.getByRole('dialog', { name: 'Silent practice' })
    await expect(other).toContainText('1–180 minutes.')
    await expect(other.getByLabel('Minutes', { exact: true })).toHaveValue('10')
    await other.getByLabel('Minutes', { exact: true }).fill('45')
    await page.keyboard.press('Escape')
    await expect(other).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(minutes(dialog, 3)).toHaveValue('10')
    await expect(minutes(dialog, 3)).toBeFocused()
    await minutes(dialog, 3).selectOption('other')
    await other.getByLabel('Minutes', { exact: true }).fill('45')
    await other.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(minutes(dialog, 3)).toHaveValue('45')
    await expect(minutes(dialog, 3).locator('option')).toHaveText(['5 min', '10 min', '15 min', '20 min', '45 min', 'Other…'])
    await expect(dialog.locator('.details-total')).toHaveText('Total duration107:33')

    await mouseDrag(page, handles(dialog).nth(2), -60)
    expect(await order(dialog)).toEqual(['Move Silent practice, part 1 of 4', 'Move Silent practice, part 2 of 4',
      'Move Body scan · head to feet, part 3 of 4', 'Move Body scan · feet to head, part 4 of 4'])
    await expect(minutes(dialog, 2)).toHaveValue('45')
    await page.screenshot({ path: testInfo.outputPath('dropped.png') })

    await handles(dialog).nth(3).focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(page.getByRole('button', { name: 'Move Body scan · feet to head, part 2 of 4' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('button', { name: 'Move Body scan · feet to head, part 3 of 4' })).toBeFocused()
    expect(await order(dialog)).toEqual(['Move Silent practice, part 1 of 4', 'Move Silent practice, part 2 of 4',
      'Move Body scan · feet to head, part 3 of 4', 'Move Body scan · head to feet, part 4 of 4'])

    await dialog.getByRole('button', { name: 'Remove Silent practice, part 1' }).click()
    expect(await order(dialog)).toEqual(['Move Silent practice, part 1 of 3', 'Move Body scan · feet to head, part 2 of 3',
      'Move Body scan · head to feet, part 3 of 3'])
    await expect(dialog.getByRole('button', { name: 'Remove Silent practice, part 1' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.locator('.built-session .part-label')).toHaveText(['Silent practice', 'Body scan · feet to head', 'Body scan · head to feet'])
    await expect(page.locator('.built-session .part-minutes')).toHaveText(['45 min', '20 min', '20 min'])
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details dd')).toHaveText(['01:01', '45:00', '20:00', '20:00', '01:32'])
  })
}

test('reorders by touch, without scrolling the sheet, which still scrolls elsewhere', async ({ browser, browserName }, testInfo) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 402, height: 874 } })
  const page = await context.newPage()
  await openBuilder(page)
  const dialog = await customize(page)
  await buildExample(dialog)
  await minutes(dialog, 1).selectOption('5')
  await minutes(dialog, 3).selectOption('15')
  for (let part = 5; part <= 9; part++) await add(dialog, 'Silent practice')
  const scrolled = () => dialog.evaluate(element => element.scrollTop)
  expect(await dialog.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  const top = await scrolled()
  await touchDrag(page, handles(dialog).nth(0), 100, browserName)
  expect(await scrolled()).toBe(top)
  expect((await parts(dialog)).slice(0, 4)).toEqual(['Body scan · head to feet 20', 'Silent practice 15', 'Silent practice 5',
    'Body scan · feet to head 20'])
  await page.screenshot({ path: testInfo.outputPath('touch-dropped.png') })
  if (browserName === 'chromium') {
    await touchDrag(page, dialog.locator('.part-label').nth(4), -200, browserName)
    await expect.poll(scrolled).toBeGreaterThan(top)
  }
  await context.close()
})

test('a scan can be 10 minutes and both prayers can play; both are kept after a reload', async ({ page }) => {
  await openBuilder(page)
  for (const label of ['Opening prayer', 'Closing prayer']) await expect(page.getByLabel(label, { exact: true })).toHaveValue('skip')
  const dialog = await customize(page)
  await buildExample(dialog)
  await minutes(dialog, 3).selectOption('5')
  await expect(dialog.locator('.details-total')).toHaveText('Total duration57:33')
  await expect(minutes(dialog, 2).locator('option')).toHaveText(['10 min', '20 min'])
  await minutes(dialog, 2).selectOption('10')
  await expect(dialog.locator('.details-total')).toHaveText('Total duration47:33')
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.built-session .part-minutes')).toHaveText(['10 min', '10 min', '5 min', '20 min'])
  await expect(page.getByRole('button', { name: /Start session/ })).toContainText('48 min')

  await page.getByLabel('Opening prayer', { exact: true }).selectOption('play')
  await page.getByLabel('Closing prayer', { exact: true }).selectOption('play')
  await expect(page.getByRole('button', { name: /Start session/ })).toContainText('54 min')
  await page.reload()
  for (const label of ['Opening prayer', 'Closing prayer']) await expect(page.getByLabel(label, { exact: true })).toHaveValue('play')
  await expect(page.locator('.built-session .part-minutes')).toHaveText(['10 min', '10 min', '5 min', '20 min'])
  await page.getByRole('button', { name: 'View session details' }).click()
  await expect(page.locator('.session-details dt')).toHaveText(['Opening gong', 'Opening prayer', 'Silent practice',
    'Body scan · head to feet', 'Silent practice', 'Body scan · feet to head', 'Closing prayer', 'Closing chant'])
  await expect(page.locator('.session-details dd')).toHaveText(['01:01', '02:57', '10:00', '10:00', '05:00', '20:00', '02:50', '01:32'])
  await expect(page.locator('.details-total')).toContainText('53:20')
  await page.getByRole('button', { name: 'Done', exact: true }).click()

  await page.getByRole('button', { name: /Start session/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
  const progress = page.getByRole('progressbar', { name: 'Recording progress' })
  const playing = () => expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0)
  await expect(page.getByRole('heading', { name: 'Opening gong', exact: true })).toBeVisible()
  await playing()
  await page.getByRole('button', { name: 'Skip recording' }).click()
  await expect(page.getByRole('heading', { name: 'Opening prayer', exact: true })).toBeVisible()
  const parts = page.getByRole('list', { name: 'Your session' }).getByRole('listitem')
  await expect(parts).toHaveText([/Silent practice10 min$/, /Body scan · head to feet10 min$/, /Silent practice5 min$/,
    /Body scan · feet to head20 min$/])
  await expect(parts.and(page.locator('[aria-current="step"]'))).toHaveCount(0)
  await playing()
  await page.getByRole('button', { name: 'End session' }).click()

  await page.getByRole('combobox', { name: 'Guided session' }).selectOption({ label: 'Vipassana · 2 slow body scans · 60 min' })
  await expect(page.getByLabel('Opening prayer', { exact: true })).toHaveCount(0)
})

test('the ✕ and Escape discard the draft; Done keeps it', async ({ page }) => {
  await openBuilder(page)
  let dialog = await customize(page)
  await add(dialog, 'Body scan · feet to head')
  await dialog.getByRole('button', { name: 'Close Your session' }).click()
  await expect(page.getByText(EMPTY)).toBeVisible()
  dialog = await customize(page)
  await expect(handles(dialog)).toHaveCount(0)
  await add(dialog, 'Silent practice')
  await page.keyboard.press('Escape')
  await expect(page.getByText(EMPTY)).toBeVisible()
  await expect(page.getByRole('button', { name: /Your session/ })).toBeFocused()
  dialog = await customize(page)
  await add(dialog, 'Silent practice')
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.built-session .part-label')).toHaveText(['Silent practice'])
  dialog = await customize(page)
  await dialog.getByRole('button', { name: 'Remove Silent practice, part 1' }).click()
  await expect(dialog.getByRole('group', { name: 'Add a part' }).getByRole('button').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.built-session .part-label')).toHaveText(['Silent practice'])
})

test('limits a session to 12 parts and 180 minutes', async ({ page }) => {
  await openBuilder(page)
  const dialog = await customize(page)
  const adds = dialog.getByRole('group', { name: 'Add a part' }).getByRole('button')
  for (let part = 1; part <= 12; part++) await add(dialog, part % 2 ? 'Silent practice' : 'Body scan · feet to head')
  await expect(adds).toHaveCount(4)
  for (const button of await adds.all()) await expect(button).toBeDisabled()
  await expect(dialog.getByText('At most 12 parts.')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveText(TOO_LONG)
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText(TOO_LONG)
  const start = page.getByRole('button', { name: /Start session/ })
  await expect(start).toBeDisabled()
  await expect(start).toContainText('183 min')
  await expect(start).toBeInViewport()
  await page.getByRole('button', { name: /Your session/ }).click()
  for (let part = 12; part >= 2; part--) await dialog.getByRole('button', { name: new RegExp(`^Remove .*, part ${part}$`) }).click()
  await expect(adds.first()).toBeEnabled()
  const other = page.getByRole('dialog', { name: 'Silent practice' })
  await minutes(dialog, 1).selectOption('other')
  await other.getByLabel('Minutes', { exact: true }).fill('177')
  await other.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dialog.locator('.details-total')).toHaveText('Total duration179:33')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await minutes(dialog, 1).selectOption('other')
  await other.getByLabel('Minutes', { exact: true }).fill('178')
  await other.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dialog.locator('.details-total')).toHaveText('Total duration180:33')
  await expect(dialog.getByRole('alert')).toHaveText(TOO_LONG)
})

test('the phone footer stays in reach over a long session; the Custom tab and desktop keep theirs in the flow', async ({ page }) => {
  await openBuilder(page)
  const dialog = await customize(page)
  for (let part = 1; part <= 12; part++) await add(dialog, 'Silent practice')
  await minutes(dialog, 1).selectOption('5')
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true)
  await page.evaluate(() => scrollTo(0, 0))
  await expect(page.getByRole('button', { name: /Start session/ })).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.setup-footer')).toHaveCSS('position', 'sticky')
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  await expect(page.locator('.setup-footer')).toHaveCSS('position', 'static')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  await page.setViewportSize({ width: 768, height: 1024 })
  await expect(page.locator('.setup-footer')).toHaveCSS('position', 'static')
})

test('on a short phone only Build your own pins the footer', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  const session = page.getByRole('combobox', { name: 'Guided session' })
  for (const label of ['Vipassana · 2 slow body scans · 60 min', 'Vipassana · original sitting · 57 min']) {
    await session.selectOption({ label })
    await expect(page.locator('.setup-footer')).toHaveCSS('position', 'static')
  }
  await session.selectOption({ label: 'Build your own' })
  await expect(page.locator('.setup-footer')).toHaveCSS('position', 'sticky')
})

test('adding the 12th part by keyboard moves focus to Done', async ({ page }) => {
  await openBuilder(page)
  const dialog = await customize(page)
  for (let part = 1; part <= 11; part++) await add(dialog, 'Silent practice')
  await dialog.getByRole('group', { name: 'Add a part' }).getByRole('button', { name: 'Body scan · feet to head' }).focus()
  await page.keyboard.press('Enter')
  await expect(handles(dialog)).toHaveCount(12)
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeFocused()
})

test('a drop exactly one row away lands the lifted part below the row it meets', async ({ page }) => {
  await openBuilder(page)
  const dialog = await customize(page)
  await buildExample(dialog)
  await minutes(dialog, 3).selectOption('5')
  const rows = dialog.locator('.part-row')
  const pitch = (await rows.nth(1).boundingBox())!.y - (await rows.nth(0).boundingBox())!.y
  await mouseDrag(page, handles(dialog).nth(0), pitch)
  expect(await parts(dialog)).toEqual(['Body scan · head to feet 20', 'Silent practice 10', 'Silent practice 5', 'Body scan · feet to head 20'])
  await mouseDrag(page, handles(dialog).nth(3), -pitch)
  expect(await parts(dialog)).toEqual(['Body scan · head to feet 20', 'Silent practice 10', 'Silent practice 5', 'Body scan · feet to head 20'])
})

test('a drag stops without moving anything when the list changes under it', async ({ page }) => {
  await openBuilder(page)
  const dialog = await customize(page)
  await buildExample(dialog)
  await minutes(dialog, 3).selectOption('5')
  const box = (await handles(dialog).nth(1).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await dialog.getByRole('button', { name: 'Remove Silent practice, part 1' }).press('Enter')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 8 })
  await page.mouse.up()
  expect(await parts(dialog)).toEqual(['Body scan · head to feet 20', 'Silent practice 5', 'Body scan · feet to head 20'])
})

for (const input of ['mouse', 'touch'] as const) {
  test(`on a short phone, a ${input} drag held at the sheet's bottom edge scrolls it and drops part 1 last`, async ({ browser, browserName }) => {
    const context = await browser.newContext({ hasTouch: input === 'touch', viewport: { width: 320, height: 568 } })
    const page = await context.newPage()
    await openBuilder(page)
    const dialog = await customize(page)
    await add(dialog, 'Body scan · head to feet')
    for (let part = 2; part <= 12; part++) await add(dialog, 'Silent practice')
    await dialog.evaluate(element => element.scrollTo(0, 0))
    const handle = handles(dialog).nth(0)
    const box = (await handle.boundingBox())!
    const sheet = (await dialog.boundingBox())!
    const dy = sheet.y + sheet.height - 12 - (box.y + box.height / 2)
    const held = () => expect.poll(() => dialog.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop))
      .toBeLessThan(1)
    if (input === 'mouse') await mouseDrag(page, handle, dy, held)
    else await touchDrag(page, handle, dy, browserName, held)
    expect(await parts(dialog)).toEqual([...Array(11).fill('Silent practice 10'), 'Body scan · head to feet 20'])
    expect(await dialog.evaluate(async element => {
      element.scrollTo(0, 0)
      for (let frame = 0; frame < 10; frame++) await new Promise(resolve => requestAnimationFrame(resolve))
      return element.scrollTop
    })).toBe(0)
    await context.close()
  })
}

for (const [width, height] of [[402, 874], [320, 568]] as const) {
  test(`adds Anapana instructions, orders them first and keeps them after a reload at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await openBuilder(page)
    const dialog = await customize(page)
    await add(dialog, 'Silent practice')
    await add(dialog, 'Body scan · feet to head')
    await minutes(dialog, 2).selectOption('10')
    await add(dialog, 'Anapana instructions')
    await expect(dialog.locator('.details-total')).toHaveText('Total duration32:33')
    const row = dialog.locator('.part-row').filter({ hasText: 'Anapana instructions' })
    await expect(row.locator('.part-minutes')).toHaveText('10 min')
    await expect(row.getByRole('combobox')).toHaveCount(0)

    await dialog.getByRole('button', { name: 'Move Anapana instructions, part 3 of 3' }).focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(page.getByRole('button', { name: 'Move Anapana instructions, part 1 of 3' })).toBeFocused()
    expect(await order(dialog)).toEqual(['Move Anapana instructions, part 1 of 3', 'Move Silent practice, part 2 of 3',
      'Move Body scan · feet to head, part 3 of 3'])
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
    await page.screenshot({ path: testInfo.outputPath('editor-anapana.png') })
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()

    const check = async () => {
      await expect(page.locator('.built-session .part-label')).toHaveText(['Anapana instructions', 'Silent practice', 'Body scan · feet to head'])
      await expect(page.locator('.built-session .part-minutes')).toHaveText(['10 min', '10 min', '10 min'])
      await expect(page.getByRole('button', { name: /Start session/ })).toContainText('33 min')
    }
    await check()
    await page.reload()
    await check()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: testInfo.outputPath('page-anapana.png'), fullPage: true })
    await page.getByRole('button', { name: 'View session details' }).click()
    await expect(page.locator('.session-details dt')).toHaveText(['Opening gong', 'Anapana instructions', 'Silent practice',
      'Body scan · feet to head', 'Closing chant'])
    await expect(page.locator('.session-details dd')).toHaveText(['01:01', '10:00', '10:00', '10:00', '01:32'])
    await expect(page.locator('.details-total')).toContainText('32:33')
  })
}

/** The original clip ends here, about nine seconds after its last words. Added silence follows to 10:00. */
const ANAPANA_CLIP_ENDS = 434.9

/** Media time and the wall clock both run normally here; only seeks shorten the part. */
async function startAnapana(page: Page, { thenScan }: { thenScan: boolean }) {
  await observeRecordings(page)
  await openBuilder(page)
  const dialog = await customize(page)
  await add(dialog, 'Anapana instructions')
  if (thenScan) {
    await add(dialog, 'Body scan · feet to head')
    await minutes(dialog, 2).selectOption('10')
  }
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByLabel('Opening gong', { exact: true }).selectOption('skip')
  await page.getByRole('button', { name: /Start session/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Anapana instructions', exact: true })).toBeVisible()
  await expect(page.getByRole('timer')).toHaveText(/^(10:00|09:5\d)$/)
  await expect.poll(() => position(page)).toBeGreaterThan(0)
}

/** Collect every message the player shows from now on, including one that clears before a test could look. */
async function observePrompts(page: Page) {
  const prompts = await page.evaluateHandle(() => {
    const seen: string[] = []
    new MutationObserver(() => {
      const message = document.querySelector('[role="status"]')?.textContent
      if (message && message !== seen.at(-1)) seen.push(message)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
    return seen
  })
  return () => prompts.jsonValue()
}

async function seekTo(page: Page, seconds: number) {
  await page.evaluate(seconds => { window.recording.currentTime = seconds }, seconds)
  await expect.poll(() => position(page)).toBeGreaterThan(seconds)
}

test('Anapana plays once into its silence, resumes there, and hands over at 10:00', async ({ page }) => {
  test.setTimeout(60_000)
  await startAnapana(page, { thenScan: true })
  const prompts = await observePrompts(page)
  await seekTo(page, ANAPANA_CLIP_ENDS - 2)
  // Longer than the player's five-second stall limit, so a silent stretch that looked stalled would show Retry.
  await expect.poll(() => position(page), { timeout: 15_000 }).toBeGreaterThan(ANAPANA_CLIP_ENDS + 6)
  expect(await prompts()).toEqual([])
  expect(await page.evaluate(() => [window.recording.playbackRate, window.recording.loop, window.recording.duration.toFixed(0)]))
    .toEqual([1, false, '600'])
  expect(await page.evaluate(() => window.played)).toEqual(['anapana-instructions-10min.mp3'])

  await seekTo(page, 587)
  // Right after a seek WebKit estimates the position before any sound plays, then takes it back. Pause once it is truly playing.
  await expect.poll(() => position(page)).toBeGreaterThan(588)
  await page.evaluate(() => window.recording.pause())
  const resume = page.getByRole('button', { name: 'Resume recording' })
  await expect(resume).toBeVisible()
  expect(await prompts()).toEqual(['Recording paused'])
  const held = await page.evaluate(() => window.recording.currentTime)
  const timer = page.getByRole('timer')
  const shown = await timer.innerText()
  expect(shown).toMatch(/^00:\d\d$/)
  expect(Math.abs(Number(shown.slice(3)) - (600 - held))).toBeLessThanOrEqual(1)
  await page.waitForTimeout(2000)
  expect(await page.evaluate(() => window.recording.currentTime)).toBe(held)
  await expect(timer).toHaveText(shown)

  const finished = page.evaluate(() => new Promise<number>(resolve => {
    window.recording.addEventListener('playing', () => {
      const resumed = performance.now()
      window.recording.addEventListener('ended', () => resolve((performance.now() - resumed) / 1000), { once: true })
    }, { once: true })
  }))
  await resume.click()
  const took = await finished
  // WebKit needs up to about a second to restart and to report the end; shipped scans lag the same way.
  expect(Math.abs(took - (600 - held))).toBeLessThan(2)

  await expect(page.getByRole('heading', { name: 'Body scan · feet to head' })).toBeVisible()
  await expect(timer).toHaveText(/^(10:0[01]|09:5\d)$/)
  const rows = page.getByRole('list', { name: 'Your session' }).getByRole('listitem')
  await expect(rows).toHaveText([/Anapana instructions10 min$/, /Body scan · feet to head10 min$/])
  await expect(rows.nth(0).locator('svg')).toHaveCount(1)
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'step')
  await expect.poll(() => position(page)).toBeGreaterThan(1)
  expect(await page.evaluate(() => window.scanStarts)).toHaveLength(1)
})

test('Skip in the silence after Anapana reaches one closing chant, faded in', async ({ page }) => {
  await startAnapana(page, { thenScan: false })
  await seekTo(page, 500)
  await page.getByRole('button', { name: 'Skip recording' }).click()
  await expect(page.getByRole('heading', { name: 'Closing chant' })).toBeVisible()
  await expect.poll(() => position(page)).toBeGreaterThan(0.5)
  expect(await page.evaluate(() => window.played)).toEqual(['anapana-instructions-10min.mp3', 'outro-fade-in.mp3'])
})

/** Speed up silence only. Install network faults after the timer worker has finished. */
async function startScans(page: Page, pauseAtStart = false) {
  await page.clock.install()
  await observeRecordings(page, pauseAtStart)
  await openBuilder(page)
  const dialog = await customize(page)
  const labels = ['Silent practice', 'Body scan · head to feet', 'Body scan · feet to head']
  for (const [index, label] of labels.entries()) {
    await add(dialog, label)
    await minutes(dialog, index + 1).selectOption('10')
  }
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByLabel('Opening gong', { exact: true }).selectOption('skip')
  await page.getByRole('button', { name: /Start session/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Start session', exact: true }).click()
  await expect(page.getByRole('heading', { name: labels[0], exact: true })).toBeVisible()
  await page.clock.fastForward(600_100)
  await expect(page.getByRole('heading', { name: labels[1], exact: true })).toBeVisible()
  await expect.poll(() => position(page)).toBeGreaterThan(0)
}

async function enterThirdPart(page: Page) {
  await finishRecording(page)
  await expect(page.getByRole('heading', { name: 'Body scan · feet to head' })).toBeVisible()
  const rows = page.getByRole('list', { name: 'Your session' }).getByRole('listitem')
  for (const i of [0, 1]) await expect(rows.nth(i).locator('svg')).toHaveCount(1)
  await expect(rows.nth(2)).toHaveAttribute('aria-current', 'step')
}

for (const state of ['pending', 'paused']) {
  for (const action of ['Skip recording', 'End session']) {
    test(`${action} during a ${state} scan`, async ({ page }) => {
      await startScans(page, state === 'paused')
      const network = state === 'pending' ? await holdScan(page) : null
      try {
        await enterThirdPart(page)
        if (network) await expect(page.getByRole('timer')).toHaveText('—')
        else await expect(page.getByRole('button', { name: 'Resume recording' })).toBeVisible()
        await page.getByRole('button', { name: action }).click()
      } finally {
        network?.release()
      }
      if (action === 'Skip recording') {
        await expect(page.getByRole('heading', { name: 'Closing chant' })).toBeVisible()
        await expect.poll(() => position(page)).toBeGreaterThan(0)
        expect(await page.evaluate(() => window.closingStarts)).toBe(1)
      } else {
        await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
        await customize(page)
      }
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Resume recording|Retry recording/ })).toHaveCount(0)
    })
  }
}

async function finishScans(page: Page) {
  await finishRecording(page)
  await expect(page.getByRole('heading', { name: 'Closing chant' })).toBeVisible()
  await expect.poll(() => position(page)).toBeGreaterThan(0)
  await finishRecording(page)
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  expect(await page.evaluate(() => window.closingStarts)).toBe(1)
}

test('both scans play through to one closing chant', async ({ page }) => {
  await startScans(page)
  await enterThirdPart(page)
  const timer = page.getByRole('timer')
  await expect(timer).toHaveText(/^(10:0[01]|09:59)$/)
  const remaining = async () => {
    const [minutes, seconds] = (await timer.innerText()).split(':').map(Number)
    return minutes * 60 + seconds
  }
  const initial = await remaining()
  const bar = await position(page)
  await expect.poll(() => position(page)).toBeGreaterThan(bar + 1)
  expect(await remaining()).toBeLessThan(initial)
  await expect(page.getByRole('status')).toBeEmpty()
  await finishScans(page)
})

async function expectResumedAt(page: Page, target: number) {
  const starts = await page.evaluate(() => window.scanStarts)
  expect(starts).toHaveLength(2)
  expect(Math.abs(starts[1] - target)).toBeLessThan(0.4)
}

for (const pause of ['on start', 'midway', 'external resume']) {
  test(`recover a paused scan: ${pause}`, async ({ page }) => {
    await startScans(page, pause === 'on start')
    await enterThirdPart(page)
    if (pause !== 'on start') {
      await expect.poll(() => position(page)).toBeGreaterThan(1)
      await page.evaluate(() => window.recording.pause())
    }
    const resume = page.getByRole('button', { name: 'Resume recording' })
    await expect(resume).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Recording paused')
    const paused = await page.evaluate(() => window.recording.currentTime)
    const timer = page.getByRole('timer')
    const remaining = await timer.innerText()
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    // Outwait the retry threshold once, with the page and media clocks running normally.
    if (pause === 'on start') {
      await page.setViewportSize({ width: 402, height: 681 })
      for (const name of ['Resume recording', 'Skip recording', 'End session']) {
        await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
      }
      await page.setViewportSize({ width: 320, height: 568 })
      expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320)
      await page.getByRole('button', { name: 'End session' }).scrollIntoViewIfNeeded()
      await expect(page.getByRole('button', { name: 'End session' })).toBeInViewport()
      await page.waitForTimeout(6100)
    }
    await expect(timer).toHaveText(remaining)
    await expect(resume).toBeVisible()
    expect(await page.evaluate(() => window.recording.paused)).toBe(true)
    if (pause === 'external resume') await page.evaluate(() => window.recording.play())
    else if (pause === 'midway') await resume.evaluate((button: HTMLButtonElement) => {
      // Two taps delivered before React can remove the old button.
      button.click()
      button.click()
    })
    else await resume.click()
    await expect(resume).toHaveCount(0)
    await expect.poll(() => position(page)).toBeGreaterThan(paused + 1)
    await expect(timer).not.toHaveText(remaining)
    await expectResumedAt(page, paused)
    await finishScans(page)
  })
}

async function expectRetryAfterGrace(page: Page) {
  await expect(page.getByRole('button', { name: 'Retry recording' })).toBeVisible({ timeout: 7500 })
  // The request is observed just after the player starts its five-second clock.
  const elapsed = await page.evaluate(() => performance.now() - window.requestedAt)
  expect(elapsed).toBeGreaterThanOrEqual(4950)
}

test('a stalled scan offers Retry and can recover without a tap', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'The 4 KiB prefix starts the decoder without advancing in WebKit')
  await startScans(page)
  const network = await holdScan(page, 4096)
  try {
    await enterThirdPart(page)
    await expect.poll(() => page.evaluate(() => window.scanStarts.length)).toBe(1)
    await expectRetryAfterGrace(page)
    await expect(page.getByRole('status')).toHaveText('Waiting for audio…')
    expect(await position(page)).toBe(0)
    expect(await page.evaluate(() => window.recording.paused)).toBe(false)
  } finally {
    network.release()
  }
  await expect.poll(() => position(page)).toBeGreaterThan(0.5)
  await expect(page.getByRole('status')).toBeEmpty()
  expect(await page.evaluate(() => window.scanStarts)).toHaveLength(1)
})

test('Retry preserves the paused position if the browser cannot restore a seek', async ({ page }) => {
  await startScans(page)
  await enterThirdPart(page)
  await expect.poll(() => position(page)).toBeGreaterThan(1.5)
  const target = await page.evaluate(() => {
    const audio = window.recording
    audio.pause()
    // Simulate a decoder clamping both the initial and corrective seeks to zero.
    // Leave real playback, media events and the subsequent reload intact.
    const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!
    let attempts = 0
    Object.defineProperty(audio, 'currentTime', {
      get: time.get,
      set(value) { time.set!.call(this, ++attempts <= 2 ? 0 : value) },
    })
    return audio.currentTime
  })
  await page.getByRole('button', { name: 'Resume recording' }).click()
  await expect(page.getByRole('button', { name: 'Retry recording' })).toBeVisible()
  expect(await page.evaluate(() => window.recording.paused)).toBe(true)
  expect(await position(page)).toBeCloseTo(target, 1)
  await page.getByRole('button', { name: 'Retry recording' }).click()
  await expect.poll(() => position(page)).toBeGreaterThan(target + 0.5)
  const resumed = await page.evaluate(() => window.scanStarts.at(-1)!)
  expect(Math.abs(resumed - target)).toBeLessThan(0.4)
})

for (const action of ['reload', 'restore', 'skip'] as const) {
  test(`Retry a stalled transfer: ${action}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'webkit', 'Decoder buffering thresholds are specific to WebKit')
    test.setTimeout(45_000)
    await startScans(page)
    const buffered = action !== 'reload'
    const network = await holdScan(page, buffered ? 65536 : 4096)
    let target = 0
    try {
      await enterThirdPart(page)
      if (buffered) {
        // The fetch stalls while the prefix is still playing. Keep the UI quiet.
        await expect.poll(() => position(page), { timeout: 10_000 }).toBeGreaterThan(5.5)
        await expect(page.getByRole('status')).toBeEmpty()
      }
      const retry = page.getByRole('button', { name: 'Retry recording' })
      await expect(retry).toBeVisible({ timeout: buffered ? 11_000 : 7500 })
      target = await position(page)
      if (buffered) expect(target).toBeGreaterThan(6)
      const remaining = await page.getByRole('timer').innerText()
      await network.retry()
      await expect(retry).toHaveCount(0)
      await expect(page.getByRole('timer')).toHaveText(remaining)
      expect(await position(page)).toBeCloseTo(target, 1)
      if (action === 'skip') await page.getByRole('button', { name: 'Skip recording' }).click()
    } finally {
      network.release()
    }
    if (action === 'skip') {
      await expect(page.getByRole('heading', { name: 'Closing chant' })).toBeVisible()
      await expect.poll(() => position(page)).toBeGreaterThan(0)
      expect(await position(page)).toBeLessThan(3)
    } else {
      await expect.poll(() => position(page)).toBeGreaterThan(target + 0.5)
      await expectResumedAt(page, target)
      await expect(page.getByRole('heading', { name: 'Body scan · feet to head' })).toBeVisible()
    }
  })
}

test('Retry works before metadata and returns if the next request also hangs', async ({ page }) => {
  await startScans(page)
  const network = await holdScan(page)
  const retry = page.getByRole('button', { name: 'Retry recording' })
  try {
    await enterThirdPart(page)
    await expectRetryAfterGrace(page)
    await expect(page.getByRole('timer')).toHaveText('—')
    await network.retry()
    await expect(retry).toHaveCount(0)
    await expectRetryAfterGrace(page)
    await network.retry()
  } finally {
    network.release()
  }
  await expect.poll(() => position(page)).toBeGreaterThan(0.5)
  await expect(page.getByRole('status')).toBeEmpty()
})

test('a pause while play is pending stays resumable', async ({ page }) => {
  await startScans(page)
  const network = await holdScan(page)
  try {
    await enterThirdPart(page)
    await page.evaluate(() => window.recording.pause())
    await page.getByRole('button', { name: 'Resume recording' }).click()
  } finally {
    network.release()
  }
  await expect.poll(() => position(page)).toBeGreaterThan(0.5)
  await expect(page.getByRole('heading', { name: 'Body scan · feet to head' })).toBeVisible()
})

for (const failure of ['NotAllowedError', 'media error']) {
  test(`a current ${failure} interrupts the session once`, async ({ page }) => {
    await startScans(page)
    if (failure === 'media error') {
      await page.route('**/scan-up-10min.mp3', route => route.fulfill({ status: 404 }))
    }
    await page.evaluate(failure => {
      const play = HTMLMediaElement.prototype.play
      window.errorGongs = 0
      HTMLMediaElement.prototype.play = function () {
        if (this.src.endsWith('/gong.mp3')) window.errorGongs++
        if (failure === 'NotAllowedError' && this.src.endsWith('/scan-up-10min.mp3')) {
          return Promise.reject(new DOMException('Playback denied', failure))
        }
        return play.call(this)
      }
    }, failure)
    await finishRecording(page)
    await expect(page.getByRole('alert')).toContainText('Session interrupted')
    expect(await page.evaluate(() => window.errorGongs)).toBe(1)
    await page.getByRole('button', { name: 'Back to setup' }).click()
    await expect(page.getByRole('button', { name: /Start session/ })).toBeVisible()
  })
}
