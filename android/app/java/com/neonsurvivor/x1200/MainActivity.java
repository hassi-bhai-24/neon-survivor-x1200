package com.neonsurvivor.x1200;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Neon Survivor X1200 — Android app.
 *
 * Hybrid mode (v1.2+): the app always starts on the game bundled in
 * assets/www, so solo play works fully offline. Squadron needs the room
 * server, which only the published online game has — so tapping CREATE
 * ROOM / JOIN in the bundled game calls the NeonNative bridge, and the
 * app opens the published game (the `game_url` string in
 * app/res/values/strings.xml) inside this same WebView with a
 * #create / #join=CODE hash; the online game finishes the tap, landing
 * in the same room a friend joins from the web link or another phone.
 * Android Back returns to the bundled solo game. Only when the phone is
 * truly offline does squadron show a "needs internet" page (with a
 * one-tap solo fallback) instead of a dead "Network error".
 *
 * Bundled files are NOT loaded from file:///android_asset/... directly:
 * the game bundle is an ES module, and Chromium blocks module scripts
 * (and crossorigin stylesheets) on file:// under CORS (origin "null"),
 * which left v1.0 on a blank screen. Instead the bundled files are
 * served through shouldInterceptRequest under a local https origin
 * (https://appassets.androidplatform.net/assets/...), the same pattern
 * as androidx WebViewAssetLoader — modules, CSS, localStorage and
 * fetch all behave exactly like a real website, with no network.
 */
public class MainActivity extends Activity {

    private static final String TAG = "NeonSurvivor";
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String ASSET_PREFIX = "/assets/";
    private static final String BUNDLED_ENTRY =
            "https://" + ASSET_HOST + ASSET_PREFIX + "index.html";
    // Message-page links back to the bundled game carry a query so the
    // tap always navigates (the message page itself sits on
    // BUNDLED_ENTRY as its base URL).
    private static final String BUNDLED_SOLO = BUNDLED_ENTRY + "?solo=1";

    private WebView webView;
    private String gameUrl = "";
    private String lastSquadronIntent = "squadron";
    private boolean showingErrorPage = false;

    /**
     * Bridge the bundled game calls on CREATE ROOM / JOIN. It only ever
     * navigates to the fixed published URL or the bundled entry, so
     * exposing it to pages loaded in this WebView is harmless; the game
     * itself only uses it from the bundled (appassets) origin.
     */
    public class NeonBridge {
        @JavascriptInterface
        public void openSquadron(final String intent) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openOnlineSquadron(intent);
                }
            });
        }

        @JavascriptInterface
        public void openSolo() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) webView.loadUrl(BUNDLED_ENTRY);
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);

        gameUrl = getString(R.string.game_url).trim();
        webView = findViewById(R.id.webview);
        webView.setBackgroundColor(0xFF070B14);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        // Bundled files come through shouldInterceptRequest, not file://,
        // so file access stays off.
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(false);
        settings.setSupportZoom(false);
        settings.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        webView.addJavascriptInterface(new NeonBridge(), "NeonNative");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d(TAG, "console: " + message.message()
                        + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(
                    WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!ASSET_HOST.equals(url.getHost())) return null;
                return serveBundledAsset(url.getPath());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();
                String host = uri.getHost() == null ? "" : uri.getHost();
                // Bundled game and the published online game (including
                // its redirects on the same site) stay inside the app.
                if (url.startsWith("https://" + ASSET_HOST + "/")
                        || url.startsWith("blob:") || url.startsWith("data:")
                        || url.startsWith("about:")
                        || (!gameUrl.isEmpty() && url.startsWith(gameUrl))
                        || host.equals("muse.ai") || host.endsWith(".muse.ai")) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                Log.e(TAG, "load error " + error.getErrorCode() + " "
                        + error.getDescription() + " for " + request.getUrl());
                if (!request.isForMainFrame()) return;
                if (ASSET_HOST.equals(request.getUrl().getHost())) {
                    showBundledErrorPage();
                } else {
                    showSquadronErrorPage();
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse errorResponse) {
                Log.e(TAG, "http " + errorResponse.getStatusCode()
                        + " for " + request.getUrl());
                if (!request.isForMainFrame() || showingErrorPage) return;
                if (ASSET_HOST.equals(request.getUrl().getHost())) {
                    showBundledErrorPage();
                } else {
                    showSquadronErrorPage();
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler,
                                           SslError error) {
                Log.e(TAG, "ssl error " + error.getPrimaryError() + " for " + error.getUrl());
                handler.cancel();
                showSquadronErrorPage();
            }
        });

        // Always start bundled: instant menu, solo offline. Squadron
        // opens the online game on demand via the bridge.
        webView.loadUrl(BUNDLED_ENTRY);
    }

    /**
     * Opens the published online game for squadron, carrying the tap's
     * intent (#create or #join=CODE) so the room opens automatically.
     * Offline phones get a short "needs internet" page with a solo
     * fallback instead of a network error inside the game.
     */
    private void openOnlineSquadron(String rawIntent) {
        if (webView == null) return;
        String intent = sanitizeIntent(rawIntent);
        lastSquadronIntent = intent;
        if (gameUrl.isEmpty()) {
            showMessagePage(
                    "Squadron needs internet.",
                    "Online rooms are not set up in this build. Solo works offline.",
                    "PLAY SOLO OFFLINE", BUNDLED_SOLO, null, null);
            return;
        }
        if (!isOnline()) {
            showMessagePage(
                    "Squadron needs internet.",
                    "Turn on Wi-Fi or mobile data, then tap retry. Solo works offline.",
                    "RETRY SQUADRON", gameUrl + "#" + intent,
                    "PLAY SOLO OFFLINE", BUNDLED_SOLO);
            return;
        }
        webView.loadUrl(gameUrl + "#" + intent);
    }

    /** Only #create, #squadron or #join=CODE ever reach the URL. */
    private static String sanitizeIntent(String raw) {
        if (raw == null) return "squadron";
        String intent = raw.trim();
        if (intent.equals("create") || intent.equals("squadron")) return intent;
        if (intent.startsWith("join=")) {
            String code = intent.substring(5).toUpperCase().replaceAll("[^A-Z0-9]", "");
            if (code.length() > 8) code = code.substring(0, 8);
            if (code.length() >= 4) return "join=" + code;
        }
        return "squadron";
    }

    private boolean isOnline() {
        try {
            ConnectivityManager cm =
                    (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network network = cm.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            return caps != null
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            // Never block squadron on a flaky connectivity check; the
            // load error page covers a genuinely dead connection.
            return true;
        }
    }

    /** Serves assets/www/<path> for https://appassets.../assets/<path>. */
    private WebResourceResponse serveBundledAsset(String rawPath) {
        String path = rawPath == null ? "" : rawPath;
        if (path.startsWith(ASSET_PREFIX)) path = path.substring(ASSET_PREFIX.length());
        if (path.isEmpty() || path.endsWith("/")) path += "index.html";
        // No escaping the bundled folder.
        if (path.contains("..") || path.startsWith("/")) return notFound(path);
        try {
            InputStream body = getAssets().open("www/" + path);
            Map<String, String> headers = new HashMap<>();
            // Local files: never serve a stale shell after an app update.
            headers.put("Cache-Control", "no-store");
            headers.put("Access-Control-Allow-Origin", "*");
            String mime = mimeType(path);
            String encoding = mime.startsWith("text/")
                    || mime.equals("application/javascript")
                    || mime.equals("application/json")
                    || mime.equals("application/manifest+json")
                    ? "UTF-8" : null;
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, body);
        } catch (IOException e) {
            Log.e(TAG, "bundled asset missing: www/" + path);
            return notFound(path);
        }
    }

    private WebResourceResponse notFound(String path) {
        byte[] body = ("Not found: " + path).getBytes(StandardCharsets.UTF_8);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                headers, new ByteArrayInputStream(body));
    }

    private static String mimeType(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".wav")) return "audio/wav";
        return "application/octet-stream";
    }

    private void showBundledErrorPage() {
        showMessagePage(
                "The game could not start.",
                "Tap retry — if it keeps happening, reinstall the app.",
                "RETRY", BUNDLED_SOLO, null, null);
    }

    private void showSquadronErrorPage() {
        String retryUrl = gameUrl.isEmpty()
                ? BUNDLED_SOLO
                : gameUrl + "#" + lastSquadronIntent;
        showMessagePage(
                "Squadron needs internet.",
                "Check your connection, then tap retry. Solo works offline.",
                "RETRY SQUADRON", retryUrl,
                "PLAY SOLO OFFLINE", BUNDLED_SOLO);
    }

    /** Never a dead blank screen: explain and offer one-tap ways out. */
    private void showMessagePage(String title, String hint,
                                 String primaryLabel, String primaryUrl,
                                 String secondaryLabel, String secondaryUrl) {
        if (showingErrorPage || webView == null) return;
        showingErrorPage = true;
        String secondary = (secondaryLabel == null || secondaryUrl == null) ? ""
                : "<a href=\"" + secondaryUrl + "\" style=\"background:#101a29;color:#e8eef7;"
                + "border:1px solid #2b435f;font-weight:800;text-decoration:none;"
                + "padding:16px 32px;border-radius:14px\">" + secondaryLabel + "</a>";
        String html = "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                + "</head><body style=\"margin:0;background:#070b14;color:#e8eef7;"
                + "font-family:sans-serif;display:flex;flex-direction:column;align-items:center;"
                + "justify-content:center;min-height:100vh;gap:14px;text-align:center;padding:24px;"
                + "box-sizing:border-box\">"
                + "<div style=\"font-size:24px;font-weight:900\">NEON "
                + "<span style=\"color:#22d3ee\">SURVIVOR</span> X1200</div>"
                + "<div style=\"font-size:18px;font-weight:800\">" + title + "</div>"
                + "<p style=\"color:#9fb2c8;max-width:340px;margin:0\">" + hint + "</p>"
                + "<a href=\"" + primaryUrl + "\" style=\"background:#22d3ee;color:#04222b;"
                + "font-weight:900;text-decoration:none;padding:16px 32px;border-radius:14px\">"
                + primaryLabel + "</a>"
                + secondary
                + "</body></html>";
        webView.loadDataWithBaseURL(BUNDLED_ENTRY, html, "text/html", "UTF-8", null);
        // Allow the retry navigation to surface a fresh error if it fails again.
        webView.postDelayed(new Runnable() {
            @Override
            public void run() {
                showingErrorPage = false;
            }
        }, 3000);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Back from the online squadron game returns to the bundled
        // solo game (it is the previous history entry).
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
