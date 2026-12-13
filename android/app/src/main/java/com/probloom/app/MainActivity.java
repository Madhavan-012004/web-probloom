package com.probloom.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    private static final int BT_PERMISSION_REQUEST = 301;
    private final BluetoothPrintBridge bluetoothPrintBridge = new BluetoothPrintBridge();
    private UsbPrintBridge usbPrintBridge;
    private UsbScaleBridge usbScaleBridge;

    // Rate-limiting for WebView renderer crash recovery to prevent infinite reload loops
    private static int rendererCrashCount = 0;
    private static long lastRendererCrashTime = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        usbPrintBridge = new UsbPrintBridge(this);
        usbScaleBridge = new UsbScaleBridge(this, getBridge().getWebView());
        requestBluetoothPermissions();
        requestCameraAndStoragePermissions();
        setupWebViewBridge();
    }

    /**
     * Request Camera and Media Storage permissions at runtime.
     * Required for file input / file chooser / camera capture across Android versions.
     */
    private void requestCameraAndStoragePermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // Android 13+ (API 33+)
            String[] perms = {
                    Manifest.permission.CAMERA,
                    Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_VIDEO
            };
            boolean missing = false;
            for (String p : perms) {
                if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                    missing = true;
                    break;
                }
            }
            if (missing) {
                ActivityCompat.requestPermissions(this, perms, 302);
            }
        } else {
            // Android 12 and below
            String[] perms = {
                    Manifest.permission.CAMERA,
                    Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
            };
            boolean missing = false;
            for (String p : perms) {
                if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                    missing = true;
                    break;
                }
            }
            if (missing) {
                ActivityCompat.requestPermissions(this, perms, 302);
            }
        }
    }

    /**
     * Request Bluetooth permissions at runtime (required for Android 12+ / API
     * 31+).
     */
    private void requestBluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+ requires BLUETOOTH_CONNECT and BLUETOOTH_SCAN
            String[] perms = {
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN
            };
            boolean allGranted = true;
            for (String p : perms) {
                if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (!allGranted) {
                ActivityCompat.requestPermissions(this, perms, BT_PERMISSION_REQUEST);
            }
        } else {
            // Android 11 and below — BLUETOOTH + ACCESS_FINE_LOCATION
            String[] perms = {
                    Manifest.permission.BLUETOOTH,
                    Manifest.permission.ACCESS_FINE_LOCATION
            };
            boolean allGranted = true;
            for (String p : perms) {
                if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (!allGranted) {
                ActivityCompat.requestPermissions(this, perms, BT_PERMISSION_REQUEST);
            }
        }
    }

    /**
     * Inject the BluetoothPrintBridge Java interface into the Capacitor WebView.
     * After this, JavaScript can call window.BluetoothPrintBridge.connect(...),
     * etc.
     * Overrides WebChromeClient to auto-grant permissions and WebViewClient to catch renderer crashes safely.
     */
    private void setupWebViewBridge() {
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            // Inject native BT & USB bridges — available as window.X in JS
            webView.addJavascriptInterface(bluetoothPrintBridge, "BluetoothPrintBridge");
            webView.addJavascriptInterface(usbPrintBridge, "UsbPrintBridge");
            webView.addJavascriptInterface(usbScaleBridge, "UsbScaleBridge");

            webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public void onPermissionRequest(PermissionRequest request) {
                    // Auto-grant all WebView permission requests (Bluetooth, camera, mic, etc.)
                    request.grant(request.getResources());
                }

                @Override
                public void onGeolocationPermissionsShowPrompt(
                        String origin, GeolocationPermissions.Callback callback) {
                    callback.invoke(origin, true, false);
                }
            });

            webView.setWebViewClient(new BridgeWebViewClient(getBridge()) {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    boolean crashed = detail != null && detail.didCrash();
                    int priority = detail != null ? detail.rendererPriorityAtExit() : -1;
                    Log.e("ProBloomNative", "WebView renderer process gone. Crashed: " + crashed + ", Priority: " + priority);

                    long now = System.currentTimeMillis();
                    if (now - lastRendererCrashTime < 15000) {
                        rendererCrashCount++;
                    } else {
                        rendererCrashCount = 1;
                    }
                    lastRendererCrashTime = now;

                    if (rendererCrashCount > 3) {
                        Log.e("ProBloomNative", "Excessive renderer process gone events (" + rendererCrashCount + " in 15s). Aborting auto-recreate to prevent infinite loop.");
                        return true;
                    }

                    // Safely recreate Activity on UI thread to instantiate a fresh WebView cleanly
                    runOnUiThread(() -> {
                        try {
                            recreate();
                        } catch (Exception e) {
                            Log.e("ProBloomNative", "Failed to recreate activity after renderer gone: " + e.getMessage());
                        }
                    });

                    // Return true to prevent Android OS from killing the host application process!
                    return true;
                }
            });
        }
    }

    @Override
    public void onDestroy() {
        try {
            if (bluetoothPrintBridge != null) {
                bluetoothPrintBridge.disconnect();
            }
            if (usbPrintBridge != null) {
                usbPrintBridge.disconnect();
            }
            if (usbScaleBridge != null) {
                usbScaleBridge.disconnect();
            }
        } catch (Exception e) {
            Log.e("ProBloomNative", "Error disconnecting hardware bridges in onDestroy: " + e.getMessage());
        }
        super.onDestroy();
    }
}
