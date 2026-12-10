import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { EMBEDDED_OFFLINE_STUDY_REFERENCE } from "./src/offlineStudyReference.ts";

interface ZipInputEntry {
  name: string;
  content: Buffer;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries: ZipInputEntry[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf-8");
    const raw = entry.content;
    const compressed = zlib.deflateRawSync(raw, { level: 6 });
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5988, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5988, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function collectDirectoryFiles(
  baseDir: string,
  currentDir: string = baseDir
): Array<{ relativePath: string; fullPath: string }> {
  if (!fs.existsSync(currentDir)) return [];
  const results: Array<{ relativePath: string; fullPath: string }> = [];
  for (const dirent of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, dirent.name);
    if (dirent.isDirectory()) {
      results.push(...collectDirectoryFiles(baseDir, fullPath));
    } else if (dirent.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      results.push({ relativePath: rel, fullPath });
    }
  }
  return results;
}

function rewriteHtmlForLocalAndroidAssets(rawHtml: string, remoteApiOrigin: string): string {
  return rawHtml
    .replace(/href="\/(?!\/)/g, 'href="./')
    .replace(/src="\/(?!\/)/g, 'src="./')
    .replace(
      "<head>",
      `<head>\n    <link rel="stylesheet" href="./fonts/vexa-local-fonts.css" />\n    <script>window.__VEXA_REMOTE_API_ORIGIN__ = ${JSON.stringify(remoteApiOrigin)};</script>`
    );
}

export function buildAndroidApkProjectZip(options: {
  appUrl: string;
  publicDir: string;
  distDir?: string;
  versionCode?: number;
  versionName?: string;
}): Buffer {
  const resolvedVersionCode =
    typeof options.versionCode === "number" && options.versionCode >= 1
      ? Math.floor(options.versionCode)
      : 3;
  const resolvedVersionName = options.versionName || `3.0.${resolvedVersionCode}`;
  const safeUrl = options.appUrl.replace(/\/+$/, "");
  let parsedHost = "vexa.app";
  try {
    parsedHost = new URL(safeUrl).host;
  } catch {
    parsedHost = "vexa.app";
  }

  const rootPrefix = "vexa-android-apk";
  const textEntry = (name: string, content: string): ZipInputEntry => ({
    name: `${rootPrefix}/${name}`,
    content: Buffer.from(content, "utf-8"),
  });

  const localFontsCss = `/* Bundled Local Fonts & Offline Typography Stack for VEXA Android APK */
@font-face {
  font-family: "Bricolage Grotesque";
  font-style: normal;
  font-weight: 600 700;
  font-display: swap;
  src: local("Bricolage Grotesque"), local("sans-serif-medium");
}
@font-face {
  font-family: "Plus Jakarta Sans";
  font-style: normal;
  font-weight: 400 700;
  font-display: swap;
  src: local("Plus Jakarta Sans"), local("Roboto"), local("sans-serif");
}
@font-face {
  font-family: "JetBrains Mono";
  font-style: normal;
  font-weight: 400 600;
  font-display: swap;
  src: local("JetBrains Mono"), local("Droid Sans Mono"), local("monospace");
}
:root {
  --font-display: "Bricolage Grotesque", "Plus Jakarta Sans", Roboto, system-ui, sans-serif;
  --font-sans: "Plus Jakarta Sans", Roboto, system-ui, -apple-system, sans-serif;
  --font-mono: "JetBrains Mono", "Droid Sans Mono", ui-monospace, monospace;
}
`;

  const offlineStudyJsonString = JSON.stringify(EMBEDDED_OFFLINE_STUDY_REFERENCE, null, 2);

  const entries: ZipInputEntry[] = [
    textEntry(
      "README.md",
      `# VEXA — Local-Assets Hybrid Android APK Project

This Android Studio (Kotlin) project packages **VEXA** so the entire web application runs locally from \`app/src/main/assets/\` (\`file:///android_asset/index.html\`) with instantaneous offline startup and seamless cloud AI API connectivity.

## Bundled \`app/src/main/assets/\` Directory Structure
- \`assets/index.html\` — Local WebView entry point (\`file:///android_asset/index.html\`)
- \`assets/assets/*.js\` & \`assets/assets/*.css\` — Compiled JavaScript & Tailwind CSS bundles
- \`assets/fonts/vexa-local-fonts.css\` — Offline typography stack (\`Bricolage Grotesque\`, \`Plus Jakarta Sans\`, \`JetBrains Mono\`)
- \`assets/icons/\` & \`assets/pwa-192x192.png\`, \`assets/pwa-512x512.png\` — High-resolution app icons
- \`assets/splash/splash-animation.svg\` — Hardware-accelerated vector splash animation
- \`assets/data/offline-study-reference.json\` — Offline NCERT & competitive study formulas and saved notes

## Hybrid Offline / Online Architecture
1. **Instant Offline UI & Saved Notes**: \`MainActivity.kt\` loads \`file:///android_asset/index.html\` immediately with zero network wait. Offline study formulas (\`offline-study-reference.json\`) and saved notes load in 0ms from the APK assets and native \`SharedPreferences\`.
2. **Seamless Cloud AI API Routing**: \`VyoraAndroidBridge.getRemoteServerUrl()\` bridges \`/api/*\` requests to \`${safeUrl}\` whenever internet is available, with automatic fallback to the bundled offline study reference when offline.
`
    ),
    textEntry(
      "settings.gradle.kts",
      `pluginManagement {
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
rootProject.name = "VEXA"
include(":app")
`
    ),
    textEntry(
      "build.gradle.kts",
      `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.20" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.20" apply false
}
`
    ),
    textEntry(
      "gradle.properties",
      `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.enableJetifier=false
kotlin.code.style=official
`
    ),
    textEntry(
      "app/build.gradle.kts",
      `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.vyora.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.vyora.app"
        minSdk = 24
        targetSdk = 35
        versionCode = ${resolvedVersionCode}
        versionName = "${resolvedVersionName}"
    }

    buildFeatures {
        compose = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    sourceSets {
        getByName("main") {
            assets.srcDirs("src/main/assets")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.webkit:webkit:1.11.0")

    val composeBom = platform("androidx.compose:compose-bom:2024.09.02")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
}
`
    ),
    textEntry(
      "app/proguard-rules.pro",
      `-keepclassmembers class com.vyora.app.MainActivity$VyoraJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
`
    ),
    textEntry(
      "app/src/main/AndroidManifest.xml",
      `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission
        android:name="android.permission.WRITE_EXTERNAL_STORAGE"
        android:maxSdkVersion="28" />
    <uses-permission
        android:name="android.permission.READ_EXTERNAL_STORAGE"
        android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />

    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher"
        android:supportsRtl="true"
        android:theme="@style/Theme.Vexa"
        android:usesCleartextTraffic="true">

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>

        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|keyboardHidden|smallestScreenSize|screenLayout|uiMode|density|fontScale"
            android:exported="true"
            android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${escapeXml(parsedHost)}" />
            </intent-filter>
        </activity>

        <activity
            android:name=".UniversalDownloaderActivity"
            android:exported="false"
            android:label="Universal Downloader"
            android:theme="@style/Theme.Vexa" />

    </application>
</manifest>
`
    ),
    textEntry(
      "app/src/main/res/xml/file_paths.xml",
      `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="external_downloads" path="Download/" />
    <external-files-path name="app_downloads" path="Download/" />
    <cache-path name="cache_files" path="." />
</paths>
`
    ),
    textEntry(
      "app/src/main/res/values/strings.xml",
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">Vexa</string>
    <string name="vexa_local_asset_url">file:///android_asset/index.html</string>
    <string name="vexa_remote_api_url">${escapeXml(safeUrl)}</string>
</resources>
`
    ),
    textEntry(
      "app/src/main/res/values/themes.xml",
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Vexa" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="android:statusBarColor">#02040B</item>
        <item name="android:navigationBarColor">#02040B</item>
        <item name="android:windowBackground">#02040B</item>
    </style>
</resources>
`
    ),
    textEntry(
      "app/src/main/java/com/vyora/app/MainActivity.kt",
      `package com.vyora.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.provider.AlarmClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : AppCompatActivity() {

    companion object {
        private const val LOCAL_ASSET_URL = "file:///android_asset/index.html"
        private const val PREFS_NAME = "vexa_offline_study_prefs"
        private const val KEY_SAVED_NOTES = "saved_study_notes_json"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var splashOverlay: FrameLayout
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionRequest: PermissionRequest? = null
    private var isFilePickerActive = false

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        isFilePickerActive = false
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        filePathCallback?.onReceiveValue(uris)
        filePathCallback = null
    }

    private val runtimePermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (isFinishing || isDestroyed) {
            pendingPermissionRequest = null
            return@registerForActivityResult
        }
        val req = pendingPermissionRequest ?: return@registerForActivityResult
        pendingPermissionRequest = null
        val allowed = grants.values.any { it }
        runOnUiThread {
            if (allowed) {
                req.grant(req.resources)
            } else {
                req.deny()
            }
        }
    }

    inner class VyoraJsBridge(private val context: Context) {

        @JavascriptInterface
        fun getVersionCode(): Int = ${resolvedVersionCode}

        @JavascriptInterface
        fun getVersionName(): String = "${resolvedVersionName}"

        @JavascriptInterface
        fun isOfflineAssetBundle(): Boolean = true

        @JavascriptInterface
        fun getRemoteServerUrl(): String = getString(R.string.vexa_remote_api_url)

        @JavascriptInterface
        fun isNetworkOnline(): Boolean {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }

        @JavascriptInterface
        fun getOfflineStudyReferenceJson(): String {
            return try {
                context.assets.open("data/offline-study-reference.json")
                    .bufferedReader(Charsets.UTF_8)
                    .use { it.readText() }
            } catch (_: Exception) {
                "{}"
            }
        }

        @JavascriptInterface
        fun getSavedStudyNotesJson(): String {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return prefs.getString(KEY_SAVED_NOTES, "") ?: ""
        }

        @JavascriptInterface
        fun saveStudyNotesJson(json: String) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putString(KEY_SAVED_NOTES, json).apply()
        }

        @JavascriptInterface
        fun checkMicrophonePermission(): String {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            return if (granted) "granted" else "prompt"
        }

        @JavascriptInterface
        fun requestMicrophonePermission(): Boolean {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                runtimePermissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
            }
            return true
        }

        @JavascriptInterface
        fun openAppSettings() {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", packageName, null)
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        }

        @JavascriptInterface
        fun setNativeTimer(seconds: Int, label: String): Boolean {
            return try {
                val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
                    putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                    putExtra(AlarmClock.EXTRA_MESSAGE, label)
                    putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openNativeDownloaderActivity() {
            val intent = Intent(context, UniversalDownloaderActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        }

        @JavascriptInterface
        fun enqueueUniversalDownload(url: String, fileName: String?): String {
            return try {
                val cleanUrl = url.trim()
                if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
                    return ""
                }
                val guessed = if (!fileName.isNullOrBlank()) fileName.trim() else URLUtil.guessFileName(cleanUrl, null, null)
                val req = DownloadManager.Request(Uri.parse(cleanUrl)).apply {
                    setTitle(guessed)
                    setDescription("Downloading with Universal Downloader")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setAllowedOverMetered(true)
                    setAllowedOverRoaming(true)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, guessed)
                }
                val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(req).toString()
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun installDownloadedApk(fileName: String): Boolean {
            return try {
                val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                val apkFile = java.io.File(downloadsDir, fileName)
                UniversalDownloaderActivity.openVexaInstaller(context, apkFile)
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val remoteUrl = getString(R.string.vexa_remote_api_url)
        val remoteHost = Uri.parse(remoteUrl).host

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#02040B"))
        }

        webView = WebView(this)
        splashOverlay = buildAnimatedSplashOverlay()

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        rootContainer.addView(
            splashOverlay,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootContainer)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = true
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString VexaAndroidAPK/2.5.0"
        }

        webView.addJavascriptInterface(VyoraJsBridge(this), "VyoraAndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                splashOverlay.animate()
                    .alpha(0f)
                    .setDuration(260L)
                    .withEndAction {
                        splashOverlay.visibility = View.GONE
                    }
                    .start()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                if (uri.scheme == "file") return false
                val host = uri.host ?: return false
                val isInternal = host == remoteHost ||
                    host == "appassets.androidplatform.net" ||
                    host.endsWith(".firebaseapp.com") ||
                    host.endsWith(".google.com") ||
                    host.endsWith(".googleapis.com")
                if (isInternal) {
                    return false
                }
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val needed = mutableListOf<String>()
                    if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.RECORD_AUDIO
                            ) != PackageManager.PERMISSION_GRANTED
                        ) {
                            needed.add(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                    if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        if (ContextCompat.checkSelfPermission(
                                this@MainActivity,
                                Manifest.permission.CAMERA
                            ) != PackageManager.PERMISSION_GRANTED
                        ) {
                            needed.add(Manifest.permission.CAMERA)
                        }
                    }

                    if (needed.isEmpty()) {
                        request.grant(request.resources)
                    } else {
                        pendingPermissionRequest?.deny()
                        pendingPermissionRequest = request
                        runtimePermissionLauncher.launch(needed.toTypedArray())
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest?) {
                runOnUiThread {
                    if (pendingPermissionRequest == request) {
                        pendingPermissionRequest = null
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                isFilePickerActive = true
                try {
                    filePickerLauncher.launch(intent)
                } catch (_: Exception) {
                    isFilePickerActive = false
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = null
                    return false
                }
                return true
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.startsWith("http://") || url.startsWith("https://")) {
                val req = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    setTitle(URLUtil.guessFileName(url, contentDisposition, mimetype))
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        URLUtil.guessFileName(url, contentDisposition, mimetype)
                    )
                }
                val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(req)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            // Load bundled local app directly from app/src/main/assets/index.html
            webView.loadUrl(LOCAL_ASSET_URL)
        }
    }

    private fun buildAnimatedSplashOverlay(): FrameLayout {
        return FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#02040B"))
            val titleView = TextView(this@MainActivity).apply {
                text = "VEXA"
                textSize = 28f
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
            }
            val spinner = ProgressBar(this@MainActivity).apply {
                isIndeterminate = true
            }
            addView(
                titleView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER
                ).apply {
                    bottomMargin = 72
                }
            )
            addView(
                spinner,
                FrameLayout.LayoutParams(
                    72,
                    72,
                    Gravity.CENTER
                ).apply {
                    topMargin = 72
                }
            )
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.onResume()
        }
    }

    override fun onPause() {
        super.onPause()
        if (::webView.isInitialized) {
            webView.onPause()
        }
        CookieManager.getInstance().flush()
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations && pendingPermissionRequest == null && !isFilePickerActive && ::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('vyora-app-exit'));",
                null
            )
        }
        CookieManager.getInstance().flush()
    }
}
`
    ),
    textEntry(
      "app/src/main/java/com/vyora/app/UniversalDownloaderActivity.kt",
      `package com.vyora.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.URLUtil
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

private val BgDark = Color(0xFF0D1117)
private val CardDark = Color(0xFF161B22)
private val AccentBlue = Color(0xFF1DA1F2)
private val TextPrimary = Color(0xFFF0F6FC)
private val TextMuted = Color(0xFF8B949E)
private val BorderSubtle = Color(0x1FFFFFFF)

private val INTERCEPT_EXTENSIONS = setOf(
    "apk", "xapk", "zip", "rar", "7z", "tar", "gz", "pdf",
    "mp4", "mkv", "webm", "mp3", "wav", "m4a", "png", "jpg", "jpeg", "webp", "docx", "xlsx"
)

data class DownloadEntry(
    val id: Long,
    val title: String,
    val url: String,
    val localPath: String?,
    val bytesDownloaded: Long,
    val bytesTotal: Long,
    val status: Int,
    val reason: Int
)

class UniversalDownloaderActivity : ComponentActivity() {

    companion object {
        fun openVexaInstaller(context: Context, apkFile: File) {
            if (!apkFile.exists() || !apkFile.isFile) {
                Toast.makeText(context, "APK file not found", Toast.LENGTH_LONG).show()
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !context.packageManager.canRequestPackageInstalls()
            ) {
                Toast.makeText(
                    context,
                    "Allow 'Install unknown apps' for VEXA to install this APK.",
                    Toast.LENGTH_LONG
                ).show()
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:\${context.packageName}")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(settingsIntent)
                return
            }

            val uri = FileProvider.getUriForFile(
                context,
                "\${context.packageName}.fileprovider",
                apkFile
            )

            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = BgDark,
                    surface = CardDark,
                    primary = AccentBlue,
                    onBackground = TextPrimary,
                    onSurface = TextPrimary,
                    onPrimary = Color.White
                )
            ) {
                UniversalDownloaderScreen()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UniversalDownloaderScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }

    var selectedTab by remember { mutableIntStateOf(0) } // 0 = Direct URL, 1 = Web Browser
    var urlText by remember { mutableStateOf("") }
    var browserUrl by remember { mutableStateOf("https://f-droid.org") }
    var activeBrowserUrl by remember { mutableStateOf("https://f-droid.org") }
    var trackedIds by remember { mutableStateOf(listOf<Long>()) }
    var downloads by remember { mutableStateOf(listOf<DownloadEntry>()) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val denied = grants.filterValues { !it }.keys
        if (denied.isNotEmpty()) {
            scope.launch {
                snackbarHostState.showSnackbar("Permission denied. Downloads may lack notifications or storage access.")
            }
        }
    }

    LaunchedEffect(Unit) {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    fun isOnline(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    fun enqueueDownload(rawUrl: String, contentDisposition: String? = null, mimeType: String? = null) {
        val normalized = rawUrl.trim().let {
            if (it.startsWith("http://") || it.startsWith("https://")) it else "https://$it"
        }
        if (!URLUtil.isValidUrl(normalized) || (!normalized.startsWith("http://") && !normalized.startsWith("https://"))) {
            scope.launch { snackbarHostState.showSnackbar("Invalid URL. Please enter a valid http:// or https:// link.") }
            return
        }
        if (!isOnline()) {
            scope.launch { snackbarHostState.showSnackbar("No internet connection. Please check your network.") }
            return
        }
        try {
            val fileName = URLUtil.guessFileName(normalized, contentDisposition, mimeType)
            val request = DownloadManager.Request(Uri.parse(normalized)).apply {
                setTitle(fileName)
                setDescription("Downloading via Universal Downloader")
                if (!mimeType.isNullOrBlank()) setMimeType(mimeType)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setAllowedOverMetered(true)
                setAllowedOverRoaming(true)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val id = dm.enqueue(request)
            trackedIds = listOf(id) + trackedIds.filter { it != id }
            scope.launch { snackbarHostState.showSnackbar("Started downloading $fileName") }
        } catch (e: Exception) {
            scope.launch {
                snackbarHostState.showSnackbar(e.localizedMessage ?: "Unable to start download for this link.")
            }
        }
    }

    // Poll DownloadManager every 800ms for active progress updates
    LaunchedEffect(trackedIds) {
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        while (true) {
            val query = DownloadManager.Query()
            val list = mutableListOf<DownloadEntry>()
            dm.query(query)?.use { cursor ->
                val colId = cursor.getColumnIndex(DownloadManager.COLUMN_ID)
                val colTitle = cursor.getColumnIndex(DownloadManager.COLUMN_TITLE)
                val colUri = cursor.getColumnIndex(DownloadManager.COLUMN_URI)
                val colLocalUri = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                val colBytes = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val colTotal = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                val colStatus = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val colReason = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)

                while (cursor.moveToNext()) {
                    val id = if (colId >= 0) cursor.getLong(colId) else -1L
                    if (trackedIds.isNotEmpty() && id !in trackedIds && list.size >= 30) continue
                    val localUriStr = if (colLocalUri >= 0) cursor.getString(colLocalUri) else null
                    val localPath = localUriStr?.let { Uri.parse(it).path }
                    list.add(
                        DownloadEntry(
                            id = id,
                            title = (if (colTitle >= 0) cursor.getString(colTitle) else null) ?: "Download #$id",
                            url = (if (colUri >= 0) cursor.getString(colUri) else null) ?: "",
                            localPath = localPath,
                            bytesDownloaded = if (colBytes >= 0) cursor.getLong(colBytes) else 0L,
                            bytesTotal = if (colTotal >= 0) cursor.getLong(colTotal) else -1L,
                            status = if (colStatus >= 0) cursor.getInt(colStatus) else DownloadManager.STATUS_PENDING,
                            reason = if (colReason >= 0) cursor.getInt(colReason) else 0
                        )
                    )
                }
            }
            downloads = list.sortedByDescending { it.id }
            delay(800L)
        }
    }

    Scaffold(
        containerColor = BgDark,
        snackbarHost = {
            SnackbarHost(hostState = snackbarHostState) { data ->
                Snackbar(
                    snackbarData = data,
                    containerColor = CardDark,
                    contentColor = TextPrimary,
                    shape = RoundedCornerShape(12.dp)
                )
            }
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // Top Header
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(AccentBlue.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Download,
                        contentDescription = "Universal Downloader",
                        tint = AccentBlue
                    )
                }
                Column {
                    Text(
                        text = "Universal Downloader",
                        color = TextPrimary,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "Website Link Grabber & APK Manager",
                        color = TextMuted,
                        fontSize = 12.sp
                    )
                }
            }

            // Tab Toggle: Direct URL vs Built-in Web Browser
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(CardDark)
                    .border(1.dp, BorderSubtle, RoundedCornerShape(16.dp))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                listOf("Direct URL", "Web Browser").forEachIndexed { idx, label ->
                    val selected = selectedTab == idx
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (selected) AccentBlue else Color.Transparent)
                            .clickable { selectedTab = idx }
                            .padding(vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = label,
                            color = if (selected) Color.White else TextMuted,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            if (selectedTab == 0) {
                // URL Input Card
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = CardDark,
                    border = androidx.compose.foundation.BorderStroke(1.dp, BorderSubtle)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        OutlinedTextField(
                            value = urlText,
                            onValueChange = { urlText = it },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                            placeholder = { Text("Paste APK or direct download URL...", color = TextMuted) },
                            shape = RoundedCornerShape(12.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = AccentBlue,
                                unfocusedBorderColor = BorderSubtle,
                                focusedTextColor = TextPrimary,
                                unfocusedTextColor = TextPrimary,
                                focusedContainerColor = BgDark,
                                unfocusedContainerColor = BgDark
                            ),
                            trailingIcon = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (urlText.isNotEmpty()) {
                                        IconButton(onClick = { urlText = "" }) {
                                            Icon(Icons.Rounded.Close, contentDescription = "Clear", tint = TextMuted)
                                        }
                                    }
                                    TextButton(onClick = {
                                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                        val pasted = clipboard.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
                                        if (!pasted.isNullOrEmpty()) {
                                            urlText = pasted
                                        } else {
                                            scope.launch { snackbarHostState.showSnackbar("Clipboard is empty.") }
                                        }
                                    }) {
                                        Text("Paste", color = AccentBlue, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        )

                        Button(
                            onClick = { enqueueDownload(urlText) },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = AccentBlue, contentColor = Color.White)
                        ) {
                            Icon(Icons.Rounded.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Download Now", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        }
                    }
                }

                // Active Downloads & History List
                Text(
                    text = "Active Downloads & History",
                    color = TextMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )

                LazyColumn(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(downloads, key = { it.id }) { item ->
                        DownloadEntryCard(
                            entry = item,
                            onTapCompleted = {
                                val path = item.localPath
                                if (path != null && (item.title.endsWith(".apk", true) || path.endsWith(".apk", true))) {
                                    UniversalDownloaderActivity.openVexaInstaller(context, File(path))
                                } else {
                                    scope.launch {
                                        snackbarHostState.showSnackbar("Saved to Downloads: \${item.title}")
                                    }
                                }
                            }
                        )
                    }
                }
            } else {
                // Built-in WebView Browser with automatic APK / ZIP / PDF / Media download interception
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = browserUrl,
                        onValueChange = { browserUrl = it },
                        modifier = Modifier.weight(1f),
                        singleLine = true,
                        shape = RoundedCornerShape(12.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = AccentBlue,
                            unfocusedBorderColor = BorderSubtle,
                            focusedTextColor = TextPrimary,
                            unfocusedTextColor = TextPrimary,
                            focusedContainerColor = CardDark,
                            unfocusedContainerColor = CardDark
                        )
                    )
                    Button(
                        onClick = {
                            val normalized = browserUrl.trim().let {
                                if (it.startsWith("http://") || it.startsWith("https://")) it else "https://$it"
                            }
                            activeBrowserUrl = normalized
                        },
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = AccentBlue)
                    ) {
                        Text("Go", color = Color.White, fontWeight = FontWeight.Bold)
                    }
                }

                Surface(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = CardDark,
                    border = androidx.compose.foundation.BorderStroke(1.dp, BorderSubtle)
                ) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { ctx ->
                            WebView(ctx).apply {
                                @SuppressLint("SetJavaScriptEnabled")
                                settings.javaScriptEnabled = true
                                settings.domStorageEnabled = true
                                webViewClient = object : WebViewClient() {
                                    override fun shouldOverrideUrlLoading(
                                        view: WebView?,
                                        request: WebResourceRequest?
                                    ): Boolean {
                                        val target = request?.url?.toString() ?: return false
                                        val ext = target.substringBefore("?").substringAfterLast('.', "").lowercase(Locale.ROOT)
                                        if (ext in INTERCEPT_EXTENSIONS) {
                                            enqueueDownload(target)
                                            return true
                                        }
                                        browserUrl = target
                                        return false
                                    }
                                }
                                setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                                    enqueueDownload(url, contentDisposition, mimeType)
                                }
                                loadUrl(activeBrowserUrl)
                            }
                        },
                        update = { view ->
                            if (view.url != activeBrowserUrl) {
                                view.loadUrl(activeBrowserUrl)
                            }
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun DownloadEntryCard(
    entry: DownloadEntry,
    onTapCompleted: () -> Unit
) {
    val isRunning = entry.status == DownloadManager.STATUS_RUNNING || entry.status == DownloadManager.STATUS_PENDING
    val isComplete = entry.status == DownloadManager.STATUS_SUCCESSFUL
    val progress = if (entry.bytesTotal > 0L) {
        (entry.bytesDownloaded.toFloat() / entry.bytesTotal.toFloat()).coerceIn(0f, 1f)
    } else if (isComplete) 1f else 0f

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = isComplete, onClick = onTapCompleted),
        shape = RoundedCornerShape(16.dp),
        color = CardDark,
        border = androidx.compose.foundation.BorderStroke(1.dp, BorderSubtle)
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = entry.title,
                    color = TextPrimary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = when {
                        isComplete -> if (entry.title.endsWith(".apk", true)) "Tap to Install" else "Completed"
                        isRunning -> "\${(progress * 100).toInt()}%"
                        else -> "Failed"
                    },
                    color = when {
                        isComplete -> Color(0xFF3FB950)
                        isRunning -> AccentBlue
                        else -> Color(0xFFF85149)
                    },
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            if (isRunning) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(6.dp)
                        .clip(RoundedCornerShape(4.dp)),
                    color = AccentBlue,
                    trackColor = BgDark
                )
            }

            Text(
                text = formatSizePair(entry.bytesDownloaded, entry.bytesTotal),
                color = TextMuted,
                fontSize = 12.sp
            )
        }
    }
}

private fun formatSizePair(downloaded: Long, total: Long): String {
    fun fmt(b: Long): String {
        if (b <= 0L) return "0 B"
        val kb = b / 1024.0
        val mb = kb / 1024.0
        return when {
            mb >= 1.0 -> String.format(Locale.US, "%.1f MB", mb)
            kb >= 1.0 -> String.format(Locale.US, "%.0f KB", kb)
            else -> "$b B"
        }
    }
    return if (total > 0L) "\${fmt(downloaded)} / \${fmt(total)}" else fmt(downloaded)
}
`
    ),
    textEntry(
      ".github/workflows/build-apk.yml",
      `name: Build VEXA Android APK

on:
  workflow_dispatch:
  push:
    branches: [ main ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Set up Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.9"

      - name: Build Android APK
        run: gradle assembleDebug

      - name: Upload Downloadable APK
        uses: actions/upload-artifact@v4
        with:
          name: VEXA-Android-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`
    ),
    // Bundled custom fonts CSS inside app/src/main/assets/fonts/
    textEntry("app/src/main/assets/fonts/vexa-local-fonts.css", localFontsCss),
    // Bundled offline study reference JSON inside app/src/main/assets/data/
    textEntry("app/src/main/assets/data/offline-study-reference.json", offlineStudyJsonString),
  ];

  const addedAssetPaths = new Set<string>([
    "fonts/vexa-local-fonts.css",
    "data/offline-study-reference.json",
  ]);

  // 1. Bundle compiled dist/ files into app/src/main/assets/ if dist/ exists
  const resolvedDistDir =
    options.distDir || path.resolve(path.dirname(options.publicDir), "dist");
  const distFiles = collectDirectoryFiles(resolvedDistDir);
  for (const fileItem of distFiles) {
    if (addedAssetPaths.has(fileItem.relativePath)) continue;
    addedAssetPaths.add(fileItem.relativePath);
    if (fileItem.relativePath === "index.html") {
      const rawHtml = fs.readFileSync(fileItem.fullPath, "utf-8");
      entries.push(
        textEntry(
          "app/src/main/assets/index.html",
          rewriteHtmlForLocalAndroidAssets(rawHtml, safeUrl)
        )
      );
    } else {
      entries.push({
        name: `${rootPrefix}/app/src/main/assets/${fileItem.relativePath}`,
        content: fs.readFileSync(fileItem.fullPath),
      });
    }
  }

  // 2. Ensure all public assets (icons, splash animation, manifest) are bundled in app/src/main/assets/
  const publicFiles = collectDirectoryFiles(options.publicDir);
  for (const pubItem of publicFiles) {
    if (addedAssetPaths.has(pubItem.relativePath)) continue;
    addedAssetPaths.add(pubItem.relativePath);
    entries.push({
      name: `${rootPrefix}/app/src/main/assets/${pubItem.relativePath}`,
      content: fs.readFileSync(pubItem.fullPath),
    });
  }

  // Also copy splash animation to app/src/main/assets/splash/splash-animation.svg
  const splashSvgPath = path.join(options.publicDir, "splash-animation.svg");
  if (fs.existsSync(splashSvgPath) && !addedAssetPaths.has("splash/splash-animation.svg")) {
    addedAssetPaths.add("splash/splash-animation.svg");
    entries.push({
      name: `${rootPrefix}/app/src/main/assets/splash/splash-animation.svg`,
      content: fs.readFileSync(splashSvgPath),
    });
  }

  // 3. Fallback local index.html if dist/ had not been compiled prior to zip export
  if (!addedAssetPaths.has("index.html")) {
    entries.push(
      textEntry(
        "app/src/main/assets/index.html",
        `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>Vexa - AI</title>
    <link rel="stylesheet" href="./fonts/vexa-local-fonts.css" />
    <style>
      body { margin: 0; font-family: var(--font-sans, system-ui, sans-serif); background: #0f172a; color: #f8fafc; }
      header { padding: 14px 18px; background: #02040b; border-bottom: 1px solid #1e293b; display: flex; align-items: center; justify-content: space-between; }
      .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; letter-spacing: 0.04em; }
      .brand img { width: 32px; height: 32px; border-radius: 8px; }
      main { max-width: 720px; margin: 0 auto; padding: 20px; }
      .hero { text-align: center; padding: 24px 12px; }
      .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 16px; margin-bottom: 14px; }
      .formula { font-family: var(--font-mono, monospace); background: #02040b; padding: 10px 12px; border-radius: 8px; color: #38bdf8; margin-top: 8px; white-space: pre-wrap; }
    </style>
  </head>
  <body>
    <header>
      <div class="brand">
        <img src="./pwa-192x192.png" alt="VEXA" />
        <span>VEXA</span>
      </div>
      <span id="net-status" style="font-size: 12px; color: #38bdf8;">Local Assets Ready</span>
    </header>
    <main>
      <div class="hero">
        <h1>Hello, I am Vexa</h1>
        <p style="color: #94a3b8; font-size: 14px;">Running locally from file:///android_asset/index.html with hybrid cloud AI &amp; offline study notes.</p>
      </div>
      <div id="offline-formulas"></div>
    </main>
    <script>
      fetch("./data/offline-study-reference.json")
        .then(function(r) { return r.json(); })
        .then(function(bundle) {
          var container = document.getElementById("offline-formulas");
          if (!container || !bundle.quickFormulas) return;
          container.innerHTML = bundle.quickFormulas.map(function(f) {
            return '<div class="card"><strong>' + f.titleEn + ' (' + f.subject + ')</strong><div class="formula">' + f.formula + '</div></div>';
          }).join("");
        });
    </script>
  </body>
</html>`
      )
    );
  }

  // 4. Embed high-resolution VEXA PNG icons into Android mipmap launcher folders
  const icon192Path = path.join(options.publicDir, "pwa-192x192.png");
  const icon512Path = path.join(options.publicDir, "pwa-512x512.png");
  if (fs.existsSync(icon192Path)) {
    const icon192 = fs.readFileSync(icon192Path);
    entries.push({
      name: `${rootPrefix}/app/src/main/res/mipmap-xxhdpi/ic_launcher.png`,
      content: icon192,
    });
  }
  if (fs.existsSync(icon512Path)) {
    const icon512 = fs.readFileSync(icon512Path);
    entries.push({
      name: `${rootPrefix}/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png`,
      content: icon512,
    });
  }

  return createZipBuffer(entries);
}
