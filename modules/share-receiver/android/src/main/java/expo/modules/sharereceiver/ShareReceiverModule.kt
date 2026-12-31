package expo.modules.sharereceiver

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * SPENDLY-805: "Share to Spendly". Turns an ACTION_SEND / ACTION_SEND_MULTIPLE
 * intent into a plain map JS can read, copying every shared stream into the
 * app cache first (the sender's URI grant only lasts as long as the intent).
 *
 * Delivery is exactly once per intent: a consumed intent carries a marker
 * extra, so an activity recreated from the same task (recents, rotation,
 * process restart) never re-imports the same receipt.
 *
 * Cold start: the activity's launch intent is read on module creation and on
 * `getInitialShare()`. Warm start: `OnNewIntent` (launchMode singleTask) emits
 * `onShare`. `OnActivityEntersForeground` covers an activity recreated while
 * the process stayed alive.
 */
class ShareReceiverModule : Module() {
  private var pendingShare: Map<String, Any?>? = null

  override fun definition() = ModuleDefinition {
    Name("ShareReceiver")
    Events(ON_SHARE_EVENT)

    OnCreate {
      captureActivityIntent(emit = false)
    }

    OnNewIntent { intent ->
      consume(intent, emit = true)
    }

    OnActivityEntersForeground {
      captureActivityIntent(emit = true)
    }

    /** Cheap and synchronous: lets route restoration know a share launched the app. */
    Function("hasPendingShare") {
      pendingShare != null || isUnconsumedShare(appContext.currentActivity?.intent)
    }

    AsyncFunction("getInitialShare") {
      captureActivityIntent(emit = false)
      val share = pendingShare
      pendingShare = null
      share
    }

    /** Deletes every file this module copied into the cache. */
    AsyncFunction("clearSharedFiles") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      sharedDir(context).deleteRecursively()
    }
  }

  private fun captureActivityIntent(emit: Boolean) {
    val intent = appContext.currentActivity?.intent ?: return
    consume(intent, emit)
  }

  private fun consume(intent: Intent, emit: Boolean) {
    if (!isUnconsumedShare(intent)) return
    intent.putExtra(EXTRA_CONSUMED, true)
    val context = appContext.reactContext ?: return
    val share = ShareIntentReader(context).read(intent)
    pendingShare = share
    if (emit && share != null) {
      sendEvent(ON_SHARE_EVENT, share)
    }
  }

  private fun isUnconsumedShare(intent: Intent?): Boolean {
    if (intent == null) return false
    if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return false
    return !intent.getBooleanExtra(EXTRA_CONSUMED, false)
  }

  companion object {
    const val ON_SHARE_EVENT = "onShare"
    private const val EXTRA_CONSUMED = "expo.modules.sharereceiver.CONSUMED"

    fun sharedDir(context: Context): File = File(context.cacheDir, "spendly_shared")
  }
}

/** Reads one share intent into the JS payload. Null when nothing usable was shared. */
internal class ShareIntentReader(private val context: Context) {
  fun read(intent: Intent): Map<String, Any?>? {
    val action = when (intent.action) {
      Intent.ACTION_SEND -> "send"
      Intent.ACTION_SEND_MULTIPLE -> "send_multiple"
      else -> return null
    }

    val text = readText(intent)
    val html = intent.getStringExtra(Intent.EXTRA_HTML_TEXT)?.takeIf { it.isNotBlank() }
    val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.takeIf { it.isNotBlank() }
    val files = readStreams(intent)
      .take(MAX_FILES)
      .mapNotNull { uri -> copyToCache(uri, intent.type) }

    if (text == null && html == null && files.isEmpty()) return null

    return mapOf(
      "id" to UUID.randomUUID().toString(),
      "action" to action,
      "mimeType" to intent.type,
      "text" to text,
      "html" to html,
      "subject" to subject,
      "files" to files,
      "receivedAtMs" to System.currentTimeMillis(),
    )
  }

  private fun readText(intent: Intent): String? {
    val raw = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: return null
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    return if (trimmed.length > MAX_TEXT_CHARS) trimmed.substring(0, MAX_TEXT_CHARS) else trimmed
  }

  @Suppress("DEPRECATION")
  private fun readStreams(intent: Intent): List<Uri> {
    return try {
      if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
        val uris = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
        }
        uris?.filterNotNull() ?: emptyList()
      } else {
        val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        }
        listOfNotNull(uri)
      }
    } catch (_: Exception) {
      emptyList()
    }
  }

  /**
   * Copies a content URI into the cache. Returns null for unsupported types,
   * unreadable streams and files over [MAX_FILE_BYTES]; the share still goes
   * through with its other parts.
   */
  private fun copyToCache(uri: Uri, intentType: String?): Map<String, Any?>? {
    val resolver = context.contentResolver
    val mimeType = (resolver.getType(uri) ?: intentType ?: "").lowercase()
    if (!isSupportedFileType(mimeType)) return null

    var displayName = "shared"
    var declaredSize = -1L
    try {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (nameIndex >= 0) cursor.getString(nameIndex)?.let { displayName = it }
          val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
          if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) declaredSize = cursor.getLong(sizeIndex)
        }
      }
    } catch (_: Exception) {
      // Some providers refuse metadata queries; the stream may still open.
    }
    if (declaredSize > MAX_FILE_BYTES) return null

    val safeName = displayName.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80).ifEmpty { "shared" }
    val dir = ShareReceiverModule.sharedDir(context).apply { mkdirs() }
    val target = File(dir, "${UUID.randomUUID()}_$safeName")

    return try {
      var copied = 0L
      val input = resolver.openInputStream(uri) ?: return null
      input.use { stream ->
        FileOutputStream(target).use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = stream.read(buffer)
            if (read < 0) break
            copied += read
            if (copied > MAX_FILE_BYTES) {
              target.delete()
              return null
            }
            output.write(buffer, 0, read)
          }
          output.flush()
        }
      }
      if (copied == 0L) {
        target.delete()
        return null
      }
      mapOf(
        "uri" to Uri.fromFile(target).toString(),
        "mimeType" to mimeType,
        "name" to displayName,
        "size" to copied,
      )
    } catch (_: Exception) {
      target.delete()
      null
    }
  }

  private fun isSupportedFileType(mimeType: String): Boolean {
    return mimeType.startsWith("image/") || mimeType == "application/pdf"
  }

  companion object {
    const val MAX_FILES = 5
    const val MAX_TEXT_CHARS = 20_000
    const val MAX_FILE_BYTES = 25L * 1024 * 1024
  }
}
