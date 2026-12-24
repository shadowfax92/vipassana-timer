/// Receives ordered updates synchronously before public observers can issue commands.
@MainActor final class JournalSink: SessionSink {
  let location: JournalLocation

  init(location: JournalLocation) {
    self.location = location
  }

  func receive(_ update: SessionUpdate, from player: SessionPlayer) {}
}
