// A single list of landmarks for both drivers. A WebKit static text frame
// encloses its glyphs, so pair it with a DOM Range. Pair controls with the
// element's border box. A select has the same label as its surrounding text.
const text = (css, label) => [css, 'text', label]
const button = (css, label) => [css, 'button', label]
const select = (css, label) => [css, 'other', label, /\D/]
const banner = {
  masthead: ['.masthead', 'other', 'banner'],
  title: text('h1', 'Daily Vipassana'),
  subtitle: text('.masthead p', /^In the tradition/),
  theme: button('.theme-toggle', /^Switch to/),
}
const setup = {
  ...banner,
  custom: ['.mode-tabs button:first-child', 'switch', 'Custom'],
  guided: ['.mode-tabs button:last-child', 'switch', 'Guided'],
  estimate: text('.finish-preview span', 'Estimated finish'),
  finish: text('.finish-preview time', /^(Tomorrow, )?\d+:\d\d/),
  clock: text('.finish-preview p', /^If you start now/),
  details: button('.details-button', 'View session details'),
  start: button('.start-button', /^Start session/),
}
const custom = {
  ...setup,
  // Both the active tab and the unselected third preset read “Custom”.
  custom: [...setup.custom, /^1$/],
  duration: text('#duration-label', 'Meditation duration'),
  short: ['.duration-presets button:first-child', 'switch', '30 min'],
  long: ['.duration-presets button:nth-child(2)', 'switch', '60 min'],
  other: ['.duration-presets button:last-child', 'switch', 'Custom', /^0$/],
  instructions: select('#instructions', 'Instructions'),
  audio: ['.audio-summary', 'other', /^Audio & gongs Customize/],
}
const guided = {
  ...setup,
  sitting: select('.guided-choice select', 'Guided session'),
  gong: select('.audio-option:first-child select', 'Opening gong'),
}
const dialog = {
  dialog: ['dialog[open]', 'other', /, web dialog$/],
  close: button('.dialog-heading button', /^Close /),
}
const sheet = { ...dialog, done: button('dialog .primary-button', 'Done') }
const session = {
  ...banner,
  timer: ['.time-display', 'other', /^Time remaining in this part/],
  caption: text('.session-center .supporting', 'Remaining in this part'),
  skip: button('.quiet-button', /^Skip /),
  end: button('.secondary-button', 'End session'),
  hint: text('.screen-hint', /^You can lock/),
}
const recording = {
  ...session,
  heading: text('.phase-indicator', 'Starting Gong'),
  progress: ['.audio-progress', 'other', 'Recording progress'],
}
export const screens = {
  custom, guided,
  built: {
    ...guided,
    opening: select('.audio-option:nth-child(2) select', 'Opening prayer'),
    closing: select('.audio-option:nth-child(3) select', 'Closing prayer'),
    edit: ['.built-summary', 'other', 'Your session Customize'],
    first: text('.part-list li:first-child .part-label', 'Anapana instructions'),
    last: text('.part-list li:last-child .part-label', 'Body scan · feet to head'),
  },
  audio: {
    ...sheet,
    gong: select('.audio-option:first-child select', 'Opening gong'),
    intro: select('.audio-option:nth-child(2) select', 'Intro chanting'),
    outro: select('.audio-option:nth-child(3) select', 'Outro chanting'),
    metta: select('.audio-option:last-child select', 'Mettā'),
  },
  minutes: { ...sheet, input: ['.duration-entry input', 'field', 'Minutes'] },
  editor: {
    ...sheet,
    remove: button('.part-row:first-child .remove-part', /^Remove Anapana/),
    move: button('.part-row:first-child .drag-handle', /^Move Anapana/),
    minutes: select('.part-row:nth-child(2) select', /^Minutes of Silent/),
    add: ['.add-parts', 'other', 'Add a part'],
    total: text('.details-total span:first-child', 'Total duration'),
  },
  details: {
    ...sheet,
    first: text('.session-details div:first-child dt', 'Starting Gong'),
    last: text('.session-details div:last-child dt', 'Closing'),
    total: text('.details-total span:first-child', 'Total duration'),
  },
  reminder: {
    ...dialog,
    title: text('.dialog-heading h2', 'Before you start'),
    message: text('.reminder-copy', /^Check your volume/),
    checkbox: ['.checkbox-row', 'switch', 'Don’t show this again'],
    start: button('dialog .primary-button', 'Start session'),
  },
  recording,
  silence: { ...session, heading: text('.phase-indicator', 'Meditation') },
  paused: {
    ...recording,
    status: text('.recording-status', 'Recording paused'),
    resume: button('.recording-action', 'Resume recording'),
  },
  complete: {
    ...banner,
    heading: text('.complete h2', 'Session complete'),
    message: text('.complete p', 'May all beings be happy.'),
    action: button('.complete button', 'New session'),
  },
  interrupted: {
    ...banner,
    heading: text('.complete h2', 'Session interrupted'),
    message: text('.complete p', /^Could not read audio file/),
    action: button('.complete button', 'Back to setup'),
  },
}
