import { statSync } from 'node:fs'
import { expect, it } from 'vitest'
import recordings from '../native-audio.json'
import {
  ANAPANA_MINUTES, BUILD_YOUR_OWN, GUIDED_SESSIONS, PART_LABELS, SCAN_MINUTES,
} from '../src/lib/guidedSessions'
import type { SessionPart } from '../src/lib/guidedSessions'
import { defaultPreferences } from '../src/lib/preferences'
import type { Preferences } from '../src/lib/preferences'
import { buildSessionPlan, MAX_MINUTES, MIN_MINUTES, TOO_LONG_MESSAGE } from '../src/lib/sessionPlan'

const toggles = [false, true]
const chants = ['none', 'default'] as const

/** Cover the choices that change recording paths. The Custom duration only changes the timer. */
function* setups(): Generator<Preferences> {
  const defaults = defaultPreferences()
  for (const enableGong of toggles) {
    for (const customInstructionType of ['vipassana', 'anapana'] as const)
      for (const enableInstructions of toggles)
        for (const introDuration of chants)
          for (const outroDuration of chants)
            for (const enableMetta of toggles)
              yield { ...defaults, enableGong, customInstructionType, enableInstructions, introDuration, outroDuration, enableMetta }

    for (const { id } of GUIDED_SESSIONS) {
      const guided = { ...defaults, enableGong, mode: 'guided' as const, guidedSession: id }
      if (id !== BUILD_YOUR_OWN) {
        yield guided
        continue
      }

      for (const builtSession of partLists())
        for (const enableOpeningPrayer of toggles)
          for (const enableClosingPrayer of toggles)
            yield { ...guided, builtSession, enableOpeningPrayer, enableClosingPrayer }
    }
  }
}

function partLists(): SessionPart[][] {
  // The closing voice changes after silence or Anapana. A prior downward
  // scan also changes which file a subsequent scan uses, even across lengths.
  const parts: SessionPart[] = [
    { kind: 'anapana', minutes: ANAPANA_MINUTES },
    ...SCAN_MINUTES.flatMap(minutes => [
      { kind: 'scan-down' as const, minutes }, { kind: 'scan-up' as const, minutes },
    ]),
  ]
  // Include every whole-minute choice in the editor's "Other…" dialog.
  for (let minutes = MIN_MINUTES; minutes <= MAX_MINUTES; minutes++) {
    parts.push({ kind: 'silence', minutes })
  }
  expect(new Set(parts.map(part => part.kind))).toEqual(new Set(Object.keys(PART_LABELS)))
  const downward = parts.filter(part => part.kind === 'scan-down')
  return parts.flatMap(part => [[part], ...downward.map(first => [first, part])])
}

it('bundles exactly the recordings reachable from setup', () => {
  const reachable = new Set<string>()
  for (const settings of setups()) {
    const result = buildSessionPlan(settings)
    // A valid part length can exceed the session limit once prayers are added.
    if (!result.ok && result.message === TOO_LONG_MESSAGE) continue
    if (!result.ok) throw new Error(result.message ?? 'No session plan')
    for (const step of result.plan.steps) {
      if (step.type !== 'audio') continue
      if (!step.audioSrc) throw new Error(`No recording for ${step.id}`)
      reachable.add(step.audioSrc)
    }
  }
  expect([...recordings].sort()).toEqual([...reachable].sort())
})

it.each(recordings)('has the bundled recording %s on disk', path => {
  const file = statSync('public' + path)
  expect(file.isFile()).toBe(true)
  expect(file.size).toBeGreaterThan(0)
})
