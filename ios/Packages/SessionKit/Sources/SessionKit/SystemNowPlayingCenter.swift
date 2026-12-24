import Foundation
import MediaPlayer

/// Translates one sitting into MediaPlayer metadata and three transport
/// commands. The process-wide command center retains each handler until removed.
@MainActor final class SystemNowPlayingCenter: NowPlayingCenter {
  private let infoCenter = MPNowPlayingInfoCenter.default()
  private let commands = MPRemoteCommandCenter.shared()
  private var targets: [(MPRemoteCommand, Any)] = []

  func install(_ handler: @escaping RemoteCommandHandler) {
    // A headphone gesture must never shorten a sitting, even by speeding it up.
    commands.nextTrackCommand.isEnabled = false
    commands.previousTrackCommand.isEnabled = false
    commands.skipForwardCommand.isEnabled = false
    commands.skipBackwardCommand.isEnabled = false
    commands.seekForwardCommand.isEnabled = false
    commands.seekBackwardCommand.isEnabled = false
    commands.changePlaybackPositionCommand.isEnabled = false
    commands.changePlaybackRateCommand.isEnabled = false
    commands.stopCommand.isEnabled = false

    let actions: [(MPRemoteCommand, RemoteCommand)] = [
      (commands.playCommand, .play), (commands.pauseCommand, .pause),
      (commands.togglePlayPauseCommand, .toggle),
    ]
    for (command, action) in actions {
      command.isEnabled = true
      let target = command.addTarget { @Sendable _ in
        // MediaPlayer needs the result before this callback returns. Hop
        // synchronously only when the callback is off the main thread.
        if Thread.isMainThread {
          return MainActor.assumeIsolated { handler(action) }
        }
        return DispatchQueue.main.sync { handler(action) }
      }
      targets.append((command, target))
    }
  }

  func publish(_ info: NowPlayingInfo) {
    infoCenter.nowPlayingInfo = [
      MPMediaItemPropertyTitle: info.title,
      MPMediaItemPropertyArtist: info.artist,
      MPMediaItemPropertyPlaybackDuration: info.duration,
      MPNowPlayingInfoPropertyElapsedPlaybackTime: info.elapsed,
      MPNowPlayingInfoPropertyPlaybackRate: info.rate,
    ]
    #if os(macOS)
      // macOS has no iOS audio session from which to infer playback state.
      infoCenter.playbackState = info.rate == 0 ? .paused : .playing
    #endif
  }

  func clear() {
    for (command, target) in targets {
      command.removeTarget(target)
    }
    targets.removeAll()
    infoCenter.nowPlayingInfo = nil
    #if os(macOS)
      infoCenter.playbackState = .stopped
    #endif
  }
}
