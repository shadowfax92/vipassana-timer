import Foundation

/// Consumes facts in player order, before an observer can issue another command.
/// Progress-only updates never touch the filesystem.
@MainActor final class JournalSink: SessionSink {
  let directory: URL?
  private var journal: SessionJournal?

  init(location: JournalLocation) {
    switch location {
    case .standard:
      directory = URL.documentsDirectory.appending(path: "Journal", directoryHint: .isDirectory)
    case .folder(let url): directory = url
    case .off: directory = nil
    }
  }

  func receive(_ update: SessionUpdate, from player: SessionPlayer) {
    guard let directory else { return }
    do {
      for event in update.events {
        // Preparation can fail before the player has a measured plan or sends
        // .started. Give that attempt its own failure line, with no invented plan.
        switch (event, update.timeline) {
        case (.started, _), (.failed, nil):
          journal = try SessionJournal(directory: directory, first: event, update: update)
        default:
          try journal?.append(event, update: update)
        }
      }
      if update.snapshot.status != .active { journal = nil }
    } catch {
      // Never turn a storage error into a playback error. Keep the written
      // prefix intact and retry only when a new sitting starts.
      journal = nil
    }
  }
}

/// Owns the open file and the monotonic origin of a single sitting. Releasing
/// the player closes the file without implying the session ended normally.
private final class SessionJournal {
  private let file: FileHandle
  private let start: ContinuousClock.Instant
  private var gapStart: ContinuousClock.Instant?

  init(directory: URL, first: SessionEvent, update: SessionUpdate) throws {
    start = update.now
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let stamp = Self.timestamp(update.wallNow).replacingOccurrences(of: ":", with: "-")
    var options: Data.WritingOptions = .withoutOverwriting
    #if os(iOS)
      // Keep this handle open across lock. Closed journals stay protected.
      options.insert(.completeFileProtectionUnlessOpen)
    #endif
    var number = 1
    while true {
      let name = number == 1 ? stamp : "\(stamp)-\(number)"
      let url = directory.appendingPathComponent(name + ".jsonl")
      do {
        try Data().write(to: url, options: options)
      } catch CocoaError.fileWriteFileExists {
        number += 1
        continue
      }
      file = try FileHandle(forWritingTo: url)
      // Only retire an older sitting once this one has a durable first line.
      try append(first, update: update)
      Self.prune(directory, keeping: url)
      break
    }
  }

  deinit { try? file.close() }

  private static func timestamp(_ date: Date) -> String {
    Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(date)
  }

  // A custom folder can contain other documents. Only retire regular files
  // named by this writer. Creation dates distinguish identical start stamps.
  private static func prune(_ directory: URL, keeping current: URL) {
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .creationDateKey]
    guard
      let files = try? FileManager.default.contentsOfDirectory(
        at: directory, includingPropertiesForKeys: Array(keys))
    else { return }
    let pattern = #"^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z(-\d+)?\.jsonl$"#
    let older = files.compactMap { url -> (url: URL, created: Date)? in
      guard url.lastPathComponent != current.lastPathComponent,
        url.lastPathComponent.range(of: pattern, options: .regularExpression) != nil,
        let values = try? url.resourceValues(forKeys: keys), values.isRegularFile == true,
        let created = values.creationDate
      else { return nil }
      return (url, created)
    }
    for entry in older.sorted(by: { $0.created > $1.created }).dropFirst(49) {
      try? FileManager.default.removeItem(at: entry.url)
    }
  }

  func append(_ event: SessionEvent, update: SessionUpdate) throws {
    let elapsed = start.duration(to: update.now) / .seconds(1)
    var line: [String: Any] = [
      "time": Self.timestamp(update.wallNow), "elapsedSeconds": elapsed,
      "positionSeconds": update.position.seconds,
    ]
    switch event {
    case .started:
      line["event"] = "started"
      line["plannedSeconds"] = update.timeline?.duration.seconds
      line["steps"] = update.timeline?.spans.map { span -> [String: Any] in
        let kind: String
        switch span.step.kind {
        case .recording: kind = "recording"
        case .silence: kind = "silence"
        }
        return [
          "id": span.step.id, "label": span.step.label, "kind": kind,
          "durationSeconds": span.duration.seconds,
        ]
      }
    case .spanEntered(let index), .skipped(let index):
      // One delayed callback can report several entries. The final snapshot
      // alone would give all of them the same step, or none on completion.
      line["event"] = event == .skipped(index: index) ? "skipped" : "spanEntered"
      line["index"] = index
      if let spans = update.timeline?.spans, spans.indices.contains(index) {
        line["stepId"] = spans[index].step.id
      }
    case .gapBegan(let reason, let delay):
      // Keep the detection timestamp in event order and account for the
      // stationary interval even if the file ends before the next update.
      let began = max(start, update.now - delay)
      line["event"] = "gapBegan"
      line["reason"] = reason.rawValue
      line["gapStartSeconds"] = start.duration(to: began) / .seconds(1)
      gapStart = began
    case .gapEnded(let reason):
      line["event"] = "gapEnded"
      line["reason"] = reason.rawValue
      if let gapStart { line["gapSeconds"] = gapStart.duration(to: update.now) / .seconds(1) }
      gapStart = nil
    case .clockAdjusted(let from, let to):
      line["event"] = "clockAdjusted"
      line["fromSeconds"] = from
      line["toSeconds"] = to
    case .stopped: line["event"] = "stopped"
    case .failed(let message):
      line["event"] = "failed"
      line["message"] = message
    case .completed:
      line["event"] = "completed"
      line["actualSeconds"] = elapsed
      if let planned = update.timeline?.duration.seconds {
        line["plannedSeconds"] = planned
        line["differenceSeconds"] = elapsed - planned
      }
    case .deviceLocked: line["event"] = "deviceLocked"
    case .deviceUnlocked: line["event"] = "deviceUnlocked"
    case .appBackgrounded: line["event"] = "appBackgrounded"
    case .appForegrounded: line["event"] = "appForegrounded"
    }

    // Flush each event, even within one update. A kill can leave us with
    // only this prefix and no chance to run cleanup or a buffered write.
    var data = try JSONSerialization.data(withJSONObject: line, options: .sortedKeys)
    data.append(0x0A)
    try file.write(contentsOf: data)
    try file.synchronize()
  }
}
