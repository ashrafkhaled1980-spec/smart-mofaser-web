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

function getAiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("MISSING_API_KEY");
  }
  return new GoogleGenAI({
    apiKey,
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

app.post("/api/interpret", handleInterpret);
app.post("/api/gemini/chat", handleInterpret);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Al-Mufassir Scholar backend listening on port ${PORT}`);
});
