package com.almufassir.prayerwidget;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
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

    @Override
    public void load() {
        super.load();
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
        accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        magnetSensor = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);

        if (compassRegistered) {
            sensorManager.unregisterListener(this);
            compassRegistered = false;
        }

        if (rotationSensor != null) {
            compassRegistered = sensorManager.registerListener(this, rotationSensor, SensorManager.SENSOR_DELAY_UI);
            if (magnetSensor != null) {
                sensorManager.registerListener(this, magnetSensor, SensorManager.SENSOR_DELAY_UI);
            }
            return compassRegistered;
        }
        if (accelSensor != null && magnetSensor != null) {
            boolean okA = sensorManager.registerListener(this, accelSensor, SensorManager.SENSOR_DELAY_UI);
            boolean okM = sensorManager.registerListener(this, magnetSensor, SensorManager.SENSOR_DELAY_UI);
            compassRegistered = okA && okM;
            return compassRegistered;
        }
        return false;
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

    @Override
    protected void handleOnDestroy() {
        compassRequested = false;
        unregisterCompassSensors();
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
        if (now - lastCompassEmitMs < 60L) return;
        lastCompassEmitMs = now;

        int remapX = SensorManager.AXIS_X;
        int remapY = SensorManager.AXIS_Y;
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

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!compassRequested || event == null || event.sensor == null) return;
        int type = event.sensor.getType();
        if (type == Sensor.TYPE_MAGNETIC_FIELD) {
            currentAccuracy = event.accuracy;
            geomagneticValues = event.values.clone();
            if (rotationSensor == null && gravityValues != null) {
                float[] r = new float[9];
                float[] iMat = new float[9];
                if (SensorManager.getRotationMatrix(r, iMat, gravityValues, geomagneticValues)) {
                    emitRemappedAzimuth(r);
                }
            }
        } else if (type == Sensor.TYPE_ACCELEROMETER) {
            gravityValues = event.values.clone();
            if (rotationSensor == null && geomagneticValues != null) {
                float[] r = new float[9];
                float[] iMat = new float[9];
                if (SensorManager.getRotationMatrix(r, iMat, gravityValues, geomagneticValues)) {
                    emitRemappedAzimuth(r);
                }
            }
        } else if (type == Sensor.TYPE_ROTATION_VECTOR || type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR) {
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
        if (sensor.getType() == Sensor.TYPE_MAGNETIC_FIELD
                || (magnetSensor == null
                && (sensor.getType() == Sensor.TYPE_ROTATION_VECTOR
                || sensor.getType() == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR))) {
            currentAccuracy = accuracy;
        }
    }
}
