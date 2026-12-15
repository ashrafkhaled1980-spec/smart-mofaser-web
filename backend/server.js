import "dotenv/config";
import express from "express";
import cors from "cors";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const PORT = Number(process.env.PORT) || 3000;

const ROLE_INSTRUCTIONS = {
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
const ttsAudioCache = new Map();
const englishTafsirCache = new Map();
let cachedDefaultAiClient = null;
let cachedTtsAiClient = null;
let ttsQueueTail = Promise.resolve();
let lastUpstreamTtsAt = 0;

function runSerializedTtsTask(task) {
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

function getAiClient(apiVersion) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("MISSING_API_KEY");
  }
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

function formatGeminiError(err) {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (lower.includes("missing_api_key")) {
    return {
      status: 500,
      code: "MISSING_API_KEY",
      message: "مفتاح GEMINI_API_KEY غير مضبوط في متغيرات البيئة على الخادم.",
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      code: "API_KEY_INVALID",
      message: "مفتاح Gemini API غير صالح أو لا يملك الصلاحية المطلوبة.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message: "تم تجاوز حد الاستخدام المسموح حالياً (429). يرجى المحاولة بعد قليل.",
    };
  }
  if (lower.includes("unavailable") || lower.includes("503") || lower.includes("high demand")) {
    return {
      status: 503,
      code: "MODEL_BUSY",
      message: "الخادم يشهد ضغطاً مؤقتاً الآن (503). يرجى المحاولة مرة أخرى بعد لحظات.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      code: "MODEL_NOT_FOUND",
      message: "النموذج المطلوب غير متاح حالياً.",
    };
  }
  return {
    status: 500,
    code: "GEMINI_ERROR",
    message: "حدث خطأ أثناء الاتصال بخدمة المفسّر الذكي. يرجى المحاولة مرة أخرى.",
  };
}

function extractReplyText(resp) {
  const direct = typeof resp?.text === "string" ? resp.text.trim() : "";
  if (direct) return direct;
  const parts = resp?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => !p?.thought && typeof p?.text === "string")
    .map((p) => p.text || "")
    .join("")
    .trim();
}

function isTransientRetryable(err) {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("deadline") ||
    msg.includes("timeout")
  );
}

const app = express();
app.use(
  cors({
    origin: true,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
  })
);
app.use(express.json({ limit: "2mb" }));

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "almufassir-scholar-backend",
    endpoint: "/api/interpret",
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    configured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
  });
});

async function handleInterpret(req, res) {
  try {
    const { messages, prompt, roleId, model, contextVerse } = req.body ?? {};

    let cleanedMessages = Array.isArray(messages)
      ? messages
          .slice(-30)
          .map((m) => ({
            role: m?.role === "model" ? "model" : "user",
            text: String(m?.text || "").trim().slice(0, 8000),
          }))
          .filter((m) => m.text.length > 0)
      : [];

    if (cleanedMessages.length === 0 && typeof prompt === "string" && prompt.trim()) {
      cleanedMessages = [{ role: "user", text: prompt.trim().slice(0, 8000) }];
    }

    if (cleanedMessages.length === 0) {
      res.status(400).json({ error: "الرجاء إرسال سؤال أو رسالة صالحة." });
      return;
    }

    const selectedModel =
      typeof model === "string" && ALLOWED_CHAT_MODELS.has(model)
        ? model
        : "gemini-4-hydrogen";

    const safeRole = typeof roleId === "string" && ROLE_INSTRUCTIONS[roleId] ? roleId : "tafsir";
    const baseInstruction = ROLE_INSTRUCTIONS[safeRole];
    const cleanContext = typeof contextVerse === "string" ? contextVerse.trim().slice(0, 2000) : "";
    const systemInstruction = cleanContext
      ? `${baseInstruction}\n\nسياق الآية الحالية التي يستفسر عنها المستخدم:\n${cleanContext}`
      : baseInstruction;

    const ai = getAiClient();
    const contents = cleanedMessages.map((m) => ({
      role: m.role,
      parts: [{ text: m.text }],
    }));

    const candidateModels =
      selectedModel === "gemini-4-hydrogen"
        ? ["gemini-4-hydrogen", "gemini-3.1-flash-lite"]
        : selectedModel === "gemini-3.1-flash-lite"
        ? ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]
        : [selectedModel];

    let replyText = "";
    let usedModel = selectedModel;
    let lastError = null;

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
}

