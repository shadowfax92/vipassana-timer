/// Receives session changes and owns the lifetime of any remote command handlers.
@MainActor final class NowPlayingSink: SessionSink {
  func receive(_ update: SessionUpdate, from player: SessionPlayer) {}
}
