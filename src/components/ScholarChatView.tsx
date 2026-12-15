import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Loader2, Mic, Send, Square, Trash2, Volume2, VolumeX, X } from "lucide-react";
import type { ChatMessage, ChatModelId, ScholarRoleId } from "../types/islamic";
import { postGeminiEndpoint, postScholarInterpret } from "../utils/aiClient";
import { requestAndPlayGeminiTts, stopActiveTts } from "../utils/audioEngine";
import { useLanguage } from "../utils/i18n";
import {
  isSpeechRecognitionSupported,
  startBrowserSpeechRecognition,
  type SpeechRecognitionController,
} from "../utils/speechRecognition";
import { startAudioRecording, type ActiveAudioRecorder } from "../utils/voiceRecorder";
import {
  hasNativeMicrophonePermission,
  requestNativeMicrophonePermission,
} from "../utils/widgetBridge";

interface ScholarChatViewProps {
  contextVerse: string | null;
  onClearContextVerse: () => void;
}

const ROLES: Array<{
  id: ScholarRoleId;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
}> = [
  {
    id: "tafsir",
    titleAr: "باحث وتفسير القرآن",
    titleEn: "Quran Tafsir & Research",
    subtitleAr: "معاني الآيات وأسباب النزول واللطائف",
    subtitleEn: "Meanings, context of revelation & insights",
  },
  {
    id: "hifz",
    titleAr: "معلم الحفظ والتجويد",
    titleEn: "Hifz & Tajweed Coach",
    subtitleAr: "خطط الحفظ والمراجعة وأحكام التلاوة",
    subtitleEn: "Memorization plans, review & Tajweed rules",
  },
  {
    id: "fiqh",
    titleAr: "مرشد فقه العبادات",
    titleEn: "Worship Fiqh Guide",
    subtitleAr: "أحكام الصلاة والطهارة والصيام بتيسير",
    subtitleEn: "Clear rulings on prayer, purification & fasting",
  },
  {
    id: "tadabbur",
    titleAr: "مرافق التدبر والذكر",
    titleEn: "Reflection & Dua Companion",
    subtitleAr: "تأملات سريعة وأدعية مأثورة",
    subtitleEn: "Spiritual reflections & authentic supplications",
  },
];

const MODELS: Array<{ id: ChatModelId; label: string; noteAr: string; noteEn: string }> = [
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", noteAr: "متوازن للمهام العامة", noteEn: "Balanced general reasoning" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", noteAr: "تفكير عميق وتحليل دقيق", noteEn: "Deep thinking & analysis" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", noteAr: "مهام تفاعلية وخطط متقدمة", noteEn: "Advanced interactive planning" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite", noteAr: "استجابة فائقة السرعة", noteEn: "Ultra-fast responses" },
];

const STARTER_PROMPTS_AR = [
  "اشرح لي مقاصد سورة الفاتحة وعلاقتها بحياة المسلم اليومية.",
  "اقترح لي خطة عملية لحفظ سورة الملك وتثبيتها خلال أسبوعين.",
  "ما هي أوقات النهي عن الصلاة وما حكم تحية المسجد فيها؟",
  "أذكرني بدعاء مأثور للطمأنينة وانشراح الصدر مع شرح معناه.",
];

const STARTER_PROMPTS_EN = [
  "Explain the core themes of Surah Al-Fatihah and their impact on daily life.",
  "Suggest a practical 2-week plan to memorize and review Surah Al-Mulk.",
  "What are the disliked times for voluntary prayer and how should Tahiyyatul Masjid be prayed?",
  "Share an authentic Quranic or prophetic dua for peace of heart with its meaning.",
];

