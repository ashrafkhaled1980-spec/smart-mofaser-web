# Add project specific ProGuard rules here.
# Keep Capacitor bridge, plugins, and native widgets intact in release builds.

-keep class com.getcapacitor.** { *; }
-keep class com.almufassir.** { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
