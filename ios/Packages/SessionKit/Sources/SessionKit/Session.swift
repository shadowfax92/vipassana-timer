import Foundation

/// One resolved plan entry. Recording paths are relative to the caller's audio root.
/// Only silence takes a planned duration. Media supplies its own exact length.
public struct SessionStep: Equatable, Sendable {
  public enum Kind: Equatable, Sendable {
    case recording(path: String, fadeInSeconds: TimeInterval = 0)
    case silence(seconds: TimeInterval)
  }

  public let id: String
  public let label: String
  public let kind: Kind

  public init(id: String, label: String, kind: Kind) {
    self.id = id
    self.label = label
    self.kind = kind
  }
}

public struct SessionResources: Sendable {
  public let audioRoot: URL
  public let rehearsal: Rehearsal?

  public init(audioRoot: URL, rehearsal: Rehearsal? = nil) {
    self.audioRoot = audioRoot
    self.rehearsal = rehearsal
  }
}

/// UI tests can mute playback independently of shortening the timeline.
/// A nil limit preserves every real media and silence duration.
public struct Rehearsal: Sendable {
  public let spanLimit: TimeInterval?
  public let muted: Bool

  public init(spanLimit: TimeInterval?, muted: Bool) {
    self.spanLimit = spanLimit
    self.muted = muted
  }
}

public enum JournalLocation: Sendable {
  case standard
  case folder(URL)
  case off
}

/// The bridge can encode this value directly for both live events and page reloads.
/// Sequence numbers increase across sessions so an old delivery cannot rewind the UI.
public struct SessionSnapshot: Equatable, Encodable, Sendable {
  public enum Status: String, Encodable, Sendable {
    case idle, active, complete, error
  }

  public enum Recovery: String, Encodable, Sendable {
    case resume, retry
  }

  public struct Progress: Equatable, Encodable, Sendable {
    public let current: TimeInterval
    public let duration: TimeInterval
    public let recovery: Recovery?

    static let zero = Progress(current: 0, duration: 0, recovery: nil)

    // The bridge distinguishes explicit nulls from absent keys.
    private enum Keys: CodingKey { case current, duration, recovery }

    public func encode(to encoder: Encoder) throws {
      var values = encoder.container(keyedBy: Keys.self)
      try values.encode(current, forKey: .current)
      try values.encode(duration, forKey: .duration)
      try values.encode(recovery, forKey: .recovery)
    }
  }

  public let seq: Int
  public let status: Status
  public let stepIndex: Int
  public let stepId: String?
  public let timeRemaining: Int
  public let progress: Progress
  public let errorMessage: String?

  private enum Keys: CodingKey {
    case seq, status, stepIndex, stepId, timeRemaining, progress, errorMessage
  }

  public func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: Keys.self)
    try values.encode(seq, forKey: .seq)
    try values.encode(status, forKey: .status)
    try values.encode(stepIndex, forKey: .stepIndex)
    try values.encode(stepId, forKey: .stepId)
    try values.encode(timeRemaining, forKey: .timeRemaining)
    try values.encode(progress, forKey: .progress)
    try values.encode(errorMessage, forKey: .errorMessage)
  }
}

/// Retain the token for the subscription's lifetime. Cancel or release it to unsubscribe.
@MainActor public final class ObservationToken {
  private var observer: ((SessionSnapshot) -> Void)?

  init(_ observer: @escaping (SessionSnapshot) -> Void) {
    self.observer = observer
  }

  public func cancel() {
    observer = nil
  }

  func deliver(_ snapshot: SessionSnapshot) {
    observer?(snapshot)
  }
}
