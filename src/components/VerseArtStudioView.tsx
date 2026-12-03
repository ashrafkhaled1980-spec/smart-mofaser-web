import React, { useEffect, useState } from "react";
import { Download, Image as ImageIcon, Sparkles } from "lucide-react";
import type { GeneratedArtItem } from "../types/islamic";
import { postGeminiEndpoint } from "../utils/aiClient";
import { useLanguage } from "../utils/i18n";

interface VerseArtStudioViewProps {
  initialInspiration: {
    ayahText: string;
    surahName: string;
    ayahNum: number;
  } | null;
}

const IMAGE_MODELS = [
  {
    id: "gemini-3.1-flash-lite-image",
    label: "Gemini 3.1 Flash Lite Image",
    noteAr: "سريع ومتوازن",
    noteEn: "Fast & balanced",
  },
  {
    id: "gemini-nano-banana-2.1",
    label: "Gemini Nano Banana 2.1",
    noteAr: "دقة فائقة حتى 4K",
    noteEn: "Ultra-high resolution up to 4K",
  },
] as const;

const IMAGE_SIZES: Array<"1K" | "2K" | "4K"> = ["1K", "2K", "4K"];
const ASPECT_RATIOS = ["1:1", "3:4", "4:3", "16:9", "9:16"];

const ART_PRESETS = [
  {
    titleAr: "زخرفة مصحف مملوكي مذهّب",
    titleEn: "Gilded Mamluk Mushaf Rosette",
    prompt:
      "Museum-grade illuminated Islamic geometric rosette medallion in lapis lazuli blue and 24k gold leaf on warm archival cream parchment, intricate arabesque symmetry, macro lighting, no distorted text",
  },
  {
    titleAr: "محراب أندلسي وضوء الفجر",
    titleEn: "Andalusian Mihrab at Dawn",
    prompt:
      "Serene Andalusian limestone mihrab arch at dawn, soft golden sunlight filtering through carved geometric mashrabiya lattice onto travertine floor, contemplative stillness, Leica 35mm architectural photography",
  },
  {
    titleAr: "هلال رمضان وفانوس نحاسي",
    titleEn: "Brass Mosque Lantern & Starlight",
    prompt:
      "Artisanal pierced brass mosque lantern casting delicate geometric starlight shadows across warm sandstone walls at twilight, quiet editorial photography, rich bronze and deep indigo tones",
  },
];

