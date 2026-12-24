import CoreMedia
import Foundation

/// A single stopped interval has one journal reason, even across repeated
/// attempts to recover. Only a silent span can spend time while stopped.
struct PlaybackGap {
  enum Phase {
    case interrupted
    // A fallback button can coexist with a pending system resume hint.
    // The gap may originally have been a pause, stall or route change.
    case interruptedWithResume
    case probing(since: ContinuousClock.Instant)
    case rebuilding
    case activating(UUID)
    case offered(SessionSnapshot.Recovery)
  }

  let reason: GapReason
  let position: CMTime
  private let deadline: ContinuousClock.Instant?
  private let end: CMTime
  var phase: Phase

  init(
    _ reason: GapReason, phase: Phase, position: CMTime, span: Timeline.Span,
    since: ContinuousClock.Instant
  ) {
    self.reason = reason
    self.phase = phase
    self.position = position
    end = span.end
    if case .silence = span.step.kind {
      deadline = since.advanced(by: .seconds((span.end - position).seconds))
    } else {
      deadline = nil
    }
  }

  var isSilence: Bool { deadline != nil }

  var interrupted: Bool {
    switch phase {
    case .interrupted, .interruptedWithResume: return true
    default: return false
    }
  }

  var probing: Bool {
    if case .probing = phase { return true }
    return false
  }

  var activation: UUID? {
    if case .activating(let id) = phase { return id }
    return nil
  }

  var recovery: SessionSnapshot.Recovery? {
    if case .interruptedWithResume = phase { return .resume }
    if case .offered(let action) = phase { return action }
    return nil
  }

  func remaining(at now: ContinuousClock.Instant) -> CMTime? {
    guard let deadline else { return nil }
    guard now < deadline else { return .zero }
    let seconds = now.duration(to: deadline) / .seconds(1)
    return min(end - position, CMTime(seconds: seconds, preferredTimescale: 44_100))
  }

  // Clamp at the boundary, even if the entire next recording would have
  // elapsed. Its first sample still belongs to the sitter.
  func target(at now: ContinuousClock.Instant) -> CMTime {
    guard let remaining = remaining(at: now) else { return position }
    return end - remaining
  }
}
