import { useState, useSyncExternalStore } from 'react'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { native, send } from './bridge'
import type { FocusOutcome, FocusState } from './contract'
import './do-not-disturb.css'

const outcomes: Record<FocusOutcome, string> = {
  waiting: 'Waiting for Shortcuts to reply…',
  on: 'The Shortcut turned on Do Not Disturb with a time limit.',
  kept: 'A Focus was already on. We left it alone and won’t switch it off.',
  off: 'The Shortcut turned off Do Not Disturb.',
  cancelled: 'Shortcut cancelled. Try again and allow it to finish.',
  error: 'The Shortcut failed. Check its name and actions in Shortcuts.',
  unexpected: 'Unexpected reply. Check the Stop and Output actions.',
  mismatch: 'Ignored a reply for another request. Check Focus in Control Center.',
  noAnswer: 'No reply from Shortcuts. Check Focus in Control Center before trying again.',
  unavailable: 'Can’t open Shortcuts. Install Apple’s Shortcuts app, then try again.',
  rehearsal: 'Shortcuts is disabled in rehearsal. Try a normal launch.',
  inactive: 'The app wasn’t active. Check Focus in Control Center.',
  expired: 'The time limit passed. Check Focus in Control Center.',
  unowned: 'Nothing to switch off. First run the one-minute test with no Focus active.',
  busy: 'End your session before testing the Shortcut.',
}

function LastResult({ focus }: { focus: FocusState }) {
  const { lastOutcome, lastError, checkedAt } = focus
  const date = checkedAt && new Date(checkedAt)
  // A saved report can outlive the app version that wrote it.
  const message = lastOutcome && Object.hasOwn(outcomes, lastOutcome) ? outcomes[lastOutcome] : outcomes.unexpected
  return <div className="focus-result" role="status">
    {date && Number.isFinite(date.getTime()) && <time dateTime={checkedAt}>
      {date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
    </time>}
    {lastOutcome ? message : 'No tests or sessions with Shortcuts yet.'}
    {lastError && <span>{lastError}</span>}
  </div>
}

function FocusSheet({ focus, inSession, close }: { focus: FocusState; inSession: boolean; close: () => void }) {
  const waiting = focus.lastOutcome === 'waiting'
  return <Dialog title="Do Not Disturb" onClose={close}>
    <div className="focus-sheet">
      <p className="supporting">iPhone doesn’t let apps switch Do Not Disturb. Add a Shortcut once to time it with each session. Allowed or repeated calls may still ring.</p>
      <div className="audio-option">
        <label htmlFor="during-sessions">During sessions</label>
        <div className="select-wrap">
          <select id="during-sessions" value={focus.enabled ? 'on' : 'off'}
            onChange={event => send({ type: 'focus.setEnabled', enabled: event.target.value === 'on' })}>
            <option value="off">Off</option><option value="on">On</option>
          </select>
          <Icon name="down" size={16} />
        </div>
      </div>
      <LastResult focus={focus} />
      <section className="focus-setup">
        <h3>{focus.shortcutName}</h3>
        <p className="supporting">Use this exact name and accept text input.</p>
        <ol>
          <li>If <b>Shortcut Input</b> is “off”, use <b>Set Focus</b> to turn Do Not Disturb off. <b>Stop and Output</b> “off”.</li>
          <li>Otherwise, <b>Get Current Focus</b>. If it has any value, <b>Stop and Output</b> “kept”.</li>
          <li>Otherwise, use <b>Adjust Date</b> to add <b>Shortcut Input</b> minutes to <b>Current Date</b>.</li>
          <li><b>Set Focus</b> to turn Do Not Disturb on until <b>Adjusted Date</b>. <b>Stop and Output</b> “on”.</li>
        </ol>
      </section>
      <button className="secondary-button" disabled={waiting} onClick={() => send({ type: 'focus.openShortcuts' })}>Open Shortcuts</button>
      <div className="focus-tests">
        <button className="secondary-button" disabled={waiting || inSession}
          onClick={() => send({ type: 'focus.test', action: 'on' })}>Test: on for 1 minute</button>
        <button className="secondary-button" disabled={waiting || inSession}
          onClick={() => send({ type: 'focus.test', action: 'off' })}>Test: off</button>
      </div>
      <p className="supporting">{inSession ? 'End your session before testing.' : 'Test off works for one minute after a successful on test.'}</p>
    </div>
    <button className="primary-button" onClick={close}>Done</button>
  </Dialog>
}

/** Consent belongs to the native shell. Both controls reflect its last push
 * even if the app could not open Shortcuts or the page was reloaded. */
function FocusButton({ inSession }: { inSession: boolean }) {
  const bridge = native!
  const focus = useSyncExternalStore(bridge.subscribe, bridge.getFocus)
  const [open, setOpen] = useState(false)
  return <>
    <button className="icon-button focus-button" aria-haspopup="dialog" data-enabled={focus.enabled}
      aria-label={`Do Not Disturb during sessions, ${focus.enabled ? 'on' : 'off'}`}
      onClick={event => { event.currentTarget.focus(); setOpen(true) }}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 5a2 2 0 0 1 4 0m-4 12.5V18a2 2 0 0 0 4 0v-.5" />
        <path d={focus.enabled
          ? 'M8.5 6A6 6 0 0 1 18 11c0 1.6.3 2.8 1 4M6.5 8.5A6 6 0 0 0 6 11c0 3-1 4.5-2 6h13M3 3l18 18'
          : 'M6 11a6 6 0 0 1 12 0c0 3 1 4.5 2 6H4c1-1.5 2-3 2-6Z'} />
      </svg>
    </button>
    {open && <FocusSheet focus={focus} inSession={inSession} close={() => setOpen(false)} />}
  </>
}

export function DoNotDisturb({ inSession }: { inSession: boolean }) {
  return native && <FocusButton inSession={inSession} />
}
