import AVFoundation
import Foundation

/// Retained by the driver until it detaches the player item. AVAssetTrack does
/// not retain its asset, so keeping just the tracks can break later inserts.
struct ComposedSession {
  let timeline: Timeline
  let composition: AVComposition
  let mix: AVAudioMix
  private let sources: [Source]

  private struct Source {
    let asset: AVURLAsset
    let track: AVAssetTrack
    let range: CMTimeRange

    init(url: URL, name: String) async throws {
      let asset = AVURLAsset(
        url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true]
      )
      do {
        guard let track = try await asset.loadTracks(withMediaType: .audio).first,
          try await track.load(.isDecodable)
        else { throw PlanError.unreadable(name) }
        let range = try await track.load(.timeRange)
        guard range.duration.isNumeric, range.duration > .zero else {
          throw PlanError.unreadable(name)
        }
        self.asset = asset
        self.track = track
        self.range = range
      } catch {
        throw PlanError.unreadable(name)
      }
    }
  }

  static func build(_ steps: [SessionStep], resources: SessionResources) async throws -> Self {
    // Validate the whole plan before activation. A bad closing recording must
    // fail Start, even when the first hour of the plan is playable.
    var recordings: [String: Source] = [:]
    var silence: Source?
    for step in steps {
      try Task.checkCancellation()
      switch step.kind {
      case .recording(let path, _):
        guard recordings[path] == nil else { continue }
        guard resources.audioRoot.isFileURL, !path.isEmpty, !path.hasPrefix("/"),
          !path.split(separator: "/").contains("..")
        else { throw PlanError.unreadable(path) }
        let url = resources.audioRoot.appendingPathComponent(path)
        recordings[path] = try await Source(url: url, name: path)
      case .silence:
        guard silence == nil else { continue }
        guard let url = Bundle.module.url(forResource: "silence", withExtension: "m4a")
        else { throw PlanError.unreadable("silence.m4a") }
        silence = try await Source(url: url, name: "silence.m4a")
      }
    }

    let timeline = try Timeline(
      steps: steps, recordingDurations: recordings.mapValues { $0.range.duration },
      spanLimit: resources.rehearsal?.spanLimit
    )
    let composition = AVMutableComposition()
    guard
      let track = composition.addMutableTrack(
        withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid
      )
    else { throw PlanError.invalidPlan }
    let parameters = AVMutableAudioMixInputParameters(track: track)

    for span in timeline.spans {
      let source: Source
      let name: String
      switch span.step.kind {
      case .recording(let path, let fade):
        guard let recording = recordings[path] else { throw PlanError.unreadable(path) }
        source = recording
        name = path
        if fade > 0 {
          // A rehearsal may be shorter than the ramp. Never fade the next span.
          let length =
            fade >= span.duration.seconds
            ? span.duration : CMTime(seconds: fade, preferredTimescale: 44_100)
          if length > .zero {
            parameters.setVolumeRamp(
              fromStartVolume: 0, toEndVolume: 1,
              timeRange: CMTimeRange(start: span.start, duration: length)
            )
          }
        }
      case .silence:
        guard let silence else { throw PlanError.unreadable("silence.m4a") }
        source = silence
        name = "silence.m4a"
      }

      // Empty edits lose leading or trailing silence. Tile actual AAC samples
      // to the exact boundary. Recordings always fit in one insertion.
      var cursor = span.start
      while cursor < span.end {
        try Task.checkCancellation()
        let duration = min(source.range.duration, span.end - cursor)
        let range = CMTimeRange(start: source.range.start, duration: duration)
        do {
          try track.insertTimeRange(range, of: source.track, at: cursor)
        } catch {
          throw PlanError.unreadable(name)
        }
        cursor = cursor + duration
      }
    }
    let mix = AVMutableAudioMix()
    mix.inputParameters = [parameters]
    var sources = Array(recordings.values)
    if let silence { sources.append(silence) }
    return Self(timeline: timeline, composition: composition, mix: mix, sources: sources)
  }
}
