// With DV_SIM set to your own iPhone 17 Pro and TASK outside the repository:
//   ios/scripts/bootstrap.sh && ios/scripts/test.sh -resultBundlePath "$TASK/run.xcresult"
//   node ios/scripts/capture-web.mjs "$TASK"
//   node ios/scripts/compare-tour.mjs "$TASK" "$TASK/run.xcresult"
// Requires ImageMagick 7 (magick). Only app and web captures enter this report.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { screens } from './tour-screens.mjs'

const task = resolve(process.argv[2])
const simulator = join(task, 'simulator')
const pairs = join(task, 'pairs')
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const magick = (...args) => execFileSync('magick', args, { encoding: 'utf8' }).trim()
mkdirSync(simulator, { recursive: true })
mkdirSync(pairs, { recursive: true })

// xcresulttool exports UUID filenames. Resolve them through the manifest,
// rejecting incomplete runs so a stale frame can never stand in for a failure.
const exported = mkdtempSync(join(task, 'attachments-'))
const files = new Set()
try {
  execFileSync('xcrun', ['xcresulttool', 'export', 'attachments', '--path', resolve(process.argv[3]),
    '--output-path', exported])
  for (const test of json(join(exported, 'manifest.json'))) {
    for (const item of test.attachments) {
      const match = /^tour-([a-z-]+)_.*\.(json|png)$/.exec(item.suggestedHumanReadableName)
      if (!match) continue
      const file = match[1] + '.' + match[2]
      assert(!files.has(file), 'Duplicate capture ' + file)
      files.add(file)
      copyFileSync(join(exported, item.exportedFileName), join(simulator, file))
    }
  }
} finally {
  rmSync(exported, { recursive: true })
}

function source(file) {
  assert(files.has(file), 'Missing simulator capture ' + file)
  return join(simulator, file)
}

const rows = ['theme,state,element,ios_x,ios_y,ios_w,ios_h,web_x,web_y,web_w,web_h,dx,dy,dw,dh,over_4pt']
let flagged = 0
for (const theme of ['dark', 'light']) {
  // The native scroll view starts below the island. Measure that inset on
  // unscrolled setup once, before a keyboard or sticky footer moves content.
  const setup = json(source(theme + '-custom.json'))
  const top = setup.find(node => node.label.startsWith('Vertical scroll bar'))?.box[1]
  assert(top > 0 && top < 100, 'Missing safe area measurement')
  console.log(theme, 'page starts at', top, 'pt')
  for (const [state, landmarks] of Object.entries(screens)) {
    const base = theme + '-' + state
    const web = join(task, 'web', base)
    const boxes = json(web + '.json')
    const nodes = json(source(base + '.json'))
    for (const [name, [, role, label, value]] of Object.entries(landmarks)) {
      const matches = nodes.filter(node => node.role === role && (!value || value.test(node.value)) &&
        (typeof label === 'string' ? node.label === label : label.test(node.label)))
      assert.equal(matches.length, 1, base + ' • ' + name + ' • ' + JSON.stringify(matches))
      const [x, y, w, h] = matches[0].box
      const ios = [x, y - top, w, h]
      const browser = boxes[name]
      assert(browser?.length === 4 && browser[2] > 0 && browser[3] > 0, base + ' • ' + name)
      const delta = ios.map((v, i) => v - browser[i])
      const over = delta.some(v => Math.abs(v) > 4)
      if (over) flagged++
      const values = [...ios, ...browser, ...delta].map(v => v.toFixed(2))
      rows.push([theme, state, name, ...values, over ? 'yes' : 'no'].join(','))
    }
    // Both raw files are 402 × 874 at 3x. Align the page origins without
    // stretching either image. Gray below the app is outside its page.
    const app = source(base + '.png')
    const browser = web + '.png'
    for (const file of [app, browser]) {
      assert.equal(magick('identify', '-format', '%wx%h', file), '1206x2622', file)
    }
    magick('-background', '#899092', '-gravity', 'NorthWest',
      '(', app, '-crop', '1206x' + (2622 - top * 3) + '+0+' + top * 3, '+repage', ')',
      '-size', '18x2622', 'xc:#899092', browser, '+append', '-resize', '66.6667%', join(pairs, base + '.png'))
  }
}
writeFileSync(join(task, 'geometry.csv'), rows.join('\n') + '\n')
console.log(Object.keys(screens).length * 2, 'pairs (app left, WebKit right),', rows.length - 1,
  'measurements,', flagged, 'over 4 pt')
