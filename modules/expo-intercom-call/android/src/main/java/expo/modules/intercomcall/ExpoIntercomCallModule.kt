package expo.modules.intercomcall

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ExpoIntercomCallModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoIntercomCall")

    Events("onVoipToken", "onIncoming", "onAnswer", "onDecline", "onHangup")

    OnCreate {
      emitter = { name, body -> sendEvent(name, body) }
      val context = appContext.reactContext ?: appContext.currentActivity
      if (context != null) IntercomBridgeAudio.attach(context)
    }

    OnDestroy {
      emitter = null
    }

    Function("isAvailable") {
      true
    }

    Function("configure") { adminUrl: String, userId: String, userName: String, token: String ->
      val context = appContext.reactContext ?: appContext.currentActivity ?: return@Function null
      IntercomBridgeAudio.attach(context)
      IntercomCallStore.configure(context, adminUrl, userId, userName, token)
    }

    Function("getVoipToken") {
      null as String?
    }

    Function("hasPending") {
      val context = appContext.reactContext ?: appContext.currentActivity
      context != null && IntercomCallStore.hasPending(context)
    }

    Function("consumePending") {
      val context = appContext.reactContext ?: appContext.currentActivity
      if (context == null) null else IntercomCallStore.consumePending(context)
    }

    Function("reportIncoming") { callId: String, label: String, audioId: String ->
      val context = currentContext() ?: return@Function null
      IntercomBridgeAudio.attach(context)
      IntercomCallStore.setPending(context, "incoming", callId, label)
      if (audioId.isNotBlank()) {
        IntercomCallStore.setAudioId(context, audioId)
        val url = bridgeAudioUrl(IntercomCallStore.adminUrl(context), audioId)
        if (url.isNotEmpty()) IntercomBridgeAudio.prepare(url)
      }
      IntercomCallNotifier.show(context, callId, label)
      try {
        context.startActivity(IncomingCallActivity.intent(context, callId, label))
      } catch (_: Exception) {
        // Full-screen notification still launches the activity on a locked phone
      }
    }

    Function("endCall") { reason: String ->
      val context = currentContext() ?: return@Function null
      IntercomBridgeAudio.stop()
      IntercomCallNotifier.cancel(context)
      IntercomCallStore.consumePending(context)
    }

    Function("prepareBridgeAudio") { url: String ->
      val context = currentContext()
      if (context != null) IntercomBridgeAudio.attach(context)
      IntercomBridgeAudio.prepare(url)
    }

    Function("startBridgeAudio") { url: String ->
      val context = currentContext()
      if (context != null) IntercomBridgeAudio.attach(context)
      IntercomBridgeAudio.start(url)
    }

    Function("stopBridgeAudio") {
      IntercomBridgeAudio.stop()
    }
  }

  private fun currentContext(): Context? {
    return appContext.reactContext ?: appContext.currentActivity
  }

  private fun bridgeAudioUrl(adminUrl: String, audioId: String): String {
    var root = adminUrl.trim().trimEnd('/')
    root = when {
      root.startsWith("https://") -> "wss://" + root.removePrefix("https://")
      root.startsWith("http://") -> "ws://" + root.removePrefix("http://")
      else -> return ""
    }
    return "$root/ws/intercom-audio?id=${java.net.URLEncoder.encode(audioId, "UTF-8")}"
  }

  companion object {
    @Volatile
    private var emitter: ((String, Map<String, Any>) -> Unit)? = null

    fun emit(name: String, body: Map<String, Any>) {
      emitter?.invoke(name, body)
    }
  }
}
