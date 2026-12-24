import AVFoundation
import XCTest

@testable import SessionKit

/// Exercise the actual AVPlayer ordering used on retry. An empty player
/// accepts a seek call but cannot restore the saved media position.
@MainActor final class RecoveryPlaybackTests: XCTestCase {
  func testFreshMutedPlayerSeeksBeforeFirstPlay() async throws {
    let av = AVPlayer()
    let driver = AVPlaybackDriver(player: av)
    defer { driver.stop() }
    let root = Bundle.module.resourceURL!.appendingPathComponent("Fixtures")
    let resources = SessionResources(audioRoot: root, rehearsal: .init(spanLimit: 4, muted: true))
    let plan = try await driver.prepare([silence(60), recording()], resources: resources)
    guard av.isMuted else { return XCTFail("Rehearsal must be silent before attaching the item") }
    XCTAssertNil(av.currentItem)
    let target = plan.spans[1].start + seconds(1)
    let playing = expectation(description: "Restored recording is advancing")
    driver.onEvent = { event in
      switch event {
      case .positionChanged:
        if av.rate > 0 {
          XCTAssertGreaterThanOrEqual(av.currentTime(), target)
          if av.currentTime() > target {
            driver.onEvent = nil
            playing.fulfill()
          }
        }
      case .ended, .failed:
        XCTFail("Restored item did not advance")
        playing.fulfill()
      }
    }
    driver.seek(to: target)
    driver.play()
    await fulfillment(of: [playing], timeout: 3)
    XCTAssertTrue(av.isMuted)
    XCTAssertGreaterThan(driver.position, target)
  }
}
