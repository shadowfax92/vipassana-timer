import { useEffect, useId, useState } from 'react'
import type { Preferences } from '../lib/preferences'
import type { SessionPlan } from '../lib/sessionPlan'
import { buildSessionPlan } from '../lib/sessionPlan'
import { BUILD_YOUR_OWN, GUIDED_SESSIONS, resolveParts, selectedGuidedSession } from '../lib/guidedSessions'
import { formatClock, formatCountdown, formatDuration, formatFinish, roundDurations } from '../lib/time'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { MinutesDialog } from './MinutesDialog'
import { PartsEditor } from './PartsEditor'

interface SetupProps {
  preferences: Preferences
  onChange: (patch: Partial<Preferences>) => void
  onStart: (plan: SessionPlan) => void
}

function PlaySelect({ label, enabled, onChange }: { label: string; enabled: boolean; onChange: (value: boolean) => void }) {
  const id = useId()
  return <div className="audio-option">
    <label htmlFor={id}>{label}</label>
    <div className="select-wrap">
      <select id={id} value={enabled ? 'play' : 'skip'} onChange={event => onChange(event.target.value === 'play')}>
        <option value="skip">Skip</option><option value="play">Play</option>
      </select><Icon name="down" size={16} />
    </div>
  </div>
}

function audioSummary(settings: Preferences): string {
  const parts = []
  if (settings.enableGong) parts.push('Opening gong')
  if (settings.introDuration === 'default' && settings.outroDuration === 'default') parts.push('chanting')
  else {
    if (settings.introDuration === 'default') parts.push('intro chanting')
    if (settings.outroDuration === 'default') parts.push('outro chanting')
  }
  return parts.length ? parts.join(' and ') + ' on' : 'Opening gong and chanting off'
}

function AudioSettings({ preferences, onChange, onClose }: SetupProps & { onClose: () => void }) {
  const [draft, setDraft] = useState(preferences)
  const set = (patch: Partial<Preferences>) => setDraft(previous => ({ ...previous, ...patch }))
  return <Dialog title="Audio & gongs" onClose={onClose}>
    <p className="supporting">Your {preferences.totalMinutes}-minute duration stays the same.</p>
    <div className="audio-options">
      <PlaySelect label="Opening gong" enabled={draft.enableGong} onChange={enableGong => set({ enableGong })} />
      <PlaySelect label="Intro chanting" enabled={draft.introDuration === 'default'} onChange={play => set({ introDuration: play ? 'default' : 'none' })} />
      <PlaySelect label="Outro chanting" enabled={draft.outroDuration === 'default'} onChange={play => set({ outroDuration: play ? 'default' : 'none' })} />
      <PlaySelect label="Mettā" enabled={draft.enableMetta} onChange={enableMetta => set({ enableMetta })} />
    </div>
    <button className="primary-button" onClick={() => {
      // Commit only the fields owned by this sheet, preserving the reminder
      // preference and any unrelated settings in the shared cookie record.
      onChange({ enableGong: draft.enableGong, introDuration: draft.introDuration,
        outroDuration: draft.outroDuration, enableMetta: draft.enableMetta })
      onClose()
    }}>Done</button>
  </Dialog>
}

