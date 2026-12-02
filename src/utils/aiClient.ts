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

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "تعذر إتمام الطلب عبر خادم الذكاء الاصطناعي.");
  }
  return data;
}

export async function fetchServerAiStatus(): Promise<{ serverKeyConfigured: boolean }> {
  try {
    const res = await fetch("/api/gemini/status");
    if (!res.ok) return { serverKeyConfigured: false };
    return (await res.json()) as { serverKeyConfigured: boolean };
  } catch {
    return { serverKeyConfigured: false };
  }
}
