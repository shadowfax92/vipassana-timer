import CoreMedia
import XCTest

@testable import SessionKit

final class TimelineTests: XCTestCase {
  func testEveryBoundaryBelongsToTheLaterSpan() throws {
    let length = CMTime(value: 111_111, timescale: 44_100)
    let plan = try Timeline(
      steps: [silence(1.5), recording(), silence(3)],
      recordingDurations: ["mono.mp3": length]
    )
    XCTAssertEqual(plan.duration, seconds(4.5) + length)
    let first = plan.snapshot(at: .zero, seq: 1)
    XCTAssertEqual(first.timeRemaining, 2)
    XCTAssertEqual(first.progress, .zero)
    XCTAssertEqual(plan.snapshot(at: seconds(0.5), seq: 2).timeRemaining, 1)

    let middle = plan.snapshot(at: seconds(1.5), seq: 3)
    XCTAssertEqual(middle.stepIndex, 1)
    XCTAssertEqual(middle.stepId, "mono.mp3")
    XCTAssertEqual(middle.timeRemaining, 0)
    XCTAssertEqual(middle.progress.current, 0)
    XCTAssertEqual(middle.progress.duration, length.seconds)
    let boundary = seconds(1.5) + length
    XCTAssertEqual(plan.index(at: boundary - CMTime(value: 1, timescale: 44_100)), 1)
    let last = plan.snapshot(at: boundary, seq: 4)
    XCTAssertEqual(last.stepIndex, 2)
    XCTAssertEqual(last.timeRemaining, 3)
    XCTAssertEqual(last.progress, .zero)
    XCTAssertEqual(plan.snapshot(at: plan.duration, seq: 5).timeRemaining, 0)
  }

  func testOneRecordingAndOneSilence() throws {
    let plan = try Timeline(steps: [recording()], recordingDurations: ["mono.mp3": seconds(22)])
    XCTAssertEqual(plan.spans.first?.start, .zero)
    XCTAssertEqual(plan.snapshot(at: seconds(5.75), seq: 1).progress.current, 5.75)
    XCTAssertEqual(plan.snapshot(at: seconds(25), seq: 2).progress.current, 22)
    let quiet = try Timeline(steps: [silence(60)], recordingDurations: [:])
    XCTAssertEqual(quiet.snapshot(at: seconds(59.9), seq: 1).timeRemaining, 1)
  }

  func testRehearsalNeverExceedsRequestedLimitAndKeepsShortSteps() throws {
    let limit = 1.234575
    let plan = try Timeline(
      steps: [recording(), silence(300), silence(0.5)],
      recordingDurations: ["mono.mp3": seconds(30)], spanLimit: limit
    )
    XCTAssertTrue(plan.spans.allSatisfy { $0.duration.seconds <= limit })
    XCTAssertEqual(plan.spans.last?.duration.seconds, 0.5)
  }

  func testRejectsUnplayableDurations() {
    XCTAssertThrowsError(try Timeline(steps: [], recordingDurations: [:]))
    for value in [0, -1, .nan, .infinity] as [Double] {
      XCTAssertThrowsError(try Timeline(steps: [silence(value)], recordingDurations: [:]))
      XCTAssertThrowsError(
        try Timeline(steps: [silence(5)], recordingDurations: [:], spanLimit: value)
      )
    }
    XCTAssertThrowsError(
      try Timeline(steps: [recording()], recordingDurations: ["mono.mp3": .zero])
    )
  }
}
