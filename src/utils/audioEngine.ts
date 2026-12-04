// Clean Web Audio chimes + Real Adhan Audio player + Gemini TTS WAV playback helper
import type { PrayerKey } from "../types/islamic";
import { postGeminiEndpoint } from "./aiClient";

export type AdhanMuezzinId = "makkah" | "madinah" | "egypt";
export type AdhanPlaybackMode = "full" | "takbir_only";

interface AdhanTrackMeta {
  id: AdhanMuezzinId;
  audioPath: string;
  fadeStartSec: number;
  twoTakbirsEndSec: number;
}

const ADHAN_TRACKS: Record<AdhanMuezzinId, AdhanTrackMeta> = {
  makkah: {
    id: "makkah",
    audioPath: "/audio/adhan-makkah.mp3",
    fadeStartSec: 11.4,
    twoTakbirsEndSec: 12.4,
  },
  madinah: {
    id: "madinah",
    audioPath: "/audio/adhan-madinah.mp3",
    fadeStartSec: 8.8,
    twoTakbirsEndSec: 9.45,
  },
  egypt: {
    id: "egypt",
    audioPath: "/audio/adhan-egypt.mp3",
    fadeStartSec: 13.0,
    twoTakbirsEndSec: 14.0,
  },
};

// Tiny 44-byte silent WAV used strictly to unlock HTMLAudioElement on user gesture
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

let sharedAudioCtx: AudioContext | null = null;
let reusableAdhanAudio: HTMLAudioElement | null = null;
let reusableReminderAudio: HTMLAudioElement | null = null;
let activeTtsAudio: HTMLAudioElement | null = null;
let adhanMonitorTimer: number | null = null;
let adhanIsPlaying = false;
let audioUnlocked = false;
let unlockListenerAttached = false;

const REMINDER_AUDIO_PATHS: Record<PrayerKey, string> = {
  fajr: "/audio/reminder-fajr.mp3",
  sunrise: "/audio/reminder-sunrise.mp3",
  dhuhr: "/audio/reminder-dhuhr.mp3",
  asr: "/audio/reminder-asr.mp3",
  maghrib: "/audio/reminder-maghrib.mp3",
  isha: "/audio/reminder-isha.mp3",
};

const SALAWAT_AUDIO_PATH = "/audio/reminder-salawat.mp3";

const playbackListeners = new Set<(playing: boolean) => void>();

function notifyPlaybackState(playing: boolean): void {
  adhanIsPlaying = playing;
  playbackListeners.forEach((cb) => {
    try {
      cb(playing);
    } catch {
      // ignore
    }
  });
}

export function subscribeAdhanPlayback(cb: (playing: boolean) => void): () => void {
  playbackListeners.add(cb);
  cb(adhanIsPlaying);
  return () => {
    playbackListeners.delete(cb);
  };
}

export function isAdhanCurrentlyPlaying(): boolean {
  return adhanIsPlaying;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function getAdhanAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!reusableAdhanAudio) {
    reusableAdhanAudio = new Audio();
    reusableAdhanAudio.preload = "auto";
  }
  return reusableAdhanAudio;
}

function getReminderAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!reusableReminderAudio) {
    reusableReminderAudio = new Audio();
    reusableReminderAudio.preload = "auto";
  }
  return reusableReminderAudio;
}

export function initAudioUnlock(): () => void {
  if (typeof window === "undefined" || unlockListenerAttached) {
    return () => {};
  }
  unlockListenerAttached = true;

  const unlock = () => {
    if (audioUnlocked) return;
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const el = getAdhanAudioElement();
    const remEl = getReminderAudioElement();
    if (remEl && remEl.paused && !remEl.src) {
      remEl.muted = true;
      remEl.src = SILENT_WAV_DATA_URI;
      remEl
        .play()
        .then(() => {
          if (remEl.src === SILENT_WAV_DATA_URI) {
            remEl.pause();
            remEl.currentTime = 0;
          }
          remEl.muted = false;
        })
        .catch(() => {
          remEl.muted = false;
        });
    }
    if (el && !adhanIsPlaying && !el.src) {
      el.muted = true;
      el.src = SILENT_WAV_DATA_URI;
      el.play()
        .then(() => {
          if (el.src === SILENT_WAV_DATA_URI) {
            el.pause();
            el.currentTime = 0;
          }
          el.muted = false;
          audioUnlocked = true;
        })
        .catch(() => {
          el.muted = false;
        });
    }
  };

  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchstart", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });

  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("touchstart", unlock);
    window.removeEventListener("keydown", unlock);
    unlockListenerAttached = false;
  };
}

