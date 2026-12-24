import CoreMedia
import Foundation

/// Owns a single sitting across player replacements. The main actor orders
/// commands, media callbacks and clock samples before either sink or the UI
/// sees a transition. Only an open gap can override media time.
@MainActor public final class SessionPlayer {
  public private(set) var snapshot = SessionSnapshot(
    seq: 0, status: .idle, stepIndex: 0, stepId: nil,
    timeRemaining: 0, progress: .zero, errorMessage: nil
  )

  /// Last whole-timeline position observed advancing, in seconds. A request
  /// to play or seek alone cannot confirm playback to a host leaving the app.
  public private(set) var confirmedPosition: TimeInterval?

  private let resources: SessionResources
  private let makeDriver: () -> PlaybackDriver
  private let audioSession: AudioSession
  private let clock: SessionClock
  private let deviceEvents: DeviceEvents
  private let sinks: [SessionSink]
  private let gong: FailureGong

  private var driver: PlaybackDriver?
  private var timeline: Timeline?
  private var generation = 0
  private var ownsAudio = false
  private var rebuildTask: Task<Void, Never>?
  private var gap: PlaybackGap?
  // Audio notifications are queued. The app may return to a paused driver
  // before the interruption arrives, or before Skip changes voice to silence.
  private var returnedWhilePaused = false
  private var lastPosition = CMTime.zero
  private var lastMovement = ContinuousClock.now
  private static let stallInterval: Duration = .seconds(5)

  // Continue on the speaker after headphone loss. A privacy pause could
  // otherwise leave the sitter waiting indefinitely for the closing chant.
  private static let continueOnRouteLoss = true
  // Treat Start as consent for one automatic restart after a media reset.
  // Requiring another tap here would interrupt eyes-closed practice.
  private static let restartAfterReset = true

  private struct Subscription {
    weak var token: ObservationToken?
  }
  private var subscriptions: [Subscription] = []
  private var deliveries: [SessionSnapshot] = []

  public convenience init(resources: SessionResources, journal: JournalLocation = .standard) {
    self.init(
      resources: resources, makeDriver: { AVPlaybackDriver() },
      audioSession: SystemAudioSession(continueOnRouteLoss: Self.continueOnRouteLoss),
      clock: SystemClock(),
      deviceEvents: SystemDeviceEvents(),
      sinks: [NowPlayingSink(), JournalSink(location: journal)]
    )
  }

  init(
    resources: SessionResources, makeDriver: @escaping () -> PlaybackDriver,
    audioSession: AudioSession, clock: SessionClock, deviceEvents: DeviceEvents,
    sinks: [SessionSink], gong: FailureGong? = nil
  ) {
    self.resources = resources
    self.makeDriver = makeDriver
    self.audioSession = audioSession
    self.clock = clock
    self.deviceEvents = deviceEvents
    self.sinks = sinks
    self.gong = gong ?? LocalFailureGong()
  }

  isolated deinit {
    tearDown()
  }

