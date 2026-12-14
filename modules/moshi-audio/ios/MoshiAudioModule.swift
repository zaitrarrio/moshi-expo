import AVFoundation
import ExpoModulesCore

/// Duplex audio for moshi-expo: AVAudioEngine, voice processing (AEC) on,
/// mic tapped + converted to 24 kHz mono float32, emitted in 80 ms frames
/// (1920 samples, base64). Playback: AVAudioPlayerNode fed from a queue.
public class MoshiAudioModule: Module {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private var sampleRate: Double = 24000
  private var frameSamples: Int { Int(sampleRate * 0.08) }
  private var pending: [Float] = []
  private var running = false
  private var voiceProcessing = false
  private var underruns = 0
  private var dropped = 0
  private var scheduledBuffers = 0
  private let lock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("MoshiAudio")
    Events("onMicFrame")

    AsyncFunction("requestMicPermission") { (promise: Promise) in
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        promise.resolve(granted)
      }
    }

    AsyncFunction("start") { (rate: Double, promise: Promise) in
      do {
        try self.startEngine(rate: rate)
        promise.resolve(self.status())
      } catch {
        promise.reject("ERR_AUDIO_START", "\(error)")
      }
    }

    AsyncFunction("stop") { (promise: Promise) in
      self.stopEngine()
      promise.resolve(nil)
    }

    Function("enqueuePlayback") { (pcmBase64: String) in
      self.enqueue(pcmBase64: pcmBase64)
    }

    Function("clearPlayback") {
      self.player.stop()
      if self.running { self.player.play() }
      self.lock.lock(); self.scheduledBuffers = 0; self.lock.unlock()
    }

    Function("getStatus") { () -> [String: Any] in self.status() }
  }

  private func status() -> [String: Any] {
    lock.lock(); defer { lock.unlock() }
    return [
      "running": running,
      "sampleRate": sampleRate,
      "voiceProcessing": voiceProcessing,
      "underruns": underruns,
      "droppedFrames": dropped,
    ]
  }

  private func startEngine(rate: Double) throws {
    if running { return }
    sampleRate = rate
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .voiceChat,
                            options: [.defaultToSpeaker, .allowBluetooth])
    try session.setPreferredSampleRate(rate)
    try session.setActive(true)

    let input = engine.inputNode
    // Voice processing = system AEC/AGC/noise suppression. Must be set
    // before the engine starts; failure is non-fatal (reported in status).
    do {
      try input.setVoiceProcessingEnabled(true)
      voiceProcessing = true
    } catch {
      voiceProcessing = false
    }

    let targetFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32,
                                     sampleRate: rate, channels: 1, interleaved: false)!
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: targetFormat)

    let inputFormat = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: inputFormat, to: targetFormat) else {
      throw NSError(domain: "MoshiAudio", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "no converter \(inputFormat) -> \(targetFormat)"])
    }
    input.installTap(onBus: 0, bufferSize: 4096, format: inputFormat) { [weak self] buffer, _ in
      guard let self else { return }
      let ratio = rate / inputFormat.sampleRate
      let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
      guard let converted = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
      var fed = false
      var convError: NSError?
      converter.convert(to: converted, error: &convError) { _, outStatus in
        if fed { outStatus.pointee = .noDataNow; return nil }
        fed = true
        outStatus.pointee = .haveData
        return buffer
      }
      guard convError == nil, let ch = converted.floatChannelData else { return }
      let n = Int(converted.frameLength)
      self.appendMic(Array(UnsafeBufferPointer(start: ch[0], count: n)))
    }

    engine.prepare()
    try engine.start()
    player.play()
    lock.lock(); running = true; lock.unlock()
  }

  private func appendMic(_ samples: [Float]) {
    var frames: [[Float]] = []
    lock.lock()
    pending.append(contentsOf: samples)
    // Backpressure: never queue more than 4 frames for JS.
    if pending.count > frameSamples * 6 {
      let excess = pending.count - frameSamples * 4
      dropped += excess / frameSamples
      pending.removeFirst(excess - (excess % frameSamples))
    }
    while pending.count >= frameSamples {
      frames.append(Array(pending.prefix(frameSamples)))
      pending.removeFirst(frameSamples)
    }
    lock.unlock()
    for frame in frames {
      var sum: Float = 0
      for v in frame { sum += v * v }
      let rms = sqrt(sum / Float(frame.count))
      let data = frame.withUnsafeBufferPointer { Data(buffer: $0) }
      sendEvent("onMicFrame", [
        "pcm": data.base64EncodedString(),
        "rms": Double(rms),
        "t": Date().timeIntervalSince1970 * 1000,
      ])
    }
  }

  private func enqueue(pcmBase64: String) {
    guard running, let data = Data(base64Encoded: pcmBase64), data.count >= 4 else { return }
    let count = data.count / 4
    let format = AVAudioFormat(commonFormat: .pcmFormatFloat32,
                               sampleRate: sampleRate, channels: 1, interleaved: false)!
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)),
          let ch = buffer.floatChannelData else { return }
    buffer.frameLength = AVAudioFrameCount(count)
    data.withUnsafeBytes { raw in
      ch[0].update(from: raw.bindMemory(to: Float.self).baseAddress!, count: count)
    }
    lock.lock(); scheduledBuffers += 1; lock.unlock()
    player.scheduleBuffer(buffer) { [weak self] in
      guard let self else { return }
      self.lock.lock()
      self.scheduledBuffers -= 1
      if self.scheduledBuffers == 0 && self.running { self.underruns += 1 }
      self.lock.unlock()
    }
    if !player.isPlaying { player.play() }
  }

  private func stopEngine() {
    engine.inputNode.removeTap(onBus: 0)
    player.stop()
    engine.stop()
    lock.lock()
    running = false
    pending.removeAll()
    scheduledBuffers = 0
    lock.unlock()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