export const VerseArtStudioView: React.FC<VerseArtStudioViewProps> = ({
  initialInspiration,
}) => {
  const { lang, t } = useLanguage();
  const [prompt, setPrompt] = useState(() =>
    initialInspiration
      ? `لوحة فنية معمارية إسلامية مستوحاة من روحانية ${initialInspiration.surahName} الآية ${initialInspiration.ayahNum}: إضاءة ذهبية دافئة عبر مشربية هندسية دقيقة على رخام فاتح وزخارف نباتية مذهبة هادئة بأسلوب متحفي راقٍ`
      : ART_PRESETS[0].prompt
  );

  useEffect(() => {
    if (initialInspiration) {
      setPrompt(
        lang === "en"
          ? `Serene Islamic architectural art inspired by ${initialInspiration.surahName} Ayah ${initialInspiration.ayahNum}: warm golden dawn light filtering through carved geometric mashrabiya onto pale travertine marble with subtle gilded arabesque details, museum editorial style`
          : `لوحة فنية معمارية إسلامية مستوحاة من روحانية ${initialInspiration.surahName} الآية ${initialInspiration.ayahNum}: إضاءة ذهبية دافئة عبر مشربية هندسية دقيقة على رخام فاتح وزخارف نباتية مذهبة هادئة بأسلوب متحفي راقٍ`
      );
    }
  }, [initialInspiration, lang]);

  const [imageModel, setImageModel] = useState<string>(IMAGE_MODELS[0].id);
  const [imageSize, setImageSize] = useState<"1K" | "2K" | "4K">("1K");
  const [aspectRatio, setAspectRatio] = useState<string>("1:1");
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gallery, setGallery] = useState<GeneratedArtItem[]>([]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || generating) return;

    setGenerating(true);
    setErrorMsg(null);

    try {
      const data = await postGeminiEndpoint<{
        imageDataUrl?: string;
        caption?: string;
        imageSize?: "1K" | "2K" | "4K";
        aspectRatio?: string;
        error?: string;
      }>("/api/gemini/image", {
        prompt: prompt.trim(),
        model: imageModel,
        imageSize: imageModel === "gemini-3.1-flash-lite-image" ? "1K" : imageSize,
        aspectRatio,
      });

      if (!data.imageDataUrl) {
        throw new Error(data.error || t("تعذر توليد اللوحة البصرية.", "Could not generate artwork."));
      }

      const item: GeneratedArtItem = {
        id: `art-${Date.now()}`,
        prompt: prompt.trim(),
        imageDataUrl: data.imageDataUrl,
        imageSize: data.imageSize ?? imageSize,
        aspectRatio: data.aspectRatio ?? aspectRatio,
        caption: data.caption,
        createdAt: new Date().toISOString(),
      };
      setGallery((prev) => [item, ...prev]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("حدث خطأ أثناء التوليد.", "Generation failed."));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-8 pb-16">
      <div className="pb-6 border-b border-[#E5DEC9] dark:border-[#242C29] flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-serif-ar text-[#1C1917] dark:text-[#F2EFE9]">
            {t("استوديو اللوحات الإسلامية والآيات", "Islamic Art & Verse Studio")}
          </h1>
          <p className="text-sm sm:text-base text-[#57534E] dark:text-[#A8A29E] mt-1.5">
            {t(
              "توليد لوحات زخرفية ومعمارية عالية الدقة مع اختيار النموذج والدقة ونسبة الأبعاد",
              "Generate architectural & illuminated geometric artwork with custom model, resolution & ratio"
            )}
          </p>
        </div>
      </div>

      {initialInspiration && (
        <div className="p-5 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-2">
          <p className="text-xs font-medium text-[#855E2A] dark:text-[#D4AF37]">
            {t("الآية الملهمة المختارة", "Selected Verse Inspiration")} · {initialInspiration.surahName} ({initialInspiration.ayahNum})
          </p>
          <p className="font-quran text-2xl text-[#1C1917] dark:text-[#F2EFE9]">
            {initialInspiration.ayahText}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-5 p-6 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] space-y-6"
        >
          <div className="space-y-2">
            <label className="block text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("وصف اللوحة الفنية أو المعمارية", "Artwork or Architectural Prompt")}
            </label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t(
                "اكتب وصفاً تفصيلياً للزخرفة أو الإضاءة المعمارية...",
                "Describe geometric illumination, light, materials..."
              )}
              className="w-full p-3.5 text-sm sm:text-base rounded-xl border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] dark:focus:border-[#34D399]"
            />
          </div>

          <div className="space-y-2">
            <p className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("قوالب إسلامية جاهزة", "Curated Islamic Presets")}
            </p>
            <div className="flex flex-wrap gap-2">
              {ART_PRESETS.map((preset) => (
                <button
                  key={preset.titleEn}
                  type="button"
                  onClick={() => setPrompt(preset.prompt)}
                  className="px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg border border-[#E5DEC9] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#111614] text-[#57534E] dark:text-[#A8A29E] hover:border-[#14532D] dark:hover:border-[#34D399] cursor-pointer"
                >
                  {lang === "en" ? preset.titleEn : preset.titleAr}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("نموذج التوليد", "Image Model")}
            </label>
            <select
              value={imageModel}
              onChange={(e) => setImageModel(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-[#FBF9F5] dark:bg-[#0D1110] text-sm text-[#1C1917] dark:text-[#F2EFE9]"
            >
              {IMAGE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {lang === "en" ? m.noteEn : m.noteAr}
                </option>
              ))}
            </select>
          </div>

          {imageModel !== "gemini-3.1-flash-lite-image" && (
            <div className="space-y-2">
              <label className="block text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                {t("دقة الصورة المطلوبة (Image Size)", "Resolution (Image Size)")}
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F3EFE6] dark:bg-[#1B221F] border border-[#E5DEC9] dark:border-[#242C29]">
                {IMAGE_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setImageSize(sz)}
                    className={`py-2 text-xs sm:text-sm font-mono-nums font-bold rounded-lg transition-colors cursor-pointer ${
                      imageSize === sz
                        ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] shadow-xs"
                        : "text-[#57534E] dark:text-[#A8A29E]"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
              {t("نسبة الأبعاد (Aspect Ratio)", "Aspect Ratio")}
            </label>
            <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#F3EFE6] dark:bg-[#1B221F] border border-[#E5DEC9] dark:border-[#242C29]">
              {ASPECT_RATIOS.map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => setAspectRatio(ar)}
                  className={`py-1.5 text-xs font-mono-nums rounded-lg transition-colors cursor-pointer ${
                    aspectRatio === ar
                      ? "bg-white dark:bg-[#151A18] text-[#14532D] dark:text-[#6EE7B7] font-semibold"
                      : "text-[#57534E] dark:text-[#A8A29E]"
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <p>{errorMsg}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={generating || !prompt.trim()}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium rounded-xl bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {generating
              ? t("جاري توليد اللوحة...", "Generating artwork...")
              : t("توليد اللوحة البصرية", "Generate Artwork")}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-6">
          {gallery.length === 0 ? (
            <div className="p-12 rounded-2xl border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18] text-center space-y-3">
              <ImageIcon className="w-10 h-10 mx-auto text-[#855E2A] dark:text-[#D4AF37]" />
              <h2 className="font-serif-ar text-xl font-extrabold text-[#1C1917] dark:text-[#F2EFE9]">
                {t("معرض اللوحات المولّدة", "Generated Artwork Gallery")}
              </h2>
              <p className="text-sm text-[#57534E] dark:text-[#A8A29E] max-w-md mx-auto leading-relaxed">
                {t(
                  "اختر القالب أو اكتب وصفاً ثم اضغط على توليد اللوحة لإنشاء عمل فني إسلامي عالي الجودة وحفظه مباشرة.",
                  "Choose a preset or enter a custom prompt, then click Generate Artwork to create and download high-resolution Islamic art."
                )}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6">
              {gallery.map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl overflow-hidden border border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#151A18]"
                >
                  <div className="bg-[#EBE6DF] dark:bg-[#0D1110]">
                    <img
                      src={item.imageDataUrl}
                      alt={item.prompt}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-[560px] object-contain mx-auto"
                    />
                  </div>
                  <div className="p-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#E5DEC9] dark:border-[#242C29]">
                    <div className="space-y-1 max-w-xl">
                      <p className="text-xs font-mono-nums text-[#855E2A] dark:text-[#D4AF37]">
                        {t("الدقة:", "Resolution:")} {item.imageSize} · {t("الأبعاد:", "Ratio:")} {item.aspectRatio}
                      </p>
                      <p className="text-xs text-[#57534E] dark:text-[#A8A29E] line-clamp-2">
                        {item.caption || item.prompt}
                      </p>
                    </div>
                    <a
                      href={item.imageDataUrl}
                      download={`noor-art-${item.imageSize}-${item.id}.png`}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16] whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t("تحميل الصورة", "Download Image")}
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
