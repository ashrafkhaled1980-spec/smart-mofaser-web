import { Capacitor } from "@capacitor/core";

// Exclusive Render backend endpoint for the Smart Mufassir (AI Scholar) feature only.
// Replace YOUR-BACKEND-URL with your Render service URL before building the mobile APK
// (or set VITE_SCHOLAR_API_URL in .env during build).
export const SCHOLAR_RENDER_URL =
  ((import.meta.env?.VITE_SCHOLAR_API_URL as string | undefined) || "").trim() ||
<<<<<<< HEAD
  "https://smart-mofaser-web-ogjm.vercel.app/api/interpret";
=======
  "https://YOUR-BACKEND-URL.onrender.com/api/interpret";
>>>>>>> 817620c (Stabilize Gradle SDK and repositories in build workflow)

function resolveScholarEndpoint(): string {
  const isPlaceholder = SCHOLAR_RENDER_URL.includes("YOUR-BACKEND-URL.onrender.com");
  if (isPlaceholder && !Capacitor.isNativePlatform()) {
    // Allow AI Studio / local dev preview to use the local Express server when placeholder is unset
    return "/api/interpret";
  }
  return SCHOLAR_RENDER_URL;
}

export async function postScholarInterpret<T>(
  payload: Record<string, unknown>,
  timeoutMs = 65000
): Promise<T> {
  const targetUrl = resolveScholarEndpoint();
  const isPlaceholder = targetUrl.includes("YOUR-BACKEND-URL.onrender.com");
  if (isPlaceholder) {
    throw new Error(
      "يرجى استبدال YOUR-BACKEND-URL برابط خادمك على Render في إعدادات المفسّر الذكي قبل بناء ملف التطبيق."
    );
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new Error("تعذر الاتصال بخادم المفسّر الذكي. تأكد من تشغيل الخادم واتصال الإنترنت.");
    }

    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || "تعذر إتمام الطلب عبر خادم المفسّر الذكي.");
    }
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "استغرق خادم المفسّر وقتاً أطول من المعتاد للاستجابة. يرجى المحاولة مرة أخرى بعد لحظات."
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export function resolveTtsEndpoint(): string | null {
  const isPlaceholder = SCHOLAR_RENDER_URL.includes("YOUR-BACKEND-URL.onrender.com");
  if (isPlaceholder) {
    return Capacitor.isNativePlatform() ? null : "/api/gemini/tts";
  }
  try {
    return new URL("/api/gemini/tts", SCHOLAR_RENDER_URL).toString();
  } catch {
    return Capacitor.isNativePlatform() ? null : "/api/gemini/tts";
  }
}

export async function postTtsAudio<T>(
  payload: Record<string, unknown>,
  timeoutMs = 65000
): Promise<T> {
  const targetUrl = resolveTtsEndpoint();
  if (!targetUrl) {
    throw new Error("TTS_BACKEND_UNCONFIGURED");
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new Error("تعذر الوصول إلى خدمة الصوت البشري حالياً.");
    }

    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || "تعذر توليد الصوت البشري حالياً.");
    }
    return data;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function postGeminiEndpoint<T>(
  endpoint: string,
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    throw new Error("تعذر الوصول إلى الخدمة المطلوبة حالياً.");
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "تعذر إتمام الطلب عبر خادم الذكاء الاصطناعي.");
  }
  return data;
}

export async function fetchServerAiStatus(): Promise<{ serverKeyConfigured: boolean }> {
  try {
    const res = await fetch("/api/gemini/status");
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !contentType.includes("application/json")) {
      return { serverKeyConfigured: false };
    }
    return (await res.json()) as { serverKeyConfigured: boolean };
  } catch {
    return { serverKeyConfigured: false };
  }
}
