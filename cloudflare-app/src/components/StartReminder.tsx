import { wording } from '../host/wording'
import { useId, useState } from 'react'
import { Dialog } from './Dialog'

export function StartReminder({ onClose, onConfirm }: { onClose: () => void; onConfirm: (hide: boolean) => void }) {
  const [hide, setHide] = useState(false)
  const descriptionId = useId()
  return <Dialog title={wording.reminderTitle} kind="modal" descriptionId={descriptionId} onClose={onClose}>
    <p id={descriptionId} className="reminder-copy">{wording.reminder}</p>
    <label className="checkbox-row">
      <input type="checkbox" checked={hide} onChange={event => setHide(event.target.checked)} />
      <span>Don’t show this again</span>
    </label>
    <button className="primary-button" onClick={() => onConfirm(hide)}>Start session</button>
  </Dialog>
}
