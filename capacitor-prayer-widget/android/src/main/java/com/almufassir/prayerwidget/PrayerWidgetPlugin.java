package com.almufassir.prayerwidget;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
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
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "PrayerWidget")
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

    private Sensor gyroSensor = null;
    private Sensor gravitySensor = null;
    private Sensor gameRotationSensor = null;
    private Sensor linAccelSensor = null;

    private boolean registerCompassSensors() {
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
        gameRotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
        accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        gravitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY);
        magnetSensor = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);
        gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        linAccelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION);

        if (compassRegistered) {
            sensorManager.unregisterListener(this);
            compassRegistered = false;
        }

        boolean registered = false;
        if (rotationSensor != null) {
            sensorManager.registerListener(this, rotationSensor, SensorManager.SENSOR_DELAY_UI);
            registered = true;
        }
        if (gameRotationSensor != null) {
            sensorManager.registerListener(this, gameRotationSensor, SensorManager.SENSOR_DELAY_UI);
            registered = true;
        }
        if (accelSensor != null) {
            sensorManager.registerListener(this, accelSensor, SensorManager.SENSOR_DELAY_UI);
            registered = true;
        }
        if (gravitySensor != null) {
            sensorManager.registerListener(this, gravitySensor, SensorManager.SENSOR_DELAY_UI);
            registered = true;
        }
        if (magnetSensor != null) {
            sensorManager.registerListener(this, magnetSensor, SensorManager.SENSOR_DELAY_UI);
            registered = true;
        }
        if (gyroSensor != null) {
            sensorManager.registerListener(this, gyroSensor, SensorManager.SENSOR_DELAY_FASTEST);
            registered = true;
        }
        if (linAccelSensor != null) {
            sensorManager.registerListener(this, linAccelSensor, SensorManager.SENSOR_DELAY_FASTEST);
            registered = true;
        }

        compassRegistered = registered;
        return compassRegistered;
    }

    private void unregisterCompassSensors() {
        if (sensorManager != null && compassRegistered) {
            sensorManager.unregisterListener(this);
            compassRegistered = false;
        }
        gravityValues = null;
        geomagneticValues = null;
    }

    @PluginMethod
    public void startCompass(PluginCall call) {
        compassRequested = true;
        boolean supported = registerCompassSensors();
        if (!supported) {
            compassRequested = false;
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
        long now = android.os.SystemClock.elapsedRealtime();
        if (now - lastCompassEmitMs < 40L) return;
        lastCompassEmitMs = now;

        int remapX = SensorManager.AXIS_X;
        int remapY = SensorManager.AXIS_Y;

        // Automatic posture detection for tilt compensation:
        // If gravity Z is smaller than gravity Y in magnitude, the device is held upright/vertical in hand.
        if (gravityValues != null && Math.abs(gravityValues[2]) < Math.abs(gravityValues[1])) {
            remapX = SensorManager.AXIS_X;
            remapY = SensorManager.AXIS_Z;
        }

        switch (getScreenDisplayRotation()) {
            case Surface.ROTATION_90:
                remapX = SensorManager.AXIS_Y;
                remapY = SensorManager.AXIS_MINUS_X;
                break;
            case Surface.ROTATION_180:
                remapX = SensorManager.AXIS_MINUS_X;
                remapY = SensorManager.AXIS_MINUS_Y;
                break;
            case Surface.ROTATION_270:
                remapX = SensorManager.AXIS_MINUS_Y;
                remapY = SensorManager.AXIS_X;
                break;
            default:
                break;
        }

        float[] remapped = new float[9];
        float[] orientation = new float[3];
        if (!SensorManager.remapCoordinateSystem(rotMat, remapX, remapY, remapped)) {
            remapped = rotMat;
        }
        SensorManager.getOrientation(remapped, orientation);
        double azimuthDeg = (Math.toDegrees(orientation[0]) + 360.0) % 360.0;

        JSObject payload = new JSObject();
        payload.put("heading", azimuthDeg);
        payload.put("accuracy", currentAccuracy);
        notifyListeners("compassReading", payload);
    }

    private void tryComputeAndEmitAzimuth() {
        if (gravityValues == null || geomagneticValues == null) return;
        float[] r = new float[9];
        float[] iMat = new float[9];
        if (SensorManager.getRotationMatrix(r, iMat, gravityValues, geomagneticValues)) {
            emitRemappedAzimuth(r);
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!compassRequested || event == null || event.sensor == null) return;
        int type = event.sensor.getType();
        if (type == Sensor.TYPE_MAGNETIC_FIELD) {
            currentAccuracy = event.accuracy;
            geomagneticValues = event.values.clone();
            tryComputeAndEmitAzimuth();
        } else if (type == Sensor.TYPE_ACCELEROMETER || type == Sensor.TYPE_GRAVITY) {
            gravityValues = event.values.clone();
            tryComputeAndEmitAzimuth();
        } else if (
            type == Sensor.TYPE_ROTATION_VECTOR ||
            type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR ||
            type == Sensor.TYPE_GAME_ROTATION_VECTOR
        ) {
            if (magnetSensor == null) {
                currentAccuracy = event.accuracy;
            }
            float[] r = new float[9];
            SensorManager.getRotationMatrixFromVector(r, event.values);
            emitRemappedAzimuth(r);
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        if (sensor == null) return;
        int type = sensor.getType();
        if (
            type == Sensor.TYPE_MAGNETIC_FIELD ||
            type == Sensor.TYPE_ROTATION_VECTOR ||
            type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR ||
            type == Sensor.TYPE_GAME_ROTATION_VECTOR
        ) {
            currentAccuracy = accuracy;
        }
    }
}
