import CoreMedia
import Foundation

enum GapReason: String {
  case pause, interruption, routeLoss, mediaServicesReset, stall
}

/// Ordered facts for the journal and Now Playing. A single snapshot may both
/// close a gap and enter a new span. A regular progress tick has no events.
enum SessionEvent: Equatable {
  case started
  case spanEntered(index: Int)
  case gapBegan(reason: GapReason, detectionDelay: Duration = .zero)
  case gapEnded(reason: GapReason)
  case clockAdjusted(from: TimeInterval, to: TimeInterval)
  case skipped(index: Int)
  case stopped
  case completed
  case failed(String)
  case deviceLocked, deviceUnlocked, appBackgrounded, appForegrounded
}

/// Both sinks see the same timestamps, measured plan and whole-session position.
/// A failure before preparation finishes has no timeline.
struct SessionUpdate {
  let events: [SessionEvent]
  let snapshot: SessionSnapshot
  let timeline: Timeline?
  let position: CMTime
  let now: ContinuousClock.Instant
  let wallNow: Date
}

/// Sinks receive a transition before the player queues it for UI observers.
/// Calling back into the player synchronously here would deliver later snapshots
/// first. Issue commands only from later events and keep the player reference weak.
@MainActor protocol SessionSink: AnyObject {
  func receive(_ update: SessionUpdate, from player: SessionPlayer)
}
