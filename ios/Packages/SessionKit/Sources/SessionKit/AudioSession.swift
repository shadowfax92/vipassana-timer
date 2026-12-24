import Foundation

#if os(iOS)
  import AVFAudio
#endif

enum AudioSessionEvent: Equatable, Sendable {
  case interruptionBegan
  case interruptionEnded(shouldResume: Bool)
  case routeLost
  case mediaServicesReset
}

/// Reply once on the main actor, including when Stop overtakes an activation.
typealias ActivationReply = @MainActor @Sendable (Result<Void, Error>) -> Void

@MainActor protocol AudioSession {
  func start(_ receive: @escaping (AudioSessionEvent) -> Void)
  func activate(_ reply: @escaping ActivationReply)
  func deactivate()
  func stop()
}

/// One subscription spans the sitting, including any replacement players.
/// All iOS 26 notification names and payloads stay here. macOS needs neither
/// AVAudioSession nor a substitute source of lifecycle events.
final class SystemAudioSession: AudioSession {
  private var tokens: [NSObjectProtocol] = []
  private let center: NotificationCenter
  private let continueOnRouteLoss: Bool

  init(continueOnRouteLoss: Bool, center: NotificationCenter = .default) {
    self.center = center
    self.continueOnRouteLoss = continueOnRouteLoss
  }

  func start(_ receive: @escaping (AudioSessionEvent) -> Void) {
    #if os(iOS)
      let names = [
        AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
        AVAudioSession.mediaServicesWereResetNotification,
      ]
      for name in names {
        tokens.append(
          center.addObserver(forName: name, object: nil, queue: nil) { note in
            // Route changes can arrive on an audio thread. Copy only the
            // value and let AVPlayer finish responding before checking its rate.
            guard let event = Self.event(for: note) else { return }
            DispatchQueue.main.async { receive(event) }
          }
        )
      }
    #endif
  }

  #if os(iOS)
    private nonisolated static func event(for note: Notification) -> AudioSessionEvent? {
      switch note.name {
      case AVAudioSession.interruptionNotification:
        guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw)
        else { return nil }
        switch type {
        case .began:
          // A disconnect can also reach a Now Playing app as an interruption.
          // Keep both signals on the same path, distinct from a phone call.
          if let reason = note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt,
            AVAudioSession.InterruptionReason(rawValue: reason) == .routeDisconnected
          {
            return .routeLost
          }
          return .interruptionBegan
        case .ended:
          let flags = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
          let options = AVAudioSession.InterruptionOptions(rawValue: flags)
          return .interruptionEnded(shouldResume: options.contains(.shouldResume))
        @unknown default: return nil
        }
      case AVAudioSession.routeChangeNotification:
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
          AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable
        else { return nil }
        return .routeLost
      case AVAudioSession.mediaServicesWereResetNotification: return .mediaServicesReset
      default: return nil
      }
    }
  #endif

  #if os(iOS)
    // AVAudioSession is process-wide. Serialize its blocking calls off the UI
    // thread so Stop cannot release the session after a newer Start acquires it.
    private static let operations = DispatchQueue(
      label: "app.daily-vipassana.audio-session", qos: .userInitiated)
  #endif

  func activate(_ reply: @escaping ActivationReply) {
    #if os(iOS)
      Self.operations.async { [continueOnRouteLoss] in
        let result = Result {
          // A media reset can lose the category along with the player.
          let session = AVAudioSession.sharedInstance()
          try session.setCategory(.playback)
          // The route-loss handler also covers devices ignoring this preference.
          try? session.setPrefersInterruptionOnRouteDisconnect(!continueOnRouteLoss)
          try session.setActive(true)
        }
        DispatchQueue.main.async { reply(result) }
      }
    #else
      reply(.success(()))
    #endif
  }

  func deactivate() {
    #if os(iOS)
      Self.operations.async {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      }
    #endif
  }

  func stop() {
    for token in tokens { center.removeObserver(token) }
    tokens.removeAll()
  }
}
