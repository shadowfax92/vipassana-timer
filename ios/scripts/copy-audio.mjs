// The manifest uses the planner's URLs. Keep their directory structure under
// Generated/audio so native playback can resolve the same paths without a map.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

const web = '../cloudflare-app'
const recordings = JSON.parse(readFileSync(web + '/native-audio.json', 'utf8'))
// Clear stale selections on every bootstrap, including after switching branches.
rmSync('Generated/audio', { recursive: true, force: true })
for (const path of recordings) {
  if (!/^\/audio\/(?:[\w-]+\/)*[\w-]+\.(mp3|m4a)$/.test(path)) {
    throw new Error(`Invalid native recording path: ${path}`)
  }
  const destination = 'Generated' + path
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(web + '/public' + path, destination)
}
console.log(`Bundled ${recordings.length} recordings`)
