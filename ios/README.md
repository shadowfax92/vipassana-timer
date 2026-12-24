# Daily Vipassana for iPhone

The app runs the website's React UI offline. SessionKit plays the sitting
natively and the app saves setup choices in UserDefaults. A page reload
restores the running sitting. Quitting the app ends it.
**Nothing here has been run on a physical device.**

Before you start, check the volume. **If headphones disconnect, audio may
continue on the phone speaker**, including the closing chant. The player
tries to keep the session going on the new output.

The bell offers [optional Do Not Disturb](docs/do-not-disturb.md). It starts
off and needs a Shortcut you create. An existing Focus stays in place.
See [the iPhone checklist](docs/device-verification.md) for lock, interruption,
audio routing and Focus checks and how to read the on-device journal.

## Build and test

Use a Mac with Xcode 26 or newer, an iOS Simulator runtime supporting iPhone
17 Pro, XcodeGen, Node.js 22.12 or newer and npm. Open Xcode once to finish
installation. In Xcode Settings, check Locations for the selected command line
tools and Components for the simulator runtime. Homebrew users can install the
remaining tools with `brew install node xcodegen`.

From the repository root, run

```sh
ios/scripts/bootstrap.sh
ios/scripts/test.sh
```

Bootstrap installs the locked web dependencies (the first run needs network
access), builds the page into `ios/Generated/web`, copies only the recordings in
[`native-audio.json`](../cloudflare-app/native-audio.json) into
`ios/Generated/audio`, prepares the icon and generates the project. The app
loads `app://daily-vipassana/index.html` directly from its bundle. It needs no
server. Run `npm test` in `cloudflare-app` to check the recording list against
the session planner.

The test script creates or reuses an iPhone 17 Pro simulator named
`dv-<worktree folder>`. Use a distinct name per worktree, for example
`DV_SIM=dv-ios-setup ios/scripts/test.sh`. It runs the app unit tests and
silent UI tests through session completion, recovery and relaunch. Open the
printed `.xcresult` in Xcode to see the attached setup screenshot. The simulator
build needs no Apple ID.

For muted playback in a Debug simulator build, set the launch environment
variable `DV_REHEARSAL_SECONDS=3` to cap each step at three seconds (range
1–30), or `DV_REHEARSAL_SECONDS=full` to mute without trimming any step.
Rehearsal has separate saved choices. Add `DV_RESET_PREFERENCES=1`
to clear them at launch or `DV_EMPTY_AUDIO=1` to simulate missing recordings.
Only rehearsal accepts `dailyvipassana://test/reload` and
`dailyvipassana://test/pause`. In UI tests, use
`XCUIDevice.shared.system.open(url)` to send these to the running app.

To run a real-time background check after bootstrap, reserve a separate
simulator for just over an hour. Keep the Mac awake for the entire run.

```sh
DV_SIM=dv-background-hour DV_BACKGROUND_HOUR=1 ios/scripts/test.sh
```

This opt-in test starts the default 60-minute Custom sitting muted, presses
Home during the gong and checks for Session complete on return. Use the
[journal instructions](docs/device-verification.md#install-and-find-the-evidence)
with the same simulator name. Check the six step entries, background event,
elapsed time and any gaps. Only a physical phone can verify screen lock.

On newer macOS versions, Xcode 26 can report a `DTServiceHubClient` failure
and leave the app or UI test runner suspended at launch. On this error the
script resumes only those stopped processes in the selected simulator and
logs each recovery. Check the final XCTest result for success or failure.

## Continuous integration

On every pull request and push to `main`, [CI](../.github/workflows/ci.yml)
runs lint, Vitest (including the recording list check) and the web build on
Linux. On macOS it tests SessionKit, bundles the web app and builds the
unsigned app for a generic simulator. CI boots no simulator. Playwright,
app and UI tests, and all checks on a physical iPhone stay local.

To repeat both jobs on a Mac, select Xcode 26 (CI uses 26.6) and Node.js 22
(22.12 or newer). Run these commands from the repository root.

```sh
(cd cloudflare-app && npm ci && npm run lint && npm test && npm run build)

xcodebuild -version
command -v xcodegen || brew install xcodegen
(cd ios/Packages/SessionKit && swift test)
ios/scripts/bootstrap.sh
xcodebuild build -project ios/DailyVipassana.xcodeproj -scheme DailyVipassana \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/DerivedData \
  CODE_SIGNING_ALLOWED=NO
```

## Work in Xcode

Run `open ios/DailyVipassana.xcodeproj`, select the **DailyVipassana** scheme
and your simulator, then press ⌘R. The minimum deployment target is iOS 17.
Rerun bootstrap after web or audio changes and when adding or removing source
files. Edit `ios/project.yml` for project changes. XcodeGen replaces edits to
the generated project.

## Install on your own iPhone

1. Check [Xcode device support](https://developer.apple.com/xcode/system-requirements/).
   If your phone runs a newer iOS than your Xcode supports, install a newer
   Xcode first.
2. Sign in with your own Apple ID under Xcode Settings → Accounts. Select
   your Personal Team for free development or your own developer team.
3. Create `ios/Local.xcconfig` alongside `App.xcconfig`. Replace the example
   values with your team identifier and a unique bundle identifier. Xcode
   reads this ignored file for both Debug and Release builds.

   ```xcconfig
   DEVELOPMENT_TEAM = YOUR_TEAM_ID
   PRODUCT_BUNDLE_IDENTIFIER = com.yourname.dailyvipassana
   ```

4. Connect and trust your iPhone, enable Developer Mode if prompted, and
   choose it as the run destination. Check that Signing & Capabilities shows
   automatic signing and your team, then press ⌘R. Follow any device prompts
   to trust your developer profile.

A free Apple ID install lasts **7 days**. Build and install again when the
[Personal Team provisioning profile expires](https://developer.apple.com/help/account/basics/about-your-developer-account/).
Keep signing settings local. Simulator results cannot establish whether a
session continues when a real phone locks.
