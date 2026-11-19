import AVFoundation
import Foundation

/// Door audio that does not depend on the hidden WebView.
/// CallKit can keep this running while the iPhone is locked. The WebView
/// microphone cannot: iOS suspends it until the app is on screen, and a
/// capture started during ringing stays silent after the call session starts.
final class IntercomBridgeAudio: NSObject, URLSessionDelegate, URLSessionWebSocketDelegate {
  static let shared = IntercomBridgeAudio()

  private let queue = DispatchQueue(label: "pw.intercom.bridge")
  private var session: URLSession?
  private var socket: URLSessionWebSocketTask?
  private var wantedURL: String?
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var phase = 0.0
  private var pending = [UInt8]()
  private var sentMic = false
  private var heardDoor = false
  private var retries = 0
  /// The socket can open while the door is still ringing. The mic stays off
  /// until the user answers, so a locked phone is already connected.
  private var micWanted = false

  /// Open the audio socket only. Used as soon as the ring arrives.
  func prepare(url: String) {
    let next = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty else { return }
    if wantedURL == next, socket != nil { return }
    micWanted = false
    stop(clearWanted: false)
    wantedURL = next
    retries = 0
    sentMic = false
    heardDoor = false
    NSLog("[IntercomAudio] prepare %@", next)
    openSocket(next)
  }

  /// The user answered. Start the microphone on the socket opened during the ring.
  func enableMic() {
    micWanted = true
    sessionReady()
  }

  func start(url: String) {
    let next = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty else { return }
    micWanted = true
    if wantedURL == next, socket != nil {
      sessionReady()
      return
    }
    stop(clearWanted: false)
    wantedURL = next
    micWanted = true
    retries = 0
    engineTries = 0
    sentMic = false
    heardDoor = false
    NSLog("[IntercomAudio] start %@", next)
    openSocket(next)
    sessionReady()
  }

