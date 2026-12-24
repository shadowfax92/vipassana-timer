# Do Not Disturb during a sitting

**Switching Do Not Disturb and its time limit have not been verified on an iPhone.** The simulator tests use a stand-in for Shortcuts. Use the two test buttons below to check the actual Shortcut on your phone before relying on it.

This option starts **Off**. iPhone doesn’t let Daily Vipassana switch a Focus directly. You create one Shortcut and choose whether to run it when a sitting starts. You can meditate without it. The bell appears only in the iPhone app.

Do Not Disturb leaves session audio alone. **Calls may still ring.** Check Settings → Focus → Do Not Disturb for allowed people, apps, repeated calls and time-sensitive notifications. Emergency Bypass can also let calls through. [Apple explains Focus exceptions here](https://support.apple.com/guide/iphone/allow-or-silence-notifications-for-a-focus-iph21d43af5b/ios).

## Create the Shortcut once

1. Tap the bell at the top left of Daily Vipassana. Leave **During sessions** set to **Off** while you set up and test.
2. Tap **Open Shortcuts**, then **+** to make a new shortcut. Name it exactly **Daily Vipassana Focus**. The app can check whether Shortcuts opens, but only running the Shortcut can confirm the name and actions.
3. Use **Shortcut Input** as text. In the first **If** action, select the Shortcut Input variable and choose Text as its type. Use that same input as the number of minutes in **Adjust Date**. The app passes either the word `off` or a whole number as text.
4. Add the actions below. Indentation shows which branch each action belongs to. Use **Do Not Disturb** specifically for both **Set Focus** actions. Each **Stop and Output** returns just the word shown, without quotation marks. If needed, put the word in a **Text** action and use its output.
5. Save the Shortcut and return to the bell sheet. Action names and variable pickers may differ by iOS version.

```text
If Shortcut Input is "off"
    Set Focus: Turn Do Not Disturb Off
    Stop and Output "off"
Otherwise
    Get Current Focus
    If Current Focus has any value
        Stop and Output "kept"
    Otherwise
        Adjust Date: Add Shortcut Input minutes to Current Date
        Set Focus: Turn Do Not Disturb On until Adjusted Date
        Stop and Output "on"
    End If
End If
```

Keep **Get Current Focus** and the **kept** branch in place. They protect an existing Focus, including Do Not Disturb itself. Avoid running the `off` branch by hand. It always turns Do Not Disturb off.

## Try it before enabling it

- When no Focus is active, tap **Test: on for 1 minute**. Allow the Shortcut to finish and check both the bell sheet and Control Center. Within the minute, tap **Test: off** and check again. Both tests work with **During sessions** set to **Off**.
- Repeat the one-minute test and let it expire on its own. Check the Focus indicator before returning to the app. If it stays on, check the **until Adjusted Date** action and switch it off yourself in Control Center if necessary.
- With a Focus already active, try the on test again. Expect `kept`. The app skips the off action unless this one-minute test turned Do Not Disturb on and the minute hasn’t passed.
- Once satisfied, set **During sessions** to **On**. The change saves immediately on this phone. A crossed-out bell means automatic requests are enabled. The bell and dated report don’t show the phone’s live Focus.

## What happens during a session

Playback starts first. Shortcuts then comes to the front briefly, usually for a second or two, and returns to Daily Vipassana. The requested time is the remaining session length rounded up to whole minutes, plus one minute. For example, a 30-minute sitting requests 31 minutes. A failed or cancelled request never stops the sitting. If the phone locks before playback starts, the app skips the handoff.

- **Locked at the end** — The Shortcut’s timer is what should end Do Not Disturb. The app can’t open Shortcuts while locked. If playback completes, stops or fails before the limit, the app requests `off` once when active again and no sitting is running. The same rule applies after relaunch.
- **Skip or end early** — Shortcuts may open again to switch Do Not Disturb off. If the app stays in the background, the original timer remains in effect.
- **Pause or interruption** — The timer doesn’t extend. Do Not Disturb may end while the session continues.
- **Change your mind** — Turning **During sessions** off cancels future automatic requests, including cleanup. The time limit already set by Shortcuts still applies. Check Control Center to change it sooner.

The app remembers permission to request `off` only after a matching `on` reply. That permission expires at the original limit measured from dispatch, even if iOS ignores the timer. A new sitting invalidates an old request. If a reply is missing, late or uncertain, check Control Center. The app won’t retry an unconfirmed off request. It cannot tell if you manually replace Do Not Disturb with another Do Not Disturb interval during the timer. Turn **During sessions** off before doing that.

## Read the last result

| Result in the sheet | What to do |
| --- | --- |
| Waiting for Shortcuts | Let it finish and return to Daily Vipassana. |
| Turned on (`on`) | The Shortcut reported a timed switch. Verify the first run in Control Center. |
| Already on (`kept`) | Your existing Focus stays in place. No off request follows. |
| Turned off (`off`) | The Shortcut confirmed the switch. |
| Cancelled | Try the test again when ready. |
| Shortcut failed | Check the reported error, exact name, actions and permissions. |
| Unexpected reply | Check the three **Stop and Output** words and their branches. |
| Ignored a reply | The reply belonged to another request. Only the matching reply can count. |
| No reply | Check Control Center. Return through the Shortcut, without manually switching apps. Replies time out after a minute or shortly after returning without an answer. |
| Can’t open Shortcuts | Install Apple’s Shortcuts app and try again. Automatic requests stay off. |
| App wasn’t active | Check Control Center. Keep the app open until Shortcuts starts next time. |
| Time limit passed or nothing to switch off | The app left Focus alone. For an off test, first get `on` from a fresh one-minute test. |
| Session in progress or rehearsal | Finish the sitting and use a normal app launch to try the buttons. |

Apple documents [running a Shortcut by URL](https://support.apple.com/guide/shortcuts/run-a-shortcut-from-a-url-apd624386f42/ios) and [returning its result](https://support.apple.com/guide/shortcuts/use-x-callback-url-apdcd7f20a6f/ios). The app sends the Shortcut name, text input and one-use return URLs. It sends no session plan or audio. Setup is manual. Sharing a ready-made Shortcut by iCloud link would require the owner’s account.

## Other options

You can set a timed Focus manually in Control Center. A personal Shortcuts automation on app open and close is another option, but opening the app is different from starting a sitting. An app-based Focus schedule may end on screen lock. Neither approach has been verified for a locked sitting. Starting a sitting from Shortcuts could avoid the visible handoff, but would need a new App Intent and a different start flow.

## First iPhone run

Record the iPhone model, iOS version and date. Include actual Focus changes observed separately from the reported result. For longer checks use the [device verification guide](device-verification.md).

| Check | Date, model and iOS | Focus before | Reported result | Observed on and off times | Notes |
| --- | --- | --- | --- | --- | --- |
| One minute, then Test off | | | | | |
| One minute, let it expire | | | | | |
| Existing Focus stays on | | | | | |
| Complete a sitting while locked | | | | | |
| End a sitting early | | | | | |
