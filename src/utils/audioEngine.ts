// Clean Web Audio chimes + Real Adhan Audio player + Gemini & Native Mobile TTS playback helper
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { SpeechSynthesis, type VoiceInfo } from "@capgo/capacitor-speech-synthesis";
import type { PrayerKey } from "../types/islamic";
import { postGeminiEndpoint, postTtsAudio, resolveTtsEndpoint } from "./aiClient";
import { playNativeAdhan, stopNativeAdhan } from "./widgetBridge";

export type AdhanMuezzinId = "makkah" | "madinah" | "egypt";
export type AdhanPlaybackMode = "full" | "takbir_only";

function resolvePublicAssetUrl(relativePath: string): string {
  const cleanRel = relativePath.replace(/^\/+/, "");
  const base = (import.meta.env?.BASE_URL as string | undefined) || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${cleanRel}`;
}

function getAssetCandidateUrls(relativePath: string): string[] {
  const primary = resolvePublicAssetUrl(relativePath);
  const rootFallback = `/${relativePath.replace(/^\/+/, "")}`;
  return primary === rootFallback ? [primary] : [primary, rootFallback];
}

interface AdhanTrackMeta {
  id: AdhanMuezzinId;
  audioRelPath: string;
  fadeStartSec: number;
  twoTakbirsEndSec: number;
}

const ADHAN_TRACKS: Record<AdhanMuezzinId, AdhanTrackMeta> = {
  makkah: {
    id: "makkah",
    audioRelPath: "audio/adhan-makkah.mp3",
    fadeStartSec: 11.4,
    twoTakbirsEndSec: 12.4,
  },
  madinah: {
    id: "madinah",
    audioRelPath: "audio/adhan-madinah.mp3",
    fadeStartSec: 8.8,
    twoTakbirsEndSec: 9.45,
  },
  egypt: {
    id: "egypt",
    audioRelPath: "audio/adhan-egypt.mp3",
    fadeStartSec: 13.0,
    twoTakbirsEndSec: 14.0,
  },
};

// Tiny 44-byte silent WAV used strictly to unlock HTMLAudioElement on user gesture
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

let sharedAudioCtx: AudioContext | null = null;
let reusableAdhanAudio: HTMLAudioElement | null = null;
let activeAdhanAudio: HTMLAudioElement | null = null;
let reusableReminderAudio: HTMLAudioElement | null = null;
let reusableTafsirAudio: HTMLAudioElement | null = null;
let activeTtsAudio: HTMLAudioElement | null = null;
let activeTtsBufferSource: AudioBufferSourceNode | null = null;
let activeTtsBlobUrl: string | null = null;
let activeAdhanSessionId = 0;
let activeSpeechSessionId = 0;
let retainedUtterance: SpeechSynthesisUtterance | null = null;
let nativeTtsEndListener: PluginListenerHandle | null = null;
let nativeTtsErrListener: PluginListenerHandle | null = null;
let adhanMonitorTimer: number | null = null;
let adhanIsPlaying = false;
let audioUnlocked = false;
let unlockListenerAttached = false;

function stopActiveTtsBufferSource(): void {
  if (activeTtsBufferSource) {
    try {
      activeTtsBufferSource.onended = null;
      activeTtsBufferSource.stop();
      activeTtsBufferSource.disconnect();
    } catch {
      // ignore
    }
    activeTtsBufferSource = null;
  }
}

function revokeActiveTtsBlobUrl(): void {
  if (activeTtsBlobUrl) {
    try {
      URL.revokeObjectURL(activeTtsBlobUrl);
    } catch {
      // ignore
    }
    activeTtsBlobUrl = null;
  }
}

function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isStandaloneMobileRuntime(): boolean {
  if (typeof window === "undefined") return false;
  if (isNativeCapacitorApp()) return true;
  const protocol = window.location?.protocol || "";
  if (protocol === "capacitor:" || protocol === "file:") return true;
  if (protocol === "https:" && window.location?.hostname === "localhost") {
    return true;
  }
  return false;
}

function cleanupNativeTtsListeners(): void {
  if (nativeTtsEndListener) {
    void nativeTtsEndListener.remove().catch(() => {});
    nativeTtsEndListener = null;
  }
  if (nativeTtsErrListener) {
    void nativeTtsErrListener.remove().catch(() => {});
    nativeTtsErrListener = null;
  }
}

const REMINDER_AUDIO_REL_PATHS: Record<PrayerKey, string> = {
  fajr: "audio/reminder-fajr.mp3",
  sunrise: "audio/reminder-sunrise.mp3",
  dhuhr: "audio/reminder-dhuhr.mp3",
  asr: "audio/reminder-asr.mp3",
  maghrib: "audio/reminder-maghrib.mp3",
  isha: "audio/reminder-isha.mp3",
};

const SALAWAT_AUDIO_REL_PATH = "audio/reminder-salawat.mp3";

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

function getTafsirAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!reusableTafsirAudio) {
    reusableTafsirAudio = new Audio();
    reusableTafsirAudio.preload = "auto";
  }
  return reusableTafsirAudio;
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
    audioUnlocked = true;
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
  activeAdhanSessionId += 1;
  activeSpeechSessionId += 1;
  retainedUtterance = null;
  cleanupNativeTtsListeners();
  clearAdhanMonitor();
  if (isNativeCapacitorApp()) {
    void stopNativeAdhan();
  }
  if (activeAdhanAudio && activeAdhanAudio !== reusableAdhanAudio) {
    activeAdhanAudio.onended = null;
    activeAdhanAudio.onerror = null;
    activeAdhanAudio.pause();
    activeAdhanAudio.currentTime = 0;
    activeAdhanAudio.volume = 1;
  }
  activeAdhanAudio = null;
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
  if (reusableTafsirAudio) {
    reusableTafsirAudio.onended = null;
    reusableTafsirAudio.onerror = null;
    reusableTafsirAudio.pause();
    reusableTafsirAudio.removeAttribute("src");
    reusableTafsirAudio.volume = 1;
  }
  if (activeTtsAudio) {
    activeTtsAudio.onended = null;
    activeTtsAudio.onerror = null;
    activeTtsAudio.pause();
    activeTtsAudio.removeAttribute("src");
    activeTtsAudio = null;
  }
  stopActiveTtsBufferSource();
  revokeActiveTtsBlobUrl();
  if (isNativeCapacitorApp()) {
    void SpeechSynthesis.cancel().catch(() => {});
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
  }
  if (adhanIsPlaying) {
    notifyPlaybackState(false);
  }
}

export function stopActiveTts(): void {
  activeSpeechSessionId += 1;
  retainedUtterance = null;
  cleanupNativeTtsListeners();
  if (reusableReminderAudio) {
    reusableReminderAudio.onended = null;
    reusableReminderAudio.onerror = null;
    reusableReminderAudio.pause();
    reusableReminderAudio.currentTime = 0;
  }
  if (reusableTafsirAudio) {
    reusableTafsirAudio.onended = null;
    reusableTafsirAudio.onerror = null;
    reusableTafsirAudio.pause();
    reusableTafsirAudio.removeAttribute("src");
  }
  if (activeTtsAudio) {
    activeTtsAudio.onended = null;
    activeTtsAudio.onerror = null;
    activeTtsAudio.pause();
    activeTtsAudio.removeAttribute("src");
    activeTtsAudio = null;
  }
  stopActiveTtsBufferSource();
  revokeActiveTtsBlobUrl();
  if (isNativeCapacitorApp()) {
    void SpeechSynthesis.cancel().catch(() => {});
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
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
  const adhanSessionId = activeAdhanSessionId;

  const muezzinId: AdhanMuezzinId = options?.muezzinId ?? "makkah";
  const mode: AdhanPlaybackMode = options?.mode ?? "full";
  const track = ADHAN_TRACKS[muezzinId] ?? ADHAN_TRACKS.makkah;

  // On native Capacitor APK (Android/iOS), play directly from bundled res/raw/adhan_*.mp3 via MediaPlayer
  if (isNativeCapacitorApp()) {
    const startedNative = await playNativeAdhan({
      muezzinId,
      mode,
      onEnded: () => {
        if (adhanSessionId !== activeAdhanSessionId) return;
        notifyPlaybackState(false);
        options?.onEnded?.();
      },
    });
    if (adhanSessionId !== activeAdhanSessionId) {
      return false;
    }
    if (startedNative) {
      audioUnlocked = true;
      notifyPlaybackState(true);
      return true;
    }
  }

  const candidateUrls = getAssetCandidateUrls(track.audioRelPath);

  const startHtmlAudio = async (
    audio: HTMLAudioElement,
    srcUrl: string
  ): Promise<"playing" | "blocked" | "error"> => {
    if (adhanSessionId !== activeAdhanSessionId) return "error";
    activeAdhanAudio = audio;
    audio.muted = false;
    audio.volume = 1;
    try {
      if (audio.readyState > 0) {
        audio.currentTime = 0;
      }
    } catch {
      // ignore
    }
    audio.src = srcUrl;

    let started = false;
    audio.onended = () => {
      if (adhanSessionId !== activeAdhanSessionId) return;
      clearAdhanMonitor();
      audio.volume = 1;
      if (activeAdhanAudio === audio) {
        activeAdhanAudio = null;
      }
      notifyPlaybackState(false);
      options?.onEnded?.();
    };

    audio.onerror = () => {
      if (adhanSessionId !== activeAdhanSessionId) return;
      if (!started) {
        // Let play() catch handle startup failure so candidate/fresh-audio retries can run without premature chime
        return;
      }
      clearAdhanMonitor();
      audio.volume = 1;
      if (activeAdhanAudio === audio) {
        activeAdhanAudio = null;
      }
      notifyPlaybackState(false);
      options?.onEnded?.();
    };

    if (mode === "takbir_only") {
      clearAdhanMonitor();
      adhanMonitorTimer = window.setInterval(() => {
        if (!adhanIsPlaying || adhanSessionId !== activeAdhanSessionId) {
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
      if (adhanSessionId !== activeAdhanSessionId) {
        audio.pause();
        return "error";
      }
      started = true;
      audioUnlocked = true;
      notifyPlaybackState(true);
      return "playing";
    } catch (err) {
      clearAdhanMonitor();
      audio.onended = null;
      audio.onerror = null;
      audio.volume = 1;
      if (activeAdhanAudio === audio) {
        activeAdhanAudio = null;
      }
      const errName = err instanceof DOMException ? err.name : "";
      return errName === "NotAllowedError" ? "blocked" : "error";
    }
  };

  const audio = getAdhanAudioElement();
  if (!audio) {
    options?.onEnded?.();
    return false;
  }

  let status: "playing" | "blocked" | "error" = "error";
  for (let idx = 0; idx < candidateUrls.length; idx++) {
    if (adhanSessionId !== activeAdhanSessionId) {
      return false;
    }
    const targetAudio = idx === 0 ? audio : (() => {
      const freshAudio = new Audio();
      freshAudio.preload = "auto";
      return freshAudio;
    })();
    status = await startHtmlAudio(targetAudio, candidateUrls[idx]);
    if (status === "playing" || status === "blocked") {
      break;
    }
  }

  if (status === "error" && adhanSessionId === activeAdhanSessionId) {
    // Retry once with a fresh Audio instance on primary URL in case reused element hit AbortError
    const freshAudio = new Audio();
    freshAudio.preload = "auto";
    status = await startHtmlAudio(freshAudio, candidateUrls[0]);
  }

  if (status === "playing") {
    return true;
  }

  notifyPlaybackState(false);
  if (adhanSessionId !== activeAdhanSessionId) {
    return false;
  }

  if (status === "blocked" && options?.onBlocked) {
    options.onBlocked();
  } else {
    playAdhanChime();
    options?.onEnded?.();
  }
  return false;
}

function cleanTextForDeviceTts(raw: string): string {
  return raw
    .replace(/\uFEFF/g, "")
    .replace(/\u0671/g, "\u0627")
    .replace(/[\u06D6-\u06ED\u0640]/g, "")
    .replace(/[{}[\]«»"()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitPreservingPunctuation(text: string, includeArabicQuestion: boolean): string[] {
  const separator = includeArabicQuestion
    ? /([.۔،؛:!?؟]+)\s+/
    : /([.۔،؛:!?]+)\s+/;
  const tokens = text.split(separator);
  const parts: string[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const body = tokens[i] || "";
    const punct = tokens[i + 1] || "";
    const combined = (body + punct).trim();
    if (combined) {
      parts.push(combined);
    }
  }
  return parts;
}

function splitSpeechChunks(text: string, maxLen = 145): string[] {
  const cleaned = cleanTextForDeviceTts(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const parts = splitPreservingPunctuation(cleaned, false);
  const chunks: string[] = [];
  let buf = "";

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxLen) {
      if (buf) {
        chunks.push(buf);
        buf = "";
      }
      const words = trimmed.split(/\s+/);
      for (const word of words) {
        if (!buf) {
          buf = word;
        } else if (buf.length + 1 + word.length <= maxLen) {
          buf += " " + word;
        } else {
          chunks.push(buf);
          buf = word;
        }
      }
    } else if (!buf) {
      buf = trimmed;
    } else if (buf.length + 1 + trimmed.length <= maxLen) {
      buf += " " + trimmed;
    } else {
      chunks.push(buf);
      buf = trimmed;
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

function getMaleVoiceRegex(isEnglish: boolean): RegExp {
  return isEnglish
    ? /daniel|alex|fred|george|arthur|ryan|guy|christopher|david|mark|andrew|en-us-x-iom|en-us-x-tpd|en-gb-x-gbd|male/i
    : /ar-xa-x-arc|ar-xa-x-ard|\barc[-_]|ard[-_]|hamed|shakir|maged|tarik|naayf|hamdan|bassel|omar|khalid|_m0|\bmale\b/i;
}

function getFemaleVoiceRegex(isEnglish: boolean): RegExp {
  return isEnglish
    ? /samantha|victoria|karen|zira|aria|jenny|en-us-x-iob|en-us-x-sfg|female|woman/i
    : /ar-xa-x-arz|ar-xa-x-are|\barz[-_]|are[-_]|salma|laila|leila|zeina|rana|fatima|mariam|maryam|zariyah|noura|amira|hoda|zahra|hayam|amina|nadia|_f0|\bfemale\b|woman/i;
}

function pickMaleVoiceForSpeech(
  voices: SpeechSynthesisVoice[],
  isEnglish: boolean
): { voice: SpeechSynthesisVoice | null; confirmedMale: boolean } {
  if (voices.length === 0) return { voice: null, confirmedMale: false };
  const langVoices = voices.filter((v) =>
    isEnglish
      ? v.lang?.toLowerCase().startsWith("en")
      : v.lang?.toLowerCase().includes("ar")
  );
  const pool = langVoices.length > 0 ? langVoices : voices;

  const maleRegex = getMaleVoiceRegex(isEnglish);
  const femaleRegex = getFemaleVoiceRegex(isEnglish);

  const explicitMale = pool.find((v) => maleRegex.test(v.name) || maleRegex.test(v.voiceURI));
  if (explicitMale) {
    return { voice: explicitMale, confirmedMale: true };
  }

  const nonFemale = pool.find((v) => !femaleRegex.test(v.name) && !femaleRegex.test(v.voiceURI));
  return { voice: nonFemale || pool[0] || null, confirmedMale: false };
}

function pickMaleNativeVoiceInfo(
  voices: VoiceInfo[],
  isEnglish: boolean
): { voice: VoiceInfo | null; confirmedMale: boolean } {
  if (voices.length === 0) return { voice: null, confirmedMale: false };
  const langVoices = voices.filter((v) =>
    isEnglish
      ? v.language?.toLowerCase().startsWith("en")
      : v.language?.toLowerCase().includes("ar")
  );
  const pool = langVoices.length > 0 ? langVoices : voices;

  const maleRegex = getMaleVoiceRegex(isEnglish);
  const femaleRegex = getFemaleVoiceRegex(isEnglish);

  const isMale = (v: VoiceInfo) =>
    v.gender === "male" || maleRegex.test(v.name) || maleRegex.test(v.id);
  const isFemale = (v: VoiceInfo) =>
    v.gender === "female" || femaleRegex.test(v.name) || femaleRegex.test(v.id);

  // Prefer offline local male voices so playback starts instantly even offline
  const localExplicitMale = pool.find((v) => isMale(v) && !v.isNetworkConnectionRequired);
  if (localExplicitMale) {
    return { voice: localExplicitMale, confirmedMale: true };
  }
  const explicitMale = pool.find((v) => isMale(v));
  if (explicitMale) {
    return { voice: explicitMale, confirmedMale: true };
  }

  const localNonFemale = pool.find((v) => !isFemale(v) && !v.isNetworkConnectionRequired);
  if (localNonFemale) {
    return { voice: localNonFemale, confirmedMale: false };
  }
  const nonFemale = pool.find((v) => !isFemale(v));
  return { voice: nonFemale || pool[0] || null, confirmedMale: false };
}

async function speakWithCapacitorNativeTts(
  text: string,
  options?: { isEnglish?: boolean; onEnded?: () => void }
): Promise<boolean> {
  if (!isNativeCapacitorApp()) return false;
  const sessionId = activeSpeechSessionId;
  const isEnglish = Boolean(options?.isEnglish);
  const chunks = splitSpeechChunks(text, 240);
  if (chunks.length === 0) return false;

  try {
    let available = false;
    try {
      const check = await SpeechSynthesis.isAvailable();
      available = Boolean(check?.isAvailable);
    } catch {
      available = false;
    }

    if (!available) {
      await SpeechSynthesis.initialize().catch(() => {});
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise((r) => window.setTimeout(r, 250));
        if (sessionId !== activeSpeechSessionId) return true;
        const recheck = await SpeechSynthesis.isAvailable().catch(() => ({ isAvailable: false }));
        if (recheck.isAvailable) {
          available = true;
          break;
        }
      }
    }

    if (!available) {
      return false;
    }
    if (sessionId !== activeSpeechSessionId) return true;

    let voices: VoiceInfo[] = [];
    try {
      const res = await SpeechSynthesis.getVoices();
      voices = Array.isArray(res?.voices) ? res.voices : [];
    } catch {
      voices = [];
    }
    if (sessionId !== activeSpeechSessionId) return true;

    const { voice, confirmedMale } = pickMaleNativeVoiceInfo(voices, isEnglish);
    const language = isEnglish ? "en-US" : "ar-SA";
    const pitch = confirmedMale ? 0.92 : 0.78;
    const rate = isEnglish ? 0.94 : 0.9;

    cleanupNativeTtsListeners();

    let finalUtteranceId: string | null = null;
    const endedUtteranceIds = new Set<string>();
    let finished = false;

    const finishSession = () => {
      if (finished || sessionId !== activeSpeechSessionId) return;
      finished = true;
      cleanupNativeTtsListeners();
      options?.onEnded?.();
    };

    const endHandle = await SpeechSynthesis.addListener("end", (event) => {
      if (sessionId !== activeSpeechSessionId) return;
      if (event?.utteranceId) {
        endedUtteranceIds.add(event.utteranceId);
      }
      if (finalUtteranceId && endedUtteranceIds.has(finalUtteranceId)) {
        finishSession();
      }
    });
    const errHandle = await SpeechSynthesis.addListener("error", () => {
      finishSession();
    });

    if (sessionId !== activeSpeechSessionId) {
      void endHandle.remove().catch(() => {});
      void errHandle.remove().catch(() => {});
      return true;
    }

    nativeTtsEndListener = endHandle;
    nativeTtsErrListener = errHandle;

    let lastUtteranceId: string | null = null;
    for (let i = 0; i < chunks.length; i++) {
      if (sessionId !== activeSpeechSessionId) return true;
      const result = await SpeechSynthesis.speak({
        text: chunks[i],
        language: voice?.language || language,
        ...(voice?.id ? { voiceId: voice.id } : {}),
        pitch,
        rate,
        volume: 1.0,
        queueStrategy: i === 0 ? "Flush" : "Add",
      });
      lastUtteranceId = result.utteranceId;
    }
    finalUtteranceId = lastUtteranceId;
    if (finalUtteranceId && endedUtteranceIds.has(finalUtteranceId)) {
      finishSession();
    }
    return true;
  } catch {
    cleanupNativeTtsListeners();
    return false;
  }
}

function speakTextWithDeviceTts(
  text: string,
  options?: { isEnglish?: boolean; delayStartMs?: number; onEnded?: () => void }
): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return false;
  }
  const chunks = splitSpeechChunks(text, 145);
  if (chunks.length === 0) return false;

  const sessionId = activeSpeechSessionId;
  const isEnglish = Boolean(options?.isEnglish);

  const speakChunkAt = (idx: number) => {
    if (sessionId !== activeSpeechSessionId) return;
    if (idx >= chunks.length) {
      retainedUtterance = null;
      options?.onEnded?.();
      return;
    }
    try {
      const utterance = new SpeechSynthesisUtterance(chunks[idx]);
      retainedUtterance = utterance;
      utterance.lang = isEnglish ? "en-US" : "ar-SA";
      utterance.rate = isEnglish ? 0.94 : 0.88;

      const voices = window.speechSynthesis.getVoices();
      const { voice, confirmedMale } = pickMaleVoiceForSpeech(voices, isEnglish);
      if (voice) {
        utterance.voice = voice;
      }
      // Confirmed male voices sound natural at 0.92; deepen generic system voice gently to male timbre
      utterance.pitch = confirmedMale ? 0.92 : 0.78;

      utterance.onend = () => {
        if (sessionId !== activeSpeechSessionId) return;
        speakChunkAt(idx + 1);
      };
      utterance.onerror = () => {
        if (sessionId !== activeSpeechSessionId) return;
        retainedUtterance = null;
        options?.onEnded?.();
      };

      window.speechSynthesis.speak(utterance);
    } catch {
      retainedUtterance = null;
      options?.onEnded?.();
    }
  };

  let started = false;
  const startSpeaking = () => {
    if (started || sessionId !== activeSpeechSessionId) return;
    started = true;
    speakChunkAt(0);
  };

  const scheduleStart = () => {
    if (options?.delayStartMs && options.delayStartMs > 0) {
      window.setTimeout(startSpeaking, options.delayStartMs);
    } else {
      startSpeaking();
    }
  };

  if (window.speechSynthesis.getVoices().length > 0) {
    scheduleStart();
  } else {
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.onvoiceschanged = null;
      scheduleStart();
    };
    window.setTimeout(scheduleStart, 250);
  }
  return true;
}

function cleanTextForHumanSpeech(raw: string): string {
  return raw
    .replace(/\uFEFF/g, "")
    .replace(/\u0671/g, "\u0627")
    .replace(/[\u06D6-\u06ED\u0640]/g, "")
    .replace(/\.(\s*\.)+/g, ".")
    .replace(/[\r\n]+/g, ". ")
    .replace(/[*_`~#>|[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitNeuralTtsChunks(text: string, maxLen = 900): string[] {
  const cleaned = cleanTextForHumanSpeech(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const sentences = splitPreservingPunctuation(cleaned, true);
  const chunks: string[] = [];
  let buf = "";

  for (const part of sentences) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxLen) {
      if (buf) {
        chunks.push(buf);
        buf = "";
      }
      const words = trimmed.split(/\s+/);
      for (const w of words) {
        if (!buf) {
          buf = w;
        } else if (buf.length + 1 + w.length <= maxLen) {
          buf += " " + w;
        } else {
          chunks.push(buf);
          buf = w;
        }
      }
    } else if (!buf) {
      buf = trimmed;
    } else if (buf.length + 1 + trimmed.length <= maxLen) {
      buf += " " + trimmed;
    } else {
      chunks.push(buf);
      buf = trimmed;
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const cleanB64 = base64.replace(/\s+/g, "");
  const binStr = window.atob(cleanB64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

function base64ToAudioObjectUrl(base64: string, mimeType: string): string {
  const bytes = base64ToUint8Array(base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || "audio/wav" });
  return URL.createObjectURL(blob);
}

async function playBase64ViaAudioContext(
  audioBase64: string,
  sessionAtStart: number
): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }
  const rawBytes = base64ToUint8Array(audioBase64);
  const copyBuffer = rawBytes.slice().buffer;
  const decoded = await ctx.decodeAudioData(copyBuffer);
  if (sessionAtStart !== activeSpeechSessionId) return true;

  return new Promise((resolve) => {
    stopActiveTtsBufferSource();
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(ctx.destination);
    activeTtsBufferSource = source;
    source.onended = () => {
      if (activeTtsBufferSource === source) {
        activeTtsBufferSource = null;
      }
      resolve(true);
    };
    source.start(0);
  });
}