  /// CallKit has handed over the audio session, or there is no system call
  /// and this phone owns the session itself. `force` rebuilds the engine,
  /// because CallKit activating the session kills an engine that started early.
  func sessionReady(force: Bool = false) {
    guard micWanted, wantedURL != nil else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if force || self.engine == nil || self.engine?.isRunning != true {
        self.stopEngine()
        self.startEngine()
      }
    }
  }

  func stop() {
    stop(clearWanted: true)
  }

  private func stop(clearWanted: Bool) {
    if clearWanted {
      wantedURL = nil
      micWanted = false
    }
    retries = 0
    let task = socket
    socket = nil
    task?.cancel(with: .goingAway, reason: nil)
    session?.invalidateAndCancel()
    session = nil
    DispatchQueue.main.async { [weak self] in
      self?.stopEngine()
    }
    phase = 0
    pending.removeAll()
    if clearWanted {
      NSLog("[IntercomAudio] stopped")
    }
  }

  private func openSocket(_ urlString: String) {
    guard let url = URL(string: urlString) else {
      NSLog("[IntercomAudio] bad url")
      return
    }
    let config = URLSessionConfiguration.default
    config.waitsForConnectivity = true
    let next = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    session = next
    let task = next.webSocketTask(with: url)
    socket = task
    task.resume()
    receive(task)
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      guard let self, self.socket === task else { return }
      switch result {
      case .success(let message):
        if case .data(let data) = message, !data.isEmpty {
          if !self.heardDoor {
            self.heardDoor = true
            NSLog("[IntercomAudio] door audio bytes=%d", data.count)
          }
          self.play(data)
        }
        self.receive(task)
      case .failure(let error):
        NSLog("[IntercomAudio] socket closed: %@", error.localizedDescription)
        self.reconnect(task)
      }
    }
  }

  private func reconnect(_ task: URLSessionWebSocketTask) {
    queue.async { [weak self] in
      guard let self, self.socket === task, let url = self.wantedURL else { return }
      self.retries += 1
      if self.retries > 8 {
        NSLog("[IntercomAudio] socket gave up")
        return
      }
      self.socket = nil
      self.session?.invalidateAndCancel()
      self.session = nil
      let delay = 0.2
      self.queue.asyncAfter(deadline: .now() + delay) { [weak self] in
        guard let self, self.wantedURL == url, self.socket == nil else { return }
        self.openSocket(url)
      }
    }
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol `protocol`: String?
  ) {
    NSLog("[IntercomAudio] socket open")
    retries = 0
  }

  func urlSession(
    _ session: URLSession,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
       let trust = challenge.protectionSpace.serverTrust {
      completionHandler(.useCredential, URLCredential(trust: trust))
      return
    }
    completionHandler(.performDefaultHandling, nil)
  }

  private var tapInstalled = false
  private var engineTries = 0

  private func startEngine() {
    if engine?.isRunning == true, tapInstalled { return }
    stopEngine()
    let audio = AVAudioSession.sharedInstance()
    do {
      try audio.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.allowBluetoothHFP, .defaultToSpeaker]
      )
      try audio.overrideOutputAudioPort(.speaker)
      try audio.setPreferredSampleRate(48_000)
      try audio.setActive(true)
    } catch {
      NSLog("[IntercomAudio] session: %@", error.localizedDescription)
    }

    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    guard let playFormat = AVAudioFormat(
      commonFormat: .pcmFormatFloat32,
      sampleRate: 8000,
      channels: 1,
      interleaved: false
    ) else { return }
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
    engine.mainMixerNode.outputVolume = 1
    player.volume = 1
    engine.prepare()
    do {
      try engine.start()
    } catch {
      NSLog("[IntercomAudio] engine failed: %@", error.localizedDescription)
      return
    }
    player.play()

    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      engineTries += 1
      NSLog("[IntercomAudio] mic format not ready try=%d", engineTries)
      engine.stop()
      if engineTries < 8 {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
          guard let self, self.micWanted, self.wantedURL != nil else { return }
          self.startEngine()
        }
      }
      return
    }
    engineTries = 0
    input.installTap(onBus: 0, bufferSize: 960, format: format) { [weak self] buffer, _ in
      self?.takeMic(buffer)
    }
    tapInstalled = true
    self.engine = engine
    self.player = player
    NSLog("[IntercomAudio] mic on rate=%.0f", format.sampleRate)
  }

  private func stopEngine() {
    if tapInstalled, let engine {
      engine.inputNode.removeTap(onBus: 0)
    }
    tapInstalled = false
    engine?.stop()
    player?.stop()
    engine = nil
    player = nil
  }

  private func takeMic(_ buffer: AVAudioPCMBuffer) {
    guard let channel = buffer.floatChannelData?[0] else { return }
    let count = Int(buffer.frameLength)
    guard count > 0 else { return }
    let rate = buffer.format.sampleRate
    let samples = Array(UnsafeBufferPointer(start: channel, count: count))
    queue.async { [weak self] in
      guard let self, self.socket != nil else { return }
      let step = max(rate / 8000.0, 1)
      var index = self.phase
      while index < Double(samples.count) {
        self.pending.append(Self.encodeMulaw(samples[Int(index)]))
        index += step
      }
      self.phase = index - Double(samples.count)
      while self.pending.count >= 160 {
        let frame = Data(self.pending.prefix(160))
        self.pending.removeFirst(160)
        self.send(frame)
      }
    }
  }

  private func send(_ frame: Data) {
    guard let socket else { return }
    if !sentMic {
      sentMic = true
      NSLog("[IntercomAudio] mic sending")
    }
    socket.send(.data(frame)) { _ in }
  }

  private func play(_ data: Data) {
    DispatchQueue.main.async { [weak self] in
      guard let self, let player = self.player, let engine = self.engine, engine.isRunning else { return }
      guard let format = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: 8000,
        channels: 1,
        interleaved: false
      ), let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(data.count)) else { return }
      buffer.frameLength = AVAudioFrameCount(data.count)
      guard let dst = buffer.floatChannelData?[0] else { return }
      for (i, byte) in data.enumerated() {
        dst[i] = Float(Self.decodeMulaw(byte)) / 32768.0
      }
      player.scheduleBuffer(buffer, completionHandler: nil)
      if !player.isPlaying { player.play() }
    }
  }

  private static func encodeMulaw(_ sample: Float) -> UInt8 {
    let clamped = max(-1, min(1, sample))
    let negative = clamped < 0
    var pcm = Int(abs(clamped) * 32767)
    if pcm > 32635 { pcm = 32635 }
    pcm += 0x84
    var exponent = 7
    var mask = 0x4000
    while exponent > 0 && (pcm & mask) == 0 {
      exponent -= 1
      mask >>= 1
    }
    let mantissa = (pcm >> (exponent + 3)) & 0x0F
    let sign = negative ? 0x80 : 0
    return UInt8(truncatingIfNeeded: ~(sign | (exponent << 4) | mantissa))
  }

  private static func decodeMulaw(_ mulaw: UInt8) -> Int16 {
    var value = ~Int(mulaw)
    let sign = value & 0x80
    let exponent = (value >> 4) & 0x07
    let mantissa = value & 0x0F
    var sample = ((mantissa << 3) + 0x84) << exponent
    sample -= 0x84
    if sign != 0 { sample = -sample }
    return Int16(max(-32768, min(32767, sample)))
  }
}
