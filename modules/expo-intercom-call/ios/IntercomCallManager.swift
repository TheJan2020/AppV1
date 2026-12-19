import AVFoundation
import CallKit
import Foundation
import PushKit
import UIKit

final class IntercomCallManager: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = IntercomCallManager()

  private let defaults = UserDefaults.standard
  private let callController = CXCallController()
  private var provider: CXProvider?
  private var pushRegistry: PKPushRegistry?
  private var started = false
  private var currentUUID: UUID?
  private var currentCallId = ""
  private var currentLabel = "Front door"
  // Dismissing CallKit from our side must not hang up the door.
  private var ignoreEnd = false
  // Fired from didActivate, once CallKit has actually handed us the audio
  // session — starting WebRTC/mic capture any earlier than that is a race
  // that leaves the call silent.
  private var pendingAudioStart: (() -> Void)?
  // didActivate is supposed to always follow a fulfilled CXAnswerCallAction,
  // but on cold launch the JS bridge can still be mid-boot, or the system
  // audio route can be slow to settle. If didActivate never arrives, the
  // call would sit answered-on-the-OS-side forever with no "onAnswer" ever
  // reaching JS — the user sees the app open to the ringing screen and has
  // to tap Answer manually. This watchdog guarantees forward progress.
  private var audioActivationWatchdog: DispatchWorkItem?
  private var lastVoipPost: [String: Date] = [:]

  var emit: ((String, [String: Any]) -> Void)?

  private enum Keys {
    static let voipToken = "pw.intercom.voipToken"
    static let pending = "pw.intercom.pending"
    static let adminUrl = "pw.intercom.adminUrl"
    static let userId = "pw.intercom.userId"
    static let userName = "pw.intercom.userName"
    static let token = "pw.intercom.token"
  }

  func start() {
    if started { return }
    started = true
    let config = CXProviderConfiguration(localizedName: "Primewave")
    config.supportsVideo = false
    config.maximumCallGroups = 1
    config.maximumCallsPerCallGroup = 1
    config.supportedHandleTypes = [.generic]
    config.includesCallsInRecents = false
    let next = CXProvider(configuration: config)
    next.setDelegate(self, queue: DispatchQueue.main)
    provider = next

    let registry = PKPushRegistry(queue: DispatchQueue.main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    pushRegistry = registry
  }

  func configure(adminUrl: String, userId: String, userName: String, token: String) {
    defaults.set(adminUrl, forKey: Keys.adminUrl)
    defaults.set(userId, forKey: Keys.userId)
    defaults.set(userName, forKey: Keys.userName)
    defaults.set(token, forKey: Keys.token)
    if let voip = voipToken(), !voip.isEmpty {
      postVoipRegister(voip)
    }
  }

  private func applyAuth(_ req: inout URLRequest) {
    let token = (defaults.string(forKey: Keys.token) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if !token.isEmpty {
      req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
  }

  func voipToken() -> String? {
    defaults.string(forKey: Keys.voipToken)
  }

  func hasPending() -> Bool {
    defaults.dictionary(forKey: Keys.pending) != nil
  }

  func consumePending() -> [String: Any]? {
    guard let pending = defaults.dictionary(forKey: Keys.pending) else { return nil }
    defaults.removeObject(forKey: Keys.pending)
    return pending
  }

  func reportIncoming(callId: String, label: String, event: String = "ringing", completion: (() -> Void)? = nil) {
    start()
    let trimmed = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    let uuid = UUID(uuidString: trimmed) ?? UUID()
    let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
    let display = name.isEmpty ? "Front door" : name

    if event != "ringing" {
      // iOS stops waking the app if a VoIP push does not report a call.
      // Close the one already on screen, or report and end immediately so
      // it does not sit there as a missed call.
      let incoming = UUID(uuidString: trimmed)
      if let live = currentUUID, incoming == nil || incoming == live || trimmed == currentCallId {
        endCall(reason: .answeredElsewhere)
        completion?()
        return
      }
      let update = CXCallUpdate()
      update.remoteHandle = CXHandle(type: .generic, value: display)
      update.localizedCallerName = display
      update.hasVideo = false
      provider?.reportNewIncomingCall(with: uuid, update: update) { [weak self] _ in
        self?.provider?.reportCall(with: uuid, endedAt: Date(), reason: .answeredElsewhere)
        completion?()
      }
      return
    }

    currentUUID = uuid
    currentCallId = trimmed.isEmpty ? uuid.uuidString : trimmed
    currentLabel = display
    storePending(action: "incoming")

    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: display)
    update.localizedCallerName = display
    update.hasVideo = false
    update.supportsDTMF = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false

    provider?.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
      guard let self else {
        completion?()
        return
      }
      if let error {
        NSLog("[IntercomCall] CallKit report failed: %@", error.localizedDescription)
      } else {
        self.emit?("onIncoming", [
          "callId": self.currentCallId,
          "label": display,
          "event": "ringing",
        ])
        // The in-app screen owns the audio. A second phone-call screen stays
        // silent, so leave CallKit only when the app is already open.
        if UIApplication.shared.applicationState == .active {
          self.handOffToApp()
        }
      }
      completion?()
    }
  }

  /// Close the system phone screen without ending the door call.
  private func handOffToApp() {
    guard let uuid = currentUUID else { return }
    ignoreEnd = true
    provider?.reportCall(with: uuid, endedAt: Date(), reason: .answeredElsewhere)
    currentUUID = nil
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      self?.ignoreEnd = false
    }
  }

  func endCall(named reason: String) {
    switch reason {
    case "declined": endCall(reason: .declinedElsewhere)
    case "answered": endCall(reason: .answeredElsewhere)
    default: endCall(reason: .remoteEnded)
    }
  }

  func endCall(reason: CXCallEndedReason = .remoteEnded) {
    IntercomBridgeAudio.shared.stop()
    guard let uuid = currentUUID else { return }
    ignoreEnd = true
    provider?.reportCall(with: uuid, endedAt: Date(), reason: reason)
    currentUUID = nil
    currentCallId = ""
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      self?.ignoreEnd = false
    }
  }

  func requestEndFromJs() {
    guard let uuid = currentUUID else { return }
    let end = CXEndCallAction(call: uuid)
    let tx = CXTransaction(action: end)
    callController.request(tx) { _ in }
  }

  private func storePending(action: String) {
    defaults.set([
      "action": action,
      "callId": currentCallId,
      "label": currentLabel,
    ], forKey: Keys.pending)
  }

  private func payloadMap(_ payload: PKPushPayload) -> [String: Any] {
    var out: [String: Any] = [:]
    for (key, value) in payload.dictionaryPayload {
      if let key = key as? String {
        out[key] = value
      }
    }
    return out
  }

  private func postVoipRegister(_ voipToken: String, attempt: Int = 1) {
    if attempt == 1 {
      let now = Date()
      if let last = lastVoipPost[voipToken], now.timeIntervalSince(last) < 45 {
        return
      }
      lastVoipPost[voipToken] = now
    }
    let admin = defaults.string(forKey: Keys.adminUrl) ?? ""
    guard !admin.isEmpty else {
      if attempt < 8 {
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(attempt) * 1.5) { [weak self] in
          self?.postVoipRegister(voipToken, attempt: attempt + 1)
        }
      }
      return
    }
    var root = admin
    if !root.hasSuffix("/") { root += "/" }
    guard let url = URL(string: "\(root)api/notifications/register") else { return }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    applyAuth(&req)
    req.timeoutInterval = 8
    let userId = defaults.string(forKey: Keys.userId) ?? ""
    let body: [String: Any] = [
      "token": "voip:\(voipToken)",
      "voipToken": voipToken,
      "platform": "ios",
      "deviceName": UIDevice.current.name,
      "userId": userId,
    ]
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    URLSession.shared.dataTask(with: req) { _, response, error in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if let error {
        NSLog("[IntercomCall] voip register failed: %@", error.localizedDescription)
      } else {
        NSLog("[IntercomCall] voip register status=%d attempt=%d", status, attempt)
      }
      if status != 200 && attempt < 6 {
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(attempt) * 1.5) { [weak self] in
          self?.postVoipRegister(voipToken, attempt: attempt + 1)
        }
      }
    }.resume()
  }

  private func postNative(_ path: String, body: [String: Any]) {
    let admin = defaults.string(forKey: Keys.adminUrl) ?? ""
    guard !admin.isEmpty else { return }
    var root = admin
    if !root.hasSuffix("/") { root += "/" }
    guard let url = URL(string: "\(root)api/intercom/\(path)") else { return }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    applyAuth(&req)
    req.timeoutInterval = 8
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    URLSession.shared.dataTask(with: req).resume()
  }

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    guard type == .voIP else { return }
    let token = credentials.token.map { String(format: "%02.2hhx", $0) }.joined()
    defaults.set(token, forKey: Keys.voipToken)
    emit?("onVoipToken", ["token": token])
    postVoipRegister(token)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    guard type == .voIP else { return }
    defaults.removeObject(forKey: Keys.voipToken)
  }

  func pushRegistry(
    _ registry: PKPushRegistry,
    didReceiveIncomingPushWith payload: PKPushPayload,
    for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    guard type == .voIP else {
      completion()
      return
    }
    let data = payloadMap(payload)
    let event = String(describing: data["event"] ?? "ringing")
    let callId = String(describing: data["callId"] ?? "")
    let label = String(describing: data["label"] ?? "Front door")
    if event == "ringing" {
      let audioId = String(describing: data["audioId"] ?? "")
      let admin = defaults.string(forKey: Keys.adminUrl) ?? ""
      if !audioId.isEmpty, audioId != "nil", audioId != "<null>",
         let url = IntercomCallManager.bridgeAudioURL(admin: admin, audioId: audioId) {
        IntercomBridgeAudio.shared.prepare(url: url)
      }
    } else {
      IntercomBridgeAudio.shared.stop()
    }
    reportIncoming(callId: callId, label: label, event: event, completion: completion)
  }

  func providerDidReset(_ provider: CXProvider) {
    currentUUID = nil
    currentCallId = ""
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    storePending(action: "answer")
    let callId = currentCallId
    let label = currentLabel
    // Starting the mic/WebRTC audio here races CallKit's own session
    // activation and is why audio was silent after answering. The emit
    // (which the JS side uses to kick off getUserMedia/SIP audio) is
    // deferred to didActivate, once iOS has actually handed us the
    // audio session. fulfill() still happens immediately — that is what
    // opens/foregrounds the app, and must not be delayed.
    audioActivationWatchdog?.cancel()
    let fire: () -> Void = { [weak self] in
      self?.emit?("onAnswer", [
        "callId": callId,
        "label": label,
      ])
    }
    pendingAudioStart = fire
    // Safety net: if didActivate hasn't fired within 2s (slow audio route,
    // or the JS bridge was still booting when it did fire), stop waiting
    // and emit anyway so the call screen always appears.
    let watchdog = DispatchWorkItem { [weak self] in
      guard let self, self.pendingAudioStart != nil else { return }
      NSLog("[IntercomCall] didActivate watchdog fired — emitting onAnswer anyway")
      self.pendingAudioStart = nil
      fire()
    }
    audioActivationWatchdog = watchdog
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: watchdog)
    let userId = defaults.string(forKey: Keys.userId) ?? ""
    let userName = defaults.string(forKey: Keys.userName) ?? ""
    // The ring push already opened the audio socket. Turn the mic on now,
    // in parallel with telling the server we answered.
    IntercomBridgeAudio.shared.enableMic()
    if !userId.isEmpty || !userName.isEmpty {
      postAnswerAndOpenAudio(userId: userId, userName: userName)
    }
    action.fulfill()
    // fulfill() is what opens the app. Ending the system call here
    // cancels that and leaves the user on the lock screen.
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if ignoreEnd {
      ignoreEnd = false
      action.fulfill()
      return
    }
    IntercomBridgeAudio.shared.stop()
    let endingId = currentCallId
    let pendingAction = defaults.dictionary(forKey: Keys.pending)?["action"] as? String
    let wasAnswered = pendingAction == "answer"
    if !wasAnswered {
      storePending(action: "decline")
      emit?("onDecline", ["callId": endingId, "label": currentLabel])
      let userId = defaults.string(forKey: Keys.userId) ?? ""
      postNative("decline", body: ["userId": userId])
    } else {
      emit?("onHangup", ["callId": endingId])
      postNative("hangup", body: ["reason": "hangup"])
    }
    currentUUID = nil
    currentCallId = ""
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    // This is the ONLY correct place to start mic/WebRTC audio. CallKit owns
    // the AVAudioSession during a call; configuring/activating it ourselves
    // earlier (e.g. inside perform CXAnswerCallAction) fights CallKit for
    // control and is why callers heard silence even though the call screen
    // looked connected.
    do {
      try audioSession.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker]
      )
      try audioSession.setActive(true)
    } catch {
      NSLog("[IntercomCall] audio session activation failed: %@", error.localizedDescription)
    }
    if let start = pendingAudioStart {
      pendingAudioStart = nil
      audioActivationWatchdog?.cancel()
      audioActivationWatchdog = nil
      start()
    }
    IntercomBridgeAudio.shared.sessionReady(force: true)
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    pendingAudioStart = nil
    audioActivationWatchdog?.cancel()
    audioActivationWatchdog = nil
  }

  /// Answer the door and open the microphone without waiting for the WebView.
  /// The WebView does not run while the phone is locked.
  private func postAnswerAndOpenAudio(userId: String, userName: String) {
    let admin = defaults.string(forKey: Keys.adminUrl) ?? ""
    guard !admin.isEmpty else { return }
    var root = admin
    if !root.hasSuffix("/") { root += "/" }
    guard let url = URL(string: "\(root)api/intercom/answer") else { return }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    applyAuth(&req)
    req.timeoutInterval = 8
    req.httpBody = try? JSONSerialization.data(withJSONObject: [
      "userId": userId,
      "username": userName,
      "userName": userName,
    ])
    URLSession.shared.dataTask(with: req) { data, _, error in
      if let error {
        NSLog("[IntercomAudio] answer failed: %@", error.localizedDescription)
        return
      }
      guard let data,
            let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let call = json["call"] as? [String: Any],
            let audioId = call["audioId"] as? String,
            !audioId.isEmpty,
            let audioURL = IntercomCallManager.bridgeAudioURL(admin: admin, audioId: audioId) else {
        NSLog("[IntercomAudio] answer had no audio id")
        return
      }
      DispatchQueue.main.async {
        IntercomBridgeAudio.shared.start(url: audioURL)
      }
    }.resume()
  }

  static func bridgeAudioURL(admin: String, audioId: String) -> String? {
    var root = admin.trimmingCharacters(in: .whitespacesAndNewlines)
    while root.hasSuffix("/") { root.removeLast() }
    if root.hasPrefix("https://") {
      root = "wss://" + root.dropFirst("https://".count)
    } else if root.hasPrefix("http://") {
      root = "ws://" + root.dropFirst("http://".count)
    } else {
      return nil
    }
    let encoded = audioId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? audioId
    return "\(root)/ws/intercom-audio?id=\(encoded)"
  }
}
