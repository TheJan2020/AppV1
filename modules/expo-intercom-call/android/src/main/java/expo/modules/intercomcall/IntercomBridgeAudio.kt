package expo.modules.intercomcall

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import kotlin.math.max
import kotlin.math.min

internal object IntercomBridgeAudio {
  private const val TAG = "IntercomAudio"
  private val client = OkHttpClient.Builder()
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .pingInterval(15, TimeUnit.SECONDS)
    .build()

  private var appContext: Context? = null
  private var socket: WebSocket? = null
  private var wantedUrl = ""
  private var micWanted = false
  private var retries = 0
  private var player: AudioTrack? = null
  private var recorder: AudioRecord? = null
  private val capturing = AtomicBoolean(false)
  private var sentMic = false
  private var heardDoor = false

  fun attach(context: Context) {
    appContext = context.applicationContext
  }

  @Synchronized
  fun prepare(url: String) {
    val next = url.trim()
    if (next.isEmpty()) return
    if (wantedUrl == next && socket != null) return
    micWanted = false
    stop(clearWanted = false)
    wantedUrl = next
    retries = 0
    sentMic = false
    heardDoor = false
    Log.i(TAG, "prepare $next")
    openSocket(next)
  }

  @Synchronized
  fun start(url: String) {
    val next = url.trim()
    if (next.isEmpty()) return
    micWanted = true
    if (wantedUrl == next && socket != null) {
      startEngine()
      return
    }
    stop(clearWanted = false)
    wantedUrl = next
    micWanted = true
    retries = 0
    sentMic = false
    heardDoor = false
    Log.i(TAG, "start $next")
    openSocket(next)
    startEngine()
  }

  @Synchronized
  fun stop() {
    stop(clearWanted = true)
  }

  private fun stop(clearWanted: Boolean) {
    if (clearWanted) {
      wantedUrl = ""
      micWanted = false
    }
    retries = 0
    try { socket?.close(1000, "stop") } catch (_: Exception) {}
    socket = null
    stopEngine()
    if (clearWanted) Log.i(TAG, "stopped")
  }

  private fun openSocket(url: String) {
    val request = Request.Builder().url(url).build()
    socket = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        retries = 0
        Log.i(TAG, "socket open")
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        if (bytes.size == 0) return
        if (!heardDoor) {
          heardDoor = true
          Log.i(TAG, "door audio bytes=${bytes.size}")
        }
        play(bytes.toByteArray())
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        reconnect(webSocket)
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        Log.w(TAG, "socket closed: ${t.message}")
        reconnect(webSocket)
      }
    })
  }

  private fun reconnect(failed: WebSocket) {
    synchronized(this) {
      if (socket !== failed || wantedUrl.isEmpty()) return
      retries += 1
      if (retries > 8) {
        Log.w(TAG, "socket gave up")
        return
      }
      socket = null
      val url = wantedUrl
      thread {
        try { Thread.sleep(200) } catch (_: Exception) {}
        synchronized(this) {
          if (wantedUrl == url && socket == null) openSocket(url)
        }
      }
    }
  }

  private fun startEngine() {
    val context = appContext ?: return
    if (!micWanted) return
    stopEngine()
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    audio.mode = AudioManager.MODE_IN_COMMUNICATION
    @Suppress("DEPRECATION")
    audio.isSpeakerphoneOn = true

    val playMin = AudioTrack.getMinBufferSize(8000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val track = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setSampleRate(8000)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .build()
      )
      .setBufferSizeInBytes(max(playMin, 1600))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    track.play()
    player = track

    val recMin = AudioRecord.getMinBufferSize(8000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val rec = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
      8000,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      max(recMin, 1600)
    )
    if (rec.state != AudioRecord.STATE_INITIALIZED) {
      Log.w(TAG, "mic not ready")
      rec.release()
      return
    }
    recorder = rec
    rec.startRecording()
    capturing.set(true)
    thread(name = "pw-intercom-mic") {
      val pcm = ShortArray(160)
      val mulaw = ByteArray(160)
      while (capturing.get()) {
        val read = rec.read(pcm, 0, pcm.size)
        if (read <= 0) continue
        for (i in 0 until read) mulaw[i] = encodeMulaw(pcm[i].toInt())
        val frame = if (read == 160) mulaw.copyOf() else mulaw.copyOf(read)
        send(frame)
      }
    }
    Log.i(TAG, "mic on")
  }

  private fun stopEngine() {
    capturing.set(false)
    try { recorder?.stop() } catch (_: Exception) {}
    try { recorder?.release() } catch (_: Exception) {}
    recorder = null
    try { player?.stop() } catch (_: Exception) {}
    try { player?.release() } catch (_: Exception) {}
    player = null
    val context = appContext ?: return
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    audio.mode = AudioManager.MODE_NORMAL
    @Suppress("DEPRECATION")
    audio.isSpeakerphoneOn = false
  }

  private fun send(frame: ByteArray) {
    val ws = socket ?: return
    if (!sentMic) {
      sentMic = true
      Log.i(TAG, "mic sending")
    }
    ws.send(ByteString.of(*frame))
  }

  private fun play(mulaw: ByteArray) {
    val track = player ?: return
    val pcm = ShortArray(mulaw.size)
    for (i in mulaw.indices) pcm[i] = decodeMulaw(mulaw[i])
    try { track.write(pcm, 0, pcm.size) } catch (_: Exception) {}
  }

  private fun encodeMulaw(sampleIn: Int): Byte {
    var sample = sampleIn
    val sign = if (sample < 0) 0x80 else 0
    if (sample < 0) sample = -sample
    if (sample > 32635) sample = 32635
    sample += 0x84
    var exponent = 7
    var mask = 0x4000
    while (exponent > 0 && sample and mask == 0) {
      exponent -= 1
      mask = mask shr 1
    }
    val mantissa = (sample shr (exponent + 3)) and 0x0F
    return (sign or (exponent shl 4) or mantissa).inv().toByte()
  }

  private fun decodeMulaw(mulaw: Byte): Short {
    val value = mulaw.toInt().inv()
    val sign = value and 0x80
    val exponent = (value shr 4) and 0x07
    val mantissa = value and 0x0F
    var sample = ((mantissa shl 3) + 0x84) shl exponent
    sample -= 0x84
    if (sign != 0) sample = -sample
    return min(32767, max(-32768, sample)).toShort()
  }
}
