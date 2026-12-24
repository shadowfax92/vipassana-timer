import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { ANAPANA_MINUTES, MAX_PARTS, PART_LABELS, SCAN_MINUTES } from '../lib/guidedSessions'
import type { PartKind, ScanMinutes, SessionPart } from '../lib/guidedSessions'
import type { Preferences } from '../lib/preferences'
import { buildSessionPlan } from '../lib/sessionPlan'
import { formatCountdown } from '../lib/time'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { MinutesDialog } from './MinutesDialog'

const QUICK_MINUTES = [5, 10, 15, 20]
const NEW_SILENCE_MINUTES = 10
const NEW_SCAN_MINUTES: ScanMinutes = 20
const ADDABLE: readonly PartKind[] = ['silence', 'anapana', 'scan-down', 'scan-up']
const EDGE = 48
const MAX_STEP = 16

function newPart(kind: PartKind): SessionPart {
  if (kind === 'silence') return { kind, minutes: NEW_SILENCE_MINUTES }
  if (kind === 'anapana') return { kind, minutes: ANAPANA_MINUTES }
  return { kind, minutes: NEW_SCAN_MINUTES }
}

interface Row { key: number; part: SessionPart }
interface Drag {
  pointerId: number; key: number; rows: readonly Row[]; middles: number[]; height: number
  startY: number; clientY: number; startScroll: number; scroll: number
}

function placeDrag(drag: Drag) {
  const { middles, height } = drag
  const from = drag.rows.findIndex(row => row.key === drag.key)
  const middle = Math.min(Math.max(middles[from] + drag.clientY - drag.startY + drag.scroll - drag.startScroll,
    middles[0] - height / 2), middles[middles.length - 1] + height / 2)
  return { from, height, offset: middle - middles[from], to: middles.filter((other, index) => index !== from && other <= middle).length }
}

const edgeStep = (distance: number) => Math.ceil(Math.min(Math.max(EDGE - distance, 0), EDGE) / EDGE * MAX_STEP)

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
  const [drag, setDrag] = useState<Drag | null>(null)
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
  const result = buildSessionPlan({ ...preferences, builtSession: parts })
  const totalSeconds = result.ok ? result.plan.totalSeconds : result.totalSeconds
  const focusLater = (key: number | undefined, control: 'remove-part' | 'drag-handle') => {
    pendingFocus.current = () => key === undefined ? firstAdd.current
      : list.current?.querySelector<HTMLElement>(`[data-key="${key}"] .${control}`)
  }
  const setPart = (key: number, part: SessionPart) => setRows(previous => previous.map(row => row.key === key ? { key, part } : row))
  const active = drag?.rows === rows ? drag : null
  const lifted = active && placeDrag(active)
  useEffect(() => {
    if (!active) return
    const sheet = list.current!.closest('dialog')!
    const follow = () => setDrag(previous => previous && { ...previous, scroll: sheet.scrollTop })
    const { top, bottom } = sheet.getBoundingClientRect()
    const step = edgeStep(bottom - active.clientY) - edgeStep(active.clientY - top)
    let frame = step && requestAnimationFrame(function scroll() { sheet.scrollTop += step; frame = requestAnimationFrame(scroll) })
    sheet.addEventListener('scroll', follow)
    return () => { cancelAnimationFrame(frame); sheet.removeEventListener('scroll', follow) }
  }, [active])
  const offsetOf = (index: number) => {
    if (!lifted) return 0
    if (index === lifted.from) return lifted.offset
    if (lifted.from < index && index <= lifted.to) return -lifted.height
    if (lifted.to <= index && index < lifted.from) return lifted.height
    return 0
  }
  const startDrag = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    if (active || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const boxes = Array.from(list.current!.children, item => item.getBoundingClientRect())
    const scroll = event.currentTarget.closest('dialog')!.scrollTop
    setDrag({ pointerId: event.pointerId, key: rows[index].key, rows, middles: boxes.map(box => box.top + box.height / 2),
      height: boxes[index].height, startY: event.clientY, clientY: event.clientY, startScroll: scroll, scroll })
  }
  const endDrag = (event: PointerEvent<HTMLButtonElement>, drop: boolean) => {
    if (event.pointerId !== drag?.pointerId) return
    const end = drop && active && placeDrag({ ...active, clientY: event.clientY, scroll: event.currentTarget.closest('dialog')!.scrollTop })
    if (end && end.to !== end.from) setRows(moved(rows, end.from, end.to))
    setDrag(null)
  }

  return <>
    <Dialog title="Your session" onClose={onClose}>
      {rows.length > 0 && <ol ref={list} className={`part-editor${active ? ' part-editor--dragging' : ''}`}>
        {rows.map(({ key, part }, index) => {
          const label = PART_LABELS[part.kind]
          const offset = offsetOf(index)
          return <li key={key} data-key={key} className={active?.key === key ? 'part-row part-row--lifted' : 'part-row'}
            style={offset ? { transform: `translateY(${offset}px)` } : undefined}>
            <button className="icon-button remove-part" aria-label={`Remove ${label}, part ${index + 1}`} onClick={() => {
              focusLater(rows[index + 1]?.key ?? rows[index - 1]?.key, 'remove-part')
              setRows(previous => previous.filter(other => other.key !== key))
            }}><Icon name="circle-minus" size={22} /></button>
            <span className="part-label">{label}</span>
            {part.kind === 'anapana'
              ? <span className="part-minutes">{part.minutes} min</span>
              : part.kind === 'silence'
              ? <div className="plain-select select-wrap part-minutes">
                <select aria-label={`Minutes of ${label}, part ${index + 1}`} value={part.minutes} onChange={event => {
                  if (event.target.value === 'other') setOtherFor({ key, minutes: part.minutes })
                  else setPart(key, { kind: 'silence', minutes: Number(event.target.value) })
                }}>
                  {[...QUICK_MINUTES, ...QUICK_MINUTES.includes(part.minutes) ? [] : [part.minutes]]
                    .map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
                  <option value="other">Other…</option>
                </select><Icon name="down" size={16} />
              </div>
              : <div className="plain-select select-wrap part-minutes">
                <select aria-label={`Minutes of ${label}, part ${index + 1}`} value={part.minutes}
                  onChange={event => setPart(key, { kind: part.kind, minutes: SCAN_MINUTES[event.target.selectedIndex] })}>
                  {SCAN_MINUTES.map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
                </select><Icon name="down" size={16} />
              </div>}
            <button className="icon-button drag-handle" aria-label={`Move ${label}, part ${index + 1} of ${rows.length}`}
              onPointerDown={event => startDrag(event, index)}
              onPointerMove={event => {
                if (active && event.pointerId === active.pointerId) setDrag({ ...active, clientY: event.clientY })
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
            setRows(previous => [...previous, { key: nextKey.current++, part: newPart(kind) }])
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
      minutes={otherFor.minutes} onDone={minutes => setPart(otherFor.key, { kind: 'silence', minutes })} onClose={() => setOtherFor(null)} />}
  </>
}
