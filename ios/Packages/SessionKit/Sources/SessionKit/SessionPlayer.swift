import CoreMedia
import Foundation

/// Owns a single sitting. Media time drives all step state. Commands, device
/// events and driver callbacks meet on the main actor before reaching the UI.
@MainActor public final class SessionPlayer {
  public private(set) var snapshot = SessionSnapshot(
    seq: 0, status: .idle, stepIndex: 0, stepId: nil,
    timeRemaining: 0, progress: .zero, errorMessage: nil
  )

  private let resources: SessionResources
  private let makeDriver: () -> PlaybackDriver
  private let audioSession: AudioSession
  private let clock: SessionClock
  private let deviceEvents: DeviceEvents
  private let sinks: [SessionSink]

  private var driver: PlaybackDriver?
  private var timeline: Timeline?
  private struct Subscription {
    weak var token: ObservationToken?
  }
  private var subscriptions: [Subscription] = []
  private var deliveries: [SessionSnapshot] = []

  public convenience init(resources: SessionResources, journal: JournalLocation = .standard) {
    self.init(
      resources: resources, makeDriver: { AVPlaybackDriver() },
      audioSession: SystemAudioSession(), clock: SystemClock(),
      deviceEvents: SystemDeviceEvents(),
      sinks: [NowPlayingSink(), JournalSink(location: journal)]
    )
  }

  init(
    resources: SessionResources, makeDriver: @escaping () -> PlaybackDriver,
    audioSession: AudioSession, clock: SessionClock, deviceEvents: DeviceEvents,
    sinks: [SessionSink]
  ) {
    self.resources = resources
    self.makeDriver = makeDriver
    self.audioSession = audioSession
    self.clock = clock
    self.deviceEvents = deviceEvents
    self.sinks = sinks
  }

  isolated deinit {
    tearDown()
  }

  public func start(_ steps: [SessionStep]) async {
    if driver != nil { stop() }
    let attempt = makeDriver()
    driver = attempt
    do {
      // Stop or another Start can take ownership during any asset load.
      // Only this exact attempt may activate audio or publish its outcome.
      let plan = try await attempt.prepare(steps, resources: resources)
      guard driver === attempt else { return }
      try Task.checkCancellation()
      try audioSession.activate()
      timeline = plan
      attempt.onEvent = { [weak self, weak attempt] event in
        guard let self, let attempt, self.driver === attempt else { return }
        self.handle(event)
      }
      deviceEvents.start { [weak self, weak attempt] event in
        guard let self, let attempt, self.driver === attempt else { return }
        self.handle(event)
      }
      attempt.play()
      update(at: .zero, events: [.started, .spanEntered(index: 0)])
    } catch {
      guard driver === attempt else { return }
      if Task.isCancelled {
        stop()
      } else {
        fail(error.localizedDescription)
      }
    }
  }

  public func skip() {
    guard let driver, let timeline else { return }
    let position = driver.position
    let index = timeline.index(at: position)
    var events = enteredSpans(through: index)
    if snapshot.progress.recovery == .resume { events.append(.gapEnded(reason: .pause)) }
    events.append(.skipped(index: index))
    guard index + 1 < timeline.spans.count else {
      finish(.complete, events: events + [.completed], at: position)
      return
    }
    let target = timeline.spans[index + 1].start
    driver.seek(to: target)
    driver.play()
    update(at: target, events: events + [.spanEntered(index: index + 1)])
  }

  public func stop() {
    guard driver != nil || snapshot.status != .idle else { return }
    finish(.idle, events: timeline == nil ? [] : [.stopped], at: driver?.position ?? .zero)
  }

  public func pause() {
    guard let driver, let timeline, snapshot.progress.recovery == nil else { return }
    let position = driver.position
    let index = timeline.index(at: position)
    guard case .recording = timeline.spans[index].step.kind else { return }
    driver.pause()
    update(
      at: position, recovery: .resume,
      events: enteredSpans(through: index) + [.gapBegan(reason: .pause)]
    )
  }

  public func recover() {
    guard let driver, snapshot.progress.recovery == .resume else { return }
    let position = driver.position
    driver.play()
    update(at: position, events: [.gapEnded(reason: .pause)])
  }

  public func addObserver(_ observer: @escaping (SessionSnapshot) -> Void) -> ObservationToken {
    let token = ObservationToken(observer)
    subscriptions.removeAll { $0.token == nil }
    subscriptions.append(Subscription(token: token))
    return token
  }

  private func handle(_ event: PlaybackEvent) {
    guard let driver, let timeline else { return }
    switch event {
    case .positionChanged:
      guard snapshot.progress.recovery == nil else { return }
      let position = driver.position
      update(at: position, events: enteredSpans(through: timeline.index(at: position)))
    case .ended:
      let events = enteredSpans(through: timeline.spans.count - 1)
      finish(.complete, events: events + [.completed], at: timeline.duration)
    case .failed(let message):
      fail(message)
    }
  }

  private func handle(_ event: DeviceEvent) {
    guard let driver, let timeline else { return }
    let fact: SessionEvent
    switch event {
    case .becameActive: fact = .appForegrounded
    case .enteredBackground: fact = .appBackgrounded
    case .locked: fact = .deviceLocked
    case .unlocked: fact = .deviceUnlocked
    }
    let position = driver.position
    update(
      at: position, recovery: snapshot.progress.recovery,
      events: enteredSpans(through: timeline.index(at: position)) + [fact]
    )
  }

  // A delayed UI callback can span multiple short steps. Report every entry
  // in order without trying to replay media that has already advanced.
  private func enteredSpans(through index: Int) -> [SessionEvent] {
    guard index > snapshot.stepIndex else { return [] }
    return ((snapshot.stepIndex + 1)...index).map { .spanEntered(index: $0) }
  }

  private func update(
    at position: CMTime, recovery: SessionSnapshot.Recovery? = nil, events: [SessionEvent]
  ) {
    guard let timeline else { return }
    let next = timeline.snapshot(at: position, seq: snapshot.seq + 1, recovery: recovery)
    publish(next, events: events, timeline: timeline, position: position)
  }

  private func fail(_ message: String) {
    finish(.error, events: [.failed(message)], at: driver?.position ?? .zero, error: message)
  }

  private func finish(
    _ status: SessionSnapshot.Status, events: [SessionEvent], at position: CMTime,
    error: String? = nil
  ) {
    let plan = timeline
    tearDown()
    let next = SessionSnapshot(
      seq: snapshot.seq + 1, status: status, stepIndex: 0, stepId: nil,
      timeRemaining: 0, progress: .zero, errorMessage: error
    )
    publish(next, events: events, timeline: plan, position: position)
  }

  private func tearDown() {
    // Invalidate callbacks before detaching the item. Release the audio
    // session last, only if activation succeeded.
    let previous = driver
    driver = nil
    previous?.stop()
    if timeline != nil {
      timeline = nil
      deviceEvents.stop()
      audioSession.deactivate()
    }
  }

  private func publish(
    _ next: SessionSnapshot, events: [SessionEvent], timeline: Timeline?, position: CMTime
  ) {
    snapshot = next
    let update = SessionUpdate(
      events: events, snapshot: next, timeline: timeline, position: position,
      now: clock.now, wallNow: clock.wallNow
    )
    for sink in sinks { sink.receive(update, from: self) }

    // An observer may synchronously issue a command. Finish delivering this
    // sequence number to all observers before delivering a nested change.
    deliveries.append(next)
    guard deliveries.count == 1 else { return }
    while let current = deliveries.first {
      for subscription in subscriptions { subscription.token?.deliver(current) }
      deliveries.removeFirst()
    }
  }
}