const HUMAN_TAFSIR_TTS_CACHE = "noor-human-tafsir-tts-v2";

async function fetchHumanTtsAudioChunk(
  chunkText: string,
  options: {
    voiceName: string;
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
  },
  sessionAtStart?: number
): Promise<{ audioBase64: string; mimeType: string }> {
  const cacheKey = options.translateToEnglish
    ? `/cached-human-tts/en/${encodeURIComponent(
        `${options.englishMeta?.surahEnglishName || ""}:${options.englishMeta?.ayahNumberInSurah || 0}:${options.englishMeta?.tafsirLabelEn || ""}:${chunkText.slice(0, 120)}`
      )}`
    : `/cached-human-tts/ar/${encodeURIComponent(
        `${options.voiceName}:${chunkText.length}:${chunkText.slice(0, 100)}:${chunkText.slice(-60)}`
      )}`;

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(HUMAN_TAFSIR_TTS_CACHE);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cachedJson = (await hit.json()) as { audioBase64?: string; mimeType?: string };
        if (cachedJson.audioBase64) {
          return {
            audioBase64: cachedJson.audioBase64,
            mimeType: cachedJson.mimeType || "audio/wav",
          };
        }
      }
    } catch {
      // ignore cache read failure
    }
  }

  const retryDelays = [0, 2500];
  let data: { audioBase64?: string; mimeType?: string; error?: string } | null = null;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < retryDelays.length; attempt++) {
    if (retryDelays[attempt] > 0) {
      await new Promise((r) => window.setTimeout(r, retryDelays[attempt]));
      if (sessionAtStart !== undefined && sessionAtStart !== activeSpeechSessionId) {
        throw new Error("TTS_SESSION_CANCELLED");
      }
    }
    try {
      data = await postTtsAudio<{
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      }>({
        text: chunkText,
        voiceName: options.voiceName,
        style: options.style,
        translateToEnglish: options.translateToEnglish,
        englishMeta: options.englishMeta,
      });
      break;
    } catch (err) {
      lastErr = err;
      const msg = (err instanceof Error ? err.message : "").toLowerCase();
      const isRetryable =
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("الحصة") ||
        msg.includes("ضغط");
      if (!isRetryable || attempt === retryDelays.length - 1) {
        throw err;
      }
    }
  }

  if (!data?.audioBase64) {
    throw lastErr instanceof Error
      ? lastErr
      : new Error(data?.error || "تعذر توليد الصوت البشري عبر الخادم.");
  }

  const mimeType = data.mimeType || "audio/wav";
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(HUMAN_TAFSIR_TTS_CACHE);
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

  return { audioBase64: data.audioBase64, mimeType };
}

