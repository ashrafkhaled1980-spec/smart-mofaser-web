import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compass, MapPin, RotateCcw, Search, Volume2, VolumeX } from "lucide-react";
import {
  ADHKAR_CATEGORIES,
  ADHKAR_ITEMS,
  ASMA_UL_HUSNA,
  TASBIH_PRESETS,
  TASBIH_PRESETS_EN,
} from "../data/citiesAndAdhkar";
import { Capacitor } from "@capacitor/core";
import type { ComputedPrayerTimes, DhikrItem } from "../types/islamic";
import { playSoftClick, requestAndPlayGeminiTts, stopActiveTts } from "../utils/audioEngine";
import { useLanguage } from "../utils/i18n";
import { subscribeNativeCompass } from "../utils/widgetBridge";

interface QiblaAdhkarViewProps {
  schedule: ComputedPrayerTimes;
  locationLabel: string;
  latitude?: number;
  longitude?: number;
  onOpenMosqueFinder: () => void;
}

function computeQuaternionCompassHeading(q: number[]): number | null {
  if (!q || q.length < 4) return null;
  const [x, y, z, w] = q;
  if (![x, y, z, w].every((v) => typeof v === "number" && Number.isFinite(v))) {
    return null;
  }
  const norm = Math.hypot(x, y, z, w);
  if (norm < 1e-6) return null;
  const qx = x / norm;
  const qy = y / norm;
  const qz = z / norm;
  const qw = w / norm;

  // Screen-referenced rotation matrix R (device screen -> world ENU):
  // +Z_screen Up component = 1 - 2*(qx^2 + qy^2)
  const screenUp = 1 - 2 * (qx * qx + qy * qy);
  let fwdE: number;
  let fwdN: number;
  if (Math.abs(screenUp) < 0.58) {
    // Upright posture: project out-of-back (-Z_screen) onto East/North horizontal plane
    fwdE = -2 * (qx * qz + qw * qy);
    fwdN = -2 * (qy * qz - qw * qx);
  } else {
    // Flat/gentle tilt: project screen top (+Y_screen) onto East/North horizontal plane
    fwdE = 2 * (qx * qy - qw * qz);
    fwdN = 1 - 2 * (qx * qx + qz * qz);
  }
  if (Math.hypot(fwdE, fwdN) < 0.15) return null;
  return ((Math.atan2(fwdE, fwdN) * 180) / Math.PI + 360) % 360;
}

function computeW3CTiltCompensatedHeading(
  alphaDeg: number,
  betaDeg: number | null,
  gammaDeg: number | null,
  screenAngle: number
): number | null {
  if (!Number.isFinite(alphaDeg)) return null;
  if (
    typeof betaDeg !== "number" ||
    !Number.isFinite(betaDeg) ||
    typeof gammaDeg !== "number" ||
    !Number.isFinite(gammaDeg)
  ) {
    return (360 - alphaDeg + screenAngle + 360) % 360;
  }

  const deg2rad = Math.PI / 180;
  const a = alphaDeg * deg2rad;
  const b = betaDeg * deg2rad;
  const g = gammaDeg * deg2rad;

  const cA = Math.cos(a);
  const sA = Math.sin(a);
  const cB = Math.cos(b);
  const sB = Math.sin(b);
  const cG = Math.cos(g);
  const sG = Math.sin(g);

  // W3C Z-X'-Y'' rotation matrix M = Rz(a) * Rx(b) * Ry(g) mapping device frame -> World ENU:
  const screenUp = cB * cG;
  let fwdE: number;
  let fwdN: number;

  if (Math.abs(screenUp) < 0.58) {
    // Upright posture: forward azimuth is out the back of the device (-Z_dev)
    fwdE = -(cA * sG + sA * sB * cG);
    fwdN = -(sA * sG - cA * sB * cG);
  } else {
    // Flat / gently tilted: project active screen-top edge onto horizontal East/North
    const normalizedScreen = ((Math.round(screenAngle / 90) * 90) % 360 + 360) % 360;
    if (normalizedScreen === 90) {
      fwdE = cA * cG - sA * sB * sG;
      fwdN = sA * cG + cA * sB * sG;
    } else if (normalizedScreen === 180) {
      fwdE = sA * cB;
      fwdN = -cA * cB;
    } else if (normalizedScreen === 270) {
      fwdE = -(cA * cG - sA * sB * sG);
      fwdN = -(sA * cG + cA * sB * sG);
    } else {
      fwdE = -sA * cB;
      fwdN = cA * cB;
    }
  }

  if (Math.hypot(fwdE, fwdN) < 0.15) return null;
  return ((Math.atan2(fwdE, fwdN) * 180) / Math.PI + 360) % 360;
}