export const ScholarChatView: React.FC<ScholarChatViewProps> = ({
  contextVerse,
  onClearContextVerse,
}) => {
  const { lang, t } = useLanguage();
  const [roleId, setRoleId] = useState<ScholarRoleId>("tafsir");
  const [modelId, setModelId] = useState<ChatModelId>("gemini-4-hydrogen");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem("noor_scholar_history");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as ChatMessage[];
      return Array.isArray(parsed)
        ? parsed.filter((m) => typeof m?.text === "string" && m.text.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });
  const [sending, setSending] = useState(false);
  const [loadingSeconds, setLoadingSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<ActiveAudioRecorder | null>(null);
  const speechRecRef = useRef<SpeechRecognitionController | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      speechRecRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("noor_scholar_history", JSON.stringify(messages.slice(-40)));
    } catch {
      // ignore
    }
  }, [messages]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    if (!sending) {
      setLoadingSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setLoadingSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sending]);

  const sendMessage = async (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || sending) return;

    setErrorMsg(null);
    setTtsError(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages.filter((m) => m.text.trim().length > 0), userMsg];
    setMessages(nextHistory);
    if (!textToSend) setInput("");
    setSending(true);

    try {
      const data = await postScholarInterpret<{ text?: string; model?: ChatModelId; error?: string }>(
        {
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          roleId,
          model: modelId,
          contextVerse: contextVerse ?? undefined,
        }
      );

      const replyText = (data.text || "").trim();
      if (!replyText) {
        throw new Error(
          t(
            "لم تصل إجابة نصية من النموذج. يرجى المحاولة مرة أخرى.",
            "No text response was received from the model. Please try again."
          )
        );
      }

      const modelMsg: ChatMessage = {
        id: `m-${Date.now()}`,
        role: "model",
        text: replyText,
        model: data.model || modelId,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, modelMsg]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("حدث خطأ غير متوقع.", "An unexpected error occurred."));
    } finally {
      setSending(false);
    }
  };

  const startMediaRecorderFallback = async () => {
    try {
      const rec = await startAudioRecording();
      recorderRef.current = rec;
      setRecording(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("تعذر بدء التسجيل الصوتي.", "Could not start recording."));
    }
  };

  const handleToggleVoiceQuestion = async () => {
    if (transcribing) return;

    // 1. If currently listening with browser SpeechRecognition, stop it
    if (speechRecRef.current) {
      speechRecRef.current.stop();
      speechRecRef.current = null;
      setRecording(false);
      return;
    }

    // 2. If currently recording via MediaRecorder, stop and transcribe
    if (recording && recorderRef.current) {
      setRecording(false);
      setTranscribing(true);
      setErrorMsg(null);
      try {
        const clip = await recorderRef.current.stop();
        recorderRef.current = null;
        const data = await postGeminiEndpoint<{ transcript?: string }>("/api/gemini/transcribe", {
          audioBase64: clip.audioBase64,
          mimeType: clip.mimeType,
          instruction:
            lang === "en"
              ? "Transcribe this voice question accurately in English."
              : "فرّغ هذا السؤال الصوتي باللغة العربية بحروف عربية بدقة تامة دون أي ترجمة.",
        });
        if (data.transcript) {
          setInput((prev) => (prev.trim() ? `${prev.trim()} ${data.transcript}` : data.transcript!));
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t("تعذر تفريغ التسجيل الصوتي.", "Could not transcribe audio."));
      } finally {
        setTranscribing(false);
      }
      return;
    }

    setErrorMsg(null);

    if (Capacitor.isNativePlatform()) {
      const granted = await hasNativeMicrophonePermission();
      if (!granted) {
        const accepted = await requestNativeMicrophonePermission();
        if (!accepted) {
          setErrorMsg(
            t(
              "يرجى السماح بصلاحية الميكروفون من إعدادات التطبيق للتحدث بالصوت.",
              "Please grant microphone permission in app settings to use voice input."
            )
          );
          return;
        }
      }
    }

    // 3. Prefer browser-native SpeechRecognition for instant Arabic dictation when available
    if (isSpeechRecognitionSupported()) {
      try {
        const initialText = input.trim();
        speechRecRef.current = startBrowserSpeechRecognition({
          lang,
          onResult: (spokenText) => {
            setInput(initialText ? `${initialText} ${spokenText}` : spokenText);
          },
          onError: (errType) => {
            if (speechRecRef.current) {
              speechRecRef.current.abort();
              speechRecRef.current = null;
            }
            setRecording(false);
            if (errType !== "no-speech") {
              void startMediaRecorderFallback();
            }
          },
          onEnd: () => {
            setRecording(false);
            speechRecRef.current = null;
          },
        });
        setRecording(true);
        return;
      } catch {
        // Fallback to MediaRecorder
      }
    }

    // 4. Fallback to MediaRecorder + Gemini server transcription
    await startMediaRecorderFallback();
  };

  const handlePlayMessageTts = async (msg: ChatMessage) => {
    if (!msg.text || !msg.text.trim()) return;
    if (playingMsgId === msg.id) {
      stopActiveTts();
      setPlayingMsgId(null);
      return;
    }
    setTtsError(null);
    setPlayingMsgId(msg.id);
    try {
      await requestAndPlayGeminiTts(msg.text, {
        voiceName: "Fenrir",
        style:
          "Warm, natural, dignified human male Arab Quranic scholar speaking clear Arabic with calm cadence, natural breathing pauses, and serene clarity",
        onEnded: () => setPlayingMsgId(null),
      });
    } catch (err) {
      setPlayingMsgId(null);
      setTtsError(err instanceof Error ? err.message : t("تعذر تشغيل القراءة الصوتية.", "Could not play audio."));
    }
  };

  const currentRole = ROLES.find((r) => r.id === roleId);
  const starters = lang === "en" ? STARTER_PROMPTS_EN : STARTER_PROMPTS_AR;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pb-14">
      {/* Control Sidebar */}
      <aside className="lg:col-span-4 space-y-6">
        <div className="p-6 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-5">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold font-serif-ar text-[#1C1917] dark:text-[#F2EFE9]">
              {t("المُفسّر والباحث الذكي", "AI Quran Scholar & Researcher")}
            </h1>
            <p className="text-sm text-[#57534E] dark:text-[#A8A29E] mt-1.5">
              {t(
                "حوار متعدد الجولات بالكتابة أو الصوت مع تخصصات شرعية واضحة",
                "Multi-turn text or voice dialogue across specialized Islamic disciplines"
              )}
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("الدور التخصصي للمساعد", "Scholar Specialty")}
            </p>
            <div className="space-y-2">
              {ROLES.map((r) => {
                const active = roleId === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRoleId(r.id)}
                    className={`w-full p-3.5 rounded-xl border text-start transition-colors cursor-pointer ${
                      active
                        ? "border-[#14532D] bg-[#14532D]/[0.06] dark:border-[#34D399] dark:bg-[#10B981]/15"
                        : "border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#0D1110] hover:border-[#D6CEBE]"
                    }`}
                  >
                    <p className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                      {lang === "en" ? r.titleEn : r.titleAr}
                    </p>
                    <p className="text-xs text-[#57534E] dark:text-[#A8A29E] mt-0.5">
                      {lang === "en" ? r.subtitleEn : r.subtitleAr}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-3 border-t border-[#E5DEC9] dark:border-[#242C29]">
            <label className="block text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("نموذج الذكاء الاصطناعي", "AI Model")}
            </label>
            <select
              value={modelId}
              onChange={(e) => setModelId(e.target.value as ChatModelId)}
              className="w-full px-3 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-sm text-[#1C1917] dark:text-[#F2EFE9]"
            >
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {lang === "en" ? m.noteEn : m.noteAr}
                </option>
              ))}
            </select>
            <p className="text-xs text-[#78716C] dark:text-[#A8A29E] leading-relaxed">
              {t(
                "نماذج Gemini 4 Hydrogen و Flash Lite للاستجابة السريعة، ونماذج Carbon و Neon للاستدلال المعمق والتحليل الدقيق.",
                "Gemini 4 Hydrogen & Flash Lite provide fast answers, while Carbon & Neon offer deep reasoning and advanced analysis."
              )}
            </p>
          </div>
        </div>
      </aside>

      {/* Main Scrollable Chat Thread */}
      <section className="lg:col-span-8 w-full min-w-0 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] flex flex-col h-[calc(100vh-130px)] sm:h-[74vh] min-h-[460px] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5DEC9] dark:border-[#242C29] flex items-center justify-between gap-4">
          <div className="text-xs text-[#57534E] dark:text-[#A8A29E]">
            <span>{lang === "en" ? currentRole?.titleEn : currentRole?.titleAr}</span>
            <span aria-hidden="true" className="mx-2">
              ·
            </span>
            <span className="font-mono-nums">{modelId}</span>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                localStorage.removeItem("noor_scholar_history");
              }}
              className="inline-flex items-center gap-1.5 text-xs text-[#78716C] hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t("مسح المحادثة", "Clear Chat")}
            </button>
          )}
        </div>

        {contextVerse && (
          <div className="px-6 py-3 bg-[#14532D]/[0.05] dark:bg-[#10B981]/10 border-b border-[#E5DEC9] dark:border-[#242C29] flex items-start justify-between gap-3">
            <div className="text-xs space-y-1">
              <span className="font-semibold text-[#14532D] dark:text-[#6EE7B7]">
                {t("الآية المرتبطة بالسؤال:", "Referenced Verse:")}
              </span>
              <p className="font-quran text-base text-[#1C1917] dark:text-[#F2EFE9]">
                {contextVerse}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearContextVerse}
              aria-label={t("إزالة الآية المرتبطة", "Clear referenced verse")}
              className="p-1 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#F2EFE9] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-5">
              <div className="space-y-2">
                <h2 className="font-serif-ar text-xl sm:text-2xl font-extrabold text-[#1C1917] dark:text-[#F2EFE9]">
                  {t(
                    "ابدأ حواراً معرفياً في التفسير أو الفقه أو الحفظ",
                    "Start a Scholarly Dialogue on Tafsir, Fiqh or Hifz"
                  )}
                </h2>
                <p className="text-sm text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
                  {t(
                    "يحفظ المساعد تسلسل أسئلتك السابقة لبناء حوار مترابط، مع إمكانية طرح السؤال صوتياً والاستماع لأي إجابة بالصوت.",
                    "Maintains full conversation context, with voice question input and AI audio playback for every reply."
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                {starters.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => sendMessage(p)}
                    className="p-3.5 rounded-xl border border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#0D1110] text-start text-sm font-medium text-[#1C1917] dark:text-[#F2EFE9] hover:border-[#14532D] dark:hover:border-[#34D399] transition-colors cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              const isPlayingThis = playingMsgId === msg.id;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? "items-start" : "items-end"}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-5 py-4 text-sm sm:text-base leading-relaxed whitespace-pre-wrap ${
                      isUser
                        ? "bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16]"
                        : "bg-[#FBF9F5] dark:bg-[#111614] border border-[#E5DEC9] dark:border-[#242C29] text-[#1C1917] dark:text-[#F2EFE9]"
                    }`}
                  >
                    {msg.text}

                    {!isUser && (
                      <div className="mt-3 pt-2.5 border-t border-[#E5DEC9]/70 dark:border-[#242C29] flex items-center justify-between gap-4 text-xs text-[#78716C] dark:text-[#A8A29E]">
                        <span>{MODELS.find((m) => m.id === msg.model)?.label ?? msg.model}</span>
                        {msg.text.trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() => handlePlayMessageTts(msg)}
                            className="inline-flex items-center gap-1 text-[#14532D] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                          >
                            {isPlayingThis ? (
                              <VolumeX className="w-3.5 h-3.5" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                            {isPlayingThis ? t("إيقاف الصوت", "Stop Audio") : t("استماع بالصوت", "Listen")}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex justify-end">
              <div className="max-w-[88%] sm:max-w-[78%] px-4 py-3.5 rounded-2xl border border-[#14532D]/25 dark:border-[#34D399]/30 bg-[#FBF9F5] dark:bg-[#111614] text-xs sm:text-sm text-[#1C1917] dark:text-[#F2EFE9] flex items-start gap-3 shadow-xs">
                <Loader2 className="w-4 h-4 animate-spin text-[#14532D] dark:text-[#34D399] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {loadingSeconds >= 4
                      ? t(
                          "جاري تشغيل الخادم وتحضير الإجابة العلمية...",
                          "Waking up server & preparing scholarly response..."
                        )
                      : t("جاري إعداد الإجابة العلمية...", "Preparing scholarly response...")}
                  </p>
                  {loadingSeconds >= 4 && (
                    <p className="text-[11px] text-[#57534E] dark:text-[#A8A29E] leading-relaxed">
                      {t(
                        `قد يستغرق الاتصال الأول بالخادم بضع ثوانٍ، يرجى الانتظار (${loadingSeconds} ث)...`,
                        `First connection to the backend server may take a moment, please wait (${loadingSeconds}s)...`
                      )}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        {(errorMsg || ttsError) && (
          <div className="px-6 py-2.5 bg-red-50 dark:bg-red-950/30 border-t border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-2">
            <span>{errorMsg || ttsError}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="w-full min-w-0 p-2.5 sm:p-4 border-t border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#111614] flex items-center gap-2 sm:gap-2.5"
        >
          <button
            type="button"
            onClick={handleToggleVoiceQuestion}
            disabled={transcribing || sending}
            title={
              recording
                ? t("إيقاف التسجيل وتفريغ الصوت", "Stop & transcribe audio")
                : t("طرح سؤال بالصوت", "Ask by voice")
            }
            aria-label={recording ? t("إيقاف التسجيل", "Stop recording") : t("تسجيل سؤال صوتي", "Record voice question")}
            className={`p-2.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${
              recording
                ? "border-red-500 bg-red-500 text-white animate-pulse"
                : "border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] hover:bg-[#F3EFE6]"
            }`}
          >
            {transcribing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : recording ? (
              <Square className="w-4 h-4" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              recording
                ? t("جاري الاستماع لصوتك باللغة العربية... اضغط للإيقاف", "Listening in Arabic... tap to stop")
                : transcribing
                ? t("جاري تحويل الصوت إلى نص...", "Transcribing audio...")
                : t("اكتب سؤالك في التفسير أو التجويد أو الفقه...", "Ask about Tafsir, Tajweed, or Fiqh...")
            }
            className="flex-1 min-w-0 w-full px-3 sm:px-4 py-2.5 text-sm rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] dark:focus:border-[#34D399]"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending || recording}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-5 py-2.5 text-xs sm:text-sm font-medium rounded-xl bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] disabled:opacity-50 cursor-pointer shrink-0"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? t("جاري التحميل...", "Loading...") : t("إرسال", "Send")}
          </button>
        </form>
      </section>
    </div>
  );
};