function playAudioElementPromise(
  audio: HTMLAudioElement,
  audioBase64: string,
  mimeType: string,
  sessionAtStart: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (sessionAtStart !== activeSpeechSessionId) {
      resolve();
      return;
    }

    revokeActiveTtsBlobUrl();
    let srcUrl: string;
    try {
      srcUrl = base64ToAudioObjectUrl(audioBase64, mimeType);
      activeTtsBlobUrl = srcUrl;
    } catch {
      srcUrl = `data:${mimeType || "audio/wav"};base64,${audioBase64}`;
    }

    activeTtsAudio = audio;
    audio.muted = false;
    audio.volume = 1;
    audio.src = srcUrl;
    audio.currentTime = 0;

    let settled = false;
    const cleanup = () => {
      audio.onended = null;
      audio.onerror = null;
      if (activeTtsAudio === audio) {
        activeTtsAudio = null;
      }
      revokeActiveTtsBlobUrl();
    };

    const tryWebAudioFallback = () => {
      cleanup();
      void playBase64ViaAudioContext(audioBase64, sessionAtStart)
        .then((ok) => {
          if (settled) return;
          settled = true;
          if (ok) resolve();
          else reject(new Error("تعذر تشغيل ملف الصوت البشري."));
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });
    };

    audio.onended = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    audio.onerror = () => {
      if (settled) return;
      tryWebAudioFallback();
    };

    audio
      .play()
      .then(() => {
        audioUnlocked = true;
        if (sessionAtStart !== activeSpeechSessionId) {
          audio.pause();
          if (!settled) {
            settled = true;
            cleanup();
            resolve();
          }
        }
      })
      .catch(() => {
        if (!settled) {
          tryWebAudioFallback();
        }
      });
  });
}

