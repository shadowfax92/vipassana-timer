import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { NativeHandler } from '../src/host/contract'
import { BUILD_YOUR_OWN, GUIDED_SESSIONS } from '../src/lib/guidedSessions'
import { defaultPreferences, preferencesCookie } from '../src/lib/preferences'
import type { Preferences } from '../src/lib/preferences'
import { buildSessionPlan } from '../src/lib/sessionPlan'
import { directory, readExamples } from './contract'
import type { Examples } from './contract'

function start(preferences: Preferences) {
  const result = buildSessionPlan(preferences)
  if (!result.ok) throw new Error(result.message ?? 'Empty example plan')
  return { type: 'session.start' as const, plan: result.plan }
}

const built: Preferences = {
  ...defaultPreferences(), mode: 'guided', guidedSession: BUILD_YOUR_OWN,
  enableOpeningPrayer: true, enableClosingPrayer: true,
  builtSession: [
    { kind: 'scan-down', minutes: 20 }, { kind: 'silence', minutes: 10 },
    { kind: 'scan-up', minutes: 20 }, { kind: 'anapana', minutes: 10 },
  ],
}
const focus = { enabled: false, shortcutName: 'Daily Vipassana Focus', lastOutcome: null, lastError: null, checkedAt: null }

it('matches every v1 message and the wire form of every real sitting', () => {
  const expected: Examples = {
    boot: { contract: 1, platform: 'ios', preferences: null, session: null, focus },
    'session.start.custom': start({ ...defaultPreferences(), enableMetta: true }),
    'session.start.build-your-own': start(built),
    'session.start.anapana': start({
      ...defaultPreferences(), mode: 'guided', guidedSession: BUILD_YOUR_OWN,
      enableGong: false, builtSession: [{ kind: 'anapana', minutes: 10 }],
    }),
    'session.skip': { type: 'session.skip' },
    'session.stop': { type: 'session.stop' },
    'session.recover': { type: 'session.recover' },
    'preferences.save': { type: 'preferences.save', value: preferencesCookie(built, false) },
    'appearance.set': { type: 'appearance.set', theme: 'dark' },
    'focus.setEnabled': { type: 'focus.setEnabled', enabled: true },
    'focus.test': { type: 'focus.test', action: 'on' },
    'focus.openShortcuts': { type: 'focus.openShortcuts' },
    'session.state': {
      type: 'session.state',
      snapshot: { seq: 42, status: 'active', stepIndex: 3, stepId: 'part_2', timeRemaining: 489,
        progress: { current: 0, duration: 0, recovery: null }, errorMessage: null },
    },
    'focus.state': { type: 'focus.state', focus: { ...focus, enabled: true, lastOutcome: 'on', checkedAt: '2026-12-24T12:00:00Z' } },
  }
  for (const session of GUIDED_SESSIONS) {
    if (session.id === BUILD_YOUR_OWN) continue
    expected[`session.start.${session.id}`] = start({ ...defaultPreferences(), mode: 'guided', guidedSession: session.id })
  }
  if (process.env.UPDATE_IOS_CONTRACT === '1') {
    for (const [name, example] of Object.entries(expected)) {
      writeFileSync(`${directory}/${name}.json`, JSON.stringify(example, null, 2) + '\n')
    }
  }
  // JSON drops undefined optional fields. Keep all fields the planner actually
  // sends, including ones (such as endsInSilentPractice) ignored by Swift.
  expect(readExamples()).toStrictEqual(JSON.parse(JSON.stringify(expected)))
})

it('type-checks the v1 example set and the Playwright fake against the bridge', () => {
  // Vitest transpiles without checking types, and the app tsconfig excludes tests.
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--skipLibCheck',
    '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler', '--types', 'node,vite/client',
    'tests/contract.test.ts', 'e2e/native.spec.ts'], { stdio: 'inherit' })
}, 30000)

it('keeps session and Focus pushes across subscriptions and forwards Focus requests unchanged', async () => {
  const examples = readExamples()
  const postMessage = vi.fn<NativeHandler['postMessage']>().mockResolvedValue(null)
  vi.stubGlobal('window', { __DV_NATIVE__: examples.boot, webkit: { messageHandlers: { dailyVipassana: { postMessage } } } })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  try {
    const { native } = await import('../src/host/bridge')
    if (!native) throw new Error('Bridge missing')
    window.__dvNativeReceive!(examples['session.state'])
    expect(native.getSnapshot()).toEqual(examples['session.state'].snapshot)
    expect(native.getFocus()).toEqual(examples.boot.focus)
    const listener = vi.fn()
    const unsubscribe = native.subscribe(listener)
    window.__dvNativeReceive!(examples['session.state'])
    expect(listener).not.toHaveBeenCalled()
    window.__dvNativeReceive!(examples['focus.state'])
    expect(listener).toHaveBeenCalledOnce()
    expect(native.getFocus()).toEqual(examples['focus.state'].focus)
    unsubscribe()
    window.__dvNativeReceive!({ type: 'focus.state', focus: examples.boot.focus })
    expect(listener).toHaveBeenCalledOnce()
    expect(native.getFocus()).toEqual(examples.boot.focus)
    for (const request of [examples['focus.setEnabled'], examples['focus.test'], examples['focus.openShortcuts']]) {
      expect(await native.post(request)).toBeNull()
      expect(postMessage).toHaveBeenLastCalledWith(request)
    }
  } finally {
    vi.unstubAllGlobals()
  }
})