export function SessionSetup(props: SetupProps) {
  const { preferences: settings, onChange, onStart } = props
  // Focus each dialog trigger explicitly: Safari does not focus pointer-clicked
  // buttons, and dismissal must still return to the control that opened it.
  const [panel, setPanel] = useState<'audio' | 'duration' | 'details' | 'parts' | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    const visible = () => { if (document.visibilityState === 'visible') setNow(Date.now()) }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', visible) }
  }, [])
  const result = buildSessionPlan(settings)
  const plan = result.ok ? result.plan : null
  const totalSeconds = result.ok ? result.plan.totalSeconds : result.totalSeconds
  const displayedDurations = plan ? roundDurations(plan.steps.map(step => step.durationSeconds)) : []
  const isCustom = settings.mode === 'custom'
  const guided = selectedGuidedSession(settings)
  const customDuration = settings.totalMinutes !== 30 && settings.totalMinutes !== 60
  return <main className={!isCustom && guided.id === BUILD_YOUR_OWN ? 'setup setup--built' : 'setup'}>
    <nav className="mode-tabs" aria-label="Session format">
      <button aria-pressed={isCustom} onClick={() => onChange({ mode: 'custom' })}>Custom</button>
      <button aria-pressed={!isCustom} onClick={() => onChange({ mode: 'guided' })}>Guided</button>
    </nav>
    <div className="setup-content">
      <div className="setup-controls">
        {isCustom ? <>
          <section className="duration-section" aria-labelledby="duration-label">
            <h2 id="duration-label">Meditation duration</h2>
            <div className="duration-presets">
              {[30, 60].map(minutes => <button key={minutes} aria-pressed={settings.totalMinutes === minutes} onClick={() => onChange({ totalMinutes: minutes })}>{minutes} min</button>)}
              <button aria-pressed={customDuration} onClick={event => { event.currentTarget.focus(); setPanel('duration') }}>{customDuration ? settings.totalMinutes + ' min' : 'Custom'}</button>
            </div>
            <p className="duration-help">Includes all selected audio and gongs</p>
          </section>
          <section className="setting-row">
            <div className="setting-line">
              <label htmlFor="instructions">Instructions</label>
              <div className="plain-select select-wrap">
                <select id="instructions" value={settings.enableInstructions ? settings.customInstructionType : 'skip'} onChange={event => {
                  const value = event.target.value
                  if (value === 'skip') onChange({ enableInstructions: false })
                  else if (value === 'vipassana' || value === 'anapana') onChange({ enableInstructions: true, customInstructionType: value })
                }}>
                  <option value="skip">Skip</option><option value="vipassana">Vipassana</option><option value="anapana">Anapana</option>
                </select><Icon name="down" size={16} />
              </div>
            </div>
            <p className="supporting">{settings.enableInstructions ? 'Guidance before silent practice' : 'Silent practice without instructions'}</p>
          </section>
          <button className="setting-row audio-summary" onClick={event => { event.currentTarget.focus(); setPanel('audio') }} aria-haspopup="dialog">
            <span className="setting-line"><span>Audio & gongs</span><span className="trailing-action">Customize <Icon name="down" size={16} /></span></span>
            <span className="supporting">{audioSummary(settings)}<br />Mettā {settings.enableMetta ? 'on' : 'off'}</span>
          </button>
        </> : <>
          <section className="duration-section guided-options" aria-labelledby="guided-label">
            <div className="guided-choice">
              <h2 id="guided-label">Guided session</h2>
              <div className="select-wrap">
                <select aria-labelledby="guided-label" aria-describedby={guided.id === BUILD_YOUR_OWN ? undefined : 'guided-summary'}
                  value={guided.id} onChange={event => {
                  const session = GUIDED_SESSIONS.find(entry => entry.id === event.target.value)
                  if (session) onChange({ guidedSession: session.id })
                }}>
                  {GUIDED_SESSIONS.map(session => <option key={session.id} value={session.id}>{session.name}</option>)}
                </select><Icon name="down" size={16} />
              </div>
              {guided.id !== BUILD_YOUR_OWN && <p id="guided-summary" className="supporting">{guided.summary}</p>}
            </div>
            <div className="audio-options">
              <PlaySelect label="Opening gong" enabled={settings.enableGong} onChange={enableGong => onChange({ enableGong })} />
              {guided.id === BUILD_YOUR_OWN && <>
                <PlaySelect label="Opening prayer" enabled={settings.enableOpeningPrayer}
                  onChange={enableOpeningPrayer => onChange({ enableOpeningPrayer })} />
                <PlaySelect label="Closing prayer" enabled={settings.enableClosingPrayer}
                  onChange={enableClosingPrayer => onChange({ enableClosingPrayer })} />
              </>}
            </div>
            {guided.id === BUILD_YOUR_OWN ? <div className="built-session">
              <button className="built-summary" onClick={event => { event.currentTarget.focus(); setPanel('parts') }} aria-haspopup="dialog">
                <span className="setting-line"><span>Your session</span><span className="trailing-action">Customize <Icon name="down" size={16} /></span></span>
              </button>
              {settings.builtSession.length ? <ol className="part-list">
                {resolveParts(settings.builtSession).map(({ label, seconds }, index) => <li key={index}>
                  <span className="part-number" aria-hidden="true">{index + 1}</span>
                  <span className="part-label">{label}</span><span className="part-minutes">{formatDuration(seconds)}</span>
                </li>)}
              </ol> : <p className="supporting">Nothing here yet. Tap Customize to add silence, Anapana instructions and body scans.</p>}
            </div> : guided.note && <p className="supporting">{guided.note}</p>}
          </section>
        </>}
        {!result.ok && result.message && <p role="alert" className="validation-message">{result.message}</p>}
      </div>
      <div className="setup-footer">
        <div className="finish-preview">
          <div><span>Estimated finish</span><time>{plan ? formatFinish(now + plan.totalSeconds * 1000, now) : '—'}</time></div>
          <p>If you start now · {formatClock(now)}</p>
        </div>
        <button className="details-button" disabled={!plan} onClick={event => { event.currentTarget.focus(); setPanel('details') }}>View session details <Icon name="info" size={17} /></button>
        <button className="primary-button start-button" disabled={!plan} onClick={event => { event.currentTarget.focus(); if (plan) onStart(plan) }}>
          <span>Start session</span><span>{totalSeconds !== undefined ? formatDuration(totalSeconds) : isCustom ? settings.totalMinutes + ' min' : ''}</span>
        </button>
      </div>
    </div>
    {panel === 'audio' && <AudioSettings {...props} onClose={() => setPanel(null)} />}
    {panel === 'duration' && <MinutesDialog title="Meditation duration" help="1–180 minutes, including all selected audio and gongs."
      minutes={settings.totalMinutes} onDone={totalMinutes => onChange({ totalMinutes })} onClose={() => setPanel(null)} />}
    {panel === 'parts' && <PartsEditor preferences={settings} onChange={onChange} onClose={() => setPanel(null)} />}
    {panel === 'details' && plan && <Dialog title={isCustom ? 'Your ' + settings.totalMinutes + ' minutes' : 'Your guided sitting'} onClose={() => setPanel(null)}>
      <dl className="session-details">{plan.steps.map((step, index) => <div key={step.id}><dt>{step.type === 'timer' ? 'Silent practice' : step.label}</dt><dd>{formatCountdown(displayedDurations[index])}</dd></div>)}</dl>
      <div className="details-total"><span>Total duration</span><span>{formatCountdown(plan.totalSeconds)}</span></div>
      <p className="supporting">{isCustom ? 'All audio fits inside this duration. Playing more audio leaves less silent practice.' : guided.detailsNote}</p>
      <button className="primary-button" onClick={() => setPanel(null)}>Done</button>
    </Dialog>}
  </main>
}
