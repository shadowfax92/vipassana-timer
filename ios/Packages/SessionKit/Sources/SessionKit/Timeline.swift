import CoreMedia
import Foundation

enum PlanError: LocalizedError {
  case invalidPlan
  case unreadable(String)

  var errorDescription: String? {
    switch self {
    case .invalidPlan: return "The session has no playable timeline."
    case .unreadable(let path): return "Could not read audio file \(path)."
    }
  }
}

/// One source of boundary times for composition edits, exact seeks and UI state.
/// Keeping the track's rational time avoids rounding across a boundary on a skip.
struct Timeline {
  struct Span {
    let step: SessionStep
    let start: CMTime
    let duration: CMTime
    var end: CMTime { start + duration }
  }

  let spans: [Span]
  let duration: CMTime

  init(steps: [SessionStep], recordingDurations: [String: CMTime], spanLimit: TimeInterval? = nil)
    throws
  {
    guard !steps.isEmpty else { throw PlanError.invalidPlan }
    // A cap between two sample boundaries must round down, even if the
    // nearest sample would put a rehearsal over its requested length.
    let limit = try spanLimit.map { seconds in
      let time = try Self.time(seconds)
      let cap = time.seconds > seconds ? time - CMTime(value: 1, timescale: time.timescale) : time
      guard cap > .zero else { throw PlanError.invalidPlan }
      return cap
    }
    var spans: [Span] = []
    var cursor = CMTime.zero
    for step in steps {
      let length: CMTime
      switch step.kind {
      case .recording(let path, let fade):
        guard let measured = recordingDurations[path], measured.isNumeric, measured > .zero
        else { throw PlanError.unreadable(path) }
        guard fade.isFinite, fade >= 0 else { throw PlanError.invalidPlan }
        length = measured
      case .silence(let seconds):
        length = try Self.time(seconds)
      }
      let duration = min(length, limit ?? length)
      spans.append(Span(step: step, start: cursor, duration: duration))
      cursor = cursor + duration
      guard cursor.isNumeric else { throw PlanError.invalidPlan }
    }
    self.spans = spans
    self.duration = cursor
  }

  private static func time(_ seconds: TimeInterval) throws -> CMTime {
    guard seconds.isFinite, seconds > 0 else { throw PlanError.invalidPlan }
    let time = CMTime(seconds: seconds, preferredTimescale: 44_100)
    guard time.isNumeric, time > .zero else { throw PlanError.invalidPlan }
    return time
  }

  // Spans own [start, end). Keep the last one until the driver reports end-of-item.
  func index(at position: CMTime) -> Int {
    spans.lastIndex { $0.start <= position } ?? 0
  }

  func snapshot(
    at position: CMTime, seq: Int, recovery: SessionSnapshot.Recovery? = nil,
    silenceRemaining: CMTime? = nil
  )
    -> SessionSnapshot
  {
    let index = index(at: position)
    let span = spans[index]
    let elapsed = min(max(position - span.start, .zero), span.duration)
    let remaining: Int
    let progress: SessionSnapshot.Progress
    switch span.step.kind {
    case .silence:
      // Pin the current step even after its deadline. The following recording
      // only becomes current once the gap closes and playback can resume.
      remaining = Int(ceil((silenceRemaining ?? (span.duration - elapsed)).seconds))
      progress = .init(current: 0, duration: 0, recovery: recovery)
    case .recording:
      remaining = 0
      progress = .init(
        current: elapsed.seconds, duration: span.duration.seconds, recovery: recovery)
    }
    return SessionSnapshot(
      seq: seq, status: .active, stepIndex: index, stepId: span.step.id,
      timeRemaining: remaining, progress: progress, errorMessage: nil
    )
  }
}
