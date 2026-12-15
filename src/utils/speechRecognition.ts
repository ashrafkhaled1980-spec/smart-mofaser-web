export interface SpeechRecognitionController {
  stop: () => void;
  abort: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
  );
}

export function startBrowserSpeechRecognition(options: {
  lang: string;
  onResult: (text: string, isFinal: boolean) => void;
  onError: (errorMsg: string) => void;
  onEnd: () => void;
}): SpeechRecognitionController {
  const windowRef = window as unknown as {
    SpeechRecognition?: new () => unknown;
    webkitSpeechRecognition?: new () => unknown;
  };

  const SpeechClass = windowRef.SpeechRecognition || windowRef.webkitSpeechRecognition;

  if (!SpeechClass) {
    throw new Error("خاصية التعرف على الصوت غير مدعومة مباشرة في هذا المتصفح.");
  }

  // TypeScript interface for Web Speech API instance
  interface WebSpeechInstance {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    maxAlternatives: number;
    start: () => void;
    stop: () => void;
    abort: () => void;
    onresult: ((event: {
      resultIndex: number;
      results: Array<{
        isFinal: boolean;
        [index: number]: { transcript: string };
      }>;
    }) => void) | null;
    onerror: ((event: { error?: string }) => void) | null;
    onend: (() => void) | null;
  }

  const recognition = new SpeechClass() as WebSpeechInstance;

  // Set language: "ar-SA" provides comprehensive Arabic speech recognition
  recognition.lang = options.lang === "en" ? "en-US" : "ar-SA";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let stoppedManually = false;

  recognition.onresult = (event) => {
    let finalPart = "";
    let interimPart = "";

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const item = event.results[i];
      if (item.isFinal) {
        finalPart += item[0].transcript;
      } else {
        interimPart += item[0].transcript;
      }
    }

    const combined = (finalPart + " " + interimPart).trim();
    if (combined) {
      options.onResult(combined, Boolean(finalPart.trim()));
    }
  };

  recognition.onerror = (event) => {
    if (stoppedManually) return;
    const errType = event.error || "unknown";
    if (errType === "no-speech") {
      // User paused speaking, continue listening
      return;
    }
    options.onError(errType);
  };

  recognition.onend = () => {
    options.onEnd();
  };

  try {
    recognition.start();
  } catch (err) {
    stoppedManually = true;
    throw err;
  }

  return {
    stop: () => {
      stoppedManually = true;
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
    abort: () => {
      stoppedManually = true;
      try {
        recognition.abort();
      } catch {
        // ignore
      }
    },
  };
}
