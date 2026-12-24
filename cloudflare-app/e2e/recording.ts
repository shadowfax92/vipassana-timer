import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

declare global {
  interface Window {
    recording: HTMLMediaElement
    /** File name of every MP3 play call, in order. A Resume or Retry adds its file again. */
    played: string[]
    naturalEnds: number
    closingStarts: number
    scanStarts: number[]
    requestedAt: number
    errorGongs: number
    releaseIntro: () => void
  }
}

/** Observe the real player outside the DOM. All session transitions stay in the app. */
export async function observeRecordings(page: Page, pauseAtStart = false) {
  await page.addInitScript(pauseAtStart => {
    const play = HTMLMediaElement.prototype.play
    window.scanStarts = []
    window.played = []
    window.naturalEnds = window.closingStarts = 0
    HTMLMediaElement.prototype.play = function () {
      if (this.src.endsWith('.mp3')) {
        window.recording = this
        window.played.push(this.src.split('/').pop()!)
        if (this.src.endsWith('/outro.mp3')) window.closingStarts++
      }
      const started = play.call(this)
      if (this.src.endsWith('/scan-up-10min.mp3')) {
        window.requestedAt = performance.now()
        started.then(() => {
          window.scanStarts.push(this.currentTime)
          if (pauseAtStart && window.scanStarts.length === 1) this.pause()
        }, () => {})
      }
      return started
    }
  }, pauseAtStart)
}

export const progress = (page: Page) => page.getByRole('progressbar', { name: 'Recording progress' })
export const position = (page: Page) => progress(page).evaluate(bar => (bar as HTMLProgressElement).value)

/** Shorten the recording, but require a browser-generated end before continuing. */
export async function finishRecording(page: Page) {
  const before = await page.evaluate(() => {
    const audio = window.recording
    audio.addEventListener('ended', event => {
      if (event.isTrusted) window.naturalEnds++
    }, { once: true })
    audio.currentTime = audio.duration - 0.45
    return window.naturalEnds
  })
  await expect.poll(() => page.evaluate(() => window.naturalEnds)).toBe(before + 1)
}

const scanPath = '/audio/body-scan/scan-up-10min.mp3'

/** WebKit asks for a sequence of ranges. Feed a real prefix, then hold
 * subsequent requests (including reloads) until the test releases them. */
export async function holdScan(page: Page, prefixBytes = 0) {
  const audio = await readFile('public' + scanPath)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**' + scanPath, async route => {
    const range = route.request().headers().range ?? 'bytes=0-'
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(range)!
    if (Number(first) < prefixBytes) {
      const end = Math.min(prefixBytes - 1, last ? Number(last) : audio.length - 1)
      await route.fulfill({ status: 206, contentType: 'audio/mpeg',
        headers: { 'content-range': `bytes ${first}-${end}/${audio.length}`, 'accept-ranges': 'bytes' },
        body: audio.subarray(Number(first), end + 1) })
      return
    }
    await gate
    await route.continue()
  })
  return {
    release() { prefixBytes = 0; release() },
    async retry() {
      prefixBytes = 0
      const reload = page.waitForRequest('**' + scanPath)
      await page.getByRole('button', { name: 'Retry recording' }).click()
      await reload
    },
  }
}