function cleanTtsNarrationText(raw) {
  return String(raw || "")
    .replace(/\uFEFF/g, "")
    .replace(/\u0671/g, "\u0627")
    .replace(/[\u06D6-\u06ED\u0640]/g, "")
    .replace(/\.(\s*\.)+/g, ".")
    .replace(/[\r\n]+/g, ". ")
    .replace(/[*_`~#>|[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2200);
}

async function handleTts(req, res) {
  try {
    const {
      text,
      voiceName,
      style,
      translateToEnglish,
      englishMeta,
    } = req.body ?? {};

    if ((!text || !String(text).trim()) && !englishMeta?.arabicTafsir && !englishMeta?.ayahTranslationEn) {
      res.status(400).json({ error: "الرجاء توفير نص للقراءة الصوتية." });
      return;
    }

    let cleanText = cleanTtsNarrationText(text || "");
    const cleanStyle = typeof style === "string" ? style.trim().slice(0, 300) : "";
    const selectedVoice = typeof voiceName === "string" && ALLOWED_VOICES.has(voiceName) ? voiceName : "Fenrir";

    if (translateToEnglish && englishMeta && typeof englishMeta === "object") {
      const surahEn = String(englishMeta.surahEnglishName || "Quran").trim().slice(0, 120);
      const ayahNum = Number(englishMeta.ayahNumberInSurah) || 1;
      const tafsirLabel = String(englishMeta.tafsirLabelEn || "Tafsir Commentary").trim().slice(0, 120);
      const verseEn = String(englishMeta.ayahTranslationEn || "").trim().slice(0, 800);
      const rawTafsir = String(englishMeta.arabicTafsir || "").trim().slice(0, 1800);
      const rawVerseAr = String(englishMeta.arabicVerseText || "").trim().slice(0, 600);
      const cacheKey = `${surahEn}:${ayahNum}:${tafsirLabel}:${rawTafsir.slice(0, 90)}`;

      const cachedEn = englishTafsirCache.get(cacheKey);
      if (cachedEn) {
        cleanText = cachedEn;
      } else {
        let translatedCommentary = "";
        const translatedVerse = verseEn;

        if (rawTafsir || (!translatedVerse && rawVerseAr)) {
          const translationAi = getAiClient("v1beta");
          const promptParts = [
            "Translate the following Arabic Quranic explanation into clear, natural, reverent English suitable for spoken audio narration.",
            "Output ONLY plain English prose (no markdown, no bullet points, no Arabic script, no introductory remarks).",
          ];
          if (!translatedVerse && rawVerseAr) {
            promptParts.push(
              "First provide a concise 1-sentence English meaning of the verse, then translate the commentary.",
              `Arabic Verse (Surah ${surahEn}, Ayah ${ayahNum}): ${rawVerseAr}`
            );
          }
          if (rawTafsir) {
            promptParts.push(`Arabic Tafsir (${tafsirLabel}): ${rawTafsir}`);
          }

          for (const tm of ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]) {
            try {
              const trResp = await translationAi.models.generateContent({
                model: tm,
                contents: [{ role: "user", parts: [{ text: promptParts.join("\n\n") }] }],
              });
              const candidateText = extractReplyText(trResp)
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
        if (translatedVerse) segments.push(`Meaning: ${translatedVerse}`);
        if (translatedCommentary) segments.push(`${tafsirLabel}: ${translatedCommentary}`);
        cleanText = segments
          .join(" ")
          .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 2200);

        if (translatedCommentary) {
          if (englishTafsirCache.size >= 100) {
            const firstKey = englishTafsirCache.keys().next().value;
            if (firstKey) englishTafsirCache.delete(firstKey);
          }
          englishTafsirCache.set(cacheKey, cleanText);
        }
      }
    }

    if (!cleanText) {
      res.status(400).json({ error: "النص فارغ بعد التنظيف." });
      return;
    }

    const ttsCacheKey = cleanText.length <= 2200 ? `${selectedVoice}|${cleanStyle}|${cleanText}` : "";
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
    let response = null;
    let lastTtsErr = null;

    await runSerializedTtsTask(async () => {
      for (let attempt = 0; attempt < ttsAttempts.length; attempt++) {
        const { model: candidateModel, delayMs } = ttsAttempts[attempt];
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        try {
          response = await ttsAi.models.generateContent({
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
          break;
        } catch (err) {
          lastTtsErr = err;
          if (!isTransientRetryable(err)) {
            const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
            if (!msg.includes("429") && !msg.includes("resource_exhausted")) {
              throw err;
            }
          }
        }
      }
    });

    if (!response) {
      throw lastTtsErr;
    }

    let base64Audio;
    let mimeType = "audio/wav";
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part?.inlineData?.data) {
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
}

app.post("/api/interpret", handleInterpret);
app.post("/api/gemini/chat", handleInterpret);
app.post("/api/gemini/tts", handleTts);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Al-Mufassir Scholar backend listening on port ${PORT}`);
});
