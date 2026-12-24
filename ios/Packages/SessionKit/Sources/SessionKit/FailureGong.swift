import AVFAudio
import Foundation

@MainActor protocol FailureGong {
  func play(_ url: URL, muted: Bool, finished: @escaping () -> Void)
  func stop()
}

/// A failed timeline cannot reliably play its own alert. Hold a separate
/// one-shot player until it finishes, fails, or the user leaves the error screen.
@MainActor final class LocalFailureGong: NSObject, FailureGong, AVAudioPlayerDelegate {
  private var player: AVAudioPlayer?
  private var completion: (() -> Void)?

  func play(_ url: URL, muted: Bool, finished: @escaping () -> Void) {
    guard let sound = try? AVAudioPlayer(contentsOf: url) else {
      finished()
      return
    }
    player = sound
    completion = finished
    sound.delegate = self
    if muted { sound.volume = 0 }
    if !sound.play() { finish(sound) }
  }

  func stop() {
    player?.delegate = nil
    player?.stop()
    player = nil
    completion = nil
  }

  private func finish(_ sound: AVAudioPlayer) {
    guard player === sound else { return }
    let done = completion
    stop()
    done?()
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor in self.finish(player) }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    Task { @MainActor in self.finish(player) }
  }
}
