# SessionKit

`SessionPlayer` plays one resolved sitting as a single local audio item. The caller supplies steps in order and a directory of recordings. The iOS app must enable the audio background mode. Use Xcode 26 with Swift 6.2 and Swift 5 language mode. Deployment targets are iOS 17 and macOS 13.

## Calling the player

Keep the player and the observation token alive on the main actor. Read `snapshot` for the initial state. The observer receives subsequent changes, including the result of `start`, before the call returns. Cancel the token or release it to unsubscribe.

```swift
let player = SessionPlayer(resources: SessionResources(audioRoot: audioDirectory))
let token = player.addObserver { snapshot in render(snapshot) }
await player.start([
  SessionStep(id: "intro", label: "Opening chant",
              kind: .recording(path: "chanting/default-intro.mp3", fadeInSeconds: 15)),
  SessionStep(id: "practice", label: "Silent practice", kind: .silence(seconds: 1800))
])
```

The bridge strips the `/audio/` prefix. Paths are relative to `audioRoot`. Every recording must load before playback begins. A preparation error names the file. Starting again replaces the current sitting. `skip()` seeks to the next step or completes the last one. `pause()` holds a recording until `recover()`. It leaves silence running. `stop()` releases playback and returns to idle.

## Timing and ownership

`Timeline` uses the measured audio track lengths for boundaries, progress and seeks. `ComposedSession` owns the source assets and inserts real audio for every span, repeating the silent file as needed. Empty edits can drop a leading or trailing silence. `AVPlaybackDriver` plays the composition through one AVPlayerItem. Callbacks update observers and never have to start the next step.

The player sends the measured timeline, position, snapshot and ordered events to the Now Playing and journal sinks on the main actor. `SessionUpdate` includes a monotonic instant and a wall date so both consumers see the same point in time. Use a weak player reference for remote commands.

On iOS, a single serial queue orders activation and release of the shared audio session off the main thread. Start waits for activation before playing. Stop detaches the driver immediately and queues release behind any pending activation. Recovery only accepts a reply for the current gap, so a later interruption can cancel a resume even when the driver stays the same.

## Verification

From this directory run `swift test`. The scripted tests use a manual clock. Audio rendering runs in memory. Real playback tests use a muted rehearsal with short spans. The long composition test reads the repository's recordings when present. These checks do not verify lock or interruption behaviour on a phone.

```sh
xcrun swift-format lint --strict -r Package.swift Sources Tests
xcodebuild -scheme SessionKit -destination 'generic/platform=iOS' \
  IPHONEOS_DEPLOYMENT_TARGET=17.0 CODE_SIGNING_ALLOWED=NO build
```

## Reproducing the audio resources

Run from this directory with FFmpeg. The 600-second AAC contains only silence. Both MP3 test fixtures are short extracts from the repository. Only the AAC ships with the library.

```sh
audio=../../../cloudflare-app/public/audio
ffmpeg -i "$audio/anapana-instructions-10min.mp3" -t 600 -af volume=0 \
  -ac 1 -ar 44100 -c:a aac -map_metadata -1 Sources/SessionKit/Resources/silence.m4a
ffmpeg -i "$audio/gong.mp3" -t 17 -ac 1 -ar 44100 -c:a libmp3lame \
  -b:a 48k -map_metadata -1 Tests/SessionKitTests/Fixtures/mono.mp3
ffmpeg -ss 2 -i "$audio/chanting/default-intro.mp3" -t 2 -ac 2 -ar 44100 \
  -c:a libmp3lame -b:a 96k -map_metadata -1 Tests/SessionKitTests/Fixtures/stereo.mp3
```
