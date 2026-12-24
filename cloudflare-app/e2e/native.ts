import type { Page } from '@playwright/test'
import type { NativeBoot, NativeEvent, NativeHandler, NativeRequest, SessionSnapshot } from '../src/host/contract'
import { readExamples } from '../tests/contract'

export const examples = readExamples()

declare global {
  interface Window {
    fake: {
      requests: NativeRequest[]
      push: (event: NativeEvent) => void
      reply: () => void
      webCalls: string[]
    }
  }
}

/**
 * Substitute only the shell. Tests control the push and the reply independently
 * and sessionStorage stands in for shell state across real page reloads.
 */
export async function installNative(page: Page, overrides: Partial<NativeBoot> = {}) {
  await page.addInitScript(initial => {
    const boot: NativeBoot = JSON.parse(sessionStorage.getItem('shell') ?? 'null') ?? initial
    window.__DV_NATIVE__ = structuredClone(boot)
    let plan = boot.session?.plan
    let reply: () => void
    const save = () => sessionStorage.setItem('shell', JSON.stringify(boot))
    const requests: NativeRequest[] = []
    const handler: NativeHandler = {
      async postMessage(request) {
        requests.push(request)
        if (request.type === 'preferences.save') {
          boot.preferences = request.value
          save()
        } else if (request.type === 'session.start') {
          plan = request.plan
          await new Promise<void>(resolve => { reply = resolve })
        }
        return null
      },
    }
    window.webkit = { messageHandlers: { dailyVipassana: handler } }
    window.fake = {
      requests,
      reply: () => reply(),
      push(event) {
        if (event.type === 'session.state' && plan && event.snapshot.seq > (boot.session?.snapshot.seq ?? -1)) {
          boot.session = event.snapshot.status === 'idle' ? null : { plan, snapshot: event.snapshot }
          if (!boot.session) plan = undefined
        }
        if (event.type === 'focus.state') boot.focus = event.focus
        save()
        window.__dvNativeReceive!(event)
      },
      webCalls: [],
    }

    // Observe before module evaluation, including priming and silent media
    // creation even if nothing ever calls play(). Never play audio in this fake.
    const calls = window.fake.webCalls
    window.Audio = new Proxy(Audio, {
      construct(target, args) {
        calls.push('new Audio')
        return Reflect.construct(target, args)
      },
    })
    HTMLMediaElement.prototype.play = async () => { calls.push('play') }
    const createURL = URL.createObjectURL
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type.startsWith('audio/')) calls.push('silent audio')
      return createURL(blob)
    }
    window.Worker = new Proxy(Worker, {
      construct(target, args) {
        calls.push('worker timer')
        return Reflect.construct(target, args)
      },
    })
    Object.defineProperty(navigator, 'wakeLock', { value: { request: () => calls.push('wake lock') } })
    Object.defineProperty(document, 'cookie', {
      get() { calls.push('read cookie'); return '' },
      set() { calls.push('write cookie') },
    })
  }, { ...examples.boot, ...overrides })
  await page.goto('/')
}

export const requests = (page: Page) => page.evaluate(() => window.fake.requests)
export const sessionRequests = async (page: Page) => (await requests(page)).filter(r => r.type.startsWith('session.'))

export function pushSession(page: Page, patch: Partial<SessionSnapshot>) {
  const event = examples['session.state']
  return page.evaluate(value => window.fake.push(value), { ...event, snapshot: { ...event.snapshot, ...patch } })
}