export const QiblaAdhkarView: React.FC<QiblaAdhkarViewProps> = ({
  schedule,
  locationLabel,
  latitude,
  longitude,
  onOpenMosqueFinder,
}) => {
  const { lang, t } = useLanguage();
  const [activeTab, setActiveTab] = useState<"adhkar" | "qibla" | "tasbih" | "asma">("adhkar");

  // Qibla live orientation
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  const [sensorState, setSensorState] = useState<
    "idle" | "checking" | "live" | "unsupported" | "permission_required" | "denied"
  >("idle");
  const [compassStatus, setCompassStatus] = useState<string>("");
  const [compassAccuracy, setCompassAccuracy] = useState<"high" | "medium" | "low" | null>(null);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const hasAbsoluteRef = useRef<boolean>(false);
  const compassCleanupRef = useRef<(() => void) | null>(null);
  const calibrationTimerRef = useRef<number | null>(null);
  const smoothedCompassRef = useRef<{ sin: number; cos: number } | null>(null);
  const [relativeQiblaRotation, setRelativeQiblaRotation] = useState<number>(schedule.qiblaAngle);

  const pushSmoothedHeading = useCallback((rawHeading: number, alpha = 0.28) => {
    const rad = (rawHeading * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    const prev = smoothedCompassRef.current;
    if (!prev) {
      smoothedCompassRef.current = { sin: s, cos: c };
      setDeviceHeading(((rawHeading % 360) + 360) % 360);
      return;
    }
    const nextSin = (1 - alpha) * prev.sin + alpha * s;
    const nextCos = (1 - alpha) * prev.cos + alpha * c;
    smoothedCompassRef.current = { sin: nextSin, cos: nextCos };
    const filtered = ((Math.atan2(nextSin, nextCos) * 180) / Math.PI + 360) % 360;
    setDeviceHeading(filtered);
  }, []);

  // Adhkar state
  const [dhikrCategory, setDhikrCategory] = useState<DhikrItem["category"]>("morning");
  const [dhikrCounts, setDhikrCounts] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    ADHKAR_ITEMS.forEach((item) => {
      init[item.id] = item.count;
    });
    return init;
  });
  const [playingDhikrId, setPlayingDhikrId] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  // Tasbih state
  const [tasbihPhrase, setTasbihPhrase] = useState(TASBIH_PRESETS[0]);
  const [tasbihTarget, setTasbihTarget] = useState<number>(33);
  const [tasbihCount, setTasbihCount] = useState<number>(0);
  const [tasbihTotal, setTasbihTotal] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("noor_tasbih_total");
      return saved ? Number(saved) || 0 : 0;
    } catch {
      return 0;
    }
  });

  // Asma search
  const [asmaQuery, setAsmaQuery] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("noor_tasbih_total", String(tasbihTotal));
    } catch {
      // ignore storage errors
    }
  }, [tasbihTotal]);

  const attachWebCompassListeners = useCallback(() => {
    compassCleanupRef.current?.();
    compassCleanupRef.current = null;

    if (typeof window === "undefined") return () => {};

    hasAbsoluteRef.current = false;
    smoothedCompassRef.current = null;
    let receivedValidSample = false;
    let receivedRelativeOnly = false;
    setSensorState("checking");

    const getScreenAngle = () => {
      if (typeof window.screen?.orientation?.angle === "number") {
        return window.screen.orientation.angle;
      }
      const legacyOrientation = (window as unknown as { orientation?: number }).orientation;
      return typeof legacyOrientation === "number" ? legacyOrientation : 0;
    };

    let absSensor: { stop?: () => void } | null = null;
    try {
      const AbsCtor = (
        window as unknown as {
          AbsoluteOrientationSensor?: new (opts?: {
            frequency?: number;
            referenceFrame?: string;
          }) => {
            quaternion?: number[];
            addEventListener: (ev: string, fn: () => void) => void;
            start: () => void;
            stop: () => void;
          };
        }
      ).AbsoluteOrientationSensor;

      if (AbsCtor) {
        const sensor = new AbsCtor({ frequency: 25, referenceFrame: "screen" });
        sensor.addEventListener("reading", () => {
          const heading = sensor.quaternion
            ? computeQuaternionCompassHeading(sensor.quaternion)
            : null;
          if (heading === null) return;
          hasAbsoluteRef.current = true;
          receivedValidSample = true;
          pushSmoothedHeading(heading, 0.25);
          setCompassAccuracy("high");
          setSensorState("live");
          setCompassStatus("");
        });
        sensor.addEventListener("error", () => {
          absSensor = null;
        });
        sensor.start();
        absSensor = sensor;
      }
    } catch {
      absSensor = null;
    }

    const handleOrientation = (ev: DeviceOrientationEvent, isAbsoluteEvent: boolean) => {
      const ext = ev as unknown as {
        webkitCompassHeading?: number;
        webkitCompassAccuracy?: number;
      };
      const screenOffset = getScreenAngle();

      let nextHeading: number | null = null;
      let isTrueNorth = false;

      if (typeof ext.webkitCompassHeading === "number" && !Number.isNaN(ext.webkitCompassHeading)) {
        nextHeading = (ext.webkitCompassHeading + screenOffset + 360) % 360;
        isTrueNorth = true;
        if (typeof ext.webkitCompassAccuracy === "number") {
          setCompassAccuracy(
            ext.webkitCompassAccuracy <= 15
              ? "high"
              : ext.webkitCompassAccuracy <= 30
              ? "medium"
              : "low"
          );
        }
      } else if (isAbsoluteEvent || ev.absolute === true) {
        if (typeof ev.alpha === "number" && !Number.isNaN(ev.alpha)) {
          const computed = computeW3CTiltCompensatedHeading(
            ev.alpha,
            ev.beta,
            ev.gamma,
            screenOffset
          );
          if (computed !== null) {
            hasAbsoluteRef.current = true;
            isTrueNorth = true;
            nextHeading = computed;
          }
        }
      } else if (!hasAbsoluteRef.current && typeof ev.alpha === "number" && !Number.isNaN(ev.alpha)) {
        const computed = computeW3CTiltCompensatedHeading(
          ev.alpha,
          ev.beta,
          ev.gamma,
          screenOffset
        );
        if (computed !== null) {
          nextHeading = computed;
          receivedRelativeOnly = true;
        }
      }

      if (nextHeading !== null && (isTrueNorth || !hasAbsoluteRef.current)) {
        receivedValidSample = true;
        pushSmoothedHeading(nextHeading, isTrueNorth ? 0.28 : 0.22);
        setSensorState("live");
        if (isTrueNorth) {
          setCompassStatus("");
        } else if (receivedRelativeOnly) {
          setCompassAccuracy("low");
          setCompassStatus(
            t(
              "المتصفح يوفّر قراءة نسبية؛ حرّك الهاتف على شكل ∞ للمعايرة أو افتح تطبيق الجوال للبوصلة المغناطيسية الدقيقة.",
              "Browser provides relative orientation; wave phone in a figure-8 to calibrate or use the mobile app."
            )
          );
        }
      }
    };

    const onAbsolute = (ev: Event) => handleOrientation(ev as DeviceOrientationEvent, true);
    const onRelative = (ev: Event) => handleOrientation(ev as DeviceOrientationEvent, false);

    if ("DeviceOrientationEvent" in window) {
      window.addEventListener("deviceorientationabsolute", onAbsolute, true);
      window.addEventListener("deviceorientation", onRelative, true);
    }

    const checkTimer = window.setTimeout(() => {
      if (!receivedValidSample) {
        setSensorState("unsupported");
        setCompassAccuracy(null);
        setCompassStatus(
          t(
            "لم تصل قراءة من مستشعر البوصلة — إما أن الجهاز لا يحتوي على بوصلة مغناطيسية أو أن المتصفح يمنع المستشعر، لذا يعرض المؤشر اتجاه القبلة الثابت من الشمال الحقيقي.",
            "No compass sensor reading received — your device may lack a magnetometer or the browser restricts orientation sensors, so the needle shows the fixed Qibla bearing from true North."
          )
        );
      }
    }, 1800);

    const cleanup = () => {
      window.clearTimeout(checkTimer);
      try {
        absSensor?.stop?.();
      } catch {
        // ignore
      }
      if ("DeviceOrientationEvent" in window) {
        window.removeEventListener("deviceorientationabsolute", onAbsolute, true);
        window.removeEventListener("deviceorientation", onRelative, true);
      }
    };
    compassCleanupRef.current = cleanup;
    return cleanup;
  }, [pushSmoothedHeading, t]);

  const attachCompassListeners = useCallback(() => {
    compassCleanupRef.current?.();
    compassCleanupRef.current = null;
    smoothedCompassRef.current = null;

    if (Capacitor.isNativePlatform()) {
      setSensorState("checking");
      let receivedNativeSample = false;
      const stopNative = subscribeNativeCompass(
        ({ heading, accuracy }) => {
          receivedNativeSample = true;
          // Native plugin already applies circular low-pass smoothing at sensor rate;
          // apply directly to prevent double-smoothing lag during turns.
          const normalizedHeading = ((heading % 360) + 360) % 360;
          setDeviceHeading(normalizedHeading);
          setCompassAccuracy(
            accuracy >= 3 ? "high" : accuracy === 2 ? "medium" : "low"
          );
          setSensorState("live");
          setCompassStatus("");
        },
        () => {
          if (!receivedNativeSample) {
            attachWebCompassListeners();
          }
        },
        { latitude, longitude }
      );

      const fallbackTimer = window.setTimeout(() => {
        if (!receivedNativeSample) {
          stopNative();
          attachWebCompassListeners();
        }
      }, 3500);

      const cleanup = () => {
        window.clearTimeout(fallbackTimer);
        stopNative();
      };
      compassCleanupRef.current = cleanup;
      return cleanup;
    }

    return attachWebCompassListeners();
  }, [attachWebCompassListeners, latitude, longitude, pushSmoothedHeading]);

  useEffect(() => {
    if (activeTab !== "qibla") {
      compassCleanupRef.current?.();
      compassCleanupRef.current = null;
      if (calibrationTimerRef.current !== null) {
        window.clearTimeout(calibrationTimerRef.current);
        calibrationTimerRef.current = null;
      }
      setIsCalibrating(false);
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<"granted" | "denied">;
      };
      if (DevOrient && typeof DevOrient.requestPermission === "function") {
        setSensorState("permission_required");
        setCompassStatus(
          t(
            "اضغط على «معايرة مستشعر الجوال» للسماح بالوصول إلى البوصلة.",
            "Tap 'Calibrate Device Compass' to grant compass permission."
          )
        );
        return;
      }
    }
    return attachCompassListeners();
  }, [activeTab, attachCompassListeners, t]);

  const enableCompassSensor = async () => {
    if (calibrationTimerRef.current !== null) {
      window.clearTimeout(calibrationTimerRef.current);
      calibrationTimerRef.current = null;
    }
    setIsCalibrating(true);
    setDeviceHeading(null);
    setCompassStatus("");

    if (!Capacitor.isNativePlatform()) {
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<"granted" | "denied">;
      };
      if (DevOrient && typeof DevOrient.requestPermission === "function") {
        try {
          const perm = await DevOrient.requestPermission();
          if (perm !== "granted") {
            setIsCalibrating(false);
            setSensorState("denied");
            setCompassStatus(
              t("لم يتم منح صلاحية مستشعر البوصلة.", "Compass sensor permission denied.")
            );
            return;
          }
        } catch {
          setIsCalibrating(false);
          setSensorState("unsupported");
          setCompassStatus(
            t("تعذر تفعيل مستشعر البوصلة على هذا الجهاز.", "Could not enable compass sensor.")
          );
          return;
        }
      }
    }

    attachCompassListeners();
    calibrationTimerRef.current = window.setTimeout(() => {
      setIsCalibrating(false);
      calibrationTimerRef.current = null;
    }, 5500);
  };

  const activeHeading = sensorState === "live" && deviceHeading !== null ? deviceHeading : 0;
  const targetQiblaRotation = (schedule.qiblaAngle - activeHeading + 360) % 360;

  useEffect(() => {
    setRelativeQiblaRotation((prev) => {
      const normalizedPrev = ((prev % 360) + 360) % 360;
      let delta = targetQiblaRotation - normalizedPrev;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      return prev + delta;
    });
  }, [targetQiblaRotation]);

  const visibleAdhkar = useMemo(
    () => ADHKAR_ITEMS.filter((i) => i.category === dhikrCategory),
    [dhikrCategory]
  );

  const filteredAsma = useMemo(() => {
    const q = asmaQuery.trim().toLowerCase();
    if (!q) return ASMA_UL_HUSNA;
    return ASMA_UL_HUSNA.filter(
      (a) =>
        a.name.includes(q) ||
        a.meaning.includes(q) ||
        a.meaningEn.toLowerCase().includes(q)
    );
  }, [asmaQuery]);

  const handleTapDhikr = (item: DhikrItem) => {
    playSoftClick();
    setDhikrCounts((prev) => ({
      ...prev,
      [item.id]: Math.max(0, (prev[item.id] ?? item.count) - 1),
    }));
  };

  const handleResetCategory = () => {
    setDhikrCounts((prev) => {
      const next = { ...prev };
      visibleAdhkar.forEach((item) => {
        next[item.id] = item.count;
      });
      return next;
    });
  };

  const handlePlayDhikrTts = async (item: DhikrItem) => {
    if (playingDhikrId === item.id) {
      stopActiveTts();
      setPlayingDhikrId(null);
      return;
    }
    setTtsError(null);
    setPlayingDhikrId(item.id);
    try {
      await requestAndPlayGeminiTts(item.text, {
        voiceName: "Zephyr",
        style: "Gentle, tranquil, spiritual Arabic supplication",
        onEnded: () => setPlayingDhikrId(null),
      });
    } catch (err) {
      setPlayingDhikrId(null);
      setTtsError(err instanceof Error ? err.message : t("تعذر تشغيل الصوت.", "Audio failed."));
    }
  };

  const handleTasbihTap = () => {
    playSoftClick();
    setTasbihTotal((tot) => tot + 1);
    setTasbihCount((c) => {
      if (tasbihTarget > 0 && c + 1 >= tasbihTarget) {
        return 0;
      }
      return c + 1;
    });
  };

  return (
    <div className="space-y-8 pb-14">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#E5DEC9] dark:border-[#242C29]">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-serif-ar text-[#1C1917] dark:text-[#F2EFE9]">
            {t("القبلة وحصن المسلم والمسبحة", "Qibla, Hisn Al-Muslim & Tasbih")}
          </h1>
          <p className="text-sm sm:text-base font-medium text-[#57534E] dark:text-[#A8A29E] mt-1">
            {locationLabel} · {t("زاوية القبلة", "Qibla")} {Math.round(schedule.qiblaAngle)}° ·{" "}
            {t("المسافة إلى الكعبة", "Distance to Kaaba")}{" "}
            <span className="tabular-nums font-bold">{schedule.kaabaDistanceKm}</span>{" "}
            {t("كم", "km")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onOpenMosqueFinder}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold rounded-lg bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] cursor-pointer"
          >
            <MapPin className="w-4 h-4" />
            {t("أقرب مسجد على الخريطة", "Find Nearest Mosque")}
          </button>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F] border border-[#E5DEC9] dark:border-[#242C29]">
            {[
              { id: "adhkar", label: t("حصن المسلم", "Adhkar") },
              { id: "qibla", label: t("بوصلة القبلة", "Qibla") },
              { id: "tasbih", label: t("المسبحة الإلكترونية", "Tasbih") },
              { id: "asma", label: t("أسماء الله الحسنى", "99 Names") },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`px-3.5 py-2 text-xs sm:text-sm font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-extrabold"
                    : "text-[#57534E] dark:text-[#A8A29E]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {activeTab === "adhkar" && (
        <section className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {ADHKAR_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setDhikrCategory(cat.id)}
                  className={`px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    dhikrCategory === cat.id
                      ? "bg-[#14532D] text-[#FBF9F5] border-[#14532D] dark:bg-[#10B981] dark:text-[#052E16] dark:border-[#10B981]"
                      : "bg-white dark:bg-[#151A18] text-[#57534E] dark:text-[#A8A29E] border-[#E5DEC9] dark:border-[#242C29]"
                  }`}
                >
                  {lang === "en" ? cat.labelEn : cat.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleResetCategory}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] text-[#57534E] dark:text-[#A8A29E] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2522] cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {t("إعادة ضبط العدادات", "Reset Counters")}
            </button>
          </div>

          {ttsError && (
            <div className="p-3 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-200">
              {ttsError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {visibleAdhkar.map((item) => {
              const remaining = dhikrCounts[item.id] ?? item.count;
              const completed = remaining === 0;
              const isPlayingThis = playingDhikrId === item.id;
              return (
                <article
                  key={item.id}
                  className={`p-6 rounded-2xl border flex flex-col justify-between gap-5 transition-colors ${
                    completed
                      ? "border-[#14532D]/40 dark:border-[#34D399]/40 bg-[#14532D]/[0.03] dark:bg-[#10B981]/10"
                      : "border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-[#78716C] dark:text-[#A8A29E]">
                      <span>{lang === "en" && item.referenceEn ? item.referenceEn : item.reference}</span>
                      <button
                        type="button"
                        onClick={() => handlePlayDhikrTts(item)}
                        className="inline-flex items-center gap-1 font-bold text-[#14532D] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                      >
                        {isPlayingThis ? (
                          <VolumeX className="w-4 h-4" />
                        ) : (
                          <Volume2 className="w-4 h-4" />
                        )}
                        {isPlayingThis ? t("إيقاف", "Stop") : t("استماع", "Listen")}
                      </button>
                    </div>
                    <p
                      dir="rtl"
                      className="font-serif-ar text-xl sm:text-2xl leading-loose text-[#1C1917] dark:text-[#F2EFE9]"
                    >
                      {item.text}
                    </p>
                    {lang === "en" && item.translationEn && (
                      <p className="text-sm leading-relaxed text-[#57534E] dark:text-[#A8A29E] pt-1">
                        {item.translationEn}
                      </p>
                    )}
                  </div>

                  <div className="pt-4 border-t border-[#E5DEC9]/70 dark:border-[#242C29] flex items-center justify-between gap-4">
                    <span className="text-xs sm:text-sm font-medium text-[#57534E] dark:text-[#A8A29E]">
                      {t("التكرار المطلوب:", "Repetitions:")}{" "}
                      <strong className="font-mono-nums font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                        {item.count}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleTapDhikr(item)}
                      disabled={completed}
                      className={`px-5 py-2.5 rounded-lg text-xs sm:text-sm font-mono-nums font-bold transition-colors cursor-pointer ${
                        completed
                          ? "bg-[#14532D]/15 text-[#14532D] dark:bg-[#10B981]/20 dark:text-[#6EE7B7] cursor-default"
                          : "bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16]"
                      }`}
                    >
                      {completed
                        ? t("اكتمل الذكر", "Completed")
                        : t(`المتبقي: ${remaining}`, `Remaining: ${remaining}`)}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {activeTab === "qibla" && (
        <section className="max-w-3xl mx-auto p-6 sm:p-8 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] flex flex-col items-center justify-center text-center space-y-6">
          <div className="relative w-64 h-64 sm:w-72 sm:h-72 rounded-full border-2 border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] flex items-center justify-center">
            <span className="absolute top-3 text-xs font-bold text-[#78716C]">
              {t("شمال ٠°", "N 0°")}
            </span>
            <span className="absolute bottom-3 text-xs font-bold text-[#78716C]">
              {t("جنوب ١٨٠°", "S 180°")}
            </span>
            <span className="absolute right-3 text-xs font-bold text-[#78716C]">
              {t("شرق ٩٠°", "E 90°")}
            </span>
            <span className="absolute left-3 text-xs font-bold text-[#78716C]">
              {t("غرب ٢٧٠°", "W 270°")}
            </span>

            <div
              className="w-44 h-44 flex items-center justify-center transition-transform duration-150 ease-out"
              style={{ transform: `rotate(${relativeQiblaRotation}deg)` }}
            >
              <div className="relative w-full h-full flex flex-col items-center">
                <div className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-b-[68px] border-b-[#14532D] dark:border-b-[#34D399]" />
                <div className="w-4 h-4 rounded-full bg-[#855E2A] dark:bg-[#D4AF37] -mt-2 z-10 border-2 border-white dark:border-[#0D1110]" />
                <div className="w-1.5 h-16 bg-[#D6CEBE] dark:bg-[#2D3733] -mt-2" />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-sm text-[#57534E] dark:text-[#A8A29E]">
              {t(
                `اتجاه القبلة من الشمال الحقيقي لمدينة ${locationLabel}`,
                `Qibla bearing clockwise from true North for ${locationLabel}`
              )}
            </p>
            <p className="font-mono-nums text-4xl font-bold text-[#14532D] dark:text-[#34D399]">
              {schedule.qiblaAngle.toFixed(1)}°
            </p>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E]">
              {t("المسافة المستقيمة إلى الكعبة المشرفة:", "Great-circle distance to Kaaba:")}{" "}
              <strong className="tabular-nums text-[#1C1917] dark:text-[#F2EFE9]">
                {schedule.kaabaDistanceKm} {t("كم", "km")}
              </strong>
            </p>
            {sensorState === "live" && deviceHeading !== null && (
              <p className="text-xs font-medium text-[#14532D] dark:text-[#6EE7B7]">
                {t(
                  `البوصلة الحية مفعّلة · اتجاه الهاتف الحالي: ${Math.round(deviceHeading)}°`,
                  `Live compass active · Device heading: ${Math.round(deviceHeading)}°`
                )}
                {compassAccuracy && (
                  <>
                    {" · "}
                    {compassAccuracy === "high"
                      ? t("الدقة: عالية", "Accuracy: High")
                      : compassAccuracy === "medium"
                      ? t("الدقة: متوسطة", "Accuracy: Medium")
                      : t("الدقة: منخفضة", "Accuracy: Low")}
                  </>
                )}
              </p>
            )}
          </div>

          {isCalibrating && (
            <div className="w-full max-w-md px-4 py-3 rounded-xl border border-[#14532D]/30 bg-[#14532D]/[0.06] dark:bg-[#10B981]/10 text-xs text-[#14532D] dark:text-[#6EE7B7] space-y-1">
              <p className="font-bold">
                {t(
                  "جاري معايرة البوصلة (∞)...",
                  "Calibrating compass sensor (∞)..."
                )}
              </p>
              <p>
                {t(
                  "حرّك الجوال في الهواء على شكل رقم 8 لمدة ٥ ثوانٍ وبعيداً عن المعادن المغناطيسية.",
                  "Move your phone smoothly in a figure-8 motion for 5 seconds away from magnets."
                )}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={enableCompassSensor}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16] cursor-pointer"
            >
              <Compass className={`w-4 h-4 ${isCalibrating ? "animate-spin" : ""}`} />
              {isCalibrating
                ? t("جاري المعايرة...", "Calibrating...")
                : sensorState === "live"
                ? t("إعادة معايرة البوصلة", "Recalibrate Compass")
                : t("معايرة مستشعر الجوال", "Calibrate Device Compass")}
            </button>
            <button
              type="button"
              onClick={onOpenMosqueFinder}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#1B221F] text-[#1C1917] dark:text-[#F2EFE9] cursor-pointer"
            >
              <MapPin className="w-4 h-4 text-[#14532D] dark:text-[#34D399]" />
              {t("أقرب مسجد", "Nearest Mosque")}
            </button>
          </div>

          {compassStatus && (
            <p className="max-w-md text-xs leading-relaxed text-[#57534E] dark:text-[#A8A29E]">
              {compassStatus}
            </p>
          )}
        </section>
      )}

      {activeTab === "tasbih" && (
        <section className="max-w-3xl mx-auto p-8 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-8 text-center">
          <div className="flex flex-wrap items-center justify-between gap-4 text-start">
            <label className="flex-1 min-w-[220px] space-y-1.5 text-xs text-[#57534E] dark:text-[#A8A29E]">
              <span>{t("اختر صيغة الذكر:", "Select Dhikr:")}</span>
              <select
                value={tasbihPhrase}
                onChange={(e) => {
                  setTasbihPhrase(e.target.value);
                  setTasbihCount(0);
                }}
                className="w-full px-3 py-2 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-sm text-[#1C1917] dark:text-[#F2EFE9]"
              >
                {TASBIH_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {lang === "en" ? TASBIH_PRESETS_EN[p] || p : p}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5 text-xs text-[#57534E] dark:text-[#A8A29E]">
              <span>{t("الدورة:", "Cycle Target:")}</span>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F3EFE6] dark:bg-[#1B221F]">
                {[
                  { val: 33, label: lang === "en" ? "33" : "٣٣" },
                  { val: 99, label: lang === "en" ? "99" : "٩٩" },
                  { val: 100, label: lang === "en" ? "100" : "١٠٠" },
                  { val: 0, label: t("مفتوح", "Open") },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => {
                      setTasbihTarget(opt.val);
                      setTasbihCount(0);
                    }}
                    className={`px-3 py-1 rounded-md cursor-pointer ${
                      tasbihTarget === opt.val
                        ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold"
                        : "text-[#57534E] dark:text-[#A8A29E]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <p dir="rtl" className="font-serif-ar text-2xl sm:text-3xl font-bold text-[#1C1917] dark:text-[#F2EFE9] py-2">
              {tasbihPhrase}
            </p>
            {lang === "en" && TASBIH_PRESETS_EN[tasbihPhrase] && (
              <p className="text-xs text-[#57534E] dark:text-[#A8A29E]">
                {TASBIH_PRESETS_EN[tasbihPhrase]}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={handleTasbihTap}
            className="w-52 h-52 mx-auto rounded-full border-4 border-[#14532D] dark:border-[#34D399] bg-[#FBF9F5] dark:bg-[#111614] hover:bg-[#14532D]/[0.05] dark:hover:bg-[#10B981]/10 active:scale-95 transition-transform flex flex-col items-center justify-center cursor-pointer select-none"
          >
            <span className="font-mono-nums text-5xl font-bold text-[#14532D] dark:text-[#34D399]">
              {tasbihCount}
            </span>
            <span className="text-xs text-[#78716C] dark:text-[#A8A29E] mt-2">
              {tasbihTarget > 0
                ? t(`من ${tasbihTarget}`, `of ${tasbihTarget}`)
                : t("اضغط للتسبيح", "Tap to count")}
            </span>
          </button>

          <div className="flex items-center justify-between pt-4 border-t border-[#E5DEC9] dark:border-[#242C29] text-xs text-[#57534E] dark:text-[#A8A29E]">
            <span>
              {t("مجموع التسبيحات المحفوظ:", "Lifetime Tasbih Count:")}{" "}
              <strong className="font-mono-nums text-[#1C1917] dark:text-[#F2EFE9]">
                {tasbihTotal}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setTasbihCount(0)}
              className="inline-flex items-center gap-1 hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t("تصفير الدورة الحالية", "Reset Cycle")}
            </button>
          </div>
        </section>
      )}

      {activeTab === "asma" && (
        <section className="space-y-6">
          <div className="relative max-w-md">
            <Search
              className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 ${
                lang === "en" ? "left-3" : "right-3"
              }`}
            />
            <input
              type="search"
              value={asmaQuery}
              onChange={(e) => setAsmaQuery(e.target.value)}
              placeholder={t(
                "ابحث في أسماء الله الحسنى ومعانيها...",
                "Search the Names of Allah and their meanings..."
              )}
              className={`w-full py-2 text-sm rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] ${
                lang === "en" ? "pl-9 pr-4" : "pr-9 pl-4"
              }`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredAsma.map((item, index) => (
              <div
                key={item.name}
                className="p-5 rounded-xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-2"
              >
                <div className="flex items-baseline justify-between">
                  <h3 className="font-serif-ar text-2xl font-bold text-[#14532D] dark:text-[#6EE7B7]">
                    {item.name}
                  </h3>
                  <span className="font-mono-nums text-xs text-[#78716C]">
                    {index + 1}
                  </span>
                </div>
                <p className="text-xs text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
                  {lang === "en" ? item.meaningEn : item.meaning}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
