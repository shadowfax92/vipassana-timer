// Run after bootstrap: node ios/scripts/capture-web.mjs /absolute/path/to/task
// Uses the project's WebKit and Vite without adding a test to the browser suite.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { screens } from './tour-screens.mjs'

const root = resolve(import.meta.dirname, '../../cloudflare-app')
const require = createRequire(join(root, 'package.json'))
const { webkit } = require('playwright')
const { createServer } = await import(require.resolve('vite'))
const out = resolve(process.argv[2], 'web')
await mkdir(out, { recursive: true })

async function capture(page, theme, state) {
  const boxes = {}
  for (const [name, [css, role]] of Object.entries(screens[state])) {
    boxes[name] = await page.locator(css).evaluate((node, text) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const { x, y, width, height } = (text ? range : node).getBoundingClientRect()
      return [x, y, width, height]
    }, role === 'text')
  }
  const base = join(out, theme + '-' + state)
  await page.screenshot({ path: base + '.png' })
  await writeFile(base + '.json', JSON.stringify(boxes, null, 2))
  console.log(theme, state)
}

async function tour(browser, url, theme) {
  const page = await browser.newPage({
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, colorScheme: theme, locale: 'en-US',
  })
  page.setDefaultTimeout(10000)
  // Keep the browser engine and real media events. Mute before even the
  // first play (including the error gong), and retain the element for Pause.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      this.muted = true
      if (!this.muted) throw new Error('Expected muted playback')
      if (this.src.endsWith('.mp3')) window.recording = this
      return play.call(this)
    }
  })
  const click = css => page.locator(css).click()
  const choose = (label, value) => page.getByRole('combobox', { name: label, exact: true }).selectOption(value)
  const see = text => page.getByText(text, { exact: true }).waitFor()
  const shot = state => capture(page, theme, state)
  await page.goto(url)
  await see('Meditation duration')
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
  await shot('custom')
  await click('.duration-presets button:last-child')
  await shot('minutes')
  await click('dialog .primary-button')
  await click('.audio-summary')
  await choose('Mettā', 'play')
  await shot('audio')
  await click('dialog .primary-button')
  await click('.details-button')
  await see('Metta')
  await shot('details')
  await click('dialog .primary-button')
  await click('.start-button')
  await see('Keep the app open')
  await shot('reminder')
  await click('.checkbox-row')
  await click('dialog .primary-button')
  await see('Starting Gong')
  await page.waitForFunction(() => document.querySelector('progress')?.value > 0)
  await shot('recording')
  await page.evaluate(() => window.recording.pause())
  await see('Recording paused')
  await shot('paused')
  await click('.recording-action')
  await page.locator('.recording-action').waitFor({ state: 'hidden' })
  for (const label of ['Intro Chanting', 'Vipassana instructions', 'Meditation', 'Outro Chanting',
    'Metta', 'Closing', 'Session complete']) {
    await click('.quiet-button')
    await see(label)
    if (label === 'Meditation') await shot('silence')
  }
  await shot('complete')
  await click('.complete button')
  await click('.mode-tabs button:last-child')
  await shot('guided')
  await choose('Guided session', 'build-your-own')
  await choose('Opening prayer', 'play')
  await choose('Closing prayer', 'play')
  await click('.built-summary')
  for (const name of ['Anapana instructions', 'Silent practice', 'Body scan · head to feet', 'Body scan · feet to head']) {
    await page.getByRole('button', { name, exact: true }).click()
  }
  await choose('Minutes of Silent practice, part 2', 'other')
  await page.getByLabel('Minutes', { exact: true }).fill('7')
  await click('dialog:has(.duration-entry) .primary-button')
  await choose('Minutes of Body scan · head to feet, part 3', '10')
  await shot('editor')
  await click('dialog .primary-button')
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await shot('built')
  // A missing first recording is the browser analogue of DV_EMPTY_AUDIO.
  await page.route('**/audio/gong.mp3', route => route.fulfill({ status: 404, body: '' }))
  await click('.start-button')
  await see('Session interrupted')
  await shot('interrupted')
  await page.close()
}

const server = await createServer({ root, server: { host: '127.0.0.1', port: 46153 } })
try {
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const browser = await webkit.launch()
  try {
    for (const theme of ['dark', 'light']) await tour(browser, url, theme)
    const clock = await browser.newPage({ locale: 'en-US', timezoneId: 'UTC' })
    await clock.clock.install({ time: new Date('2026-12-24T23:59:10Z') })
    await clock.goto(url)
    await clock.getByText('Tomorrow, 12:59 AM', { exact: true }).waitFor()
    await clock.clock.fastForward(60000)
    await clock.getByText('1:00 AM', { exact: true }).waitFor()
    console.log('Finish rolled from Tomorrow, 12:59 AM to 1:00 AM')
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
