package com.almufassir.prayerwidget;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Surface;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;

@CapacitorPlugin(
    name = "PrayerWidget",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = {
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.MODIFY_AUDIO_SETTINGS
            }
        )
    }
)
public class PrayerWidgetPlugin extends Plugin implements SensorEventListener {

    private String pendingLaunchSection = null;
    private SensorManager sensorManager = null;
    private Sensor rotationSensor = null;
    private Sensor accelSensor = null;
    private Sensor magnetSensor = null;
    private boolean compassRequested = false;
    private boolean compassRegistered = false;
    private int currentAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
    private long lastCompassEmitMs = 0L;
    private float[] gravityValues = null;
    private float[] geomagneticValues = null;
    private MediaPlayer adhanMediaPlayer = null;
    private Handler adhanHandler = null;
    private Runnable adhanMonitorRunnable = null;
    private int activeAdhanToken = 0;

    @Override
    public void load() {
        super.load();
        if (getContext() != null) {
            WidgetDataStore.notifyAllWidgets(getContext());
        }
        if (getActivity() != null && getActivity().getIntent() != null) {
            captureLaunchIntent(getActivity().getIntent(), false);
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent != null) {
            captureLaunchIntent(intent, true);
        }
    }

    private void captureLaunchIntent(Intent intent, boolean notify) {
        String section = intent.getStringExtra(WidgetDataStore.EXTRA_OPEN_SECTION);
        if (section != null && !section.isEmpty()) {
            intent.removeExtra(WidgetDataStore.EXTRA_OPEN_SECTION);
            if (notify) {
                JSObject data = new JSObject();
                data.put("section", section);
                notifyListeners("widgetAction", data);
            } else {
                pendingLaunchSection = section;
            }
        }
    }

    @PluginMethod
    public void getPendingLaunchSection(PluginCall call) {
        JSObject result = new JSObject();
        result.put("section", pendingLaunchSection);
        pendingLaunchSection = null;
        call.resolve(result);
    }