export function playSoftClick(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(520, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 0.04);
  gain.gain.setValueAtTime(0.06, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.05);
}

export function playAdhanChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const notes = [293.66, 311.13, 392.0, 440.0, 587.33]; // D4, Eb4, G4, A4, D5
  notes.forEach((freq, idx) => {
    const start = ctx.currentTime + idx * 0.34;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.14, start + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 1.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 1.2);
  });
}

function clearAdhanMonitor(): void {
  if (adhanMonitorTimer !== null && typeof window !== "undefined") {
    window.clearInterval(adhanMonitorTimer);
    adhanMonitorTimer = null;
  }
}

export function stopActiveAudio(): void {
  clearAdhanMonitor();
  if (reusableAdhanAudio) {
    reusableAdhanAudio.onended = null;
    reusableAdhanAudio.onerror = null;
    reusableAdhanAudio.pause();
    reusableAdhanAudio.currentTime = 0;
    reusableAdhanAudio.volume = 1;
  }
  if (reusableReminderAudio) {
    reusableReminderAudio.onended = null;
    reusableReminderAudio.onerror = null;
    reusableReminderAudio.pause();
    reusableReminderAudio.currentTime = 0;
    reusableReminderAudio.volume = 1;
  }
  if (activeTtsAudio) {
    activeTtsAudio.pause();
    activeTtsAudio.currentTime = 0;
    activeTtsAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  if (adhanIsPlaying) {
    notifyPlaybackState(false);
  }
}

export function stopActiveTts(): void {
  if (reusableReminderAudio) {
    reusableReminderAudio.onended = null;
    reusableReminderAudio.onerror = null;
    reusableReminderAudio.pause();
    reusableReminderAudio.currentTime = 0;
  }
  if (activeTtsAudio) {
    activeTtsAudio.pause();
    activeTtsAudio.currentTime = 0;
    activeTtsAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export async function playRealAdhan(options?: {
  muezzinId?: AdhanMuezzinId;
  mode?: AdhanPlaybackMode;
  onEnded?: () => void;
  onBlocked?: () => void;
}): Promise<boolean> {
  stopActiveAudio();

  const muezzinId: AdhanMuezzinId = options?.muezzinId ?? "makkah";
  const mode: AdhanPlaybackMode = options?.mode ?? "full";
  const track = ADHAN_TRACKS[muezzinId] ?? ADHAN_TRACKS.makkah;

  const audio = getAdhanAudioElement();
  if (!audio) {
    options?.onEnded?.();
    return false;
  }

  audio.muted = false;
  audio.volume = 1;
  audio.src = track.audioPath;
  audio.currentTime = 0;

  audio.onended = () => {
    clearAdhanMonitor();
    audio.volume = 1;
    notifyPlaybackState(false);
    options?.onEnded?.();
  };

  audio.onerror = () => {
    clearAdhanMonitor();
    audio.volume = 1;
    notifyPlaybackState(false);
    playAdhanChime();
    options?.onEnded?.();
  };

  if (mode === "takbir_only") {
    adhanMonitorTimer = window.setInterval(() => {
      if (!adhanIsPlaying) {
        clearAdhanMonitor();
        return;
      }
      const t = audio.currentTime;
      if (t >= track.twoTakbirsEndSec) {
        stopActiveAudio();
        options?.onEnded?.();
      } else if (t >= track.fadeStartSec) {
        const span = Math.max(0.2, track.twoTakbirsEndSec - track.fadeStartSec);
        const ratio = Math.max(0, 1 - (t - track.fadeStartSec) / span);
        audio.volume = ratio;
      }
    }, 50);
  }

  try {
    await audio.play();
    audioUnlocked = true;
    notifyPlaybackState(true);
    return true;
  } catch (err) {
    clearAdhanMonitor();
    audio.volume = 1;
    notifyPlaybackState(false);
    const isBlocked =
      err instanceof DOMException &&
      (err.name === "NotAllowedError" || err.name === "AbortError");
    if (isBlocked && options?.onBlocked) {
      options.onBlocked();
    } else {
      playAdhanChime();
      options?.onEnded?.();
    }
    return false;
  }
}

export async function requestAndPlayGeminiTts(
  text: string,
  options?: {
    voiceName?: string;
    style?: string;
    translateToEnglish?: boolean;
    englishMeta?: {
      surahEnglishName?: string;
      ayahNumberInSurah?: number;
      tafsirLabelEn?: string;
      ayahTranslationEn?: string;
      arabicVerseText?: string;
      arabicTafsir?: string;
    };
    onEnded?: () => void;
  }
): Promise<void> {
  stopActiveAudio();

  const data = await postGeminiEndpoint<{
    audioBase64?: string;
    mimeType?: string;
    error?: string;
  }>("/api/gemini/tts", {
    text,
    voiceName: options?.voiceName ?? "Kore",
    style: options?.style,
    translateToEnglish: options?.translateToEnglish,
    englishMeta: options?.englishMeta,
  });

  if (!data.audioBase64) {
    throw new Error(data.error || "تعذر توليد الصوت عبر خدمة القراءة الصوتية.");
  }

  const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
  activeTtsAudio = audio;
  audio.onended = () => {
    if (activeTtsAudio === audio) {
      activeTtsAudio = null;
    }
    options?.onEnded?.();
  };
  await audio.play();
}

const REMINDER_TTS_CACHE_NAME = "noor-reminder-tts-v3";

const REMINDER_PHRASES: Record<PrayerKey, string> = {
  fajr: "اقتربت صلاة الفجر",
  sunrise: "اقترب وقت الشروق",
  dhuhr: "اقتربت صلاة الظهر",
  asr: "اقتربت صلاة العصر",
  maghrib: "اقتربت صلاة المغرب",
  isha: "اقتربت صلاة العشاء",
};

const REMINDER_TTS_PHRASES: Record<PrayerKey, string> = {
  fajr: "اِقْتَرَبَتْ صَلَاةُ الْفَجْرِ",
  sunrise: "اِقْتَرَبَ وَقْتُ الشُّرُوقِ",
  dhuhr: "اِقْتَرَبَتْ صَلَاةُ الظُّهْرِ",
  asr: "اِقْتَرَبَتْ صَلَاةُ الْعَصْرِ",
  maghrib: "اِقْتَرَبَتْ صَلَاةُ الْمَغْرِبِ",
  isha: "اِقْتَرَبَتْ صَلَاةُ الْعِشَاءِ",
};

export function getReminderPhraseForPrayer(prayerKey: PrayerKey): string {
  return REMINDER_PHRASES[prayerKey] ?? "اقتربت الصلاة";
}

function speakArabicFallback(text: string): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const doSpeak = () => {
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = "ar-SA";
        utterance.rate = 0.85;
        utterance.pitch = 0.9;
        const voices = window.speechSynthesis.getVoices();
        const arabicVoice =
          voices.find((v) => v.lang?.toLowerCase().includes("ar")) || voices[0];
        if (arabicVoice) {
          utterance.voice = arabicVoice;
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        // ignore
      }
    };

    if (window.speechSynthesis.getVoices().length > 0) {
      doSpeak();
    } else {
      window.speechSynthesis.onvoiceschanged = () => {
        doSpeak();
        window.speechSynthesis.onvoiceschanged = null;
      };
      window.setTimeout(doSpeak, 300);
    }
    return true;
  } catch {
    return false;
  }
}

async function resolveCachedOrGeminiReminderAudio(
  prayerKey: PrayerKey,
  ttsPhrase: string
): Promise<{ dataUrl: string } | null> {
  const cacheKey = `/cached-tts/reminder-${prayerKey}-v3-fenrir`;

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(REMINDER_TTS_CACHE_NAME);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const json = (await hit.json()) as { audioBase64?: string; mimeType?: string };
        if (json.audioBase64) {
          return {
            dataUrl: `data:${json.mimeType || "audio/wav"};base64,${json.audioBase64}`,
          };
        }
      }
    } catch {
      // ignore cache read failure
    }
  }

  try {
    const fetchPromise = postGeminiEndpoint<{ audioBase64?: string; mimeType?: string }>(
      "/api/gemini/tts",
      {
        text: ttsPhrase,
        voiceName: "Fenrir",
        style:
          "Deep, slow, calm, reverent khashi mature male Classical Arabic Islamic voice with serene humility",
      }
    );
    const timeoutPromise = new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error("TTS_TIMEOUT")), 4500)
    );

    const data = await Promise.race([fetchPromise, timeoutPromise]);
    if (!data.audioBase64) return null;

    const mimeType = data.mimeType || "audio/wav";
    if (typeof caches !== "undefined") {
      try {
        const cache = await caches.open(REMINDER_TTS_CACHE_NAME);
        await cache.put(
          cacheKey,
          new Response(JSON.stringify({ audioBase64: data.audioBase64, mimeType }), {
            headers: { "Content-Type": "application/json" },
          })
        );
      } catch {
        // ignore cache write failure
      }
    }

    return {
      dataUrl: `data:${mimeType};base64,${data.audioBase64}`,
    };
  } catch {
    return null;
  }
}

