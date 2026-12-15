export interface RecordedAudioClip {
  audioBase64: string;
  mimeType: string;
}

export interface ActiveAudioRecorder {
  stop: () => Promise<RecordedAudioClip>;
  cancel: () => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = res.indexOf(",");
      if (commaIdx === -1) {
        reject(new Error("تعذر ترميز الصوت."));
        return;
      }
      resolve(res.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error("تعذر قراءة التسجيل الصوتي."));
    reader.readAsDataURL(blob);
  });
}

export async function startAudioRecording(): Promise<ActiveAudioRecorder> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("المتصفح لا يدعم تسجيل الصوت من الميكروفون.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      throw new Error("لم يتم العثور على ميكروفون متصل بهذا الجهاز.");
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      throw new Error("الميكروفون قيد الاستخدام من تطبيق آخر، أغلقه ثم حاول مجدداً.");
    }
    throw new Error(
      "يرجى السماح بالوصول إلى الميكروفون للتسجيل الصوتي (تأكد أيضاً من عدم حظر رابط المعاينة في قائمة المواقع غير المسموح لها)."
    );
  }

  const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
  const chosenMime =
    typeof MediaRecorder !== "undefined"
      ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ""
      : "";

  let recorder: MediaRecorder;
  try {
    recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime })
      : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("تعذر بدء مسجّل الصوت في هذا المتصفح.");
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.start(200);

  const stopTracks = () => {
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    stop: () =>
      new Promise<RecordedAudioClip>((resolve, reject) => {
        recorder.onstop = async () => {
          stopTracks();
          try {
            const rawMime = recorder.mimeType || chosenMime || "audio/webm";
            const baseMime = rawMime.split(";")[0].trim() || "audio/webm";
            const blob = new Blob(chunks, { type: baseMime });
            if (blob.size < 200) {
              reject(new Error("التسجيل قصير جداً، حاول التحدث بوضوح لثانيتين على الأقل."));
              return;
            }
            const audioBase64 = await blobToBase64(blob);
            resolve({ audioBase64, mimeType: baseMime });
          } catch (err) {
            reject(err);
          }
        };
        recorder.onerror = () => {
          stopTracks();
          reject(new Error("حدث خطأ أثناء إيقاف التسجيل الصوتي."));
        };
        if (recorder.state !== "inactive") {
          recorder.stop();
        } else {
          stopTracks();
        }
      }),
    cancel: () => {
      try {
        if (recorder.state !== "inactive") {
          recorder.onstop = () => stopTracks();
          recorder.stop();
        } else {
          stopTracks();
        }
      } catch {
        stopTracks();
      }
    },
  };
}