    @PluginMethod
    public void syncWidgetData(PluginCall call) {
        SharedPreferences prefs = WidgetDataStore.getPrefs(getContext());
        SharedPreferences.Editor editor = prefs.edit();

        editor.putBoolean(WidgetDataStore.KEY_HAS_DATA, true);
        editor.putString(WidgetDataStore.KEY_LANG, call.getString("lang", "ar"));
        editor.putString(WidgetDataStore.KEY_CITY, call.getString("cityLabel", ""));
        editor.putString(WidgetDataStore.KEY_HIJRI, call.getString("hijriDate", ""));
        editor.putString(WidgetDataStore.KEY_GREGORIAN, call.getString("gregorianDate", ""));

        editor.putLong(WidgetDataStore.KEY_FAJR_MS, call.getLong("fajrMs", 0L));
        editor.putLong(WidgetDataStore.KEY_SUNRISE_MS, call.getLong("sunriseMs", 0L));
        editor.putLong(WidgetDataStore.KEY_DHUHR_MS, call.getLong("dhuhrMs", 0L));
        editor.putLong(WidgetDataStore.KEY_ASR_MS, call.getLong("asrMs", 0L));
        editor.putLong(WidgetDataStore.KEY_MAGHRIB_MS, call.getLong("maghribMs", 0L));
        editor.putLong(WidgetDataStore.KEY_ISHA_MS, call.getLong("ishaMs", 0L));
        editor.putLong(WidgetDataStore.KEY_TOMORROW_FAJR_MS, call.getLong("tomorrowFajrMs", 0L));

        editor.putString(WidgetDataStore.KEY_FAJR_TIME, call.getString("fajrTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_SUNRISE_TIME, call.getString("sunriseTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_DHUHR_TIME, call.getString("dhuhrTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_ASR_TIME, call.getString("asrTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_MAGHRIB_TIME, call.getString("maghribTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_ISHA_TIME, call.getString("ishaTime", "--:--"));
        editor.putString(WidgetDataStore.KEY_TOMORROW_FAJR_TIME, call.getString("tomorrowFajrTime", "--:--"));

        editor.putString(WidgetDataStore.KEY_LAST_SURAH, call.getString("lastSurahName", "الفاتحة"));
        Integer lastAyah = call.getInt("lastAyahNumber", 1);
        Integer lastPage = call.getInt("lastMushafPage", 1);
        editor.putInt(WidgetDataStore.KEY_LAST_AYAH, lastAyah != null ? lastAyah : 1);
        editor.putInt(WidgetDataStore.KEY_LAST_PAGE, lastPage != null ? lastPage : 1);

        editor.apply();

        WidgetDataStore.notifyAllWidgets(getContext());
        call.resolve();
    }

    @PluginMethod
    public void refreshWidgets(PluginCall call) {
        WidgetDataStore.notifyAllWidgets(getContext());
        call.resolve();
    }

    @PluginMethod
    public void hasSilentPolicyAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", PrayerSilentReceiver.hasPolicyAccess(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void requestSilentPolicyAccess(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            if (getActivity() != null) {
                getActivity().startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception err) {
            call.reject("Could not open notification policy settings", err);
        }
    }

    @PluginMethod
    public void syncPrayerSilentWindows(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        JSArray windowsJs = call.getArray("windows");
        JSONArray windowsJson = windowsJs != null ? windowsJs : new JSONArray();
        PrayerSilentReceiver.scheduleEvents(getContext(), enabled, windowsJson);
        JSObject result = new JSObject();
        result.put("granted", PrayerSilentReceiver.hasPolicyAccess(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void setImmersiveFullscreen(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("fullscreen", false));
        final android.app.Activity activity = getActivity();
        if (activity == null) {
            JSObject result = new JSObject();
            result.put("active", false);
            call.resolve(result);
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                final android.view.Window window = activity.getWindow();
                if (window != null) {
                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                        final android.view.WindowInsetsController controller = window.getInsetsController();
                        if (controller != null) {
                            if (enabled) {
                                controller.hide(
                                    android.view.WindowInsets.Type.statusBars()
                                        | android.view.WindowInsets.Type.navigationBars()
                                );
                                controller.setSystemBarsBehavior(
                                    android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                                );
                            } else {
                                controller.show(
                                    android.view.WindowInsets.Type.statusBars()
                                        | android.view.WindowInsets.Type.navigationBars()
                                );
                            }
                        }
                    } else {
                        final android.view.View decorView = window.getDecorView();
                        if (enabled) {
                            decorView.setSystemUiVisibility(
                                android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                    | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                                    | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                    | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                    | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                    | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            );
                        } else {
                            decorView.setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_VISIBLE);
                        }
                    }
                }
            } catch (Exception ignored) {
                // Keep UI responsive even if window decor rejects mode change
            }
            JSObject result = new JSObject();
            result.put("active", enabled);
            call.resolve(result);
        });
    }

    private Sensor gravitySensor = null;
    private volatile boolean hasGravitySensorReading = false;
    private volatile boolean hasTrueNorthVectorReading = false;
    private volatile boolean isUprightPosture = false;
    private volatile long lastRotationVectorMs = 0L;
    private volatile int rotationAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
    private volatile int magnetAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
    private Double compassLatitude = null;
    private Double compassLongitude = null;
    private Double cachedDeclinationLat = null;
    private Double cachedDeclinationLng = null;
    private float cachedDeclinationDeg = 0.0f;
    private double smoothedSin = 0.0;
    private double smoothedCos = 0.0;
    private boolean hasSmoothedCompass = false;