export function primeTtsAudioPlayback(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  const ttsEl = getTafsirAudioElement();
  if (ttsEl && (!ttsEl.src || ttsEl.src === SILENT_WAV_DATA_URI)) {
    ttsEl.muted = true;
    ttsEl.src = SILENT_WAV_DATA_URI;
    ttsEl
      .play()
      .then(() => {
        if (ttsEl.src === SILENT_WAV_DATA_URI) {
          ttsEl.pause();
          ttsEl.currentTime = 0;
        }
        ttsEl.muted = false;
      })
      .catch(() => {
        ttsEl.muted = false;
      });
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
  const wasSpeechActive =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    (window.speechSynthesis.speaking || window.speechSynthesis.pending);

  stopActiveAudio();

  const sessionAtStart = activeSpeechSessionId;
  const isEnglish = Boolean(options?.translateToEnglish);
  const voiceName = options?.voiceName ?? "Fenrir";
  const style =
    options?.style ??
    (isEnglish
      ? "Warm, natural, dignified human male Quranic scholar speaking clear English with calm pacing and natural pauses"
      : "Warm, natural, dignified human male Arab Quranic scholar speaking clear Arabic with calm cadence, natural breathing pauses, and serene clarity");

  // Synchronously unlock AudioContext and prime HTMLAudioElement during tap gesture
  primeTtsAudioPlayback();
  const ttsEl = getTafsirAudioElement();

  // 1. Primary path (Web & Mobile APK): Real natural human voice via Gemini Neural TTS
  const ttsEndpoint = resolveTtsEndpoint();
  const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
  if (ttsEndpoint && isOnline) {
    let playedAnyHumanChunk = false;
    try {
      const segments = options?.translateToEnglish
        ? [text.trim()]
        : splitNeuralTtsChunks(text, 1950);

      if (segments.length > 0) {
        let nextPromise: Promise<{ audioBase64: string; mimeType: string }> | null =
          fetchHumanTtsAudioChunk(
            segments[0],
            {
              voiceName,
              style,
              translateToEnglish: options?.translateToEnglish,
              englishMeta: options?.englishMeta,
            },
            sessionAtStart
          );

        for (let i = 0; i < segments.length; i++) {
          if (sessionAtStart !== activeSpeechSessionId || !nextPromise) return;
          const currentChunk = await nextPromise;
          if (sessionAtStart !== activeSpeechSessionId || !currentChunk) return;

          if (i + 1 < segments.length) {
            const nextSegment = segments[i + 1];
            nextPromise = new Promise<{ audioBase64: string; mimeType: string }>(
              (resolve, reject) => {
                window.setTimeout(() => {
                  if (sessionAtStart !== activeSpeechSessionId) {
                    reject(new Error("TTS_SESSION_CANCELLED"));
                    return;
                  }
                  fetchHumanTtsAudioChunk(
                    nextSegment,
                    { voiceName, style },
                    sessionAtStart
                  ).then(resolve, reject);
                }, 2200);
              }
            );
          } else {
            nextPromise = null;
          }

          const player = ttsEl ?? new Audio();
          await playAudioElementPromise(
            player,
            currentChunk.audioBase64,
            currentChunk.mimeType,
            sessionAtStart
          );
          playedAnyHumanChunk = true;
        }

        if (sessionAtStart === activeSpeechSessionId) {
          options?.onEnded?.();
        }
        return;
      }
    } catch (err) {
      if (sessionAtStart !== activeSpeechSessionId) return;
      if (playedAnyHumanChunk) {
        throw err instanceof Error
          ? err
          : new Error("تعذر إكمال قراءة المقطع التالي بالصوت البشري.");
      }
      // Fall back gracefully to local device TTS only when initial server fetch fails/offline
    }
  }

  if (sessionAtStart !== activeSpeechSessionId) return;

  // 2. Offline / Unconfigured fallback: Native Android/iOS TTS or Web Speech
  if (isNativeCapacitorApp()) {
    const nativeStarted = await speakWithCapacitorNativeTts(text, {
      isEnglish,
      onEnded: options?.onEnded,
    });
    if (sessionAtStart !== activeSpeechSessionId || nativeStarted) {
      return;
    }
  }

  const fallbackStarted = speakTextWithDeviceTts(text, {
    isEnglish,
    delayStartMs: wasSpeechActive ? 65 : 0,
    onEnded: options?.onEnded,
  });
  if (!fallbackStarted) {
    throw new Error(
      "تعذر تشغيل التفسير الصوتي على هذا الجهاز. يرجى التحقق من الاتصال بالإنترنت أو تفعيل محرك النطق في إعدادات الهاتف."
    );
  }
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

function speakArabicFallback(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      resolve(false);
      return;
    }
    const sessionId = activeSpeechSessionId;
    try {
      window.speechSynthesis.cancel();
      let started = false;
      const doSpeak = () => {
        if (started || sessionId !== activeSpeechSessionId) {
          resolve(false);
          return;
        }
        started = true;
        try {
          const utterance = new SpeechSynthesisUtterance(cleanTextForDeviceTts(text) || text);
          retainedUtterance = utterance;
          utterance.lang = "ar-SA";
          utterance.rate = 0.88;
          const voices = window.speechSynthesis.getVoices();
          const { voice, confirmedMale } = pickMaleVoiceForSpeech(voices, false);
          if (voice) {
            utterance.voice = voice;
          }
          utterance.pitch = confirmedMale ? 0.92 : 0.78;

          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            if (retainedUtterance === utterance) {
              retainedUtterance = null;
            }
            resolve(ok);
          };

          const safetyTimer = window.setTimeout(() => finish(true), 6000);
          utterance.onend = () => {
            window.clearTimeout(safetyTimer);
            finish(true);
          };
          utterance.onerror = () => {
            window.clearTimeout(safetyTimer);
            finish(false);
          };

          window.speechSynthesis.speak(utterance);
        } catch {
          retainedUtterance = null;
          resolve(false);
        }
      };

      if (window.speechSynthesis.getVoices().length > 0) {
        doSpeak();
      } else {
        window.speechSynthesis.onvoiceschanged = () => {
          window.speechSynthesis.onvoiceschanged = null;
          doSpeak();
        };
        window.setTimeout(doSpeak, 250);
      }
    } catch {
      resolve(false);
    }
  });
}