  public func start(_ steps: [SessionStep]) async {
    if driver != nil || timeline != nil || ownsAudio { stop() }
    let attempt = makeDriver()
    driver = attempt
    do {
      // Stop or another Start can take ownership during any asset load.
      // Only this exact attempt may activate audio or publish its outcome.
      let plan = try await attempt.prepare(steps, resources: resources)
      guard driver === attempt else { return }
      try Task.checkCancellation()
      // Claim the pending activation so a concurrent Stop queues its release.
      // A stale reply must neither play nor release a replacement sitting.
      ownsAudio = true
      let result: Result<Void, Error> = await withCheckedContinuation { continuation in
        audioSession.activate { continuation.resume(returning: $0) }
      }
      guard driver === attempt else { return }
      if case .failure(let error) = result {
        ownsAudio = false
        throw error
      }
      try Task.checkCancellation()
      timeline = plan
      observe(attempt)
      subscribe()
      checkpoint(.zero)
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
    guard let timeline else { return }
    let position = currentPosition
    let index = timeline.index(at: position)
    let entries = enteredSpans(through: index)
    guard index + 1 < timeline.spans.count else {
      finish(.complete, events: entries + [.skipped(index: index), .completed], at: position)
      return
    }
    let span = timeline.spans[index + 1]
    let jump: [SessionEvent] = [.skipped(index: index), .spanEntered(index: index + 1)]
    checkpoint(span.start)
    if let gap, gap.interruption != nil || gap.recovering || driver == nil {
      let next = gap.skipping(to: span, at: clock.now)
      self.gap = next
      if case .waitingForReturn = next.phase, next.isSilence, returnedWhilePaused {
        // A foreground return allows an activation attempt, never direct
        // playback. The system can still reject it during an ongoing call.
        resume(events: entries + jump)
      } else if next.recovery != nil {
        rebuild(events: entries + jump)
      } else {
        update(at: span.start, events: entries + jump)
      }
      return
    }
    driver?.seek(to: span.start)
    driver?.play()
    update(at: span.start, events: entries + closeGap() + jump)
  }

  public func stop() {
    guard driver != nil || snapshot.status != .idle else { return }
    finish(.idle, events: timeline == nil ? [] : [.stopped], at: currentPosition)
  }

  public func pause() {
    guard let driver, let timeline, gap == nil else { return }
    let position = currentPosition
    let index = timeline.index(at: position)
    guard case .recording = timeline.spans[index].step.kind else { return }
    driver.pause()
    let events = openGap(.pause, phase: .offered(.resume), at: position, in: timeline)
    update(at: position, events: events)
  }

  public func recover() {
    // Explicit Play releases the user's pause. A call can still prevent
    // activation, in which case its end should finish this request.
    if gap?.interruption == .held { gap?.interruption = .awaitingEnd }
    switch gap?.recovery {
    case .resume: resume()
    case .retry: rebuild()
    case nil: break
    }
  }

  public func addObserver(_ observer: @escaping (SessionSnapshot) -> Void) -> ObservationToken {
    let token = ObservationToken(observer)
    subscriptions.removeAll { $0.token == nil }
    subscriptions.append(Subscription(token: token))
    return token
  }

  // A session subscription outlives a reset, but callbacks from the old
  // sitting must be inert even if already queued when Stop removed observers.
  private func subscribe() {
    let id = generation
    audioSession.start { [weak self] event in
      guard let self, self.generation == id else { return }
      self.handle(event)
    }
    deviceEvents.start { [weak self] event in
      guard let self, self.generation == id else { return }
      self.handle(event)
    }
    clock.start { [weak self] in
      guard let self, self.generation == id else { return }
      // Leave the ordinary four updates per second to the media observer.
      // Poll the driver only after callbacks go quiet or during a gap.
      if self.gap != nil || self.lastMovement.duration(to: self.clock.now) >= .seconds(1) {
        self.sample()
      }
    }
  }

  private func observe(_ attempt: PlaybackDriver) {
    attempt.onEvent = { [weak self, weak attempt] event in
      guard let self, let attempt, self.driver === attempt else { return }
      self.handle(event)
    }
  }

  // A reset may have already invalidated currentTime or returned it to zero.
  // The timeline only goes forward, including all user-initiated seeks.
  private var currentPosition: CMTime {
    gap?.position ?? max(lastPosition, driver?.position ?? .zero)
  }

  private func checkpoint(_ position: CMTime) {
    lastPosition = position
    lastMovement = clock.now
  }

  // At 1x, the last reported sample plus the additional media played gives
  // the stop time. A watchdog or unlock callback can see those last frames
  // before a queued interruption. A paused cursor isn't movement at wakeup.
  private func estimatedStop(at position: CMTime, by now: ContinuousClock.Instant)
    -> ContinuousClock.Instant
  {
    min(now, lastMovement.advanced(by: .seconds((position - lastPosition).seconds)))
  }

  private func recordMovement(to position: CMTime) {
    let now = clock.now
    if driver?.isPlaying == true {
      returnedWhilePaused = false
      lastMovement = now
    } else {
      lastMovement = estimatedStop(at: position, by: now)
    }
    lastPosition = position
  }

  private func handle(_ event: PlaybackEvent) {
    guard let timeline else { return }
    switch event {
    case .positionChanged:
      sample()
    case .ended:
      let events = enteredSpans(through: timeline.spans.count - 1)
      finish(.complete, events: events + [.completed], at: timeline.duration)
    case .failed(let message):
      fail(message)
    }
  }

  private func handle(_ event: DeviceEvent) {
    guard let timeline else { return }
    let fact: SessionEvent
    switch event {
    case .becameActive:
      fact = .appForegrounded
      returnedWhilePaused = gap != nil || driver?.isPlaying == false
      // Some interruptions have no end notification. A foreground visit is
      // sufficient to resume silence, but cannot consent to playing a voice.
      if let gap, case .waitingForReturn = gap.phase {
        if gap.isSilence {
          resume(events: [fact])
          return
        }
        self.gap?.phase = .offered(.resume)
      }
    case .enteredBackground:
      returnedWhilePaused = false
      fact = .appBackgrounded
    case .locked:
      returnedWhilePaused = false
      fact = .deviceLocked
    case .unlocked: fact = .deviceUnlocked
    }
    let position = currentPosition
    if position > lastPosition { recordMovement(to: position) }
    update(at: position, events: enteredSpans(through: timeline.index(at: position)) + [fact])
  }

  private func handle(_ event: AudioSessionEvent) {
    guard let timeline else { return }
    let position = currentPosition
    switch event {
    case .interruptionBegan:
      // A prior Pause or activation cannot authorize Skip during a new call.
      // A stall probe can be the first sign of this same interruption.
      if let gap, gap.recovering || (gap.recovery != nil && gap.interruption == nil) {
        returnedWhilePaused = false
      }
      // Leave an existing Pause or Retry in control. Remember the call so
      // Skip cannot bypass it. A fallback for this same call keeps its hint.
      if let gap, gap.recovery != nil {
        if gap.interruption == nil { self.gap?.interruption = .held }
        return
      }
      if rebuildTask != nil { discardDriver() }
      driver?.pause()
      if gap != nil {
        gap?.interruption = .awaitingEnd
        gap?.phase = .waitingForReturn
        // A second interruption can cancel an outstanding Resume. The same
        // gap stays open, but the previous offer is no longer actionable.
        if snapshot.progress.recovery != nil { update(at: position, events: []) }
        return
      }
      let events = openGap(.interruption, phase: .waitingForReturn, at: position, in: timeline)
      update(at: position, events: events)
    case .interruptionEnded(let shouldResume):
      if gap?.interruption == .held {
        gap?.interruption = nil
        return
      }
      guard let gap, gap.interruption == .awaitingEnd else { return }
      // The activation or rebuild may already be sufficient. Never start a
      // second driver or activate one whose timeline is still being prepared.
      if gap.recovering {
        self.gap?.interruption = shouldResume ? .resumeOnFailure : nil
        return
      }
      self.gap?.interruption = nil
      if shouldResume || (gap.isSilence && returnedWhilePaused) {
        resume()
      } else if !gap.isSilence {
        self.gap?.phase = .offered(.resume)
        update(at: position, events: [])
      }
    case .routeLost:
      guard gap == nil, let driver else { return }
      if !Self.continueOnRouteLoss {
        pause()
        return
      }
      guard !driver.isPlaying else { return }
      let events = openGap(.routeLoss, phase: .offered(.resume), at: position, in: timeline)
      resume(events: events)
    case .mediaServicesReset:
      discardDriver()
      // Preserve an existing pause, interruption or retry. Its eventual
      // recovery will notice the missing driver and create a fresh one.
      if let gap {
        if case .waitingForReturn = gap.phase { return }
        if gap.recovery != nil { return }
      }
      let events =
        gap == nil
        ? openGap(.mediaServicesReset, phase: .rebuilding, at: position, in: timeline) : []
      if Self.restartAfterReset {
        rebuild(events: events)
      } else {
        handleRecoveryFailure(events: events)
      }
    }
  }

  // Both media callbacks and the independent clock can notice movement.
  // A delayed wakeup first samples the real player so a starved main thread
  // alone cannot trigger a retry while audio is advancing normally.
  private func sample() {
    guard let timeline else { return }
    let now = clock.now
    if let gap {
      switch gap.phase {
      case .probing(let since):
        if let driver, driver.position > gap.position {
          resume()
          return
        }
        if since.duration(to: now) >= Self.stallInterval {
          handleRecoveryFailure()
          return
        }
      case .waitingForReturn:
        // Foreground may have overtaken a queued interruption. Give a
        // queued end its turn first, then handle a missing one on this tick.
        if gap.isSilence, returnedWhilePaused {
          resume()
          return
        }
        if !gap.isSilence, lastMovement.duration(to: now) >= Self.stallInterval {
          self.gap?.phase = .offered(.resume)
          update(at: gap.position, events: [])
          return
        }
      case .offered, .rebuilding, .activating: break
      }
      if let remaining = gap.remaining(at: now),
        Int(ceil(remaining.seconds)) != snapshot.timeRemaining
      {
        update(at: gap.position, events: [])
      }
      return
    }
    let position = currentPosition
    if position > lastPosition {
      if driver?.isPlaying == true { confirmedPosition = position.seconds }
      recordMovement(to: position)
      update(at: position, events: enteredSpans(through: timeline.index(at: position)))
    } else if lastMovement.duration(to: now) >= Self.stallInterval {
      // Charge silence from the last movement, including the five seconds
      // it took to detect the stall. Only real movement ends the probe.
      let events = openGap(.stall, phase: .probing(since: now), at: position, in: timeline)
      driver?.play()
      update(at: position, events: events)
    }
  }

  private func openGap(
    _ reason: GapReason, phase: PlaybackGap.Phase, at position: CMTime, in timeline: Timeline
  ) -> [SessionEvent] {
    let index = timeline.index(at: position)
    // An explicit pause starts at the tap, even after a delayed sample.
    let now = clock.now
    let since = reason == .pause ? now : estimatedStop(at: position, by: now)
    gap = PlaybackGap(
      reason, phase: phase, position: position, span: timeline.spans[index],
      since: since)
    checkpoint(position)
    let began = SessionEvent.gapBegan(reason: reason, detectionDelay: since.duration(to: now))
    return enteredSpans(through: index) + [began]
  }

  private func closeGap() -> [SessionEvent] {
    returnedWhilePaused = false
    guard let gap else { return [] }
    self.gap = nil
    return [.gapEnded(reason: gap.reason)]
  }

  private func handleRecoveryFailure(events: [SessionEvent] = []) {
    guard let gap else { return }
    if gap.interruption == .resumeOnFailure {
      self.gap?.interruption = nil
      rebuild(events: events)
      return
    }
    discardDriver()
    self.gap?.phase = .offered(.retry)
    update(at: gap.position, events: events)
  }

  private func rebuild(events: [SessionEvent] = []) {
    guard let timeline, let gap else { return }
    discardDriver()
    self.gap?.phase = .rebuilding
    let attempt = makeDriver()
    driver = attempt
    // Never retain the player across asset loading. A stop, new session or
    // another reset invalidates this attempt before it can reclaim audio.
    rebuildTask = Task { [weak self, resources] in
      do {
        let plan = try await attempt.prepare(timeline.spans.map(\.step), resources: resources)
        guard let self, self.driver === attempt else { return }
        self.rebuildTask = nil
        self.timeline = plan
        self.observe(attempt)
        self.resume()
      } catch {
        guard let self, self.driver === attempt else { return }
        self.handleRecoveryFailure()
      }
    }
    update(at: gap.position, events: events)
  }

  private func resume(events: [SessionEvent] = []) {
    guard let gap, gap.activation == nil else { return }
    guard driver != nil else {
      rebuild(events: events)
      return
    }
    if gap.probing {
      continuePlayback()
      return
    }
    // A second interruption may invalidate this reply without replacing the
    // driver. A skip keeps the same request but changes its target position.
    let id = UUID()
    self.gap?.phase = .activating(id)
    if !events.isEmpty {
      update(at: gap.position, events: events)
      guard self.gap?.activation == id else { return }
    }
    audioSession.activate { [weak self] result in
      guard let self, self.gap?.activation == id else { return }
      switch result {
      case .success: self.continuePlayback()
      case .failure: self.handleRecoveryFailure()
      }
    }
  }

  private func continuePlayback() {
    guard let gap, let timeline, let driver else { return }
    // A successful stall probe is already moving. Never rewind its first
    // samples or issue a second play. A rebuilt item starts at zero.
    let position = gap.probing ? driver.position : gap.position
    let target = max(position, gap.target(at: clock.now))
    var facts = closeGap()
    if gap.isSilence, target > position {
      facts.append(.clockAdjusted(from: gap.position.seconds, to: target.seconds))
    }
    facts += enteredSpans(through: timeline.index(at: target))
    guard target < timeline.duration else {
      finish(.complete, events: facts + [.completed], at: timeline.duration)
      return
    }
    if gap.probing {
      if target > position { driver.seek(to: target) }
    } else {
      if target != driver.position { driver.seek(to: target) }
      driver.play()
    }
    checkpoint(target)
    update(at: target, events: facts)
  }

  // A delayed UI callback can span multiple short steps. Report every entry
  // in order without trying to replay media that has already advanced.
  private func enteredSpans(through index: Int) -> [SessionEvent] {
    guard index > snapshot.stepIndex else { return [] }
    return ((snapshot.stepIndex + 1)...index).map { .spanEntered(index: $0) }
  }

  private func update(at position: CMTime, events: [SessionEvent]) {
    guard let timeline else { return }
    let next = timeline.snapshot(
      at: position, seq: snapshot.seq + 1, recovery: gap?.recovery,
      silenceRemaining: gap?.remaining(at: clock.now))
    publish(next, events: events, timeline: timeline, position: position)
  }

  private func fail(_ message: String) {
    finish(.error, events: [.failed(message)], at: currentPosition, error: message)
  }

  private func finish(
    _ status: SessionSnapshot.Status, events: [SessionEvent], at position: CMTime,
    error: String? = nil
  ) {
    let plan = timeline
    let facts = closeGap() + events
    // A failed start is silent. For a failed playing item, detach all of its
    // callbacks first, then lend the active audio session to one alert.
    let alert = status == .error && plan != nil
    tearDown(keepingAudio: alert)
    if alert {
      let id = generation
      gong.play(
        resources.audioRoot.appendingPathComponent("gong.mp3"),
        muted: resources.rehearsal?.muted == true
      ) { [weak self] in
        guard let self, self.generation == id else { return }
        self.releaseAudio()
      }
    }
    let next = SessionSnapshot(
      seq: snapshot.seq + 1, status: status, stepIndex: 0, stepId: nil,
      timeRemaining: 0, progress: .zero, errorMessage: error
    )
    publish(next, events: facts, timeline: plan, position: position)
  }

  private func discardDriver() {
    rebuildTask?.cancel()
    rebuildTask = nil
    let previous = driver
    driver = nil
    previous?.stop()
  }

  private func releaseAudio() {
    guard ownsAudio else { return }
    ownsAudio = false
    audioSession.deactivate()
  }

  private func tearDown(keepingAudio: Bool = false) {
    generation += 1
    discardDriver()
    if timeline != nil {
      timeline = nil
      clock.stop()
      deviceEvents.stop()
      audioSession.stop()
    }
    gong.stop()
    if !keepingAudio { releaseAudio() }
    lastPosition = .zero
    confirmedPosition = nil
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
