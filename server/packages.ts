import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { buildZipBuffer } from './zipBuilder.ts';
import type { ClientTarget, HostFolderEntry, ReleaseArtifactInfo } from '../src/types/media.ts';

export const RELEASE_VERSION = '1.1.266';
const [verMaj = 1, verMin = 0, verPat = 0] = RELEASE_VERSION.split('.').map(
  (part) => parseInt(part, 10) || 0
);
export const RELEASE_VERSION_CODE = Math.max(1, verMaj * 10000 + verMin * 100 + verPat);

export interface PackageBuildOptions {
  target: ClientTarget;
  serverUrl: string;
  lanUrl: string;
  externalUrl: string;
  serverName: string;
  hostFolders?: HostFolderEntry[];
}

interface ZipEntrySpec {
  name: string;
  content: string;
}

function sanitizeSafeUrl(raw: string, fallback: string): string {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallback;
    }
    return parsed.toString().replace(/[\r\n"'`$;&|<>]/g, '').replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

function appendReleaseChecksums(
  rootFolder: string,
  files: ZipEntrySpec[],
  releaseNotes: string
): ZipEntrySpec[] {
  const baseFiles: ZipEntrySpec[] = [
    ...files,
    { name: `${rootFolder}/RELEASE-NOTES.md`, content: releaseNotes },
  ];
  const checksumLines = baseFiles.map((file) => {
    const digest = crypto.createHash('sha256').update(file.content, 'utf8').digest('hex');
    return `${digest}  ${file.name}`;
  });
  return [
    ...baseFiles,
    {
      name: `${rootFolder}/SHA256SUMS.txt`,
      content: `${checksumLines.join('\n')}\n`,
    },
  ];
}

function buildDlnaForegroundServiceKotlin(packageName: string): string {
  return `package ${packageName}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class DlnaForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "playon_dlna_playback"
        const val NOTIFICATION_ID = 4201
        const val PREFS_NAME = "playon_dlna_state"
        const val KEY_STATE = "active_session_json"
        const val BROADCAST_EVENT = "${packageName}.DLNA_EVENT"

        const val ACTION_UPDATE = "${packageName}.action.DLNA_UPDATE"
        const val ACTION_TOGGLE = "${packageName}.action.DLNA_TOGGLE"
        const val ACTION_NEXT = "${packageName}.action.DLNA_NEXT"
        const val ACTION_TOGGLE_CONTINUOUS = "${packageName}.action.DLNA_TOGGLE_CONTINUOUS"
        const val ACTION_STOP = "${packageName}.action.DLNA_STOP"
        const val ACTION_CLEAR = "${packageName}.action.DLNA_CLEAR"
        const val EXTRA_PAYLOAD = "payload"
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var mediaSession: MediaSession? = null
    private var stateJson: JSONObject? = null
    private var cachedCoverUrl: String = ""
    private var cachedCoverBitmap: Bitmap? = null
    private var lastClientUpdateAt: Long = 0L
    private var hasPlayed: Boolean = false
    private var maxObservedPosSec: Int = 0
    private var consecutiveIdleCount: Int = 0
    @Volatile
    private var isStopping: Boolean = false
    @Volatile
    private var isAdvancing: Boolean = false

    private val backgroundPollRunnable = object : Runnable {
        override fun run() {
            if (isStopping) return
            val current = stateJson ?: return
            // Only poll directly from the native service when the WebView app is closed or backgrounded
            if (System.currentTimeMillis() - lastClientUpdateAt > 10000L) {
                pollServerStatus(current)
            }
            mainHandler.postDelayed(this, 6000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        initMediaSession()
        val saved = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_STATE, "")
        if (!saved.isNullOrBlank()) {
            try {
                stateJson = JSONObject(saved)
            } catch (_: Exception) {
                stateJson = null
            }
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = manager.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Lecture DLNA sur TV",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Contrôles persistants pendant la diffusion sur votre téléviseur."
                    setShowBadge(false)
                    enableLights(false)
                    enableVibration(false)
                    setSound(null, null)
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    private fun initMediaSession() {
        try {
            val session = MediaSession(this, "PlayOnDlnaSession")
            session.setCallback(object : MediaSession.Callback() {
                override fun onPlay() {
                    handleRemoteCommand("play")
                }

                override fun onPause() {
                    handleRemoteCommand("pause")
                }

                override fun onStop() {
                    handleStopCompletely()
                }

                override fun onSkipToNext() {
                    handleNextEpisode()
                }

                override fun onSeekTo(pos: Long) {
                    val sec = (pos / 1000L).coerceAtLeast(0L).toInt()
                    handleSeek(sec)
                }
            })
            session.isActive = true
            mediaSession = session
        } catch (_: Exception) {
            mediaSession = null
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_UPDATE -> {
                isStopping = false
                val payload = intent.getStringExtra(EXTRA_PAYLOAD)
                if (!payload.isNullOrBlank()) {
                    try {
                        val incoming = JSONObject(payload)
                        val prevMediaId = stateJson?.optString("mediaId", "") ?: ""
                        val nextMediaId = incoming.optString("mediaId", "")
                        if (prevMediaId != nextMediaId) {
                            hasPlayed = incoming.optString("status") == "playing"
                            maxObservedPosSec = incoming.optInt("positionSec", 0)
                            consecutiveIdleCount = 0
                        } else {
                            if (incoming.optString("status") == "playing") {
                                hasPlayed = true
                                consecutiveIdleCount = 0
                            }
                            val p = incoming.optInt("positionSec", 0)
                            if (p > maxObservedPosSec) maxObservedPosSec = p
                        }
                        stateJson = incoming
                        lastClientUpdateAt = System.currentTimeMillis()
                        persistState(incoming)
                        maybeLoadCoverAndRefresh(incoming)
                        promoteForeground(buildNotification(incoming))
                        mainHandler.removeCallbacks(backgroundPollRunnable)
                        mainHandler.postDelayed(backgroundPollRunnable, 6000L)
                    } catch (_: Exception) {
                        // Ignore malformed JSON update
                    }
                }
            }
            ACTION_TOGGLE -> {
                val isPlaying = stateJson?.optString("status") == "playing"
                handleRemoteCommand(if (isPlaying) "pause" else "play")
            }
            ACTION_NEXT -> {
                handleNextEpisode()
            }
            ACTION_TOGGLE_CONTINUOUS -> {
                handleToggleContinuous()
            }
            ACTION_STOP -> {
                handleStopCompletely()
                return START_NOT_STICKY
            }
            ACTION_CLEAR -> {
                clearStateAndStopService()
                return START_NOT_STICKY
            }
            null -> {
                // Restarted by Android after system kill (START_STICKY): restore persistent notification
                val restored = stateJson
                if (restored != null) {
                    isStopping = false
                    maybeLoadCoverAndRefresh(restored)
                    promoteForeground(buildNotification(restored))
                    mainHandler.removeCallbacks(backgroundPollRunnable)
                    mainHandler.postDelayed(backgroundPollRunnable, 6000L)
                } else {
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep DLNA foreground service alive even if user swipes PlayOn out of Recents by mistake.
        val current = stateJson
        if (current != null && !isStopping) {
            promoteForeground(buildNotification(current))
        }
        super.onTaskRemoved(rootIntent)
    }

    private fun promoteForeground(notification: Notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
            try {
                val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.notify(NOTIFICATION_ID, notification)
            } catch (_: Exception) {}
        }
    }

    private fun persistState(json: JSONObject) {
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_STATE, json.toString())
                .apply()
        } catch (_: Exception) {}
    }

    private fun clearStateAndStopService() {
        isStopping = true
        mainHandler.removeCallbacks(backgroundPollRunnable)
        stateJson = null
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_STATE)
                .apply()
        } catch (_: Exception) {}
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {}
        try {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.cancel(NOTIFICATION_ID)
        } catch (_: Exception) {}
        stopSelf()
    }

    private fun formatTime(totalSec: Int): String {
        val safe = totalSec.coerceAtLeast(0)
        val h = safe / 3600
        val m = (safe % 3600) / 60
        val s = safe % 60
        val mm = if (m < 10) "0" + m else "" + m
        val ss = if (s < 10) "0" + s else "" + s
        return if (h > 0) "" + h + ":" + mm + ":" + ss else "" + mm + ":" + ss
    }

    private fun resolveFullUrl(baseUrl: String, rawUrl: String): String {
        if (rawUrl.isBlank()) return ""
        if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) return rawUrl
        val cleanBase = baseUrl.trimEnd('/')
        if (cleanBase.isBlank()) return ""
        val cleanPath = if (rawUrl.startsWith("/")) rawUrl else "/" + rawUrl
        return cleanBase + cleanPath
    }

    private fun maybeLoadCoverAndRefresh(json: JSONObject) {
        val fullCoverUrl = resolveFullUrl(
            json.optString("serverUrl", ""),
            json.optString("coverUrl", "")
        )
        if (fullCoverUrl.isBlank() || fullCoverUrl == cachedCoverUrl) {
            return
        }
        executor.execute {
            try {
                val conn = (URL(fullCoverUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                    instanceFollowRedirects = true
                }
                val code = conn.responseCode
                if (code in 200..299) {
                    conn.inputStream.use { input ->
                        val bitmap = BitmapFactory.decodeStream(input)
                        if (bitmap != null) {
                            cachedCoverUrl = fullCoverUrl
                            cachedCoverBitmap = bitmap
                            mainHandler.post {
                                val latest = stateJson
                                if (latest != null && !isStopping) {
                                    refreshNotification(latest)
                                }
                            }
                        }
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {}
        }
    }

    private fun refreshNotification(json: JSONObject) {
        try {
            val notification = buildNotification(json)
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(NOTIFICATION_ID, notification)
        } catch (_: Exception) {}
    }

    private fun buildServicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, DlnaForegroundService::class.java).apply {
            this.action = action
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getService(this, requestCode, intent, flags)
    }

    private fun buildNotification(json: JSONObject): Notification {
        val deviceId = json.optString("deviceId", "")
        val deviceName = json.optString("deviceName", "Téléviseur DLNA")
        val title = json.optString("title", "PlayOn · DLNA")
        val subtitle = json.optString("subtitle", "")
        val status = json.optString("status", "playing")
        val isPlaying = status == "playing"
        val posSec = json.optInt("positionSec", 0).coerceAtLeast(0)
        val durSec = json.optInt("durationSec", 0).coerceAtLeast(0)
        val hasNext = json.optBoolean("hasNext", false)

        val timeSuffix = if (durSec > 0) formatTime(posSec) + " / " + formatTime(durSec) else ""
        val contentText = when {
            subtitle.isNotBlank() && timeSuffix.isNotBlank() -> subtitle + " · " + timeSuffix
            subtitle.isNotBlank() -> subtitle
            timeSuffix.isNotBlank() -> timeSuffix
            else -> "Connecté à " + deviceName
        }

        // Sync Android MediaSession so lock screen & notification shade show poster + timeline + buttons
        mediaSession?.let { session ->
            val metadataBuilder = MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, if (subtitle.isNotBlank()) subtitle else deviceName)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "PlayOn · " + deviceName)
            if (durSec > 0) {
                metadataBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, durSec.toLong() * 1000L)
            }
            cachedCoverBitmap?.let { bmp ->
                metadataBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, bmp)
                metadataBuilder.putBitmap(MediaMetadata.METADATA_KEY_ART, bmp)
            }
            session.setMetadata(metadataBuilder.build())

            val playbackActions =
                PlaybackState.ACTION_PLAY or
                    PlaybackState.ACTION_PAUSE or
                    PlaybackState.ACTION_PLAY_PAUSE or
                    PlaybackState.ACTION_STOP or
                    PlaybackState.ACTION_SEEK_TO or
                    (if (hasNext) PlaybackState.ACTION_SKIP_TO_NEXT else 0L)
            val pbState = if (isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
            session.setPlaybackState(
                PlaybackState.Builder()
                    .setActions(playbackActions)
                    .setState(pbState, posSec.toLong() * 1000L, if (isPlaying) 1f else 0f)
                    .build()
            )
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra("open_dlna", true)
            putExtra("device_id", deviceId)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val openPendingIntent = PendingIntent.getActivity(this, 4200, openIntent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val smallIcon = if (isPlaying) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
        builder
            .setSmallIcon(smallIcon)
            .setContentTitle(title)
            .setContentText(contentText)
            .setSubText("DLNA · " + deviceName)
            .setContentIntent(openPendingIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(Color.parseColor("#FB923C"))

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setColorized(true)
        }
        cachedCoverBitmap?.let { bmp ->
            builder.setLargeIcon(bmp)
        }
        if (durSec > 0) {
            builder.setProgress(durSec, posSec.coerceAtMost(durSec), false)
        }

        val toggleIcon = if (isPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val toggleLabel = if (isPlaying) "Pause" else "Lecture"
        val toggleAction = Notification.Action.Builder(
            toggleIcon,
            toggleLabel,
            buildServicePendingIntent(ACTION_TOGGLE, 4201)
        ).build()
        builder.addAction(toggleAction)

        var actionCount = 1
        if (hasNext) {
            val nextAction = Notification.Action.Builder(
                android.R.drawable.ic_media_next,
                "Suivant",
                buildServicePendingIntent(ACTION_NEXT, 4202)
            ).build()
            builder.addAction(nextAction)
            actionCount += 1
        }

        val stopAction = Notification.Action.Builder(
            android.R.drawable.ic_menu_close_clear_cancel,
            "Arrêter",
            buildServicePendingIntent(ACTION_STOP, 4203)
        ).build()
        builder.addAction(stopAction)
        actionCount += 1

        mediaSession?.let { session ->
            val compactIndices = if (actionCount >= 3) {
                intArrayOf(0, 1, actionCount - 1)
            } else {
                intArrayOf(0, actionCount - 1)
            }
            val style = Notification.MediaStyle()
                .setMediaSession(session.sessionToken)
                .setShowActionsInCompactView(*compactIndices)
            builder.setStyle(style)
        }

        return builder.build()
    }

    private fun broadcastEvent(
        action: String,
        deviceId: String,
        mediaId: String = "",
        autoAdvance: Boolean? = null
    ) {
        val intent = Intent(BROADCAST_EVENT).apply {
            setPackage(packageName)
            putExtra("action", action)
            putExtra("device_id", deviceId)
            putExtra("media_id", mediaId)
            if (autoAdvance != null) {
                putExtra("auto_advance", autoAdvance)
            }
        }
        sendBroadcast(intent)
    }

    private fun sendJsonRequest(
        method: String,
        urlString: String,
        authToken: String,
        body: JSONObject? = null
    ): JSONObject? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 6000
                readTimeout = 8000
                setRequestProperty("Accept", "application/json")
                if (authToken.isNotBlank()) {
                    setRequestProperty("Authorization", "Bearer " + authToken)
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    outputStream.use { out ->
                        out.write(body.toString().toByteArray(Charsets.UTF_8))
                    }
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code in 200..299 && text.isNotBlank()) JSONObject(text) else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun handleRemoteCommand(action: String) {
        val current = stateJson ?: return
        val deviceId = current.optString("deviceId", "")
        val serverUrl = current.optString("serverUrl", "").trimEnd('/')
        val authToken = current.optString("authToken", "")
        if (deviceId.isBlank()) return

        current.put("status", if (action == "play") "playing" else "paused")
        if (action == "play") {
            hasPlayed = true
            consecutiveIdleCount = 0
        }
        persistState(current)
        refreshNotification(current)
        broadcastEvent(action, deviceId, current.optString("mediaId", ""))

        if (serverUrl.isNotBlank()) {
            executor.execute {
                val payload = JSONObject()
                    .put("deviceId", deviceId)
                    .put("action", action)
                sendJsonRequest("POST", serverUrl + "/api/cast/dlna/command", authToken, payload)
            }
        }
    }

    private fun handleSeek(positionSec: Int) {
        val current = stateJson ?: return
        val deviceId = current.optString("deviceId", "")
        val serverUrl = current.optString("serverUrl", "").trimEnd('/')
        val authToken = current.optString("authToken", "")
        if (deviceId.isBlank()) return
        current.put("positionSec", positionSec)
        persistState(current)
        refreshNotification(current)
        if (serverUrl.isNotBlank()) {
            executor.execute {
                val payload = JSONObject()
                    .put("deviceId", deviceId)
                    .put("action", "seek")
                    .put("positionSec", positionSec)
                sendJsonRequest("POST", serverUrl + "/api/cast/dlna/command", authToken, payload)
            }
        }
    }

    private fun handleToggleContinuous() {
        val current = stateJson ?: return
        val deviceId = current.optString("deviceId", "")
        val serverUrl = current.optString("serverUrl", "").trimEnd('/')
        val authToken = current.optString("authToken", "")
        if (deviceId.isBlank()) return
        val nextValue = !current.optBoolean("autoAdvance", false)
        current.put("autoAdvance", nextValue)
        persistState(current)
        refreshNotification(current)
        broadcastEvent("toggle_continuous", deviceId, current.optString("mediaId", ""), nextValue)

        if (serverUrl.isNotBlank()) {
            executor.execute {
                val payload = JSONObject().put("autoAdvance", nextValue)
                sendJsonRequest(
                    "PATCH",
                    serverUrl + "/api/cast/dlna/active/" + deviceId,
                    authToken,
                    payload
                )
            }
        }
    }

    private fun handleNextEpisode() {
        val current = stateJson ?: return
        val deviceId = current.optString("deviceId", "")
        val serverUrl = current.optString("serverUrl", "").trimEnd('/')
        val authToken = current.optString("authToken", "")
        val expectedMediaId = current.optString("mediaId", "")
        if (deviceId.isBlank() || serverUrl.isBlank() || isAdvancing) return

        isAdvancing = true
        broadcastEvent("next", deviceId, expectedMediaId)
        executor.execute {
            try {
                val payload = JSONObject()
                    .put("deviceId", deviceId)
                    .put("expectedMediaId", expectedMediaId)
                    .put("autoAdvance", current.optBoolean("autoAdvance", true))
                val queueArr = current.optJSONArray("queueMediaIds")
                if (queueArr != null && queueArr.length() > 0) {
                    payload.put("queueMediaIds", queueArr)
                }
                val res = sendJsonRequest("POST", serverUrl + "/api/cast/dlna/advance", authToken, payload)
                val nextSession = res?.optJSONObject("session")
                if (nextSession != null) {
                    val merged = JSONObject(current.toString())
                    val newMediaId = nextSession.optString("mediaId", "")
                    merged.put("mediaId", newMediaId)
                    merged.put("title", nextSession.optString("title", merged.optString("title")))
                    merged.put("subtitle", nextSession.optString("subtitle", ""))
                    merged.put("coverUrl", nextSession.optString("coverUrl", ""))
                    merged.put("status", nextSession.optString("status", "playing"))
                    merged.put("positionSec", nextSession.optInt("positionSec", 0))
                    merged.put("durationSec", nextSession.optInt("durationSec", 0))
                    val nextQueue = nextSession.optJSONArray("queueMediaIds") ?: JSONArray()
                    var hasNextAfter = false
                    for (i in 0 until nextQueue.length()) {
                        if (nextQueue.optString(i) == newMediaId && i + 1 < nextQueue.length()) {
                            hasNextAfter = true
                            break
                        }
                    }
                    merged.put("hasNext", hasNextAfter)
                    stateJson = merged
                    hasPlayed = true
                    maxObservedPosSec = 0
                    consecutiveIdleCount = 0
                    persistState(merged)
                    mainHandler.post {
                        if (!isStopping) {
                            maybeLoadCoverAndRefresh(merged)
                            refreshNotification(merged)
                        }
                    }
                }
            } finally {
                isAdvancing = false
            }
        }
    }

    private fun handleStopCompletely() {
        val current = stateJson
        val deviceId = current?.optString("deviceId", "") ?: ""
        val serverUrl = current?.optString("serverUrl", "")?.trimEnd('/') ?: ""
        val authToken = current?.optString("authToken", "") ?: ""
        if (deviceId.isNotBlank()) {
            broadcastEvent("stop", deviceId, current?.optString("mediaId", "") ?: "")
        }
        if (deviceId.isNotBlank() && serverUrl.isNotBlank()) {
            executor.execute {
                val payload = JSONObject()
                    .put("deviceId", deviceId)
                    .put("action", "stop")
                    .put("forceDisconnect", true)
                sendJsonRequest("POST", serverUrl + "/api/cast/dlna/command", authToken, payload)
                mainHandler.post { clearStateAndStopService() }
            }
        } else {
            clearStateAndStopService()
        }
    }

    private fun pollServerStatus(current: JSONObject) {
        val deviceId = current.optString("deviceId", "")
        val serverUrl = current.optString("serverUrl", "").trimEnd('/')
        val authToken = current.optString("authToken", "")
        if (deviceId.isBlank() || serverUrl.isBlank() || isAdvancing) return

        executor.execute {
            val res = sendJsonRequest(
                "GET",
                serverUrl + "/api/cast/dlna/status/" + deviceId,
                authToken
            ) ?: return@execute

            val status = res.optString("status", "")
            if (status == "transitioning" || status.isBlank()) return@execute
            val pos = res.optInt("positionSec", -1)
            val dur = res.optInt("durationSec", 0)
            val active = stateJson ?: return@execute
            if (active.optString("deviceId") != deviceId) return@execute

            active.put("status", status)
            if (pos >= 0) {
                active.put("positionSec", pos)
                if (pos > maxObservedPosSec) maxObservedPosSec = pos
            }
            if (dur > 0) active.put("durationSec", dur)

            if (status == "playing") {
                hasPlayed = true
                consecutiveIdleCount = 0
            } else if (status == "paused") {
                consecutiveIdleCount = 0
            } else if (
                status == "idle" &&
                active.optBoolean("autoAdvance", active.optBoolean("hasNext", false)) &&
                active.optBoolean("hasNext", false) &&
                hasPlayed
            ) {
                val minThreshold = minOf(20, maxOf(5, (active.optInt("durationSec", 60) * 0.15).toInt()))
                if (maxObservedPosSec >= minThreshold) {
                    consecutiveIdleCount += 1
                    if (consecutiveIdleCount >= 2) {
                        consecutiveIdleCount = 0
                        handleNextEpisode()
                        return@execute
                    }
                }
            }
            persistState(active)
            mainHandler.post {
                if (!isStopping) refreshNotification(active)
            }
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(backgroundPollRunnable)
        try {
            mediaSession?.isActive = false
            mediaSession?.release()
        } catch (_: Exception) {}
        mediaSession = null
        executor.shutdownNow()
        super.onDestroy()
    }
}
`;
}

function buildPlayOnWebBundleUpdaterKotlin(packageName: string): string {
  return `package ${packageName}

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipInputStream

data class PlayOnWebBundleUpdate(
    val version: String,
    val downloadUrl: String,
    val checksumsUrl: String,
    val notes: String,
)

class PlayOnWebBundleUpdater(private val context: Context) {
    val webRoot = File(context.filesDir, "playon-web-current")

    fun ensureInstalled() {
        if (File(webRoot, "index.html").isFile) return
        val stage = File(context.filesDir, "playon-web-initial")
        stage.deleteRecursively()
        copyAssetDirectory("playon-web", stage)
        if (!File(stage, "index.html").isFile || !stage.renameTo(webRoot)) {
            stage.deleteRecursively()
            throw IllegalStateException("Le bundle Web PlayOn intégré est incomplet.")
        }
    }

    fun currentVersion(): String {
        val manifest = File(webRoot, "web-version.json")
        if (!manifest.isFile) return "0.0.0"
        return JSONObject(manifest.readText()).optString("version", "0.0.0")
    }

    fun isCompatible(serverVersion: String): Boolean =
        normalizeVersion(serverVersion) == normalizeVersion(currentVersion())

    fun checkCompatibleUpdate(serverUrl: String): Pair<String, PlayOnWebBundleUpdate?> {
        val parsedServerUrl = Uri.parse(serverUrl)
        val serverOrigin = parsedServerUrl.scheme + "://" + parsedServerUrl.authority
        val serverVersion = JSONObject(
            readText(serverOrigin + "/api/updates/check?force=1")
        ).optString("currentVersion")
        if (serverVersion.isBlank()) {
            throw IllegalStateException("Le serveur PlayOn n’a pas fourni sa version.")
        }

        val localVersion = currentVersion()
        if (normalizeVersion(serverVersion) == normalizeVersion(localVersion)) {
            return Pair(serverVersion, null)
        }

        val release = JSONObject(readText("https://api.github.com/repos/Gavosta/PlayOn/releases/latest"))
        val tag = release.optString("tag_name")
        if (normalizeVersion(serverVersion) != normalizeVersion(tag) || !isNewer(tag, localVersion)) {
            return Pair(serverVersion, null)
        }

        val assets = release.optJSONArray("assets") ?: return Pair(serverVersion, null)
        var bundleUrl: String? = null
        var checksumsUrl: String? = null
        for (index in 0 until assets.length()) {
            val asset = assets.getJSONObject(index)
            when (asset.optString("name")) {
                "playon-web-bundle.zip" -> bundleUrl = asset.optString("browser_download_url")
                "SHA256SUMS.txt" -> checksumsUrl = asset.optString("browser_download_url")
            }
        }
        if (bundleUrl.isNullOrBlank() || checksumsUrl.isNullOrBlank()) {
            return Pair(serverVersion, null)
        }
        return Pair(
            serverVersion,
            PlayOnWebBundleUpdate(tag, bundleUrl, checksumsUrl, release.optString("body")),
        )
    }

    fun install(update: PlayOnWebBundleUpdate) {
        val archive = File(context.cacheDir, "playon-web-bundle.zip")
        val stage = File(context.filesDir, "playon-web-stage")
        val backup = File(context.filesDir, "playon-web-backup")
        try {
            download(update.downloadUrl, archive)
            val expected = readText(update.checksumsUrl).lineSequence()
                .mapNotNull { line ->
                    val parts = line.trim().split(Regex("\\\\s+"), limit = 2)
                    if (parts.size == 2 && parts[1].trimStart('*') == archive.name) {
                        parts[0].lowercase()
                    } else null
                }
                .firstOrNull()
                ?: throw IllegalStateException("Le SHA-256 du bundle PlayOn manque dans la release.")
            if (sha256(archive) != expected) {
                throw IllegalStateException("Le contrôle SHA-256 du bundle PlayOn a échoué.")
            }

            stage.deleteRecursively()
            extractSafely(archive, stage)
            if (!File(stage, "index.html").isFile) {
                throw IllegalStateException("Le bundle OTA PlayOn ne contient pas index.html.")
            }
            val version = JSONObject(File(stage, "web-version.json").readText()).optString("version")
            if (normalizeVersion(version) != normalizeVersion(update.version)) {
                throw IllegalStateException("La version du bundle OTA ne correspond pas à la release.")
            }

            backup.deleteRecursively()
            if (webRoot.exists() && !webRoot.renameTo(backup)) {
                throw IllegalStateException("Impossible de sauvegarder le bundle PlayOn actuel.")
            }
            if (!stage.renameTo(webRoot)) {
                if (backup.exists()) backup.renameTo(webRoot)
                throw IllegalStateException("Impossible d’activer le nouveau bundle PlayOn.")
            }
            backup.deleteRecursively()
        } finally {
            archive.delete()
            stage.deleteRecursively()
        }
    }

    private fun readText(url: String): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 12000
            readTimeout = 30000
            setRequestProperty("User-Agent", "PlayOnAndroid")
            setRequestProperty("Accept", "application/vnd.github+json")
        }
        try {
            if (connection.responseCode !in 200..299) {
                throw IllegalStateException("Échec de vérification OTA PlayOn (HTTP " + connection.responseCode + ").")
            }
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }

    private fun download(url: String, destination: File) {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 60000
            setRequestProperty("User-Agent", "PlayOnAndroid")
        }
        try {
            if (connection.responseCode !in 200..299) {
                throw IllegalStateException("Téléchargement OTA PlayOn refusé (HTTP " + connection.responseCode + ").")
            }
            val maxBytes = 250L * 1024L * 1024L
            if (connection.contentLengthLong > maxBytes) {
                throw IllegalStateException("Le bundle OTA PlayOn dépasse la taille maximale autorisée.")
            }
            connection.inputStream.use { input ->
                FileOutputStream(destination).use { output ->
                    val buffer = ByteArray(16384)
                    var total = 0L
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > maxBytes) {
                            throw IllegalStateException("Le bundle OTA PlayOn dépasse la taille maximale autorisée.")
                        }
                        output.write(buffer, 0, count)
                    }
                }
            }
        } finally {
            connection.disconnect()
        }
    }

    private fun extractSafely(archive: File, destination: File) {
        destination.mkdirs()
        val root = destination.canonicalPath + File.separator
        var totalBytes = 0L
        var entryCount = 0
        ZipInputStream(archive.inputStream().buffered()).use { input ->
            while (true) {
                val entry = input.nextEntry ?: break
                entryCount++
                if (entryCount > 10000) throw IllegalStateException("Le bundle OTA contient trop de fichiers.")
                val output = File(destination, entry.name).canonicalFile
                if (!output.path.startsWith(root)) {
                    throw IllegalStateException("Le bundle OTA contient un chemin de fichier invalide.")
                }
                if (entry.isDirectory) {
                    output.mkdirs()
                } else {
                    output.parentFile?.mkdirs()
                    FileOutputStream(output).use { stream ->
                        val buffer = ByteArray(16384)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            totalBytes += count
                            if (totalBytes > 500L * 1024L * 1024L) {
                                throw IllegalStateException("Le bundle OTA PlayOn est trop volumineux une fois extrait.")
                            }
                            stream.write(buffer, 0, count)
                        }
                    }
                }
                input.closeEntry()
            }
        }
    }

    private fun copyAssetDirectory(assetPath: String, destination: File) {
        val children = context.assets.list(assetPath).orEmpty()
        if (children.isEmpty()) {
            destination.parentFile?.mkdirs()
            context.assets.open(assetPath).use { input ->
                FileOutputStream(destination).use { output -> input.copyTo(output) }
            }
            return
        }
        destination.mkdirs()
        for (child in children) {
            copyAssetDirectory(assetPath + "/" + child, File(destination, child))
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(16384)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun normalizeVersion(value: String): String =
        value.trim().removePrefix("v").removePrefix("V")

    private fun isNewer(candidate: String, current: String): Boolean {
        val candidateParts = normalizeVersion(candidate).split('.').map { it.toIntOrNull() ?: return false }
        val currentParts = normalizeVersion(current).split('.').map { it.toIntOrNull() ?: return false }
        if (candidateParts.size != 3 || currentParts.size != 3) return false
        for (index in 0..2) {
            if (candidateParts[index] != currentParts[index]) {
                return candidateParts[index] > currentParts[index]
            }
        }
        return false
    }
}
`;
}

export function buildCastReceiverHtml(serverName: string): string {
  const safeServerName =
    serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'PlayOn';

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="referrer" content="no-referrer" />
  <title>${safeServerName} — Google Cast Receiver v${RELEASE_VERSION}</title>
  <script src="https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js"></script>
  <style>
    :root {
      --bg: #090B10;
      --surface: #11151E;
      --accent: #FB923C;
      --text: #F4F5F7;
      --muted: #9AA3B2;
    }
    html, body {
      margin: 0;
      width: 100%;
      height: 100dvh;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      overflow: hidden;
    }
    cast-media-player {
      display: block;
      width: 100vw;
      height: 100dvh;
      --theme-hue: 25deg;
      --progress-color: var(--accent);
      --background-image: none;
      --background-color: var(--bg);
      --splash-image: none;
      --logo-image: none;
    }
    .po-watermark {
      position: fixed;
      top: max(20px, 4vh);
      left: max(24px, 4vw);
      z-index: 20;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px;
      border-radius: 12px;
      background: rgba(17, 21, 30, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .po-dot {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: linear-gradient(180deg, #FDE047 0%, #FB923C 55%, #FB7185 100%);
    }
  </style>
</head>
<body>
  <div class="po-watermark">
    <span class="po-dot"></span>
    <span>${safeServerName} · Récepteur Cast Privé</span>
  </div>
  <cast-media-player></cast-media-player>
  <script>
    (function () {
      const context = cast.framework.CastReceiverContext.getInstance();
      const playerManager = context.getPlayerManager();

      // Support HTTP 206 Byte-Range streams & short-lived query tickets
      const playbackConfig = new cast.framework.PlaybackConfig();
      playbackConfig.autoResumeDuration = 5;
      playbackConfig.manifestRequestHandler = function (requestInfo) {
        requestInfo.withCredentials = false;
      };
      playbackConfig.segmentRequestHandler = function (requestInfo) {
        requestInfo.withCredentials = false;
      };

      playerManager.setMessageInterceptor(
        cast.framework.messages.MessageType.LOAD,
        function (loadRequestData) {
          if (!loadRequestData || !loadRequestData.media) return loadRequestData;
          if (!loadRequestData.media.streamType) {
            loadRequestData.media.streamType = cast.framework.messages.StreamType.BUFFERED;
          }
          return loadRequestData;
        }
      );

      const options = new cast.framework.CastReceiverOptions();
      options.playbackConfig = playbackConfig;
      options.disableIdleTimeout = false;
      options.maxInactivity = 1200;
      context.start(options);
    })();
  </script>
</body>
</html>
`;
}

export interface PackageBuildResult {
  target: ClientTarget;
  rootFolder: string;
  filename: string;
  entries: ZipEntrySpec[];
  buffer: Buffer;
}

export function buildClientPackage(opts: PackageBuildOptions): {
  filename: string;
  buffer: Buffer;
} {
  const full = buildPackageDetails(opts);
  return { filename: full.filename, buffer: full.buffer };
}

export function buildPackageDetails(opts: PackageBuildOptions): PackageBuildResult {
  const safePrimaryUrl = sanitizeSafeUrl(opts.serverUrl, 'http://localhost:3000');
  const safeLanUrl = sanitizeSafeUrl(opts.lanUrl, safePrimaryUrl);
  const safeExternalUrl = opts.externalUrl
    ? sanitizeSafeUrl(opts.externalUrl, '')
    : '';
  const safeServerName =
    opts.serverName.replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'PlayOn';

  const configJson = JSON.stringify(
    {
      releaseVersion: RELEASE_VERSION,
      appName: safeServerName,
      hostOs: 'windows',
      primaryUrl: safePrimaryUrl,
      localhostUrl: 'http://localhost:3000',
      lanUrl: safeLanUrl,
      externalUrl: safeExternalUrl,
      zeroTelemetry: true,
      referrerPolicy: 'no-referrer',
    },
    null,
    2
  );

  switch (opts.target) {
    case 'windows-server': {
      const root = `PlayOn-v${RELEASE_VERSION}-Windows-Host`;
      const foldersJson = JSON.stringify(
        (opts.hostFolders || []).map((f) => ({
          label: f.label,
          path: f.path,
          defaultCategory: f.defaultCategory,
          visibility: f.visibility,
        })),
        null,
        2
      );

      const hostAdminCs = `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PlayOnHostAdmin
{
    class TimeoutWebClient : WebClient
    {
        private readonly int timeoutMs;
        public TimeoutWebClient(int timeoutMs)
        {
            this.timeoutMs = timeoutMs;
            this.Encoding = Encoding.UTF8;
        }
        protected override WebRequest GetWebRequest(Uri address)
        {
            var req = base.GetWebRequest(address);
            if (req != null)
            {
                req.Timeout = timeoutMs;
                var httpReq = req as HttpWebRequest;
                if (httpReq != null)
                {
                    httpReq.ReadWriteTimeout = timeoutMs;
                    httpReq.AllowAutoRedirect = true;
                }
            }
            return req;
        }
    }

    class TrayFriendlyForm : Form
    {
        private const int WM_ACTIVATE = 0x0006;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int WM_NCLBUTTONUP = 0x00A2;
        private const int WM_SYSCOMMAND = 0x0112;
        private const int WM_CAPTURECHANGED = 0x0215;
        private const int HTCLOSE = 20;
        private const int SC_CLOSE = 0xF060;

        private bool minimizeToTrayOnNextClose = false;

        public bool ConsumeMinimizeToTrayFlag()
        {
            bool value = minimizeToTrayOnNextClose;
            minimizeToTrayOnNextClose = false;
            return value;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCLBUTTONDOWN && m.WParam.ToInt32() == HTCLOSE)
            {
                minimizeToTrayOnNextClose = true;
            }
            else if (m.Msg == WM_NCLBUTTONUP && m.WParam.ToInt32() != HTCLOSE)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_CAPTURECHANGED)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_ACTIVATE && m.WParam == IntPtr.Zero)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_SYSCOMMAND && (m.WParam.ToInt32() & 0xFFF0) == SC_CLOSE)
            {
                minimizeToTrayOnNextClose = (m.LParam != IntPtr.Zero);
            }
            base.WndProc(ref m);
        }
    }

    static class Program
    {
        private const string AutoStartRegPath = @"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string AutoStartValueName = "PlayOnHostAdmin";

        private static TrayFriendlyForm mainForm;
        private static Process serverProc;
        private static Label statusLabel;
        private static LinkLabel updateLink;
        private static LinkLabel logsLink;
        private static Button openAdminBtn;
        private static Button stopBtn;
        private static CheckBox autoStartCheck;
        private static TextBox urlBox;
        private static NotifyIcon trayIcon;
        private static ToolStripMenuItem trayAutoStartItem;
        private static ToolStripMenuItem trayUpdateItem;
        private static System.Windows.Forms.Timer pollTimer;
        private static string releaseDownloadUrl = "https://github.com/Gavosta/PlayOn/releases";
        private static string hostSetupDownloadUrl = "";
        private static string latestHostVersion = "";
        private static string logFilePath;
        private static readonly object logLock = new object();
        private static string lastErrorLine = "";
        private static string substantiveErrorLine = "";
        private static bool updateChecked = false;
        private static DateTime nextAutoUpdateCheckUtc = DateTime.MinValue;
        private static int updateCheckInFlight = 0;
        private static bool httpsConfirmedShown = false;
        private static bool isUpdating = false;
        private static bool serverReady = false;
        private static bool isStopping = false;
        private static bool forceExit = false;
        private static bool quitStarted = false;
        private static bool balloonShown = false;
        private static bool triedDirectFallback = false;
        private static bool triedSystemNodeFallback = false;
        private static bool triedScriptFallback = false;
        private static bool attachedExisting = false;
        private static bool startMinimized = false;
        private static bool afterUpdate = false;
        private static bool autoOpenBrowserPending = false;
        private static bool isRestarting = false;
        private static int checkInFlight = 0;
        private static string lastMismatchVersion = "";
        private static int mismatchRestartCount = 0;
        private static bool mismatchRestartExhausted = false;
        private static Mutex singleInstanceMutex;
        private static EventWaitHandle wakeShowEvent;
        private const string WakeEventName = @"Local\\PlayOnHostAdminWakeEvent";

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try { ServicePointManager.Expect100Continue = false; } catch { }
            try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072 | (SecurityProtocolType)12288; } catch { try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072; } catch { } }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            foreach (var arg in args)
            {
                if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "--background", StringComparison.OrdinalIgnoreCase))
                {
                    startMinimized = true;
                }
                else if (string.Equals(arg, "--after-update", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--open", StringComparison.OrdinalIgnoreCase))
                {
                    afterUpdate = true;
                }
            }
            if (afterUpdate)
            {
                startMinimized = false;
                autoOpenBrowserPending = true;
                ClearRemoteSignalFiles();
            }

            bool createdNew = false;
            try
            {
                singleInstanceMutex = new Mutex(true, @"Local\\PlayOnHostAdminSingleInstance", out createdNew);
            }
            catch { createdNew = true; }
            if (!createdNew)
            {
                try
                {
                    using (var ev = EventWaitHandle.OpenExisting(WakeEventName))
                    {
                        ev.Set();
                        return;
                    }
                }
                catch { }
                // Stale or hung host process without a live WakeEvent: clean up and restart cleanly
                try
                {
                    int currentPid = Process.GetCurrentProcess().Id;
                    foreach (var p in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName))
                    {
                        if (p.Id != currentPid)
                        {
                            try { p.Kill(); p.WaitForExit(1500); } catch { }
                        }
                    }
                }
                catch { }
                KillStaleServerProcesses();
                WaitForPortReleased(2500);
                try { singleInstanceMutex = new Mutex(true, @"Local\\PlayOnHostAdminSingleInstance", out createdNew); } catch { }
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string logsDir = Path.Combine(baseDir, "logs");
            try { Directory.CreateDirectory(logsDir); } catch { }
            logFilePath = Path.Combine(logsDir, "host-server.log");
            try { File.WriteAllText(logFilePath, "=== PlayOn Host Admin v${RELEASE_VERSION} (" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + ") ===\\r\\n", Encoding.UTF8); } catch { }
            Rectangle workArea = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1280, 720);
            mainForm = new TrayFriendlyForm();
            mainForm.Text = "${safeServerName} — Host Admin v${RELEASE_VERSION}";
            mainForm.AutoScaleMode = AutoScaleMode.Dpi;
            mainForm.Size = new Size(Math.Min(560, Math.Max(440, workArea.Width - 32)), Math.Min(430, Math.Max(360, workArea.Height - 48)));
            mainForm.StartPosition = FormStartPosition.CenterScreen;
            mainForm.BackColor = Color.FromArgb(9, 11, 16);
            mainForm.ForeColor = Color.FromArgb(244, 245, 247);
            mainForm.FormBorderStyle = FormBorderStyle.FixedDialog;
            mainForm.MaximizeBox = false;
            mainForm.ShowInTaskbar = !startMinimized;

            Icon appIcon = null;
            try
            {
                string icoPath = Path.Combine(baseDir, "playon.ico");
                if (File.Exists(icoPath)) appIcon = new Icon(icoPath);
            }
            catch { }
            if (appIcon == null)
            {
                try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }
            if (appIcon != null) mainForm.Icon = appIcon;

            var title = new Label();
            title.Text = "PlayOn Host Admin";
            title.Font = new Font("Segoe UI", 16, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(251, 146, 60);
            title.Location = new Point(24, 20);
            title.AutoSize = true;

            updateLink = new LinkLabel();
            updateLink.Text = "v${RELEASE_VERSION} · Cliquer pour verifier les M.A.J";
            updateLink.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            updateLink.LinkColor = Color.FromArgb(154, 163, 178);
            updateLink.Location = new Point(290, 26);
            updateLink.Size = new Size(240, 22);
            updateLink.TextAlign = ContentAlignment.TopRight;
            updateLink.Click += (s, e) => {
                if (!string.IsNullOrEmpty(hostSetupDownloadUrl) &&
                    CompareSemver(latestHostVersion, "${RELEASE_VERSION}") > 0)
                {
                    DownloadAndInstallHostUpdateAsync();
                }
                else
                {
                    hostSetupDownloadUrl = "";
                    CheckAndInstallHostUpdateAsync(true);
                }
            };

            statusLabel = new Label();
            statusLabel.Text = "Demarrage du serveur hote et du tunnel HTTPS securise...";
            statusLabel.Font = new Font("Segoe UI", 9.5f);
            statusLabel.ForeColor = Color.FromArgb(244, 245, 247);
            statusLabel.Location = new Point(24, 58);
            statusLabel.Size = new Size(504, 48);

            var urlLbl = new Label();
            urlLbl.Text = "Adresse d'acces securisee (LAN / HTTPS externe sans VPN) :";
            urlLbl.Font = new Font("Segoe UI", 9f);
            urlLbl.ForeColor = Color.FromArgb(154, 163, 178);
            urlLbl.Location = new Point(24, 112);
            urlLbl.AutoSize = true;

            urlBox = new TextBox();
            urlBox.ReadOnly = true;
            urlBox.Text = "http://localhost:3000";
            urlBox.BackColor = Color.FromArgb(17, 21, 30);
            urlBox.ForeColor = Color.FromArgb(244, 245, 247);
            urlBox.Font = new Font("Consolas", 10f);
            urlBox.Location = new Point(24, 136);
            urlBox.Size = new Size(410, 28);

            var copyBtn = new Button();
            copyBtn.Text = "Copier";
            copyBtn.Location = new Point(442, 135);
            copyBtn.Size = new Size(80, 28);
            copyBtn.BackColor = Color.FromArgb(23, 28, 40);
            copyBtn.ForeColor = Color.White;
            copyBtn.FlatStyle = FlatStyle.Flat;
            copyBtn.Click += (s, e) => {
                try { Clipboard.SetText(urlBox.Text); } catch { }
            };

            openAdminBtn = new Button();
            openAdminBtn.Text = "Demarrage du serveur...";
            openAdminBtn.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            openAdminBtn.Location = new Point(24, 182);
            openAdminBtn.Size = new Size(252, 42);
            openAdminBtn.BackColor = Color.FromArgb(251, 146, 60);
            openAdminBtn.ForeColor = Color.FromArgb(9, 11, 16);
            openAdminBtn.FlatStyle = FlatStyle.Flat;
            openAdminBtn.Enabled = false;
            openAdminBtn.Click += (s, e) => OpenAdminConsoleFromUi();

            stopBtn = new Button();
            stopBtn.Text = "Arreter le serveur";
            stopBtn.Location = new Point(292, 182);
            stopBtn.Size = new Size(230, 42);
            stopBtn.BackColor = Color.FromArgb(23, 28, 40);
            stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
            stopBtn.FlatStyle = FlatStyle.Flat;
            stopBtn.Click += (s, e) => {
                if (!serverReady && (serverProc == null || serverProc.HasExited))
                {
                    ResetStartupFallbacks();
                    statusLabel.ForeColor = Color.FromArgb(244, 245, 247);
                    statusLabel.Text = "Nouvelle tentative de demarrage du serveur hote...";
                    stopBtn.Text = "Arreter le serveur";
                    stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
                    StartServerProcess();
                }
                else
                {
                    QuitCompletely();
                }
            };

            autoStartCheck = new CheckBox();
            autoStartCheck.Text = "Demarrer automatiquement avec Windows (en arriere-plan)";
            autoStartCheck.Font = new Font("Segoe UI", 9f);
            autoStartCheck.ForeColor = Color.FromArgb(244, 245, 247);
            autoStartCheck.Location = new Point(24, 238);
            autoStartCheck.AutoSize = true;
            autoStartCheck.Checked = IsAutoStartEnabled();
            autoStartCheck.CheckedChanged += (s, e) => {
                SetAutoStartEnabled(autoStartCheck.Checked);
                if (trayAutoStartItem != null) trayAutoStartItem.Checked = autoStartCheck.Checked;
            };

            var note = new Label();
            note.Text = "Fermer la fenetre reduit PlayOn dans la barre des taches Windows pour rester actif en arriere-plan.";
            note.ForeColor = Color.FromArgb(154, 163, 178);
            note.Font = new Font("Segoe UI", 8.5f);
            note.Location = new Point(24, 272);
            note.Size = new Size(500, 38);

            logsLink = new LinkLabel();
            logsLink.Text = "Ouvrir le journal serveur (logs\\\\host-server.log)";
            logsLink.Font = new Font("Segoe UI", 8.5f);
            logsLink.LinkColor = Color.FromArgb(253, 186, 116);
            logsLink.Location = new Point(24, 322);
            logsLink.AutoSize = true;
            logsLink.Click += (s, e) => {
                try
                {
                    if (File.Exists(logFilePath)) Process.Start(new ProcessStartInfo(logFilePath) { UseShellExecute = true });
                }
                catch { }
            };

            mainForm.Controls.AddRange(new Control[] { title, updateLink, statusLabel, urlLbl, urlBox, copyBtn, openAdminBtn, stopBtn, autoStartCheck, note, logsLink });

            // System Tray Icon & Context Menu
            var trayMenu = new ContextMenuStrip();
            var openAppItem = new ToolStripMenuItem("Ouvrir l'interface Web PlayOn");
            openAppItem.Font = new Font(openAppItem.Font, FontStyle.Bold);
            openAppItem.Click += (s, e) => OpenApplicationFromTray();
            var openWinItem = new ToolStripMenuItem("Afficher la fenetre PlayOn Host");
            openWinItem.Click += (s, e) => ShowMainWindow();
            var restartItem = new ToolStripMenuItem("Redemarrer PlayOn");
            restartItem.Click += (s, e) => RestartServerAsync();
            trayAutoStartItem = new ToolStripMenuItem("Demarrer automatiquement avec Windows");
            trayAutoStartItem.Checked = autoStartCheck.Checked;
            trayAutoStartItem.Click += (s, e) => {
                bool next = !IsAutoStartEnabled();
                SetAutoStartEnabled(next);
                autoStartCheck.Checked = next;
                trayAutoStartItem.Checked = next;
            };
            trayUpdateItem = new ToolStripMenuItem("Verifier / installer mise a jour...");
            trayUpdateItem.Enabled = true;
            trayUpdateItem.Click += (s, e) => {
                if (!string.IsNullOrEmpty(hostSetupDownloadUrl) &&
                    CompareSemver(latestHostVersion, "${RELEASE_VERSION}") > 0)
                {
                    DownloadAndInstallHostUpdateAsync();
                }
                else
                {
                    hostSetupDownloadUrl = "";
                    CheckAndInstallHostUpdateAsync(true);
                }
            };
            var quitItem = new ToolStripMenuItem("Eteindre PlayOn");
            quitItem.Click += (s, e) => QuitCompletely();
            trayMenu.Items.AddRange(new ToolStripItem[] {
                openAppItem,
                openWinItem,
                new ToolStripSeparator(),
                restartItem,
                trayUpdateItem,
                trayAutoStartItem,
                new ToolStripSeparator(),
                quitItem
            });

            trayIcon = new NotifyIcon();
            trayIcon.Icon = appIcon ?? SystemIcons.Application;
            trayIcon.Text = "PlayOn Host Admin";
            trayIcon.ContextMenuStrip = trayMenu;
            trayIcon.Visible = true;
            trayIcon.MouseDoubleClick += (s, e) => {
                if (e.Button == MouseButtons.Left) OpenApplicationFromTray();
            };

            if (startMinimized)
            {
                mainForm.WindowState = FormWindowState.Minimized;
                mainForm.ShowInTaskbar = false;
                mainForm.Opacity = 0;
                mainForm.Shown += (s, e) => {
                    if (startMinimized)
                    {
                        startMinimized = false;
                        mainForm.Hide();
                        mainForm.WindowState = FormWindowState.Normal;
                        mainForm.Opacity = 1;
                    }
                };
            }

            try
            {
                wakeShowEvent = new EventWaitHandle(false, EventResetMode.AutoReset, WakeEventName);
                var wakeThread = new Thread(() => {
                    while (!forceExit)
                    {
                        try
                        {
                            if (wakeShowEvent == null) break;
                            if (wakeShowEvent.WaitOne(1000))
                            {
                                if (forceExit) break;
                                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                                {
                                    mainForm.BeginInvoke((Action)(() => ShowMainWindow()));
                                }
                            }
                        }
                        catch { break; }
                    }
                });
                wakeThread.IsBackground = true;
                wakeThread.Start();
            }
            catch { }

            string runningVer = "";
            int runningPid = 0;
            bool runningUiReady = true;
            if (ProbeHealthInfoSync(out runningVer, out runningPid, out runningUiReady))
            {
                if (string.Equals(runningVer, "${RELEASE_VERSION}", StringComparison.OrdinalIgnoreCase))
                {
                    attachedExisting = true;
                    SetServerReadyState("Serveur Hote v${RELEASE_VERSION} deja actif sur http://localhost:3000.");
                    if (autoOpenBrowserPending && runningUiReady && ProbeRootPageReadySync("http://127.0.0.1:3000/"))
                    {
                        autoOpenBrowserPending = false;
                        OpenAdminBrowser("http://localhost:3000/?mode=host&_po_v=${RELEASE_VERSION_CODE}");
                    }
                }
                else
                {
                    AppendLog("[Upgrade] Ancien serveur detecte (" + (string.IsNullOrEmpty(runningVer) ? "version inconnue" : "v" + runningVer) + ", PID " + runningPid + ") -> remplacement par v${RELEASE_VERSION}...");
                    KillProcessTreeByPid(runningPid);
                    KillStaleServerProcesses();
                    WaitForPortReleased(4500);
                    ResetStartupFallbacks();
                    StartServerProcess();
                }
            }
            else
            {
                if (afterUpdate || IsTcpPortInUse(3000))
                {
                    KillStaleServerProcesses();
                    WaitForPortReleased(3500);
                }
                ResetStartupFallbacks();
                StartServerProcess();
            }

            pollTimer = new System.Windows.Forms.Timer();
            pollTimer.Interval = 1200;
            pollTimer.Tick += (s, e) => RefreshStatusAsync();
            pollTimer.Start();

            mainForm.FormClosing += (s, e) => {
                if (!forceExit && e.CloseReason == CloseReason.UserClosing)
                {
                    if (mainForm.ConsumeMinimizeToTrayFlag())
                    {
                        e.Cancel = true;
                        HideToTray();
                        if (!balloonShown && trayIcon != null)
                        {
                            balloonShown = true;
                            trayIcon.ShowBalloonTip(2500, "PlayOn Host Admin", "Le serveur continue en arriere-plan dans la barre des taches Windows.", ToolTipIcon.Info);
                        }
                        return;
                    }
                    QuitCompletely();
                    return;
                }
                CleanupBeforeExit(!attachedExisting || forceExit);
            };
            Application.Run(mainForm);
        }

        static void ShowMainWindow()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            mainForm.Opacity = 1;
            if (!mainForm.ShowInTaskbar) mainForm.ShowInTaskbar = true;
            mainForm.Show();
            if (mainForm.WindowState == FormWindowState.Minimized)
            {
                mainForm.WindowState = FormWindowState.Normal;
            }
            mainForm.Activate();
            try
            {
                BringWindowToTop(mainForm.Handle);
                SetForegroundWindow(mainForm.Handle);
            }
            catch { }
        }

        static void HideToTray()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            mainForm.Hide();
            if (mainForm.ShowInTaskbar) mainForm.ShowInTaskbar = false;
        }

        static void OpenApplicationFromTray()
        {
            if (ProbeHealthUrlSync("http://localhost:3000/api/health") && ProbeRootPageReadySync("http://localhost:3000/"))
            {
                OpenAdminBrowser("http://localhost:3000/?mode=host&_po_v=${RELEASE_VERSION_CODE}");
                HideToTray();
            }
            else if ((serverReady || ProbeHealthSync()) && ProbeRootPageReadySync("http://127.0.0.1:3000/"))
            {
                OpenAdminBrowser("http://127.0.0.1:3000/?mode=host&_po_v=${RELEASE_VERSION_CODE}");
                HideToTray();
            }
            else
            {
                autoOpenBrowserPending = true;
                if (serverProc == null || serverProc.HasExited)
                {
                    ResetStartupFallbacks();
                    StartServerProcess();
                }
                ShowMainWindow();
            }
        }

        static void RestartServerAsync()
        {
            if (isRestarting || isUpdating) return;
            isRestarting = true;
            lastMismatchVersion = "";
            mismatchRestartCount = 0;
            mismatchRestartExhausted = false;
            AppendLog("[Restart] Redemarrage du serveur PlayOn demande depuis la barre des taches...");
            if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
            {
                mainForm.BeginInvoke((Action)(() => {
                    serverReady = false;
                    openAdminBtn.Enabled = false;
                    openAdminBtn.Text = "Redemarrage...";
                    statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                    statusLabel.Text = "Redemarrage du serveur hote PlayOn en cours...";
                }));
            }
            if (trayIcon != null)
            {
                try { trayIcon.ShowBalloonTip(1800, "PlayOn Host Admin", "Redemarrage du serveur PlayOn en cours...", ToolTipIcon.Info); } catch { }
            }
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    StopServer();
                    string ver;
                    int existingPid;
                    if (ProbeHealthInfoSync(out ver, out existingPid) && existingPid > 0)
                    {
                        KillProcessTreeByPid(existingPid);
                    }
                    KillStaleServerProcesses();
                    WaitForPortReleased(4500);
                    attachedExisting = false;
                    ResetStartupFallbacks();
                    StartServerProcess();
                }
                catch (Exception ex)
                {
                    AppendLog("[Restart-ERR] " + ex.Message);
                }
                finally
                {
                    isRestarting = false;
                }
            });
        }

        static void CleanupBeforeExit(bool stopHostedServer)
        {
            if (quitStarted) return;
            quitStarted = true;
            forceExit = true;
            try { if (pollTimer != null) pollTimer.Stop(); } catch { }
            ClearRemoteSignalFiles();
            try { if (trayIcon != null) trayIcon.Visible = false; } catch { }
            try { if (wakeShowEvent != null) { wakeShowEvent.Set(); wakeShowEvent.Dispose(); wakeShowEvent = null; } } catch { }
            if (stopHostedServer)
            {
                StopServer();
                string ver;
                int existingPid;
                if (ProbeHealthInfoSync(out ver, out existingPid) && existingPid > 0)
                {
                    KillProcessTreeByPid(existingPid);
                }
            }
            try
            {
                if (singleInstanceMutex != null)
                {
                    singleInstanceMutex.ReleaseMutex();
                    singleInstanceMutex.Dispose();
                    singleInstanceMutex = null;
                }
            }
            catch { }
        }

        static void QuitCompletely()
        {
            CleanupBeforeExit(true);
            Application.Exit();
        }

        static void OpenAdminConsoleFromUi()
        {
            if (ProbeHealthUrlSync("http://localhost:3000/api/health") && ProbeRootPageReadySync("http://localhost:3000/"))
            {
                OpenAdminBrowser("http://localhost:3000/?mode=host");
                HideToTray();
            }
            else if ((serverReady || ProbeHealthSync()) && ProbeRootPageReadySync("http://127.0.0.1:3000/"))
            {
                OpenAdminBrowser("http://127.0.0.1:3000/?mode=host");
                HideToTray();
            }
            else
            {
                MessageBox.Show("Le serveur PlayOn demarre encore ou finalise son interface web. Reessayez dans quelques secondes ou consultez les logs.", "PlayOn Host Admin");
            }
        }

        static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, false))
                {
                    return key != null && key.GetValue(AutoStartValueName) != null;
                }
            }
            catch { return false; }
        }

        static void SetAutoStartEnabled(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue(AutoStartValueName, "\\"" + Application.ExecutablePath + "\\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue(AutoStartValueName, false);
                    }
                }
            }
            catch { }
        }

        static void AppendLog(string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            lock (logLock)
            {
                try { File.AppendAllText(logFilePath, line + "\\r\\n", Encoding.UTF8); } catch { }
            }
        }

        static bool ProbeHealthUrlSync(string healthUrl)
        {
            try
            {
                using (var wc = new TimeoutWebClient(1500))
                {
                    string h = wc.DownloadString(healthUrl);
                    return h.IndexOf("ok", StringComparison.OrdinalIgnoreCase) >= 0 &&
                           h.IndexOf("\\"uiReady\\":false", StringComparison.OrdinalIgnoreCase) < 0;
                }
            }
            catch
            {
                return false;
            }
        }

        static bool ProbeRootPageReadySync(string rootUrl)
        {
            try
            {
                var req = WebRequest.Create(rootUrl) as HttpWebRequest;
                if (req == null) return false;
                req.Method = "HEAD";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.AllowAutoRedirect = true;
                using (var resp = req.GetResponse() as HttpWebResponse)
                {
                    return resp != null && resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        static bool ProbeHealthInfoSync(out string version, out int pid)
        {
            bool uiReady;
            return ProbeHealthInfoSync(out version, out pid, out uiReady);
        }

        static bool ProbeHealthInfoSync(out string version, out int pid, out bool uiReady)
        {
            version = "";
            pid = 0;
            uiReady = true;
            try
            {
                using (var wc = new TimeoutWebClient(800))
                {
                    string h = wc.DownloadString("http://127.0.0.1:3000/api/health");
                    if (h.IndexOf("ok", StringComparison.OrdinalIgnoreCase) < 0) return false;
                    version = ExtractJsonString(h, "version");
                    pid = ExtractJsonInt(h, "pid");
                    uiReady = h.IndexOf("\\"uiReady\\":false", StringComparison.OrdinalIgnoreCase) < 0;
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        static bool ProbeHealthSync()
        {
            string v;
            int p;
            return ProbeHealthInfoSync(out v, out p);
        }

        static int ExtractJsonInt(string json, string key)
        {
            string token = "\\"" + key + "\\":";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return 0;
            int start = idx + token.Length;
            while (start < json.Length && json[start] == ' ') start++;
            int end = start;
            while (end < json.Length && char.IsDigit(json[end])) end++;
            int val = 0;
            if (end > start) int.TryParse(json.Substring(start, end - start), out val);
            return val;
        }

        static void KillProcessTreeByPid(int pid)
        {
            if (pid <= 0) return;
            try
            {
                string tkArgs = isUpdating ? ("/F /PID " + pid) : ("/T /F /PID " + pid);
                var tk = new ProcessStartInfo("taskkill.exe", tkArgs);
                tk.UseShellExecute = false;
                tk.CreateNoWindow = true;
                var p = Process.Start(tk);
                if (p != null) p.WaitForExit(3500);
            }
            catch { }
        }

        static void ResetStartupFallbacks()
        {
            triedDirectFallback = false;
            triedSystemNodeFallback = false;
            triedScriptFallback = false;
            lastErrorLine = "";
            substantiveErrorLine = "";
        }

        static bool IsNoisyNodeFooterOrFrame(string line)
        {
            string t = (line ?? "").Trim();
            if (string.IsNullOrEmpty(t)) return true;
            if (t.StartsWith("Node.js v", StringComparison.OrdinalIgnoreCase)) return true;
            if (t == "^") return true;
            if (t.StartsWith("at ", StringComparison.Ordinal)) return true;
            return false;
        }

        static bool IsHighSignalErrorLine(string line)
        {
            string t = (line ?? "").Trim();
            if (string.IsNullOrEmpty(t) || IsNoisyNodeFooterOrFrame(t)) return false;
            return t.IndexOf("Error:", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("ERR_", StringComparison.Ordinal) >= 0 ||
                   t.IndexOf("EADDRINUSE", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("ENOENT", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("EACCES", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("SyntaxError", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("TypeError", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("ReferenceError", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("Cannot find", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("Exception", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("Failed", StringComparison.OrdinalIgnoreCase) >= 0 ||
                   t.IndexOf("Echec", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        static void CaptureServerErrorLine(string rawLine)
        {
            string t = (rawLine ?? "").Trim();
            if (string.IsNullOrEmpty(t)) return;
            if (!IsNoisyNodeFooterOrFrame(t))
            {
                lastErrorLine = t;
                if (IsHighSignalErrorLine(t) || string.IsNullOrEmpty(substantiveErrorLine))
                {
                    substantiveErrorLine = t;
                }
            }
            else if (string.IsNullOrEmpty(lastErrorLine))
            {
                lastErrorLine = t;
            }
        }

        static string GetBestErrorDetail(int exitCode)
        {
            if (!string.IsNullOrEmpty(substantiveErrorLine)) return substantiveErrorLine;
            if (!string.IsNullOrEmpty(lastErrorLine) &&
                !lastErrorLine.StartsWith("Node.js v", StringComparison.OrdinalIgnoreCase))
            {
                return lastErrorLine;
            }
            return "code " + exitCode;
        }

        static bool IsTcpPortInUse(int port)
        {
            try
            {
                var props = IPGlobalProperties.GetIPGlobalProperties();
                foreach (var ep in props.GetActiveTcpListeners())
                {
                    if (ep != null && ep.Port == port) return true;
                }
            }
            catch { }
            return false;
        }

        static void KillStaleServerProcesses()
        {
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\');
                string escDir = baseDir.Replace("'", "''");
                int selfPid = Process.GetCurrentProcess().Id;
                string psCmd =
                    "$appDir = '" + escDir + "'; " +
                    "$selfPid = " + selfPid + "; " +
                    "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $selfPid -and $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) -and $_.ProcessName -notmatch 'PlayOn-Host-Admin' } | Stop-Process -Force -ErrorAction SilentlyContinue; " +
                    "Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $selfPid -and $_.Name -match '^(node|tsx|cloudflared|ffmpeg|ffprobe)\\\\.exe$' -and $_.CommandLine -and ($_.CommandLine -match 'PlayOnHostAdmin|server\\\\.(mjs|ts)|localhost:3000|127\\\\.0\\\\.0\\\\.1:3000') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; " +
                    "try { Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 -and $_ -ne $selfPid } | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } } catch {}";
                var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command \\"" + psCmd.Replace("\\"", "\\\\\\"") + "\\"");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                var p = Process.Start(psi);
                if (p != null) p.WaitForExit(5000);
            }
            catch { }
        }

        static void WaitForPortReleased(int timeoutMs)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (!IsTcpPortInUse(3000) && !ProbeHealthSync()) return;
                Thread.Sleep(200);
            }
        }

        static void SetServerReadyState(string message)
        {
            serverReady = true;
            statusLabel.ForeColor = Color.FromArgb(34, 197, 94);
            statusLabel.Text = message;
            openAdminBtn.Enabled = true;
            openAdminBtn.Text = "Ouvrir Console Admin Hote";
            stopBtn.Text = "Arreter le serveur";
            stopBtn.ForeColor = Color.FromArgb(239, 68, 68);
        }

        static void StartServerProcess()
        {
            try
            {
                isStopping = false;
                if (TryStartNodeDirect(false, false))
                {
                    return;
                }
                if (TryStartPsScript())
                {
                    return;
                }
                TryStartNodeDirect(true, false);
            }
            catch (Exception ex)
            {
                CaptureServerErrorLine(ex.Message);
                AppendLog("[Launcher-ERR] " + ex.Message);
                if (!TryStartPsScript())
                {
                    TryStartNodeDirect(true, false);
                }
            }
        }

        static bool TryStartPsScript()
        {
            if (triedScriptFallback) return false;
            triedScriptFallback = true;
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string psScript = Path.Combine(baseDir, "Start-PlayOn-Server.ps1");
                if (!File.Exists(psScript))
                {
                    AppendLog("[PS] Start-PlayOn-Server.ps1 introuvable.");
                    return false;
                }
                AppendLog("[PS] Lancement via Start-PlayOn-Server.ps1...");
                var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"" + psScript + "\\"");
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["NODE_ENV"] = "production";
                psi.EnvironmentVariables["PORT"] = "3000";
                psi.EnvironmentVariables["PLAYON_HOST_OS"] = "windows";
                psi.EnvironmentVariables["PLAYON_AUTO_TUNNEL"] = "false";
                psi.EnvironmentVariables["PLAYON_HOST_APP_DIR"] = baseDir.TrimEnd('\\\\');
                serverProc = new Process();
                serverProc.StartInfo = psi;
                serverProc.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data); };
                serverProc.ErrorDataReceived += (s, e) => {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        CaptureServerErrorLine(e.Data);
                        AppendLog("[PS-ERR] " + e.Data);
                    }
                };
                serverProc.Start();
                serverProc.BeginOutputReadLine();
                serverProc.BeginErrorReadLine();
                return true;
            }
            catch (Exception ex)
            {
                CaptureServerErrorLine(ex.Message);
                AppendLog("[PS-Launcher-ERR] " + ex.Message);
                return false;
            }
        }

        static bool TryStartNodeDirect(bool isRetryFallback, bool preferSystemNode)
        {
            if (isRetryFallback && !preferSystemNode && triedDirectFallback) return false;
            if (isRetryFallback && preferSystemNode && triedSystemNodeFallback) return false;
            if (isRetryFallback && !preferSystemNode) triedDirectFallback = true;
            if (isRetryFallback && preferSystemNode) triedSystemNodeFallback = true;
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string bundledNode = Path.Combine(baseDir, "bin\\\\node.exe");
                string systemNode = FindSystemNode();
                string nodeExe = preferSystemNode && !string.IsNullOrEmpty(systemNode)
                    ? systemNode
                    : (File.Exists(bundledNode) ? bundledNode : systemNode);
                string entryMjs = Path.Combine(baseDir, "server.mjs");
                string entryTs = Path.Combine(baseDir, "server.ts");
                bool hasValidMjs = File.Exists(entryMjs) && new FileInfo(entryMjs).Length > 1024;
                string args = hasValidMjs
                    ? "\\"" + entryMjs + "\\""
                    : (File.Exists(entryTs) && Directory.Exists(Path.Combine(baseDir, "node_modules")) ? "--experimental-strip-types \\"" + entryTs + "\\"" : "");

                if (string.IsNullOrEmpty(nodeExe) || string.IsNullOrEmpty(args))
                {
                    if (isRetryFallback) AppendLog("[Fallback] Node.js ou server.mjs introuvable dans " + baseDir);
                    CaptureServerErrorLine("Node.js ou server.mjs introuvable");
                    return false;
                }

                string tag = preferSystemNode ? "[SystemNode] " : (isRetryFallback ? "[Fallback] " : "[Direct] ");
                AppendLog(tag + "Lancement serveur : " + nodeExe + " " + args);
                var psi = new ProcessStartInfo(nodeExe, args);
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["NODE_ENV"] = "production";
                psi.EnvironmentVariables["PORT"] = "3000";
                psi.EnvironmentVariables["PLAYON_HOST_OS"] = "windows";
                psi.EnvironmentVariables["PLAYON_AUTO_TUNNEL"] = "false";
                psi.EnvironmentVariables["PLAYON_HOST_APP_DIR"] = baseDir.TrimEnd('\\\\');

                serverProc = new Process();
                serverProc.StartInfo = psi;
                serverProc.OutputDataReceived += (s, e) => { if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data); };
                serverProc.ErrorDataReceived += (s, e) => {
                    if (!string.IsNullOrEmpty(e.Data))
                    {
                        CaptureServerErrorLine(e.Data);
                        AppendLog("[NODE-ERR] " + e.Data);
                    }
                };
                serverProc.Start();
                serverProc.BeginOutputReadLine();
                serverProc.BeginErrorReadLine();
                return true;
            }
            catch (Exception ex)
            {
                CaptureServerErrorLine(ex.Message);
                AppendLog("[Direct-ERR] " + ex.Message);
                return false;
            }
        }

        static string FindSystemNode()
        {
            string[] candidates = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs\\\\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs\\\\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs\\\\nodejs\\\\node.exe")
            };
            foreach (var c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return "";
        }

        static void ClearRemoteSignalFiles()
        {
            string[] files = new string[] { "PlayOn-Host-Remote-Update.request", "PlayOn-Host-Remote-Restart.request" };
            foreach (var name in files)
            {
                try
                {
                    string p = Path.Combine(Path.GetTempPath(), name);
                    if (File.Exists(p)) File.Delete(p);
                }
                catch { }
            }
        }

        static bool TryConsumeRemoteSignal(string fileName, int maxAgeSeconds)
        {
            try
            {
                string signalPath = Path.Combine(Path.GetTempPath(), fileName);
                if (!File.Exists(signalPath)) return false;
                var age = DateTime.UtcNow - File.GetLastWriteTimeUtc(signalPath);
                bool valid = age.TotalSeconds >= -5 && age.TotalSeconds <= maxAgeSeconds;
                try { File.Delete(signalPath); } catch { }
                return valid;
            }
            catch
            {
                return false;
            }
        }

        static void RefreshStatusAsync()
        {
            if (Interlocked.Exchange(ref checkInFlight, 1) == 1) return;
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    if (!isUpdating && TryConsumeRemoteSignal("PlayOn-Host-Remote-Update.request", 180))
                    {
                        isUpdating = true;
                        isStopping = true;
                        AppendLog("[Remote-Update] Signal de mise a jour detecte -> arret propre du gestionnaire Host...");
                        if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                if (pollTimer != null) pollTimer.Stop();
                                QuitCompletely();
                            }));
                        }
                        else
                        {
                            QuitCompletely();
                        }
                        return;
                    }
                    if (!isRestarting && TryConsumeRemoteSignal("PlayOn-Host-Remote-Restart.request", 90))
                    {
                        isRestarting = true;
                        AppendLog("[Remote-Restart] Signal de redemarrage distant detecte -> attente de relance...");
                        if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                if (pollTimer != null) pollTimer.Stop();
                                QuitCompletely();
                            }));
                        }
                        else
                        {
                            QuitCompletely();
                        }
                        return;
                    }

                    if (!forceExit && !isUpdating && !isStopping && !isRestarting && !serverReady && (serverProc == null || serverProc.HasExited))
                    {
                        int exitCode = serverProc != null ? serverProc.ExitCode : -1;
                        AppendLog("[Server-EXIT] Processus arrete (code " + exitCode + ", detail: " + GetBestErrorDetail(exitCode) + ")");

                        if (!triedDirectFallback)
                        {
                            KillStaleServerProcesses();
                            WaitForPortReleased(3000);
                            Thread.Sleep(350);
                            if (TryStartNodeDirect(true, false))
                            {
                                return;
                            }
                        }
                        if (!triedSystemNodeFallback && !string.IsNullOrEmpty(FindSystemNode()))
                        {
                            if (TryStartNodeDirect(true, true))
                            {
                                return;
                            }
                        }
                        if (!triedScriptFallback && TryStartPsScript())
                        {
                            return;
                        }

                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                string detail = GetBestErrorDetail(exitCode);
                                if (detail.Length > 95) detail = detail.Substring(0, 95) + "...";
                                statusLabel.Text = "Echec demarrage serveur (" + detail + "). Ouvrez les logs ci-dessous.";
                                openAdminBtn.Enabled = false;
                                openAdminBtn.Text = "Serveur arrete";
                                stopBtn.Text = "Relancer le serveur";
                                stopBtn.ForeColor = Color.FromArgb(251, 146, 60);
                            }));
                        }
                        return;
                    }

                    string runningVer;
                    int runningPid;
                    bool runningUiReady;
                    if (!ProbeHealthInfoSync(out runningVer, out runningPid, out runningUiReady))
                    {
                        return;
                    }
                    if (!string.Equals(runningVer, "${RELEASE_VERSION}", StringComparison.OrdinalIgnoreCase) && runningPid > 0)
                    {
                        if (!string.Equals(lastMismatchVersion, runningVer, StringComparison.OrdinalIgnoreCase))
                        {
                            lastMismatchVersion = runningVer;
                            mismatchRestartCount = 0;
                            mismatchRestartExhausted = false;
                        }
                        if (mismatchRestartCount >= 2)
                        {
                            if (!mismatchRestartExhausted)
                            {
                                mismatchRestartExhausted = true;
                                AppendLog("[Health] Version serveur v" + runningVer + " persistante apres " + mismatchRestartCount + " redemarrages (attendu v${RELEASE_VERSION}). Arret des redemarrages automatiques.");
                            }
                            if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                            {
                                mainForm.BeginInvoke((Action)(() => {
                                    if (forceExit || isUpdating) return;
                                    statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                                    statusLabel.Text = "Version v" + runningVer + " != Hote v${RELEASE_VERSION}. Redemarrages auto arretes.";
                                }));
                            }
                            return;
                        }
                        mismatchRestartCount++;
                        AppendLog("[Health] Version v" + runningVer + " detectee sur le port 3000 -> redemarrage (" + mismatchRestartCount + "/2) sur v${RELEASE_VERSION}...");
                        KillProcessTreeByPid(runningPid);
                        KillStaleServerProcesses();
                        WaitForPortReleased(4000);
                        attachedExisting = false;
                        ResetStartupFallbacks();
                        StartServerProcess();
                        return;
                    }
                    lastMismatchVersion = "";
                    mismatchRestartCount = 0;
                    mismatchRestartExhausted = false;

                    string ext = "";
                    try
                    {
                        using (var wc = new TimeoutWebClient(1200))
                        {
                            string netJson = wc.DownloadString("http://127.0.0.1:3000/api/network");
                            ext = ExtractJsonString(netJson, "externalUrl");
                        }
                    }
                    catch { }

                    if (!updateChecked && DateTime.UtcNow >= nextAutoUpdateCheckUtc)
                    {
                        nextAutoUpdateCheckUtc = DateTime.UtcNow.AddMinutes(5);
                        CheckAndInstallHostUpdateSync(true, false);
                    }

                    bool uiReadyNow = runningUiReady && ProbeRootPageReadySync("http://127.0.0.1:3000/");
                    bool shouldAutoOpen = autoOpenBrowserPending && uiReadyNow;
                    if (shouldAutoOpen) autoOpenBrowserPending = false;

                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        if (forceExit) return;
                        if (!isUpdating)
                        {
                            if (!uiReadyNow)
                            {
                                statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                                statusLabel.Text = "Serveur demarre · verification de l'interface web PlayOn...";
                                return;
                            }
                            if (!string.IsNullOrEmpty(ext))
                            {
                                urlBox.Text = ext;
                                SetServerReadyState("Serveur HTTPS pret : " + ext);
                                if (!httpsConfirmedShown && ext.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                                {
                                    httpsConfirmedShown = true;
                                    if (trayIcon != null)
                                    {
                                        try
                                        {
                                            trayIcon.ShowBalloonTip(5000, "Serveur HTTPS PlayOn pret", "Acces distant securise actif : " + ext, ToolTipIcon.Info);
                                        }
                                        catch { }
                                    }
                                }
                            }
                            else
                            {
                                SetServerReadyState("Serveur Hote v${RELEASE_VERSION} actif · Detection Tailscale Funnel HTTPS...");
                            }
                            if (shouldAutoOpen)
                            {
                                OpenAdminBrowser("http://localhost:3000/?mode=host&_po_v=${RELEASE_VERSION_CODE}");
                                HideToTray();
                            }
                        }
                    }));
                }
                catch { }
                finally
                {
                    Interlocked.Exchange(ref checkInFlight, 0);
                }
            });
        }

        static void CheckAndInstallHostUpdateAsync(bool triggerInstallIfFound)
        {
            if (isUpdating || Interlocked.CompareExchange(ref updateCheckInFlight, 0, 0) != 0) return;
            updateLink.Enabled = false;
            updateLink.Text = "Verification GitHub...";
            ThreadPool.QueueUserWorkItem(_ => CheckAndInstallHostUpdateSync(triggerInstallIfFound, true));
        }

        static string RunCurlGetText(string url, string acceptHeader, int timeoutSec, bool headersOnly)
        {
            try
            {
                string curlPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "curl.exe");
                if (!File.Exists(curlPath)) curlPath = "curl.exe";
                string args = headersOnly
                    ? "-sSLI -o NUL -w \\"%{url_effective}\\" --max-time " + timeoutSec + " -A \\"PlayOnHostAdmin/${RELEASE_VERSION}\\" \\"" + url + "\\""
                    : "-fsSL --max-time " + timeoutSec + " -A \\"PlayOnHostAdmin/${RELEASE_VERSION}\\" -H \\"Accept: " + acceptHeader + "\\" \\"" + url + "\\"";
                var psi = new ProcessStartInfo(curlPath, args);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                using (var p = Process.Start(psi))
                {
                    if (p == null) return "";
                    string output = p.StandardOutput.ReadToEnd();
                    if (!p.WaitForExit((timeoutSec + 3) * 1000))
                    {
                        try { p.Kill(); } catch { }
                        return "";
                    }
                    return p.ExitCode == 0 ? (output ?? "").Trim() : "";
                }
            }
            catch
            {
                return "";
            }
        }

        static string DownloadTextWithFallback(string url, string acceptHeader, int timeoutMs)
        {
            try
            {
                using (var wc = new TimeoutWebClient(timeoutMs))
                {
                    wc.Headers.Add("User-Agent", "PlayOnHostAdmin/${RELEASE_VERSION}");
                    if (!string.IsNullOrEmpty(acceptHeader)) wc.Headers.Add("Accept", acceptHeader);
                    return wc.DownloadString(url);
                }
            }
            catch (Exception ex)
            {
                AppendLog("[UpdateCheck] WebClient echec (" + url + "): " + ex.Message);
            }
            int sec = Math.Max(5, timeoutMs / 1000);
            return RunCurlGetText(url, string.IsNullOrEmpty(acceptHeader) ? "*/*" : acceptHeader, sec, false);
        }

        static string ExtractVersionFromReleaseUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return "";
            int idx = url.IndexOf("/releases/tag/", StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return "";
            string tag = url.Substring(idx + "/releases/tag/".Length);
            int q = tag.IndexOfAny(new char[] { '?', '#', '"', '\\'', '<', '>' });
            if (q >= 0) tag = tag.Substring(0, q);
            return tag.Trim().TrimStart('v', 'V');
        }

        static string ExtractAssetHrefFromHtml(string html, string assetPrefix)
        {
            if (string.IsNullOrEmpty(html)) return "";
            int pos = 0;
            while (pos < html.Length)
            {
                int idx = html.IndexOf("/releases/download/", pos, StringComparison.OrdinalIgnoreCase);
                if (idx < 0) break;
                int start = html.LastIndexOf('"', idx);
                int sqStart = html.LastIndexOf('\\'', idx);
                if (sqStart > start) start = sqStart;
                if (start < 0) break;
                start++;
                int end = html.IndexOfAny(new char[] { '"', '\\'', '?', '#' }, idx);
                if (end <= idx) break;
                string rel = html.Substring(start, end - start);
                if (rel.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                    rel.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return rel.StartsWith("http", StringComparison.OrdinalIgnoreCase) ? rel : ("https://github.com" + rel);
                }
                pos = end + 1;
            }
            return "";
        }

        static bool TryFetchLatestFromGitHubWeb(out string latestVersion, out string ghUrl, out string setupUrl)
        {
            latestVersion = "";
            ghUrl = "";
            setupUrl = "";
            string latestEndpoint = "https://github.com/Gavosta/PlayOn/releases/latest";
            string resolvedUrl = "";

            try
            {
                var req = (HttpWebRequest)WebRequest.Create(latestEndpoint);
                req.Method = "GET";
                req.Timeout = 8000;
                req.ReadWriteTimeout = 8000;
                req.AllowAutoRedirect = true;
                req.UserAgent = "PlayOnHostAdmin/${RELEASE_VERSION}";
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    resolvedUrl = resp.ResponseUri != null ? resp.ResponseUri.AbsoluteUri : "";
                    latestVersion = ExtractVersionFromReleaseUrl(resolvedUrl);
                    if (string.IsNullOrEmpty(latestVersion))
                    {
                        using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                        {
                            string html = sr.ReadToEnd();
                            latestVersion = ExtractVersionFromReleaseUrl(html);
                            setupUrl = ExtractAssetHrefFromHtml(html, "PlayOn-Host-Admin-Setup-");
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                AppendLog("[UpdateCheck] GitHub Web echec: " + ex.Message);
            }

            if (string.IsNullOrEmpty(latestVersion))
            {
                resolvedUrl = RunCurlGetText(latestEndpoint, "text/html", 8, true);
                latestVersion = ExtractVersionFromReleaseUrl(resolvedUrl);
            }

            if (string.IsNullOrEmpty(latestVersion)) return false;

            string tag = "v" + latestVersion;
            ghUrl = "https://github.com/Gavosta/PlayOn/releases/tag/" + tag;
            if (string.IsNullOrEmpty(setupUrl))
            {
                string expandedHtml = DownloadTextWithFallback(
                    "https://github.com/Gavosta/PlayOn/releases/expanded_assets/" + tag,
                    "text/html",
                    8000
                );
                setupUrl = ExtractAssetHrefFromHtml(expandedHtml, "PlayOn-Host-Admin-Setup-");
            }
            return true;
        }

        static void CheckAndInstallHostUpdateSync(bool triggerInstallIfFound, bool showUserFeedback)
        {
            if (Interlocked.CompareExchange(ref updateCheckInFlight, 1, 0) != 0) return;
            try
            {
            string updLatest = "";
            string updGhUrl = "";
            string setupAssetUrl = "";
            string updSource = "";
            bool hasUpdate = false;
            bool fetchedUpdate = false;

            try
            {
                string updJson = "";
                try
                {
                    using (var localWc = new TimeoutWebClient(2000))
                    {
                        localWc.Headers.Add("User-Agent", "PlayOnHostAdmin/${RELEASE_VERSION}");
                        updJson = localWc.DownloadString("http://127.0.0.1:3000/api/updates/check?force=1");
                    }
                }
                catch { updJson = ""; }

                updSource = ExtractJsonString(updJson, "source");
                if (!string.Equals(updSource, "github", StringComparison.OrdinalIgnoreCase))
                {
                    updJson = DownloadTextWithFallback(
                        "https://api.github.com/repos/Gavosta/PlayOn/releases/latest",
                        "application/vnd.github+json",
                        8000
                    );
                    if (!string.IsNullOrEmpty(updJson)) updSource = "github";
                }

                if (!string.IsNullOrEmpty(updJson))
                {
                    updLatest = ExtractJsonString(updJson, "latestVersion");
                    if (string.IsNullOrEmpty(updLatest))
                    {
                        updLatest = ExtractJsonString(updJson, "tag_name").TrimStart('v', 'V');
                    }
                    updGhUrl = ExtractJsonString(updJson, "githubReleaseUrl");
                    if (string.IsNullOrEmpty(updGhUrl)) updGhUrl = ExtractJsonString(updJson, "html_url");
                    setupAssetUrl = ExtractAssetDownloadUrl(updJson, "PlayOn-Host-Admin-Setup-");
                    fetchedUpdate = string.Equals(updSource, "github", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(updLatest);
                }

                if (!fetchedUpdate || CompareSemver(updLatest, "${RELEASE_VERSION}") <= 0)
                {
                    string webVer;
                    string webReleaseUrl;
                    string webSetupUrl;
                    if (TryFetchLatestFromGitHubWeb(out webVer, out webReleaseUrl, out webSetupUrl))
                    {
                        if (!fetchedUpdate || CompareSemver(webVer, updLatest) > 0)
                        {
                            updLatest = webVer;
                            if (!string.IsNullOrEmpty(webReleaseUrl)) updGhUrl = webReleaseUrl;
                            if (!string.IsNullOrEmpty(webSetupUrl)) setupAssetUrl = webSetupUrl;
                            fetchedUpdate = true;
                        }
                    }
                }

                if (fetchedUpdate)
                {
                    hasUpdate = CompareSemver(updLatest, "${RELEASE_VERSION}") > 0;
                }
            }
            catch (Exception ex)
            {
                AppendLog("[UpdateCheck-ERR] " + ex.Message);
            }

            if (mainForm == null || !mainForm.IsHandleCreated || mainForm.IsDisposed) return;
            mainForm.BeginInvoke((Action)(() => {
                updateLink.Enabled = true;
                if (fetchedUpdate)
                {
                    updateChecked = true;
                    if (!string.IsNullOrEmpty(updGhUrl)) releaseDownloadUrl = updGhUrl;
                    latestHostVersion = updLatest;
                    hostSetupDownloadUrl = hasUpdate && !string.IsNullOrEmpty(setupAssetUrl) ? setupAssetUrl : "";
                }

                if (fetchedUpdate && hasUpdate && !string.IsNullOrEmpty(hostSetupDownloadUrl))
                {
                    updateLink.Text = "Installer M.A.J v" + updLatest + " (direct)";
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    if (trayUpdateItem != null)
                    {
                        trayUpdateItem.Text = "Installer mise a jour v" + updLatest + " (donnees conservees)";
                        trayUpdateItem.Enabled = true;
                    }
                    if (triggerInstallIfFound)
                    {
                        if (!ShouldSkipAutoUpdateAttempt(updLatest))
                        {
                            RecordAutoUpdateAttempt(updLatest);
                            DownloadAndInstallHostUpdateAsync();
                        }
                        else
                        {
                            AppendLog("[UpdateCheck] Tentative automatique deja effectuee recemment pour v" + updLatest + " -> clic manuel requis pour eviter une boucle de redemarrage.");
                            if (showUserFeedback || !isUpdating)
                            {
                                statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                                statusLabel.Text = "M.A.J v" + updLatest + " disponible. Cliquez sur le lien ci-dessus pour reessayer.";
                            }
                        }
                    }
                }
                else if (fetchedUpdate && hasUpdate)
                {
                    updateLink.Text = "M.A.J dispo : v" + updLatest;
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    AppendLog("[UpdateCheck] Mise a jour v" + updLatest + " disponible sur GitHub, installateur .exe encore en cours de publication.");
                    if (showUserFeedback && !isUpdating)
                    {
                        statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
                        statusLabel.Text = "Mise a jour v" + updLatest + " disponible sur GitHub, installateur en cours de publication.";
                    }
                }
                else if (fetchedUpdate)
                {
                    updateLink.Text = "v${RELEASE_VERSION} · A jour";
                    updateLink.LinkColor = Color.FromArgb(34, 197, 94);
                    if (trayUpdateItem != null) trayUpdateItem.Text = "PlayOn v${RELEASE_VERSION} a jour (re-verifier)";
                }
                else
                {
                    updateLink.Text = showUserFeedback ? "v${RELEASE_VERSION} · Hors ligne" : "v${RELEASE_VERSION} · Verifier M.A.J";
                    updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    if (showUserFeedback)
                    {
                        AppendLog("[UpdateCheck] Verification manuelle impossible : GitHub inaccessible.");
                        if (!isUpdating)
                        {
                            statusLabel.ForeColor = Color.FromArgb(154, 163, 178);
                            statusLabel.Text = "Impossible de contacter GitHub pour verifier les mises a jour (hors ligne ?).";
                        }
                    }
                    else
                    {
                        AppendLog("[UpdateCheck] GitHub inaccessible (hors ligne ?) - nouvelle tentative automatique dans 5 minutes.");
                    }
                }
            }));
            }
            finally
            {
                Interlocked.Exchange(ref updateCheckInFlight, 0);
            }
        }

        static int CompareSemver(string a, string b)
        {
            var pa = (a ?? "0").Split('.');
            var pb = (b ?? "0").Split('.');
            int len = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < len; i++)
            {
                int va = 0;
                int vb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out va);
                if (i < pb.Length) int.TryParse(pb[i], out vb);
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        static string GetAutoUpdateAttemptFilePath()
        {
            return Path.Combine(Path.GetTempPath(), "PlayOn-SelfUpdate-LastAttempt.txt");
        }

        static bool ShouldSkipAutoUpdateAttempt(string targetVersion)
        {
            try
            {
                if (string.IsNullOrEmpty(targetVersion)) return false;
                string marker = GetAutoUpdateAttemptFilePath();
                if (!File.Exists(marker)) return false;
                string content = File.ReadAllText(marker, Encoding.ASCII).Trim();
                string[] parts = content.Split('|');
                if (parts.Length < 2) return false;
                if (!string.Equals(parts[0].Trim(), targetVersion.Trim(), StringComparison.OrdinalIgnoreCase)) return false;
                long ticks;
                if (!long.TryParse(parts[1].Trim(), out ticks)) return false;
                var elapsed = DateTime.UtcNow - new DateTime(ticks, DateTimeKind.Utc);
                return elapsed.TotalMinutes >= -5 && elapsed.TotalMinutes < 30;
            }
            catch
            {
                return false;
            }
        }

        static void RecordAutoUpdateAttempt(string targetVersion)
        {
            try
            {
                if (string.IsNullOrEmpty(targetVersion)) return;
                File.WriteAllText(GetAutoUpdateAttemptFilePath(), targetVersion.Trim() + "|" + DateTime.UtcNow.Ticks.ToString(), Encoding.ASCII);
            }
            catch { }
        }

        static void DownloadAndInstallHostUpdateAsync()
        {
            if (isUpdating) return;
            if (string.IsNullOrEmpty(hostSetupDownloadUrl) ||
                CompareSemver(latestHostVersion, "${RELEASE_VERSION}") <= 0)
            {
                hostSetupDownloadUrl = "";
                CheckAndInstallHostUpdateAsync(true);
                return;
            }
            isUpdating = true;
            ShowMainWindow();
            updateLink.Enabled = false;
            if (trayUpdateItem != null) trayUpdateItem.Enabled = false;
            updateLink.Text = "Telechargement...";
            statusLabel.ForeColor = Color.FromArgb(251, 146, 60);
            statusLabel.Text = "Telechargement direct de la mise a jour v" + latestHostVersion + " (donnees conservees)...";

            try
            {
                string verFile = string.IsNullOrEmpty(latestHostVersion) ? "latest" : latestHostVersion;
                string tmpExe = Path.Combine(Path.GetTempPath(), "PlayOn-Host-Admin-Setup-" + verFile + ".exe");
                if (File.Exists(tmpExe)) File.Delete(tmpExe);
                var wc = new TimeoutWebClient(180000);
                wc.Headers.Add("User-Agent", "PlayOnHostAdmin/${RELEASE_VERSION}");
                wc.DownloadProgressChanged += (s, ev) => {
                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        statusLabel.Text = "Telechargement mise a jour v" + latestHostVersion + " : " + ev.ProgressPercentage + "%...";
                    }));
                };
                wc.DownloadFileCompleted += (s, ev) => {
                    wc.Dispose();
                    if (ev.Error != null)
                    {
                        isUpdating = false;
                        AppendLog("[Update-ERR] Telechargement echoue : " + ev.Error.Message);
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.Text = "Reessayer M.A.J v" + latestHostVersion;
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                statusLabel.Text = "Echec telechargement M.A.J : " + ev.Error.Message;
                            }));
                        }
                        return;
                    }
                    try
                    {
                        var fi = new FileInfo(tmpExe);
                        if (!fi.Exists || fi.Length < 500000)
                        {
                            throw new Exception("Installateur Windows incomplet (" + (fi.Exists ? fi.Length.ToString() : "0") + " octets).");
                        }
                        byte[] header = new byte[2];
                        using (var fs = File.OpenRead(tmpExe))
                        {
                            if (fs.Read(header, 0, 2) < 2 || header[0] != 0x4D || header[1] != 0x5A)
                            {
                                throw new Exception("Fichier telecharge invalide (en-tete PE manquant).");
                            }
                        }
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                if (pollTimer != null) pollTimer.Stop();
                                statusLabel.ForeColor = Color.FromArgb(34, 197, 94);
                                statusLabel.Text = "Installation v" + latestHostVersion + " en cours (vos donnees sont intactes)...";
                            }));
                        }
                        string appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\');
                        string helperPs1 = Path.Combine(Path.GetTempPath(), "PlayOn-SelfUpdate-Host.ps1");
                        string innoLog = Path.Combine(Path.GetTempPath(), "PlayOn-InnoSetup-SelfUpdate.log");
                        string logFile = Path.Combine(Path.GetTempPath(), "PlayOn-Host-Update-Log.txt");
                        string escInst = tmpExe.Replace("'", "''");
                        string escDir = appDir.Replace("'", "''");
                        string escInnoLog = innoLog.Replace("'", "''");
                        string escLogFile = logFile.Replace("'", "''");
                        string escVer = (latestHostVersion ?? "").Trim().Replace("'", "''");
                        string psBody =
                            "$ErrorActionPreference = 'Continue'\\r\\n" +
                            "$Inst = '" + escInst + "'\\r\\n" +
                            "$AppDir = '" + escDir + "'\\r\\n" +
                            "$ExpectedVer = '" + escVer + "'\\r\\n" +
                            "$InnoLog = '" + escInnoLog + "'\\r\\n" +
                            "$LogFile = '" + escLogFile + "'\\r\\n" +
                            "$HostExe = Join-Path $AppDir 'PlayOn-Host-Admin.exe'\\r\\n" +
                            "$StartPs1 = Join-Path $AppDir 'Start-PlayOn-Server.ps1'\\r\\n" +
                            "$AttemptMarker = Join-Path $env:TEMP 'PlayOn-SelfUpdate-LastAttempt.txt'\\r\\n" +
                            "try {\\r\\n" +
                            "  Start-Sleep -Milliseconds 700\\r\\n" +
                            "  Unblock-File -LiteralPath $Inst -ErrorAction SilentlyContinue\\r\\n" +
                            "  $escapedDir = [regex]::Escape($AppDir)\\r\\n" +
                            "  $portPattern = 'PlayOnHostAdmin|server\\\\.(mjs|ts)|localhost:3000|127\\\\.0\\\\.0\\\\.1:3000'\\r\\n" +
                            "  $deadline = (Get-Date).AddSeconds(12)\\r\\n" +
                            "  while ((Get-Date) -lt $deadline) {\\r\\n" +
                            "    Get-Process -Name 'PlayOn-Player','PlayOn-Host-Admin' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue\\r\\n" +
                            "    try { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($AppDir, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}\\r\\n" +
                            "    try { Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $PID -and $_.Name -match '^(node|tsx|cloudflared|ffmpeg|ffprobe)\\\\.exe$' -and $_.CommandLine -and ($_.CommandLine -match $escapedDir -or $_.CommandLine -match $portPattern) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } } catch {}\\r\\n" +
                            "    $listeners = @()\\r\\n" +
                            "    try { $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) } catch { $listeners = @() }\\r\\n" +
                            "    foreach ($l in $listeners) { if ($l.OwningProcess -gt 0 -and $l.OwningProcess -ne $PID) { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue } }\\r\\n" +
                            "    $hostAlive = $null -ne (Get-Process -Name 'PlayOn-Host-Admin' -ErrorAction SilentlyContinue)\\r\\n" +
                            "    if ($listeners.Count -eq 0 -and -not $hostAlive) { break }\\r\\n" +
                            "    Start-Sleep -Milliseconds 300\\r\\n" +
                            "  }\\r\\n" +
                            "  $needsElevation = $false\\r\\n" +
                            "  try { $probe = Join-Path $AppDir ('.playon-write-' + $PID + '.tmp'); [System.IO.File]::WriteAllText($probe, 'ok'); Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue } catch { $needsElevation = $true }\\r\\n" +
                            "  $ArgList = '/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=\\"' + $InnoLog + '\\" /DIR=\\"' + $AppDir + '\\"'\\r\\n" +
                            "  if ($needsElevation) { $p = Start-Process -FilePath $Inst -ArgumentList $ArgList -Verb RunAs -Wait -PassThru } else { $p = Start-Process -FilePath $Inst -ArgumentList $ArgList -Wait -PassThru }\\r\\n" +
                            "  $exitCode = if ($p) { $p.ExitCode } else { -1 }\\r\\n" +
                            "  Add-Content -LiteralPath $LogFile -Value ('[' + (Get-Date -Format o) + '] SelfUpdate installateur exit=' + $exitCode) -Encoding UTF8 -ErrorAction SilentlyContinue\\r\\n" +
                            "  $versionOk = $true\\r\\n" +
                            "  $pkgPath = Join-Path $AppDir 'package.json'\\r\\n" +
                            "  if ($exitCode -eq 0 -and $ExpectedVer -and (Test-Path -LiteralPath $pkgPath)) {\\r\\n" +
                            "    try {\\r\\n" +
                            "      $instVer = ((Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json).version).ToString().Trim()\\r\\n" +
                            "      if ($instVer -and ($instVer -ne $ExpectedVer)) { $versionOk = $false; Add-Content -LiteralPath $LogFile -Value ('[' + (Get-Date -Format o) + '] SelfUpdate version incomplete: v' + $instVer + ' != v' + $ExpectedVer) -Encoding UTF8 -ErrorAction SilentlyContinue }\\r\\n" +
                            "    } catch {}\\r\\n" +
                            "  }\\r\\n" +
                            "  if ($exitCode -eq 0 -and $versionOk) {\\r\\n" +
                            "    Remove-Item -LiteralPath $Inst -Force -ErrorAction SilentlyContinue\\r\\n" +
                            "    Remove-Item -LiteralPath $AttemptMarker -Force -ErrorAction SilentlyContinue\\r\\n" +
                            "  } else {\\r\\n" +
                            "    if ($ExpectedVer) { Set-Content -LiteralPath $AttemptMarker -Value ($ExpectedVer + '|' + [DateTime]::UtcNow.Ticks) -Encoding ASCII -ErrorAction SilentlyContinue }\\r\\n" +
                            "    Set-Content -LiteralPath (Join-Path $env:TEMP 'PlayOn-Host-Update-Error.log') -Value ('Installateur termine avec le code ' + $exitCode + ' (versionOk=' + $versionOk + ')') -Encoding UTF8 -ErrorAction SilentlyContinue\\r\\n" +
                            "  }\\r\\n" +
                            "} catch {\\r\\n" +
                            "  if ($ExpectedVer) { try { Set-Content -LiteralPath $AttemptMarker -Value ($ExpectedVer + '|' + [DateTime]::UtcNow.Ticks) -Encoding ASCII -ErrorAction SilentlyContinue } catch {} }\\r\\n" +
                            "  Add-Content -LiteralPath $LogFile -Value ('[' + (Get-Date -Format o) + '] SelfUpdate ERREUR: ' + $_) -Encoding UTF8 -ErrorAction SilentlyContinue\\r\\n" +
                            "} finally {\\r\\n" +
                            "  Remove-Item -LiteralPath (Join-Path $env:TEMP 'PlayOn-Host-Remote-Update.request'), (Join-Path $env:TEMP 'PlayOn-Host-Remote-Restart.request') -Force -ErrorAction SilentlyContinue\\r\\n" +
                            "  Start-Sleep -Milliseconds 800\\r\\n" +
                            "  if (-not (Get-Process -Name 'PlayOn-Host-Admin' -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $HostExe)) {\\r\\n" +
                            "    Start-Process -FilePath $HostExe -ArgumentList '--after-update' -WorkingDirectory $AppDir\\r\\n" +
                            "  } elseif (Test-Path -LiteralPath $StartPs1) {\\r\\n" +
                            "    Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"' + $StartPs1 + '\\"') -WorkingDirectory $AppDir\\r\\n" +
                            "  }\\r\\n" +
                            "}\\r\\n";
                        File.WriteAllText(helperPs1, psBody, new UTF8Encoding(true));

                        bool launchedDetached = false;
                        try
                        {
                            string escHelper = helperPs1.Replace("'", "''");
                            string launchPs =
                                "$helper = '" + escHelper + "'\\r\\n" +
                                "$dir = '" + escDir + "'\\r\\n" +
                                "$q = [char]34\\r\\n" +
                                "$cmd = 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ' + $q + $helper + $q\\r\\n" +
                                "$si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly -ErrorAction SilentlyContinue\\r\\n" +
                                "$createArgs = @{ CommandLine = $cmd; CurrentDirectory = $dir }\\r\\n" +
                                "if ($si) { $createArgs['ProcessStartupInformation'] = $si }\\r\\n" +
                                "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments $createArgs -ErrorAction Stop\\r\\n" +
                                "if ($r -and $r.ReturnValue -eq 0 -and $r.ProcessId -gt 0) { exit 0 } else { exit 1 }";
                            string encodedLaunch = Convert.ToBase64String(Encoding.Unicode.GetBytes(launchPs));
                            var launcherInfo = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand " + encodedLaunch);
                            launcherInfo.UseShellExecute = false;
                            launcherInfo.CreateNoWindow = true;
                            var lp = Process.Start(launcherInfo);
                            if (lp != null && lp.WaitForExit(8000) && lp.ExitCode == 0)
                            {
                                launchedDetached = true;
                            }
                        }
                        catch { }
                        if (!launchedDetached)
                        {
                            var psInfo = new ProcessStartInfo("powershell.exe", "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"" + helperPs1 + "\\"");
                            psInfo.UseShellExecute = false;
                            psInfo.CreateNoWindow = true;
                            psInfo.WindowStyle = ProcessWindowStyle.Hidden;
                            Process.Start(psInfo);
                        }
                        QuitCompletely();
                    }
                    catch (Exception ex)
                    {
                        isUpdating = false;
                        AppendLog("[Update-ERR] " + ex.Message);
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.Text = "Reessayer M.A.J v" + latestHostVersion;
                                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                                statusLabel.Text = "Erreur installation M.A.J : " + ex.Message;
                            }));
                        }
                    }
                };
                wc.DownloadFileAsync(new Uri(hostSetupDownloadUrl), tmpExe);
            }
            catch (Exception ex)
            {
                isUpdating = false;
                updateLink.Enabled = true;
                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                statusLabel.ForeColor = Color.FromArgb(239, 68, 68);
                statusLabel.Text = "Erreur mise a jour : " + ex.Message;
            }
        }

        static string ExtractAssetDownloadUrl(string json, string assetPrefix)
        {
            string[] keys = new string[] { "\\"downloadUrl\\":\\"", "\\"browser_download_url\\":\\"" };
            foreach (var key in keys)
            {
                int pos = 0;
                while (pos < json.Length)
                {
                    int urlIdx = json.IndexOf(key, pos, StringComparison.Ordinal);
                    if (urlIdx < 0) break;
                    int start = urlIdx + key.Length;
                    int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
                    if (end <= start) break;
                    string candidate = json.Substring(start, end - start);
                    if (candidate.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                        candidate.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        return candidate;
                    }
                    pos = end + 1;
                }
            }
            return "";
        }

        static string ExtractJsonString(string json, string key)
        {
            string token = "\\"" + key + "\\":\\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return "";
            int start = idx + token.Length;
            int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
            return end > start ? json.Substring(start, end - start) : "";
        }

        static void OpenAdminBrowser(string targetUrl)
        {
            try
            {
                Process.Start(new ProcessStartInfo(targetUrl) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show(mainForm, "Impossible d'ouvrir l'interface Web PlayOn dans le navigateur par défaut. " + ex.Message, "PlayOn Host Admin", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        static void StopServer()
        {
            isStopping = true;
            try
            {
                if (serverProc != null && !serverProc.HasExited)
                {
                    try
                    {
                        string tkArgs = isUpdating ? ("/F /PID " + serverProc.Id) : ("/T /F /PID " + serverProc.Id);
                        var tk = new ProcessStartInfo("taskkill.exe", tkArgs);
                        tk.UseShellExecute = false;
                        tk.CreateNoWindow = true;
                        var p = Process.Start(tk);
                        if (p != null) p.WaitForExit(3000);
                    }
                    catch { }
                    try { if (!serverProc.HasExited) serverProc.Kill(); } catch { }
                }
            }
            catch { }
        }
    }
}
`;

      const buildHostExeBat = `@echo off
title Compilation PlayOn-Host-Admin.exe
set CSC=%SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe
if exist "%~dp0playon.ico" (
  "%CSC%" /target:winexe /win32icon:"%~dp0playon.ico" /out:"%~dp0PlayOn-Host-Admin.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnHostAdmin.cs"
) else (
  "%CSC%" /target:winexe /out:"%~dp0PlayOn-Host-Admin.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "%~dp0PlayOnHostAdmin.cs"
)
if %errorlevel%==0 (
  echo [OK] PlayOn-Host-Admin.exe cree avec succes !
) else (
  echo [Erreur] Impossible de compiler PlayOn-Host-Admin.exe
)
`;

      const installHostPs1 = `# PlayOn v${RELEASE_VERSION} — Installateur Serveur Hote Windows (Admin uniquement)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "=== Installation PlayOn Host Admin v${RELEASE_VERSION} ===" -ForegroundColor Yellow

$BundledNode = Join-Path $PSScriptRoot "bin\\node.exe"
if (-not (Test-Path $BundledNode) -and -not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Node.js 22 LTS absent -> installation automatique via winget..." -ForegroundColor Cyan
    winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
  } else {
    Write-Host "Installez Node.js 22+ depuis https://nodejs.org/ puis relancez Install-Windows-Host.bat" -ForegroundColor Red
    exit 1
  }
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installation de FFmpeg (transcodage H.265/H.264/MKV/AVI/AC3/FLAC CPU+GPU)..." -ForegroundColor Cyan
    try { winget install --id Gyan.FFmpeg --exact --accept-package-agreements --accept-source-agreements } catch {}
  }
}

$ExePath = Join-Path $PSScriptRoot "PlayOn-Host-Admin.exe"
if (-not (Test-Path $ExePath) -and (Test-Path (Join-Path $PSScriptRoot "Build-Host-Admin-Exe.bat"))) {
  cmd /c (Join-Path $PSScriptRoot "Build-Host-Admin-Exe.bat")
}

try {
  New-NetFirewallRule -DisplayName "PlayOn Serveur Media (Port 3000)" \`
    -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  New-NetFirewallRule -DisplayName "PlayOn Decouverte TV DLNA (UDP 1900)" \`
    -Direction Inbound -Protocol UDP -LocalPort 1900 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  Write-Host "[OK] Pare-feu Windows ouvert sur le reseau prive (TCP 3000, UDP 1900 DLNA)." -ForegroundColor Green
} catch {
  Write-Host "[Info] Executez en Administrateur si vous souhaitez ouvrir le pare-feu automatiquement." -ForegroundColor DarkYellow
}

$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"
$IcoPath = Join-Path $PSScriptRoot "playon.ico"
$CreateDesktopShortcut = $true
$CreateStartMenuShortcut = $true
if ([Environment]::UserInteractive) {
  try {
    $DesktopChoice = Read-Host "Creer un raccourci PlayOn Host Admin sur le Bureau ? (O/n)"
    if ($DesktopChoice -match '^(n|non|no|0)$') { $CreateDesktopShortcut = $false }
    $StartMenuChoice = Read-Host "Creer un raccourci PlayOn Host Admin dans le menu Demarrer ? (O/n)"
    if ($StartMenuChoice -match '^(n|non|no|0)$') { $CreateStartMenuShortcut = $false }
  } catch {}
}
$TargetDirs = @()
if ($CreateDesktopShortcut) { $TargetDirs += $Desktop }
if ($CreateStartMenuShortcut) { $TargetDirs += $StartMenu }
foreach ($dir in @($Desktop, $StartMenu)) {
  Remove-Item (Join-Path $dir "LibreStream Host Admin.lnk") -Force -ErrorAction SilentlyContinue
}
if (-not $CreateDesktopShortcut) {
  Remove-Item (Join-Path $Desktop "PlayOn Host Admin.lnk") -Force -ErrorAction SilentlyContinue
}
if (-not $CreateStartMenuShortcut) {
  Remove-Item (Join-Path $StartMenu "PlayOn Host Admin.lnk") -Force -ErrorAction SilentlyContinue
}
foreach ($dir in $TargetDirs) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "PlayOn Host Admin.lnk"))
  if (Test-Path $ExePath) {
    $Shortcut.TargetPath = $ExePath
    $Shortcut.IconLocation = "$ExePath,0"
  } else {
    $Shortcut.TargetPath = "powershell.exe"
    $Shortcut.Arguments = "-ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-PlayOn-Server.ps1\`""
    if (Test-Path $IcoPath) { $Shortcut.IconLocation = "$IcoPath,0" }
  }
  $Shortcut.WorkingDirectory = $PSScriptRoot
  $Shortcut.Description = "PlayOn Host Admin - Gerer le serveur et le tunnel HTTPS"
  $Shortcut.Save()
}

$CreatedLabels = @()
if ($CreateDesktopShortcut) { $CreatedLabels += "Bureau" }
if ($CreateStartMenuShortcut) { $CreatedLabels += "Menu Demarrer" }
if ($CreatedLabels.Count -gt 0) {
  Write-Host "[OK] Raccourcis crees ($($CreatedLabels -join ' & ')) : PlayOn Host Admin." -ForegroundColor Green
} else {
  Write-Host "[OK] Aucun raccourci cree (selon votre choix)." -ForegroundColor Green
}
if (Test-Path $ExePath) {
  Start-Process $ExePath
} else {
  & "$PSScriptRoot\\Start-PlayOn-Server.ps1"
}
`;

      const installHostBat = `@echo off
title Installation PlayOn Host Admin Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Host.ps1"
pause
`;

      const startPs1 = `# PlayOn Serveur Hote Windows v${RELEASE_VERSION}
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13 } catch { try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {} }
Set-Location $PSScriptRoot

$LogsDir = Join-Path $PSScriptRoot "logs"
New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
$BinDir = Join-Path $PSScriptRoot "bin"
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

Write-Host "=== PlayOn Serveur Hote Windows v${RELEASE_VERSION} ===" -ForegroundColor Yellow

$env:NODE_ENV = "production"
$env:PORT = "3000"
$env:PLAYON_HOST_OS = "windows"
$env:PLAYON_AUTO_TUNNEL = "false"
$env:PLAYON_HOST_APP_DIR = $PSScriptRoot

# Recherche fiable de Node.js (embarque -> PATH -> emplacements standards -> telechargement portable)
$NodeExe = $null
$ProgFilesX86 = [Environment]::GetFolderPath("ProgramFilesX86")
$LocalAppData = [Environment]::GetFolderPath("LocalApplicationData")
$NodeCandidates = @(
  (Join-Path $BinDir "node.exe"),
  (Join-Path $env:ProgramFiles "nodejs\\node.exe"),
  (Join-Path $ProgFilesX86 "nodejs\\node.exe"),
  (Join-Path $LocalAppData "Programs\\nodejs\\node.exe")
)
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd -and $NodeCmd.Source) {
  $NodeExe = $NodeCmd.Source
}
if (-not $NodeExe) {
  $NodeExe = $NodeCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

if (-not $NodeExe) {
  Write-Host "Node.js absent : telechargement automatique du binaire portable Node.js 22..." -ForegroundColor Cyan
  $NodeArch = if ([Environment]::Is64BitOperatingSystem) { "win-x64" } else { "win-x86" }
  $NodeVer = "v22.14.0"
  $NodeZipUrl = "https://nodejs.org/dist/$NodeVer/node-$NodeVer-$NodeArch.zip"
  $NodeZipPath = Join-Path $BinDir "node-portable.zip"
  $NodeExtractDir = Join-Path $BinDir "node-extract"
  try {
    Invoke-WebRequest -Uri $NodeZipUrl -OutFile $NodeZipPath -UseBasicParsing -TimeoutSec 120
    Expand-Archive -Path $NodeZipPath -DestinationPath $NodeExtractDir -Force
    $ExtractedNode = Get-ChildItem -Path $NodeExtractDir -Filter "node.exe" -Recurse | Select-Object -First 1
    if ($ExtractedNode) {
      Copy-Item $ExtractedNode.FullName (Join-Path $BinDir "node.exe") -Force
      $NodeExe = Join-Path $BinDir "node.exe"
      Write-Host "[OK] Node.js portable pret." -ForegroundColor Green
    }
    Remove-Item $NodeZipPath -Force -ErrorAction SilentlyContinue
    Remove-Item $NodeExtractDir -Recurse -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Error "Impossible d'installer Node.js automatiquement : $_"
    exit 1
  }
}

if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  Write-Error "Node.js 22+ introuvable. Installez Node.js depuis https://nodejs.org/"
  exit 1
}

$NodeDir = Split-Path $NodeExe -Parent
$env:PATH = "$BinDir;$NodeDir;$env:PATH"

$BundleEntry = Join-Path $PSScriptRoot "server.mjs"
$TsEntry = Join-Path $PSScriptRoot "server.ts"

if ((Test-Path -LiteralPath $BundleEntry) -and ((Get-Item -LiteralPath $BundleEntry).Length -gt 1024)) {
  Write-Host "Demarrage rapide PlayOn (bundle production) sur http://localhost:3000/?mode=host" -ForegroundColor Green
  & $NodeExe $BundleEntry
  exit $LASTEXITCODE
}

if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
  Write-Host "Installation des dependances locales..." -ForegroundColor Cyan
  $NpmCmd = Join-Path $NodeDir "npm.cmd"
  if (Test-Path $NpmCmd) {
    & $NpmCmd install --omit=dev
  } else {
    npm install --omit=dev
  }
}

if (-not (Test-Path (Join-Path $PSScriptRoot "dist"))) {
  Write-Host "Compilation de l'interface web..." -ForegroundColor Cyan
  $NpmCmd = Join-Path $NodeDir "npm.cmd"
  if (Test-Path $NpmCmd) {
    & $NpmCmd run build
  } else {
    npm run build
  }
}

$TsxCli = Join-Path $PSScriptRoot "node_modules\\tsx\\dist\\cli.mjs"
if (Test-Path $TsxCli) {
  & $NodeExe $TsxCli $TsEntry
  exit $LASTEXITCODE
}

& $NodeExe --experimental-strip-types $TsEntry
exit $LASTEXITCODE
`;

      const startBat = `@echo off
title PlayOn Host Admin Server
powershell -ExecutionPolicy Bypass -File "%~dp0Start-PlayOn-Server.ps1"
pause
`;

      const firewallPs1 = `New-NetFirewallRule -DisplayName "PlayOn Serveur Media (Port 3000)" \`
  -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow
New-NetFirewallRule -DisplayName "PlayOn Decouverte TV DLNA (UDP 1900)" \`
  -Direction Inbound -Protocol UDP -LocalPort 1900 -Profile Private -Action Allow
Write-Host "Regles pare-feu Windows ajoutees pour le profil Reseau Prive (TCP 3000, UDP 1900 DLNA)." -ForegroundColor Green
`;

      const startupPs1 = `$WshShell = New-Object -ComObject WScript.Shell
$Startup = [Environment]::GetFolderPath("Startup")
$Shortcut = $WshShell.CreateShortcut("$Startup\\PlayOn-Host-Admin.lnk")
$Shortcut.TargetPath = "powershell.exe"
$Shortcut.Arguments = "-WindowStyle Minimized -ExecutionPolicy Bypass -File \`"$PSScriptRoot\\Start-PlayOn-Server.ps1\`""
$Shortcut.WorkingDirectory = $PSScriptRoot
$Shortcut.Save()
Write-Host "Demarrage automatique configure dans : $Startup"
`;

      const innoIss = `; Script Inno Setup 6 — Genere PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe
[Setup]
AppId={{B4A1E9D2-7C34-4F8A-9E12-6D5C8A2B3F10}}
AppName=PlayOn Host Admin
AppVerName=PlayOn Host Admin
AppVersion=${RELEASE_VERSION}
UninstallDisplayName=PlayOn Host Admin
AppPublisher=PlayOn Open Source
AppPublisherURL=https://github.com/Gavosta/PlayOn
AppSupportURL=https://github.com/Gavosta/PlayOn/releases
AppUpdatesURL=https://github.com/Gavosta/PlayOn/releases
VersionInfoVersion=${RELEASE_VERSION}.0
VersionInfoCompany=PlayOn Open Source
VersionInfoDescription=PlayOn Host Admin Media Server Setup
VersionInfoProductName=PlayOn Host Admin
VersionInfoProductVersion=${RELEASE_VERSION}.0
VersionInfoCopyright=PlayOn Open Source
DefaultDirName={localappdata}\\PlayOnHostAdmin
UsePreviousAppDir=yes
DefaultGroupName=PlayOn Host Admin
UsePreviousGroup=yes
OutputBaseFilename=PlayOn-Host-Admin-Setup-${RELEASE_VERSION}
SetupIconFile=playon.ico
UninstallDisplayIcon={app}\\PlayOn-Host-Admin.exe
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
UsePreviousTasks=yes
RestartIfNeededByRun=no
CloseApplications=force
RestartApplications=no
CloseApplicationsFilter=PlayOn-Host-Admin.exe,PlayOn-Player.exe,node.exe,cloudflared.exe,ffmpeg.exe,ffprobe.exe

[Tasks]
Name: "desktopicon"; Description: "Creer un raccourci sur le Bureau"; GroupDescription: "Raccourcis :"
Name: "startmenuicon"; Description: "Creer un raccourci dans le menu Demarrer"; GroupDescription: "Raccourcis :"
Name: "autostart"; Description: "Demarrer automatiquement PlayOn Host Admin avec Windows (en arriere-plan)"; Flags: unchecked

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{autodesktop}\\PlayOn Host Admin.lnk"
Type: files; Name: "{userdesktop}\\PlayOn Host Admin.lnk"
Type: files; Name: "{userprograms}\\PlayOn Host Admin.lnk"
Type: files; Name: "{autoprograms}\\PlayOn Host Admin.lnk"
Type: files; Name: "{userprograms}\\PlayOn Host Admin\\PlayOn Host Admin.lnk"
Type: files; Name: "{autodesktop}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userdesktop}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userprograms}\\LibreStream Host Admin.lnk"
Type: files; Name: "{autoprograms}\\LibreStream Host Admin.lnk"
Type: files; Name: "{userprograms}\\LibreStream Host Admin\\LibreStream Host Admin.lnk"
Type: files; Name: "{userstartup}\\LibreStream-Host-Admin.lnk"
Type: files; Name: "{userstartup}\\PlayOn-Host-Admin.lnk"

[Icons]
Name: "{group}\\PlayOn Host Admin"; Filename: "{app}\\PlayOn-Host-Admin.exe"; IconFilename: "{app}\\playon.ico"; Tasks: startmenuicon
Name: "{autodesktop}\\PlayOn Host Admin"; Filename: "{app}\\PlayOn-Host-Admin.exe"; IconFilename: "{app}\\playon.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run"; ValueType: string; ValueName: "PlayOnHostAdmin"; ValueData: """{app}\\PlayOn-Host-Admin.exe"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\\PlayOn-Host-Admin.exe"; Parameters: "--after-update"; Description: "Lancer PlayOn Host Admin"; Flags: nowait skipifsilent

[Code]
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssInstall) and (not WizardIsTaskSelected('autostart')) then
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'PlayOnHostAdmin');
end;

procedure KillPlayOnHostProcesses(UseAppConstant: Boolean);
var
  ResultCode: Integer;
  PsCmd: String;
  AppDir: String;
begin
  AppDir := '';
  if UseAppConstant then
  begin
    AppDir := ExpandConstant('{app}');
    StringChangeEx(AppDir, '''', '''''', True);
  end;
  Exec('taskkill.exe', '/F /IM PlayOn-Host-Admin.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('taskkill.exe', '/F /IM PlayOn-Player.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  PsCmd := '-NoProfile -WindowStyle Hidden -Command "' +
    '$appDir = ''' + AppDir + '''; ' +
    'if ([string]::IsNullOrWhiteSpace($appDir)) { $appDir = Join-Path ([Environment]::GetFolderPath(''LocalApplicationData'')) ''PlayOnHostAdmin'' }; ' +
    '$escapedDir = [regex]::Escape($appDir); ' +
    '$deadline = (Get-Date).AddSeconds(9); ' +
    'while ((Get-Date) -lt $deadline) { ' +
      'Get-Process -Name ''PlayOn-Host-Admin'',''PlayOn-Player'' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; ' +
      'try { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}; ' +
      'Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $PID -and $_.Name -match ''^(node|tsx|cloudflared|ffmpeg|ffprobe)\\.exe$'' -and $_.CommandLine -and ($_.CommandLine -match $escapedDir -or $_.CommandLine -match ''PlayOnHostAdmin|server\\.(mjs|ts)|localhost:3000|127\\.0\\.0\\.1:3000'') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; ' +
      '$listeners = @(); try { $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) } catch { $listeners = @() }; ' +
      'foreach ($l in $listeners) { if ($l.OwningProcess -gt 0 -and $l.OwningProcess -ne $PID) { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue } }; ' +
      '$appAlive = $null -ne (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) }); ' +
      'if ($listeners.Count -eq 0 -and -not $appAlive) { break }; ' +
      'Start-Sleep -Milliseconds 300; ' +
    '} ' +
    'Remove-Item -LiteralPath (Join-Path $env:TEMP ''PlayOn-Host-Remote-Update.request''), (Join-Path $env:TEMP ''PlayOn-Host-Remote-Restart.request'') -Force -ErrorAction SilentlyContinue"';
  Exec('powershell.exe', PsCmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(600);
end;

function InitializeSetup(): Boolean;
begin
  KillPlayOnHostProcesses(False);
  Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  KillPlayOnHostProcesses(True);
end;
`;

      const releaseNotes = `# PlayOn Host Admin Windows (.exe) — Release v${RELEASE_VERSION}

## Application 1 : Serveur Hote & Administration Uniquement
- Executable Windows dedie (\`PlayOn-Host-Admin.exe\` / \`PlayOn-Host-Admin-Setup-${RELEASE_VERSION}.exe\`)
- Interface Admin \`/?mode=host\` : gestion des dossiers Windows, transcodage CPU/GPU (H.265, H.264, MKV, AVI, Lossless FLAC, AAC, AC3), comptes utilisateurs
- Acces HTTPS fixe par defaut via **Tailscale Funnel** (\`https://....ts.net\`) sans ouverture de port routeur

## Configuration Tailscale Funnel sur Windows Hote (actif par defaut)
1. Installez Tailscale sur le PC hote (\`tailscale.com/download\`), connectez-vous puis allez sur \`https://login.tailscale.com/admin/dns\`.
2. Descendez tout en bas de la page DNS et cliquez sur **Enable HTTPS** (verifiez que **MagicDNS** est actif).
3. Ouvrez **Windows PowerShell** et executez :
   \`tailscale funnel --bg 3000\`
   (Si un lien \`https://login.tailscale.com/...\` s'affiche la premiere fois, ouvrez-le pour autoriser Funnel puis relancez la commande.)
   - Verifier l'URL plus tard : \`tailscale funnel status\`
   - Desactiver si besoin : \`tailscale funnel --https=443 off\`
4. PlayOn detecte automatiquement votre URL fixe \`https://....ts.net\` au demarrage (ou collez-la dans **Reseau -> Tailscale Funnel HTTPS fixe (Par defaut)**).
`;

      const preUpdatePs1 = `# PlayOn Windows Host — Mise a jour a la demande dans le profil utilisateur
param(
  [string]$PackagePath = ""
)
$ErrorActionPreference = "Continue"
$AppDir = $PSScriptRoot.TrimEnd('\\')
$HostExe = Join-Path $AppDir "PlayOn-Host-Admin.exe"
$escapedDir = [regex]::Escape($AppDir)

Write-Host "[1/4] Fermeture de toutes les fenetres et processus PlayOn..." -ForegroundColor Yellow
$deadline = (Get-Date).AddSeconds(12)
while ((Get-Date) -lt $deadline) {
  Get-Process -Name "PlayOn-Player","PlayOn-Host-Admin" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  try { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($AppDir, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue } catch {}
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "^(node|tsx|cloudflared|ffmpeg|ffprobe)\\.exe$" -and $_.CommandLine -and ($_.CommandLine -match $escapedDir -or $_.CommandLine -match "PlayOnHostAdmin|server\\.(mjs|ts)|localhost:3000|127\\.0\\.0\\.1:3000") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  $listeners = @()
  try { $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) } catch { $listeners = @() }
  foreach ($l in $listeners) { if ($l.OwningProcess -gt 0) { Stop-Process -Id $l.OwningProcess -Force -ErrorAction SilentlyContinue } }
  $hostAlive = $null -ne (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue)
  if ($listeners.Count -eq 0 -and -not $hostAlive) { break }
  Start-Sleep -Milliseconds 300
}

Write-Host "[2/4] Nettoyage des signaux temporaires..." -ForegroundColor Yellow
Remove-Item -LiteralPath (Join-Path $env:TEMP "PlayOn-Host-Remote-Update.request"), (Join-Path $env:TEMP "PlayOn-Host-Remote-Restart.request") -Force -ErrorAction SilentlyContinue

if ($PackagePath -and (Test-Path -LiteralPath $PackagePath)) {
  Write-Host "[3/4] Application de la mise a jour dans le profil Windows..." -ForegroundColor Cyan
  Unblock-File -LiteralPath $PackagePath -ErrorAction SilentlyContinue
  if ($PackagePath.EndsWith(".exe")) {
    $InnoLog = Join-Path $env:TEMP "PlayOn-InnoSetup-PreUpdate.log"
    $ArgList = "/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /LOG=\`"$InnoLog\`" /DIR=\`"$AppDir\`""
    $p = Start-Process -FilePath $PackagePath -ArgumentList $ArgList -Wait -PassThru
    if ($p -and $p.ExitCode -ne 0) {
      Write-Warning "L'installateur a retourne le code $($p.ExitCode)."
    }
  } elseif ($PackagePath.EndsWith(".zip")) {
    $ExtractDir = Join-Path $env:TEMP ("PlayOn-PreUpdate-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    Expand-Archive -LiteralPath $PackagePath -DestinationPath $ExtractDir -Force
    $TopItems = Get-ChildItem -Path $ExtractDir
    $SrcRoot = if ($TopItems.Count -eq 1 -and $TopItems[0].PSIsContainer) { $TopItems[0].FullName } else { $ExtractDir }
    Get-ChildItem -Path $SrcRoot -Force | Where-Object { $_.Name -notin @("media_storage", ".env", "logs", "host-folders.json", "server-config.json") } | ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination $AppDir -Recurse -Force
    }
    Remove-Item -LiteralPath $ExtractDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "[4/4] Relance de PlayOn Host Admin..." -ForegroundColor Green
if (-not (Get-Process -Name "PlayOn-Host-Admin" -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $HostExe)) {
  Start-Process -FilePath $HostExe -ArgumentList "--after-update" -WorkingDirectory $AppDir
}
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOnHostAdmin.cs`, content: hostAdminCs },
          { name: `${root}/Build-Host-Admin-Exe.bat`, content: buildHostExeBat },
          { name: `${root}/Install-Windows-Host.bat`, content: installHostBat },
          { name: `${root}/Install-Windows-Host.ps1`, content: installHostPs1 },
          { name: `${root}/PreUpdate-PlayOn-Host.ps1`, content: preUpdatePs1 },
          { name: `${root}/Start-PlayOn-Server.bat`, content: startBat },
          { name: `${root}/Start-PlayOn-Server.ps1`, content: startPs1 },
          { name: `${root}/Open-Windows-Firewall.ps1`, content: firewallPs1 },
          { name: `${root}/Enable-AutoStart.ps1`, content: startupPs1 },
          { name: `${root}/PlayOn-Host-Setup.iss`, content: innoIss },
          { name: `${root}/host-folders.json`, content: foldersJson },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Windows-Host-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'windows': {
      const root = `PlayOn-v${RELEASE_VERSION}-Windows-Client`;

      const playerCs = `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Windows.Forms.Integration;
using WpfMediaElement = System.Windows.Controls.MediaElement;
using WpfStretch = System.Windows.Media.Stretch;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PlayOnPlayer
{
    class NativeFamilyProfile
    {
        public string id;
        public string name;
        public string username;
        public string linkedUsername;
        public string avatarColor;
        public bool hasPin;
    }

    class NativeMediaItem
    {
        public string id;
        public string title;
        public string filename;
        public string category;
        public string mediaKind;
        public string posterUrl;
        public double durationSec;
    }

    class NativeMediaPlayerForm : Form
    {
        private readonly WpfMediaElement mediaElement;
        private readonly TrackBar seekBar;
        private readonly Label timeLabel;
        private readonly System.Windows.Forms.Timer positionTimer;
        private bool isSeeking;

        public NativeMediaPlayerForm(string streamUrl, string title)
        {
            Text = title + " — PlayOn";
            StartPosition = FormStartPosition.CenterParent;
            WindowState = FormWindowState.Maximized;
            BackColor = Color.Black;
            ForeColor = Color.White;
            KeyPreview = true;

            var mediaHost = new ElementHost();
            mediaHost.Dock = DockStyle.Fill;
            mediaElement = new WpfMediaElement();
            mediaElement.LoadedBehavior = System.Windows.Controls.MediaState.Manual;
            mediaElement.UnloadedBehavior = System.Windows.Controls.MediaState.Stop;
            mediaElement.Stretch = WpfStretch.Uniform;
            mediaElement.MediaOpened += (s, e) => {
                if (mediaElement.NaturalDuration.HasTimeSpan)
                    seekBar.Maximum = Math.Max(1, (int)mediaElement.NaturalDuration.TimeSpan.TotalSeconds);
                mediaElement.Play();
            };
            mediaElement.MediaFailed += (s, e) => {
                MessageBox.Show(this, "La lecture native a échoué. Vérifiez que le serveur peut transcoder en H.264/AAC et que FFmpeg est installé.", "Lecture impossible", MessageBoxButtons.OK, MessageBoxIcon.Error);
            };
            mediaHost.Child = mediaElement;

            var controls = new Panel();
            controls.Dock = DockStyle.Bottom;
            controls.Height = 64;
            controls.BackColor = Color.FromArgb(17, 21, 30);

            var playButton = new Button();
            playButton.Text = "Lecture / Pause";
            playButton.Location = new Point(14, 15);
            playButton.Size = new Size(124, 34);
            playButton.Click += (s, e) => {
                if (mediaElement.CanPause && mediaElement.Position > TimeSpan.Zero)
                    mediaElement.Pause();
                else
                    mediaElement.Play();
            };

            var stopButton = new Button();
            stopButton.Text = "Arrêter";
            stopButton.Location = new Point(146, 15);
            stopButton.Size = new Size(86, 34);
            stopButton.Click += (s, e) => Close();

            seekBar = new TrackBar();
            seekBar.Minimum = 0;
            seekBar.Maximum = 1;
            seekBar.TickStyle = TickStyle.None;
            seekBar.Location = new Point(244, 10);
            seekBar.Size = new Size(560, 44);
            seekBar.MouseDown += (s, e) => isSeeking = true;
            seekBar.MouseUp += (s, e) => {
                isSeeking = false;
                if (mediaElement.NaturalDuration.HasTimeSpan)
                    mediaElement.Position = TimeSpan.FromSeconds(seekBar.Value);
            };

            timeLabel = new Label();
            timeLabel.Text = "00:00 / 00:00";
            timeLabel.AutoSize = true;
            timeLabel.Location = new Point(815, 23);
            timeLabel.ForeColor = Color.FromArgb(244, 245, 247);

            controls.Controls.Add(playButton);
            controls.Controls.Add(stopButton);
            controls.Controls.Add(seekBar);
            controls.Controls.Add(timeLabel);
            Controls.Add(mediaHost);
            Controls.Add(controls);

            positionTimer = new System.Windows.Forms.Timer();
            positionTimer.Interval = 500;
            positionTimer.Tick += (s, e) => UpdatePosition();
            positionTimer.Start();
            FormClosed += (s, e) => {
                positionTimer.Stop();
                mediaElement.Stop();
                mediaHost.Dispose();
            };
            KeyDown += (s, e) => {
                if (e.KeyCode == Keys.Space)
                {
                    e.Handled = true;
                    if (mediaElement.CanPause) mediaElement.Pause(); else mediaElement.Play();
                }
                else if (e.KeyCode == Keys.Escape && FormBorderStyle == FormBorderStyle.None)
                {
                    FormBorderStyle = FormBorderStyle.Sizable;
                    WindowState = FormWindowState.Normal;
                }
                else if (e.KeyCode == Keys.F11)
                {
                    FormBorderStyle = FormBorderStyle.None;
                    WindowState = FormWindowState.Maximized;
                }
            };
            mediaElement.Source = new Uri(streamUrl);
        }

        private void UpdatePosition()
        {
            if (!mediaElement.NaturalDuration.HasTimeSpan) return;
            TimeSpan duration = mediaElement.NaturalDuration.TimeSpan;
            TimeSpan position = mediaElement.Position;
            if (!isSeeking)
                seekBar.Value = Math.Min(seekBar.Maximum, Math.Max(0, (int)position.TotalSeconds));
            timeLabel.Text = FormatTime(position) + " / " + FormatTime(duration);
        }

        private static string FormatTime(TimeSpan time)
        {
            return time.TotalHours >= 1
                ? time.ToString(@"h\:mm\:ss")
                : time.ToString(@"m\:ss");
        }
    }

    class SharedClientForm : Form
    {
        private readonly string clientUrl;
        private readonly WebView2 webView;

        public SharedClientForm(string url)
        {
            clientUrl = url;
            Text = "PlayOn";
            StartPosition = FormStartPosition.CenterScreen;
            WindowState = FormWindowState.Maximized;
            BackColor = Color.FromArgb(9, 11, 16);
            Icon = LoadPlayOnIcon();

            string userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PlayOnPlayer",
                "WebView2"
            );
            Directory.CreateDirectory(userDataFolder);
            string loaderDirectory = Path.Combine(
                AppDomain.CurrentDomain.BaseDirectory,
                "webview2",
                IntPtr.Size == 8 ? "x64" : "x86"
            );
            if (Directory.Exists(loaderDirectory))
            {
                string currentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                Environment.SetEnvironmentVariable("PATH", loaderDirectory + Path.PathSeparator + currentPath);
            }
            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.CreationProperties = new CoreWebView2CreationProperties {
                UserDataFolder = userDataFolder
            };
            Controls.Add(webView);
            Shown += (s, e) => InitializeWebView();
        }

        private async void InitializeWebView()
        {
            try
            {
                await webView.EnsureCoreWebView2Async();
                webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                webView.CoreWebView2.NewWindowRequested += (s, e) => {
                    e.Handled = true;
                    webView.CoreWebView2.Navigate(e.Uri);
                };
                webView.CoreWebView2.DocumentTitleChanged += (s, e) => {
                    string title = webView.CoreWebView2.DocumentTitle;
                    Text = string.IsNullOrEmpty(title) ? "PlayOn" : title + " — PlayOn";
                };
                webView.Source = new Uri(clientUrl);
            }
            catch (Exception ex)
            {
                DialogResult result = MessageBox.Show(
                    this,
                    "Impossible de démarrer l'interface PlayOn intégrée. Vérifiez que Microsoft Edge WebView2 Runtime est installé.\\r\\n\\r\\n" + ex.Message + "\\r\\n\\r\\nOuvrir PlayOn dans le navigateur par défaut ?",
                    "PlayOn Player",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Error
                );
                if (result == DialogResult.Yes)
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo(clientUrl) { UseShellExecute = true });
                    }
                    catch (Exception launchError)
                    {
                        MessageBox.Show(this, "Impossible d'ouvrir PlayOn dans le navigateur : " + launchError.Message, "PlayOn Player", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                }
                Close();
            }
        }

        private Icon LoadPlayOnIcon()
        {
            try
            {
                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "playon.ico");
                if (File.Exists(iconPath)) return new Icon(iconPath);
            }
            catch { }
            return null;
        }
    }

    class NativePlayerForm : Form
    {
        private readonly string baseUrl;
        private readonly CookieContainer cookies = new CookieContainer();
        private string authToken = "";
        private readonly TextBox searchBox;
        private readonly ListView mediaList;
        private readonly StatusStrip statusStrip;
        private readonly ToolStripStatusLabel statusLabel;
        private readonly List<NativeMediaItem> allMedia = new List<NativeMediaItem>();
        private readonly List<NativeFamilyProfile> familyProfiles = new List<NativeFamilyProfile>();
        private readonly Panel catalogPanel;
        private readonly Panel profilePickerPanel;
        private readonly FlowLayoutPanel profileFlow;
        private NativeMediaPlayerForm nativeMediaPlayer;
        private string activeProfileName = "";

        public NativePlayerForm(string serverUrl)
        {
            baseUrl = serverUrl.TrimEnd('/');
            Text = "PlayOn Player — Application native";
            StartPosition = FormStartPosition.CenterScreen;
            WindowState = FormWindowState.Maximized;
            BackColor = Color.FromArgb(9, 11, 16);
            ForeColor = Color.FromArgb(244, 245, 247);
            Icon = LoadPlayOnIcon();
            MinimumSize = new Size(960, 540);

            catalogPanel = new Panel();
            catalogPanel.Dock = DockStyle.Fill;
            FlowLayoutPanel pickerFlow;
            profilePickerPanel = BuildProfilePickerPanel(out pickerFlow);
            profileFlow = pickerFlow;
            profilePickerPanel.Dock = DockStyle.Fill;
            profilePickerPanel.Visible = false;

            var topBar = new Panel();
            topBar.Dock = DockStyle.Top;
            topBar.Height = 76;
            topBar.BackColor = Color.FromArgb(17, 21, 30);

            var title = new Label();
            title.Text = "PLAYON";
            title.Font = new Font("Segoe UI", 18, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(251, 146, 60);
            title.Location = new Point(24, 20);
            title.AutoSize = true;

            searchBox = new TextBox();
            searchBox.Width = 420;
            searchBox.Location = new Point(180, 24);
            searchBox.Font = new Font("Segoe UI", 11);
            searchBox.TextChanged += (s, e) => FilterCatalog(searchBox.Text);

            var refreshButton = new Button();
            refreshButton.Text = "Actualiser";
            refreshButton.Location = new Point(620, 20);
            refreshButton.Size = new Size(110, 34);
            refreshButton.FlatStyle = FlatStyle.Flat;
            refreshButton.ForeColor = Color.FromArgb(244, 245, 247);
            refreshButton.BackColor = Color.FromArgb(38, 45, 62);
            refreshButton.Click += (s, e) => LoadCatalogAsync();

            var profileButton = new Button();
            profileButton.Text = "Changer de profil";
            profileButton.Location = new Point(750, 20);
            profileButton.Size = new Size(140, 34);
            profileButton.FlatStyle = FlatStyle.Flat;
            profileButton.ForeColor = Color.FromArgb(244, 245, 247);
            profileButton.BackColor = Color.FromArgb(38, 45, 62);
            profileButton.Click += (s, e) => ShowProfilePicker(familyProfiles);

            topBar.Controls.Add(title);
            topBar.Controls.Add(searchBox);
            topBar.Controls.Add(refreshButton);
            topBar.Controls.Add(profileButton);

            mediaList = new ListView();
            mediaList.Dock = DockStyle.Fill;
            mediaList.View = View.Details;
            mediaList.FullRowSelect = true;
            mediaList.GridLines = false;
            mediaList.MultiSelect = false;
            mediaList.BackColor = Color.FromArgb(17, 21, 30);
            mediaList.ForeColor = Color.FromArgb(244, 245, 247);
            mediaList.BorderStyle = BorderStyle.None;
            mediaList.Columns.Add("Titre", 520);
            mediaList.Columns.Add("Categorie", 180);
            mediaList.Columns.Add("Type", 120);
            mediaList.Columns.Add("Duree", 100);
            mediaList.DoubleClick += (s, e) => PlaySelectedMedia();

            statusStrip = new StatusStrip();
            statusStrip.BackColor = Color.FromArgb(17, 21, 30);
            statusStrip.SizingGrip = false;
            statusLabel = new ToolStripStatusLabel("Chargement du catalogue...");
            statusLabel.ForeColor = Color.FromArgb(154, 163, 178);
            statusStrip.Items.Add(statusLabel);

            catalogPanel.Controls.Add(mediaList);
            catalogPanel.Controls.Add(statusStrip);
            catalogPanel.Controls.Add(topBar);
            Controls.Add(catalogPanel);
            Controls.Add(profilePickerPanel);
            Shown += (s, e) => LoadProfilesAsync();
        }

        private Panel BuildProfilePickerPanel(out FlowLayoutPanel profiles)
        {
            var panel = new Panel();
            panel.BackColor = Color.FromArgb(7, 9, 12);

            var content = new Panel();
            content.Size = new Size(620, 430);
            content.Anchor = AnchorStyles.None;
            panel.Controls.Add(content);
            panel.Resize += (s, e) => {
                content.Left = Math.Max(0, (panel.ClientSize.Width - content.Width) / 2);
                content.Top = Math.Max(0, (panel.ClientSize.Height - content.Height) / 2);
            };

            var logo = new Label();
            logo.Text = "PlayOn";
            logo.Font = new Font("Segoe UI", 42, FontStyle.Bold);
            logo.ForeColor = Color.White;
            logo.TextAlign = ContentAlignment.MiddleCenter;
            logo.Location = new Point(0, 24);
            logo.Size = new Size(620, 70);

            var subtitle = new Label();
            subtitle.Text = "SERVEUR HOTE WINDOWS";
            subtitle.Font = new Font("Consolas", 10, FontStyle.Bold);
            subtitle.ForeColor = Color.FromArgb(154, 163, 178);
            subtitle.TextAlign = ContentAlignment.MiddleCenter;
            subtitle.Location = new Point(0, 105);
            subtitle.Size = new Size(620, 24);

            var accent = new Panel();
            accent.BackColor = Color.FromArgb(251, 146, 60);
            accent.Location = new Point(230, 145);
            accent.Size = new Size(160, 3);

            var prompt = new Label();
            prompt.Text = "Qui regarde ?";
            prompt.Font = new Font("Segoe UI", 11, FontStyle.Bold);
            prompt.ForeColor = Color.FromArgb(154, 163, 178);
            prompt.TextAlign = ContentAlignment.MiddleCenter;
            prompt.Location = new Point(0, 174);
            prompt.Size = new Size(620, 28);

            profiles = new FlowLayoutPanel();
            profiles.FlowDirection = FlowDirection.LeftToRight;
            profiles.WrapContents = true;
            profiles.AutoScroll = true;
            profiles.Location = new Point(20, 214);
            profiles.Size = new Size(580, 150);
            profiles.BackColor = Color.Transparent;
            profiles.Padding = new Padding(6);

            var manageProfiles = new LinkLabel();
            manageProfiles.Name = "manageProfiles";
            manageProfiles.Text = "Gérer les profils";
            manageProfiles.Font = new Font("Segoe UI", 9);
            manageProfiles.LinkColor = Color.FromArgb(154, 163, 178);
            manageProfiles.ActiveLinkColor = Color.FromArgb(251, 146, 60);
            manageProfiles.VisitedLinkColor = Color.FromArgb(154, 163, 178);
            manageProfiles.TextAlign = ContentAlignment.MiddleCenter;
            manageProfiles.Location = new Point(0, 382);
            manageProfiles.Size = new Size(620, 28);
            manageProfiles.LinkClicked += (s, e) => {
                try
                {
                    Process.Start(new ProcessStartInfo(baseUrl + "/?mode=client") { UseShellExecute = true });
                }
                catch (Exception ex)
                {
                    MessageBox.Show(panel, "Impossible d'ouvrir la gestion des profils : " + ex.Message, "PlayOn", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            };

            content.Controls.AddRange(new Control[] { logo, subtitle, accent, prompt, profiles, manageProfiles });
            return panel;
        }

        private static JavaScriptSerializer CreateJsonSerializer()
        {
            return new JavaScriptSerializer { MaxJsonLength = 50 * 1024 * 1024, RecursionLimit = 100 };
        }

        private void LoadProfilesAsync()
        {
            statusLabel.Text = "Chargement des profils...";
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    var request = CreateRequest(baseUrl + "/api/family/profiles", "GET");
                    using (var response = (HttpWebResponse)request.GetResponse())
                    using (var stream = response.GetResponseStream())
                    using (var reader = new StreamReader(stream))
                    {
                        string json = reader.ReadToEnd();
                        var data = CreateJsonSerializer().DeserializeObject(json) as Dictionary<string, object>;
                        object profilesObject;
                        if (data == null || !data.TryGetValue("profiles", out profilesObject))
                            profilesObject = new object[0];
                        var profileArray = profilesObject as object[];
                        var profiles = new List<NativeFamilyProfile>();
                        if (profileArray != null)
                        {
                            foreach (object profileObject in profileArray)
                            {
                                var profileData = profileObject as Dictionary<string, object>;
                                if (profileData == null) continue;
                                var profile = new NativeFamilyProfile();
                                profile.id = ReadJsonString(profileData, "id");
                                profile.name = ReadJsonString(profileData, "name");
                                profile.username = ReadJsonString(profileData, "username");
                                profile.linkedUsername = ReadJsonString(profileData, "linkedUsername");
                                profile.avatarColor = ReadJsonString(profileData, "avatarColor");
                                object hasPin;
                                profile.hasPin = profileData.TryGetValue("hasPin", out hasPin) && hasPin != null && Convert.ToBoolean(hasPin);
                                if (!string.IsNullOrEmpty(profile.id)) profiles.Add(profile);
                            }
                        }
                        BeginInvoke((Action)(() => {
                            familyProfiles.Clear();
                            familyProfiles.AddRange(profiles);
                            ShowProfilePicker(familyProfiles);
                        }));
                    }
                }
                catch (WebException ex)
                {
                    var response = ex.Response as HttpWebResponse;
                    if (response != null && (int)response.StatusCode == 401)
                    {
                        BeginInvoke((Action)(() => PromptNativeLogin()));
                    }
                    else
                    {
                        string detail = response != null
                            ? "HTTP " + (int)response.StatusCode + " — " + response.StatusDescription
                            : ex.Message;
                        BeginInvoke((Action)(() => MessageBox.Show(this, "Impossible de charger les profils : " + detail, "PlayOn", MessageBoxButtons.OK, MessageBoxIcon.Error)));
                    }
                }
                catch (Exception ex)
                {
                    BeginInvoke((Action)(() => MessageBox.Show(this, "Impossible de charger les profils : " + ex.Message, "PlayOn", MessageBoxButtons.OK, MessageBoxIcon.Error)));
                }
            });
        }

        private void ShowProfilePicker(List<NativeFamilyProfile> profiles)
        {
            profileFlow.Controls.Clear();
            foreach (NativeFamilyProfile profile in profiles)
            {
                var card = new Panel();
                card.Size = new Size(108, 126);
                card.Margin = new Padding(6);
                card.BackColor = Color.Transparent;

                var bubble = new Button();
                string username = !string.IsNullOrEmpty(profile.username)
                    ? profile.username
                    : (!string.IsNullOrEmpty(profile.linkedUsername) ? profile.linkedUsername : profile.name);
                bubble.Text = string.IsNullOrEmpty(username) ? "?" : username.Substring(0, 1).ToUpperInvariant();
                bubble.Font = new Font("Segoe UI", 22, FontStyle.Bold);
                bubble.ForeColor = Color.FromArgb(9, 11, 16);
                bubble.BackColor = ParseProfileColor(profile.avatarColor);
                bubble.FlatStyle = FlatStyle.Flat;
                bubble.FlatAppearance.BorderSize = 1;
                bubble.FlatAppearance.BorderColor = Color.FromArgb(100, 255, 255, 255);
                bubble.Size = new Size(76, 76);
                bubble.Location = new Point(16, 2);
                bubble.Tag = profile;
                bubble.Click += (s, e) => SelectProfile((NativeFamilyProfile)((Button)s).Tag);

                var name = new Label();
                name.Text = string.IsNullOrEmpty(profile.name) ? username : profile.name;
                name.Font = new Font("Segoe UI", 9);
                name.ForeColor = Color.FromArgb(232, 234, 237);
                name.TextAlign = ContentAlignment.MiddleCenter;
                name.AutoEllipsis = true;
                name.Location = new Point(0, 84);
                name.Size = new Size(108, 30);

                card.Controls.Add(bubble);
                card.Controls.Add(name);
                profileFlow.Controls.Add(card);
            }

            if (profiles.Count == 0)
            {
                MessageBox.Show(this, "Aucun profil n'est disponible pour ce compte.", "PlayOn", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                statusLabel.Text = "Aucun profil disponible.";
                return;
            }

            profilePickerPanel.Visible = true;
            catalogPanel.Visible = false;
            profilePickerPanel.BringToFront();
        }

        private static Color ParseProfileColor(string value)
        {
            try
            {
                if (!string.IsNullOrEmpty(value)) return ColorTranslator.FromHtml(value);
            }
            catch { }
            return Color.FromArgb(251, 146, 60);
        }

        private void SelectProfile(NativeFamilyProfile profile)
        {
            if (!profile.hasPin)
            {
                ActivateProfile(profile);
                return;
            }

            using (var pinDialog = new Form())
            {
                pinDialog.Text = "Code NIP";
                pinDialog.FormBorderStyle = FormBorderStyle.FixedDialog;
                pinDialog.StartPosition = FormStartPosition.CenterParent;
                pinDialog.MaximizeBox = false;
                pinDialog.MinimizeBox = false;
                pinDialog.Size = new Size(350, 160);
                pinDialog.BackColor = Color.FromArgb(17, 21, 30);
                pinDialog.ForeColor = Color.FromArgb(244, 245, 247);
                var pin = new TextBox { Location = new Point(20, 42), Size = new Size(290, 28), UseSystemPasswordChar = true };
                var verify = new Button { Text = "Continuer", Location = new Point(20, 82), Size = new Size(290, 34) };
                verify.BackColor = Color.FromArgb(251, 146, 60);
                verify.ForeColor = Color.FromArgb(9, 11, 16);
                verify.FlatStyle = FlatStyle.Flat;
                verify.Click += (s, e) => {
                    string error;
                    if (VerifyProfilePin(profile, pin.Text, out error))
                    {
                        pinDialog.DialogResult = DialogResult.OK;
                        pinDialog.Close();
                    }
                    else
                    {
                        MessageBox.Show(pinDialog, error, "Code NIP", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        pin.SelectAll();
                        pin.Focus();
                    }
                };
                pinDialog.Controls.Add(new Label { Text = "Entrez le code NIP de " + profile.name, Location = new Point(20, 18), AutoSize = true });
                pinDialog.Controls.Add(pin);
                pinDialog.Controls.Add(verify);
                pinDialog.AcceptButton = verify;
                if (pinDialog.ShowDialog(this) == DialogResult.OK) ActivateProfile(profile);
            }
        }

        private bool VerifyProfilePin(NativeFamilyProfile profile, string pin, out string error)
        {
            error = "Code NIP incorrect.";
            try
            {
                var request = CreateRequest(baseUrl + "/api/family/profiles/" + Uri.EscapeDataString(profile.id) + "/verify-pin", "POST");
                request.ContentType = "application/json";
                byte[] bytes = Encoding.UTF8.GetBytes(CreateJsonSerializer().Serialize(new Dictionary<string, object> { { "pin", pin ?? "" } }));
                request.ContentLength = bytes.Length;
                using (var requestStream = request.GetRequestStream()) requestStream.Write(bytes, 0, bytes.Length);
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch (WebException ex)
            {
                var response = ex.Response as HttpWebResponse;
                if (response != null)
                {
                    using (var responseStream = response.GetResponseStream())
                    using (var reader = new StreamReader(responseStream))
                    {
                        var data = CreateJsonSerializer().DeserializeObject(reader.ReadToEnd()) as Dictionary<string, object>;
                        string serverError = ReadJsonString(data, "error");
                        if (!string.IsNullOrEmpty(serverError)) error = serverError;
                    }
                }
                else error = "Impossible de vérifier le code NIP : " + ex.Message;
                return false;
            }
        }

        private void ActivateProfile(NativeFamilyProfile profile)
        {
            activeProfileName = string.IsNullOrEmpty(profile.name) ? profile.username : profile.name;
            profilePickerPanel.Visible = false;
            catalogPanel.Visible = true;
            catalogPanel.BringToFront();
            Text = "PlayOn — " + activeProfileName;
            LoadCatalogAsync();
        }

        private Icon LoadPlayOnIcon()
        {
            try
            {
                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "playon.ico");
                if (File.Exists(iconPath)) return new Icon(iconPath);
            }
            catch { }
            return null;
        }

        private HttpWebRequest CreateRequest(string url, string method)
        {
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.Method = method;
            request.Timeout = 15000;
            request.ReadWriteTimeout = 15000;
            request.CookieContainer = cookies;
            request.Accept = "application/json";
            request.UserAgent = "PlayOnNativeWindows/${RELEASE_VERSION}";
            if (!string.IsNullOrEmpty(authToken))
                request.Headers[HttpRequestHeader.Authorization] = "Bearer " + authToken;
            return request;
        }

        private void LoadCatalogAsync()
        {
            statusLabel.Text = "Chargement du catalogue...";
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    var request = CreateRequest(baseUrl + "/api/media", "GET");
                    using (var response = (HttpWebResponse)request.GetResponse())
                    using (var stream = response.GetResponseStream())
                    using (var reader = new StreamReader(stream))
                    {
                        string json = reader.ReadToEnd();
                        var serializer = CreateJsonSerializer();
                        var data = serializer.DeserializeObject(json) as Dictionary<string, object>;
                        object itemsObject;
                        if (data == null || !data.TryGetValue("items", out itemsObject)) itemsObject = new object[0];
                        var itemsArray = itemsObject as object[];
                        var items = new List<NativeMediaItem>();
                        if (itemsArray != null)
                        {
                            foreach (object itemObject in itemsArray)
                            {
                                var item = itemObject as Dictionary<string, object>;
                                if (item == null) continue;
                                var nativeItem = new NativeMediaItem();
                                nativeItem.id = ReadJsonString(item, "id");
                                nativeItem.title = ReadJsonString(item, "title");
                                nativeItem.filename = ReadJsonString(item, "filename");
                                nativeItem.category = ReadJsonString(item, "category");
                                nativeItem.mediaKind = ReadJsonString(item, "mediaKind");
                                nativeItem.posterUrl = ReadJsonString(item, "posterUrl");
                                object durationObject;
                                if (item.TryGetValue("durationSec", out durationObject))
                                    double.TryParse(Convert.ToString(durationObject), out nativeItem.durationSec);
                                if (string.IsNullOrEmpty(nativeItem.title)) nativeItem.title = nativeItem.filename;
                                items.Add(nativeItem);
                            }
                        }
                        BeginInvoke((Action)(() => {
                            allMedia.Clear();
                            allMedia.AddRange(items);
                            FilterCatalog(searchBox.Text);
                            statusLabel.Text = items.Count + " elements";
                        }));
                    }
                }
                catch (WebException ex)
                {
                    var response = ex.Response as HttpWebResponse;
                    if (response != null && (int)response.StatusCode == 401)
                    {
                        BeginInvoke((Action)(() => PromptNativeLogin()));
                    }
                    else
                    {
                        string detail = response != null
                            ? "HTTP " + (int)response.StatusCode + " — " + response.StatusDescription
                            : ex.Message;
                        BeginInvoke((Action)(() => statusLabel.Text = "Erreur de connexion : " + detail));
                    }
                }
                catch (Exception ex)
                {
                    BeginInvoke((Action)(() => statusLabel.Text = "Impossible de charger le catalogue : " + ex.Message));
                }
            });
        }

        private static string ReadJsonString(Dictionary<string, object> item, string key)
        {
            if (item == null) return "";
            object value;
            return item.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : "";
        }

        private void PromptNativeLogin()
        {
            using (var login = new Form())
            {
                login.Text = "Connexion PlayOn";
                login.FormBorderStyle = FormBorderStyle.FixedDialog;
                login.StartPosition = FormStartPosition.CenterParent;
                login.MaximizeBox = false;
                login.MinimizeBox = false;
                login.Size = new Size(420, 220);
                login.BackColor = Color.FromArgb(17, 21, 30);
                login.ForeColor = Color.FromArgb(244, 245, 247);

                var identifier = new TextBox { Location = new Point(24, 38), Size = new Size(350, 28) };
                var password = new TextBox { Location = new Point(24, 92), Size = new Size(350, 28), UseSystemPasswordChar = true };
                var loginButton = new Button { Text = "Se connecter", Location = new Point(24, 132), Size = new Size(350, 38) };
                loginButton.BackColor = Color.FromArgb(251, 146, 60);
                loginButton.ForeColor = Color.FromArgb(9, 11, 16);
                loginButton.FlatStyle = FlatStyle.Flat;
                loginButton.Click += (s, e) => {
                    string loginError;
                    if (NativeLogin(identifier.Text, password.Text, out loginError))
                    {
                        login.DialogResult = DialogResult.OK;
                        login.Close();
                    }
                    else
                    {
                        MessageBox.Show(login, loginError, "Connexion PlayOn", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                };
                login.Controls.Add(new Label { Text = "Nom d'utilisateur", Location = new Point(24, 16), AutoSize = true });
                login.Controls.Add(identifier);
                login.Controls.Add(new Label { Text = "Mot de passe", Location = new Point(24, 70), AutoSize = true });
                login.Controls.Add(password);
                login.Controls.Add(loginButton);
                login.AcceptButton = loginButton;
                if (login.ShowDialog(this) == DialogResult.OK)
                    LoadProfilesAsync();
                else
                    statusLabel.Text = "Connexion annulee. Verifiez l'adresse du serveur puis reessayez.";
            }
        }

        private bool NativeLogin(string identifier, string password, out string error)
        {
            error = "Saisissez votre identifiant et votre mot de passe.";
            if (string.IsNullOrEmpty(identifier) || string.IsNullOrEmpty(password)) return false;
            try
            {
                var request = CreateRequest(baseUrl + "/api/auth/login", "POST");
                request.ContentType = "application/json";
                var payload = CreateJsonSerializer().Serialize(new Dictionary<string, object> {
                    { "identifier", identifier },
                    { "password", password },
                    { "deviceType", "windows-native" }
                });
                byte[] bytes = Encoding.UTF8.GetBytes(payload);
                request.ContentLength = bytes.Length;
                using (var requestStream = request.GetRequestStream())
                    requestStream.Write(bytes, 0, bytes.Length);
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var responseStream = response.GetResponseStream())
                using (var reader = new StreamReader(responseStream))
                {
                    string json = reader.ReadToEnd();
                    var data = CreateJsonSerializer().DeserializeObject(json) as Dictionary<string, object>;
                    authToken = ReadJsonString(data, "token");
                    if (string.IsNullOrEmpty(authToken))
                    {
                        error = "Le serveur a accepte la connexion mais n'a pas fourni de jeton. Reessayez.";
                        return false;
                    }
                    return true;
                }
            }
            catch (WebException ex)
            {
                var response = ex.Response as HttpWebResponse;
                if (response != null)
                {
                    string json = "";
                    var responseStream = response.GetResponseStream();
                    if (responseStream != null)
                    {
                        using (var reader = new StreamReader(responseStream))
                            json = reader.ReadToEnd();
                    }
                    var data = CreateJsonSerializer().DeserializeObject(json) as Dictionary<string, object>;
                    string serverError = ReadJsonString(data, "error");
                    error = !string.IsNullOrEmpty(serverError)
                        ? serverError
                        : "Connexion refusee par le serveur (HTTP " + (int)response.StatusCode + ").";
                }
                else
                {
                    error = "Impossible de joindre le serveur : " + ex.Message;
                }
                return false;
            }
            catch (Exception ex)
            {
                error = "Erreur pendant la connexion : " + ex.Message;
                return false;
            }
        }

        private void FilterCatalog(string query)
        {
            mediaList.BeginUpdate();
            mediaList.Items.Clear();
            string needle = (query ?? "").Trim().ToLowerInvariant();
            foreach (NativeMediaItem item in allMedia)
            {
                if (!string.IsNullOrEmpty(needle) &&
                    (item.title ?? "").ToLowerInvariant().IndexOf(needle) < 0 &&
                    (item.filename ?? "").ToLowerInvariant().IndexOf(needle) < 0) continue;
                var row = new ListViewItem(item.title);
                row.Tag = item;
                row.SubItems.Add(item.category);
                row.SubItems.Add(item.mediaKind);
                row.SubItems.Add(FormatDuration(item.durationSec));
                mediaList.Items.Add(row);
            }
            mediaList.EndUpdate();
        }

        private static string FormatDuration(double seconds)
        {
            if (seconds <= 0) return "";
            int total = (int)seconds;
            return (total / 3600).ToString("0") + ":" +
                ((total / 60) % 60).ToString("00") + ":" +
                (total % 60).ToString("00");
        }

        private void PlaySelectedMedia()
        {
            if (mediaList.SelectedItems.Count == 0) return;
            var item = mediaList.SelectedItems[0].Tag as NativeMediaItem;
            if (item == null || string.IsNullOrEmpty(item.id)) return;
            ThreadPool.QueueUserWorkItem(_ => {
                try
                {
                    var request = CreateRequest(baseUrl + "/api/media/" + Uri.EscapeDataString(item.id) + "/stream-ticket", "POST");
                    request.ContentLength = 0;
                    using (var response = (HttpWebResponse)request.GetResponse())
                    using (var stream = response.GetResponseStream())
                    using (var reader = new StreamReader(stream))
                    {
                        string json = reader.ReadToEnd();
                        var data = CreateJsonSerializer().DeserializeObject(json) as Dictionary<string, object>;
                        object ticketObject;
                        if (data == null || !data.TryGetValue("ticket", out ticketObject)) return;
                        string ticket = Convert.ToString(ticketObject);
                        string quality = item.mediaKind == "audio" ? "audio-aac" : "1080p-medium";
                        string streamUrl = baseUrl + "/api/stream/" + Uri.EscapeDataString(item.id) +
                            "?ticket=" + Uri.EscapeDataString(ticket) +
                            "&quality=" + quality + "&transcode=1&safe=1&alayout=stereo&bdepth=8bit";
                        BeginInvoke((Action)(() => LaunchNativeMediaPlayer(streamUrl, item.title)));
                    }
                }
                catch
                {
                    BeginInvoke((Action)(() => statusLabel.Text = "Impossible de lancer la lecture"));
                }
            });
        }

        private void LaunchNativeMediaPlayer(string streamUrl, string title)
        {
            if (nativeMediaPlayer != null && !nativeMediaPlayer.IsDisposed)
            {
                nativeMediaPlayer.Close();
            }
            nativeMediaPlayer = new NativeMediaPlayerForm(streamUrl, title);
            nativeMediaPlayer.FormClosed += (s, e) => nativeMediaPlayer = null;
            nativeMediaPlayer.Show(this);
            statusLabel.Text = "Lecture dans le lecteur PlayOn";
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            if (nativeMediaPlayer != null && !nativeMediaPlayer.IsDisposed)
            {
                nativeMediaPlayer.Close();
            }
            base.OnFormClosed(e);
        }
    }

    class TrayFriendlyForm : Form
    {
        private const int WM_ACTIVATE = 0x0006;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int WM_NCLBUTTONUP = 0x00A2;
        private const int WM_SYSCOMMAND = 0x0112;
        private const int WM_CAPTURECHANGED = 0x0215;
        private const int HTCLOSE = 20;
        private const int SC_CLOSE = 0xF060;

        private bool minimizeToTrayOnNextClose = false;

        public bool ConsumeMinimizeToTrayFlag()
        {
            bool value = minimizeToTrayOnNextClose;
            minimizeToTrayOnNextClose = false;
            return value;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCLBUTTONDOWN && m.WParam.ToInt32() == HTCLOSE)
            {
                minimizeToTrayOnNextClose = true;
            }
            else if (m.Msg == WM_NCLBUTTONUP && m.WParam.ToInt32() != HTCLOSE)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_CAPTURECHANGED)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_ACTIVATE && m.WParam == IntPtr.Zero)
            {
                minimizeToTrayOnNextClose = false;
            }
            else if (m.Msg == WM_SYSCOMMAND && (m.WParam.ToInt32() & 0xFFF0) == SC_CLOSE)
            {
                minimizeToTrayOnNextClose = (m.LParam != IntPtr.Zero);
            }
            base.WndProc(ref m);
        }
    }

    static class Program
    {
        private const string AutoStartRegPath = @"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string AutoStartValueName = "PlayOnPlayer";
        private static string releaseUrl = "https://github.com/Gavosta/PlayOn/releases";
        private static string playerSetupDownloadUrl = "";
        private static string latestPlayerVersion = "";
        private static TrayFriendlyForm mainForm;
        private static SharedClientForm nativePlayerForm;
        private static TextBox urlInput;
        private static CheckBox autoStartCheck;
        private static LinkLabel updateLink;
        private static NotifyIcon trayIcon;
        private static ToolStripMenuItem trayAutoStartItem;
        private static ToolStripMenuItem trayUpdateItem;
        private static string urlFile;
        private static string verifiedFlagFile;
        private static string savedConfiguredUrl = "";
        private static bool forceExit = false;
        private static bool quitStarted = false;
        private static bool balloonShown = false;
        private static bool startMinimized = false;
        private static bool forceSetup = false;
        private static bool afterUpdate = false;
        private static bool startHiddenInTray = false;
        private static bool isUpdating = false;
        private static int bridgePort = 0;
        private static string bridgeToken = "";
        private static string bridgeStatus = "idle";
        private static int bridgeProgress = 0;
        private static string bridgeMessage = "";
        private static HttpListener bridgeListener;
        private static Mutex playerMutex;
        private static EventWaitHandle wakeShowEvent;
        private static volatile bool clientLaunchPending = false;
        private const string ClientWindowProperty = "PlayOnPlayer.ClientWindow";
        private const string WakeEventName = @"Local\\PlayOnPlayerWakeEvent";

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool SetProp(IntPtr hWnd, string lpString, IntPtr hData);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr GetProp(IntPtr hWnd, string lpString);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try { ServicePointManager.Expect100Continue = false; } catch { }
            try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072 | (SecurityProtocolType)12288; } catch { try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072; } catch { } }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            foreach (var arg in args)
            {
                if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "--background", StringComparison.OrdinalIgnoreCase))
                {
                    startMinimized = true;
                }
                else if (string.Equals(arg, "--setup", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--config", StringComparison.OrdinalIgnoreCase))
                {
                    forceSetup = true;
                }
                else if (string.Equals(arg, "--after-update", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(arg, "--open", StringComparison.OrdinalIgnoreCase))
                {
                    afterUpdate = true;
                }
            }
            if (afterUpdate)
            {
                startMinimized = false;
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PlayOnPlayer");
            Directory.CreateDirectory(appData);
            urlFile = Path.Combine(appData, "server.txt");
            verifiedFlagFile = Path.Combine(appData, "server_verified.flag");
            bridgeToken = Guid.NewGuid().ToString("N");
            string defaultUrl = "${safeExternalUrl || safeLanUrl || safePrimaryUrl}";
            string fileSavedUrl = File.Exists(urlFile) ? File.ReadAllText(urlFile).Trim() : "";
            bool hasVerifiedUrl = !string.IsNullOrEmpty(fileSavedUrl) &&
                (fileSavedUrl.StartsWith("http://") || fileSavedUrl.StartsWith("https://"));
            if (hasVerifiedUrl && !File.Exists(verifiedFlagFile))
            {
                try { File.WriteAllText(verifiedFlagFile, "1"); } catch { }
            }
            string currentUrl = hasVerifiedUrl ? fileSavedUrl : defaultUrl;
            if (string.IsNullOrEmpty(currentUrl)) currentUrl = defaultUrl;
            savedConfiguredUrl = currentUrl;

            bool createdNew = false;
            try
            {
                playerMutex = new Mutex(true, @"Local\\PlayOnPlayerSingleInstance", out createdNew);
            }
            catch
            {
                MessageBox.Show("Impossible de garantir qu'une seule instance de PlayOn Player soit ouverte.", "PlayOn Player");
                return;
            }
            if (!createdNew)
            {
                // The wake event is created after UI setup; never continue as a second instance.
                for (int attempt = 0; attempt < 30; attempt++)
                {
                    try
                    {
                        using (var ev = EventWaitHandle.OpenExisting(WakeEventName))
                        {
                            ev.Set();
                            return;
                        }
                    }
                    catch { }

                    try
                    {
                        if (playerMutex.WaitOne(0))
                        {
                            createdNew = true;
                            break;
                        }
                    }
                    catch (AbandonedMutexException)
                    {
                        createdNew = true;
                        break;
                    }
                    catch { }

                    Thread.Sleep(100);
                }
                if (!createdNew) return;
            }

            startHiddenInTray = startMinimized || (hasVerifiedUrl && !forceSetup);

            Rectangle workArea = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.WorkingArea : new Rectangle(0, 0, 1280, 720);
            mainForm = new TrayFriendlyForm();
            mainForm.Text = "${safeServerName} Player v${RELEASE_VERSION}";
            mainForm.AutoScaleMode = AutoScaleMode.Dpi;
            mainForm.Size = new Size(Math.Min(520, Math.Max(420, workArea.Width - 32)), Math.Min(345, Math.Max(300, workArea.Height - 48)));
            mainForm.StartPosition = FormStartPosition.CenterScreen;
            mainForm.BackColor = Color.FromArgb(9, 11, 16);
            mainForm.ForeColor = Color.FromArgb(244, 245, 247);
            mainForm.FormBorderStyle = FormBorderStyle.FixedDialog;
            mainForm.MaximizeBox = false;
            mainForm.ShowInTaskbar = !startHiddenInTray;

            Icon appIcon = null;
            try
            {
                string icoPath = Path.Combine(baseDir, "playon.ico");
                if (File.Exists(icoPath)) appIcon = new Icon(icoPath);
            }
            catch { }
            if (appIcon == null)
            {
                try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }
            if (appIcon != null) mainForm.Icon = appIcon;

            var title = new Label();
            title.Text = "PlayOn Player — Streaming Distant";
            title.Font = new Font("Segoe UI", 14, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(251, 146, 60);
            title.Location = new Point(24, 20);
            title.AutoSize = true;

            var subtitle = new Label();
            subtitle.Text = "Films, Series & Musique a distance (HTTPS securise sans VPN) :";
            subtitle.Font = new Font("Segoe UI", 9.5f);
            subtitle.ForeColor = Color.FromArgb(154, 163, 178);
            subtitle.Location = new Point(24, 56);
            subtitle.AutoSize = true;

            urlInput = new TextBox();
            urlInput.Text = currentUrl;
            urlInput.BackColor = Color.FromArgb(17, 21, 30);
            urlInput.ForeColor = Color.FromArgb(244, 245, 247);
            urlInput.Font = new Font("Consolas", 10.5f);
            urlInput.Location = new Point(24, 88);
            urlInput.Size = new Size(455, 30);

            var launchBtn = new Button();
            launchBtn.Text = "Lancer le Lecteur Distant";
            launchBtn.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            launchBtn.Location = new Point(24, 134);
            launchBtn.Size = new Size(455, 42);
            launchBtn.BackColor = Color.FromArgb(251, 146, 60);
            launchBtn.ForeColor = Color.FromArgb(9, 11, 16);
            launchBtn.FlatStyle = FlatStyle.Flat;
            launchBtn.Click += (s, e) => OpenConfiguredClient();

            autoStartCheck = new CheckBox();
            autoStartCheck.Text = "Demarrer automatiquement avec Windows (en arriere-plan)";
            autoStartCheck.Font = new Font("Segoe UI", 9f);
            autoStartCheck.ForeColor = Color.FromArgb(244, 245, 247);
            autoStartCheck.Location = new Point(24, 192);
            autoStartCheck.AutoSize = true;
            autoStartCheck.Checked = IsAutoStartEnabled();
            autoStartCheck.CheckedChanged += (s, e) => {
                SetAutoStartEnabled(autoStartCheck.Checked);
                if (trayAutoStartItem != null) trayAutoStartItem.Checked = autoStartCheck.Checked;
            };

            var bgNote = new Label();
            bgNote.Text = "L'icone PlayOn reste accessible dans la barre des taches Windows pour relancer le lecteur rapidement.";
            bgNote.Font = new Font("Segoe UI", 8.2f);
            bgNote.ForeColor = Color.FromArgb(154, 163, 178);
            bgNote.Location = new Point(24, 222);
            bgNote.Size = new Size(455, 34);

            updateLink = new LinkLabel();
            updateLink.Text = "Version v${RELEASE_VERSION} · Cliquer pour verifier les M.A.J";
            updateLink.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
            updateLink.LinkColor = Color.FromArgb(154, 163, 178);
            updateLink.Location = new Point(24, 262);
            updateLink.Size = new Size(455, 26);
            updateLink.Click += (s, e) => {
                if (!string.IsNullOrEmpty(playerSetupDownloadUrl))
                {
                    DownloadAndInstallPlayerUpdateAsync();
                }
                else
                {
                    CheckAndInstallPlayerUpdateAsync(true);
                }
            };

            var trayMenu = new ContextMenuStrip();
            var openClientItem = new ToolStripMenuItem("Ouvrir l'application PlayOn");
            openClientItem.Font = new Font(openClientItem.Font, FontStyle.Bold);
            openClientItem.Click += (s, e) => OpenConfiguredClient();
            var openSettingsItem = new ToolStripMenuItem("Configurer l'adresse serveur");
            openSettingsItem.Click += (s, e) => ShowMainWindow();
            var restartPlayerItem = new ToolStripMenuItem("Redemarrer PlayOn Player");
            restartPlayerItem.Click += (s, e) => {
                CleanupBeforeExit(false);
                Application.Restart();
            };
            trayUpdateItem = new ToolStripMenuItem("Verifier / installer mise a jour...");
            trayUpdateItem.Enabled = true;
            trayUpdateItem.Click += (s, e) => {
                if (!string.IsNullOrEmpty(playerSetupDownloadUrl))
                {
                    DownloadAndInstallPlayerUpdateAsync();
                }
                else
                {
                    CheckAndInstallPlayerUpdateAsync(true);
                }
            };
            trayAutoStartItem = new ToolStripMenuItem("Demarrer automatiquement avec Windows");
            trayAutoStartItem.Checked = autoStartCheck.Checked;
            trayAutoStartItem.Click += (s, e) => {
                bool next = !IsAutoStartEnabled();
                SetAutoStartEnabled(next);
                autoStartCheck.Checked = next;
                trayAutoStartItem.Checked = next;
            };
            var quitItem = new ToolStripMenuItem("Eteindre PlayOn Player");
            quitItem.Click += (s, e) => QuitCompletely();
            trayMenu.Items.AddRange(new ToolStripItem[] {
                openClientItem,
                openSettingsItem,
                new ToolStripSeparator(),
                restartPlayerItem,
                trayUpdateItem,
                trayAutoStartItem,
                new ToolStripSeparator(),
                quitItem
            });

            trayIcon = new NotifyIcon();
            trayIcon.Icon = appIcon ?? SystemIcons.Application;
            trayIcon.Text = "PlayOn Player";
            trayIcon.ContextMenuStrip = trayMenu;
            trayIcon.Visible = true;
            trayIcon.MouseDoubleClick += (s, e) => {
                if (e.Button == MouseButtons.Left) OpenConfiguredClient();
            };

            if (startHiddenInTray)
            {
                mainForm.WindowState = FormWindowState.Minimized;
                mainForm.ShowInTaskbar = false;
                mainForm.Opacity = 0;
            }

            try
            {
                wakeShowEvent = new EventWaitHandle(false, EventResetMode.AutoReset, WakeEventName);
                var wakeThread = new Thread(() => {
                    while (!forceExit)
                    {
                        try
                        {
                            if (wakeShowEvent == null) break;
                            if (wakeShowEvent.WaitOne(1000))
                            {
                                if (forceExit) break;
                                if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                                {
                                    mainForm.BeginInvoke((Action)(() => {
                                        if (!mainForm.ShowInTaskbar)
                                        {
                                            if (!TryFocusExistingClientWindow())
                                            {
                                                OpenConfiguredClient();
                                            }
                                        }
                                        else
                                        {
                                            ShowMainWindow();
                                        }
                                    }));
                                }
                            }
                        }
                        catch { break; }
                    }
                });
                wakeThread.IsBackground = true;
                wakeThread.Start();
            }
            catch { }

            mainForm.Shown += (s, e) => {
                StartLoopbackBridge();
                bool wasMinimized = startMinimized;
                if (startHiddenInTray)
                {
                    startHiddenInTray = false;
                    startMinimized = false;
                    HideToTray();
                    mainForm.WindowState = FormWindowState.Normal;
                    mainForm.Opacity = 1;
                    if (!wasMinimized && hasVerifiedUrl && !forceSetup)
                    {
                        LaunchClientApp(BuildClientLaunchUrl(savedConfiguredUrl));
                    }
                }
            };

            mainForm.FormClosing += (s, e) => {
                if (!forceExit && e.CloseReason == CloseReason.UserClosing)
                {
                    if (mainForm.ConsumeMinimizeToTrayFlag())
                    {
                        e.Cancel = true;
                        HideToTray();
                        if (!balloonShown && trayIcon != null)
                        {
                            balloonShown = true;
                            trayIcon.ShowBalloonTip(2200, "PlayOn Player", "PlayOn Player reste accessible dans la barre des taches Windows.", ToolTipIcon.Info);
                        }
                        return;
                    }
                    QuitCompletely();
                    return;
                }
                CleanupBeforeExit(false);
            };

            mainForm.Controls.AddRange(new Control[] { title, subtitle, urlInput, launchBtn, autoStartCheck, bgNote, updateLink });
            Application.Run(mainForm);
        }

        static bool ProbeUrlSync(string healthUrl)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(healthUrl);
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode >= 200 && (int)resp.StatusCode < 400;
                }
            }
            catch
            {
                return false;
            }
        }

        static string BuildClientLaunchUrl(string baseUrl)
        {
            string clean = (baseUrl ?? "").Trim().TrimEnd('/');
            string bridgeParams = "";
            if (bridgePort > 0 && !string.IsNullOrEmpty(bridgeToken))
            {
                bridgeParams = "&_pbr=" + bridgePort.ToString() + "&_pbt=" + Uri.EscapeDataString(bridgeToken);
            }
            if (clean.IndexOf("mode=", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                string sep = clean.Contains("?") ? "&" : "?";
                return clean + sep + "_po_v=${RELEASE_VERSION_CODE}&_pcv=${RELEASE_VERSION}" + bridgeParams;
            }
            return clean + "/?mode=client&_po_v=${RELEASE_VERSION_CODE}&_pcv=${RELEASE_VERSION}" + bridgeParams;
        }

        static void StartLoopbackBridge()
        {
            if (bridgeListener != null) return;
            try
            {
                int port = 0;
                var tcp = new TcpListener(IPAddress.Loopback, 0);
                tcp.Start();
                port = ((IPEndPoint)tcp.LocalEndpoint).Port;
                tcp.Stop();
                if (port <= 0) return;

                var listener = new HttpListener();
                listener.Prefixes.Add("http://127.0.0.1:" + port.ToString() + "/");
                listener.Start();
                bridgeListener = listener;
                bridgePort = port;

                var t = new Thread(() => {
                    while (!forceExit && bridgeListener != null && bridgeListener.IsListening)
                    {
                        try
                        {
                            var ctx = bridgeListener.GetContext();
                            HandleBridgeRequest(ctx);
                        }
                        catch
                        {
                            break;
                        }
                    }
                });
                t.IsBackground = true;
                t.Start();
            }
            catch
            {
                bridgePort = 0;
            }
        }

        static void StopLoopbackBridge()
        {
            try
            {
                if (bridgeListener != null)
                {
                    bridgeListener.Stop();
                    bridgeListener.Close();
                    bridgeListener = null;
                }
            }
            catch { }
        }

        static bool IsTrustedUpdateUrl(string url)
        {
            try
            {
                Uri uri = new Uri(url);
                string scheme = (uri.Scheme ?? "").ToLowerInvariant();
                string host = (uri.Host ?? "").ToLowerInvariant();
                if (scheme == "https" && (host == "github.com" || host.EndsWith(".githubusercontent.com")))
                {
                    return true;
                }
                Uri cfgUri;
                if ((scheme == "http" || scheme == "https") && !string.IsNullOrEmpty(savedConfiguredUrl) && Uri.TryCreate(savedConfiguredUrl, UriKind.Absolute, out cfgUri))
                {
                    return string.Equals(host, cfgUri.Host, StringComparison.OrdinalIgnoreCase);
                }
            }
            catch { }
            return false;
        }

        static string EscapeJsonString(string s)
        {
            return (s ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", " ").Replace("\\n", " ");
        }

        static void HandleBridgeRequest(HttpListenerContext ctx)
        {
            try
            {
                var req = ctx.Request;
                var res = ctx.Response;
                res.Headers["Access-Control-Allow-Origin"] = "*";
                res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
                res.Headers["Access-Control-Allow-Headers"] = "Content-Type";
                res.Headers["Cache-Control"] = "no-store";

                if (string.Equals(req.HttpMethod, "OPTIONS", StringComparison.OrdinalIgnoreCase))
                {
                    res.StatusCode = 204;
                    res.Close();
                    return;
                }

                string path = req.Url != null ? req.Url.AbsolutePath : "/";
                string token = req.QueryString["token"] ?? "";
                if (!string.Equals(token, bridgeToken, StringComparison.Ordinal))
                {
                    res.StatusCode = 403;
                    byte[] deny = Encoding.UTF8.GetBytes("{\\"error\\":\\"unauthorized\\"}");
                    res.ContentType = "application/json";
                    res.OutputStream.Write(deny, 0, deny.Length);
                    res.Close();
                    return;
                }

                if (string.Equals(path, "/status", StringComparison.OrdinalIgnoreCase))
                {
                    string json = "{\\"version\\":\\"${RELEASE_VERSION}\\",\\"updating\\":" + (isUpdating ? "true" : "false") + ",\\"status\\":\\"" + EscapeJsonString(bridgeStatus) + "\\",\\"progress\\":" + bridgeProgress.ToString() + ",\\"message\\":\\"" + EscapeJsonString(bridgeMessage) + "\\"}";
                    byte[] buf = Encoding.UTF8.GetBytes(json);
                    res.StatusCode = 200;
                    res.ContentType = "application/json";
                    res.OutputStream.Write(buf, 0, buf.Length);
                    res.Close();
                    return;
                }

                if (string.Equals(path, "/update", StringComparison.OrdinalIgnoreCase))
                {
                    string dlUrl = req.QueryString["url"] ?? "";
                    string ver = req.QueryString["version"] ?? "";
                    if (string.IsNullOrEmpty(dlUrl) || !IsTrustedUpdateUrl(dlUrl))
                    {
                        res.StatusCode = 400;
                        byte[] errBuf = Encoding.UTF8.GetBytes("{\\"error\\":\\"invalid_url\\"}");
                        res.ContentType = "application/json";
                        res.OutputStream.Write(errBuf, 0, errBuf.Length);
                        res.Close();
                        return;
                    }

                    if (!isUpdating)
                    {
                        playerSetupDownloadUrl = dlUrl;
                        if (!string.IsNullOrEmpty(ver)) latestPlayerVersion = ver;
                        if (mainForm != null && mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => DownloadAndInstallPlayerUpdateAsync(true)));
                        }
                    }
                    string okJson = "{\\"started\\":true,\\"version\\":\\"" + EscapeJsonString(latestPlayerVersion) + "\\"}";
                    byte[] okBuf = Encoding.UTF8.GetBytes(okJson);
                    res.StatusCode = 200;
                    res.ContentType = "application/json";
                    res.OutputStream.Write(okBuf, 0, okBuf.Length);
                    res.Close();
                    return;
                }

                res.StatusCode = 404;
                res.Close();
            }
            catch { }
        }

        static void ShowMainWindow()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            mainForm.Opacity = 1;
            if (!mainForm.ShowInTaskbar) mainForm.ShowInTaskbar = true;
            mainForm.Show();
            if (mainForm.WindowState == FormWindowState.Minimized)
            {
                mainForm.WindowState = FormWindowState.Normal;
            }
            mainForm.Activate();
            try
            {
                BringWindowToTop(mainForm.Handle);
                SetForegroundWindow(mainForm.Handle);
            }
            catch { }
        }

        static void HideToTray()
        {
            if (mainForm == null || mainForm.IsDisposed) return;
            mainForm.Hide();
            if (mainForm.ShowInTaskbar) mainForm.ShowInTaskbar = false;
        }

        static void CleanupBeforeExit(bool closeClientWindows)
        {
            if (quitStarted) return;
            quitStarted = true;
            forceExit = true;
            clientLaunchPending = false;
            if (closeClientWindows)
            {
                CloseOwnedClientWindows();
            }
            StopLoopbackBridge();
            try { if (trayIcon != null) trayIcon.Visible = false; } catch { }
            try { if (wakeShowEvent != null) { wakeShowEvent.Set(); wakeShowEvent.Dispose(); wakeShowEvent = null; } } catch { }
            try
            {
                if (playerMutex != null)
                {
                    playerMutex.ReleaseMutex();
                    playerMutex.Dispose();
                    playerMutex = null;
                }
            }
            catch { }
        }

        static void QuitCompletely()
        {
            CleanupBeforeExit(true);
            Application.Exit();
        }

        static void OpenConfiguredClient()
        {
            string target = urlInput.Text.Trim().TrimEnd('/');
            if (!target.StartsWith("http://") && !target.StartsWith("https://"))
            {
                ShowMainWindow();
                MessageBox.Show("Entrez une adresse http:// ou https:// valide.", "PlayOn Player");
                return;
            }
            savedConfiguredUrl = target;
            try
            {
                File.WriteAllText(urlFile, target);
                File.WriteAllText(verifiedFlagFile, "1");
            }
            catch { }
            LaunchClientApp(BuildClientLaunchUrl(target));
            HideToTray();
        }

        static bool TryFocusExistingClientWindow()
        {
            if (nativePlayerForm == null || nativePlayerForm.IsDisposed) return false;
            nativePlayerForm.BeginInvoke((Action)(() => {
                if (nativePlayerForm.WindowState == FormWindowState.Minimized)
                    nativePlayerForm.WindowState = FormWindowState.Normal;
                nativePlayerForm.Show();
                nativePlayerForm.Activate();
            }));
            return true;
        }

        static void CloseOwnedClientWindows()
        {
            try
            {
                EnumWindows((hWnd, lParam) => {
                    if (GetProp(hWnd, ClientWindowProperty) == IntPtr.Zero) return true;
                    PostMessage(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
                    return true;
                }, IntPtr.Zero);
            }
            catch { }
        }

        static bool IsAutoStartEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, false))
                {
                    return key != null && key.GetValue(AutoStartValueName) != null;
                }
            }
            catch { return false; }
        }

        static void SetAutoStartEnabled(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(AutoStartRegPath, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue(AutoStartValueName, "\\"" + Application.ExecutablePath + "\\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue(AutoStartValueName, false);
                    }
                }
            }
            catch { }
        }

        static string RunPlayerCurl(string url, string acceptHeader, int timeoutSec, bool headersOnly)
        {
            try
            {
                string curlPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "curl.exe");
                if (!File.Exists(curlPath)) curlPath = "curl.exe";
                string args = headersOnly
                    ? "-sSLI -o NUL -w \\"%{url_effective}\\" --max-time " + timeoutSec + " -A \\"PlayOnPlayer/${RELEASE_VERSION}\\" \\"" + url + "\\""
                    : "-fsSL --max-time " + timeoutSec + " -A \\"PlayOnPlayer/${RELEASE_VERSION}\\" -H \\"Accept: " + acceptHeader + "\\" \\"" + url + "\\"";
                var psi = new ProcessStartInfo(curlPath, args);
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                using (var p = Process.Start(psi))
                {
                    if (p == null) return "";
                    string output = p.StandardOutput.ReadToEnd();
                    if (!p.WaitForExit((timeoutSec + 3) * 1000))
                    {
                        try { p.Kill(); } catch { }
                        return "";
                    }
                    return p.ExitCode == 0 ? (output ?? "").Trim() : "";
                }
            }
            catch { return ""; }
        }

        static string ExtractPlayerVersionFromUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return "";
            int idx = url.IndexOf("/releases/tag/", StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return "";
            string tag = url.Substring(idx + "/releases/tag/".Length);
            int q = tag.IndexOfAny(new char[] { '?', '#', '"', '\\'', '<', '>' });
            if (q >= 0) tag = tag.Substring(0, q);
            return tag.Trim().TrimStart('v', 'V');
        }

        static string ExtractPlayerAssetHref(string html, string assetPrefix)
        {
            if (string.IsNullOrEmpty(html)) return "";
            int pos = 0;
            while (pos < html.Length)
            {
                int idx = html.IndexOf("/releases/download/", pos, StringComparison.OrdinalIgnoreCase);
                if (idx < 0) break;
                int start = html.LastIndexOf('"', idx);
                int sqStart = html.LastIndexOf('\\'', idx);
                if (sqStart > start) start = sqStart;
                if (start < 0) break;
                start++;
                int end = html.IndexOfAny(new char[] { '"', '\\'', '?', '#' }, idx);
                if (end <= idx) break;
                string rel = html.Substring(start, end - start);
                if (rel.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                    rel.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return rel.StartsWith("http", StringComparison.OrdinalIgnoreCase) ? rel : ("https://github.com" + rel);
                }
                pos = end + 1;
            }
            return "";
        }

        static void CheckAndInstallPlayerUpdateAsync(bool triggerInstallIfFound)
        {
            if (isUpdating) return;
            if (triggerInstallIfFound)
            {
                updateLink.Enabled = false;
                updateLink.Text = "Verification GitHub...";
            }
            string checkTarget = urlInput != null ? urlInput.Text.Trim().TrimEnd('/') : "";
            ThreadPool.QueueUserWorkItem(_ => {
                string latest = "";
                string ghUrl = "";
                string setupUrl = "";
                bool fetched = false;
                bool hasUpdate = false;
                try
                {
                    string json = "";
                    using (var wc = new WebClient())
                    {
                        wc.Encoding = Encoding.UTF8;
                        wc.Headers.Add("User-Agent", "PlayOnPlayer/${RELEASE_VERSION}");
                        wc.Headers.Add("Accept", "application/vnd.github+json");
                        if (checkTarget.StartsWith("http"))
                        {
                            try { json = wc.DownloadString(checkTarget + "/api/updates/check?force=1"); } catch { json = ""; }
                        }
                        if (string.IsNullOrEmpty(json) || !string.Equals(ExtractJsonString(json, "source"), "github", StringComparison.OrdinalIgnoreCase))
                        {
                            try { json = wc.DownloadString("https://api.github.com/repos/Gavosta/PlayOn/releases/latest"); } catch { json = ""; }
                        }
                    }
                    if (string.IsNullOrEmpty(json))
                    {
                        json = RunPlayerCurl("https://api.github.com/repos/Gavosta/PlayOn/releases/latest", "application/vnd.github+json", 8, false);
                    }
                    if (!string.IsNullOrEmpty(json))
                    {
                        latest = ExtractJsonString(json, "latestVersion");
                        if (string.IsNullOrEmpty(latest))
                        {
                            latest = ExtractJsonString(json, "tag_name").TrimStart('v', 'V');
                        }
                        ghUrl = ExtractJsonString(json, "githubReleaseUrl");
                        if (string.IsNullOrEmpty(ghUrl)) ghUrl = ExtractJsonString(json, "html_url");
                        setupUrl = ExtractAssetDownloadUrl(json, "PlayOn-Player-Setup-");
                        fetched = !string.IsNullOrEmpty(latest);
                    }
                    if (!fetched)
                    {
                        string resolvedUrl = "";
                        try
                        {
                            var req = (HttpWebRequest)WebRequest.Create("https://github.com/Gavosta/PlayOn/releases/latest");
                            req.Method = "GET";
                            req.Timeout = 8000;
                            req.AllowAutoRedirect = true;
                            req.UserAgent = "PlayOnPlayer/${RELEASE_VERSION}";
                            using (var resp = (HttpWebResponse)req.GetResponse())
                            {
                                resolvedUrl = resp.ResponseUri != null ? resp.ResponseUri.AbsoluteUri : "";
                                latest = ExtractPlayerVersionFromUrl(resolvedUrl);
                                if (string.IsNullOrEmpty(latest))
                                {
                                    using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                                    {
                                        string html = sr.ReadToEnd();
                                        latest = ExtractPlayerVersionFromUrl(html);
                                        setupUrl = ExtractPlayerAssetHref(html, "PlayOn-Player-Setup-");
                                    }
                                }
                            }
                        }
                        catch { }
                        if (string.IsNullOrEmpty(latest))
                        {
                            resolvedUrl = RunPlayerCurl("https://github.com/Gavosta/PlayOn/releases/latest", "text/html", 8, true);
                            latest = ExtractPlayerVersionFromUrl(resolvedUrl);
                        }
                        if (!string.IsNullOrEmpty(latest))
                        {
                            string tag = "v" + latest;
                            ghUrl = "https://github.com/Gavosta/PlayOn/releases/tag/" + tag;
                            if (string.IsNullOrEmpty(setupUrl))
                            {
                                string expanded = "";
                                try
                                {
                                    using (var wc2 = new WebClient())
                                    {
                                        wc2.Encoding = Encoding.UTF8;
                                        wc2.Headers.Add("User-Agent", "PlayOnPlayer/${RELEASE_VERSION}");
                                        expanded = wc2.DownloadString("https://github.com/Gavosta/PlayOn/releases/expanded_assets/" + tag);
                                    }
                                }
                                catch { expanded = RunPlayerCurl("https://github.com/Gavosta/PlayOn/releases/expanded_assets/" + tag, "text/html", 8, false); }
                                setupUrl = ExtractPlayerAssetHref(expanded, "PlayOn-Player-Setup-");
                            }
                            fetched = true;
                        }
                    }
                    if (fetched)
                    {
                        hasUpdate = CompareSemver(latest, "${RELEASE_VERSION}") > 0;
                    }
                }
                catch { }

                if (mainForm == null || !mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                mainForm.BeginInvoke((Action)(() => {
                    updateLink.Enabled = true;
                    if (!string.IsNullOrEmpty(ghUrl)) releaseUrl = ghUrl;
                    if (!string.IsNullOrEmpty(setupUrl)) playerSetupDownloadUrl = setupUrl;
                    if (!string.IsNullOrEmpty(latest)) latestPlayerVersion = latest;

                    if (fetched && hasUpdate && !string.IsNullOrEmpty(playerSetupDownloadUrl))
                    {
                        updateLink.Text = "Installer la mise a jour v" + latest + " (direct, donnees conservees)";
                        updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                        if (trayUpdateItem != null)
                        {
                            trayUpdateItem.Text = "Installer M.A.J v" + latest + " (direct)";
                            trayUpdateItem.Enabled = true;
                        }
                        if (triggerInstallIfFound) DownloadAndInstallPlayerUpdateAsync(false);
                    }
                    else if (fetched && hasUpdate)
                    {
                        updateLink.Text = "M.A.J v" + latest + " en publication...";
                        updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    }
                    else if (fetched)
                    {
                        updateLink.Text = "PlayOn Player v${RELEASE_VERSION} · A jour";
                        updateLink.LinkColor = Color.FromArgb(34, 197, 94);
                        if (trayUpdateItem != null) trayUpdateItem.Text = "PlayOn Player v${RELEASE_VERSION} a jour (re-verifier)";
                    }
                    else
                    {
                        updateLink.Text = triggerInstallIfFound
                            ? "PlayOn Player v${RELEASE_VERSION} · Hors ligne"
                            : "PlayOn Player v${RELEASE_VERSION} · Verifier M.A.J";
                        updateLink.LinkColor = Color.FromArgb(251, 146, 60);
                    }
                }));
            });
        }

        static void DownloadAndInstallPlayerUpdateAsync()
        {
            DownloadAndInstallPlayerUpdateAsync(false);
        }

        static void DownloadAndInstallPlayerUpdateAsync(bool silentUi)
        {
            if (isUpdating || string.IsNullOrEmpty(playerSetupDownloadUrl)) return;
            isUpdating = true;
            bridgeStatus = "downloading";
            bridgeProgress = 5;
            bridgeMessage = "Telechargement de PlayOn Player v" + latestPlayerVersion + "...";
            if (!silentUi) ShowMainWindow();
            updateLink.Enabled = false;
            if (trayUpdateItem != null) trayUpdateItem.Enabled = false;
            updateLink.Text = "Telechargement mise a jour v" + latestPlayerVersion + "...";

            try
            {
                string verFile = string.IsNullOrEmpty(latestPlayerVersion) ? "latest" : latestPlayerVersion;
                string tmpExe = Path.Combine(Path.GetTempPath(), "PlayOn-Player-Setup-" + verFile + ".exe");
                if (File.Exists(tmpExe)) File.Delete(tmpExe);
                var wc = new WebClient();
                wc.Headers.Add("User-Agent", "PlayOnPlayer/${RELEASE_VERSION}");
                wc.DownloadProgressChanged += (s, ev) => {
                    bridgeStatus = "downloading";
                    bridgeProgress = ev.ProgressPercentage;
                    bridgeMessage = "Telechargement de PlayOn Player v" + latestPlayerVersion + " : " + ev.ProgressPercentage + "%...";
                    if (!mainForm.IsHandleCreated || mainForm.IsDisposed) return;
                    mainForm.BeginInvoke((Action)(() => {
                        updateLink.Text = "Telechargement v" + latestPlayerVersion + " : " + ev.ProgressPercentage + "% (donnees conservees)...";
                    }));
                };
                wc.DownloadFileCompleted += (s, ev) => {
                    wc.Dispose();
                    if (ev.Error != null)
                    {
                        isUpdating = false;
                        bridgeStatus = "error";
                        bridgeProgress = 0;
                        bridgeMessage = "Echec du telechargement (" + ev.Error.Message + ").";
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.LinkColor = Color.FromArgb(239, 68, 68);
                                updateLink.Text = "Echec telechargement M.A.J — Cliquer pour reessayer";
                            }));
                        }
                        return;
                    }
                    try
                    {
                        var fi = new FileInfo(tmpExe);
                        if (!fi.Exists || fi.Length < 200000)
                        {
                            throw new Exception("Installateur Player incomplet.");
                        }
                        byte[] header = new byte[2];
                        using (var fs = File.OpenRead(tmpExe))
                        {
                            if (fs.Read(header, 0, 2) < 2 || header[0] != 0x4D || header[1] != 0x5A)
                            {
                                throw new Exception("Fichier telecharge invalide.");
                            }
                        }
                        bridgeStatus = "installing";
                        bridgeProgress = 90;
                        bridgeMessage = "Fermeture des fenetres PlayOn et installation silencieuse en cours...";

                        string appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\');
                        string helperPs1 = Path.Combine(Path.GetTempPath(), "PlayOn-SelfUpdate-Player.ps1");
                        string escInst = tmpExe.Replace("'", "''");
                        string escDir = appDir.Replace("'", "''");
                        string psBody =
                            "$ErrorActionPreference = 'SilentlyContinue'\\r\\n" +
                            "$Inst = '" + escInst + "'\\r\\n" +
                            "$AppDir = '" + escDir + "'\\r\\n" +
                            "$PlayerExe = Join-Path $AppDir 'PlayOn-Player.exe'\\r\\n" +
                            "Start-Sleep -Milliseconds 600\\r\\n" +
                            "Unblock-File -LiteralPath $Inst -ErrorAction SilentlyContinue\\r\\n" +
                            "Get-Process -Name 'PlayOn-Player' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue\\r\\n" +
                            "Start-Sleep -Milliseconds 500\\r\\n" +
                            "$ArgList = '/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS /DIR=\\"' + $AppDir + '\\"'\\r\\n" +
                            "Start-Process -FilePath $Inst -ArgumentList $ArgList -Wait -PassThru\\r\\n" +
                            "Start-Sleep -Milliseconds 1000\\r\\n" +
                            "if (-not (Get-Process -Name 'PlayOn-Player' -ErrorAction SilentlyContinue) -and (Test-Path $PlayerExe)) {\\r\\n" +
                            "  Start-Process -FilePath $PlayerExe -ArgumentList '--after-update' -WorkingDirectory $AppDir\\r\\n" +
                            "}\\r\\n";
                        File.WriteAllText(helperPs1, psBody, System.Text.Encoding.UTF8);

                        CloseOwnedClientWindows();
                        var psInfo = new ProcessStartInfo("powershell.exe", "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"" + helperPs1 + "\\"");
                        psInfo.UseShellExecute = false;
                        psInfo.CreateNoWindow = true;
                        Process.Start(psInfo);

                        QuitCompletely();
                    }
                    catch (Exception ex)
                    {
                        isUpdating = false;
                        bridgeStatus = "error";
                        bridgeProgress = 0;
                        bridgeMessage = "Echec M.A.J (" + ex.Message + ").";
                        if (mainForm.IsHandleCreated && !mainForm.IsDisposed)
                        {
                            mainForm.BeginInvoke((Action)(() => {
                                updateLink.Enabled = true;
                                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
                                updateLink.LinkColor = Color.FromArgb(239, 68, 68);
                                updateLink.Text = "Echec M.A.J (" + ex.Message + ") — Reessayer";
                            }));
                        }
                    }
                };
                wc.DownloadFileAsync(new Uri(playerSetupDownloadUrl), tmpExe);
            }
            catch
            {
                isUpdating = false;
                bridgeStatus = "error";
                bridgeProgress = 0;
                bridgeMessage = "Erreur demarrage mise a jour.";
                updateLink.Enabled = true;
                if (trayUpdateItem != null) trayUpdateItem.Enabled = true;
            }
        }

        static int CompareSemver(string a, string b)
        {
            var pa = (a ?? "0").Split('.');
            var pb = (b ?? "0").Split('.');
            int len = Math.Max(pa.Length, pb.Length);
            for (int i = 0; i < len; i++)
            {
                int va = 0;
                int vb = 0;
                if (i < pa.Length) int.TryParse(pa[i], out va);
                if (i < pb.Length) int.TryParse(pb[i], out vb);
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        static string ExtractAssetDownloadUrl(string json, string assetPrefix)
        {
            string[] keys = new string[] { "\\"downloadUrl\\":\\"", "\\"browser_download_url\\":\\"" };
            foreach (var key in keys)
            {
                int pos = 0;
                while (pos < json.Length)
                {
                    int urlIdx = json.IndexOf(key, pos, StringComparison.Ordinal);
                    if (urlIdx < 0) break;
                    int start = urlIdx + key.Length;
                    int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
                    if (end <= start) break;
                    string candidate = json.Substring(start, end - start);
                    if (candidate.IndexOf(assetPrefix, StringComparison.OrdinalIgnoreCase) >= 0 &&
                        candidate.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        return candidate;
                    }
                    pos = end + 1;
                }
            }
            return "";
        }

        static string ExtractJsonString(string json, string key)
        {
            string token = "\\"" + key + "\\":\\"";
            int idx = json.IndexOf(token, StringComparison.Ordinal);
            if (idx < 0) return "";
            int start = idx + token.Length;
            int end = json.IndexOf("\\"", start, StringComparison.Ordinal);
            return end > start ? json.Substring(start, end - start) : "";
        }

        static void LaunchClientApp(string clientUrl)
        {
            if (TryFocusExistingClientWindow()) return;
            Uri serverUri;
            if (!Uri.TryCreate(clientUrl, UriKind.Absolute, out serverUri)) throw new InvalidOperationException("Adresse PlayOn invalide.");
            if (nativePlayerForm == null || nativePlayerForm.IsDisposed)
            {
                nativePlayerForm = new SharedClientForm(clientUrl);
                nativePlayerForm.FormClosed += (s, e) => nativePlayerForm = null;
            }
            nativePlayerForm.Show();
            nativePlayerForm.WindowState = FormWindowState.Maximized;
            nativePlayerForm.Activate();
        }
    }
}
`;

      const buildPlayerExeBat = `@echo off
title Compilation PlayOn-Player.exe
set CSC=%SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe
if not exist "%CSC%" set CSC=%SystemRoot%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe
for /f "usebackq delims=" %%D in (\`powershell -NoProfile -Command "$root = Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Reference Assemblies\\Microsoft\\Framework\\.NETFramework'; Get-ChildItem -LiteralPath $root -Directory | Where-Object { $_.Name -match '^v\\d+(\\.\\d+)+$' } | Sort-Object { [version]$_.Name.Substring(1) } -Descending | Where-Object { Test-Path (Join-Path $_.FullName 'WindowsFormsIntegration.dll') } | Select-Object -First 1 -ExpandProperty FullName"\`) do set WPFREF=%%D
if not defined WPFREF set WPFREF=%SystemRoot%\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF
if not exist "%WPFREF%\\WindowsFormsIntegration.dll" (
  echo [Erreur] Assemblies de reference WPF introuvables.
  exit /b 1
)
if not exist "%~dp0Microsoft.Web.WebView2.WinForms.dll" (
  echo [Erreur] Microsoft.Web.WebView2.WinForms.dll est introuvable.
  exit /b 1
)
if not exist "%~dp0Microsoft.Web.WebView2.Core.dll" (
  echo [Erreur] Microsoft.Web.WebView2.Core.dll est introuvable.
  exit /b 1
)
if exist "%~dp0playon.ico" (
  "%CSC%" /target:winexe /win32icon:"%~dp0playon.ico" /out:"%~dp0PlayOn-Player.exe" /reference:System.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:"%WPFREF%\\WindowsFormsIntegration.dll" /reference:"%WPFREF%\\PresentationCore.dll" /reference:"%WPFREF%\\PresentationFramework.dll" /reference:"%WPFREF%\\WindowsBase.dll" /reference:"%WPFREF%\\System.Xaml.dll" /reference:"%~dp0Microsoft.Web.WebView2.Core.dll" /reference:"%~dp0Microsoft.Web.WebView2.WinForms.dll" "%~dp0PlayOnPlayer.cs"
) else (
  "%CSC%" /target:winexe /out:"%~dp0PlayOn-Player.exe" /reference:System.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:"%WPFREF%\\WindowsFormsIntegration.dll" /reference:"%WPFREF%\\PresentationCore.dll" /reference:"%WPFREF%\\PresentationFramework.dll" /reference:"%WPFREF%\\WindowsBase.dll" /reference:"%WPFREF%\\System.Xaml.dll" /reference:"%~dp0Microsoft.Web.WebView2.Core.dll" /reference:"%~dp0Microsoft.Web.WebView2.WinForms.dll" "%~dp0PlayOnPlayer.cs"
)
if %errorlevel%==0 (
  echo [OK] PlayOn-Player.exe cree avec succes !
) else (
  echo [Erreur] Impossible de compiler PlayOn-Player.exe
)
`;

      const installClientPs1 = `# PlayOn Player Client Windows v${RELEASE_VERSION} — Installateur Local
$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $env:LOCALAPPDATA "PlayOnPlayer"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Copy-Item "$PSScriptRoot\\PlayOn-Launcher.ps1" $InstallDir -Force
Copy-Item "$PSScriptRoot\\PlayOn-Desktop.bat" $InstallDir -Force
Copy-Item "$PSScriptRoot\\config.json" $InstallDir -Force
Copy-Item "$PSScriptRoot\\Uninstall-Windows-Client.ps1" $InstallDir -Force
if (Test-Path "$PSScriptRoot\\playon.ico") {
  Copy-Item "$PSScriptRoot\\playon.ico" $InstallDir -Force
}
foreach ($dependency in @(
  "Microsoft.Web.WebView2.Core.dll",
  "Microsoft.Web.WebView2.WinForms.dll",
  "WebView2Loader.dll",
  "MicrosoftEdgeWebView2Setup.exe"
)) {
  if (Test-Path (Join-Path $PSScriptRoot $dependency)) {
    Copy-Item (Join-Path $PSScriptRoot $dependency) $InstallDir -Force
  }
}
foreach ($architecture in @("x64", "x86")) {
  $sourceLoader = Join-Path $PSScriptRoot "webview2\\$architecture\\WebView2Loader.dll"
  if (Test-Path $sourceLoader) {
    $targetLoaderDir = Join-Path $InstallDir "webview2\\$architecture"
    New-Item -ItemType Directory -Force -Path $targetLoaderDir | Out-Null
    Copy-Item $sourceLoader $targetLoaderDir -Force
  }
}
if (Test-Path "$PSScriptRoot\\PlayOnPlayer.cs") {
  Copy-Item "$PSScriptRoot\\PlayOnPlayer.cs" $InstallDir -Force
  Copy-Item "$PSScriptRoot\\Build-Player-Exe.bat" $InstallDir -Force
}
if (Test-Path "$PSScriptRoot\\PlayOn-Player.exe") {
  Copy-Item "$PSScriptRoot\\PlayOn-Player.exe" $InstallDir -Force
} else {
  cmd /c "$InstallDir\\Build-Player-Exe.bat"
}

$ExePath = Join-Path $InstallDir "PlayOn-Player.exe"
$IcoPath = Join-Path $InstallDir "playon.ico"
$WshShell = New-Object -ComObject WScript.Shell
$Desktop = [Environment]::GetFolderPath("Desktop")
$StartMenu = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs"

$CreateDesktopShortcut = $true
$CreateStartMenuShortcut = $true
if ([Environment]::UserInteractive) {
  try {
    $DesktopChoice = Read-Host "Creer un raccourci PlayOn Player sur le Bureau ? (O/n)"
    if ($DesktopChoice -match '^(n|non|no|0)$') { $CreateDesktopShortcut = $false }
    $StartMenuChoice = Read-Host "Creer un raccourci PlayOn Player dans le menu Demarrer ? (O/n)"
    if ($StartMenuChoice -match '^(n|non|no|0)$') { $CreateStartMenuShortcut = $false }
  } catch {}
}
$TargetDirs = @()
if ($CreateDesktopShortcut) { $TargetDirs += $Desktop }
if ($CreateStartMenuShortcut) { $TargetDirs += $StartMenu }
if (-not $CreateDesktopShortcut) {
  Remove-Item (Join-Path $Desktop "PlayOn Player.lnk") -Force -ErrorAction SilentlyContinue
}
if (-not $CreateStartMenuShortcut) {
  Remove-Item (Join-Path $StartMenu "PlayOn Player.lnk") -Force -ErrorAction SilentlyContinue
}
foreach ($dir in $TargetDirs) {
  $Shortcut = $WshShell.CreateShortcut((Join-Path $dir "PlayOn Player.lnk"))
  if (Test-Path $ExePath) {
    $Shortcut.TargetPath = $ExePath
    $Shortcut.IconLocation = "$ExePath,0"
  } else {
    $Shortcut.TargetPath = "powershell.exe"
    $Shortcut.Arguments = "-WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$InstallDir\\PlayOn-Launcher.ps1\`""
    if (Test-Path $IcoPath) { $Shortcut.IconLocation = "$IcoPath,0" }
  }
  $Shortcut.WorkingDirectory = $InstallDir
  $Shortcut.Description = "PlayOn Player v${RELEASE_VERSION} - Films, Series & Musique a distance"
  $Shortcut.Save()
}

Write-Host "[OK] PlayOn Player installe dans : $InstallDir" -ForegroundColor Green
if (Test-Path $ExePath) {
  $WebViewSetup = Join-Path $InstallDir "MicrosoftEdgeWebView2Setup.exe"
  if (Test-Path $WebViewSetup) {
    $runtimeInstall = Start-Process -FilePath $WebViewSetup -ArgumentList "/silent", "/install" -Wait -PassThru
    if ($runtimeInstall.ExitCode -ne 0) {
      throw "Installation de Microsoft Edge WebView2 Runtime échouée (code $($runtimeInstall.ExitCode))."
    }
  }
  Start-Process $ExePath
} else {
  & "$InstallDir\\PlayOn-Launcher.ps1"
}
`;

      const installClientBat = `@echo off
title Installation PlayOn Player Windows v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0Install-Windows-Client.ps1"
`;

      const uninstallPs1 = `$InstallDir = Join-Path $env:LOCALAPPDATA "PlayOnPlayer"
$DesktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "PlayOn Player.lnk"
$StartLnk = Join-Path (Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs") "PlayOn Player.lnk"
Remove-Item $DesktopLnk -Force -ErrorAction SilentlyContinue
Remove-Item $StartLnk -Force -ErrorAction SilentlyContinue
Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "PlayOn Player desinstalle proprement." -ForegroundColor Yellow
`;

      const ps1 = `# PlayOn Windows Player Launcher v${RELEASE_VERSION} (Zero Telemetry)
$ErrorActionPreference = "Stop"
$ConfigPath = Join-Path $PSScriptRoot "config.json"
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json

# Selection intelligente : Tunnel HTTPS externe -> LAN -> Localhost
$Candidates = @($Config.externalUrl, $Config.primaryUrl, $Config.lanUrl, $Config.localhostUrl) | Where-Object { $_ } | Select-Object -Unique
$TargetUrl = $Config.primaryUrl
foreach ($url in $Candidates) {
  try {
    $null = Invoke-WebRequest -Uri "$url/api/health" -TimeoutSec 2 -UseBasicParsing
    $TargetUrl = $url
    break
  } catch {}
}

$ClientUrl = "$TargetUrl/?mode=client"
$ExePath = Join-Path $PSScriptRoot "PlayOn-Player.exe"
if (Test-Path $ExePath) {
  Start-Process -FilePath $ExePath -ArgumentList "--open"
} else {
  throw "[ERREUR] PlayOn-Player.exe est introuvable. Lancez Build-Player-Exe.bat."
}
`;

      const bat = `@echo off
title PlayOn Player v${RELEASE_VERSION}
powershell -ExecutionPolicy Bypass -File "%~dp0PlayOn-Launcher.ps1"
`;

      const innoIss = `; Script Inno Setup 6 — Genere PlayOn-Player-Setup-${RELEASE_VERSION}.exe
[Setup]
AppId={{C7D2F0E3-8B45-4A9B-8F23-7E6D9B3C4A21}}
AppName=PlayOn Player
AppVerName=PlayOn Player
AppVersion=${RELEASE_VERSION}
UninstallDisplayName=PlayOn Player
AppPublisher=PlayOn Open Source
AppPublisherURL=https://github.com/Gavosta/PlayOn
AppSupportURL=https://github.com/Gavosta/PlayOn/releases
AppUpdatesURL=https://github.com/Gavosta/PlayOn/releases
VersionInfoVersion=${RELEASE_VERSION}.0
VersionInfoCompany=PlayOn Open Source
VersionInfoDescription=PlayOn Player Client Setup
VersionInfoProductName=PlayOn Player
VersionInfoProductVersion=${RELEASE_VERSION}.0
VersionInfoCopyright=PlayOn Open Source
DefaultDirName={localappdata}\\PlayOnPlayer
UsePreviousAppDir=yes
DefaultGroupName=PlayOn Player
UsePreviousGroup=yes
OutputBaseFilename=PlayOn-Player-Setup-${RELEASE_VERSION}
SetupIconFile=playon.ico
UninstallDisplayIcon={app}\\PlayOn-Player.exe
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
UsePreviousTasks=yes
RestartIfNeededByRun=no
CloseApplications=force
RestartApplications=no
CloseApplicationsFilter=PlayOn-Player.exe

[Tasks]
Name: "desktopicon"; Description: "Creer un raccourci sur le Bureau"; GroupDescription: "Raccourcis :"
Name: "startmenuicon"; Description: "Creer un raccourci dans le menu Demarrer"; GroupDescription: "Raccourcis :"
Name: "autostart"; Description: "Demarrer automatiquement PlayOn Player avec Windows (en arriere-plan)"

[Files]
Source: "*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{app}\\PlayOn-Player.exe"
Type: files; Name: "{app}\\PlayOn-Launcher.ps1"
Type: files; Name: "{autodesktop}\\PlayOn Player.lnk"
Type: files; Name: "{userdesktop}\\PlayOn Player.lnk"
Type: files; Name: "{userprograms}\\PlayOn Player.lnk"
Type: files; Name: "{autoprograms}\\PlayOn Player.lnk"
Type: files; Name: "{userprograms}\\PlayOn Player\\PlayOn Player.lnk"

[Icons]
Name: "{group}\\PlayOn Player"; Filename: "{app}\\PlayOn-Player.exe"; IconFilename: "{app}\\playon.ico"; Tasks: startmenuicon
Name: "{autodesktop}\\PlayOn Player"; Filename: "{app}\\PlayOn-Player.exe"; IconFilename: "{app}\\playon.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run"; ValueType: string; ValueName: "PlayOnPlayer"; ValueData: """{app}\\PlayOn-Player.exe"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installation du composant WebView2..."; Flags: runhidden waituntilterminated
Filename: "{app}\\PlayOn-Player.exe"; Parameters: "--after-update"; Description: "Lancer PlayOn Player"; Flags: nowait postinstall skipifsilent
Filename: "{app}\\PlayOn-Player.exe"; Parameters: "--after-update"; Flags: nowait skipifnotsilent

[Code]
procedure KillPlayOnPlayerProcesses();
var
  ResultCode: Integer;
begin
  Exec('taskkill.exe', '/F /IM PlayOn-Player.exe /T', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
end;

function InitializeSetup(): Boolean;
begin
  KillPlayOnPlayerProcesses();
  Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  KillPlayOnPlayerProcesses();
end;
`;

      const releaseNotes = `# PlayOn Player Client Windows (.exe) — Release v${RELEASE_VERSION}

## Application 2 : Lecteur Distant Films, Series & Musique
- Executable Windows dedie (\`PlayOn-Player.exe\` / \`PlayOn-Player-Setup-${RELEASE_VERSION}.exe\`)
- Interface PlayOn complète intégrée au client Windows avec Microsoft Edge WebView2
- Bibliothèque, profils, navigation et lecteur partagés avec l'interface PlayOn Host
- Connexion securisee HTTPS sans Tailscale ni WireGuard
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/PlayOnPlayer.cs`, content: playerCs },
          { name: `${root}/Build-Player-Exe.bat`, content: buildPlayerExeBat },
          { name: `${root}/Install-Windows-Client.bat`, content: installClientBat },
          { name: `${root}/Install-Windows-Client.ps1`, content: installClientPs1 },
          { name: `${root}/PlayOn-Desktop.bat`, content: bat },
          { name: `${root}/PlayOn-Launcher.ps1`, content: ps1 },
          { name: `${root}/Uninstall-Windows-Client.ps1`, content: uninstallPs1 },
          { name: `${root}/PlayOn-Client-Setup.iss`, content: innoIss },
          { name: `${root}/config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Windows-Client-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'android-apk': {
      const root = `PlayOn-v${RELEASE_VERSION}-Android-Mobile`;
      const fallbackUrl = safeExternalUrl || safeLanUrl || safePrimaryUrl;

      const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "PlayOnAndroid"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "9.1.0" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.3-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName}</string>
</resources>
`;

      const stylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="PlayOnMobileTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">#090B10</item>
        <item name="android:statusBarColor">#090B10</item>
        <item name="android:navigationBarColor">#090B10</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;

      const stylesV35Xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="PlayOnMobileTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">#090B10</item>
        <item name="android:statusBarColor">#090B10</item>
        <item name="android:navigationBarColor">#090B10</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
</resources>
`;

      const launcherIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#000000" android:pathData="M0,0h108v108h-108z" />
    <path android:pathData="M54,18v16M37,30a26,26 0,1 0,34,0" android:strokeWidth="8" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="54" android:startY="18" android:endX="54" android:endY="86" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:pathData="M48,46L68,57L48,68Z">
        <aapt:attr name="android:fillColor">
            <gradient android:startX="48" android:startY="46" android:endX="68" android:endY="68" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
`;

      const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />

    <application
        android:allowBackup="false"
        android:icon="@drawable/ic_launcher_foreground"
        android:label="@string/app_name"
        android:networkSecurityConfig="@xml/network_security_config"
        android:hardwareAccelerated="true"
        android:theme="@style/PlayOnMobileTheme">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTop"
            android:resizeableActivity="true"
            android:supportsPictureInPicture="true"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <service
            android:name=".DlnaForegroundService"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback"
            android:stopWithTask="false" />
    </application>
</manifest>
`;

      const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

      const mainActivityKt = `package org.playon.client

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.Rational
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.webkit.WebViewAssetLoader
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView

class MainActivity : Activity() {
    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var setupLayout: ScrollView
    private lateinit var reconnectLayout: ScrollView
    private lateinit var reconnectUrlLabel: TextView
    private lateinit var reconnectStatusLabel: TextView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var nativePlayerContainer: FrameLayout
    private lateinit var urlInput: EditText
    private var webBundleUpdater: PlayOnWebBundleUpdater? = null
    private var webAssetLoader: WebViewAssetLoader? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private val defaultPrimaryUrl = "${safePrimaryUrl}"
    private val fallbackServerUrl = "${fallbackUrl}"
    private var triedFallback = false
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var activeServerHost: String? = null
    private var activeTargetUrl: String? = null
    private var upgradedThisLaunch = false
    private var isBridgeFullscreen = false
    private var videoPlaybackActive = false
    private var videoAspectRatio = 16f / 9f
    private val mainHandler = Handler(Looper.getMainLooper())
    private var retryRunnable: Runnable? = null
    private val updateExecutor = Executors.newSingleThreadExecutor()
    private var isUpdatingApk = false
    private var awaitingInstallPermission = false
    private var pendingUpdateUrl: String? = null
    private var pendingUpdateVersion: String = ""
    private var installReceiver: BroadcastReceiver? = null
    private var dlnaEventReceiver: BroadcastReceiver? = null
    @Volatile
    private var nativePlayer: ExoPlayer? = null
    private var nativePlayerView: PlayerView? = null
    private var nativePlayerCloseButton: Button? = null
    private val nativePlayerStartupTimeoutRunnable = object : Runnable {
        override fun run() {
            val player = nativePlayer ?: return
            if (player.playWhenReady && !player.isPlaying) {
                stopNativeExoPlayer("error")
            }
        }
    }
    private val nativePlayerProgressRunnable = object : Runnable {
        override fun run() {
            val player = nativePlayer ?: return
            dispatchNativePlayerEvent(
                "progress",
                player.currentPosition,
                player.duration,
                player.isPlaying
            )
            mainHandler.postDelayed(this, 2000)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = Color.parseColor("#090B10")
        window.navigationBarColor = Color.parseColor("#090B10")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                OnBackInvokedCallback { handleBackAction() }
            )
        }

        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#090B10"))
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (customView != null || isBridgeFullscreen) {
                view.setPadding(0, 0, 0, 0)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(
                    WindowInsets.Type.statusBars() or
                    WindowInsets.Type.navigationBars() or
                    WindowInsets.Type.displayCutout() or
                    WindowInsets.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                return@setOnApplyWindowInsetsListener WindowInsets.CONSUMED
            } else {
                @Suppress("DEPRECATION")
                view.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom
                )
                @Suppress("DEPRECATION")
                return@setOnApplyWindowInsetsListener insets.consumeSystemWindowInsets()
            }
            insets
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090B10"))
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
        }
        setupLayout = buildServerSetupView()
        reconnectLayout = buildReconnectView()
        reconnectLayout.visibility = View.GONE
        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        nativePlayerContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }

        root.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            setupLayout,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            reconnectLayout,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            fullscreenContainer,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(
            nativePlayerContainer,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(root)
        ensureLightStatusIcons()
        root.post { root.requestApplyInsets() }
        registerDlnaEventReceiver()
        handleDlnaOpenIntent(intent)

        webBundleUpdater = try {
            PlayOnWebBundleUpdater(this).apply { ensureInstalled() }
        } catch (_: Exception) {
            null
        }
        webAssetLoader = webBundleUpdater?.let { updater ->
            WebViewAssetLoader.Builder()
                .addPathHandler("/ota/", WebViewAssetLoader.InternalStoragePathHandler(this, updater.webRoot))
                .build()
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        val prefs = getSharedPreferences("playon_prefs", MODE_PRIVATE)
        val cachedVerCode = prefs.getInt("last_version_code", 0)
        upgradedThisLaunch = cachedVerCode != ${RELEASE_VERSION_CODE}
        if (upgradedThisLaunch) {
            webView.clearCache(true)
            webView.clearHistory()
            prefs.edit().putInt("last_version_code", ${RELEASE_VERSION_CODE}).apply()
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = false
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = if (upgradedThisLaunch) WebSettings.LOAD_NO_CACHE else WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString PlayOnAndroid/${RELEASE_VERSION}"
        }
        webView.addJavascriptInterface(PlayOnNativeBridge(), "PlayOnNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                return webAssetLoader?.shouldInterceptRequest(uri)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme != "http" && scheme != "https") return true
                val host = uri.host?.lowercase() ?: ""
                val isServerHost = activeServerHost != null && host == activeServerHost
                val isDirectAsset = uri.path?.lowercase()?.let {
                    it.endsWith(".apk") || it.endsWith(".exe") || it.endsWith(".zip")
                } ?: false
                if (isDirectAsset || (!isServerHost && host.isNotEmpty() && host != "localhost" && host != "127.0.0.1")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    } catch (_: Exception) {}
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val loadedHost = try { Uri.parse(url ?: "").host?.lowercase() } catch (_: Exception) { null }
                if (
                    (activeServerHost != null && loadedHost == activeServerHost ||
                        loadedHost == "appassets.androidplatform.net") &&
                    reconnectLayout.visibility != View.VISIBLE &&
                    setupLayout.visibility != View.VISIBLE
                ) {
                    getSharedPreferences("playon_prefs", MODE_PRIVATE).edit().putBoolean("server_verified", true).apply()
                    if (upgradedThisLaunch) {
                        upgradedThisLaunch = false
                        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
                    }
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.errorCode ?: 0 else 0
                    if (code == WebViewClient.ERROR_UNSUPPORTED_SCHEME) return
                    val desc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.description?.toString() ?: "" else ""
                    handleMainFrameLoadFailure(desc)
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 500) {
                    handleMainFrameLoadFailure("HTTP " + errorResponse?.statusCode)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap? {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.BLACK)
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                webView.visibility = View.GONE
                fullscreenContainer.visibility = View.VISIBLE
                root.setPadding(0, 0, 0, 0)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    window.setDecorFitsSystemWindows(false)
                    window.insetsController?.hide(WindowInsets.Type.systemBars())
                } else {
                    @Suppress("DEPRECATION")
                    window.decorView.systemUiVisibility = (
                        View.SYSTEM_UI_FLAG_FULLSCREEN or
                        View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    )
                }
            }

            override fun onHideCustomView() {
                if (customView == null) return
                fullscreenContainer.removeAllViews()
                fullscreenContainer.visibility = View.GONE
                webView.visibility = View.VISIBLE
                customView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    window.setDecorFitsSystemWindows(false)
                    window.insetsController?.show(WindowInsets.Type.systemBars())
                } else {
                    @Suppress("DEPRECATION")
                    window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
                }
                ensureLightStatusIcons()
                root.requestApplyInsets()
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase()
                if (
                    (activeServerHost == null || originHost != activeServerHost) &&
                    originHost != "appassets.androidplatform.net"
                ) {
                    runOnUiThread { request.deny() }
                    return
                }
                val allowed = request.resources.filter {
                    it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID ||
                    it == PermissionRequest.RESOURCE_AUDIO_CAPTURE ||
                    it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
                }.toTypedArray()
                runOnUiThread {
                    if (allowed.isNotEmpty()) request.grant(allowed) else request.deny()
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    type = "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                }
                startActivityForResult(intent, 1001)
                return true
            }
        }

        val savedUrl = prefs.getString("server_url", null)
        val targetUrl = when {
            !savedUrl.isNullOrBlank() -> savedUrl
            !defaultPrimaryUrl.contains("localhost") && !defaultPrimaryUrl.contains("127.0.0.1") -> defaultPrimaryUrl
            else -> null
        }

        if (targetUrl != null) {
            if (!savedUrl.isNullOrBlank() && !prefs.getBoolean("server_verified", false)) {
                prefs.edit().putBoolean("server_verified", true).apply()
            }
            setupLayout.visibility = View.GONE
            reconnectLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            loadServerUrl(buildClientUrl(targetUrl))
        } else {
            showServerSetup()
        }
    }

    private fun buildClientUrl(base: String): String {
        val clean = base.trim().trimEnd('/')
        return clean + "/?mode=client&_po_v=${RELEASE_VERSION_CODE}"
    }

    private fun loadServerUrl(url: String) {
        cancelAutoRetry()
        activeTargetUrl = url
        activeServerHost = try { Uri.parse(url).host?.lowercase() } catch (_: Exception) { null }
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        val updater = webBundleUpdater
        if (updater == null) {
            webView.loadUrl(url)
            return
        }
        updateExecutor.execute {
            try {
                val (serverVersion, update) = updater.checkCompatibleUpdate(url)
                val installed = if (update != null) {
                    try {
                        updater.install(update)
                        true
                    } catch (_: Exception) {
                        false
                    }
                } else {
                    false
                }
                runOnUiThread {
                    if (installed || updater.isCompatible(serverVersion)) {
                        loadLocalWebBundle(url)
                    } else {
                        loadRemoteWebUi(url)
                    }
                }
            } catch (_: Exception) {
                runOnUiThread { loadRemoteWebUi(url) }
            }
        }
    }

    private fun loadLocalWebBundle(serverUrl: String) {
        val updater = webBundleUpdater ?: run {
            loadRemoteWebUi(serverUrl)
            return
        }
        val indexFile = File(updater.webRoot, "index.html")
        if (!indexFile.isFile) {
            loadRemoteWebUi(serverUrl)
            return
        }
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        val serverBase = Uri.parse(serverUrl)
            .buildUpon()
            .clearQuery()
            .fragment(null)
            .build()
            .toString()
            .trimEnd('/') + "/"
        val escapedServerBase = serverBase.replace("&", "&amp;").replace("\\\"", "&quot;")
        val assetBase = "https://appassets.androidplatform.net/ota/"
        val htmlWithoutPwaRegistration = indexFile.readText().replace(
            Regex("<script id=\\\"vite-plugin-pwa:register-sw\\\"[^>]*></script>"),
            ""
        )
        val htmlWithBase = htmlWithoutPwaRegistration.replaceFirst(
            Regex("<head([^>]*)>"),
            "<head\\$1><base href=\\\"" + escapedServerBase + "\\\">"
        )
        val localHtml = htmlWithBase
            .replace("src=\\\"./assets/", "src=\\\"" + assetBase + "assets/")
            .replace("href=\\\"./assets/", "href=\\\"" + assetBase + "assets/")
            .replace("src=\\\"/assets/", "src=\\\"" + assetBase + "assets/")
            .replace("href=\\\"/assets/", "href=\\\"" + assetBase + "assets/")
        val query = Uri.parse(serverUrl).encodedQuery.orEmpty()
        val localPageUrl = assetBase + "index.html" + if (query.isBlank()) "" else "?" + query
        webView.loadDataWithBaseURL(localPageUrl, localHtml, "text/html", "UTF-8", null)
    }

    private fun loadRemoteWebUi(url: String) {
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        webView.loadUrl(url)
    }

    private fun cancelAutoRetry() {
        retryRunnable?.let { mainHandler.removeCallbacks(it) }
        retryRunnable = null
    }

    private fun handleMainFrameLoadFailure(reason: String) {
        val savedPrefs = getSharedPreferences("playon_prefs", MODE_PRIVATE)
        val savedVerified = savedPrefs.getBoolean("server_verified", false) || !savedPrefs.getString("server_url", null).isNullOrBlank()
        if (!triedFallback && fallbackServerUrl != defaultPrimaryUrl && !fallbackServerUrl.contains("localhost")) {
            triedFallback = true
            runOnUiThread { loadServerUrl(buildClientUrl(fallbackServerUrl)) }
        } else if (savedVerified && !activeTargetUrl.isNullOrBlank()) {
            runOnUiThread { showReconnectOverlay(reason) }
        } else {
            runOnUiThread { showServerSetup() }
        }
    }

    override fun onResume() {
        super.onResume()
        if (awaitingInstallPermission) {
            awaitingInstallPermission = false
            val url = pendingUpdateUrl
            val ver = pendingUpdateVersion
            if (!url.isNullOrBlank()) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
                    startInAppApkUpdate(url, ver)
                } else {
                    isUpdatingApk = false
                    dispatchUpdateEvent("error", 0, "Autorisation d'installation requise pour installer PlayOn v" + ver + ".")
                }
            }
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (videoPlaybackActive) enterNativePictureInPicture(videoAspectRatio)
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        nativePlayerCloseButton?.visibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
        if (::webView.isInitialized) {
            val js =
                "window.dispatchEvent(new CustomEvent('playon-native-pip-changed',{detail:{active:" +
                    isInPictureInPictureMode +
                    "}}));"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun dispatchNativePlayerEvent(
        type: String,
        positionMs: Long,
        durationMs: Long,
        isPlaying: Boolean,
        reason: String? = null,
        errorMessage: String? = null,
    ) {
        if (!::webView.isInitialized) return
        val duration = durationMs.takeIf { it > 0L } ?: 0L
        val reasonDetail = reason?.let { ",reason:'$it'" } ?: ""
        val errorDetail = errorMessage?.let { msg ->
            val escaped = msg.replace("\\\\", "\\\\\\\\").replace("'", "\\\\'").replace("\\r", " ").replace("\\n", " ")
            ",errorMessage:'$escaped'"
        } ?: ""
        val js =
            "window.dispatchEvent(new CustomEvent('playon-exoplayer-event',{detail:{type:'$type'," +
                "positionSec:\${positionMs.coerceAtLeast(0L) / 1000.0}," +
                "durationSec:\${duration / 1000.0},isPlaying:$isPlaying$reasonDetail$errorDetail}}));"
        webView.evaluateJavascript(js, null)
    }

    private fun isTrustedMediaStreamUrl(rawUrl: String): Boolean {
        val uri = try { Uri.parse(rawUrl) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return (scheme == "http" || scheme == "https") &&
            activeServerHost != null &&
            host == activeServerHost &&
            uri.path?.startsWith("/api/stream/") == true
    }

    private fun startNativeExoPlayer(rawUrl: String, title: String, startPositionMs: Long) {
        stopNativeExoPlayer("replaced", false)
        try {
            val player = ExoPlayer.Builder(this).build()
            player.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .build(),
                true
            )
            player.setHandleAudioBecomingNoisy(true)
            nativePlayer = player
            val playerView = PlayerView(this).apply {
                useController = true
                controllerAutoShow = true
                controllerShowTimeoutMs = 5000
                setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
                setBackgroundColor(Color.BLACK)
                this.player = player
            }
            val closeButton = Button(this).apply {
                text = "Fermer"
                isAllCaps = false
                setTextColor(Color.WHITE)
                setOnClickListener { stopNativeExoPlayer("user") }
            }
            val cookie = CookieManager.getInstance().getCookie(rawUrl)
            val requestProperties = mutableMapOf(
                "User-Agent" to "PlayOnAndroid/${RELEASE_VERSION}"
            )
            if (!cookie.isNullOrBlank()) requestProperties["Cookie"] = cookie
            val httpFactory = DefaultHttpDataSource.Factory()
                .setUserAgent("PlayOnAndroid/${RELEASE_VERSION}")
                .setConnectTimeoutMs(20_000)
                .setReadTimeoutMs(45_000)
                .setAllowCrossProtocolRedirects(true)
                .setDefaultRequestProperties(requestProperties)
            val mediaSourceFactory = DefaultMediaSourceFactory(
                DefaultDataSource.Factory(this, httpFactory)
            )

            nativePlayerView = playerView
            nativePlayerCloseButton = closeButton
            nativePlayerContainer.removeAllViews()
            nativePlayerContainer.addView(
                playerView,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
            nativePlayerContainer.addView(
                closeButton,
                FrameLayout.LayoutParams(dp(96), dp(48), Gravity.TOP or Gravity.END).apply {
                    topMargin = dp(12)
                    rightMargin = dp(12)
                }
            )
            nativePlayerContainer.visibility = View.VISIBLE
            nativePlayerContainer.bringToFront()
            playerView.requestFocus()

            player.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    if (isPlaying) {
                        mainHandler.removeCallbacks(nativePlayerStartupTimeoutRunnable)
                    } else if (player.playWhenReady) {
                        scheduleNativePlayerStartupTimeout()
                    }
                    videoPlaybackActive = isPlaying
                    dispatchNativePlayerEvent(
                        "progress",
                        player.currentPosition,
                        player.duration,
                        isPlaying
                    )
                }

                override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                    if (playWhenReady && !player.isPlaying) {
                        scheduleNativePlayerStartupTimeout()
                    } else if (!playWhenReady) {
                        mainHandler.removeCallbacks(nativePlayerStartupTimeoutRunnable)
                    }
                }

                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_ENDED) {
                        dispatchNativePlayerEvent(
                            "ended",
                            player.currentPosition,
                            player.duration,
                            false
                        )
                    }
                }

                override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) {
                    if (videoSize.width > 0 && videoSize.height > 0) {
                        videoAspectRatio =
                            (videoSize.width.toFloat() * videoSize.pixelWidthHeightRatio /
                                videoSize.height.toFloat()).coerceIn(1f, 2.35f)
                    }
                }

                override fun onPlayerError(error: PlaybackException) {
                    val msg = error.errorCodeName + ": " + (error.localizedMessage ?: error.message ?: "PlaybackException")
                    stopNativeExoPlayer("error", true, msg)
                }
            })

            val mediaItemBuilder = MediaItem.Builder()
                .setUri(rawUrl)
                .setMediaMetadata(
                    androidx.media3.common.MediaMetadata.Builder()
                        .setTitle(title)
                        .build()
                )
            val lowerStreamPath = try { Uri.parse(rawUrl).path?.lowercase() ?: "" } catch (_: Exception) { "" }
            if (lowerStreamPath.endsWith(".m3u8")) {
                mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
            }
            val mediaItem = mediaItemBuilder.build()
            player.setMediaSource(mediaSourceFactory.createMediaSource(mediaItem))
            if (startPositionMs > 0L) {
                player.seekTo(startPositionMs)
            }
            player.prepare()
            player.playWhenReady = true
            scheduleNativePlayerStartupTimeout()
            videoPlaybackActive = true
            mainHandler.removeCallbacks(nativePlayerProgressRunnable)
            mainHandler.post(nativePlayerProgressRunnable)
        } catch (ex: Exception) {
            stopNativeExoPlayer("error", true, ex.message)
        }
    }

    private fun scheduleNativePlayerStartupTimeout() {
        mainHandler.removeCallbacks(nativePlayerStartupTimeoutRunnable)
        mainHandler.postDelayed(nativePlayerStartupTimeoutRunnable, 45000L)
    }

    private fun stopNativeExoPlayer(reason: String, notifyWeb: Boolean = true, errorMessage: String? = null) {
        mainHandler.removeCallbacks(nativePlayerProgressRunnable)
        mainHandler.removeCallbacks(nativePlayerStartupTimeoutRunnable)
        val player = nativePlayer
        val position = player?.currentPosition ?: 0L
        val duration = player?.duration ?: 0L
        val isPlaying = player?.isPlaying ?: false
        nativePlayer = null
        nativePlayerView?.player = null
        nativePlayerView = null
        nativePlayerCloseButton = null
        player?.release()
        if (::nativePlayerContainer.isInitialized) {
            nativePlayerContainer.removeAllViews()
            nativePlayerContainer.visibility = View.GONE
        }
        videoPlaybackActive = false
        if (::webView.isInitialized) webView.visibility = View.VISIBLE
        if (notifyWeb) {
            dispatchNativePlayerEvent("closed", position, duration, isPlaying, reason, errorMessage)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDlnaOpenIntent(intent)
    }

    private fun handleDlnaOpenIntent(intent: Intent?) {
        if (intent?.getBooleanExtra("open_dlna", false) == true) {
            mainHandler.postDelayed({
                dispatchNativeDlnaAction("open", intent.getStringExtra("device_id") ?: "")
            }, 400L)
        }
    }

    private fun registerDlnaEventReceiver() {
        if (dlnaEventReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val action = intent?.getStringExtra("action") ?: return
                val deviceId = intent.getStringExtra("device_id") ?: ""
                val mediaId = intent.getStringExtra("media_id") ?: ""
                val autoAdvance = if (intent.hasExtra("auto_advance")) {
                    intent.getBooleanExtra("auto_advance", false)
                } else {
                    null
                }
                dispatchNativeDlnaAction(action, deviceId, mediaId, autoAdvance)
            }
        }
        dlnaEventReceiver = receiver
        val filter = IntentFilter(DlnaForegroundService.BROADCAST_EVENT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(receiver, filter)
        }
    }

    private fun unregisterDlnaEventReceiver() {
        dlnaEventReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        dlnaEventReceiver = null
    }

    private fun dispatchNativeDlnaAction(
        action: String,
        deviceId: String,
        mediaId: String = "",
        autoAdvance: Boolean? = null
    ) {
        if (!::webView.isInitialized) return
        val safeAction = action.replace("'", "")
        val safeDevice = deviceId.replace("'", "")
        val safeMedia = mediaId.replace("'", "")
        val autoPart = if (autoAdvance != null) ",autoAdvance:" + autoAdvance.toString() else ""
        val js = "window.dispatchEvent(new CustomEvent('playon-native-dlna-action',{detail:{action:'" + safeAction + "',deviceId:'" + safeDevice + "',mediaId:'" + safeMedia + "'" + autoPart + "}}));"
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    override fun onDestroy() {
        stopNativeExoPlayer("destroy", false)
        cancelAutoRetry()
        unregisterInstallReceiver()
        unregisterDlnaEventReceiver()
        // Intentionally do NOT stop DlnaForegroundService here:
        // DLNA stays connected to the TV until the user explicitly presses Stop.
        updateExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildReconnectView(): ScrollView {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#090B10"))
        }
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(24), dp(32), dp(24), dp(32))
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(22), dp(22), dp(22), dp(22))
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(48), dp(460)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val title = TextView(this).apply {
            text = "Connexion au serveur PlayOn..."
            textSize = 20f
            setTextColor(Color.parseColor("#FB923C"))
            setPadding(0, 0, 0, dp(8))
        }
        reconnectUrlLabel = TextView(this).apply {
            text = ""
            textSize = 13f
            setTextColor(Color.parseColor("#FDBA74"))
            setPadding(0, 0, 0, dp(10))
        }
        reconnectStatusLabel = TextView(this).apply {
            text = "Reconnexion automatique en cours..."
            textSize = 13f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(20))
        }
        val retryBtn = Button(this).apply {
            text = "Reessayer maintenant"
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
            setOnClickListener {
                val target = activeTargetUrl
                    ?: getSharedPreferences("playon_prefs", MODE_PRIVATE).getString("server_url", null)?.let { buildClientUrl(it) }
                if (!target.isNullOrBlank()) {
                    reconnectLayout.visibility = View.GONE
                    setupLayout.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    loadServerUrl(target)
                }
            }
        }
        val editBtn = Button(this).apply {
            text = "Modifier l'adresse du serveur"
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { showServerSetup() }
        }
        card.addView(title)
        card.addView(reconnectUrlLabel)
        card.addView(reconnectStatusLabel)
        card.addView(retryBtn)
        card.addView(editBtn)
        outer.addView(card)
        scroll.addView(outer)
        return scroll
    }

    private fun showReconnectOverlay(reason: String) {
        val current = getSharedPreferences("playon_prefs", MODE_PRIVATE).getString("server_url", "") ?: ""
        reconnectUrlLabel.text = if (current.isNotBlank()) current else (activeTargetUrl ?: "")
        reconnectStatusLabel.text = if (reason.isNotBlank()) {
            "Serveur temporairement injoignable (" + reason + "). Nouvelle tentative automatique..."
        } else {
            "Serveur temporairement injoignable. Nouvelle tentative automatique..."
        }
        webView.visibility = View.GONE
        setupLayout.visibility = View.GONE
        reconnectLayout.visibility = View.VISIBLE
        cancelAutoRetry()
        val runnable = Runnable {
            if (reconnectLayout.visibility == View.VISIBLE) {
                val target = activeTargetUrl
                    ?: if (current.isNotBlank()) buildClientUrl(current) else null
                if (!target.isNullOrBlank()) {
                    reconnectLayout.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    loadServerUrl(target)
                }
            }
        }
        retryRunnable = runnable
        mainHandler.postDelayed(runnable, 3000L)
    }

    private fun buildServerSetupView(): ScrollView {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#090B10"))
        }

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(24), dp(32), dp(24), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(48), dp(460)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val title = TextView(this).apply {
            text = "PlayOn Mobile v${RELEASE_VERSION}"
            textSize = 22f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, dp(8))
        }

        val subtitle = TextView(this).apply {
            text = "Entrez l'adresse HTTPS securisee de votre serveur Windows (ou IP LAN http://192.168.x.x:3000) :"
            textSize = 14f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(20))
        }

        urlInput = EditText(this).apply {
            hint = "https://mon-pc.tailxxxx.ts.net"
            setText(getSharedPreferences("playon_prefs", MODE_PRIVATE).getString("server_url", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(14), dp(14), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(16)
            }
        }

        val connectBtn = Button(this).apply {
            text = "Connecter au serveur"
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener {
                val raw = urlInput.text.toString().trim().trimEnd('/')
                if (raw.startsWith("http://") || raw.startsWith("https://")) {
                    getSharedPreferences("playon_prefs", MODE_PRIVATE)
                        .edit()
                        .putString("server_url", raw)
                        .putBoolean("server_verified", true)
                        .apply()
                    setupLayout.visibility = View.GONE
                    reconnectLayout.visibility = View.GONE
                    webView.visibility = View.VISIBLE
                    loadServerUrl(buildClientUrl(raw))
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        card.addView(title)
        card.addView(subtitle)
        card.addView(urlInput)
        card.addView(connectBtn)
        outer.addView(card)
        scroll.addView(outer)
        return scroll
    }

    private fun showServerSetup() {
        cancelAutoRetry()
        reconnectLayout.visibility = View.GONE
        webView.visibility = View.GONE
        setupLayout.visibility = View.VISIBLE
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == 1001) {
            val result = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            fileUploadCallback?.onReceiveValue(result)
            fileUploadCallback = null
        } else {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    private fun isTrustedDownloadUrl(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    inner class PlayOnNativeBridge {
        @JavascriptInterface
        fun isSupported(): Boolean = true

        @JavascriptInterface
        fun getServerUrl(): String {
            val url = activeTargetUrl ?: return ""
            return Uri.parse(url).buildUpon().clearQuery().fragment(null).build().toString()
        }

        @JavascriptInterface
        fun getAppVersion(): String = "${RELEASE_VERSION}"

        @JavascriptInterface
        fun getPlatform(): String = "android"

        @JavascriptInterface
        fun setVideoPlaybackActive(active: Boolean, aspectRatio: Double) {
            runOnUiThread {
                videoPlaybackActive = active
                videoAspectRatio = aspectRatio.toFloat().coerceIn(1f, 2.35f)
            }
        }

        @JavascriptInterface
        fun playWithExoPlayer(url: String, title: String, startPositionMs: Double): Boolean {
            if (!isTrustedMediaStreamUrl(url)) return false
            val safePosition = if (startPositionMs.isFinite()) {
                startPositionMs.coerceAtLeast(0.0).toLong()
            } else {
                0L
            }
            runOnUiThread {
                startNativeExoPlayer(url, title.take(240), safePosition)
            }
            return true
        }

        @JavascriptInterface
        fun pauseExoPlayer(): Boolean {
            val hasPlayer = nativePlayer != null
            runOnUiThread {
                nativePlayer?.pause()
            }
            return hasPlayer
        }

        @JavascriptInterface
        fun resumeExoPlayer(): Boolean {
            val hasPlayer = nativePlayer != null
            runOnUiThread {
                nativePlayer?.let { player ->
                    player.playWhenReady = true
                    player.play()
                }
            }
            return hasPlayer
        }

        @JavascriptInterface
        fun seekExoPlayer(positionMs: Double): Boolean {
            val safePosition = if (positionMs.isFinite()) {
                positionMs.coerceAtLeast(0.0).toLong()
            } else {
                0L
            }
            runOnUiThread {
                nativePlayer?.seekTo(safePosition)
            }
            return true
        }

        @JavascriptInterface
        fun stopExoPlayer(): Boolean {
            runOnUiThread {
                stopNativeExoPlayer("replaced", false)
            }
            return true
        }

        @JavascriptInterface
        fun enterPictureInPicture(aspectRatio: Double): Boolean {
            if (
                Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                !packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) ||
                !videoPlaybackActive
            ) {
                return false
            }
            val safeAspect = aspectRatio.toFloat().coerceIn(1f, 2.35f)
            runOnUiThread { enterNativePictureInPicture(safeAspect) }
            return true
        }

        @JavascriptInterface
        fun openDownloadUrl(downloadUrl: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            return try {
                runOnUiThread {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun installUpdate(downloadUrl: String, version: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            if (isUpdatingApk) return true
            pendingUpdateUrl = downloadUrl
            pendingUpdateVersion = version
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                awaitingInstallPermission = true
                dispatchUpdateEvent(
                    "permission",
                    0,
                    "Autorisez PlayOn a installer la mise a jour que vous avez demandee."
                )
                runOnUiThread {
                    try {
                        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + packageName)).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)
                    } catch (_: Exception) {
                        awaitingInstallPermission = false
                    }
                }
                return true
            }
            startInAppApkUpdate(downloadUrl, version)
            return true
        }

        @JavascriptInterface
        fun setFullscreen(enabled: Boolean) {
            runOnUiThread {
                applyBridgeFullscreen(enabled)
            }
        }

        @JavascriptInterface
        fun hasNotificationPermission(): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission(): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread {
                        try {
                            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 2042)
                        } catch (_: Exception) {}
                    }
                    return false
                }
            }
            return true
        }

        @JavascriptInterface
        fun updateDlnaNotification(jsonPayload: String): Boolean {
            return try {
                if (jsonPayload.isBlank()) return false
                val intent = Intent(this@MainActivity, DlnaForegroundService::class.java).apply {
                    action = DlnaForegroundService.ACTION_UPDATE
                    putExtra(DlnaForegroundService.EXTRA_PAYLOAD, jsonPayload)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent)
                } else {
                    startService(intent)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun clearDlnaNotification(): Boolean {
            return try {
                val intent = Intent(this@MainActivity, DlnaForegroundService::class.java).apply {
                    action = DlnaForegroundService.ACTION_CLEAR
                }
                startService(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun getActiveDlnaState(): String {
            return try {
                getSharedPreferences(DlnaForegroundService.PREFS_NAME, MODE_PRIVATE)
                    .getString(DlnaForegroundService.KEY_STATE, "") ?: ""
            } catch (_: Exception) {
                ""
            }
        }
    }

    private fun enterNativePictureInPicture(aspectRatio: Float) {
        if (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            !packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) ||
            isInPictureInPictureMode
        ) {
            return
        }
        val safeAspect = aspectRatio.coerceIn(1f, 2.35f)
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(Rational((safeAspect * 1000).toInt(), 1000))
            .build()
        try {
            enterPictureInPictureMode(params)
        } catch (_: IllegalStateException) {
            // The activity may no longer be eligible for PiP during a lifecycle transition.
        }
    }

    private fun unregisterInstallReceiver() {
        installReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        installReceiver = null
    }

    private fun isTrustedRedirectHost(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com") || host.endsWith(".github.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    private fun startInAppApkUpdate(downloadUrl: String, version: String) {
        if (isUpdatingApk) return
        isUpdatingApk = true
        dispatchUpdateEvent("downloading", 3, "Telechargement de PlayOn v" + version + " dans l'application...")

        updateExecutor.execute {
            val apkFile = File(cacheDir, "playon-update.apk")
            var conn: HttpURLConnection? = null
            try {
                if (apkFile.exists()) apkFile.delete()
                var currentUrl = downloadUrl
                var redirects = 0
                while (redirects < 6) {
                    conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 20000
                        readTimeout = 45000
                        setRequestProperty("User-Agent", "PlayOnAndroid/${RELEASE_VERSION}")
                    }
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val nextLoc = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (nextLoc.isNullOrBlank() || !isTrustedRedirectHost(nextLoc)) {
                            throw IllegalStateException("Redirection APK non autorisee")
                        }
                        currentUrl = nextLoc
                        redirects++
                        continue
                    }
                    if (code !in 200..299) {
                        throw IllegalStateException("Erreur HTTP " + code)
                    }
                    break
                }
                val activeConn = conn ?: throw IllegalStateException("Connexion APK impossible")
                val totalBytes = activeConn.contentLengthLong
                var downloaded = 0L
                var lastPct = -1
                activeConn.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        val buffer = ByteArray(16384)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            if (totalBytes > 0) {
                                val pct = ((downloaded * 85) / totalBytes).toInt().coerceIn(5, 85)
                                if (pct >= lastPct + 5) {
                                    lastPct = pct
                                    dispatchUpdateEvent("downloading", pct, "Telechargement v" + version + " : " + ((downloaded * 100) / totalBytes) + "%...")
                                }
                            }
                        }
                    }
                }
                if (!apkFile.exists() || apkFile.length() < 200000L) {
                    throw IllegalStateException("APK telecharge incomplet")
                }
                FileInputStream(apkFile).use { fis ->
                    val b0 = fis.read()
                    val b1 = fis.read()
                    if (b0 != 0x50 || b1 != 0x4B) {
                        throw IllegalStateException("Le fichier telecharge n'est pas un APK valide")
                    }
                }

                dispatchUpdateEvent("installing", 90, "Installation directe de PlayOn v" + version + "...")
                val installer = packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_OTHER)
                }
                val sessionId = installer.createSession(params)
                val session = installer.openSession(sessionId)

                val installAction = packageName + ".INSTALL_COMPLETE"
                unregisterInstallReceiver()
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(context: Context?, intent: Intent?) {
                        val status = intent?.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                            ?: PackageInstaller.STATUS_FAILURE
                        when (status) {
                            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                                @Suppress("DEPRECATION")
                                val confirmIntent = intent?.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                                if (confirmIntent != null) {
                                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    startActivity(confirmIntent)
                                    dispatchUpdateEvent("installing", 95, "Finalisation de l'installation de PlayOn v" + version + "...")
                                } else {
                                    isUpdatingApk = false
                                    dispatchUpdateEvent("error", 0, "Confirmation systeme indisponible.")
                                }
                            }
                            PackageInstaller.STATUS_SUCCESS -> {
                                isUpdatingApk = false
                                try { apkFile.delete() } catch (_: Exception) {}
                                unregisterInstallReceiver()
                                dispatchUpdateEvent("installed", 100, "PlayOn v" + version + " installe avec succes !")
                            }
                            else -> {
                                isUpdatingApk = false
                                val errMsg = intent?.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Installation refusee"
                                try { apkFile.delete() } catch (_: Exception) {}
                                unregisterInstallReceiver()
                                dispatchUpdateEvent("error", 0, "Echec installation v" + version + " : " + errMsg)
                            }
                        }
                    }
                }
                installReceiver = receiver
                val filter = IntentFilter(installAction)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    @Suppress("DEPRECATION")
                    registerReceiver(receiver, filter)
                }

                FileInputStream(apkFile).use { fis ->
                    session.openWrite("playon_update", 0, apkFile.length()).use { out ->
                        fis.copyTo(out)
                        session.fsync(out)
                    }
                }
                val callbackIntent = Intent(installAction).setPackage(packageName)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
                val pi = PendingIntent.getBroadcast(this@MainActivity, sessionId, callbackIntent, flags)
                session.commit(pi.intentSender)
                session.close()
            } catch (ex: Exception) {
                isUpdatingApk = false
                try { apkFile.delete() } catch (_: Exception) {}
                dispatchUpdateEvent("error", 0, "Echec M.A.J (" + (ex.message ?: "erreur reseau") + ")")
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }
    }

    private fun applyBridgeFullscreen(enabled: Boolean) {
        isBridgeFullscreen = enabled
        if (enabled) {
            root.setPadding(0, 0, 0, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.setDecorFitsSystemWindows(false)
                window.insetsController?.let { ctrl ->
                    ctrl.hide(WindowInsets.Type.systemBars())
                    ctrl.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                }
            } else {
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = (
                    View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                )
            }
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.setDecorFitsSystemWindows(false)
                window.insetsController?.show(WindowInsets.Type.systemBars())
            } else {
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
            }
            ensureLightStatusIcons()
            root.requestApplyInsets()
        }
    }

    private fun dispatchUpdateEvent(status: String, progress: Int, message: String) {
        val safeMsg = message.replace("\\\\", "\\\\\\\\").replace("'", "\\\\'").replace("\\r", " ").replace("\\n", " ")
        val js = "window.dispatchEvent(new CustomEvent('playon-native-update-progress',{detail:{status:'" + status + "',progress:" + progress + ",message:'" + safeMsg + "'}}));"
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun ensureLightStatusIcons() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.insetsController?.setSystemBarsAppearance(
                0,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            var flags = window.decorView.systemUiVisibility
            @Suppress("DEPRECATION")
            flags = flags and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = flags
        }
    }

    private fun handleBackAction() {
        if (::nativePlayerContainer.isInitialized && nativePlayerContainer.visibility == View.VISIBLE) {
            stopNativeExoPlayer("user")
            return
        }
        if (customView != null) {
            webView.webChromeClient?.onHideCustomView()
            return
        }
        if (webView.visibility == View.VISIBLE) {
            webView.evaluateJavascript(
                "(function(){try{return Boolean(window.__playonCloseActivePlayer && window.__playonCloseActivePlayer());}catch(e){return false;}})()"
            ) { result ->
                if (result == "true") {
                    if (isBridgeFullscreen) applyBridgeFullscreen(false)
                } else if (isBridgeFullscreen) {
                    applyBridgeFullscreen(false)
                    webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-native-fullscreen-exit'));", null)
                } else if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
            return
        }
        if (reconnectLayout.visibility == View.VISIBLE) {
            showServerSetup()
            return
        }
        finish()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        handleBackAction()
    }
}
`;

      const buildGradle = `plugins {
    id("com.android.application")
}

android {
    namespace = "org.playon.client"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.playon.client"
        minSdk = 24
        targetSdk = 35
        versionCode = ${RELEASE_VERSION_CODE}
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isDebuggable = false
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-exoplayer-hls:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
}
`;

      const githubWorkflow = `name: Build PlayOn Android Release APK
on:
  workflow_dispatch:
  push:
    tags:
      - 'v*'
jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-35 build-tools;35.0.0'
      - uses: gradle/actions/setup-gradle@v6
        with:
          gradle-version: 'current'
      - name: Build Release APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: PlayOn-v${RELEASE_VERSION}-Android.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const buildScript = `#!/usr/bin/env bash
set -e
gradle assembleRelease || ./gradlew assembleRelease
echo "APK pret : app/build/outputs/apk/release/app-release-unsigned.apk"
`;

      const winInstallPs1 = `# PlayOn Android Mobile v${RELEASE_VERSION} — Compilation & Installation USB ADB (Windows)
$ErrorActionPreference = "Stop"
Write-Host "=== PlayOn Android Release v${RELEASE_VERSION} ===" -ForegroundColor Yellow

if (Get-Command gradle -ErrorAction SilentlyContinue) {
  gradle assembleRelease
} elseif (Test-Path ".\\gradlew.bat") {
  .\\gradlew.bat assembleRelease
} else {
  Write-Host "Astuce : poussez ce dossier sur GitHub pour generer automatiquement l'APK via .github/workflows/build-android-release.yml," -ForegroundColor Cyan
  Write-Host "ou installez l'application en 1 clic sur Android via Chrome -> 'Installer sur cet appareil' (PWA)." -ForegroundColor Cyan
  exit 0
}

$Apk = Get-ChildItem "app\\build\\outputs\\apk\\release\\*.apk" | Select-Object -First 1
if ($Apk -and (Get-Command adb -ErrorAction SilentlyContinue)) {
  adb install -r $Apk.FullName
  Write-Host "[OK] APK installe sur votre smartphone Android !" -ForegroundColor Green
}
`;

      const releaseNotes = `# PlayOn Mobile Android APK — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Android 7.0 a Android 15 (API 24–35, ARM64 / ARMv7 / x86_64)
- Compatible LAN HTTP (192.168.x.x) et HTTPS fixe (Tailscale Funnel) avec bascule automatique
- Lecture MKV via ExoPlayer natif avec transcodage de secours si le codec n'est pas pris en charge
- Coffre hors-ligne chiffre Web Crypto / IndexedDB, upload de medias et mode plein ecran materiel
- Projet Gradle complet + workflow GitHub Actions pour produire \`PlayOn-v${RELEASE_VERSION}-Android.apk\`

## Deux methodes d'installation
1. **Installation instantanee sur mobile** : ouvrez votre lien PlayOn dans Chrome (Android) et cliquez sur "Installer sur cet appareil".
2. **Compilation APK natif** : ouvrez ce projet dans Android Studio (ou lancez \`Build-And-Install-Android.ps1\` / GitHub Actions).
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/settings.gradle.kts`, content: settingsGradle },
          { name: `${root}/build.gradle.kts`, content: rootBuildGradle },
          { name: `${root}/gradle.properties`, content: gradleProperties },
          { name: `${root}/gradle/wrapper/gradle-wrapper.properties`, content: gradleWrapperProps },
          { name: `${root}/app/build.gradle.kts`, content: buildGradle },
          { name: `${root}/app/src/main/AndroidManifest.xml`, content: manifestXml },
          { name: `${root}/app/src/main/res/values/strings.xml`, content: stringsXml },
          { name: `${root}/app/src/main/res/values/styles.xml`, content: stylesXml },
          { name: `${root}/app/src/main/res/values-v35/styles.xml`, content: stylesV35Xml },
          { name: `${root}/app/src/main/res/drawable/ic_launcher_foreground.xml`, content: launcherIconXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/playon/client/MainActivity.kt`, content: mainActivityKt },
          {
            name: `${root}/app/src/main/java/org/playon/client/DlnaForegroundService.kt`,
            content: buildDlnaForegroundServiceKotlin('org.playon.client'),
          },
          {
            name: `${root}/app/src/main/java/org/playon/client/PlayOnWebBundleUpdater.kt`,
            content: buildPlayOnWebBundleUpdaterKotlin('org.playon.client'),
          },
          { name: `${root}/.github/workflows/build-android-release.yml`, content: githubWorkflow },
          { name: `${root}/build-apk.sh`, content: buildScript },
          { name: `${root}/Build-And-Install-Android.ps1`, content: winInstallPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Android-Mobile-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'firestick': {
      const root = `PlayOn-v${RELEASE_VERSION}-FireStick-TV`;
      const tvUrl = `${safePrimaryUrl}/?mode=tv`;
      const fallbackTvUrl = `${safeExternalUrl || safeLanUrl || safePrimaryUrl}/?mode=tv`;

      const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "PlayOnFireTV"
include(":app")
`;

      const rootBuildGradle = `plugins {
    id("com.android.application") version "9.1.0" apply false
}
`;

      const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
`;

      const gradleWrapperProps = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.3-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

      const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${safeServerName} TV</string>
</resources>
`;

      const colorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#000000</color>
</resources>
`;

      const stylesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="PlayOnTvTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar.Fullscreen">
        <item name="android:windowBackground">#000000</item>
        <item name="android:colorBackground">#000000</item>
    </style>
</resources>
`;

      const tvBannerXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="320dp"
    android:height="180dp"
    android:viewportWidth="320"
    android:viewportHeight="180">
    <path android:fillColor="#000000" android:pathData="M0,0h320v180h-320z" />
    <path android:pathData="M160,38v22M136,54a34,34 0,1 0,48,0" android:strokeWidth="10" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="160" android:startY="38" android:endX="160" android:endY="128" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:fillColor="#FB923C" android:pathData="M152,75L179,90L152,105Z" />
</vector>
`;

      const tvIconXml = `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#000000" android:pathData="M0,0h108v108h-108z" />
    <path android:pathData="M54,14v18M34,27a30,30 0,1 0,40,0" android:strokeWidth="9" android:strokeLineCap="round" android:fillColor="#00000000">
        <aapt:attr name="android:strokeColor">
            <gradient android:startX="54" android:startY="14" android:endX="54" android:endY="90" android:type="linear">
                <item android:offset="0" android:color="#FDE047" />
                <item android:offset="0.55" android:color="#FB923C" />
                <item android:offset="1" android:color="#FB7185" />
            </gradient>
        </aapt:attr>
    </path>
    <path android:fillColor="#FB923C" android:pathData="M47,45L70,58L47,71Z" />
</vector>
`;

      const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;

      const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

      const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />

    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.software.leanback" android:required="false" />

    <application
        android:allowBackup="false"
        android:banner="@drawable/tv_banner"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:label="@string/app_name"
        android:largeHeap="true"
        android:networkSecurityConfig="@xml/network_security_config"
        android:hardwareAccelerated="true"
        android:theme="@style/PlayOnTvTheme">
        <activity
            android:name=".TvMainActivity"
            android:banner="@drawable/tv_banner"
            android:icon="@mipmap/ic_launcher"
            android:exported="true"
            android:launchMode="singleTask"
            android:configChanges="keyboard|keyboardHidden|navigation|orientation|screenLayout|screenSize|smallestScreenSize|uiMode|locale|layoutDirection|fontScale"
            android:resizeableActivity="true"
            android:screenOrientation="landscape"
            android:supportsPictureInPicture="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

      const tvActivityKt = `package org.playon.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.util.Rational
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class TvMainActivity : Activity() {
    private lateinit var webView: WebView
    private var webViewReady = false
    private lateinit var setupLayout: ScrollView
    private lateinit var reconnectLayout: ScrollView
    private lateinit var loadingLayout: LinearLayout
    private lateinit var loadingStatusLabel: TextView
    private lateinit var reconnectUrlLabel: TextView
    private lateinit var reconnectStatusLabel: TextView
    private lateinit var retryBtn: Button
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var urlInput: EditText
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private val defaultTvEndpoint = "${tvUrl}"
    private val fallbackTvEndpoint = "${fallbackTvUrl}"
    private var triedFallback = false
    private var activeServerHost: String? = null
    private var activeTargetUrl: String? = null
    private var upgradedThisLaunch = false
    private var videoPlaybackActive = false
    private var videoAspectRatio = 16f / 9f
    private val mainHandler = Handler(Looper.getMainLooper())
    private var retryRunnable: Runnable? = null
    private var bootWatchdogRunnable: Runnable? = null
    private var loadGeneration = 0
    private val updateExecutor = Executors.newSingleThreadExecutor()
    private var isUpdatingApk = false
    private var awaitingInstallPermission = false
    private var pendingUpdateUrl: String? = null
    private var pendingUpdateVersion: String = ""
    private var installReceiver: BroadcastReceiver? = null
    private var lastBackExitMs = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                OnBackInvokedCallback { handleTvBackAction() }
            )
        }

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#000000"))
        val fullParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        setupLayout = buildTvSetupView()
        reconnectLayout = buildTvReconnectView()
        reconnectLayout.visibility = View.GONE
        loadingLayout = buildTvLoadingView()
        loadingLayout.visibility = View.GONE
        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }

        try {
            webView = WebView(this).apply {
                setBackgroundColor(Color.parseColor("#000000"))
                overScrollMode = View.OVER_SCROLL_NEVER
                isVerticalScrollBarEnabled = false
                isHorizontalScrollBarEnabled = false
                isFocusable = true
                isFocusableInTouchMode = true
            }
            webViewReady = true
            root.addView(webView, fullParams)
        } catch (_: Throwable) {
            webViewReady = false
        }

        root.addView(setupLayout, fullParams)
        root.addView(loadingLayout, fullParams)
        root.addView(reconnectLayout, fullParams)
        root.addView(fullscreenContainer, fullParams)
        setContentView(root)

        val prefs = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
        if (!webViewReady) {
            loadingLayout.visibility = View.GONE
            reconnectLayout.visibility = View.GONE
            setupLayout.visibility = View.VISIBLE
            urlInput.post { urlInput.requestFocus() }
            return
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        val cachedVerCode = prefs.getInt("last_version_code", 0)
        upgradedThisLaunch = cachedVerCode != ${RELEASE_VERSION_CODE}
        if (upgradedThisLaunch) {
            webView.clearCache(true)
            webView.clearHistory()
            prefs.edit().putInt("last_version_code", ${RELEASE_VERSION_CODE}).apply()
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = false
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = false
            }
            @Suppress("DEPRECATION")
            setRenderPriority(WebSettings.RenderPriority.HIGH)
            cacheMode = if (upgradedThisLaunch) WebSettings.LOAD_NO_CACHE else WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString PlayOnFireTV/${RELEASE_VERSION}"
        }
        webView.addJavascriptInterface(PlayOnNativeBridge(), "PlayOnNative")
        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap? {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.BLACK)
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.removeAllViews()
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                webView.visibility = View.GONE
                fullscreenContainer.visibility = View.VISIBLE
            }

            override fun onHideCustomView() {
                if (customView == null) return
                fullscreenContainer.removeAllViews()
                fullscreenContainer.visibility = View.GONE
                webView.visibility = View.VISIBLE
                customView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase()
                if (activeServerHost == null || originHost != activeServerHost) {
                    runOnUiThread { request.deny() }
                    return
                }
                val allowed = request.resources.filter {
                    it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID ||
                    it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                }.toTypedArray()
                runOnUiThread {
                    if (allowed.isNotEmpty()) request.grant(allowed) else request.deny()
                }
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (reconnectLayout.visibility != View.VISIBLE && setupLayout.visibility != View.VISIBLE) {
                    loadingStatusLabel.text = "Chargement de PlayOn TV..."
                    loadingLayout.visibility = View.VISIBLE
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme != "http" && scheme != "https") return true
                val host = uri.host?.lowercase() ?: ""
                val isServerHost = activeServerHost != null && host == activeServerHost
                val isDirectAsset = uri.path?.lowercase()?.let {
                    it.endsWith(".apk") || it.endsWith(".exe") || it.endsWith(".zip")
                } ?: false
                if (isDirectAsset || (!isServerHost && host.isNotEmpty() && host != "localhost" && host != "127.0.0.1")) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    } catch (_: Exception) {}
                    return true
                }
                val path = uri.path ?: "/"
                val isAppPage = !path.startsWith("/api/") && !path.contains(".")
                if (isServerHost && isAppPage && uri.getQueryParameter("mode") != "tv") {
                    view?.loadUrl(ensureTvModeUrl(uri.toString()))
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                val loadedHost = try { Uri.parse(url ?: "").host?.lowercase() } catch (_: Exception) { null }
                if (activeServerHost != null && loadedHost == activeServerHost && reconnectLayout.visibility != View.VISIBLE && setupLayout.visibility != View.VISIBLE) {
                    getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).edit().putBoolean("server_verified", true).apply()
                    if (upgradedThisLaunch) {
                        upgradedThisLaunch = false
                        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
                    }
                    verifyWebAppBooted(loadGeneration, 0)
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.errorCode ?: 0 else 0
                    if (code == WebViewClient.ERROR_UNSUPPORTED_SCHEME) return
                    val desc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.description?.toString() ?: "" else ""
                    handleTvMainFrameLoadFailure(desc)
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 500) {
                    handleTvMainFrameLoadFailure("HTTP " + errorResponse?.statusCode)
                }
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?
            ) {
                handler?.cancel()
                val reqHost = try { Uri.parse(error?.url ?: activeTargetUrl ?: "").host } catch (_: Exception) { null }
                val targetHost = activeServerHost
                if (reqHost == null || targetHost == null || reqHost.equals(targetHost, ignoreCase = true)) {
                    handleTvMainFrameLoadFailure("Certificat HTTPS non reconnu par ce Fire TV (essayez l'URL Wi-Fi http://)")
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                cancelAutoRetry()
                cancelBootWatchdog()
                webViewReady = false
                try {
                    (view?.parent as? ViewGroup)?.removeView(view)
                    view?.destroy()
                } catch (_: Exception) {}
                val prefs = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
                val now = System.currentTimeMillis()
                val lastCrash = prefs.getLong("last_renderer_crash_ms", 0L)
                val crashLoop = lastCrash > 0L && (now - lastCrash) < 15_000L
                prefs.edit().putLong("last_renderer_crash_ms", now).apply()
                if (crashLoop) {
                    runOnUiThread {
                        showTvReconnectOverlay("Le moteur WebView a redemarre plusieurs fois (memoire insuffisante)")
                    }
                    return true
                }
                val target = activeTargetUrl
                    ?: prefs.getString("tv_url", null)?.let { appendCacheVersion(it) }
                if (!target.isNullOrBlank()) {
                    runOnUiThread { recreate() }
                    return true
                }
                return super.onRenderProcessGone(view, detail)
            }
        }

        val savedTvUrl = prefs.getString("tv_url", null)
        val targetUrl = when {
            !savedTvUrl.isNullOrBlank() -> savedTvUrl
            !defaultTvEndpoint.contains("localhost") && !defaultTvEndpoint.contains("127.0.0.1") -> defaultTvEndpoint
            else -> null
        }

        if (targetUrl != null) {
            if (!savedTvUrl.isNullOrBlank() && !prefs.getBoolean("server_verified", false)) {
                prefs.edit().putBoolean("server_verified", true).apply()
            }
            setupLayout.visibility = View.GONE
            reconnectLayout.visibility = View.GONE
            webView.visibility = View.VISIBLE
            loadTvUrl(appendCacheVersion(targetUrl))
        } else {
            webView.visibility = View.GONE
            loadingLayout.visibility = View.GONE
            reconnectLayout.visibility = View.GONE
            setupLayout.visibility = View.VISIBLE
            urlInput.post { urlInput.requestFocus() }
        }
    }

    private fun ensureTvModeUrl(rawUrl: String): String {
        val clean = rawUrl.trim()
        if (clean.isEmpty()) return clean
        return try {
            val uri = Uri.parse(clean)
            if (uri.getQueryParameter("mode") == "tv") return clean
            val builder = uri.buildUpon().clearQuery()
            for (name in uri.queryParameterNames) {
                if (name != "mode") {
                    for (v in uri.getQueryParameters(name)) {
                        builder.appendQueryParameter(name, v)
                    }
                }
            }
            builder.appendQueryParameter("mode", "tv")
            builder.build().toString()
        } catch (_: Exception) {
            if (clean.contains("mode=tv")) clean else clean + (if (clean.contains("?")) "&" else "?") + "mode=tv"
        }
    }

    private fun appendCacheVersion(rawUrl: String): String {
        val clean = ensureTvModeUrl(rawUrl)
        val sep = if (clean.contains("?")) "&" else "?"
        return clean + sep + "_po_v=${RELEASE_VERSION_CODE}"
    }

    private fun normalizeTvServerBase(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return ""
        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            return trimmed
        }
        val lower = trimmed.lowercase()
        val isLocal = lower.startsWith("192.168.") ||
            lower.startsWith("10.") ||
            lower.startsWith("172.") ||
            lower.startsWith("100.") ||
            lower.startsWith("localhost") ||
            lower.startsWith("127.") ||
            lower.contains(":3000")
        return (if (isLocal) "http://" else "https://") + trimmed
    }

    private fun loadTvUrl(url: String) {
        if (!webViewReady) return
        cancelAutoRetry()
        cancelBootWatchdog()
        loadGeneration += 1
        val gen = loadGeneration
        activeTargetUrl = url
        activeServerHost = try { Uri.parse(url).host?.lowercase() } catch (_: Exception) { null }
        loadingStatusLabel.text = "Connexion a PlayOn TV..."
        loadingLayout.visibility = View.VISIBLE
        webView.visibility = View.VISIBLE
        val watchdog = Runnable {
            if (gen == loadGeneration && loadingLayout.visibility == View.VISIBLE && reconnectLayout.visibility != View.VISIBLE && setupLayout.visibility != View.VISIBLE) {
                showTvReconnectOverlay("Delai de chargement depasse sur WebView")
            }
        }
        bootWatchdogRunnable = watchdog
        mainHandler.postDelayed(watchdog, 14000L)
        webView.loadUrl(url)
    }

    private fun verifyWebAppBooted(gen: Int, attempt: Int) {
        if (!webViewReady || gen != loadGeneration) return
        webView.evaluateJavascript(
            "(function(){try{return Boolean(window.__playonBooted || (document.getElementById('root') && document.getElementById('root').children.length > 0 && document.body && document.body.innerText.trim().length > 0));}catch(e){return false;}})()"
        ) { result ->
            if (gen != loadGeneration) return@evaluateJavascript
            if (result == "true") {
                cancelBootWatchdog()
                loadingLayout.visibility = View.GONE
                webView.requestFocus()
            } else if (attempt < 16) {
                mainHandler.postDelayed({ verifyWebAppBooted(gen, attempt + 1) }, 500L)
            } else {
                cancelBootWatchdog()
                showTvReconnectOverlay("L'interface Web ne repond pas sur ce Fire TV")
            }
        }
    }

    private fun cancelAutoRetry() {
        retryRunnable?.let { mainHandler.removeCallbacks(it) }
        retryRunnable = null
    }

    private fun cancelBootWatchdog() {
        bootWatchdogRunnable?.let { mainHandler.removeCallbacks(it) }
        bootWatchdogRunnable = null
    }

    private fun handleTvMainFrameLoadFailure(reason: String) {
        cancelBootWatchdog()
        val savedPrefs = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
        val savedVerified = savedPrefs.getBoolean("server_verified", false) || !savedPrefs.getString("tv_url", null).isNullOrBlank()
        if (!triedFallback && fallbackTvEndpoint != defaultTvEndpoint && !fallbackTvEndpoint.contains("localhost")) {
            triedFallback = true
            runOnUiThread { loadTvUrl(appendCacheVersion(fallbackTvEndpoint)) }
        } else if (savedVerified && !activeTargetUrl.isNullOrBlank()) {
            runOnUiThread { showTvReconnectOverlay(reason) }
        } else {
            runOnUiThread {
                cancelAutoRetry()
                loadingLayout.visibility = View.GONE
                reconnectLayout.visibility = View.GONE
                webView.visibility = View.GONE
                setupLayout.visibility = View.VISIBLE
                urlInput.requestFocus()
            }
        }
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (awaitingInstallPermission) {
            awaitingInstallPermission = false
            val url = pendingUpdateUrl
            val ver = pendingUpdateVersion
            if (!url.isNullOrBlank()) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
                    startInAppTvApkUpdate(url, ver)
                } else {
                    isUpdatingApk = false
                    dispatchUpdateEvent("error", 0, "Autorisation requise pour installer PlayOn TV v" + ver + ".")
                }
            }
        }
        if (webViewReady && webView.visibility == View.VISIBLE && loadingLayout.visibility != View.VISIBLE && reconnectLayout.visibility != View.VISIBLE && setupLayout.visibility != View.VISIBLE) {
            webView.requestFocus()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && webViewReady && webView.visibility == View.VISIBLE && loadingLayout.visibility != View.VISIBLE && reconnectLayout.visibility != View.VISIBLE && setupLayout.visibility != View.VISIBLE) {
            webView.requestFocus()
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (videoPlaybackActive) enterNativePictureInPicture(videoAspectRatio)
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (webViewReady) {
            val js =
                "window.dispatchEvent(new CustomEvent('playon-native-pip-changed',{detail:{active:" +
                    isInPictureInPictureMode +
                    "}}));"
            webView.evaluateJavascript(js, null)
        }
    }

    override fun onDestroy() {
        cancelAutoRetry()
        cancelBootWatchdog()
        unregisterInstallReceiver()
        updateExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildTvLoadingView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(48), dp(32), dp(48), dp(32))
        }
        val title = TextView(this).apply {
            text = "PlayOn TV"
            textSize = 26f
            setTextColor(Color.parseColor("#FB923C"))
            setPadding(0, 0, 0, dp(14))
        }
        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
            setPadding(0, 0, 0, dp(14))
        }
        loadingStatusLabel = TextView(this).apply {
            text = "Chargement de PlayOn TV..."
            textSize = 15f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(22))
        }
        val changeBtn = Button(this).apply {
            text = "Modifier l'adresse du serveur"
            isFocusable = true
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(24), dp(12), dp(24), dp(12))
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#263147" else "#171C28"))
            }
            setOnClickListener {
                cancelAutoRetry()
                cancelBootWatchdog()
                loadingLayout.visibility = View.GONE
                reconnectLayout.visibility = View.GONE
                if (webViewReady) webView.visibility = View.GONE
                setupLayout.visibility = View.VISIBLE
                urlInput.requestFocus()
            }
        }
        layout.addView(title)
        layout.addView(spinner)
        layout.addView(loadingStatusLabel)
        layout.addView(changeBtn)
        return layout
    }

    private fun buildTvReconnectView(): ScrollView {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#090B10"))
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(48), dp(32), dp(48), dp(32))
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(28), dp(24), dp(28), dp(24))
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(96), dp(620)).coerceAtLeast(dp(280)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val title = TextView(this).apply {
            text = "Connexion au serveur PlayOn TV..."
            textSize = 22f
            setTextColor(Color.parseColor("#FB923C"))
            setPadding(0, 0, 0, dp(8))
        }
        reconnectUrlLabel = TextView(this).apply {
            text = ""
            textSize = 14f
            setTextColor(Color.parseColor("#FDBA74"))
            setPadding(0, 0, 0, dp(8))
        }
        reconnectStatusLabel = TextView(this).apply {
            text = "Reconnexion automatique en cours..."
            textSize = 14f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(20))
        }
        retryBtn = Button(this).apply {
            text = "Reessayer maintenant"
            isFocusable = true
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(24), dp(14), dp(24), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#FDE047" else "#FB923C"))
            }
            setOnClickListener {
                val target = activeTargetUrl
                    ?: getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).getString("tv_url", null)?.let { appendCacheVersion(it) }
                if (!target.isNullOrBlank()) {
                    reconnectLayout.visibility = View.GONE
                    setupLayout.visibility = View.GONE
                    loadTvUrl(target)
                }
            }
        }
        val silkBtn = Button(this).apply {
            text = "Ouvrir dans Amazon Silk (navigateur TV)"
            isFocusable = true
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(24), dp(12), dp(24), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#263147" else "#171C28"))
            }
            setOnClickListener {
                val target = activeTargetUrl
                    ?: getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).getString("tv_url", null)
                if (!target.isNullOrBlank()) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    } catch (_: Exception) {}
                }
            }
        }
        val editBtn = Button(this).apply {
            text = "Modifier l'adresse du serveur"
            isFocusable = true
            setTextColor(Color.parseColor("#F4F5F7"))
            setBackgroundColor(Color.parseColor("#171C28"))
            setPadding(dp(24), dp(12), dp(24), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#263147" else "#171C28"))
            }
            setOnClickListener {
                cancelAutoRetry()
                cancelBootWatchdog()
                loadingLayout.visibility = View.GONE
                reconnectLayout.visibility = View.GONE
                if (webViewReady) webView.visibility = View.GONE
                setupLayout.visibility = View.VISIBLE
                urlInput.requestFocus()
            }
        }
        card.addView(title)
        card.addView(reconnectUrlLabel)
        card.addView(reconnectStatusLabel)
        card.addView(retryBtn)
        card.addView(silkBtn)
        card.addView(editBtn)
        layout.addView(card)
        scroll.addView(layout)
        return scroll
    }

    private fun showTvReconnectOverlay(reason: String) {
        val current = getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).getString("tv_url", "") ?: ""
        reconnectUrlLabel.text = if (current.isNotBlank()) current else (activeTargetUrl ?: "")
        reconnectStatusLabel.text = if (reason.isNotBlank()) {
            "Serveur temporairement injoignable (" + reason + "). Nouvelle tentative automatique..."
        } else {
            "Serveur temporairement injoignable. Nouvelle tentative automatique..."
        }
        loadingLayout.visibility = View.GONE
        if (webViewReady) webView.visibility = View.GONE
        setupLayout.visibility = View.GONE
        reconnectLayout.visibility = View.VISIBLE
        retryBtn.requestFocus()
        cancelAutoRetry()
        val runnable = Runnable {
            if (reconnectLayout.visibility == View.VISIBLE) {
                val target = activeTargetUrl
                    ?: if (current.isNotBlank()) appendCacheVersion(current) else null
                if (!target.isNullOrBlank()) {
                    if (!webViewReady) {
                        recreate()
                        return@Runnable
                    }
                    reconnectLayout.visibility = View.GONE
                    loadTvUrl(target)
                }
            }
        }
        retryRunnable = runnable
        mainHandler.postDelayed(runnable, 5000L)
    }

    private fun buildTvSetupView(): ScrollView {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#090B10"))
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#090B10"))
            setPadding(dp(48), dp(32), dp(48), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                minOf(resources.displayMetrics.widthPixels - dp(96), dp(620)).coerceAtLeast(dp(280)),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val title = TextView(this).apply {
            text = "PlayOn Fire TV / Android TV v${RELEASE_VERSION}"
            textSize = 24f
            setTextColor(Color.parseColor("#F4F5F7"))
            setPadding(0, 0, 0, dp(10))
        }

        val subtitle = TextView(this).apply {
            text = "Entrez l'adresse de votre serveur (Tailscale HTTPS ou Wi-Fi http://IP:3000) :"
            textSize = 15f
            setTextColor(Color.parseColor("#9AA3B2"))
            setPadding(0, 0, 0, dp(20))
        }

        lateinit var connectBtn: Button
        urlInput = EditText(this).apply {
            hint = "https://mon-pc.tailxxxx.ts.net ou http://192.168.1.50:3000"
            setText(getSharedPreferences("playon_tv_prefs", MODE_PRIVATE).getString("server_base", "") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_DONE
            isSingleLine = true
            isFocusable = true
            setTextColor(Color.parseColor("#F4F5F7"))
            setHintTextColor(Color.parseColor("#6B7280"))
            setBackgroundColor(Color.parseColor("#11151E"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(18)
            }
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#1A2233" else "#11151E"))
            }
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_DONE) {
                    connectBtn.performClick()
                    true
                } else {
                    false
                }
            }
        }

        connectBtn = Button(this).apply {
            text = "Lancer Mode TV"
            isFocusable = true
            setTextColor(Color.parseColor("#090B10"))
            setBackgroundColor(Color.parseColor("#FB923C"))
            setPadding(dp(24), dp(14), dp(24), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnFocusChangeListener { v, hasFocus ->
                v.setBackgroundColor(Color.parseColor(if (hasFocus) "#FDE047" else "#FB923C"))
            }
            setOnClickListener {
                val base = normalizeTvServerBase(urlInput.text.toString())
                if (base.startsWith("http://") || base.startsWith("https://")) {
                    urlInput.setText(base)
                    val fullTvUrl = base + "/?mode=tv"
                    getSharedPreferences("playon_tv_prefs", MODE_PRIVATE)
                        .edit()
                        .putString("server_base", base)
                        .putString("tv_url", fullTvUrl)
                        .putBoolean("server_verified", true)
                        .apply()
                    setupLayout.visibility = View.GONE
                    reconnectLayout.visibility = View.GONE
                    if (webViewReady) {
                        loadTvUrl(appendCacheVersion(fullTvUrl))
                    } else {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fullTvUrl)).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            })
                        } catch (_: Exception) {}
                    }
                } else {
                    urlInput.error = "Adresse http:// ou https:// requise"
                }
            }
        }

        card.addView(title)
        card.addView(subtitle)
        card.addView(urlInput)
        card.addView(connectBtn)
        layout.addView(card)
        scroll.addView(layout)
        return scroll
    }

    private fun isTrustedDownloadUrl(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    inner class PlayOnNativeBridge {
        @JavascriptInterface
        fun isSupported(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = "${RELEASE_VERSION}"

        @JavascriptInterface
        fun getPlatform(): String = "firetv"

        @JavascriptInterface
        fun setVideoPlaybackActive(active: Boolean, aspectRatio: Double) {
            runOnUiThread {
                videoPlaybackActive = active
                videoAspectRatio = aspectRatio.toFloat().coerceIn(1f, 2.35f)
            }
        }

        @JavascriptInterface
        fun enterPictureInPicture(aspectRatio: Double): Boolean {
            if (
                Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                !packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) ||
                !videoPlaybackActive
            ) {
                return false
            }
            val safeAspect = aspectRatio.toFloat().coerceIn(1f, 2.35f)
            runOnUiThread { enterNativePictureInPicture(safeAspect) }
            return true
        }

        @JavascriptInterface
        fun openDownloadUrl(downloadUrl: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            return try {
                runOnUiThread {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun installUpdate(downloadUrl: String, version: String): Boolean {
            if (!isTrustedDownloadUrl(downloadUrl)) return false
            if (isUpdatingApk) return true
            pendingUpdateUrl = downloadUrl
            pendingUpdateVersion = version
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                awaitingInstallPermission = true
                dispatchUpdateEvent(
                    "permission",
                    0,
                    "Autorisez PlayOn TV a installer la mise a jour que vous avez demandee."
                )
                runOnUiThread {
                    try {
                        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + packageName)).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(intent)
                    } catch (_: Exception) {
                        awaitingInstallPermission = false
                    }
                }
                return true
            }
            startInAppTvApkUpdate(downloadUrl, version)
            return true
        }

        @JavascriptInterface
        fun setFullscreen(enabled: Boolean) {
            // Fire TV is already fullscreen
        }
    }

    private fun enterNativePictureInPicture(aspectRatio: Float) {
        if (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            !packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) ||
            isInPictureInPictureMode
        ) {
            return
        }
        val safeAspect = aspectRatio.coerceIn(1f, 2.35f)
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(Rational((safeAspect * 1000).toInt(), 1000))
            .build()
        try {
            enterPictureInPictureMode(params)
        } catch (_: IllegalStateException) {
            // The activity may no longer be eligible for PiP during a lifecycle transition.
        }
    }

    private fun unregisterInstallReceiver() {
        installReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Exception) {}
        }
        installReceiver = null
    }

    private fun isTrustedRedirectHost(url: String): Boolean {
        val uri = try { Uri.parse(url) } catch (_: Exception) { return false }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (scheme == "https" && (host == "github.com" || host.endsWith(".githubusercontent.com") || host.endsWith(".github.com"))) {
            return true
        }
        return (scheme == "http" || scheme == "https") && activeServerHost != null && host == activeServerHost
    }

    private fun startInAppTvApkUpdate(downloadUrl: String, version: String) {
        if (isUpdatingApk) return
        isUpdatingApk = true
        dispatchUpdateEvent("downloading", 3, "Telechargement de PlayOn TV v" + version + " dans l'application...")

        updateExecutor.execute {
            val apkFile = File(cacheDir, "playon-tv-update.apk")
            var conn: HttpURLConnection? = null
            try {
                if (apkFile.exists()) apkFile.delete()
                var currentUrl = downloadUrl
                var redirects = 0
                while (redirects < 6) {
                    conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = false
                        connectTimeout = 20000
                        readTimeout = 45000
                        setRequestProperty("User-Agent", "PlayOnFireTV/${RELEASE_VERSION}")
                    }
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val nextLoc = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (nextLoc.isNullOrBlank() || !isTrustedRedirectHost(nextLoc)) {
                            throw IllegalStateException("Redirection APK TV non autorisee")
                        }
                        currentUrl = nextLoc
                        redirects++
                        continue
                    }
                    if (code !in 200..299) {
                        throw IllegalStateException("Erreur HTTP " + code)
                    }
                    break
                }
                val activeConn = conn ?: throw IllegalStateException("Connexion APK impossible")
                val totalBytes = activeConn.contentLengthLong
                var downloaded = 0L
                var lastPct = -1
                activeConn.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        val buffer = ByteArray(16384)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            if (totalBytes > 0) {
                                val pct = ((downloaded * 85) / totalBytes).toInt().coerceIn(5, 85)
                                if (pct >= lastPct + 5) {
                                    lastPct = pct
                                    dispatchUpdateEvent("downloading", pct, "Telechargement TV v" + version + " : " + ((downloaded * 100) / totalBytes) + "%...")
                                }
                            }
                        }
                    }
                }
                if (!apkFile.exists() || apkFile.length() < 200000L) {
                    throw IllegalStateException("APK TV telecharge incomplet")
                }
                FileInputStream(apkFile).use { fis ->
                    val b0 = fis.read()
                    val b1 = fis.read()
                    if (b0 != 0x50 || b1 != 0x4B) {
                        throw IllegalStateException("Le fichier telecharge n'est pas un APK TV valide")
                    }
                }

                dispatchUpdateEvent("installing", 90, "Installation directe de PlayOn TV v" + version + "...")
                val installer = packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_OTHER)
                }
                val sessionId = installer.createSession(params)
                val session = installer.openSession(sessionId)

                val installAction = packageName + ".INSTALL_COMPLETE"
                unregisterInstallReceiver()
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(context: Context?, intent: Intent?) {
                        val status = intent?.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                            ?: PackageInstaller.STATUS_FAILURE
                        when (status) {
                            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                                @Suppress("DEPRECATION")
                                val confirmIntent = intent?.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                                if (confirmIntent != null) {
                                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    startActivity(confirmIntent)
                                    dispatchUpdateEvent("installing", 95, "Finalisation de l'installation PlayOn TV v" + version + "...")
                                } else {
                                    isUpdatingApk = false
                                    dispatchUpdateEvent("error", 0, "Confirmation Fire TV indisponible.")
                                }
                            }
                            PackageInstaller.STATUS_SUCCESS -> {
                                isUpdatingApk = false
                                try { apkFile.delete() } catch (_: Exception) {}
                                unregisterInstallReceiver()
                                dispatchUpdateEvent("installed", 100, "PlayOn TV v" + version + " installe avec succes !")
                            }
                            else -> {
                                isUpdatingApk = false
                                val errMsg = intent?.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Installation refusee"
                                try { apkFile.delete() } catch (_: Exception) {}
                                unregisterInstallReceiver()
                                dispatchUpdateEvent("error", 0, "Echec installation TV v" + version + " : " + errMsg)
                            }
                        }
                    }
                }
                installReceiver = receiver
                val filter = IntentFilter(installAction)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    @Suppress("DEPRECATION")
                    registerReceiver(receiver, filter)
                }

                FileInputStream(apkFile).use { fis ->
                    session.openWrite("playon_tv_update", 0, apkFile.length()).use { out ->
                        fis.copyTo(out)
                        session.fsync(out)
                    }
                }
                val callbackIntent = Intent(installAction).setPackage(packageName)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
                val pi = PendingIntent.getBroadcast(this@TvMainActivity, sessionId, callbackIntent, flags)
                session.commit(pi.intentSender)
                session.close()
            } catch (ex: Exception) {
                isUpdatingApk = false
                try { apkFile.delete() } catch (_: Exception) {}
                dispatchUpdateEvent("error", 0, "Echec M.A.J TV (" + (ex.message ?: "erreur reseau") + ")")
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }
    }

    private fun dispatchUpdateEvent(status: String, progress: Int, message: String) {
        if (!webViewReady) return
        val safeMsg = message.replace("\\\\", "\\\\\\\\").replace("'", "\\\\'").replace("\\r", " ").replace("\\n", " ")
        val js = "window.dispatchEvent(new CustomEvent('playon-native-update-progress',{detail:{status:'" + status + "',progress:" + progress + ",message:'" + safeMsg + "'}}));"
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun handleTvBackAction() {
        if (customView != null && webViewReady) {
            webView.webChromeClient?.onHideCustomView()
            return
        }
        if (loadingLayout.visibility == View.VISIBLE || reconnectLayout.visibility == View.VISIBLE) {
            cancelAutoRetry()
            cancelBootWatchdog()
            loadingLayout.visibility = View.GONE
            reconnectLayout.visibility = View.GONE
            if (webViewReady) webView.visibility = View.GONE
            setupLayout.visibility = View.VISIBLE
            urlInput.requestFocus()
            return
        }
        if (webViewReady && webView.visibility == View.VISIBLE) {
            webView.evaluateJavascript(
                "(function(){try{return Boolean(window.__playonCloseActivePlayer && window.__playonCloseActivePlayer());}catch(e){return false;}})()"
            ) { result ->
                if (result == "true") {
                    lastBackExitMs = 0L
                } else if (webView.canGoBack()) {
                    lastBackExitMs = 0L
                    webView.goBack()
                } else {
                    val now = System.currentTimeMillis()
                    if (now - lastBackExitMs < 2000L) {
                        finish()
                    } else {
                        lastBackExitMs = now
                        Toast.makeText(
                            this,
                            "Appuyez encore sur Retour pour quitter",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
            return
        }
        val now = System.currentTimeMillis()
        if (now - lastBackExitMs < 2000L) {
            finish()
        } else {
            lastBackExitMs = now
            Toast.makeText(this, "Appuyez encore sur Retour pour quitter", Toast.LENGTH_SHORT).show()
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_BACK -> {
                    handleTvBackAction()
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-toggle'))", null)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown', {key:'MediaPlay'}))", null)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown', {key:'MediaPause'}))", null)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_STOP -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown', {key:'MediaStop'}))", null)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-seek', {detail: 15}))", null)
                        return true
                    }
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    if (webViewReady && webView.visibility == View.VISIBLE) {
                        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('playon-tv-seek', {detail: -15}))", null)
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }
}
`;

      const buildGradle = `plugins {
    id("com.android.application")
}

android {
    namespace = "org.playon.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "org.playon.tv"
        minSdk = 24
        targetSdk = 35
        versionCode = ${RELEASE_VERSION_CODE}
        versionName = "${RELEASE_VERSION}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isDebuggable = false
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
`;

      const githubWorkflow = `name: Build PlayOn Fire TV Release APK
on:
  workflow_dispatch:
  push:
    tags:
      - 'v*'
jobs:
  build-firetv-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: '17'
      - uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-35 build-tools;35.0.0'
      - uses: gradle/actions/setup-gradle@v6
        with:
          gradle-version: 'current'
      - name: Build Fire TV APK
        run: gradle assembleRelease
      - uses: actions/upload-artifact@v7
        with:
          name: PlayOn-v${RELEASE_VERSION}-FireTV.apk
          path: app/build/outputs/apk/release/*.apk
`;

      const adbSh = `#!/usr/bin/env bash
set -e
FIRESTICK_IP="\${1:-192.168.1.50}"
APK_PATH="\${2:-./app/build/outputs/apk/release/app-release-unsigned.apk}"
adb connect "$FIRESTICK_IP:5555"
adb install -r "$APK_PATH"
adb shell monkey -p org.playon.tv -c android.intent.category.LEANBACK_LAUNCHER 1
`;

      const adbWinPs1 = `# PlayOn Fire TV Stick v${RELEASE_VERSION} — Sideload Sans Fil depuis Windows
$ErrorActionPreference = "Stop"
$FireStickIp = Read-Host "Entrez l'IP de votre Amazon Fire TV Stick (ex: 192.168.1.50)"
$ApkPath = Read-Host "Chemin vers PlayOn-FireTV.apk (laissez vide pour app/build/outputs/apk/release/*.apk)"
if (-not $ApkPath) {
  $Found = Get-ChildItem "app\\build\\outputs\\apk\\release\\*.apk" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($Found) { $ApkPath = $Found.FullName }
}

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {
  Write-Host "Telechargement automatique d'Android Platform Tools (adb.exe)..." -ForegroundColor Cyan
  $ToolsZip = Join-Path $PSScriptRoot "platform-tools.zip"
  $ToolsDir = Join-Path $PSScriptRoot "platform-tools"
  Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $ToolsZip
  Expand-Archive $ToolsZip -DestinationPath $PSScriptRoot -Force
  $env:PATH = "$ToolsDir;$env:PATH"
}

adb connect "$FireStickIp:5555"
if ($ApkPath -and (Test-Path $ApkPath)) {
  adb install -r $ApkPath
  adb shell monkey -p org.playon.tv -c android.intent.category.LEANBACK_LAUNCHER 1
  Write-Host "[OK] PlayOn TV installe et lance sur votre Firestick !" -ForegroundColor Green
} else {
  Write-Host "Ouverture directe de PlayOn TV dans Amazon Silk sur votre Firestick..." -ForegroundColor Cyan
  adb shell am start -a android.intent.action.VIEW -d "${tvUrl}"
}
`;

      const releaseNotes = `# PlayOn Amazon Fire TV Stick & Android TV — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Fire OS 6 / 7 / 8 (Fire TV Stick Lite, 4K, 4K Max, Fire TV Cube) & Android TV / Google TV
- Interface 10 pieds \`/?mode=tv\` pilotable a la telecommande D-pad, Play/Pause, Avance/Retour rapide
- Banniere Leanback TV (320x180) + \`network_security_config.xml\` compatible IP locale HTTP

## Installation rapide sur Firestick
- **Methode APK via Downloader (sans PC)** : ouvrez *Downloader* sur le Firestick et entrez l'URL complete \`${safePrimaryUrl}/firestick.apk\` (ne tapez pas juste \`PlayOn-FireStick-TV.apk\` sans \`https://\` ou \`http://\`).
- **Methode navigateur instantanee (sans APK)** : ouvrez *Amazon Silk* sur le Firestick et entrez \`${tvUrl}\`.
- **Methode Sideload Windows (ADB sans fil)** : activez *Debogage ADB* sur le Firestick puis lancez \`Install-Firestick-Windows.ps1\`.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/settings.gradle.kts`, content: settingsGradle },
          { name: `${root}/build.gradle.kts`, content: rootBuildGradle },
          { name: `${root}/gradle.properties`, content: gradleProperties },
          { name: `${root}/gradle/wrapper/gradle-wrapper.properties`, content: gradleWrapperProps },
          { name: `${root}/app/build.gradle.kts`, content: buildGradle },
          { name: `${root}/app/src/main/AndroidManifest.xml`, content: manifestXml },
          { name: `${root}/app/src/main/res/values/colors.xml`, content: colorsXml },
          { name: `${root}/app/src/main/res/values/strings.xml`, content: stringsXml },
          { name: `${root}/app/src/main/res/values/styles.xml`, content: stylesXml },
          { name: `${root}/app/src/main/res/drawable/tv_banner.xml`, content: tvBannerXml },
          { name: `${root}/app/src/main/res/drawable/ic_launcher_foreground.xml`, content: tvIconXml },
          { name: `${root}/app/src/main/res/mipmap-anydpi/ic_launcher.xml`, content: tvIconXml },
          { name: `${root}/app/src/main/res/mipmap-anydpi/ic_launcher_round.xml`, content: tvIconXml },
          { name: `${root}/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`, content: adaptiveIconXml },
          { name: `${root}/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml`, content: adaptiveIconXml },
          { name: `${root}/app/src/main/res/xml/network_security_config.xml`, content: networkSecurityXml },
          { name: `${root}/app/src/main/java/org/playon/tv/TvMainActivity.kt`, content: tvActivityKt },
          { name: `${root}/.github/workflows/build-firetv-release.yml`, content: githubWorkflow },
          { name: `${root}/install-firestick-adb.sh`, content: adbSh },
          { name: `${root}/Install-Firestick-Windows.ps1`, content: adbWinPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-FireStick-TV-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'samsung-tv': {
      const root = `PlayOn-v${RELEASE_VERSION}-Samsung-SmartTV-Tizen`;
      const primaryTvUrl = `${safePrimaryUrl}/?mode=tv`;
      const lanTvUrl = `${safeLanUrl}/?mode=tv`;
      const xmlSafeName = safeServerName
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

      const configXml = `<?xml version="1.0" encoding="UTF-8"?>
<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets" id="http://playon.local/SamsungTV" version="${RELEASE_VERSION}" viewmodes="maximized">
  <tizen:application id="PlayOnTV01.PlayOnSamsungTV" package="PlayOnTV01" required_version="4.0"/>
  <content src="index.html"/>
  <feature name="http://tizen.org/feature/screen.size.normal.1080.1920"/>
  <icon src="icon.svg"/>
  <name>${xmlSafeName}</name>
  <tizen:privilege name="http://tizen.org/privilege/internet"/>
  <tizen:privilege name="http://tizen.org/privilege/tv.inputdevice"/>
  <tizen:profile name="tv"/>
  <tizen:setting screen-orientation="landscape" context-menu="disable" background-support="disable" encryption="disable" install-location="auto" hwkey-event="enable"/>
  <access origin="*" subdomains="true"/>
</widget>
`;

      const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <defs>
    <linearGradient id="playonGlow" x1="256" y1="88" x2="256" y2="424" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FDE047" />
      <stop offset="50%" stop-color="#FB923C" />
      <stop offset="100%" stop-color="#FB7185" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="#000000" />
  <path d="M256 96V168" stroke="url(#playonGlow)" stroke-width="34" stroke-linecap="round" />
  <path d="M196 138C144 164 114 218 118 278C123 354 184 412 256 412C328 412 389 354 394 278C398 218 368 164 316 138" stroke="url(#playonGlow)" stroke-width="34" stroke-linecap="round" />
  <path d="M224 214L312 268L224 322C217 326 208 321 208 313V223C208 215 217 210 224 214Z" fill="url(#playonGlow)" />
</svg>
`;

      const indexHtml = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${xmlSafeName} — Samsung Smart TV</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #090B10;
      color: #F4F5F7;
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
    }
    .box {
      max-width: 720px;
      padding: 40px;
      border-radius: 24px;
      background: #11151E;
      border: 1px solid rgba(255,255,255,0.1);
    }
    h1 { margin: 0 0 12px; font-size: 36px; color: #FB923C; }
    p { margin: 8px 0; font-size: 20px; color: #9AA3B2; }
    .url { font-family: monospace; color: #F4F5F7; margin: 18px 0; word-break: break-all; }
    button {
      margin-top: 18px;
      padding: 14px 28px;
      font-size: 20px;
      font-weight: 700;
      border: 0;
      border-radius: 12px;
      background: #FB923C;
      color: #090B10;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="box">
    <h1>${xmlSafeName}</h1>
    <p id="status">Connexion au serveur PlayOn TV...</p>
    <p class="url" id="targetUrl">${primaryTvUrl}</p>
    <button type="button" onclick="launchPlayOn()">Réessayer la connexion</button>
  </div>
  <script>
    var urls = ${JSON.stringify(Array.from(new Set([primaryTvUrl, lanTvUrl])))};
    try {
      if (window.tizen && window.tizen.tvinputdevice) {
        ['Return', 'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaFastForward', 'MediaRewind'].forEach(function(k) {
          try { window.tizen.tvinputdevice.registerKey(k); } catch (e) {}
        });
      }
    } catch (e) {}

    function launchPlayOn() {
      var idx = 0;
      function tryNext() {
        if (idx >= urls.length) {
          document.getElementById('status').textContent = 'Serveur PlayOn inaccessible sur ce réseau. Vérifiez que PlayOn Host Admin est lancé.';
          return;
        }
        var target = urls[idx++];
        document.getElementById('targetUrl').textContent = target;
        try {
          var health = target.replace(/\\/\\?mode=tv$/, '/api/health');
          fetch(health, { mode: 'cors' })
            .then(function(r) {
              if (r.ok) window.location.replace(target);
              else tryNext();
            })
            .catch(function() { tryNext(); });
        } catch (e) {
          window.location.replace(target);
        }
      }
      tryNext();
    }
    setTimeout(launchPlayOn, 250);
  </script>
</body>
</html>
`;

      const installPs1 = `# PlayOn Samsung Smart TV (Tizen OS) — Installation Smart Hub (.wgt)
param(
  [string]$TvIp = ""
)
$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot

Write-Host "=== PlayOn Samsung Smart TV (Tizen OS) v${RELEASE_VERSION} ===" -ForegroundColor Yellow
Write-Host ""
Write-Host "OPTION RAPIDE (sans PC ni Tizen Studio) :" -ForegroundColor Cyan
Write-Host "  1. Ouvrez le navigateur 'Internet' sur votre TV Samsung."
Write-Host "  2. Saisissez : ${primaryTvUrl}"
Write-Host "     (ou sur le Wi-Fi local : ${lanTvUrl})"
Write-Host "  3. Ajoutez la page aux Favoris / Ecran d'accueil Smart Hub."
Write-Host ""
Write-Host "OPTION TIZEN APP (.wgt via Mode Developpeur Samsung) :" -ForegroundColor Cyan

$TizenExe = (Get-Command tizen -ErrorAction SilentlyContinue).Source
if (-not $TizenExe) {
  $Candidates = @(
    "C:\\tizen-studio\\tools\\ide\\bin\\tizen.bat",
    "$env:USERPROFILE\\tizen-studio\\tools\\ide\\bin\\tizen.bat"
  )
  $TizenExe = $Candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (-not $TizenExe) {
  Write-Warning "Tizen Studio CLI introuvable (C:\\tizen-studio)."
  Write-Host "Pour installer l'icone sur Smart Hub, installez Tizen Studio + TV Extension," -ForegroundColor Gray
  Write-Host "ou utilisez directement le navigateur Internet Samsung sur : ${primaryTvUrl}" -ForegroundColor Green
  exit 0
}

$SdbExe = Join-Path (Split-Path (Split-Path (Split-Path $TizenExe -Parent) -Parent) -Parent) "sdb.exe"
if (-not (Test-Path $SdbExe)) { $SdbExe = "sdb" }

if (-not $TvIp) {
  $TvIp = Read-Host "Entrez l'adresse IP locale de votre TV Samsung (ex: 192.168.1.50)"
}
if (-not $TvIp) { Write-Error "Adresse IP requise."; exit 1 }

Write-Host "Connexion a la TV Samsung ($TvIp:26101)..." -ForegroundColor Cyan
& $SdbExe connect "$TvIp:26101"

Write-Host "Empaquetage et installation de l'application PlayOn TV..." -ForegroundColor Cyan
& $TizenExe package -t wgt -- $PSScriptRoot
$Wgt = Get-ChildItem -Path $PSScriptRoot -Filter "*.wgt" | Select-Object -First 1
if ($Wgt) {
  & $TizenExe install -n $Wgt.Name -t $TvIp
  Write-Host "[OK] PlayOn TV installe sur votre Samsung Smart TV !" -ForegroundColor Green
}
`;

      const releaseNotes = `# PlayOn Samsung Smart TV (Tizen OS) — Release v${RELEASE_VERSION}

## Methode 1 : Sans installation ni PC (Recommandee)
1. Ouvrez l'application **Internet** sur votre TV Samsung recente.
2. Rendez-vous sur : \`${primaryTvUrl}\` (ou \`${lanTvUrl}\` sur le Wi-Fi de la maison).
3. Ajoutez cette page aux **Favoris** ou a l'**ecran d'accueil Smart Hub** pour y acceder en 1 clic avec votre telecommande Samsung.

## Methode 2 : Diffusion Wi-Fi directe (DLNA)
- Depuis PlayOn sur Android ou PC, ouvrez **Diffusion TV** puis **Rechercher des televiseurs** (DLNA).

## Methode 3 : Application Smart Hub (.wgt via Tizen Studio & Mode Developpeur)
1. Sur votre TV Samsung, ouvrez **Apps**, tapez \`12345\` a la telecommande, activez **Developer Mode**, entrez l'IP de votre PC Windows puis redemarrez la TV.
2. Installez **Tizen Studio** (avec *TV Extensions*) sur votre PC Windows.
3. Executez \`Install-Samsung-TV.ps1\` pour empaqueter et envoyer \`PlayOn\` sur l'ecran d'accueil Samsung.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/config.xml`, content: configXml },
          { name: `${root}/icon.svg`, content: iconSvg },
          { name: `${root}/index.html`, content: indexHtml },
          { name: `${root}/Install-Samsung-TV.ps1`, content: installPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Samsung-SmartTV-Tizen.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'google-cast': {
      const root = `PlayOn-v${RELEASE_VERSION}-Google-Cast`;
      const receiverHtml = buildCastReceiverHtml(safeServerName);
      const receiverEndpoint = `${safePrimaryUrl}/cast-receiver.html`;

      const castSenderConfig = JSON.stringify(
        {
          releaseVersion: RELEASE_VERSION,
          receiverProtocol: 'CAF v3',
          hostedReceiverUrl: receiverEndpoint,
          fallbackPairUrl: `${safePrimaryUrl}/?mode=tv`,
          supportedMimeTypes: [
            'video/mp4',
            'video/webm',
            'video/x-matroska',
            'audio/mpeg',
            'audio/mp4',
            'audio/flac',
          ],
          requiresHttp206Ranges: true,
          corsAllowOrigin: '*',
          authMode: 'short-lived-media-ticket',
        },
        null,
        2
      );

      const verifyCastPs1 = `# Verification compatibilite Google Cast CAF v3 pour ${safeServerName}
$ReceiverUrl = "${receiverEndpoint}"
Write-Host "Test du recepteur Cast : $ReceiverUrl" -ForegroundColor Cyan
try {
  $res = Invoke-WebRequest -Uri $ReceiverUrl -UseBasicParsing -TimeoutSec 5
  Write-Host "[OK] Recepteur Cast accessible (HTTP $($res.StatusCode))." -ForegroundColor Green
} catch {
  Write-Host "[Attention] Utilisez le tunnel HTTPS externe ou verifiez le pare-feu Windows TCP 3000." -ForegroundColor Yellow
}
`;

      const releaseNotes = `# PlayOn Recepteur Google Cast CAF v3 — Release v${RELEASE_VERSION}

## Compatibilite verifiee
- Google Chromecast (3e gen, Ultra, Chromecast avec Google TV), Google TV Streamer & Nest Hub
- Recepteur CAF v3 deja heberge directement par votre serveur sur : \`${receiverEndpoint}\`
- Compatible lecture HTTP 206 Byte-Range, tickets temporaires de lecture et couplage code TV 6 chiffres

## Utilisation
1. Ouvrez PlayOn dans Chrome / Edge sur Windows ou Android.
2. Pour Google TV / Chromecast HD-4K, lancez simplement \`${safePrimaryUrl}/?mode=tv\` ou utilisez le recepteur CAF v3 ci-inclus.
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/cast-receiver.html`, content: receiverHtml },
          { name: `${root}/cast-sender-config.json`, content: castSenderConfig },
          { name: `${root}/Verify-Cast-Compatibility.ps1`, content: verifyCastPs1 },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-Google-Cast-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }

    case 'docker-server':
    default: {
      const root = `PlayOn-v${RELEASE_VERSION}-External-Access`;
      const caddyfile = `stream.votre-domaine.tld {
  log {
    output discard
  }
  header {
    Referrer-Policy "no-referrer"
    X-Content-Type-Options "nosniff"
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
  }
  reverse_proxy 127.0.0.1:3000
}
`;

      const wireguardConf = `[Interface]
PrivateKey = <VOTRE_CLE_PRIVEE_CLIENT>
Address = 10.66.66.2/32

[Peer]
PublicKey = <CLE_PUBLIQUE_SERVEUR_WINDOWS>
Endpoint = votre-ip-ou-ddns:51820
AllowedIPs = 10.66.66.0/24, 192.168.1.0/24
PersistentKeepalive = 25
`;

      const cloudflaredYaml = `tunnel: playon-home
url: http://127.0.0.1:3000
no-autoupdate: true
`;

      const releaseNotes = `# PlayOn Kit Acces Externe — Release v${RELEASE_VERSION}

## Contenu
- \`cloudflared-config.yml\` : tunnel HTTPS permanent si vous utilisez un nom de domaine
- \`Caddyfile\` : reverse proxy HTTPS automatique zero-log
- \`wireguard-remote.conf\` : VPN prive entre vos appareils et votre PC Windows
`;

      const entries = appendReleaseChecksums(
        root,
        [
          { name: `${root}/Caddyfile`, content: caddyfile },
          { name: `${root}/wireguard-remote.conf`, content: wireguardConf },
          { name: `${root}/cloudflared-config.yml`, content: cloudflaredYaml },
          { name: `${root}/server-config.json`, content: configJson },
        ],
        releaseNotes
      );

      return {
        target: opts.target,
        rootFolder: root,
        filename: `PlayOn-v${RELEASE_VERSION}-External-Access-Release.zip`,
        entries,
        buffer: buildZipBuffer(entries),
      };
    }
  }
}

export function buildReleaseManifest(opts: Omit<PackageBuildOptions, 'target'>): ReleaseArtifactInfo[] {
  const specs: Array<{
    target: ClientTarget;
    minRequirements: string;
    installFormat: string;
    compatibilityNotes: string[];
  }> = [
    {
      target: 'windows-server',
      minRequirements: 'Windows 10 (1904+) / 11 · Node.js 22+ · FFmpeg',
      installFormat: 'PlayOn-Host-Admin.exe + Setup .EXE (.iss)',
      compatibilityNotes: [
        'App 1 Hote Admin uniquement (/?mode=host) : dossiers, comptes, transcodage',
        'Transcodage CPU/GPU (H.265, H.264, MKV, AVI, FLAC Lossless, AAC, AC3)',
        'Acces HTTPS fixe par defaut via Tailscale Funnel sans ouverture de port',
      ],
    },
    {
      target: 'windows',
      minRequirements: 'Windows 10 / 11 (x64 & ARM64)',
      installFormat: 'PlayOn-Player.exe + Setup .EXE (.iss)',
      compatibilityNotes: [
        'App 2 Lecteur Distant (/?mode=client) : Series, Films & Musique a distance',
        'Connexion HTTPS fixe via Tailscale Funnel + choix qualite 720p-4K',
        'Coffre hors-ligne chiffre AES-256-GCM integre',
        'Mini-lecteur Picture-in-Picture systeme deplacable hors de PlayOn',
      ],
    },
    {
      target: 'android-apk',
      minRequirements: 'Android 7.0+ (API 24–35)',
      installFormat: `PlayOn-v${RELEASE_VERSION}-Android-Mobile.apk + Projet Gradle`,
      compatibilityNotes: [
        'Interface mobile type Plex (/?mode=client) avec carrousels & barre basse',
        'Connexion HTTPS distante securisee sans VPN + lecture 720p/1080p/2K/4K/Lossless',
        'Installation 1-clic possible aussi via Chrome PWA',
        'Picture-in-Picture Android pour continuer la video en quittant PlayOn',
      ],
    },
    {
      target: 'firestick',
      minRequirements: 'Fire OS 6/7/8 · Android TV / Google TV',
      installFormat: 'APK Leanback TV + Sideload Windows ADB (.ps1)',
      compatibilityNotes: [
        'Interface 10 pieds /?mode=tv + banniere accueil Fire TV',
        'Support telecommande D-pad, Play/Pause, Avance/Retour',
        'Script Windows Install-Firestick-Windows.ps1 sans ligne complexe',
        'Picture-in-Picture systeme lorsque le Fire TV / Google TV le prend en charge',
      ],
    },
    {
      target: 'samsung-tv',
      minRequirements: 'Samsung Smart TV Tizen OS (2018 – 2026) · Navigateur TV ou Tizen Studio',
      installFormat: 'Mode TV /?mode=tv + Pack Tizen Web App (config.xml + Install-Samsung-TV.ps1)',
      compatibilityNotes: [
        'Acces direct plein ecran sans PC via le navigateur Internet Samsung sur /?mode=tv',
        'Code d’appairage TV a 6 chiffres, telecommande Samsung et favoris Smart Hub',
        'Compatible DLNA sans fil + projet Tizen .wgt inclus',
      ],
    },
    {
      target: 'google-cast',
      minRequirements: 'Chromecast HD/4K/Ultra · Google TV · Nest Hub',
      installFormat: 'Recepteur CAF v3 + Route live /cast-receiver.html',
      compatibilityNotes: [
        'Recepteur CAF v3 servi directement sur /cast-receiver.html',
        'Compatible HTTP 206 Byte-Range et tickets de lecture securises',
        'Script Verify-Cast-Compatibility.ps1 inclus',
      ],
    },
    {
      target: 'docker-server',
      minRequirements: 'Windows / Linux · Reverse proxy HTTPS sans VPN',
      installFormat: 'Config Cloudflared YAML & Caddy zero-log',
      compatibilityNotes: [
        'Acces externe HTTPS sans Tailscale / WireGuard ni port routeur',
        'Zero journaux d’acces (log discard) + en-tetes stricts',
        'Checksums SHA-256 integres dans chaque archive',
      ],
    },
  ];

  return specs.map((spec) => {
    const built = buildClientPackage({ ...opts, target: spec.target });
    const sha256 = crypto.createHash('sha256').update(built.buffer).digest('hex');
    return {
      target: spec.target,
      version: RELEASE_VERSION,
      filename: built.filename,
      sizeBytes: built.buffer.length,
      sha256,
      minRequirements: spec.minRequirements,
      installFormat: spec.installFormat,
      compatibilityNotes: spec.compatibilityNotes,
    };
  });
}