async function playAudioSourceToCompletion(
  audio: HTMLAudioElement | null,
  src: string,
  sessionAtStart: number,
  maxWaitMs = 6500
): Promise<"ended" | "blocked" | "error"> {
  if (!audio || !src) return "error";

  const attemptPlay = (el: HTMLAudioElement): Promise<"ended" | "blocked" | "error"> =>
    new Promise((resolve) => {
      let settled = false;
      let timerId: number | null = null;

      const cleanup = () => {
        el.onended = null;
        el.onerror = null;
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
      };

      const done = (status: "ended" | "blocked" | "error") => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(status);
      };

      el.onended = () => done("ended");
      el.onerror = () => done("error");
      timerId = window.setTimeout(() => done("ended"), maxWaitMs);

      try {
        el.muted = false;
        el.volume = 1;
        try {
          if (el.readyState > 0) {
            el.currentTime = 0;
          }
        } catch {
          // ignore
        }
        el.src = src;
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              audioUnlocked = true;
              if (sessionAtStart !== activeSpeechSessionId) {
                el.pause();
                done("ended");
              }
            })
            .catch((err: unknown) => {
              const name = err instanceof DOMException ? err.name : "";
              if (name === "NotAllowedError") {
                done("blocked");
              } else if (name === "AbortError") {
                done("error");
              } else {
                done("error");
              }
            });
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        done(name === "NotAllowedError" ? "blocked" : "error");
      }
    });

  const firstAttempt = await attemptPlay(audio);
  if (firstAttempt === "ended" || firstAttempt === "blocked") {
    return firstAttempt;
  }
  if (sessionAtStart !== activeSpeechSessionId) {
    return "ended";
  }

  // Retry once with a fresh Audio instance in case the reused element hit AbortError or stale buffer state
  try {
    const freshEl = new Audio();
    freshEl.preload = "auto";
    activeTtsAudio = freshEl;
    const retryResult = await attemptPlay(freshEl);
    if (activeTtsAudio === freshEl) {
      activeTtsAudio = null;
    }
    return retryResult;
  } catch {
    return "error";
  }
}

