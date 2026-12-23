package com.neonsurvivor.x1200;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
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
 * Two modes, switched by ONE line: the `game_url` string in
 * app/res/values/strings.xml.
 *
 *  - Empty (default): loads the game bundled in assets/www — solo play
 *    works fully offline. Squadron needs a server, so it stays
 *    unavailable until a published URL is set.
 *  - Set to your published game URL (e.g. "https://neon-survivor.example.com/"):
 *    loads the live game, so squadron online play works too.
 *
 * Bundled mode does NOT load file:///android_asset/... directly: the
 * game bundle is an ES module, and Chromium blocks module scripts (and
 * crossorigin stylesheets) on file:// under CORS (origin "null"), which
 * left v1.0 on a blank screen. Instead the bundled files are served
 * through shouldInterceptRequest under a local https origin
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

    private WebView webView;
    private String gameUrl = "";
    private String entryUrl = BUNDLED_ENTRY;
    private boolean showingErrorPage = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);

        gameUrl = getString(R.string.game_url).trim();
        entryUrl = gameUrl.isEmpty() ? BUNDLED_ENTRY : gameUrl;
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
                String url = request.getUrl().toString();
                // Bundled game and the published game stay inside the app.
                if (url.startsWith("https://" + ASSET_HOST + "/")
                        || url.startsWith("blob:") || url.startsWith("data:")
                        || url.startsWith("about:")
                        || (!gameUrl.isEmpty() && url.startsWith(gameUrl))) {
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
                if (request.isForMainFrame()) showErrorPage();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse errorResponse) {
                Log.e(TAG, "http " + errorResponse.getStatusCode()
                        + " for " + request.getUrl());
                if (request.isForMainFrame() && !showingErrorPage) showErrorPage();
            }
        });

        webView.loadUrl(entryUrl);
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

    /** Never a dead blank screen: explain and offer a one-tap retry. */
    private void showErrorPage() {
        if (showingErrorPage || webView == null) return;
        showingErrorPage = true;
        String hint = gameUrl.isEmpty()
                ? "The bundled game could not start. Tap retry — if it keeps "
                        + "happening, reinstall the app."
                : "Check your connection, then tap retry.";
        String html = "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                + "</head><body style=\"margin:0;background:#070b14;color:#e8eef7;"
                + "font-family:sans-serif;display:flex;flex-direction:column;align-items:center;"
                + "justify-content:center;min-height:100vh;gap:14px;text-align:center;padding:24px;"
                + "box-sizing:border-box\">"
                + "<div style=\"font-size:24px;font-weight:900\">NEON "
                + "<span style=\"color:#22d3ee\">SURVIVOR</span> X1200</div>"
                + "<p style=\"color:#9fb2c8;max-width:340px\">" + hint + "</p>"
                + "<a href=\"" + entryUrl + "\" style=\"background:#22d3ee;color:#04222b;"
                + "font-weight:900;text-decoration:none;padding:16px 32px;border-radius:14px\">"
                + "RETRY</a></body></html>";
        webView.loadDataWithBaseURL(entryUrl, html, "text/html", "UTF-8", null);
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