    private boolean safeRegisterSensor(Sensor sensor, int preferredDelay) {
        if (sensorManager == null || sensor == null) return false;
        try {
            return sensorManager.registerListener(this, sensor, preferredDelay);
        } catch (SecurityException | RuntimeException err) {
            try {
                return sensorManager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI);
            } catch (SecurityException | RuntimeException ignored) {
                return false;
            }
        }
    }

    private boolean registerCompassSensors() {
        try {
            Context ctx = getContext();
            if (ctx == null) return false;
            if (sensorManager == null) {
                sensorManager = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
            }
            if (sensorManager == null) return false;

            rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            if (rotationSensor == null) {
                rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR);
            }
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
            gravitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY);
            magnetSensor = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);

            // Require an actual magnetometer-backed orientation source so devices without a compass
            // don't emit arbitrary relative yaw as True North.
            boolean hasMagnetBacking =
                rotationSensor != null ||
                (magnetSensor != null && (gravitySensor != null || accelSensor != null));
            if (!hasMagnetBacking) {
                compassRegistered = false;
                return false;
            }

            if (compassRegistered) {
                try {
                    sensorManager.unregisterListener(this);
                } catch (Exception ignored) {
                    // ignore
                }
                compassRegistered = false;
            }

            hasGravitySensorReading = false;
            hasTrueNorthVectorReading = false;
            isUprightPosture = false;
            lastRotationVectorMs = 0L;
            rotationAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
            magnetAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
            currentAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM;
            hasSmoothedCompass = false;
            smoothedSin = 0.0;
            smoothedCos = 0.0;

            boolean registered = false;
            if (safeRegisterSensor(rotationSensor, SensorManager.SENSOR_DELAY_GAME)) {
                registered = true;
            }
            if (safeRegisterSensor(gravitySensor, SensorManager.SENSOR_DELAY_GAME)) {
                registered = true;
            }
            if (safeRegisterSensor(accelSensor, SensorManager.SENSOR_DELAY_GAME)) {
                registered = true;
            }
            if (safeRegisterSensor(magnetSensor, SensorManager.SENSOR_DELAY_GAME)) {
                registered = true;
            }

            compassRegistered = registered;
            return compassRegistered;
        } catch (Exception err) {
            compassRegistered = false;
            return false;
        }
    }

    private void unregisterCompassSensors() {
        try {
            if (sensorManager != null && compassRegistered) {
                sensorManager.unregisterListener(this);
            }
        } catch (Exception ignored) {
            // ignore sensor cleanup exceptions
        }
        compassRegistered = false;
        hasGravitySensorReading = false;
        hasTrueNorthVectorReading = false;
        lastRotationVectorMs = 0L;
        hasSmoothedCompass = false;
        gravityValues = null;
        geomagneticValues = null;
    }

    @PluginMethod
    public void startCompass(PluginCall call) {
        boolean supported = false;
        try {
            Double lat = call.getDouble("latitude");
            Double lng = call.getDouble("longitude");
            if (lat != null && lng != null && !lat.isNaN() && !lng.isNaN()) {
                compassLatitude = lat;
                compassLongitude = lng;
            }
            compassRequested = true;
            supported = registerCompassSensors();
            if (!supported) {
                compassRequested = false;
            }
        } catch (Exception ignored) {
            compassRequested = false;
            supported = false;
        }
        JSObject result = new JSObject();
        result.put("supported", supported);
        call.resolve(result);
    }

    @PluginMethod
    public void stopCompass(PluginCall call) {
        compassRequested = false;
        unregisterCompassSensors();
        call.resolve();
    }

    private boolean isMicrophoneGranted() {
        Context ctx = getContext();
        if (ctx != null && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            boolean recGranted =
                ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
            if (recGranted) {
                return true;
            }
        }
        return getPermissionState("microphone") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void hasMicrophonePermission(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", isMicrophoneGranted());
        call.resolve(result);
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        if (isMicrophoneGranted()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("microphone", call, "microphonePermissionsCallback");
    }

    @PermissionCallback
    private void microphonePermissionsCallback(PluginCall call) {
        if (call == null) return;
        JSObject result = new JSObject();
        result.put("granted", isMicrophoneGranted());
        call.resolve(result);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        unregisterCompassSensors();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (compassRequested && !compassRegistered) {
            registerCompassSensors();
        }
    }

    private synchronized void releaseAdhanPlayer(boolean notifyEnded, int expectedToken) {
        if (expectedToken >= 0 && expectedToken != activeAdhanToken) {
            return;
        }
        activeAdhanToken += 1;
        if (adhanHandler != null && adhanMonitorRunnable != null) {
            adhanHandler.removeCallbacks(adhanMonitorRunnable);
        }
        adhanMonitorRunnable = null;
        if (adhanMediaPlayer != null) {
            try {
                if (adhanMediaPlayer.isPlaying()) {
                    adhanMediaPlayer.stop();
                }
            } catch (Exception ignored) {
                // ignore stop errors on already-ended players
            }
            try {
                adhanMediaPlayer.release();
            } catch (Exception ignored) {
                // ignore release errors
            }
            adhanMediaPlayer = null;
        }
        if (notifyEnded) {
            notifyListeners("adhanEnded", new JSObject());
        }
    }

    @PluginMethod
    public void playAdhanNative(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            JSObject res = new JSObject();
            res.put("started", false);
            call.resolve(res);
            return;
        }

        String muezzinId = call.getString("muezzinId", "makkah");
        String mode = call.getString("mode", "full");

        final String rawName;
        final long fadeStartMs;
        final long twoTakbirsEndMs;
        if ("madinah".equals(muezzinId)) {
            rawName = "adhan_madinah";
            fadeStartMs = 8800L;
            twoTakbirsEndMs = 9450L;
        } else if ("egypt".equals(muezzinId)) {
            rawName = "adhan_egypt";
            fadeStartMs = 13000L;
            twoTakbirsEndMs = 14000L;
        } else {
            rawName = "adhan_makkah";
            fadeStartMs = 11400L;
            twoTakbirsEndMs = 12400L;
        }

        int resId = ctx.getResources().getIdentifier(rawName, "raw", ctx.getPackageName());
        if (resId == 0) {
            JSObject res = new JSObject();
            res.put("started", false);
            call.resolve(res);
            return;
        }

        releaseAdhanPlayer(false, -1);

        final int playbackToken;
        synchronized (this) {
            playbackToken = activeAdhanToken;
        }

        MediaPlayer mp = null;
        try {
            mp = new MediaPlayer();
            mp.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            );
            try (AssetFileDescriptor afd = ctx.getResources().openRawResourceFd(resId)) {
                if (afd == null) {
                    mp.release();
                    JSObject res = new JSObject();
                    res.put("started", false);
                    call.resolve(res);
                    return;
                }
                mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            }
            mp.prepare();
            mp.setVolume(1.0f, 1.0f);
            mp.setOnCompletionListener(player -> releaseAdhanPlayer(true, playbackToken));
            mp.setOnErrorListener((player, what, extra) -> {
                releaseAdhanPlayer(true, playbackToken);
                return true;
            });

            synchronized (this) {
                if (playbackToken != activeAdhanToken) {
                    mp.release();
                    JSObject res = new JSObject();
                    res.put("started", false);
                    call.resolve(res);
                    return;
                }
                adhanMediaPlayer = mp;
            }

            mp.start();

            if ("takbir_only".equals(mode)) {
                if (adhanHandler == null) {
                    adhanHandler = new Handler(Looper.getMainLooper());
                }
                final MediaPlayer activeMp = mp;
                adhanMonitorRunnable = new Runnable() {
                    @Override
                    public void run() {
                        synchronized (PrayerWidgetPlugin.this) {
                            if (playbackToken != activeAdhanToken || adhanMediaPlayer != activeMp) {
                                return;
                            }
                            try {
                                if (!activeMp.isPlaying()) {
                                    return;
                                }
                                long posMs = activeMp.getCurrentPosition();
                                if (posMs >= twoTakbirsEndMs) {
                                    releaseAdhanPlayer(true, playbackToken);
                                    return;
                                }
                                if (posMs >= fadeStartMs) {
                                    float span = Math.max(200.0f, (float) (twoTakbirsEndMs - fadeStartMs));
                                    float ratio = Math.max(0.0f, 1.0f - ((posMs - fadeStartMs) / span));
                                    activeMp.setVolume(ratio, ratio);
                                }
                            } catch (Exception ignored) {
                                releaseAdhanPlayer(true, playbackToken);
                                return;
                            }
                        }
                        if (adhanHandler != null) {
                            adhanHandler.postDelayed(this, 50L);
                        }
                    }
                };
                adhanHandler.postDelayed(adhanMonitorRunnable, 50L);
            }

            JSObject res = new JSObject();
            res.put("started", true);
            call.resolve(res);
        } catch (Exception err) {
            if (mp != null) {
                try {
                    mp.release();
                } catch (Exception ignored) {
                    // ignore
                }
            }
            synchronized (this) {
                if (adhanMediaPlayer == mp) {
                    adhanMediaPlayer = null;
                }
            }
            JSObject res = new JSObject();
            res.put("started", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void stopAdhanNative(PluginCall call) {
        releaseAdhanPlayer(false, -1);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        compassRequested = false;
        unregisterCompassSensors();
        releaseAdhanPlayer(false, -1);
        super.handleOnDestroy();
    }

    private int getScreenDisplayRotation() {
        try {
            if (getActivity() != null) {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R && getActivity().getDisplay() != null) {
                    return getActivity().getDisplay().getRotation();
                }
                WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
                if (wm != null && wm.getDefaultDisplay() != null) {
                    return wm.getDefaultDisplay().getRotation();
                }
            }
        } catch (Exception ignored) {
            // default rotation 0
        }
        return Surface.ROTATION_0;
    }

    private void emitRemappedAzimuth(float[] rotMat) {
        if (rotMat == null || rotMat.length < 9) return;

        try {
            // rotMat transforms device coordinates (X right, Y top, Z out of screen) to
            // world ENU coordinates (Row0=East, Row1=North, Row2=Up).
            float screenUp = rotMat[8];
            float absScreenUp = Math.abs(screenUp);
            if (!isUprightPosture && absScreenUp < 0.55f) {
                isUprightPosture = true;
            } else if (isUprightPosture && absScreenUp > 0.70f) {
                isUprightPosture = false;
            }

            double fwdE;
            double fwdN;
            if (isUprightPosture) {
                // Upright holding posture: forward azimuth is out the back of the device (-Z_dev),
                // invariant across portrait/landscape display rotations and free of gimbal lock.
                fwdE = -rotMat[2];
                fwdN = -rotMat[5];
            } else {
                // Flat or gently tilted posture: project top edge of current screen orientation onto horizontal ENU.
                switch (getScreenDisplayRotation()) {
                    case Surface.ROTATION_90:
                        fwdE = rotMat[0];
                        fwdN = rotMat[3];
                        break;
                    case Surface.ROTATION_180:
                        fwdE = -rotMat[1];
                        fwdN = -rotMat[4];
                        break;
                    case Surface.ROTATION_270:
                        fwdE = -rotMat[0];
                        fwdN = -rotMat[3];
                        break;
                    default:
                        fwdE = rotMat[1];
                        fwdN = rotMat[4];
                        break;
                }
            }

            if (Math.hypot(fwdE, fwdN) < 0.15) {
                return;
            }

            double magAzimuthDeg = (Math.toDegrees(Math.atan2(fwdE, fwdN)) + 360.0) % 360.0;
            if (Double.isNaN(magAzimuthDeg) || Double.isInfinite(magAzimuthDeg)) {
                return;
            }

            // Convert Magnetic North -> True North using cached geomagnetic declination when location is known
            double trueAzimuthDeg = magAzimuthDeg;
            if (compassLatitude != null && compassLongitude != null) {
                if (
                    cachedDeclinationLat == null ||
                    cachedDeclinationLng == null ||
                    Math.abs(cachedDeclinationLat - compassLatitude) > 0.01 ||
                    Math.abs(cachedDeclinationLng - compassLongitude) > 0.01
                ) {
                    GeomagneticField geoField = new GeomagneticField(
                        compassLatitude.floatValue(),
                        compassLongitude.floatValue(),
                        0.0f,
                        System.currentTimeMillis()
                    );
                    cachedDeclinationDeg = geoField.getDeclination();
                    cachedDeclinationLat = compassLatitude;
                    cachedDeclinationLng = compassLongitude;
                }
                trueAzimuthDeg = (magAzimuthDeg + cachedDeclinationDeg + 360.0) % 360.0;
            }

            // Circular EMA low-pass smoothing on every sample before throttling UI events
            double rad = Math.toRadians(trueAzimuthDeg);
            double s = Math.sin(rad);
            double c = Math.cos(rad);
            if (!hasSmoothedCompass) {
                smoothedSin = s;
                smoothedCos = c;
                hasSmoothedCompass = true;
            } else {
                smoothedSin = 0.72 * smoothedSin + 0.28 * s;
                smoothedCos = 0.72 * smoothedCos + 0.28 * c;
            }

            long now = android.os.SystemClock.elapsedRealtime();
            if (now - lastCompassEmitMs < 40L) return;
            lastCompassEmitMs = now;

            double smoothedAzimuth = (Math.toDegrees(Math.atan2(smoothedSin, smoothedCos)) + 360.0) % 360.0;
            if (Double.isNaN(smoothedAzimuth) || Double.isInfinite(smoothedAzimuth)) {
                return;
            }

            JSObject payload = new JSObject();
            payload.put("heading", smoothedAzimuth);
            payload.put("accuracy", currentAccuracy);
            notifyListeners("compassReading", payload);
        } catch (Exception ignored) {
            // Protect UI from malformed OEM sensor matrices
        }
    }

    private void tryComputeAndEmitAzimuth() {
        float[] g = this.gravityValues;
        float[] m = this.geomagneticValues;
        if (g == null || m == null || g.length < 3 || m.length < 3) return;
        float[] r = new float[9];
        float[] iMat = new float[9];
        try {
            if (SensorManager.getRotationMatrix(r, iMat, g, m)) {
                emitRemappedAzimuth(r);
            }
        } catch (Exception ignored) {
            // ignore transient invalid matrices
        }
    }

    private boolean isRotationVectorActive(long nowMs) {
        return hasTrueNorthVectorReading
            && rotationAccuracy > SensorManager.SENSOR_STATUS_UNRELIABLE
            && (nowMs - lastRotationVectorMs) < 900L;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!compassRequested || event == null || event.sensor == null || event.values == null) return;
        try {
            int type = event.sensor.getType();
            long nowMs = android.os.SystemClock.elapsedRealtime();
            if (type == Sensor.TYPE_MAGNETIC_FIELD) {
                if (event.values.length < 3) return;
                magnetAccuracy = event.accuracy;
                geomagneticValues = new float[] { event.values[0], event.values[1], event.values[2] };
                if (!isRotationVectorActive(nowMs)) {
                    currentAccuracy = magnetAccuracy;
                    tryComputeAndEmitAzimuth();
                }
            } else if (type == Sensor.TYPE_GRAVITY) {
                if (event.values.length < 3) return;
                hasGravitySensorReading = true;
                gravityValues = new float[] { event.values[0], event.values[1], event.values[2] };
                if (!isRotationVectorActive(nowMs)) {
                    tryComputeAndEmitAzimuth();
                }
            } else if (type == Sensor.TYPE_ACCELEROMETER) {
                if (event.values.length < 3) return;
                if (!hasGravitySensorReading) {
                    float[] prev = this.gravityValues;
                    if (prev == null || prev.length < 3) {
                        gravityValues = new float[] { event.values[0], event.values[1], event.values[2] };
                    } else {
                        final float alpha = 0.8f;
                        gravityValues = new float[] {
                            alpha * prev[0] + (1f - alpha) * event.values[0],
                            alpha * prev[1] + (1f - alpha) * event.values[1],
                            alpha * prev[2] + (1f - alpha) * event.values[2]
                        };
                    }
                    if (!isRotationVectorActive(nowMs)) {
                        tryComputeAndEmitAzimuth();
                    }
                }
            } else if (
                type == Sensor.TYPE_ROTATION_VECTOR ||
                type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR
            ) {
                if (event.values.length < 3) return;
                rotationAccuracy = event.accuracy;
                if (
                    event.accuracy == SensorManager.SENSOR_STATUS_UNRELIABLE &&
                    magnetSensor != null &&
                    magnetAccuracy > SensorManager.SENSOR_STATUS_UNRELIABLE
                ) {
                    return;
                }
                int vecLen = Math.min(event.values.length, 4);
                float[] rotVec = new float[vecLen];
                for (int i = 0; i < vecLen; i++) {
                    float val = event.values[i];
                    if (Float.isNaN(val) || Float.isInfinite(val)) {
                        return;
                    }
                    rotVec[i] = val;
                }
                hasTrueNorthVectorReading = true;
                lastRotationVectorMs = nowMs;
                currentAccuracy =
                    magnetSensor != null ? Math.min(magnetAccuracy, event.accuracy) : event.accuracy;
                float[] r = new float[9];
                SensorManager.getRotationMatrixFromVector(r, rotVec);
                emitRemappedAzimuth(r);
            }
        } catch (Exception ignored) {
            // Never allow malformed sensor events to crash the Android app
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        if (sensor == null) return;
        try {
            int type = sensor.getType();
            if (type == Sensor.TYPE_MAGNETIC_FIELD) {
                magnetAccuracy = accuracy;
                currentAccuracy = accuracy;
            } else if (
                type == Sensor.TYPE_ROTATION_VECTOR ||
                type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR
            ) {
                rotationAccuracy = accuracy;
                currentAccuracy = magnetSensor != null ? Math.min(magnetAccuracy, accuracy) : accuracy;
            }
        } catch (Exception ignored) {
            // ignore
        }
    }
}