async function playAudioCandidatesToCompletion(
  audio: HTMLAudioElement | null,
  urls: string[],
  sessionAtStart: number,
  maxWaitMs = 6500
): Promise<"ended" | "blocked" | "error"> {
  let lastStatus: "ended" | "blocked" | "error" = "error";
  for (let i = 0; i < urls.length; i++) {
    if (sessionAtStart !== activeSpeechSessionId) return "ended";
    const el = i === 0 ? audio : new Audio();
    if (el && i > 0) {
      el.preload = "auto";
    }
    lastStatus = await playAudioSourceToCompletion(el, urls[i], sessionAtStart, maxWaitMs);
    if (lastStatus === "ended" || lastStatus === "blocked") {
      return lastStatus;
    }
  }
  return lastStatus;
}

async function speakNativeOrWebArabicPhrase(
  ttsPhrase: string,
  sessionAtStart: number
): Promise<boolean> {
  if (sessionAtStart !== activeSpeechSessionId) return true;

  if (isNativeCapacitorApp()) {
    const nativeStarted = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      const timer = window.setTimeout(() => done(true), 6000);
      void speakWithCapacitorNativeTts(ttsPhrase, {
        isEnglish: false,
        onEnded: () => {
          window.clearTimeout(timer);
          done(true);
        },
      })
        .then((started) => {
          if (!started) {
            window.clearTimeout(timer);
            done(false);
          }
        })
        .catch(() => {
          window.clearTimeout(timer);
          done(false);
        });
    });
    if (nativeStarted || sessionAtStart !== activeSpeechSessionId) {
      return true;
    }
  }

  return speakArabicFallback(ttsPhrase);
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

  if (isStandaloneMobileRuntime()) {
    return null;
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
  const localAudioRelPath = REMINDER_AUDIO_REL_PATHS[prayerKey];

  // Stop any previous TTS/reminder without waiting, keeping synchronous user-gesture lock intact
  stopActiveTts();
  const sessionAtStart = activeSpeechSessionId;

  if (options?.playChimeFirst === true) {
    playAdhanChime();
  }

  // 1. Primary path: Bundled offline MP3 spoken audio ("اقتربت صلاة ...")
  const remEl = getReminderAudioElement();
  if (remEl && localAudioRelPath) {
    const mp3Status = await playAudioCandidatesToCompletion(
      remEl,
      getAssetCandidateUrls(localAudioRelPath),
      sessionAtStart,
      6000
    );
    if (mp3Status === "ended" || sessionAtStart !== activeSpeechSessionId) {
      return;
    }
    if (mp3Status === "blocked") {
      if (isNativeCapacitorApp()) {
        const spokeNatively = await speakNativeOrWebArabicPhrase(ttsPhrase, sessionAtStart);
        if (spokeNatively) return;
      }
      options?.onBlocked?.();
      return;
    }
  }

  // 2. Native Android/iOS TTS with male Arabic voice (offline, no server required)
  if (isNativeCapacitorApp()) {
    await speakNativeOrWebArabicPhrase(ttsPhrase, sessionAtStart);
    return;
  }

  // 3. Web fallback: Cached / Gemini TTS or Web Speech Synthesis
  const ttsResult = await resolveCachedOrGeminiReminderAudio(prayerKey, ttsPhrase);
  if (ttsResult?.dataUrl && sessionAtStart === activeSpeechSessionId) {
    const audio = new Audio();
    activeTtsAudio = audio;
    const status = await playAudioSourceToCompletion(audio, ttsResult.dataUrl, sessionAtStart, 6000);
    if (activeTtsAudio === audio) {
      activeTtsAudio = null;
    }
    if (status === "ended" || sessionAtStart !== activeSpeechSessionId) {
      return;
    }
    if (status === "blocked") {
      options?.onBlocked?.();
      return;
    }
  }

  if (sessionAtStart === activeSpeechSessionId) {
    await speakArabicFallback(ttsPhrase);
  }
}

