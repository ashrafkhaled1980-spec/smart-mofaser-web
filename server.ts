import express from "express";
import type { Request, Response } from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { Content } from "@google/genai";
import {
  matchKnownAlias,
  normalizeArabicForSearch,
  parseVerseKeyQuery,
  scoreAyahSearchMatch,
} from "./src/utils/arabicSearch.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function resolveApiKey(): string {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("MISSING_API_KEY: لم يتم العثور على مفتاح Gemini API على الخادم.");
  }
  return apiKey;
}

let cachedDefaultAiClient: GoogleGenAI | null = null;
let cachedTtsAiClient: GoogleGenAI | null = null;

function getAiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = resolveApiKey();
  if (apiVersion === "v1beta") {
    if (!cachedTtsAiClient) {
      cachedTtsAiClient = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return cachedTtsAiClient;
  }
  if (!apiVersion) {
    if (!cachedDefaultAiClient) {
      cachedDefaultAiClient = new GoogleGenAI({
        apiKey,
        apiVersion: "v1beta",
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return cachedDefaultAiClient;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string; code?: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (lower.includes("missing_api_key")) {
    return {
      status: 401,
      code: "MISSING_API_KEY",
      message:
        "لم يتم إعداد مفتاح Gemini API على الخادم بعد. يرجى إضافة GEMINI_API_KEY في لوحة Settings > Secrets.",
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403") || lower.includes("not configured")) {
    return {
      status: 403,
      code: "API_KEY_OR_PERMISSION",
      message:
        "مفتاح Gemini API غير صالح أو لا يملك الصلاحية المطلوبة. يرجى التحقق من المفتاح في لوحة Settings > Secrets.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message:
        "تم استنفاد الحصة المتاحة (429). توليد الصور والنماذج المتقدمة يتطلب مفتاح API مرتبطاً بحساب مفعّل به الفوترة (Paid Tier) عبر لوحة Settings > Secrets.",
    };
  }
  if (lower.includes("unavailable") || lower.includes("503") || lower.includes("high demand")) {
    return {
      status: 503,
      code: "MODEL_BUSY",
      message:
        "النموذج يشهد ضغطاً مؤقتاً الآن (503). يرجى المحاولة بعد لحظات أو تجربة نموذج آخر.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      code: "MODEL_NOT_FOUND",
      message: `النموذج المطلوب غير متاح حالياً: ${rawMessage}`,
    };
  }

  return {
    status: 500,
    code: "GEMINI_ERROR",
    message: rawMessage || "حدث خطأ غير متوقع أثناء الاتصال بنموذج Gemini.",
  };
}

const ROLE_INSTRUCTIONS: Record<string, string> = {
  tafsir:
    "أنت عالم وباحث متخصص في تفسير القرآن الكريم وعلومه. تجيب باللغة العربية الفصحى الواضحة والرصينة. عند شرح الآيات تذكر المعنى الإجمالي، دلالات الألفاظ الدقيقة، أسباب النزول الموثوقة إن وجدت، واللطائف التربوية والإيمانية، مع استحضار الشواهد القرآنية والنبوية الصحيحة وتجنب الإسرائيليات أو الأقوال الشاذة.",
  hifz:
    "أنت معلم قرآن كريم متخصص في علم التجويد وخطط الحفظ والمراجعة. تساعد المستخدم على وضع جداول حفظ عملية، تشرح مخارج الحروف وأحكام النون الساكنة والتنوين والمدود بأسلوب تطبيقي ميسر، وتنبه على المتشابهات اللفظية في القرآن الكريم.",
  fiqh:
    "أنت مرشد فقهي متخصص في فقه العبادات اليومية (الطهارة، الصلاة، الأذان، الصيام، الزكاة، والأذكار). تقدم الإجابات بدقة وأمانة علمية، مع ذكر الراجح الميسر والإشارة باحترام إلى المذاهب الفقهية المعتبرة عند وجود سعة في المسألة، دون تعصب أو تعقيد.",
  tadabbur:
    "أنت مرافق تدبر وذكر سريع. تقدم تأملات إيمانية موجزة وعميقة، وأدعية مأثورة من القرآن والسنة الصحيحة مناسبة لحال السائل، بأسلوب هادئ ومباشر ومؤثر.",
};

const ALLOWED_CHAT_MODELS = new Set([
  "gemini-4-hydrogen",
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-3.1-flash-lite",
]);

const ALLOWED_VOICES = new Set(["Kore", "Charon", "Puck", "Fenrir", "Zephyr"]);
const ALLOWED_IMAGE_SIZES = new Set(["1K", "2K", "4K"]);
const ALLOWED_ASPECT_RATIOS = new Set(["1:1", "3:4", "4:3", "9:16", "16:9"]);
const ALLOWED_IMAGE_MODELS = new Set([
  "gemini-3.1-flash-lite-image",
  "gemini-nano-banana-2.1",
  "gemini-3-pro-image",
]);

const ALLOWED_QARI_IDS = new Set([
  "ar.alafasy",
  "ar.abdulbasitmurattal",
  "ar.mahermuaiqly",
  "ar.husary",
  "ar.minshawi",
]);

interface BundlePageAyah {
  number: number;
  numberInSurah: number;
  juz: number;
  page: number;
  hizbQuarter: number;
  sajda: boolean;
  text: string;
  tafsir: string;
  tafsirWaseet?: string;
  searchText: string;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  surahRevelationType: string;
}

interface BundlePageData {
  pageNumber: number;
  ayahs: BundlePageAyah[];
}

interface SearchEntry {
  number: number;
  numberInSurah: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  page: number;
  juz: number;
  text: string;
  tafsir: string;
  normText: string;
  normSurah: string;
}

interface FullQuranBundle {
  version: number;
  totalPages: number;
  totalAyahs: number;
  pages: BundlePageData[];
  searchEntries: SearchEntry[];
}

interface EnglishBundlePageAyah {
  number: number;
  numberInSurah: number;
  juz: number;
  page: number;
  surahNumber: number;
  surahName: string;
  surahEnglishName: string;
  translation: string;
}

interface EnglishBundlePageData {
  pageNumber: number;
  ayahs: EnglishBundlePageAyah[];
}

interface EnglishQuranBundle {
  version: number;
  edition: string;
  totalPages: number;
  totalAyahs: number;
  pages: EnglishBundlePageData[];
  byGlobalNumber: Map<number, EnglishBundlePageAyah>;
  allAyahs: EnglishBundlePageAyah[];
}

// In-memory cache for Quran surahs, Mushaf pages, Tafsir Al-Wasit, and full offline/search bundles
const surahCache = new Map<number, unknown>();
const pageCache = new Map<number, unknown>();
const waseetSurahCache = new Map<number, Record<number, string>>();
const waseetPageCache = new Map<number, Record<number, string>>();
const englishTafsirCache = new Map<string, string>();
const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string; model: string }>();
let ttsQueueTail: Promise<void> = Promise.resolve();
let lastUpstreamTtsAt = 0;

function runSerializedTtsTask<T>(task: () => Promise<T>): Promise<T> {
  const run = ttsQueueTail.then(async () => {
    const gapMs = Date.now() - lastUpstreamTtsAt;
    if (gapMs < 700) {
      await new Promise((r) => setTimeout(r, 700 - gapMs));
    }
    try {
      return await task();
    } finally {
      lastUpstreamTtsAt = Date.now();
    }
  });
  ttsQueueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}
let fullQuranBundleCache: FullQuranBundle | null = null;
let fullQuranBundlePromise: Promise<FullQuranBundle> | null = null;
let englishQuranBundleCache: EnglishQuranBundle | null = null;
let englishQuranBundlePromise: Promise<EnglishQuranBundle> | null = null;

const overpassMosquesCache = new Map<string, { mosques: unknown[]; expiresAt: number }>();

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function normalizeUthmaniText(text: string): string {
  return text
    .replace(/\uFEFF/g, "")
    .replace(/\u06DF/g, "\u06E0")
    .replace(/\u06EB/g, "\u06EC")
    .replace(/\u06E4/g, "\u0653")
    .replace(/\u06E3/g, "\u06DC")
    // Safeguard for fallback editions: convert mid-word isolated small-yeh (U+06E6) after dual-joining letters into connected tatweel + small high yeh (ـۧ)
    .replace(
      /([\u0626\u0628\u062A-\u062C\u062D\u062E\u0633-\u063A\u0641-\u0647\u0649\u064A][\u064B-\u065F\u0670]*)\u06E6(?=[\u0621-\u064A\u0671])/g,
      "$1\u0640\u06E7"
    )
    .trim();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "12mb" }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    } else {
      res.setHeader("Access-Control-Allow-Origin", "*");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  // 0. Server AI configuration check (never returns secret values)
  app.get("/api/gemini/status", (_req: Request, res: Response) => {
    res.json({
      serverKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // 1. Multi-turn Gemini Chatbot Endpoint (/api/gemini/chat and /api/interpret)
  const handleScholarChat = async (req: Request, res: Response) => {
    try {
      const { messages, roleId, model, contextVerse } = req.body as {
        messages?: Array<{ role: "user" | "model"; text: string }>;
        roleId?: string;
        model?: string;
        contextVerse?: string;
      };

      const cleanedMessages = Array.isArray(messages)
        ? messages
            .map((m) => ({
              role: (m.role === "model" ? "model" : "user") as "user" | "model",
              text: String(m.text || "").trim(),
            }))
            .filter((m) => m.text.length > 0)
        : [];

      if (cleanedMessages.length === 0) {
        res.status(400).json({ error: "الرجاء إرسال رسالة صالحة." });
        return;
      }

      const selectedModel = model && ALLOWED_CHAT_MODELS.has(model) ? model : "gemini-4-hydrogen";
      const baseInstruction = ROLE_INSTRUCTIONS[roleId ?? "tafsir"] ?? ROLE_INSTRUCTIONS.tafsir;
      const systemInstruction = contextVerse
        ? `${baseInstruction}\n\nسياق الآية الحالية التي يستفسر عنها المستخدم:\n${contextVerse}`
        : baseInstruction;

      const ai = getAiClient();
      const contents: Content[] = cleanedMessages.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      }));

      const extractReplyText = (resp: Awaited<ReturnType<typeof ai.models.generateContent>>): string => {
        const direct = typeof resp.text === "string" ? resp.text.trim() : "";
        if (direct) return direct;
        const parts = resp.candidates?.[0]?.content?.parts ?? [];
        return parts
          .filter((p) => !(p as { thought?: boolean }).thought && typeof p.text === "string")
          .map((p) => p.text || "")
          .join("")
          .trim();
      };

      const isTransientRetryable = (err: unknown): boolean => {
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        return (
          msg.includes("503") ||
          msg.includes("unavailable") ||
          msg.includes("high demand") ||
          msg.includes("deadline") ||
          msg.includes("timeout")
        );
      };

      const candidateModels =
        selectedModel === "gemini-4-hydrogen"
          ? ["gemini-4-hydrogen", "gemini-3.1-flash-lite"]
          : selectedModel === "gemini-3.1-flash-lite"
          ? ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]
          : [selectedModel];

      let replyText = "";
      let usedModel = selectedModel;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < candidateModels.length; attempt++) {
        const currentModel = candidateModels[attempt];
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, 400));
        }
        try {
          const isGemini4 = currentModel.startsWith("gemini-4-");
          const response = await ai.models.generateContent({
            model: currentModel,
            contents,
            config: {
              systemInstruction,
              ...(isGemini4 && currentModel !== "gemini-4-carbon"
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
                : {}),
            },
          });
          const extracted = extractReplyText(response);
          if (extracted) {
            replyText = extracted;
            usedModel = currentModel;
            break;
          }
          lastError = new Error("EMPTY_MODEL_RESPONSE");
        } catch (err) {
          lastError = err;
          if (!isTransientRetryable(err)) {
            throw err;
          }
        }
      }

      if (!replyText) {
        if (lastError && lastError instanceof Error && lastError.message !== "EMPTY_MODEL_RESPONSE") {
          throw lastError;
        }
        res.status(502).json({
          error: "لم يُرجع النموذج إجابة نصية في هذه المحاولة. يرجى إعادة الإرسال أو اختيار نموذج آخر.",
          code: "EMPTY_RESPONSE",
        });
        return;
      }

      res.json({
        text: replyText,
        model: usedModel,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  };

  app.post("/api/gemini/chat", handleScholarChat);
  app.post("/api/interpret", handleScholarChat);

  // 2. Gemini Text-to-Speech Endpoint (gemini-3.8-flash-lite-tts via v1beta)
  app.post("/api/gemini/tts", async (req: Request, res: Response) => {
    try {
      const {
        text,
        voiceName,
        style,
        translateToEnglish,
        englishMeta,
      } = req.body as {
        text?: string;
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
      };

      if ((!text || !text.trim()) && !englishMeta?.arabicTafsir && !englishMeta?.ayahTranslationEn) {
        res.status(400).json({ error: "الرجاء توفير نص للقراءة الصوتية." });
        return;
      }

      const sanitizeNarration = (raw: string) =>
        raw
          .replace(/\uFEFF/g, "")
          .replace(/\u0671/g, "\u0627")
          .replace(/[\u06D6-\u06ED\u0640]/g, "")
          .replace(/\.(\s*\.)+/g, ".")
          .replace(/[\r\n]+/g, ". ")
          .replace(/[*_`~#>|[\]{}]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 2200);

      let cleanText = sanitizeNarration(text || "");
      const cleanStyle = typeof style === "string" ? style.trim().slice(0, 300) : "";
      const selectedVoice = voiceName && ALLOWED_VOICES.has(voiceName) ? voiceName : "Fenrir";

      if (translateToEnglish && englishMeta) {
        const surahEn = (englishMeta.surahEnglishName || "Quran").trim();
        const ayahNum = englishMeta.ayahNumberInSurah ?? 1;
        const tafsirLabel = (englishMeta.tafsirLabelEn || "Tafsir Commentary").trim();
        const verseEn = (englishMeta.ayahTranslationEn || "").trim();
        const rawTafsir = (englishMeta.arabicTafsir || "").trim().slice(0, 1800);
        const rawVerseAr = (englishMeta.arabicVerseText || "").trim().slice(0, 600);
        const cacheKey = `${surahEn}:${ayahNum}:${tafsirLabel}:${rawTafsir.slice(0, 90)}`;

        const cachedEn = englishTafsirCache.get(cacheKey);
        if (cachedEn) {
          cleanText = cachedEn;
        } else {
          let translatedCommentary = "";
          let translatedVerse = verseEn;

          if (rawTafsir || (!translatedVerse && rawVerseAr)) {
            const translationAi = getAiClient();
            const promptParts = [
              "Translate the following Arabic Quranic explanation into clear, natural, reverent English suitable for spoken audio narration.",
              "Output ONLY plain English prose (no markdown, no bullet points, no Arabic script, no introductory remarks).",
            ];
            if (!translatedVerse && rawVerseAr) {
              promptParts.push(
                `First provide a concise 1-sentence English meaning of the verse, then translate the commentary.`,
                `Arabic Verse (Surah ${surahEn}, Ayah ${ayahNum}): ${rawVerseAr}`
              );
            }
            if (rawTafsir) {
              promptParts.push(`Arabic Tafsir (${tafsirLabel}): ${rawTafsir}`);
            }

            const translatorModels = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"];
            for (const tm of translatorModels) {
              try {
                const trResp = await translationAi.models.generateContent({
                  model: tm,
                  contents: [{ role: "user", parts: [{ text: promptParts.join("\n\n") }] }],
                });
                const candidateText = (
                  typeof trResp.text === "string"
                    ? trResp.text
                    : (trResp.candidates?.[0]?.content?.parts ?? [])
                        .filter((p) => !(p as { thought?: boolean }).thought && typeof p.text === "string")
                        .map((p) => p.text || "")
                        .join("")
                )
                  .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, "")
                  .replace(/\s+/g, " ")
                  .trim();

                if (candidateText && /[a-zA-Z]{4,}/.test(candidateText)) {
                  translatedCommentary = candidateText;
                  break;
                }
              } catch {
                // try fallback model
              }
            }
          }

          const segments = [`Surah ${surahEn}, Ayah ${ayahNum}.`];
          if (translatedVerse) {
            segments.push(`Meaning: ${translatedVerse}`);
          }
          if (translatedCommentary) {
            segments.push(`${tafsirLabel}: ${translatedCommentary}`);
          }
          cleanText = segments
            .join(" ")
            .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 2200);
          if (translatedCommentary) {
            englishTafsirCache.set(cacheKey, cleanText);
          }
        }
      }

      const ttsCacheKey =
        cleanText.length <= 2200 ? `${selectedVoice}|${cleanStyle}|${cleanText}` : "";
      if (ttsCacheKey) {
        const cachedAudio = ttsAudioCache.get(ttsCacheKey);
        if (cachedAudio) {
          res.json(cachedAudio);
          return;
        }
      }

      const ttsAi = getAiClient("v1beta");

      const ttsAttempts = [
        { model: "gemini-3.8-flash-lite-tts", delayMs: 0 },
        { model: "gemini-3.8-flash-tts", delayMs: 1200 },
      ];
      let lastTtsErr: unknown = null;

      const ttsResult = await runSerializedTtsTask(async () => {
        for (let attempt = 0; attempt < ttsAttempts.length; attempt++) {
          const { model: candidateModel, delayMs } = ttsAttempts[attempt];
          if (delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
          try {
            const resp = await ttsAi.models.generateContent({
              model: candidateModel,
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: cleanText,
                      ...(cleanStyle ? { speechMetadata: { style: cleanStyle } } : {}),
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: selectedVoice,
                    },
                  },
                },
              },
            });
            return { response: resp, usedTtsModel: candidateModel };
          } catch (err) {
            lastTtsErr = err;
            const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
            const retryable =
              msg.includes("503") ||
              msg.includes("unavailable") ||
              msg.includes("high demand") ||
              msg.includes("429") ||
              msg.includes("resource_exhausted");
            if (!retryable) {
              throw err;
            }
          }
        }
        return null;
      });

      if (!ttsResult) {
        throw lastTtsErr;
      }
      const { response, usedTtsModel } = ttsResult;

      let base64Audio: string | undefined;
      let mimeType = "audio/wav";
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          base64Audio = part.inlineData.data;
          if (part.inlineData.mimeType) {
            mimeType = part.inlineData.mimeType;
          }
          break;
        }
      }

      if (!base64Audio) {
        res.status(502).json({ error: "لم يُرجع نموذج الصوت أي بيانات صوتية." });
        return;
      }

      const payload = {
        audioBase64: base64Audio,
        mimeType,
        model: usedTtsModel,
      };
      if (ttsCacheKey) {
        if (ttsAudioCache.size >= 120) {
          const oldestKey = ttsAudioCache.keys().next().value;
          if (oldestKey) ttsAudioCache.delete(oldestKey);
        }
        ttsAudioCache.set(ttsCacheKey, payload);
      }

      res.json(payload);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 3. Gemini Image Generation Endpoint (gemini-3.1-flash-lite-image / gemini-nano-banana-2.1)
  app.post("/api/gemini/image", async (req: Request, res: Response) => {
    try {
      const { prompt, imageSize, aspectRatio, model } = req.body as {
        prompt?: string;
        imageSize?: string;
        aspectRatio?: string;
        model?: string;
      };

      if (!prompt || !prompt.trim()) {
        res.status(400).json({ error: "الرجاء كتابة وصف للوحة البصرية المطلوبة." });
        return;
      }

      const selectedSize = imageSize && ALLOWED_IMAGE_SIZES.has(imageSize) ? imageSize : "1K";
      const selectedAspect =
        aspectRatio && ALLOWED_ASPECT_RATIOS.has(aspectRatio) ? aspectRatio : "1:1";
      const selectedModel =
        model && ALLOWED_IMAGE_MODELS.has(model)
          ? model
          : selectedSize !== "1K"
          ? "gemini-nano-banana-2.1"
          : "gemini-3.1-flash-lite-image";

      const ai = getAiClient();
      const imageConfig: Record<string, string> = {
        aspectRatio: selectedAspect,
      };
      if (selectedModel !== "gemini-3.1-flash-lite-image") {
        imageConfig.imageSize = selectedSize;
      }

      const response = await ai.models.generateContent({
        model: selectedModel,
        contents: {
          parts: [
            {
              text: prompt.trim(),
            },
          ],
        },
        config: {
          imageConfig,
        },
      });

      let imageDataUrl: string | null = null;
      let captionText = "";

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? "image/png";
          imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          captionText += part.text;
        }
      }

      if (!imageDataUrl) {
        res.status(502).json({
          error: captionText || "لم يتمكن النموذج من توليد الصورة. يرجى تعديل الوصف والمحاولة مجدداً.",
        });
        return;
      }

      res.json({
        imageDataUrl,
        caption: captionText.trim(),
        imageSize: selectedModel === "gemini-3.1-flash-lite-image" ? "1K" : selectedSize,
        aspectRatio: selectedAspect,
        model: selectedModel,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 3b. Gemini Audio Transcription Endpoint (gemini-3.5-transcribe with gemini-4-hydrogen fallback)
  app.post("/api/gemini/transcribe", async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, instruction } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        instruction?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== "string") {
        res.status(400).json({ error: "الرجاء إرسال ملف أو تسجيل صوتي صالح." });
        return;
      }

      const ai = getAiClient("v1beta");
      const cleanMime =
        typeof mimeType === "string" && mimeType.startsWith("audio/") ? mimeType : "audio/webm";
      const isArabic = !instruction || /عرب|ar/i.test(instruction);
      const promptText = isArabic
        ? "أنت خبير تفريغ صوتي للغة العربية. استمع بعناية واكتب ما قيل في هذا التسجيل الصوتي باللغة العربية حصراً وبحروف عربية (أ ب ت ث). اقبل الفصحى وجميع اللهجات العربية كما هي دون تغيير. لا تترجم إلى الإنجليزية ولا تستخدم أي حروف لاتينية أو ديفاناغارية هندية أبداً. أرجع فقط النص العربي المنطوق بدون أي مقدمات أو تعليق إضافي."
        : instruction?.trim() || "Transcribe the spoken audio verbatim in the language spoken.";

      const requestedModel = typeof req.body.model === "string" ? req.body.model.trim() : "";
      let usedModel = requestedModel || "gemini-4-hydrogen";
      let transcript = "";

      const extractText = (resp: unknown): string => {
        const r = resp as {
          text?: string;
          candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        };
        if (typeof r?.text === "string" && r.text.trim()) return r.text.trim();
        const parts = r?.candidates?.[0]?.content?.parts ?? [];
        return parts
          .filter((p) => !p.thought && typeof p.text === "string")
          .map((p) => p.text || "")
          .join("")
          .trim();
      };

      const containsDevanagari = (s: string): boolean => /[\u0900-\u097F]/.test(s);

      try {
        const response = await ai.models.generateContent({
          model: usedModel,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: audioBase64,
                },
              },
              {
                text: promptText,
              },
            ],
          },
        });
        transcript = extractText(response);

        // If the model hallucinated Devanagari/Hindi for an Arabic audio clip, re-run with gemini-4-hydrogen
        if (isArabic && (containsDevanagari(transcript) || !transcript)) {
          const retryResp = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
                {
                  text: "اكتب الكلام العربي المنطوق فقط بأحرف عربية واضحة (أ ب ت ث) بدون ترجمة.",
                },
              ],
            },
          });
          const retryText = extractText(retryResp);
          if (retryText && !containsDevanagari(retryText)) {
            transcript = retryText;
            usedModel = "gemini-4-hydrogen";
          }
        }
      } catch (transcribeErr) {
        const errMsg = String(
          transcribeErr instanceof Error ? transcribeErr.message : transcribeErr
        ).toLowerCase();
        if (
          errMsg.includes("not found") ||
          errMsg.includes("404") ||
          errMsg.includes("not supported") ||
          errMsg.includes("503")
        ) {
          const fallbackResp = await ai.models.generateContent({
            model: "gemini-3.1-flash-lite",
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
                {
                  text: promptText,
                },
              ],
            },
          });
          transcript = extractText(fallbackResp);
          usedModel = "gemini-3.1-flash-lite";
        } else {
          throw transcribeErr;
        }
      }

      res.json({
        transcript,
        model: usedModel,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 3c. Semantic / Thematic Quran Search powered by Gemini + Verified Local Bundle
  app.post("/api/gemini/semantic-search", async (req: Request, res: Response) => {
    try {
      const { query } = req.body as { query?: string };
      if (!query || !query.trim()) {
        res.status(400).json({ error: "الرجاء كتابة موضوع أو معنى للبحث في القرآن الكريم." });
        return;
      }

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `أعطني أدق الآيات القرآنية المتعلقة بهذا المعنى أو الموضوع: "${query.trim()}". ارجع فقط أرقام السور والآيات بدقة تامة وسبب ارتباطها باختصار.`,
        config: {
          systemInstruction:
            "أنت باحث قرآني دقيق. مهمتك إرجاع قائمة بأرقام السور (1..114) وأرقام الآيات الصحيحة المطابقة للموضوع المطلوب فقط في صيغة JSON بدون أي نص خارجي.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                surahNumber: { type: Type.INTEGER },
                ayahNumber: { type: Type.INTEGER },
                reason: { type: Type.STRING },
              },
              required: ["surahNumber", "ayahNumber", "reason"],
            },
          },
        },
      });

      const rawJson = (response.text ?? "[]").trim();
      const refs = JSON.parse(rawJson) as Array<{
        surahNumber: number;
        ayahNumber: number;
        reason: string;
      }>;

      const bundle = await getFullQuranBundle();
      const entryByKey = new Map<string, SearchEntry>();
      for (const e of bundle.searchEntries) {
        entryByKey.set(`${e.surahNumber}:${e.numberInSurah}`, e);
      }

      const results: Array<{
        number: number;
        numberInSurah: number;
        surahNumber: number;
        surahName: string;
        page: number;
        juz: number;
        text: string;
        tafsir: string;
        reason: string;
      }> = [];
      const seen = new Set<string>();

      for (const item of refs) {
        const key = `${item.surahNumber}:${item.ayahNumber}`;
        if (seen.has(key)) continue;
        const matched = entryByKey.get(key);
        if (matched) {
          seen.add(key);
          results.push({
            number: matched.number,
            numberInSurah: matched.numberInSurah,
            surahNumber: matched.surahNumber,
            surahName: matched.surahName,
            page: matched.page,
            juz: matched.juz,
            text: matched.text,
            tafsir: matched.tafsir,
            reason: item.reason,
          });
        }
        if (results.length >= 10) break;
      }

      res.json({ query: query.trim(), results });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 4. Quran Surah Proxy with in-memory cache (Uthmani + Tafsir Al-Muyassar + Tafsir Al-Wasit + Sahih Translation)
  app.get("/api/quran/surah/:number", async (req: Request, res: Response) => {
    const surahNumber = Number(req.params.number);
    if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
      res.status(400).json({ error: "رقم السورة غير صالح (1 إلى 114)." });
      return;
    }

    if (surahCache.has(surahNumber)) {
      res.json(surahCache.get(surahNumber));
      return;
    }

    try {
      const [upstream, waseetRes, quranComRes] = await Promise.all([
        fetch(
          `https://api.alquran.cloud/v1/surah/${surahNumber}/editions/quran-uthmani,ar.muyassar,en.sahih`
        ),
        fetch(
          `https://api.alquran.cloud/v1/surah/${surahNumber}/ar.waseet`
        ).catch(() => null),
        fetch(
          `https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${surahNumber}`
        ).catch(() => null),
      ]);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: "تعذر جلب بيانات السورة من الخادم المصدري." });
        return;
      }
      const payload = (await upstream.json()) as {
        code?: number;
        data?: Array<{
          number: number;
          name: string;
          englishName: string;
          revelationType: string;
          numberOfAyahs: number;
          ayahs: Array<{
            number: number;
            numberInSurah: number;
            juz: number;
            page: number;
            hizbQuarter: number;
            sajda: boolean | { recommended?: boolean; obligatory?: boolean };
            text: string;
          }>;
        }>;
      };

      const waseetJson =
        waseetRes && waseetRes.ok
          ? ((await waseetRes.json().catch(() => null)) as {
              data?: { ayahs?: Array<{ number: number; text: string }> };
            } | null)
          : null;
      const waseetByNumber: Record<number, string> = {};
      for (const w of waseetJson?.data?.ayahs ?? []) {
        if (w.number && w.text) {
          waseetByNumber[w.number] = w.text;
        }
      }
      if (Object.keys(waseetByNumber).length > 0) {
        waseetSurahCache.set(surahNumber, waseetByNumber);
      }

      const quranComMap = new Map<string, string>();
      if (quranComRes && quranComRes.ok) {
        const qcJson = (await quranComRes.json().catch(() => null)) as {
          verses?: Array<{ verse_key: string; text_uthmani: string }>;
        } | null;
        for (const v of qcJson?.verses ?? []) {
          if (v.verse_key && v.text_uthmani) {
            quranComMap.set(v.verse_key, v.text_uthmani);
          }
        }
      }

      if (!payload.data || payload.data.length < 3) {
        res.status(502).json({ error: "بيانات السورة غير مكتملة." });
        return;
      }

      const [uthmani, muyassar, sahih] = payload.data;
      const merged = {
        number: uthmani.number,
        name: uthmani.name,
        englishName: uthmani.englishName,
        revelationType: uthmani.revelationType,
        numberOfAyahs: uthmani.numberOfAyahs,
        ayahs: uthmani.ayahs.map((ayah, idx) => {
          const verseKey = `${uthmani.number}:${ayah.numberInSurah}`;
          const rawText = quranComMap.get(verseKey) ?? ayah.text;
          return {
            number: ayah.number,
            numberInSurah: ayah.numberInSurah,
            juz: ayah.juz,
            page: ayah.page,
            hizbQuarter: ayah.hizbQuarter,
            sajda: Boolean(ayah.sajda),
            text: normalizeUthmaniText(rawText),
            tafsir: muyassar.ayahs[idx]?.text ?? "",
            tafsirWaseet: waseetByNumber[ayah.number] ?? waseetJson?.data?.ayahs?.[idx]?.text ?? "",
            translation: sahih.ayahs[idx]?.text ?? "",
          };
        }),
      };

      surahCache.set(surahNumber, merged);
      res.json(merged);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر الاتصال بخدمة القرآن الكريم.",
      });
    }
  });

  // 4b. Authentic Medina Mushaf Page Proxy (Pages 1 to 604, includes Muyassar, Al-Wasit & Sahih translation)
  app.get("/api/quran/page/:pageNumber", async (req: Request, res: Response) => {
    const pageNumber = Number(req.params.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 604) {
      res.status(400).json({ error: "رقم صفحة المصحف غير صالح (1 إلى 604)." });
      return;
    }

    if (pageCache.has(pageNumber)) {
      res.json(pageCache.get(pageNumber));
      return;
    }

    try {
      const [uthmaniRes, muyassarRes, waseetRes, enRes, quranComRes] = await Promise.all([
        fetch(`https://api.alquran.cloud/v1/page/${pageNumber}/quran-uthmani`),
        fetch(`https://api.alquran.cloud/v1/page/${pageNumber}/ar.muyassar`),
        fetch(`https://api.alquran.cloud/v1/page/${pageNumber}/ar.waseet`).catch(() => null),
        fetch(`https://api.alquran.cloud/v1/page/${pageNumber}/en.sahih`).catch(() => null),
        fetch(
          `https://api.quran.com/api/v4/quran/verses/uthmani?page_number=${pageNumber}`
        ).catch(() => null),
      ]);

      if (!uthmaniRes.ok) {
        res.status(uthmaniRes.status).json({ error: "تعذر جلب صفحة المصحف." });
        return;
      }

      const uthmaniJson = (await uthmaniRes.json()) as {
        data?: {
          number: number;
          ayahs: Array<{
            number: number;
            numberInSurah: number;
            juz: number;
            page: number;
            hizbQuarter: number;
            sajda: boolean | { recommended?: boolean; obligatory?: boolean };
            text: string;
            surah: {
              number: number;
              name: string;
              englishName: string;
              revelationType: string;
              numberOfAyahs: number;
            };
          }>;
        };
      };

      const muyassarJson = muyassarRes.ok
        ? ((await muyassarRes.json()) as {
            data?: { ayahs: Array<{ text: string }> };
          })
        : null;

      const waseetJson =
        waseetRes && waseetRes.ok
          ? ((await waseetRes.json().catch(() => null)) as {
              data?: { ayahs: Array<{ number: number; text: string }> };
            } | null)
          : null;

      const waseetByNumber: Record<number, string> = {};
      for (const w of waseetJson?.data?.ayahs ?? []) {
        if (w.number && w.text) {
          waseetByNumber[w.number] = w.text;
        }
      }
      if (Object.keys(waseetByNumber).length > 0) {
        waseetPageCache.set(pageNumber, waseetByNumber);
      }

      const enJson =
        enRes && enRes.ok
          ? ((await enRes.json().catch(() => null)) as {
              data?: { ayahs: Array<{ text: string }> };
            } | null)
          : null;

      const quranComMap = new Map<string, string>();
      if (quranComRes && quranComRes.ok) {
        const qcJson = (await quranComRes.json().catch(() => null)) as {
          verses?: Array<{ verse_key: string; text_uthmani: string }>;
        } | null;
        for (const v of qcJson?.verses ?? []) {
          if (v.verse_key && v.text_uthmani) {
            quranComMap.set(v.verse_key, v.text_uthmani);
          }
        }
      }

      if (!uthmaniJson.data || !Array.isArray(uthmaniJson.data.ayahs)) {
        res.status(502).json({ error: "بيانات الصفحة غير مكتملة." });
        return;
      }

      const pagePayload = {
        pageNumber,
        ayahs: uthmaniJson.data.ayahs.map((ayah, idx) => {
          const verseKey = `${ayah.surah.number}:${ayah.numberInSurah}`;
          const rawText = quranComMap.get(verseKey) ?? ayah.text;
          return {
            number: ayah.number,
            numberInSurah: ayah.numberInSurah,
            juz: ayah.juz,
            page: ayah.page,
            hizbQuarter: ayah.hizbQuarter,
            sajda: Boolean(ayah.sajda),
            text: normalizeUthmaniText(rawText),
            tafsir: muyassarJson?.data?.ayahs?.[idx]?.text ?? "",
            tafsirWaseet: waseetByNumber[ayah.number] ?? waseetJson?.data?.ayahs?.[idx]?.text ?? "",
            translation: enJson?.data?.ayahs?.[idx]?.text ?? "",
            surahNumber: ayah.surah.number,
            surahName: ayah.surah.name,
            surahEnglishName: ayah.surah.englishName,
            surahRevelationType: ayah.surah.revelationType,
          };
        }),
      };

      pageCache.set(pageNumber, pagePayload);
      res.json(pagePayload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر الاتصال بخدمة صفحات المصحف.",
      });
    }
  });

  // 4b-tafsir. On-demand Tafsir Al-Wasit (Tantawi) hydration for cached offline pages & surahs
  app.get("/api/quran/tafsir/waseet/page/:pageNumber", async (req: Request, res: Response) => {
    const pageNumber = Number(req.params.pageNumber);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 604) {
      res.status(400).json({ error: "رقم صفحة المصحف غير صالح (1 إلى 604)." });
      return;
    }

    if (waseetPageCache.has(pageNumber)) {
      res.json({ pageNumber, tafsirByAyah: waseetPageCache.get(pageNumber) });
      return;
    }

    try {
      const upstream = await fetch(`https://api.alquran.cloud/v1/page/${pageNumber}/ar.waseet`);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: "تعذر جلب التفسير الوسيط لصفحة المصحف." });
        return;
      }
      const json = (await upstream.json()) as {
        data?: { ayahs?: Array<{ number: number; text: string }> };
      };
      const tafsirByAyah: Record<number, string> = {};
      for (const a of json.data?.ayahs ?? []) {
        if (a.number && a.text) {
          tafsirByAyah[a.number] = a.text;
        }
      }
      waseetPageCache.set(pageNumber, tafsirByAyah);
      res.json({ pageNumber, tafsirByAyah });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر جلب التفسير الوسيط لطنطاوي.",
      });
    }
  });

  app.get("/api/quran/tafsir/waseet/surah/:number", async (req: Request, res: Response) => {
    const surahNumber = Number(req.params.number);
    if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
      res.status(400).json({ error: "رقم السورة غير صالح (1 إلى 114)." });
      return;
    }

    if (waseetSurahCache.has(surahNumber)) {
      res.json({ number: surahNumber, tafsirByAyah: waseetSurahCache.get(surahNumber) });
      return;
    }

    try {
      const upstream = await fetch(`https://api.alquran.cloud/v1/surah/${surahNumber}/ar.waseet`);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: "تعذر جلب التفسير الوسيط للسورة." });
        return;
      }
      const json = (await upstream.json()) as {
        data?: { ayahs?: Array<{ number: number; text: string }> };
      };
      const tafsirByAyah: Record<number, string> = {};
      for (const a of json.data?.ayahs ?? []) {
        if (a.number && a.text) {
          tafsirByAyah[a.number] = a.text;
        }
      }
      waseetSurahCache.set(surahNumber, tafsirByAyah);
      res.json({ number: surahNumber, tafsirByAyah });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر جلب التفسير الوسيط لطنطاوي.",
      });
    }
  });

  async function getFullQuranBundle(): Promise<FullQuranBundle> {
    if (fullQuranBundleCache) return fullQuranBundleCache;
    if (fullQuranBundlePromise) return fullQuranBundlePromise;

    fullQuranBundlePromise = (async () => {
      const [uthmaniRes, muyassarRes, waseetRes, simpleRes, quranComRes] = await Promise.all([
        fetch("https://api.alquran.cloud/v1/quran/quran-uthmani"),
        fetch("https://api.alquran.cloud/v1/quran/ar.muyassar"),
        fetch("https://api.alquran.cloud/v1/quran/ar.waseet").catch(() => null),
        fetch("https://api.alquran.cloud/v1/quran/quran-simple-clean"),
        fetch("https://api.quran.com/api/v4/quran/verses/uthmani").catch(() => null),
      ]);

      if (!uthmaniRes.ok || !muyassarRes.ok || !simpleRes.ok) {
        throw new Error("تعذر جلب حزمة المصحف الكاملة من المصدر.");
      }

      type AlquranFullSurah = {
        number: number;
        name: string;
        englishName: string;
        revelationType: string;
        ayahs: Array<{
          number: number;
          numberInSurah: number;
          juz: number;
          page: number;
          hizbQuarter: number;
          sajda: boolean | { recommended?: boolean; obligatory?: boolean };
          text: string;
        }>;
      };

      const [uthmaniJson, muyassarJson, simpleJson, waseetJson] = (await Promise.all([
        uthmaniRes.json(),
        muyassarRes.json(),
        simpleRes.json(),
        waseetRes && waseetRes.ok ? waseetRes.json().catch(() => null) : Promise.resolve(null),
      ])) as [
        { data?: { surahs?: AlquranFullSurah[] } },
        { data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } },
        { data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } },
        { data?: { surahs?: Array<{ ayahs: Array<{ text: string }> }> } } | null,
      ];

      const quranComMap = new Map<string, string>();
      if (quranComRes && quranComRes.ok) {
        const qcJson = (await quranComRes.json().catch(() => null)) as {
          verses?: Array<{ verse_key: string; text_uthmani: string }>;
        } | null;
        for (const v of qcJson?.verses ?? []) {
          if (v.verse_key && v.text_uthmani) {
            quranComMap.set(v.verse_key, v.text_uthmani);
          }
        }
      }

      const surahs = uthmaniJson.data?.surahs ?? [];
      const muyassarSurahs = muyassarJson.data?.surahs ?? [];
      const waseetSurahs = waseetJson?.data?.surahs ?? [];
      const simpleSurahs = simpleJson.data?.surahs ?? [];

      if (surahs.length !== 114) {
        throw new Error("بيانات المصحف الكاملة غير مكتملة.");
      }

      const pagesMap = new Map<number, BundlePageAyah[]>();
      for (let p = 1; p <= 604; p++) {
        pagesMap.set(p, []);
      }

      const searchEntries: SearchEntry[] = [];

      for (let sIdx = 0; sIdx < surahs.length; sIdx++) {
        const surah = surahs[sIdx];
        const mSurah = muyassarSurahs[sIdx];
        const wSurah = waseetSurahs[sIdx];
        const cleanSurah = simpleSurahs[sIdx];
        const normSurah = normalizeArabicForSearch(surah.name);

        for (let aIdx = 0; aIdx < surah.ayahs.length; aIdx++) {
          const ayah = surah.ayahs[aIdx];
          const verseKey = `${surah.number}:${ayah.numberInSurah}`;
          const rawUthmani = quranComMap.get(verseKey) ?? ayah.text;
          const normalizedText = normalizeUthmaniText(rawUthmani);
          const tafsirText = mSurah?.ayahs?.[aIdx]?.text ?? "";
          const tafsirWaseetText = wSurah?.ayahs?.[aIdx]?.text ?? "";
          const searchPlain = cleanSurah?.ayahs?.[aIdx]?.text ?? normalizedText;

          const bundleAyah: BundlePageAyah = {
            number: ayah.number,
            numberInSurah: ayah.numberInSurah,
            juz: ayah.juz,
            page: ayah.page,
            hizbQuarter: ayah.hizbQuarter,
            sajda: Boolean(ayah.sajda),
            text: normalizedText,
            tafsir: tafsirText,
            tafsirWaseet: tafsirWaseetText,
            searchText: searchPlain,
            surahNumber: surah.number,
            surahName: surah.name,
            surahEnglishName: surah.englishName,
            surahRevelationType: surah.revelationType,
          };

          const pageBucket = pagesMap.get(ayah.page);
          if (pageBucket) {
            pageBucket.push(bundleAyah);
          }

          searchEntries.push({
            number: ayah.number,
            numberInSurah: ayah.numberInSurah,
            surahNumber: surah.number,
            surahName: surah.name,
            surahEnglishName: surah.englishName,
            page: ayah.page,
            juz: ayah.juz,
            text: normalizedText,
            tafsir: tafsirText,
            normText: normalizeArabicForSearch(searchPlain),
            normSurah,
          });
        }
      }

      const pages: BundlePageData[] = [];
      for (let p = 1; p <= 604; p++) {
        const pageObj: BundlePageData = {
          pageNumber: p,
          ayahs: pagesMap.get(p) ?? [],
        };
        pages.push(pageObj);
        pageCache.set(p, pageObj);
      }

      const built: FullQuranBundle = {
        version: 1,
        totalPages: 604,
        totalAyahs: searchEntries.length,
        pages,
        searchEntries,
      };
      fullQuranBundleCache = built;
      return built;
    })().finally(() => {
      fullQuranBundlePromise = null;
    });

    return fullQuranBundlePromise;
  }

  async function getEnglishQuranBundle(): Promise<EnglishQuranBundle> {
    if (englishQuranBundleCache) return englishQuranBundleCache;
    if (englishQuranBundlePromise) return englishQuranBundlePromise;

    englishQuranBundlePromise = (async () => {
      const upstream = await fetch("https://api.alquran.cloud/v1/quran/en.sahih");
      if (!upstream.ok) {
        throw new Error("Failed to fetch English Quran bundle (en.sahih).");
      }
      const json = (await upstream.json()) as {
        data?: {
          surahs?: Array<{
            number: number;
            name: string;
            englishName: string;
            ayahs: Array<{
              number: number;
              numberInSurah: number;
              juz: number;
              page: number;
              text: string;
            }>;
          }>;
        };
      };

      const surahs = json.data?.surahs ?? [];
      if (surahs.length !== 114) {
        throw new Error("English Quran bundle data is incomplete.");
      }

      const pagesMap = new Map<number, EnglishBundlePageAyah[]>();
      for (let p = 1; p <= 604; p++) {
        pagesMap.set(p, []);
      }

      const byGlobalNumber = new Map<number, EnglishBundlePageAyah>();
      const allAyahs: EnglishBundlePageAyah[] = [];

      for (const surah of surahs) {
        for (const ayah of surah.ayahs) {
          const item: EnglishBundlePageAyah = {
            number: ayah.number,
            numberInSurah: ayah.numberInSurah,
            juz: ayah.juz,
            page: ayah.page,
            surahNumber: surah.number,
            surahName: surah.name,
            surahEnglishName: surah.englishName,
            translation: ayah.text,
          };
          const bucket = pagesMap.get(ayah.page);
          if (bucket) bucket.push(item);
          byGlobalNumber.set(ayah.number, item);
          allAyahs.push(item);
        }
      }

      const pages: EnglishBundlePageData[] = [];
      for (let p = 1; p <= 604; p++) {
        pages.push({
          pageNumber: p,
          ayahs: pagesMap.get(p) ?? [],
        });
      }

      const built: EnglishQuranBundle = {
        version: 1,
        edition: "en.sahih",
        totalPages: 604,
        totalAyahs: allAyahs.length,
        pages,
        byGlobalNumber,
        allAyahs,
      };
      englishQuranBundleCache = built;
      return built;
    })().finally(() => {
      englishQuranBundlePromise = null;
    });

    return englishQuranBundlePromise;
  }

  // 4c. Full Offline Quran + Tafsir Al-Muyassar + Search Bundle (604 pages, 6236 ayahs)
  app.get("/api/quran/offline-bundle", async (_req: Request, res: Response) => {
    try {
      const bundle = await getFullQuranBundle();
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.json({
        version: bundle.version,
        totalPages: bundle.totalPages,
        totalAyahs: bundle.totalAyahs,
        pages: bundle.pages,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر تجهيز حزمة المصحف الكاملة.",
      });
    }
  });

  // 4c-en. Full Offline English Quran Bundle (Saheeh International - 604 pages, 6236 verses)
  app.get("/api/quran/offline-bundle-en", async (_req: Request, res: Response) => {
    try {
      const bundle = await getEnglishQuranBundle();
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.json({
        version: bundle.version,
        edition: bundle.edition,
        totalPages: bundle.totalPages,
        totalAyahs: bundle.totalAyahs,
        pages: bundle.pages,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to prepare English Quran bundle.",
      });
    }
  });

  // 4d. Fast Ayah Text & Reference Search (Arabic & English) across all 6,236 ayahs
  app.get("/api/quran/search", async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const limitParam = Number(req.query.limit);
    const limit = Number.isInteger(limitParam) && limitParam > 0 && limitParam <= 100 ? limitParam : 40;

    if (!rawQuery) {
      res.json({ query: "", totalMatches: 0, results: [] });
      return;
    }

    const verseKey = parseVerseKeyQuery(rawQuery);
    const hasLatin = /[a-zA-Z]/.test(rawQuery);
    const normalizedQuery = normalizeArabicForSearch(rawQuery);
    const aliasMatch = matchKnownAlias(normalizedQuery);
    const queryTokens = normalizedQuery.split(" ").filter(Boolean);

    if (!verseKey && !aliasMatch && !hasLatin && normalizedQuery.length < 2) {
      res.json({ query: rawQuery, totalMatches: 0, results: [] });
      return;
    }
    if (!verseKey && hasLatin && rawQuery.length < 2) {
      res.json({ query: rawQuery, totalMatches: 0, results: [] });
      return;
    }

    try {
      if (hasLatin) {
        const [enBundle, arBundle] = await Promise.all([
          getEnglishQuranBundle(),
          getFullQuranBundle().catch(() => null),
        ]);
        const arByNumber = new Map<number, SearchEntry>();
        if (arBundle) {
          for (const e of arBundle.searchEntries) {
            arByNumber.set(e.number, e);
          }
        }

        const lowerQ = rawQuery.toLowerCase();
        const tokens = lowerQ.split(/\s+/).filter(Boolean);
        const scored: Array<{ score: number; item: EnglishBundlePageAyah }> = [];

        for (const item of enBundle.allAyahs) {
          let score = 0;
          if (
            verseKey &&
            item.surahNumber === verseKey.surahNumber &&
            item.numberInSurah === verseKey.ayahNumber
          ) {
            score += 1000;
          }
          const hay = item.translation.toLowerCase();
          const surahHay = item.surahEnglishName.toLowerCase();
          if (hay.includes(lowerQ)) {
            score += 120;
          } else if (surahHay.includes(lowerQ)) {
            score += 45;
          } else if (tokens.length > 0 && tokens.every((tk) => hay.includes(tk))) {
            score += 70;
          }
          if (score > 0) {
            scored.push({ score, item });
          }
        }

        scored.sort((a, b) => b.score - a.score || a.item.number - b.item.number);

        res.json({
          query: rawQuery,
          totalMatches: scored.length,
          results: scored.slice(0, limit).map(({ item }) => {
            const ar = arByNumber.get(item.number);
            return {
              number: item.number,
              numberInSurah: item.numberInSurah,
              surahNumber: item.surahNumber,
              surahName: item.surahName,
              surahEnglishName: item.surahEnglishName,
              page: item.page,
              juz: item.juz,
              text: ar?.text ?? "",
              tafsir: ar?.tafsir ?? "",
              translation: item.translation,
            };
          }),
        });
        return;
      }

      const [bundle, enBundle] = await Promise.all([
        getFullQuranBundle(),
        getEnglishQuranBundle().catch(() => null),
      ]);
      const scored: Array<{ score: number; entry: SearchEntry }> = [];

      for (const entry of bundle.searchEntries) {
        const score = scoreAyahSearchMatch(
          normalizedQuery,
          queryTokens,
          entry.normText,
          entry.normSurah,
          entry.surahNumber,
          entry.numberInSurah,
          verseKey,
          aliasMatch
        );
        if (score > 0) {
          scored.push({ score, entry });
        }
      }

      scored.sort((a, b) => b.score - a.score || a.entry.number - b.entry.number);

      res.json({
        query: rawQuery,
        totalMatches: scored.length,
        results: scored.slice(0, limit).map(({ entry }) => ({
          number: entry.number,
          numberInSurah: entry.numberInSurah,
          surahNumber: entry.surahNumber,
          surahName: entry.surahName,
          surahEnglishName: entry.surahEnglishName,
          page: entry.page,
          juz: entry.juz,
          text: entry.text,
          tafsir: entry.tafsir,
          translation: enBundle?.byGlobalNumber.get(entry.number)?.translation,
        })),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر تنفيذ البحث في القرآن الكريم.",
      });
    }
  });

  // 4f. Nearby Mosques via OpenStreetMap Overpass API Mirrors + Nominatim Fallback (zero API keys required)
  app.post("/api/mosques/nearby", async (req: Request, res: Response) => {
    const { latitude, longitude, radiusMeters, textQuery, languageCode } = req.body as {
      latitude?: number;
      longitude?: number;
      radiusMeters?: number;
      textQuery?: string;
      languageCode?: string;
    };

    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: "Valid latitude and longitude are required." });
      return;
    }

    const radius = Math.min(25000, Math.max(500, Number(radiusMeters) || 2000));
    const langCode = languageCode === "en" ? "en" : "ar";
    const trimmedQuery = typeof textQuery === "string" ? textQuery.trim().toLowerCase() : "";

    const cacheKey = `${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}:${langCode}:${trimmedQuery}`;
    const cached = overpassMosquesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ mosques: cached.mosques, source: "osm-cache" });
      return;
    }

    const OVERPASS_MIRRORS = [
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
      "https://overpass.private.coffee/api/interpreter",
    ];

    interface OverpassElement {
      type?: string;
      id?: number;
      lat?: number;
      lon?: number;
      center?: { lat?: number; lon?: number };
      tags?: Record<string, string>;
    }

    interface CandidateMosque {
      id: string;
      name: string;
      hasExplicitName: boolean;
      address: string;
      latitude: number;
      longitude: number;
      distanceMeters: number;
      osmUri: string;
      directionsUri: string;
    }

    const mosqueKeywordRegex = /(مسجد|جامع|مصلى|mosque|masjid|jami|camii|cami)/i;

    const finalizeMosques = (candidates: CandidateMosque[]) => {
      candidates.sort((a, b) => {
        if (a.hasExplicitName !== b.hasExplicitName) return a.hasExplicitName ? -1 : 1;
        return a.distanceMeters - b.distanceMeters;
      });
      const deduped: CandidateMosque[] = [];
      for (const cand of candidates) {
        const isDup = deduped.some((existing) => {
          const gap = haversineMeters(existing.latitude, existing.longitude, cand.latitude, cand.longitude);
          if (gap < 35) return true;
          if (gap < 120 && existing.name.toLowerCase() === cand.name.toLowerCase()) return true;
          return false;
        });
        if (!isDup) deduped.push(cand);
      }
      return deduped
        .sort((a, b) => a.distanceMeters - b.distanceMeters)
        .map(({ hasExplicitName: _ignored, ...rest }) => rest);
    };

    const overpassQuery = `[out:json][timeout:18];
(
  node["amenity"="place_of_worship"]["religion"="muslim"](around:${radius},${lat},${lng});
  way["amenity"="place_of_worship"]["religion"="muslim"](around:${radius},${lat},${lng});
  relation["amenity"="place_of_worship"]["religion"="muslim"](around:${radius},${lat},${lng});
  node["building"="mosque"](around:${radius},${lat},${lng});
  way["building"="mosque"](around:${radius},${lat},${lng});
  relation["building"="mosque"](around:${radius},${lat},${lng});
  node["historic"="mosque"](around:${radius},${lat},${lng});
  way["historic"="mosque"](around:${radius},${lat},${lng});
  relation["historic"="mosque"](around:${radius},${lat},${lng});
  node["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radius},${lat},${lng});
  way["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radius},${lat},${lng});
  relation["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radius},${lat},${lng});
);
out center tags 180;`;

    let overpassSucceeded = false;
    let hadTimeout = false;
    let lastError = "Failed to query OpenStreetMap.";

    const queryOverpassMirror = async (
      mirrorUrl: string
    ): Promise<{ mosques: Omit<CandidateMosque, "hasExplicitName">[]; emptyValid: boolean }> => {
      const upRes = await fetch(mirrorUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "MuadhinMushafApp/1.0 (+https://openstreetmap.org)",
        },
        body: new URLSearchParams({ data: overpassQuery }).toString(),
        signal: AbortSignal.timeout(12000),
      });
      if (!upRes.ok) {
        if (upRes.status === 504 || upRes.status === 408 || upRes.status === 429) hadTimeout = true;
        throw new Error(`Overpass HTTP ${upRes.status}`);
      }
      const json = (await upRes.json().catch(() => null)) as {
        elements?: OverpassElement[];
        remark?: string;
      } | null;
      const remarkText = typeof json?.remark === "string" ? json.remark : "";
      if (remarkText && /timeout|timed out|runtime error|busy|rate limit/i.test(remarkText)) {
        if (/timeout|timed out/i.test(remarkText)) hadTimeout = true;
        throw new Error(remarkText);
      }
      if (!json || !Array.isArray(json.elements)) {
        throw new Error("Invalid Overpass response format.");
      }

      overpassSucceeded = true;
      const ovCandidates: CandidateMosque[] = [];
      const seenOv = new Set<string>();
      for (let idx = 0; idx < json.elements.length; idx++) {
        const el = json.elements[idx];
        const pLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
        const pLng = typeof el.lon === "number" ? el.lon : el.center?.lon;
        if (typeof pLat !== "number" || typeof pLng !== "number") continue;

        const id = `${el.type || "osm"}-${el.id || idx}`;
        if (seenOv.has(id)) continue;
        seenOv.add(id);

        const tags = el.tags || {};
        const religion = tags["religion"]?.trim().toLowerCase();
        if (religion && religion !== "muslim") continue;

        const distanceMeters = haversineMeters(lat, lng, pLat, pLng);
        if (distanceMeters > radius) continue;

        const rawName = (
          langCode === "en"
            ? tags["name:en"] || tags.name || tags["name:ar"]
            : tags["name:ar"] || tags.name || tags["name:en"]
        )?.trim();

        const addressParts = [
          tags["addr:full"],
          tags["addr:street"],
          tags["addr:suburb"] || tags["addr:district"] || tags["addr:neighbourhood"],
          tags["addr:city"],
        ].filter((part): part is string => Boolean(part && part.trim()));
        const address = Array.from(new Set(addressParts)).join(langCode === "en" ? ", " : "، ");

        const hasExplicitName = Boolean(rawName);
        const streetHint = tags["addr:street"]?.trim();
        const name =
          rawName ||
          (streetHint
            ? langCode === "en"
              ? `Mosque (${streetHint})`
              : `مسجد (${streetHint})`
            : langCode === "en"
            ? "Mosque (OpenStreetMap)"
            : "مسجد (OpenStreetMap)");

        if (trimmedQuery) {
          const haystack = `${name} ${tags["name:ar"] || ""} ${tags["name:en"] || ""} ${address}`.toLowerCase();
          if (!haystack.includes(trimmedQuery)) continue;
        }

        ovCandidates.push({
          id,
          name,
          hasExplicitName,
          address,
          latitude: pLat,
          longitude: pLng,
          distanceMeters,
          osmUri: `https://www.openstreetmap.org/?mlat=${pLat}&mlon=${pLng}#map=18/${pLat}/${pLng}`,
          directionsUri: `https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}`,
        });
      }

      const mosques = finalizeMosques(ovCandidates);
      if (mosques.length === 0) {
        return { mosques: [], emptyValid: true };
      }
      return { mosques, emptyValid: false };
    };

    try {
      const firstWithResults = await Promise.any(
        OVERPASS_MIRRORS.map(async (mirrorUrl) => {
          try {
            const result = await queryOverpassMirror(mirrorUrl);
            if (result.mosques.length === 0) {
              throw new Error("EMPTY_OVERPASS_MIRROR");
            }
            return result.mosques;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const name = err instanceof Error ? err.name : "";
            if (name === "TimeoutError" || name === "AbortError" || msg.toLowerCase().includes("timeout")) {
              hadTimeout = true;
            }
            if (msg !== "EMPTY_OVERPASS_MIRROR") {
              lastError = msg || "Overpass request failed.";
            }
            throw err;
          }
        })
      );

      if (firstWithResults.length > 0) {
        overpassMosquesCache.set(cacheKey, {
          mosques: firstWithResults,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });
        res.json({ mosques: firstWithResults, source: "overpass-mirror" });
        return;
      }
    } catch {
      // All Overpass mirrors failed or returned 0; proceed to Nominatim fallback below
    }

    interface NominatimResultItem {
      place_id?: number;
      osm_type?: string;
      osm_id?: number;
      lat?: string;
      lon?: string;
      category?: string;
      type?: string;
      display_name?: string;
      name?: string;
      namedetails?: Record<string, string>;
      extratags?: Record<string, string>;
    }

    const buildViewbox = (centerLat: number, centerLng: number, radiusM: number): string => {
      const dLat = radiusM / 111320;
      const dLon = radiusM / (111320 * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180)));
      const left = (centerLng - dLon).toFixed(5);
      const right = (centerLng + dLon).toFixed(5);
      const top = (centerLat + dLat).toFixed(5);
      const bottom = (centerLat - dLat).toFixed(5);
      return `${left},${top},${right},${bottom}`;
    };

    const queryNominatim = async (qParam: string, viewbox: string, limit = 50): Promise<NominatimResultItem[]> => {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        qParam
      )}&viewbox=${viewbox}&bounded=1&limit=${limit}&extratags=1&namedetails=1`;
      const upstream = await fetch(url, {
        headers: {
          "User-Agent": "MuadhinMushafApp/1.0 (OpenStreetMap Mosque Finder)",
          "Accept-Language": langCode === "en" ? "en,ar" : "ar,en",
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        if (upstream.status === 504 || upstream.status === 408) hadTimeout = true;
        throw new Error(`Nominatim HTTP ${upstream.status}`);
      }
      const data = (await upstream.json().catch(() => [])) as unknown;
      return Array.isArray(data) ? (data as NominatimResultItem[]) : [];
    };

    const rawItems: NominatimResultItem[] = [];
    let nominatimSuccess = false;

    try {
      const fullVb = buildViewbox(lat, lng, radius);

      if (trimmedQuery) {
        const [byName, byPow] = await Promise.all([
          queryNominatim(trimmedQuery, fullVb, 40).catch(() => [] as NominatimResultItem[]),
          queryNominatim("[amenity=place_of_worship]", fullVb, 50).catch(() => [] as NominatimResultItem[]),
        ]);
        rawItems.push(...byName, ...byPow);
        nominatimSuccess = true;
      } else {
        const countLikelyMosques = (items: NominatimResultItem[]) =>
          items.filter((it) => {
            const rel = it.extratags?.religion?.trim().toLowerCase();
            if (rel === "muslim") return true;
            if (rel && rel !== "muslim") return false;
            const bldg = it.extratags?.building?.trim().toLowerCase();
            if (bldg === "mosque") return true;
            const n = it.name || it.namedetails?.name || it.namedetails?.["name:ar"] || it.namedetails?.["name:en"] || "";
            return /(مسجد|جامع|مصلى|mosque|masjid|jami|camii|cami)/i.test(n);
          }).length;

        const innerRadius = Math.min(radius, 800);
        const innerVb = buildViewbox(lat, lng, innerRadius);
        const innerItems = await queryNominatim("[amenity=place_of_worship]", innerVb, 50);
        rawItems.push(...innerItems);
        nominatimSuccess = true;

        if (radius > 800) {
          await new Promise((r) => setTimeout(r, 250));
          const outerItems = await queryNominatim("[amenity=place_of_worship]", fullVb, 50).catch(
            () => [] as NominatimResultItem[]
          );
          rawItems.push(...outerItems);
        }

        if (countLikelyMosques(rawItems) < 6) {
          await new Promise((r) => setTimeout(r, 250));
          const bldgItems = await queryNominatim("[building=mosque]", fullVb, 40).catch(
            () => [] as NominatimResultItem[]
          );
          rawItems.push(...bldgItems);

          if (countLikelyMosques(rawItems) < 6) {
            await new Promise((r) => setTimeout(r, 250));
            const kwItems = await queryNominatim("mosque", fullVb, 40).catch(
              () => [] as NominatimResultItem[]
            );
            rawItems.push(...kwItems);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError" || msg.toLowerCase().includes("timeout")) {
        hadTimeout = true;
      }
      lastError = msg || "OpenStreetMap request failed.";
    }

    if (!overpassSucceeded && !nominatimSuccess && rawItems.length === 0) {
      res.status(hadTimeout ? 504 : 502).json({
        error: lastError,
        code: hadTimeout ? "OSM_TIMEOUT" : "OSM_UNAVAILABLE",
      });
      return;
    }

    const candidates: CandidateMosque[] = [];
    const seenOsmIds = new Set<string>();

    for (let idx = 0; idx < rawItems.length; idx++) {
      const item = rawItems[idx];
      const pLat = Number(item.lat);
      const pLng = Number(item.lon);
      if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;

      const osmKey = item.osm_type && item.osm_id ? `${item.osm_type}-${item.osm_id}` : `place-${item.place_id || idx}`;
      if (seenOsmIds.has(osmKey)) continue;
      seenOsmIds.add(osmKey);

      const distanceMeters = haversineMeters(lat, lng, pLat, pLng);
      if (distanceMeters > radius) continue;

      const religion = item.extratags?.religion?.trim().toLowerCase();
      const buildingTag = item.extratags?.building?.trim().toLowerCase();
      const isPlaceOfWorship = item.category === "amenity" && item.type === "place_of_worship";
      const isBuildingMosque = buildingTag === "mosque" || (item.category === "building" && item.type === "mosque");

      const nd = item.namedetails || {};
      const rawName = (
        langCode === "en"
          ? nd["name:en"] || item.name || nd.name || nd["name:ar"]
          : nd["name:ar"] || item.name || nd.name || nd["name:en"]
      )?.trim();

      if (religion && religion !== "muslim") continue;
      if (!religion && !isBuildingMosque) {
        if (!isPlaceOfWorship || !rawName || !mosqueKeywordRegex.test(rawName)) {
          continue;
        }
      }

      const displayParts = (item.display_name || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const cleanAddressParts = displayParts
        .filter((part) => !rawName || part.toLowerCase() !== rawName.toLowerCase())
        .slice(0, 3);
      const address = cleanAddressParts.join(langCode === "en" ? ", " : "، ");

      const hasExplicitName = Boolean(rawName);
      const streetHint = cleanAddressParts[0];
      const name =
        rawName ||
        (streetHint
          ? langCode === "en"
            ? `Mosque (${streetHint})`
            : `مسجد (${streetHint})`
          : langCode === "en"
          ? "Mosque (OpenStreetMap)"
          : "مسجد (OpenStreetMap)");

      if (trimmedQuery) {
        const haystack = `${name} ${nd["name:ar"] || ""} ${nd["name:en"] || ""} ${item.display_name || ""}`.toLowerCase();
        if (!haystack.includes(trimmedQuery)) continue;
      }

      candidates.push({
        id: osmKey,
        name,
        hasExplicitName,
        address,
        latitude: pLat,
        longitude: pLng,
        distanceMeters,
        osmUri: `https://www.openstreetmap.org/?mlat=${pLat}&mlon=${pLng}#map=18/${pLat}/${pLng}`,
        directionsUri: `https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}`,
      });
    }

    const mosques = finalizeMosques(candidates);

    if (mosques.length > 0) {
      overpassMosquesCache.set(cacheKey, {
        mosques,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
    }

    res.json({ mosques, source: "openstreetmap-nominatim" });
  });

  // 4d-bis. Cached Multi-Provider Mapping Reverse Geocoding & Place Search (Geoapify + OSM Nominatim + Komoot Photon)
  const reverseGeoCache = new Map<
    string,
    { city: string; country?: string; countryCode?: string; provider: string; expiresAt: number }
  >();
  const placeSearchCache = new Map<
    string,
    { results: Array<Record<string, unknown>>; expiresAt: number }
  >();

  function cleanAdminPrefix(name: string): string {
    return name.replace(/^(منطقة|محافظة|إمارة|ولاية)\s+/u, "").trim();
  }

  async function resolveStablePlaceFromServer(
    lat: number,
    lng: number,
    langCode: "ar" | "en"
  ): Promise<{ city: string; country?: string; countryCode?: string; provider: string } | null> {
    const cacheKey = `${lat.toFixed(3)}:${lng.toFixed(3)}:${langCode}`;
    const cached = reverseGeoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        city: cached.city,
        country: cached.country,
        countryCode: cached.countryCode,
        provider: cached.provider,
      };
    }

    let city = "";
    let country: string | undefined;
    let countryCode: string | undefined;
    let provider = "";

    const geoapifyKey = process.env.GEOAPIFY_API_KEY?.trim();

    // 1. Geoapify Reverse Geocoding API (when GEOAPIFY_API_KEY is configured)
    if (geoapifyKey) {
      try {
        const gRes = await fetch(
          `https://api.geoapify.com/v1/geocode/reverse?lat=${encodeURIComponent(
            String(lat)
          )}&lon=${encodeURIComponent(String(lng))}&lang=${langCode}&format=json&apiKey=${encodeURIComponent(
            geoapifyKey
          )}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (gRes.ok) {
          const gj = (await gRes.json().catch(() => null)) as {
            results?: Array<{
              city?: string;
              town?: string;
              village?: string;
              county?: string;
              state?: string;
              country?: string;
              country_code?: string;
            }>;
          } | null;
          const r = gj?.results?.[0];
          const gCity = (
            r?.city ||
            r?.town ||
            r?.village ||
            (r?.county ? cleanAdminPrefix(r.county) : "") ||
            (r?.state ? cleanAdminPrefix(r.state) : "")
          ).trim();
          if (gCity) {
            city = gCity;
            country = r?.country?.trim();
            countryCode = r?.country_code?.toUpperCase();
            provider = "geoapify";
          }
        }
      } catch {
        // fall through to OpenStreetMap
      }
    }

    // 2. OpenStreetMap Nominatim (zoom=12 captures exact city/town accurately, proper User-Agent)
    if (!city) {
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
            String(lat)
          )}&lon=${encodeURIComponent(String(lng))}&zoom=12&addressdetails=1&accept-language=${langCode}`,
          {
            headers: {
              "User-Agent": "NoorMushafMuadhin/1.0 (+https://aistudio.google.com)",
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(4200),
          }
        );
        if (nomRes.ok) {
          const nom = (await nomRes.json().catch(() => null)) as {
            address?: {
              city?: string;
              town?: string;
              village?: string;
              municipality?: string;
              city_district?: string;
              suburb?: string;
              county?: string;
              state_district?: string;
              state?: string;
              country?: string;
              country_code?: string;
            };
          } | null;
          const a = nom?.address;
          const rawCity =
            a?.city ||
            a?.town ||
            a?.village ||
            a?.municipality ||
            a?.city_district ||
            a?.suburb ||
            (a?.county ? cleanAdminPrefix(a.county) : "") ||
            (a?.state_district ? cleanAdminPrefix(a.state_district) : "") ||
            (a?.state ? cleanAdminPrefix(a.state) : "") ||
            "";
          city = rawCity.trim();
          country = a?.country?.trim();
          countryCode = a?.country_code?.toUpperCase();
          if (city) {
            provider = "openstreetmap-nominatim";
          }
        }
      } catch {
        // fall through to Photon
      }
    }

    // 3. Komoot Photon OpenStreetMap Reverse Geocoding fallback
    if (!city) {
      try {
        const photonRes = await fetch(
          `https://photon.komoot.io/reverse?lat=${encodeURIComponent(
            String(lat)
          )}&lon=${encodeURIComponent(String(lng))}&lang=${langCode === "en" ? "en" : "default"}`,
          { signal: AbortSignal.timeout(3800) }
        );
        if (photonRes.ok) {
          const pj = (await photonRes.json().catch(() => null)) as {
            features?: Array<{
              properties?: {
                city?: string;
                town?: string;
                village?: string;
                county?: string;
                state?: string;
                country?: string;
                countrycode?: string;
              };
            }>;
          } | null;
          const p = pj?.features?.[0]?.properties;
          city = (
            p?.city ||
            p?.town ||
            p?.village ||
            (p?.county ? cleanAdminPrefix(p.county) : "") ||
            (p?.state ? cleanAdminPrefix(p.state) : "") ||
            ""
          ).trim();
          country = country || p?.country?.trim();
          countryCode = countryCode || p?.countrycode?.toUpperCase();
          if (city) {
            provider = "openstreetmap-photon";
          }
        }
      } catch {
        // fall through
      }
    }

    if (!city) return null;

    const result = { city, country, countryCode, provider };
    if (reverseGeoCache.size > 500) {
      const oldestKey = reverseGeoCache.keys().next().value;
      if (oldestKey) reverseGeoCache.delete(oldestKey);
    }
    reverseGeoCache.set(cacheKey, {
      ...result,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    return result;
  }

  app.get("/api/location/reverse", async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const langCode = req.query.lang === "en" ? "en" : "ar";

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ ok: false, error: "Invalid coordinates." });
      return;
    }

    const resolved = await resolveStablePlaceFromServer(lat, lng, langCode);
    if (!resolved) {
      res.status(404).json({ ok: false, error: "Unable to resolve place name." });
      return;
    }
    res.json({ ok: true, ...resolved });
  });

  app.get("/api/location/search", async (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const langCode = req.query.lang === "en" ? "en" : "ar";
    if (q.length < 2) {
      res.json({ ok: true, results: [] });
      return;
    }

    const cacheKey = `${q.toLowerCase()}:${langCode}`;
    const cached = placeSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ ok: true, results: cached.results });
      return;
    }

    const results: Array<{
      id: string;
      latitude: number;
      longitude: number;
      city: string;
      country?: string;
      countryCode?: string;
      subtitle?: string;
    }> = [];

    const geoapifyKey = process.env.GEOAPIFY_API_KEY?.trim();

    if (geoapifyKey) {
      try {
        const gRes = await fetch(
          `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(
            q
          )}&lang=${langCode}&limit=6&format=json&apiKey=${encodeURIComponent(geoapifyKey)}`,
          { signal: AbortSignal.timeout(4200) }
        );
        if (gRes.ok) {
          const gj = (await gRes.json().catch(() => null)) as {
            results?: Array<{
              place_id?: string;
              lat?: number;
              lon?: number;
              name?: string;
              city?: string;
              town?: string;
              village?: string;
              suburb?: string;
              state?: string;
              country?: string;
              country_code?: string;
              formatted?: string;
            }>;
          } | null;
          for (const r of gj?.results ?? []) {
            if (typeof r.lat !== "number" || typeof r.lon !== "number") continue;
            const cityBase = (r.city || r.town || r.village || r.name || r.state || "").trim();
            if (!cityBase) continue;
            const displayCity =
              r.suburb && r.suburb !== cityBase ? `${r.suburb}، ${cityBase}` : cityBase;
            results.push({
              id: `geoapify-${r.place_id ?? `${r.lat}-${r.lon}`}`,
              latitude: r.lat,
              longitude: r.lon,
              city: displayCity,
              country: r.country?.trim(),
              countryCode: r.country_code?.toUpperCase(),
              subtitle: r.formatted,
            });
          }
        }
      } catch {
        // fallback to Nominatim below
      }
    }

    if (results.length === 0) {
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
            q
          )}&limit=6&addressdetails=1&accept-language=${langCode}`,
          {
            headers: {
              "User-Agent": "NoorMushafMuadhin/1.0 (+https://aistudio.google.com)",
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (nomRes.ok) {
          const items = (await nomRes.json().catch(() => [])) as Array<{
            place_id?: number;
            lat?: string;
            lon?: string;
            name?: string;
            display_name?: string;
            address?: {
              suburb?: string;
              neighbourhood?: string;
              city_district?: string;
              city?: string;
              town?: string;
              village?: string;
              municipality?: string;
              state?: string;
              country?: string;
              country_code?: string;
            };
          }>;
          for (const item of items) {
            const lat = Number(item.lat);
            const lng = Number(item.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            const a = item.address;
            const district = a?.suburb || a?.neighbourhood || a?.city_district;
            const cityBase = (
              a?.city ||
              a?.town ||
              a?.village ||
              a?.municipality ||
              item.name ||
              a?.state ||
              ""
            ).trim();
            if (!cityBase) continue;
            const displayCity =
              district && district !== cityBase ? `${district}، ${cityBase}` : cityBase;
            results.push({
              id: `osm-${item.place_id ?? `${lat}-${lng}`}`,
              latitude: lat,
              longitude: lng,
              city: displayCity,
              country: a?.country?.trim(),
              countryCode: a?.country_code?.toUpperCase(),
              subtitle: item.display_name,
            });
          }
        }
      } catch {
        // fallback to Photon below
      }
    }

    if (results.length === 0) {
      try {
        const pRes = await fetch(
          `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=${
            langCode === "en" ? "en" : "default"
          }`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (pRes.ok) {
          const pj = (await pRes.json().catch(() => null)) as {
            features?: Array<{
              geometry?: { coordinates?: [number, number] };
              properties?: {
                osm_id?: number;
                name?: string;
                city?: string;
                town?: string;
                village?: string;
                state?: string;
                country?: string;
                countrycode?: string;
              };
            }>;
          } | null;
          for (const f of pj?.features ?? []) {
            const coords = f.geometry?.coordinates;
            const p = f.properties;
            if (!coords || coords.length < 2) continue;
            const lng = Number(coords[0]);
            const lat = Number(coords[1]);
            const cityBase = (p?.city || p?.town || p?.village || p?.name || p?.state || "").trim();
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || !cityBase) continue;
            const displayCity =
              p?.name && p.name !== cityBase ? `${p.name}، ${cityBase}` : cityBase;
            results.push({
              id: `photon-${p?.osm_id ?? `${lat}-${lng}`}`,
              latitude: lat,
              longitude: lng,
              city: displayCity,
              country: p?.country?.trim(),
              countryCode: p?.countrycode?.toUpperCase(),
              subtitle: [p?.name, p?.city, p?.state, p?.country].filter(Boolean).join("، "),
            });
          }
        }
      } catch {
        // ignore
      }
    }

    if (results.length > 0) {
      placeSearchCache.set(cacheKey, {
        results,
        expiresAt: Date.now() + 60 * 60 * 1000,
      });
    }
    res.json({ ok: true, results });
  });

  // 4d-ter. Zero-Prompt Automatic Geolocation from Cloud Proxy Headers or Client IP
  app.get("/api/location/auto", async (req: Request, res: Response) => {
    const langCode = req.query.lang === "en" ? "en" : "ar";

    // 1. Check App Engine / Cloud Run / Cloudflare / Vercel edge geo headers if injected
    const appEngineLatLng = req.headers["x-appengine-citylatlong"];
    if (typeof appEngineLatLng === "string" && appEngineLatLng.includes(",")) {
      const [latStr, lngStr] = appEngineLatLng.split(",");
      const lat = Number(latStr);
      const lng = Number(lngStr);
      if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
        const rawCity = typeof req.headers["x-appengine-city"] === "string" ? req.headers["x-appengine-city"] : undefined;
        const countryCode =
          typeof req.headers["x-appengine-country"] === "string"
            ? req.headers["x-appengine-country"].toUpperCase()
            : undefined;
        const localized = await resolveStablePlaceFromServer(lat, lng, langCode);
        res.json({
          ok: true,
          latitude: lat,
          longitude: lng,
          city: localized?.city || rawCity,
          country: localized?.country,
          countryCode: localized?.countryCode || countryCode,
          accuracyScore: 62,
          source: "cloud-headers",
        });
        return;
      }
    }

    const cfLat = Number(req.headers["cf-iplatitude"] ?? req.headers["x-vercel-ip-latitude"]);
    const cfLng = Number(req.headers["cf-iplongitude"] ?? req.headers["x-vercel-ip-longitude"]);
    if (Number.isFinite(cfLat) && Number.isFinite(cfLng) && (cfLat !== 0 || cfLng !== 0)) {
      const cityHeader = req.headers["cf-ipcity"] ?? req.headers["x-vercel-ip-city"];
      const countryHeader = req.headers["cf-ipcountry"] ?? req.headers["x-vercel-ip-country"];
      const rawCity = typeof cityHeader === "string" ? decodeURIComponent(cityHeader) : undefined;
      const localized = await resolveStablePlaceFromServer(cfLat, cfLng, langCode);
      res.json({
        ok: true,
        latitude: cfLat,
        longitude: cfLng,
        city: localized?.city || rawCity,
        country: localized?.country,
        countryCode: localized?.countryCode || (typeof countryHeader === "string" ? countryHeader.toUpperCase() : undefined),
        accuracyScore: 62,
        source: "edge-headers",
      });
      return;
    }

    // 2. Extract real public client IP from forwarded headers (never query bare server IP)
    const isPrivateOrLocalIp = (ip: string): boolean => {
      const clean = ip.replace(/^::ffff:/, "").trim().toLowerCase();
      if (!clean) return true;
      if (clean === "127.0.0.1" || clean === "::1" || clean === "localhost") return true;
      if (clean.startsWith("10.") || clean.startsWith("192.168.") || clean.startsWith("169.254.")) return true;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) return true;
      if (clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80:")) return true;
      return false;
    };

    const forwardedRaw = req.headers["x-forwarded-for"];
    const forwardedList = (Array.isArray(forwardedRaw) ? forwardedRaw.join(",") : forwardedRaw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const realIpHeader = typeof req.headers["x-real-ip"] === "string" ? req.headers["x-real-ip"].trim() : "";
    const socketIp = req.socket?.remoteAddress?.trim() || "";
    const clientIp = [...forwardedList, realIpHeader, socketIp].find((ip) => !isPrivateOrLocalIp(ip));

    if (!clientIp) {
      res.status(404).json({ ok: false, error: "Client public IP unavailable on server." });
      return;
    }

    const isCloudProxyOrg = (org?: string): boolean =>
      Boolean(
        org &&
          /google|cloudflare|amazon|aws|microsoft|azure|fastly|akamai|digitalocean|linode|vultr|hetzner/i.test(
            org
          )
      );

    // Query ipwho.is, ip-api.com, and ipinfo.io for clientIp in parallel
    const [ipwhoRes, ipApiRes, ipInfoRes] = await Promise.allSettled([
      fetch(`https://ipwho.is/${encodeURIComponent(clientIp)}?lang=${langCode}`, {
        signal: AbortSignal.timeout(3500),
      }).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `http://ip-api.com/json/${encodeURIComponent(
          clientIp
        )}?fields=status,country,countryCode,regionName,city,lat,lon,isp,org`,
        { signal: AbortSignal.timeout(3500) }
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(`https://ipinfo.io/${encodeURIComponent(clientIp)}/json`, {
        signal: AbortSignal.timeout(3500),
      }).then((r) => (r.ok ? r.json() : null)),
    ]);

    type ServerGeoCand = {
      latitude: number;
      longitude: number;
      city?: string;
      country?: string;
      countryCode?: string;
      org?: string;
      score: number;
      source: string;
    };
    const serverCandidates: ServerGeoCand[] = [];

    if (ipwhoRes.status === "fulfilled" && ipwhoRes.value?.success) {
      const d = ipwhoRes.value as {
        latitude?: number;
        longitude?: number;
        city?: string;
        country?: string;
        country_code?: string;
        connection?: { isp?: string; org?: string };
      };
      if (typeof d.latitude === "number" && typeof d.longitude === "number") {
        const org = d.connection?.org || d.connection?.isp;
        serverCandidates.push({
          latitude: d.latitude,
          longitude: d.longitude,
          city: d.city,
          country: d.country,
          countryCode: d.country_code,
          org,
          score: (d.city ? 54 : 46) - (isCloudProxyOrg(org) ? 25 : 0),
          source: "server-ipwhois",
        });
      }
    }

    if (ipApiRes.status === "fulfilled" && ipApiRes.value?.status === "success") {
      const d = ipApiRes.value as {
        lat?: number;
        lon?: number;
        city?: string;
        country?: string;
        countryCode?: string;
        isp?: string;
        org?: string;
      };
      if (typeof d.lat === "number" && typeof d.lon === "number") {
        const org = d.org || d.isp;
        serverCandidates.push({
          latitude: d.lat,
          longitude: d.lon,
          city: d.city,
          country: d.country,
          countryCode: d.countryCode,
          org,
          score: (d.city ? 55 : 46) - (isCloudProxyOrg(org) ? 25 : 0),
          source: "server-ipapi",
        });
      }
    }

    if (ipInfoRes.status === "fulfilled" && ipInfoRes.value?.loc) {
      const d = ipInfoRes.value as {
        loc?: string;
        city?: string;
        country?: string;
        org?: string;
      };
      const [latS, lngS] = String(d.loc).split(",");
      const lat = Number(latS);
      const lng = Number(lngS);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        serverCandidates.push({
          latitude: lat,
          longitude: lng,
          city: d.city,
          countryCode: d.country,
          org: d.org,
          score: (d.city ? 53 : 45) - (isCloudProxyOrg(d.org) ? 25 : 0),
          source: "server-ipinfo",
        });
      }
    }

    if (serverCandidates.length > 0) {
      serverCandidates.sort((a, b) => b.score - a.score);
      const best = serverCandidates[0];
      const localized = await resolveStablePlaceFromServer(best.latitude, best.longitude, langCode);
      res.json({
        ok: true,
        latitude: best.latitude,
        longitude: best.longitude,
        city: localized?.city || best.city,
        country: localized?.country || best.country,
        countryCode: localized?.countryCode || best.countryCode,
        isDatacenter: isCloudProxyOrg(best.org),
        accuracyScore: Math.max(25, best.score),
        source: best.source,
      });
      return;
    }

    res.status(502).json({ ok: false, error: "Unable to resolve IP location." });
  });

  // 4e. Same-Origin Qari Audio Proxy (enables offline CacheStorage without upstream CORS issues)
  app.get("/api/quran/audio/:qariId/:ayahNumber", async (req: Request, res: Response) => {
    const qariId = String(req.params.qariId || "").trim();
    const ayahNumber = Number(req.params.ayahNumber);

    if (!ALLOWED_QARI_IDS.has(qariId)) {
      res.status(400).json({ error: "معرّف القارئ غير مدعوم." });
      return;
    }
    if (!Number.isInteger(ayahNumber) || ayahNumber < 1 || ayahNumber > 6236) {
      res.status(400).json({ error: "رقم الآية غير صالح (1 إلى 6236)." });
      return;
    }

    try {
      const upstream = await fetch(
        `https://cdn.islamic.network/quran/audio/128/${qariId}/${ayahNumber}.mp3`
      );
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: "تعذر جلب ملف التلاوة من الخادم الصوتي." });
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      res.setHeader("Content-Type", upstream.headers.get("content-type") || "audio/mpeg");
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.send(buffer);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "تعذر الاتصال بخدمة التلاوة الصوتية.",
      });
    }
  });

  const httpServer = http.createServer(app);

  // 5. Serve Vite middleware in dev, or dist/ in production
  if (process.env.NODE_ENV !== "production") {
    app.get(
      ["/dev-sw.js", "/sw.js", "/smart-mofaser-web/dev-sw.js", "/smart-mofaser-web/sw.js"],
      (_req: Request, res: Response) => {
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.send(
          "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', () => { self.registration.unregister(); });\n"
        );
      }
    );
    app.use((req: Request, res: Response, next) => {
      if (
        req.method === "GET" &&
        (req.path === "/" ||
          req.path === "/index.html" ||
          req.path === "/smart-mofaser-web" ||
          req.path === "/smart-mofaser-web/" ||
          req.path === "/smart-mofaser-web/index.html")
      ) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      }
      next();
    });

    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    const staticMiddleware = express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith(".html") ||
          filePath.endsWith("sw.js") ||
          filePath.endsWith("manifest.webmanifest")
        ) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        }
      },
    });
    app.use("/smart-mofaser-web", staticMiddleware);
    app.use(staticMiddleware);
    app.get("/{*path}", (req: Request, res: Response) => {
      if (
        /\.(?:js|mjs|css|map|json|webmanifest|woff2?|ttf|eot|svg|png|jpe?g|webp|ico|mp3|wav|ogg)$/i.test(
          req.path
        ) ||
        req.path.startsWith("/assets/") ||
        req.path.startsWith("/smart-mofaser-web/assets/")
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
