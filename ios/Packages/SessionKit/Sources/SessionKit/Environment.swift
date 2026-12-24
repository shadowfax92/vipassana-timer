import Foundation

#if os(iOS)
  import UIKit
#endif

/// Session deadlines use elapsed time including sleep. Only the journal needs a date.
@MainActor protocol SessionClock {
  var now: ContinuousClock.Instant { get }
  var wallNow: Date { get }
  func start(_ pulse: @escaping () -> Void)
  func stop()
}

final class SystemClock: SessionClock {
  var now: ContinuousClock.Instant { ContinuousClock.now }
  var wallNow: Date { Date() }
  private var task: Task<Void, Never>?

  // Media time observers stop when playback stops. This independent wakeup
  // only samples the clocks. Late or coalesced ticks never extend a deadline.
  func start(_ pulse: @escaping () -> Void) {
    task = Task {
      while !Task.isCancelled {
        do {
          try await Task.sleep(for: .milliseconds(250))
        } catch { return }
        if !Task.isCancelled { pulse() }
      }
    }
  }

  func stop() {
    task?.cancel()
    task = nil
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