export const SALAWAT_PHRASE_AR = "اللهم صلِّ وسلم وبارك على نبينا محمد";
const SALAWAT_TTS_TEXT_AR = "اللَّهُمَّ صَلِّ وَسَلِّمْ وَبَارِكْ عَلَى نَبِيِّنَا مُحَمَّدٍ";

export async function playSalawatReminderVoice(options?: {
  playChimeFirst?: boolean;
  onBlocked?: () => void;
}): Promise<void> {
  // Stop any previous TTS/reminder without waiting, keeping synchronous user-gesture lock intact
  stopActiveTts();
  const sessionAtStart = activeSpeechSessionId;

  if (options?.playChimeFirst === true) {
    playAdhanChime();
  }

  // 1. Primary path: Bundled offline MP3 spoken audio
  const remEl = getReminderAudioElement();
  if (remEl) {
    const mp3Status = await playAudioCandidatesToCompletion(
      remEl,
      getAssetCandidateUrls(SALAWAT_AUDIO_REL_PATH),
      sessionAtStart,
      8000
    );
    if (mp3Status === "ended" || sessionAtStart !== activeSpeechSessionId) {
      return;
    }
    if (mp3Status === "blocked") {
      if (isNativeCapacitorApp()) {
        const spokeNatively = await speakNativeOrWebArabicPhrase(SALAWAT_TTS_TEXT_AR, sessionAtStart);
        if (spokeNatively) return;
      }
      options?.onBlocked?.();
      return;
    }
  }

  if (isNativeCapacitorApp()) {
    await speakNativeOrWebArabicPhrase(SALAWAT_TTS_TEXT_AR, sessionAtStart);
    return;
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

  if (!dataUrl && !isStandaloneMobileRuntime()) {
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

  if (dataUrl && sessionAtStart === activeSpeechSessionId) {
    const audio = new Audio();
    activeTtsAudio = audio;
    const status = await playAudioSourceToCompletion(audio, dataUrl, sessionAtStart, 8000);
    if (activeTtsAudio === audio) {
      activeTtsAudio = null;
    }
    if (status === "ended" || sessionAtStart !== activeSpeechSessionId) {
      return;
    }
    if (status === "blocked") {
      options?.onBlocked?.();
      return;
    }
  }

  if (sessionAtStart === activeSpeechSessionId) {
    await speakArabicFallback(SALAWAT_TTS_TEXT_AR);
  }
}


