import CoreMedia
import Foundation

@testable import SessionKit

func recording(_ path: String = "mono.mp3", fade: TimeInterval = 0) -> SessionStep {
  SessionStep(id: path, label: "Recording", kind: .recording(path: path, fadeInSeconds: fade))
}

func silence(_ seconds: TimeInterval) -> SessionStep {
  SessionStep(id: "practice", label: "Silent practice", kind: .silence(seconds: seconds))
}

func seconds(_ value: TimeInterval) -> CMTime {
  CMTime(seconds: value, preferredTimescale: 44_100)
}

/// Tests control media position separately from the two clocks. No audio device,
/// timer or scheduled callback participates in a scripted transition.
@MainActor final class ScriptedDriver: PlaybackDriver {
  var onEvent: ((PlaybackEvent) -> Void)?
  var position = CMTime.zero
  var durations = ["mono.mp3": seconds(5.25), "stereo.mp3": seconds(2)]
  var preparing: (() async -> Void)?
  private(set) var isPlaying = false
  private(set) var playCount = 0
  private(set) var seeks: [CMTime] = []
  private(set) var stopped = false

  func prepare(_ steps: [SessionStep], resources: SessionResources) async throws -> Timeline {
    await preparing?()
    return try Timeline(
      steps: steps, recordingDurations: durations, spanLimit: resources.rehearsal?.spanLimit
    )
  }

  func play() {
    playCount += 1
    isPlaying = true
  }

  func pause() { isPlaying = false }

  func seek(to position: CMTime) {
    self.position = position
    seeks.append(position)
  }

  func stop() {
    stopped = true
    isPlaying = false
    onEvent = nil
  }

  func tick(_ time: TimeInterval) {
    position = seconds(time)
    onEvent?(.positionChanged)
  }
}

@MainActor final class FakeAudioSession: AudioSession {
  var activationError: Error?
  private(set) var activations = 0
  private(set) var deactivations = 0

  func activate() throws {
    if let activationError { throw activationError }
    activations += 1
  }

  func deactivate() { deactivations += 1 }
}

@MainActor final class FakeDeviceEvents: DeviceEvents {
  private(set) var receive: ((DeviceEvent) -> Void)?
  func start(_ receive: @escaping (DeviceEvent) -> Void) { self.receive = receive }
  func stop() { receive = nil }
}

@MainActor final class ManualClock: SessionClock {
  var now = ContinuousClock.now
  var wallNow = Date(timeIntervalSince1970: 1000)

  func advance(_ seconds: TimeInterval) {
    now = now.advanced(by: .seconds(seconds))
    wallNow.addTimeInterval(seconds)
  }
}

@MainActor final class RecordingSink: SessionSink {
  var updates: [SessionUpdate] = []
  var events: [SessionEvent] { updates.flatMap(\.events) }

  func receive(_ update: SessionUpdate, from player: SessionPlayer) {
    updates.append(update)
  }
}

@MainActor final class Harness {
  let audio = FakeAudioSession()
  let device = FakeDeviceEvents()
  let clock = ManualClock()
  let sink = RecordingSink()
  let driver = ScriptedDriver()
  let replacement = ScriptedDriver()

  func player(extraSinks: [SessionSink] = []) -> SessionPlayer {
    var drivers = [driver, replacement]
    return SessionPlayer(
      resources: SessionResources(audioRoot: Bundle.module.bundleURL),
      makeDriver: { drivers.removeFirst() }, audioSession: audio, clock: clock,
      deviceEvents: device, sinks: [sink] + extraSinks
    )
  }
}
