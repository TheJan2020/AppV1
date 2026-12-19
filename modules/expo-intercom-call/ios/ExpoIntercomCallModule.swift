import ExpoModulesCore

public class ExpoIntercomCallModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ExpoIntercomCall")

    Events("onVoipToken", "onIncoming", "onAnswer", "onDecline", "onHangup")

    OnCreate {
      IntercomCallManager.shared.start()
      IntercomCallManager.shared.emit = { [weak self] name, body in
        self?.sendEvent(name, body)
      }
    }

    Function("isAvailable") { () -> Bool in
      true
    }

    Function("configure") { (adminUrl: String, userId: String, userName: String, token: String) in
      IntercomCallManager.shared.configure(adminUrl: adminUrl, userId: userId, userName: userName, token: token)
    }

    Function("getVoipToken") { () -> String? in
      IntercomCallManager.shared.voipToken()
    }

    Function("hasPending") { () -> Bool in
      IntercomCallManager.shared.hasPending()
    }

    Function("consumePending") { () -> [String: Any]? in
      IntercomCallManager.shared.consumePending()
    }

    Function("reportIncoming") { (callId: String, label: String, audioId: String) in
      IntercomCallManager.shared.reportIncoming(callId: callId, label: label, event: "ringing")
      let admin = UserDefaults.standard.string(forKey: "pw.intercom.adminUrl") ?? ""
      if !audioId.isEmpty, let url = IntercomCallManager.bridgeAudioURL(admin: admin, audioId: audioId) {
        IntercomBridgeAudio.shared.prepare(url: url)
      }
    }

    Function("endCall") { (reason: String) in
      IntercomCallManager.shared.endCall(named: reason)
    }

    Function("prepareBridgeAudio") { (url: String) in
      IntercomBridgeAudio.shared.prepare(url: url)
    }

    Function("startBridgeAudio") { (url: String) in
      IntercomBridgeAudio.shared.start(url: url)
    }

    Function("stopBridgeAudio") { () in
      IntercomBridgeAudio.shared.stop()
    }
  }
}
