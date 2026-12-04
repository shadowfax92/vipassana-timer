import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { MAX_PARTS, PART_LABELS, resolveParts } from '../lib/guidedSessions'
import type { PartKind, SessionPart } from '../lib/guidedSessions'
import type { Preferences } from '../lib/preferences'
import { buildSessionPlan } from '../lib/sessionPlan'
import { formatCountdown, formatDuration } from '../lib/time'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { MinutesDialog } from './MinutesDialog'

const QUICK_MINUTES = [5, 10, 15, 20]
const NEW_SILENCE_MINUTES = 10
const ADDABLE: readonly PartKind[] = ['silence', 'scan-down', 'scan-up']

interface Row { key: number; part: SessionPart }
interface Drag { pointerId: number; from: number; startY: number; middles: number[]; height: number }

function placeDrag(drag: Drag, clientY: number) {
  const offset = clientY - drag.startY
  const middle = drag.middles[drag.from] + offset
  return { offset, to: drag.middles.filter((other, index) => index !== drag.from && other <= middle).length }
}

function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = items.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Edits a draft of the built session; only Done saves it. */
export function PartsEditor({ preferences, onChange, onClose }: {
  preferences: Preferences
  onChange: (patch: Partial<Preferences>) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<Row[]>(() => preferences.builtSession.map((part, key) => ({ key, part })))
  const nextKey = useRef(rows.length)
  const [otherFor, setOtherFor] = useState<{ key: number; minutes: number } | null>(null)
  const [drag, setDrag] = useState<Drag & { offset: number; to: number } | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const firstAdd = useRef<HTMLButtonElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<(() => HTMLElement | null | undefined) | null>(null)
  const addLabelId = useId()
  useLayoutEffect(() => {
    pendingFocus.current?.()?.focus()
    pendingFocus.current = null
  })
  const parts = rows.map(row => row.part)
  const resolved = resolveParts(parts)
  const result = buildSessionPlan({ ...preferences, builtSession: parts })
  const totalSeconds = result.ok ? result.plan.totalSeconds : result.totalSeconds
  const focusLater = (key: number | undefined, control: 'remove-part' | 'drag-handle') => {
    pendingFocus.current = () => key === undefined ? firstAdd.current
      : list.current?.querySelector<HTMLElement>(`[data-key="${key}"] .${control}`)
  }
  const setMinutes = (key: number, minutes: number) =>
    setRows(previous => previous.map(row => row.key === key ? { key, part: { kind: 'silence', minutes } } : row))
  const offsetOf = (index: number) => {
    if (!drag) return 0
    if (index === drag.from) return drag.offset
    if (drag.from < index && index <= drag.to) return -drag.height
    if (drag.to <= index && index < drag.from) return drag.height
    return 0
  }
  const startDrag = (event: PointerEvent<HTMLButtonElement>, from: number) => {
    if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const boxes = Array.from(list.current!.children, item => item.getBoundingClientRect())
    setDrag({ pointerId: event.pointerId, from, startY: event.clientY, middles: boxes.map(box => box.top + box.height / 2),
      height: boxes[from].height, offset: 0, to: from })
  }
  const endDrag = (event: PointerEvent<HTMLButtonElement>, drop: boolean) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    const { to } = placeDrag(drag, event.clientY)
    if (drop && to !== drag.from) setRows(previous => moved(previous, drag.from, to))
    setDrag(null)
  }

  return <>
    <Dialog title="Your session" onClose={onClose}>
      {rows.length > 0 && <ol ref={list} className={`part-editor${drag ? ' part-editor--dragging' : ''}`}>
        {rows.map(({ key, part }, index) => {
          const { label, seconds } = resolved[index]
          const offset = offsetOf(index)
          return <li key={key} data-key={key} className={drag?.from === index ? 'part-row part-row--lifted' : 'part-row'}
            style={offset ? { transform: `translateY(${offset}px)` } : undefined}>
            <button className="icon-button remove-part" aria-label={`Remove ${label}, part ${index + 1}`} onClick={() => {
              focusLater(rows[index + 1]?.key ?? rows[index - 1]?.key, 'remove-part')
              setRows(previous => previous.filter(other => other.key !== key))
            }}><Icon name="circle-minus" size={22} /></button>
            <span className="part-label">{label}</span>
            {part.kind === 'silence'
              ? <div className="plain-select select-wrap part-minutes">
                <select aria-label={`Minutes of ${label}, part ${index + 1}`} value={part.minutes} onChange={event => {
                  if (event.target.value === 'other') setOtherFor({ key, minutes: part.minutes })
                  else setMinutes(key, Number(event.target.value))
                }}>
                  {[...QUICK_MINUTES, ...QUICK_MINUTES.includes(part.minutes) ? [] : [part.minutes]]
                    .map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
                  <option value="other">Other…</option>
                </select><Icon name="down" size={16} />
              </div>
              : <span className="part-minutes part-length">{formatDuration(seconds)}</span>}
            <button className="icon-button drag-handle" aria-label={`Move ${label}, part ${index + 1} of ${rows.length}`}
              onPointerDown={event => startDrag(event, index)}
              onPointerMove={event => {
                if (drag && event.pointerId === drag.pointerId) setDrag({ ...drag, ...placeDrag(drag, event.clientY) })
              }}
              onPointerUp={event => endDrag(event, true)} onPointerCancel={event => endDrag(event, false)}
              onKeyDown={event => {
                const to = index + (event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0)
                if (to === index) return
                event.preventDefault()
                if (to < 0 || to >= rows.length) return
                focusLater(key, 'drag-handle')
                setRows(previous => moved(previous, index, to))
              }}><Icon name="menu-2" /></button>
          </li>
        })}
      </ol>}
      <div className="add-parts" role="group" aria-labelledby={addLabelId}>
        <p id={addLabelId} className="supporting">Add a part</p>
        {ADDABLE.map((kind, index) => <button key={kind} ref={index === 0 ? firstAdd : undefined} className="add-part"
          disabled={rows.length >= MAX_PARTS} onClick={() => {
            if (rows.length + 1 === MAX_PARTS) pendingFocus.current = () => done.current
            setRows(previous => [...previous,
              { key: nextKey.current++, part: kind === 'silence' ? { kind, minutes: NEW_SILENCE_MINUTES } : { kind } }])
          }}>
          <Icon name="plus" size={16} />{PART_LABELS[kind]}
        </button>)}
        {rows.length >= MAX_PARTS && <p className="supporting">At most {MAX_PARTS} parts.</p>}
      </div>
      <div className="details-total"><span>Total duration</span><span>{totalSeconds === undefined ? '—' : formatCountdown(totalSeconds)}</span></div>
      {!result.ok && result.message && <p role="alert" className="validation-message">{result.message}</p>}
      <button ref={done} className="primary-button" onClick={() => { onChange({ builtSession: parts }); onClose() }}>Done</button>
    </Dialog>
    {otherFor && <MinutesDialog title={PART_LABELS.silence} help="1–180 minutes."
      minutes={otherFor.minutes} onDone={minutes => setMinutes(otherFor.key, minutes)} onClose={() => setOtherFor(null)} />}
  </>
}
