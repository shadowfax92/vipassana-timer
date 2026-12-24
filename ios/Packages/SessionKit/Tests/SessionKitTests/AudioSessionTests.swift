#if os(iOS)
  import AVFAudio
  import XCTest

  @testable import SessionKit

  /// Post real SDK keys into a private center. No session activation, device
  /// route changes or fake interruptions reach the rest of the simulator.
  @MainActor final class AudioSessionTests: XCTestCase {
    func testNotificationTranslationAndRemoval() async {
      let center = NotificationCenter()
      let adapter = SystemAudioSession(continueOnRouteLoss: true, center: center)
      var events: [AudioSessionEvent] = []
      adapter.start { events.append($0) }

      func interrupt(
        _ type: AVAudioSession.InterruptionType, reason: AVAudioSession.InterruptionReason? = nil,
        resume: Bool = false
      ) {
        var info = [AVAudioSessionInterruptionTypeKey: NSNumber(value: type.rawValue)]
        if let reason {
          info[AVAudioSessionInterruptionReasonKey] = NSNumber(value: reason.rawValue)
        }
        if resume {
          info[AVAudioSessionInterruptionOptionKey] = NSNumber(
            value: AVAudioSession.InterruptionOptions.shouldResume.rawValue)
        }
        center.post(name: AVAudioSession.interruptionNotification, object: nil, userInfo: info)
      }
      func route(_ reason: AVAudioSession.RouteChangeReason) {
        center.post(
          name: AVAudioSession.routeChangeNotification, object: nil,
          userInfo: [AVAudioSessionRouteChangeReasonKey: NSNumber(value: reason.rawValue)])
      }
      center.post(name: AVAudioSession.interruptionNotification, object: nil)
      interrupt(.began)
      interrupt(.ended, resume: true)
      interrupt(.began)
      interrupt(.ended)
      route(.newDeviceAvailable)
      route(.categoryChange)
      route(.oldDeviceUnavailable)
      interrupt(.began, reason: .routeDisconnected)
      center.post(name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
      adapter.stop()
      interrupt(.began)
      route(.oldDeviceUnavailable)
      center.post(name: AVAudioSession.mediaServicesWereResetNotification, object: nil)

      // The adapter delivers on the main queue even for off-thread senders.
      let drained = expectation(description: "Queued events delivered")
      DispatchQueue.main.async { drained.fulfill() }
      await fulfillment(of: [drained], timeout: 2)
      XCTAssertEqual(
        events,
        [
          .interruptionBegan, .interruptionEnded(shouldResume: true),
          .interruptionBegan, .interruptionEnded(shouldResume: false),
          .routeLost, .routeLost, .mediaServicesReset,
        ])
    }
  }
#endif
