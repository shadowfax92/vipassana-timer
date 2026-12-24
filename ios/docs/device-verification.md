# Check a sitting on your iPhone

**None of these checks had been run on a physical iPhone when this guide was written.** Start with the locked hour. For that check, listen for the closing audio and confirm it against the journal. Keep the journal with your notes.

## What each test environment can prove

| Claim | Simulator can show | Only a device can show |
|---|---|---|
| Timeline contains the right audio at the right offsets | Yes, by offline render | — |
| Skip, end, completion, recovery screens and restoring the screen after reload | Yes | — |
| Gap and clock rules | Yes, with injected events and a manual clock | Whether iOS delivers the events as expected |
| Audio continues for an hour while locked | No. The simulator suspends apps differently | Yes |
| Silence keeps the app alive | No | Yes |
| Calls, alarms, Siri and AirPods | No | Yes |
| The Shortcut switches Do Not Disturb and its time limit ends it | Only the handoff URL and callbacks can be tested | Yes, including the Shortcut itself |
| Appearance matches the web app | Yes, beside Playwright WebKit at the same size | Final appearance on your screen size |

## Install and find the evidence

1. Follow [Install on your own iPhone in the iOS README](../README.md#install-on-your-own-iphone). Disconnect the phone from Xcode and launch Daily Vipassana from the Home Screen. Use normal playback at an audible volume. A debugger or shortened, muted rehearsal would invalidate the lock test.
2. After each sitting, open **Files → Browse → On My iPhone → Daily Vipassana → Journal**. The app keeps the newest 50 sessions. Match the start time in the filename to your sitting. Times are UTC, with dashes in place of colons in filenames. A number distinguishes identical starts.
3. Tap the `.jsonl` file to preview it. If Files has no preview, touch and hold the file, choose **Share** and open a copy in a text editor or AirDrop it to your Mac. Keep these files private. They contain session times, step names and phone activity.
4. From the repository root on a Mac with Python 3, run `python3 ios/scripts/summarize-journals.py ~/Downloads/Journal` on a copied folder, or pass individual files. Each row gives the start, planned and actual seconds, gap count and total gap time, then the outcome. `>=` marks a lower bound and `?` means unknown.

For **simulator evidence only**, first run a session in your own named simulator. From the repository root, substitute that simulator's name and the installed bundle ID if you changed it. This copies the journals to a fresh temporary folder and prints its location.

```sh
DV_SIM=dv-my-iphone-test
container=$(xcrun simctl get_app_container "$DV_SIM" app.daily-vipassana.ios data) &&
  copy=$(mktemp -d) &&
  cp -R "$container/Documents/Journal" "$copy/" &&
  echo "$copy/Journal" &&
  python3 ios/scripts/summarize-journals.py "$copy/Journal"
```

## Read the journal

Each line is one event. `time` is the wall clock. Compare `elapsedSeconds` across lines for real elapsed time, including sleep, even if the wall clock changes. `positionSeconds` is the position in the session audio when the player reported the event. Several events can share the same timestamp and position.

- `started` lists the measured `plannedSeconds` and ordered `steps`. Match each `spanEntered` by `stepId` and zero-based `index`. The player writes only when an event occurs. A long quiet stretch between entries is normal.
- `gapBegan` and `gapEnded` carry a `reason`. The opening line records when the player detected the gap. Its `gapStartSeconds` estimates when progress stopped, measured from session start. The closing line gives `gapSeconds`, including that detection delay. Reasons are `pause`, `interruption`, `routeLoss`, `mediaServicesReset` and `stall`. A `clockAdjusted` line gives the seek from `fromSeconds` to `toSeconds` when silence has continued to count down.
- `appBackgrounded` and `appForegrounded` describe the app. **Only a phone with a passcode produces `deviceLocked` and `deviceUnlocked`** through iOS protected-data notifications. They can lag the button press. Unlocking after the session ends adds no line. Backgrounding alone cannot establish a lock.
- `completed` reports `plannedSeconds`, `actualSeconds` and `differenceSeconds` (actual minus planned). Positive means late. A `skipped` step can make it negative. Record the difference even on a pass. Small startup and reporting delays are possible.
- `stopped` means the sitting ended early. `failed` includes a `message` and can be the only line if preparation failed. **Cut off** means the file has no terminal event. A swipe away or process kill leaves this pattern. A write failure or copying a live file can also leave it incomplete. Save the last intact line and repeat the check before drawing conclusions.

## Set up the checks

Use **Custom** for each fresh sitting. Select **Vipassana** under Instructions. In **Audio & gongs** set Opening gong to **Play** and Mettā to **Skip**. Set both chant options as shown below, tap **Done** and confirm the order in **View session details**. Leave **During sessions** off until checks 11 and 12. Keep other audio apps quiet.

| Sitting | Minutes | Intro and outro chanting | Expected `stepId` order |
|---|---:|---|---|
| Hour | 60 | Play | `gong` → `intro` → `instructions` → `meditation` → `outro_chanting` → `outro` |
| Short | 8 | Skip | `gong` → `instructions` → `meditation` → `outro` |
| App switch | 12 | Skip | Same as Short |

To time the calls and alarm, the 8-minute sitting has voice from about 1:00 to 3:36, silence until 6:27, then Closing. The 12-minute sitting adds four minutes of silence. In the hour, listen for chanting to return at about 55:38.

For each check, tap **Start session**, accept the reminder if shown and avoid Skip. Unless you are testing an early end, listen through **Closing**, check **Session complete** and look for every step in order followed by `completed`. Record any missing audio, unexpected gap, manual recovery or missing terminal line. The journal cannot tell you what you heard, which accessory carried the sound, or which Focus was on.

## Checks to run

### 1. Locked hour

Start the 60-minute sitting. Lock during the first minute and leave it locked until Closing finishes.

- **On the phone** — Hear the gong, instructions and the return of chanting after the long silence. Finish near the original estimate without waking the phone.
- **In the journal** — `started` has `plannedSeconds` near 3,600. Look for `appBackgrounded` and `deviceLocked` near the start, later `spanEntered` for `meditation`, `outro_chanting` and `outro`, then `completed`. Expect no unlock, gap or skip before completion and a `differenceSeconds` near zero.

### 2. Silent mode

Turn Silent mode on with the switch or Action button. Start the 8-minute sitting, lock for a minute, then unlock and return during instructions. Restore your previous setting afterwards.

- **On the phone** — Media stays audible, including Closing.
- **In the journal** — `deviceLocked` and `deviceUnlocked`, `appBackgrounded` and `appForegrounded` during playback, no `gapBegan`, then `completed` near plan. Note Silent mode separately.

For checks 3–6, iOS may withhold permission to resume automatically. Note whether you had to tap **Resume recording** during voice or bring the app forward during silence. If the sound only dipped and no interruption was delivered, mark the interruption check inconclusive.

### 3. Call during voice

Start the 8-minute sitting. Have someone call during Vipassana instructions. Answer for 30 seconds, hang up and listen for the next words.

- **On the phone** — The recording resumes where it paused. The finish moves later by the pause.
- **In the journal** — After `spanEntered` for `instructions`, an `interruption` gap opens and closes near the same media position. No forward `clockAdjusted` across the voice. The completion difference roughly matches the gap.

### 4. Call during silence

Start the 8-minute sitting. With over a minute of Meditation left, answer a 30-second call. Return to the app and compare the countdown.

- **On the phone** — Silent practice counted down during the call. Closing plays in full near its original time.
- **In the journal** — After `meditation`, an `interruption` gap and a `clockAdjusted` advance about the gap length, up to the start of `outro`. Check `completed` near plan.

### 5. Alarm

Set a one-time alarm for about two minutes into the 8-minute sitting. Dismiss it after it rings during instructions.

- **On the phone** — The interrupted voice resumes without losing words.
- **In the journal** — An `interruption` gap during `instructions`, similar positions at both ends, then the remaining steps and `completed`.

### 6. Siri

During Meditation in the 8-minute sitting, ask Siri for the time and dismiss it.

- **On the phone** — The countdown keeps falling. Closing plays in full.
- **In the journal** — Look for an `interruption` gap, a forward `clockAdjusted` inside `meditation`, then `outro` and `completed` near plan.

### 7. AirPods

Start the 8-minute sitting using AirPods in a private place. During instructions remove both and put them in the case. Confirm disconnection, then reconnect and select them again.

- **On the phone** — Playback continues on the speaker and is audible on AirPods again without tapping Resume.
- **In the journal** — Look for a promptly closed `routeLoss` gap if playback paused, or uninterrupted progress if it never paused. Check the following steps and `completed`. Record the routes you actually heard.

### 8. Lock Screen controls

Start the 8-minute sitting. Lock during instructions. Use Lock Screen Pause, wait 15 seconds, then Play. Try Pause once in Meditation.

- **On the phone** — The voice holds and resumes in place. Silent practice keeps counting.
- **In the journal** — A `pause` gap of about 15 s during the recording, no second pause gap during `meditation`, then `completed` about 15 s late.

### 9. Another app

Start the 12-minute sitting. Within 15 seconds switch to a quiet app for ten minutes. Return before Closing.

- **On the phone** — The session continues in the background and shows the correct remaining time on return.
- **In the journal** — `appBackgrounded` to `appForegrounded` spans about 600 elapsed seconds. Check the intervening step entries, no gaps and `completed` near plan.

### 10. Low Power Mode

Enable Low Power Mode, start the 8-minute sitting and lock through Closing. Restore the previous setting afterwards.

- **On the phone** — Audio returns after silence and finishes while locked.
- **In the journal** — `deviceLocked`, then `meditation`, `outro` and `completed` near plan with no gaps. Note Low Power Mode separately.

For the Focus checks, an already active Focus should stay in place (`kept`). Repeat from no active Focus to test switching.

### 11. Do Not Disturb through lock

With no Focus active, follow the [Daily Vipassana Focus Shortcut setup](do-not-disturb.md), enable **During sessions** and start the 8-minute sitting. Confirm Do Not Disturb turns on, then lock. After Closing, wait until at least nine minutes after the handoff before reopening the app.

- **On the phone** — Audio starts before the Shortcuts handoff. Check the Focus indicator on the still-locked screen. Do Not Disturb should expire by the rounded-up remaining minutes plus one minute from handoff.
- **In the journal** — `started`, possible background/foreground during handoff, `deviceLocked`, later `outro` and `completed` while locked. Record the observed Focus on/off times separately, before reopening can trigger cleanup.

### 12. End Do Not Disturb early

Start another 8-minute sitting with no Focus active and **During sessions** on. Verify Do Not Disturb is on. Tap **End session** during instructions and let Shortcuts return. Restore your preference.

- **On the phone** — Audio stops immediately and Do Not Disturb turns off without waiting for the deadline.
- **In the journal** — `started`, `spanEntered` for `instructions`, then `stopped` well before plan, with no `completed`. Record the Focus indicator and Shortcut outcome separately.

## Device results

Leave a check unverified until you have run it. Include the journal filename, timing difference and any intervention in the outcome. Repeat rows as needed.

| Check | Date | iOS version | Phone | Outcome and evidence |
|---|---|---|---|---|
| 1. Locked hour | | | | |
| 2. Silent mode | | | | |
| 3. Call during voice | | | | |
| 4. Call during silence | | | | |
| 5. Alarm | | | | |
| 6. Siri | | | | |
| 7. AirPods | | | | |
| 8. Lock Screen controls | | | | |
| 9. Another app | | | | |
| 10. Low Power Mode | | | | |
| 11. Do Not Disturb through lock | | | | |
| 12. End Do Not Disturb early | | | | |