export async function playPrePrayerReminderVoice(
  prayerKey: PrayerKey,
  options?: { playChimeFirst?: boolean; onBlocked?: () => void }
): Promise<void> {
  const displayPhrase = getReminderPhraseForPrayer(prayerKey);
  const ttsPhrase = REMINDER_TTS_PHRASES[prayerKey] ?? displayPhrase;
  const localAudioPath = REMINDER_AUDIO_PATHS[prayerKey];

  // Stop any previous TTS/reminder without waiting, keeping synchronous user-gesture lock intact
  stopActiveTts();

  if (options?.playChimeFirst === true) {
    playAdhanChime();
  }

  // 1. Primary path: Bundled offline MP3 spoken audio played synchronously on pre-unlocked HTMLAudioElement
  const remEl = getReminderAudioElement();
  if (remEl && localAudioPath) {
    try {
      remEl.muted = false;
      remEl.volume = 1;
      remEl.src = localAudioPath;
      remEl.onended = () => {
        remEl.onended = null;
        remEl.onerror = null;
      };
      remEl.onerror = () => {
        remEl.onended = null;
        remEl.onerror = null;
        speakArabicFallback(ttsPhrase);
      };
      await remEl.play();
      audioUnlocked = true;
      return;
    } catch (err) {
      const isBlocked =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "AbortError");
      if (isBlocked) {
        options?.onBlocked?.();
        return;
      }
      // Fall through to cached/Gemini TTS or speech synthesis if bundled file failed
    }
  }

  // 2. Fallback: Cached / Gemini TTS or Web Speech Synthesis
  const ttsResult = await resolveCachedOrGeminiReminderAudio(prayerKey, ttsPhrase);
  if (ttsResult?.dataUrl) {
    try {
      stopActiveTts();
      const audio = new Audio(ttsResult.dataUrl);
      activeTtsAudio = audio;
      audio.onended = () => {
        if (activeTtsAudio === audio) {
          activeTtsAudio = null;
        }
      };
      await audio.play();
      return;
    } catch (err) {
      const isBlocked =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "AbortError");
      if (isBlocked) {
        options?.onBlocked?.();
        return;
      }
    }
  }

  speakArabicFallback(ttsPhrase);
}

