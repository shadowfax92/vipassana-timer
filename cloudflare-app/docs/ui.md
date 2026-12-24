# Practice UI

The setup follows [Paper V5](https://app.paper.design/file/01M3JQHDG1JNYNF57JA5MYQ3K4/p-4-1). The small Buddha image is a transparent 42×48 export of the approved Paper node (3.6 KB); outline icons use the same Tabler paths.

## Boundaries

- `lib/sessionPlan.ts` adapts the selected total into the existing player's silent timer duration. Flows are lists of steps, each a phase with its own id, so one phase can appear several times. The phase registry still owns the recording order, sources and fades. Guided totals are rounded to microseconds (`roundToMicroseconds`) before display, because both time formats round up.
- `lib/guidedSessions.ts` holds the Guided tab's entries, in dropdown order: three body scans (10-minute parts), two slow body scans (15-minute parts) and the original sitting. One factory, `bodyScanSession`, builds both body scans: opening gong, settling on the breath, scans with silence after each, closing chant. The last silence ends the sitting at exactly 60:00, or 59:00 with the gong skipped. Scans 2 and 3 carry their own fade-in. The closing plays its fade-in copy after the silence. The original sitting is the opening gong, then one continuous recording of 56:59. Its name gives the recording's length, 57 min, so Start shows a minute more when the gong plays. A new entry is one record.
- The first entry is the default. A saved entry that this build does not offer, including the old full sitting, falls back to it.
- Build your own offers silence, Anapana instructions and body scans, up to 12 parts. Each part is exactly one step, which the progress marks rely on. The Anapana part has one length, 10 minutes, so the editor shows it as text. Its recording ends in almost three minutes of silence, so its step sets `endsInSilentPractice` and the closing voice after it fades in, as it does after a timed silence. Body scans end quiet only for seconds and do not set it. See [the 10-minute part](anapana-audio.md#the-10-minute-part-in-build-your-own).
- A new part kind also needs a branch in `readParts` (`lib/preferences.ts`). Without one its saved parts are dropped on reload, and the compiler does not catch it.
- Body-scan parts live in `public/audio/body-scan/`. The original sitting is `public/audio/guided/vipassana-iphone-sitting.mp3`. The two full-hour cuts in `public/audio/guided/` are public for the phone but not played by the app. They are gong-free copies: their first minute is silence, because the app plays the gong as its own track. The metadata script lists them under `downloadOnly`, so tests check their hashes. The old guided recordings (`guided/short.mp3`, `guided/long.mp3`, `guided/vipassana-guided-60min.m4a`) are no longer played but stay deployed, because production serves them.
- `audioCatalog.ts` records measured durations and source hashes. After changing a recording, run `npm run audio:metadata` (requires ffprobe); tests reject stale hashes.
- `lib/preferences.ts` validates one versioned, one-year browser cookie for committed setup choices, theme and the start-reminder preference. Audio-sheet drafts are saved only by Done. The reminder choice is saved only by Start session in the popup. Clearing cookies restores the reminder.
- `components/Dialog.tsx` owns modal keyboard traversal, trigger focus restoration and scroll locking. Native dialog supplies background inertness.
- Custom instructions offer Skip, Vipassana and Anapana. The instructions phase selects the recording and label for both the preview and player. Existing cookies keep their Play/Skip choice and default to Vipassana. See [the selected Anapana excerpt](anapana-audio.md) for its source and exact range.
- A selected 60-minute Custom sitting budgets recordings plus silent practice to 60 minutes. Silence uses a deadline. Recordings follow media position, so pauses, buffering and Skip can change the estimated finish time.
- `useSessionEngine` owns step order. `MediaKeepAlive` reuses the audio element primed at Start. `playRecording` offers Resume on pause and Retry after five seconds without forward progress, including during startup. The download can recover on its own. Attempts share one recording completion so Retry keeps the current part and Skip advances once.

## Hosts

The page chooses its host once at module load. In a browser, `useBrowserSessionEngine` owns the audio and timers described above and choices live in a cookie. With both `window.__DV_NATIVE__` and `window.webkit.messageHandlers.dailyVipassana`, the page sets `data-host="ios"` on `<html>` and leaves the browser player unloaded.

On iOS, Start sends the entire plan, including any outline. The page waits for the reply and displays native snapshots in increasing `seq` order. Reloading restores the plan and snapshot from the boot object without restarting playback. The shell stores the exact cookie string for the same preferences reader and receives the theme on launch and changes.

The [v1 JSON examples](../../ios/contract/) are shared with the Playwright fake. After an intentional contract or planner change, run `UPDATE_IOS_CONTRACT=1 npm test -- tests/contract.test.ts` and review the JSON diff. Use `PLAYWRIGHT_PORT` to override the test server's default port of 4178 in parallel worktrees.

## Responsive layout

The phone artboard is a visual reference, not a fixed app width. `App.css` owns three layouts using the same controls: a compact single column below 640px, a wider content-height column on tablets, and settings beside the finish/Start summary from 1024px. Type, spacing and the active timer scale within readable bounds.

The shared native dialog is a bottom sheet below 640px and centred above it; the start reminder is always centred. Short viewports scroll the dialog instead of shrinking its controls. CSS handles resizing without remounting inputs or losing draft settings and keyboard focus.

The desktop regression was caused by the 402px app cap, unconditional bottom-sheet margin, and a forced 874px minimum height. `e2e/responsive.spec.ts` locks down workspace width and modal position, then checks all dialogs and Guided mode at widths from 320px to 2560px, including short/landscape viewports. These are browser viewport checks, not a physical-device keyboard test.

## Verification

Run `npm ci`, `npm run build`, `npm run lint`, and `npm test`. For browser checks, run `npx playwright install chromium webkit` then `npm run test:e2e`.

Browser checks cover the setup, ETA, dialogs, cookie persistence, themes, responsive layout and each guided session's parts, 60/59 minutes and hand-over from the gong to settling on the breath. The builder tests also play real recordings across two handoffs, interrupt playback and MP3 requests, and exercise Resume, Retry, Skip and End. They do not establish mobile lock-screen/background playback reliability or validate an hour-long sitting.
