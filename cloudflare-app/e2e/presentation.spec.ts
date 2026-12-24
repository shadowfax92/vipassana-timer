import { expect, test } from '@playwright/test'
import { installNative } from './native'

test('a browser keeps the original viewport, selectable labels and page spacing', async ({ page }) => {
  await page.goto('/')
  const title = page.getByRole('heading', { name: 'Daily Vipassana' })
  await expect(title).toBeVisible()
  expect(await page.locator('html').getAttribute('data-host')).toBeNull()
  await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /viewport-fit/)
  await expect(title).not.toHaveCSS('user-select', 'none')
  await expect(page.locator('html')).toHaveCSS('overscroll-behavior-y', 'auto')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--safe-top'))).toBe('')
  await expect(page.locator('.app')).toHaveCSS('padding-top', '24px')
})

test('only the iOS host insets content and sheets and keeps minutes editable', async ({ page }) => {
  await installNative(page)
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-host', 'ios')
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/)
  await expect(root).toHaveCSS('overscroll-behavior-y', 'none')
  await expect(root).toHaveCSS('touch-action', 'pan-y')
  await expect(page.getByRole('heading', { name: 'Daily Vipassana' })).toHaveCSS('user-select', 'none')

  // A desktop viewport has no hardware cutouts. Exercise the same layout
  // calculations with a tall sensor housing, a home indicator and a keyboard.
  await root.evaluate(element => {
    element.style.setProperty('--safe-top', '62px')
    element.style.setProperty('--safe-bottom', '34px')
  })
  expect((await page.locator('.masthead').boundingBox())!.y).toBe(86)
  await expect(page.locator('.app')).toHaveCSS('padding-bottom', '58px')
  // Long Shortcut instructions must not push Done into the home indicator,
  // even before the user scrolls down to the test controls.
  const done = page.getByRole('button', { name: 'Done' })
  await page.getByRole('button', { name: /^Do Not Disturb during sessions/ }).click()
  const initial = (await done.boundingBox())!
  expect(initial.y + initial.height).toBeLessThanOrEqual(page.viewportSize()!.height - 58)
  const testOff = page.getByRole('button', { name: 'Test: off' })
  await testOff.scrollIntoViewIfNeeded()
  await expect(testOff).toBeInViewport({ ratio: 1 })
  expect(await done.boundingBox()).toEqual(initial)
  await done.click()

  await page.locator('.duration-presets button').last().click()
  const input = page.getByLabel('Minutes', { exact: true })
  await expect(input).toHaveCSS('user-select', 'text')
  await input.fill('45')
  await root.evaluate(element => element.style.setProperty('--keyboard', '330px'))
  const box = (await done.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height - 330)
  await done.click()
  await expect(page.getByRole('button', { name: '45 min', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Guided', exact: true }).click()
  await page.getByRole('combobox', { name: 'Guided session' }).selectOption('build-your-own')
  await expect(page.locator('.setup-footer')).toHaveCSS('position', 'sticky')
  await expect(page.locator('.setup-footer')).toHaveCSS('padding-bottom', '58px')
  await expect(page.locator('.setup-footer')).toHaveCSS('margin-bottom', '-58px')
})
