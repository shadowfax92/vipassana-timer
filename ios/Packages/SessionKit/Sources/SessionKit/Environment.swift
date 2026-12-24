import Foundation

#if os(iOS)
  import AVFAudio
  import UIKit
#endif

/// Session deadlines use elapsed time including sleep. Only the journal needs a date.
@MainActor protocol SessionClock {
  var now: ContinuousClock.Instant { get }
  var wallNow: Date { get }
}

struct SystemClock: SessionClock {
  var now: ContinuousClock.Instant { ContinuousClock.now }
  var wallNow: Date { Date() }
}

@MainActor protocol AudioSession {
  func activate() throws
  func deactivate()
}

/// The app enables the audio background mode. SessionKit owns the non-mixing
/// playback category only while a sitting has an item to play.
struct SystemAudioSession: AudioSession {
  func activate() throws {
    #if os(iOS)
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback)
      try session.setActive(true)
    #endif
  }

  func deactivate() {
    #if os(iOS)
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    #endif
  }
}

enum DeviceEvent {
  case becameActive, enteredBackground, locked, unlocked
}

@MainActor protocol DeviceEvents {
  func start(_ receive: @escaping (DeviceEvent) -> Void)
  func stop()
}

/// Only the iOS host has these lifecycle signals. Protected-data transitions
/// are the available lock/unlock signal on devices with a passcode.
final class SystemDeviceEvents: DeviceEvents {
  private var tokens: [NSObjectProtocol] = []

  func start(_ receive: @escaping (DeviceEvent) -> Void) {
    #if os(iOS)
      let notifications: [(Notification.Name, DeviceEvent)] = [
        (UIApplication.didBecomeActiveNotification, .becameActive),
        (UIApplication.didEnterBackgroundNotification, .enteredBackground),
        (UIApplication.protectedDataWillBecomeUnavailableNotification, .locked),
        (UIApplication.protectedDataDidBecomeAvailableNotification, .unlocked),
      ]
      for (name, event) in notifications {
        tokens.append(
          NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) {
            _ in receive(event)
          }
        )
      }
    #endif
  }

  func stop() {
    for token in tokens { NotificationCenter.default.removeObserver(token) }
    tokens.removeAll()
  }
}
