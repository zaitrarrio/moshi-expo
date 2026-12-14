package expo.modules.moshiaudio

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.util.Base64
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import kotlin.math.sqrt

/**
 * Duplex audio for moshi-expo: AudioRecord (VOICE_COMMUNICATION = system
 * AEC where available) + AudioTrack, 24 kHz mono, 80 ms frames
 * (1920 float32 samples, base64 across the bridge).
 */
class MoshiAudioModule : Module() {
  private var sampleRate = 24000
  private val frameSamples get() = sampleRate * 80 / 1000
  @Volatile private var running = false
  private var record: AudioRecord? = null
  private var track: AudioTrack? = null
  private var captureThread: Thread? = null
  private var playbackThread: Thread? = null
  private val playbackQueue = LinkedBlockingQueue<FloatArray>(16)
  @Volatile private var underruns = 0
  @Volatile private var dropped = 0

  override fun definition() = ModuleDefinition {
    Name("MoshiAudio")
    Events("onMicFrame")

    AsyncFunction("requestMicPermission") { promise: Promise ->
      val ctx = appContext.reactContext
      val granted = ctx != null && ContextCompat.checkSelfPermission(
        ctx, Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED
      // Runtime request is driven from JS via PermissionsAndroid; here we
      // only report current state.
      promise.resolve(granted)
    }

    AsyncFunction("start") { rate: Double, promise: Promise ->
      try {
        startAudio(rate.toInt())
        promise.resolve(status())
      } catch (e: Exception) {
        promise.reject("ERR_AUDIO_START", e.message, e)
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      stopAudio()
      promise.resolve(null)
    }

    Function("enqueuePlayback") { pcmBase64: String ->
      val bytes = Base64.decode(pcmBase64, Base64.DEFAULT)
      val floats = FloatArray(bytes.size / 4)
      ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(floats)
      if (!playbackQueue.offer(floats)) {
        playbackQueue.poll() // drop oldest, count it
        dropped++
        playbackQueue.offer(floats)
      }
    }

    Function("clearPlayback") {
      playbackQueue.clear()
      track?.pause(); track?.flush(); track?.play()
    }

    Function("getStatus") { status() }
  }

  private fun status(): Map<String, Any> = mapOf(
    "running" to running,
    "sampleRate" to sampleRate,
    "voiceProcessing" to true, // VOICE_COMMUNICATION source
    "underruns" to underruns,
    "droppedFrames" to dropped,
  )

  private fun startAudio(rate: Int) {
    if (running) return
    sampleRate = rate
    val minBuf = AudioRecord.getMinBufferSize(
      rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT
    )
    record = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
      rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT,
      maxOf(minBuf, frameSamples * 4 * 4)
    ).also { check(it.state == AudioRecord.STATE_INITIALIZED) { "AudioRecord init failed" } }

    track = AudioTrack.Builder()
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      .setAudioFormat(
        AudioFormat.Builder()
          .setSampleRate(rate)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
          .build()
      )
      .setBufferSizeInBytes(frameSamples * 4 * 4)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()

    running = true
    record?.startRecording()
    track?.play()

    captureThread = Thread {
      val buf = FloatArray(frameSamples)
      while (running) {
        var read = 0
        while (read < frameSamples && running) {
          val n = record?.read(buf, read, frameSamples - read, AudioRecord.READ_BLOCKING) ?: -1
          if (n <= 0) break
          read += n
        }
        if (read < frameSamples) continue
        var sum = 0.0
        for (v in buf) sum += v * v
        val rms = sqrt(sum / buf.size)
        val bytes = ByteBuffer.allocate(buf.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        bytes.asFloatBuffer().put(buf)
        sendEvent(
          "onMicFrame",
          mapOf(
            "pcm" to Base64.encodeToString(bytes.array(), Base64.NO_WRAP),
            "rms" to rms,
            "t" to System.currentTimeMillis().toDouble(),
          )
        )
      }
    }.apply { name = "moshi-capture"; start() }

    playbackThread = Thread {
      while (running) {
        val frame = playbackQueue.poll(200, java.util.concurrent.TimeUnit.MILLISECONDS)
        if (frame == null) {
          if (running) underruns++
          continue
        }
        track?.write(frame, 0, frame.size, AudioTrack.WRITE_BLOCKING)
      }
    }.apply { name = "moshi-playback"; start() }
  }

  private fun stopAudio() {
    running = false
    captureThread?.join(500); playbackThread?.join(500)
    record?.stop(); record?.release(); record = null
    track?.stop(); track?.release(); track = null
    playbackQueue.clear()
  }
}
