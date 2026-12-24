import CoreMedia
import Foundation

/// A single stopped interval has one journal reason, even across repeated
/// attempts to recover. Only a silent span can spend time while stopped.
struct PlaybackGap {
  /// Foreground recovery may be denied while the call is still in progress.
  /// Keep the end notification independent of the current player operation.
  enum Interruption {
    // Playback was already paused or awaiting Retry. An end notification
    // alone must not override that decision, and Skip must respect the call.
    case held
    case awaitingEnd
    // A positive hint overtook an attempt. Let it finish before spending
    // the hint on a single additional attempt if that one fails.
    case resumeOnFailure
  }

  enum Phase {
    case waitingForReturn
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
  var interruption: Interruption?

  init(
    _ reason: GapReason, phase: Phase, position: CMTime, span: Timeline.Span,
    since: ContinuousClock.Instant
  ) {
    self.reason = reason
    self.phase = phase
    if case .waitingForReturn = phase { interruption = .awaitingEnd }
    self.position = position
    end = span.end
    if case .silence = span.step.kind {
      deadline = since.advanced(by: .seconds((span.end - position).seconds))
    } else {
      deadline = nil
    }
  }

  var isSilence: Bool { deadline != nil }

  var recovering: Bool {
    switch phase {
    case .activating, .rebuilding: return true
    default: return false
    }
  }

  // Skip starts a fresh deadline for the new span. Preserve an in-flight
  // recovery, otherwise wait for the call even if the old span was paused.
  func skipping(to span: Timeline.Span, at now: ContinuousClock.Instant) -> PlaybackGap {
    var next = PlaybackGap(reason, phase: phase, position: span.start, span: span, since: now)
    next.interruption = interruption
    if !recovering, interruption != nil {
      next.interruption = .awaitingEnd
      next.phase = .waitingForReturn
    }
    return next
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