export const SALAWAT_PHRASE_AR = "اللهم صلِّ وسلم وبارك على نبينا محمد";
const SALAWAT_TTS_TEXT_AR = "اللَّهُمَّ صَلِّ وَسَلِّمْ وَبَارِكْ عَلَى نَبِيِّنَا مُحَمَّدٍ";

export async function playSalawatReminderVoice(options?: {
  playChimeFirst?: boolean;
  onBlocked?: () => void;
}): Promise<void> {
  // Stop any previous TTS/reminder without waiting, keeping synchronous user-gesture lock intact
  stopActiveTts();

  if (options?.playChimeFirst === true) {
    playAdhanChime();
  }

  // 1. Primary path: Bundled offline MP3 spoken audio played synchronously on pre-unlocked HTMLAudioElement
  const remEl = getReminderAudioElement();
  if (remEl) {
    try {
      remEl.muted = false;
      remEl.volume = 1;
      remEl.src = SALAWAT_AUDIO_PATH;
      remEl.onended = () => {
        remEl.onended = null;
        remEl.onerror = null;
      };
      remEl.onerror = () => {
        remEl.onended = null;
        remEl.onerror = null;
        speakArabicFallback(SALAWAT_TTS_TEXT_AR);
      };
      await remEl.play();
      audioUnlocked = true;
      return;
    } catch (err) {
      const isBlocked =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "AbortError");
      if (isBlocked) {
        options?.onBlocked?.();
        return;
      }
    }
  }

  // 2. Fallback: Cached / Gemini TTS or Web Speech Synthesis
  const cacheKey = "/cached-tts/salawat-reminder-v3-fenrir";
  let dataUrl: string | null = null;

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(REMINDER_TTS_CACHE_NAME);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const json = (await hit.json()) as { audioBase64?: string; mimeType?: string };
        if (json.audioBase64) {
          dataUrl = `data:${json.mimeType || "audio/wav"};base64,${json.audioBase64}`;
        }
      }
    } catch {
      // ignore cache read failure
    }
  }

  if (!dataUrl) {
    try {
      const fetchPromise = postGeminiEndpoint<{ audioBase64?: string; mimeType?: string }>(
        "/api/gemini/tts",
        {
          text: SALAWAT_TTS_TEXT_AR,
          voiceName: "Fenrir",
          style:
            "Deep, slow, solemn, reverent khashi mature male Classical Arabic Islamic voice invoking blessings upon the Prophet with heartfelt serenity",
        }
      );
      const timeoutPromise = new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error("TTS_TIMEOUT")), 4500)
      );
      const data = await Promise.race([fetchPromise, timeoutPromise]);
      if (data.audioBase64) {
        const mimeType = data.mimeType || "audio/wav";
        dataUrl = `data:${mimeType};base64,${data.audioBase64}`;
        if (typeof caches !== "undefined") {
          try {
            const cache = await caches.open(REMINDER_TTS_CACHE_NAME);
            await cache.put(
              cacheKey,
              new Response(JSON.stringify({ audioBase64: data.audioBase64, mimeType }), {
                headers: { "Content-Type": "application/json" },
              })
            );
          } catch {
            // ignore cache write failure
          }
        }
      }
    } catch {
      dataUrl = null;
    }
  }

  if (dataUrl) {
    try {
      stopActiveTts();
      const audio = new Audio(dataUrl);
      activeTtsAudio = audio;
      audio.onended = () => {
        if (activeTtsAudio === audio) {
          activeTtsAudio = null;
        }
      };
      await audio.play();
      return;
    } catch (err) {
      const isBlocked =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "AbortError");
      if (isBlocked) {
        options?.onBlocked?.();
        return;
      }
    }
  }

  speakArabicFallback(SALAWAT_TTS_TEXT_AR);
}


