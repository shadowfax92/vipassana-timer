import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

const viewports = [{ name: 'phone', width: 402, height: 874 }, { name: 'desktop', width: 1440, height: 1000 }] as const
const EMPTY = 'Nothing here yet. Tap Customize to add silence and body scans.'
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
  await expect(adds).toHaveCount(3)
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
