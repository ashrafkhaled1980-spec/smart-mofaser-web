import { CITIES } from "../data/citiesAndAdhkar";
import type {
  AppLanguage,
  CalculationMethodId,
  CustomLocation,
  LocationSource,
} from "../types/islamic";

export type GpsErrorReason = "denied" | "unavailable" | "timeout" | "unsupported";

export interface AutoLocationResult {
  latitude: number;
  longitude: number;
  city?: string;
  country?: string;
  countryCode?: string;
  cityLang?: AppLanguage;
  label: string;
  source: LocationSource;
  accuracyScore: number;
  accuracyMeters?: number;
  gpsBlocked?: boolean;
  gpsErrorReason?: GpsErrorReason;
}

export interface PlaceSearchResult {
  id: string;
  latitude: number;
  longitude: number;
  city: string;
  country?: string;
  countryCode?: string;
  label: string;
  subtitle?: string;
}

const REVERSE_GEO_CACHE_KEY = "noor_reverse_geo_cache_v2";
const LEGACY_REVERSE_GEO_CACHE_KEY = "noor_reverse_geo_cache_v1";

interface ReverseGeoEntry {
  city: string;
  country?: string;
  countryCode?: string;
  label: string;
  provider?: string;
  expiresAt: number;
  lastUsedAt: number;
}

const inFlightReverseLookups = new Map<
  string,
  Promise<{ city: string; country?: string; countryCode?: string; label: string } | null>
>();

const TIMEZONE_TO_CITY: Record<string, { cityId: string; countryCode: string }> = {
  "Asia/Riyadh": { cityId: "riyadh", countryCode: "SA" },
  "Asia/Aden": { cityId: "sanaa", countryCode: "YE" },
  "Africa/Cairo": { cityId: "cairo", countryCode: "EG" },
  "Asia/Dubai": { cityId: "dubai", countryCode: "AE" },
  "Asia/Qatar": { cityId: "doha", countryCode: "QA" },
  "Asia/Kuwait": { cityId: "kuwait", countryCode: "KW" },
  "Asia/Bahrain": { cityId: "manama", countryCode: "BH" },
  "Asia/Muscat": { cityId: "muscat", countryCode: "OM" },
  "Asia/Amman": { cityId: "amman", countryCode: "JO" },
  "Asia/Damascus": { cityId: "damascus", countryCode: "SY" },
  "Asia/Beirut": { cityId: "beirut", countryCode: "LB" },
  "Asia/Baghdad": { cityId: "baghdad", countryCode: "IQ" },
  "Asia/Jerusalem": { cityId: "jerusalem", countryCode: "PS" },
  "Asia/Hebron": { cityId: "jerusalem", countryCode: "PS" },
  "Asia/Gaza": { cityId: "gaza", countryCode: "PS" },
  "Africa/Khartoum": { cityId: "khartoum", countryCode: "SD" },
  "Africa/Tripoli": { cityId: "tripoli", countryCode: "LY" },
  "Africa/Tunis": { cityId: "tunis", countryCode: "TN" },
  "Africa/Algiers": { cityId: "algiers", countryCode: "DZ" },
  "Africa/Casablanca": { cityId: "casablanca", countryCode: "MA" },
  "Europe/Istanbul": { cityId: "istanbul", countryCode: "TR" },
  "Asia/Istanbul": { cityId: "istanbul", countryCode: "TR" },
  "Asia/Karachi": { cityId: "karachi", countryCode: "PK" },
  "Asia/Kuala_Lumpur": { cityId: "kualalumpur", countryCode: "MY" },
  "Asia/Jakarta": { cityId: "jakarta", countryCode: "ID" },
  "Europe/London": { cityId: "london", countryCode: "GB" },
  "Europe/Paris": { cityId: "paris", countryCode: "FR" },
  "Europe/Berlin": { cityId: "berlin", countryCode: "DE" },
  "America/New_York": { cityId: "newyork", countryCode: "US" },
  "America/Toronto": { cityId: "toronto", countryCode: "CA" },
};

const COUNTRY_NAME_EN_TO_CODE: Record<string, string> = {
  "saudi arabia": "SA",
  egypt: "EG",
  palestine: "PS",
  jordan: "JO",
  syria: "SY",
  lebanon: "LB",
  iraq: "IQ",
  uae: "AE",
  qatar: "QA",
  kuwait: "KW",
  bahrain: "BH",
  oman: "OM",
  yemen: "YE",
  sudan: "SD",
  libya: "LY",
  tunisia: "TN",
  algeria: "DZ",
  morocco: "MA",
  turkey: "TR",
  pakistan: "PK",
  malaysia: "MY",
  indonesia: "ID",
  "united kingdom": "GB",
  france: "FR",
  germany: "DE",
  "united states": "US",
  canada: "CA",
};

function inferCountryCodeFromEnglishName(countryEn?: string): string | undefined {
  if (!countryEn) return undefined;
  return COUNTRY_NAME_EN_TO_CODE[countryEn.trim().toLowerCase()];
}

function normalizeSearchText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");
}

function cleanAdminPrefix(name: string): string {
  return name.replace(/^(منطقة|محافظة|إمارة|ولاية)\s+/u, "").trim();
}

function isCloudProxyOrg(org?: string): boolean {
  return Boolean(
    org &&
      /google|cloudflare|amazon|aws|microsoft|azure|fastly|akamai|digitalocean|linode|vultr|hetzner/i.test(
        org
      )
  );
}

/**
 * Returns true if a city/label string is missing, generic placeholder, or raw coordinates.
 */
export function isPlaceholderCity(value?: string | null): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (
    trimmed === "المدينة الحالية" ||
    trimmed === "Current City" ||
    trimmed.includes("موقعي الحالي") ||
    trimmed.includes("My Location")
  ) {
    return true;
  }
  // Detect raw coordinate labels such as "24.46°, 39.67°"
  if (/\d+\.\d+°/.test(trimmed)) return true;
  return false;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getLocationAccuracyScore(
  source?: LocationSource,
  accuracyMeters?: number,
  explicitScore?: number
): number {
  if (typeof explicitScore === "number" && Number.isFinite(explicitScore)) {
    return explicitScore;
  }
  switch (source) {
    case "manual-search":
      return 100;
    case "gps": {
      if (typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters)) {
        if (accuracyMeters <= 35) return 96;
        if (accuracyMeters <= 150) return 93;
        if (accuracyMeters <= 1000) return 90;
      }
      return 88;
    }
    case "ip":
      return 58;
    case "server":
      return 50;
    case "timezone":
      return 10;
    default:
      return 20;
  }
}

export function shouldReplaceCachedLocation(
  cached: (Partial<CustomLocation> & { updatedAt?: number }) | null | undefined,
  candidate: AutoLocationResult
): boolean {
  if (!cached || typeof cached.latitude !== "number" || typeof cached.longitude !== "number") {
    return true;
  }
  // Never overwrite explicit user-searched/selected city or map click
  if (cached.source === "manual-search") {
    return false;
  }

  // Always replace if cached entry lacks a valid city name or has stale/generic label
  if (isPlaceholderCity(cached.city) || isPlaceholderCity(cached.label)) {
    if (!isPlaceholderCity(candidate.city)) {
      return true;
    }
  }

  const cachedScore = getLocationAccuracyScore(
    cached.source,
    cached.accuracyMeters,
    cached.accuracyScore
  );
  const candidateScore = getLocationAccuracyScore(
    candidate.source,
    candidate.accuracyMeters,
    candidate.accuracyScore
  );

  // Strictly higher-accuracy source (e.g., Geolocation API GPS over IP/server/timezone) replaces cache immediately
  if (candidateScore > cachedScore) {
    return true;
  }

  const ageMs = typeof cached.updatedAt === "number" ? Date.now() - cached.updatedAt : Infinity;

  // Within GPS tier, replace if moved > 250m, accuracy improved >= 20%, or GPS fix is older than 15 minutes
  if (cached.source === "gps" && candidate.source === "gps") {
    const movedKm = haversineKm(
      cached.latitude,
      cached.longitude,
      candidate.latitude,
      candidate.longitude
    );
    if (movedKm > 0.25) return true;
    if (
      typeof candidate.accuracyMeters === "number" &&
      typeof cached.accuracyMeters === "number" &&
      candidate.accuracyMeters < cached.accuracyMeters * 0.8
    ) {
      return true;
    }
    if (ageMs > 15 * 60 * 1000) {
      return true;
    }
    return false;
  }

  // Within coarse IP/server tier, replace if cache is stale (> 3h), lacks city/countryCode, or shifted city (> 5km)
  if (
    candidateScore >= cachedScore &&
    (candidate.source === "ip" || candidate.source === "server")
  ) {
    const movedKm = haversineKm(
      cached.latitude,
      cached.longitude,
      candidate.latitude,
      candidate.longitude
    );
    if (!cached.city || !cached.countryCode || ageMs > 3 * 60 * 60 * 1000 || movedKm > 5) {
      return true;
    }
  }

  return false;
}

export function getLocalizedCountryName(
  countryCode: string | undefined,
  fallbackCountry: string | undefined,
  lang: AppLanguage
): string | undefined {
  const cc = countryCode?.trim().toUpperCase();
  if (
    cc &&
    cc.length === 2 &&
    typeof Intl !== "undefined" &&
    typeof Intl.DisplayNames === "function"
  ) {
    try {
      const display = new Intl.DisplayNames([lang === "en" ? "en" : "ar"], { type: "region" });
      const resolved = display.of(cc);
      if (resolved && resolved !== cc) {
        return resolved;
      }
    } catch {
      // ignore DisplayNames failure
    }
  }
  return fallbackCountry?.trim() || undefined;
}

export function findNearestKnownCity(
  lat: number,
  lng: number,
  lang: AppLanguage = "ar",
  maxKm = 100
): {
  city: string;
  country: string;
  countryCode?: string;
  label: string;
  distanceKm: number;
} | null {
  let best = CITIES[0];
  let bestDist = Infinity;
  for (const c of CITIES) {
    const d = haversineKm(lat, lng, c.latitude, c.longitude);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  if (!best || bestDist > maxKm) return null;
  const city = lang === "en" ? best.nameEn : best.nameAr;
  const countryCode = inferCountryCodeFromEnglishName(best.countryEn);
  const country =
    getLocalizedCountryName(
      countryCode,
      lang === "en" ? best.countryEn : best.countryAr,
      lang
    ) || (lang === "en" ? best.countryEn : best.countryAr);
  return {
    city,
    country,
    countryCode,
    label: `${city} — ${country}`,
    distanceKm: bestDist,
  };
}

export function formatLocationLabel(
  lat: number,
  lng: number,
  lang: AppLanguage,
  city?: string,
  country?: string,
  countryCode?: string
): string {
  const cleanCity = !isPlaceholderCity(city) ? city!.trim() : "";
  const cleanCountry = getLocalizedCountryName(countryCode, country, lang);
  if (cleanCity && cleanCountry) {
    return `${cleanCity} — ${cleanCountry}`;
  }
  if (cleanCity) {
    return cleanCity;
  }
  const nearest = findNearestKnownCity(lat, lng, lang, 120);
  if (nearest) {
    return nearest.label;
  }
  return lang === "en" ? "Current City" : "المدينة الحالية";
}

export function inferCalculationMethodFromCountry(countryCode?: string): CalculationMethodId | null {
  const cc = countryCode?.trim().toUpperCase();
  if (!cc) return null;
  switch (cc) {
    case "SA":
      return "UmmAlQura";
    case "EG":
      return "Egyptian";
    case "AE":
      return "Dubai";
    case "QA":
      return "Qatar";
    case "KW":
      return "Kuwait";
    case "PK":
    case "IN":
    case "BD":
    case "AF":
      return "Karachi";
    case "US":
    case "CA":
      return "NorthAmerica";
    default:
      return "MuslimWorldLeague";
  }
}

export function getDeviceTimezoneFallback(lang: AppLanguage = "ar"): AutoLocationResult | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const match = TIMEZONE_TO_CITY[tz];
    if (!match) return null;
    const cityObj = CITIES.find((c) => c.id === match.cityId);
    if (!cityObj) return null;
    const city = lang === "en" ? cityObj.nameEn : cityObj.nameAr;
    const country =
      getLocalizedCountryName(
        match.countryCode,
        lang === "en" ? cityObj.countryEn : cityObj.countryAr,
        lang
      ) || (lang === "en" ? cityObj.countryEn : cityObj.countryAr);
    return {
      latitude: cityObj.latitude,
      longitude: cityObj.longitude,
      city,
      country,
      countryCode: match.countryCode,
      cityLang: lang,
      label: `${city} — ${country}`,
      source: "timezone",
      accuracyScore: 10,
    };
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4500,
  headers?: Record<string, string>
): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function readReverseGeoCache(
  fineKey: string,
  coarseKey: string
): { city: string; country?: string; countryCode?: string; label: string } | null {
  try {
    if (localStorage.getItem(LEGACY_REVERSE_GEO_CACHE_KEY)) {
      localStorage.removeItem(LEGACY_REVERSE_GEO_CACHE_KEY);
    }
    const raw = localStorage.getItem(REVERSE_GEO_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ReverseGeoEntry>;
    const now = Date.now();
    const hit = map[fineKey] ?? map[coarseKey];
    if (hit && hit.expiresAt > now && !isPlaceholderCity(hit.city)) {
      hit.lastUsedAt = now;
      try {
        localStorage.setItem(REVERSE_GEO_CACHE_KEY, JSON.stringify(map));
      } catch {
        // ignore write-back
      }
      return {
        city: hit.city,
        country: hit.country,
        countryCode: hit.countryCode,
        label: hit.label,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeReverseGeoCache(
  fineKey: string,
  coarseKey: string,
  val: { city: string; country?: string; countryCode?: string; label: string; provider?: string }
): void {
  if (isPlaceholderCity(val.city) || isPlaceholderCity(val.label)) return;
  try {
    const raw = localStorage.getItem(REVERSE_GEO_CACHE_KEY);
    const map: Record<string, ReverseGeoEntry> = raw ? JSON.parse(raw) : {};
    const now = Date.now();

    // Prune expired or invalid entries
    for (const [k, entry] of Object.entries(map)) {
      if (!entry || entry.expiresAt <= now || isPlaceholderCity(entry.city)) {
        delete map[k];
      }
    }

    // Evict least-recently-used entries if > 60
    const remainingKeys = Object.keys(map);
    if (remainingKeys.length > 60) {
      remainingKeys.sort((a, b) => (map[a]?.lastUsedAt ?? 0) - (map[b]?.lastUsedAt ?? 0));
      for (let i = 0; i < remainingKeys.length - 50; i++) {
        delete map[remainingKeys[i]];
      }
    }

    const entry: ReverseGeoEntry = {
      city: val.city,
      country: val.country,
      countryCode: val.countryCode,
      label: val.label,
      provider: val.provider,
      expiresAt: now + 7 * 24 * 60 * 60 * 1000,
      lastUsedAt: now,
    };
    map[fineKey] = entry;
    map[coarseKey] = entry;
    localStorage.setItem(REVERSE_GEO_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves an accurate, localized city & country name for any coordinates:
 * 1. Canonical curated CITIES urban-core match within 12 km.
 * 2. Persistent LRU/TTL localStorage cache (~110m & ~1.1km grids).
 * 3. In-memory deduplicated server proxy (/api/location/reverse -> Geoapify + OpenStreetMap Nominatim + Photon).
 * 4. Direct client OpenStreetMap Nominatim + Komoot Photon fallback.
 * 5. Nearest known city within 120 km fallback if offline.
 */
export async function reverseGeocodeCity(
  lat: number,
  lng: number,
  lang: AppLanguage = "ar"
): Promise<{ city: string; country?: string; countryCode?: string; label: string } | null> {
  // 1. Canonical urban-core snap within 12 km (leaves suburban towns/cities to OSM/Geoapify)
  const canonicalNear = findNearestKnownCity(lat, lng, lang, 12);
  if (canonicalNear) {
    return {
      city: canonicalNear.city,
      country: canonicalNear.country,
      countryCode: canonicalNear.countryCode,
      label: canonicalNear.label,
    };
  }

  // 2. Persistent reverse-geocode cache
  const fineKey = `${lat.toFixed(3)}:${lng.toFixed(3)}:${lang}`;
  const coarseKey = `${lat.toFixed(2)}:${lng.toFixed(2)}:${lang}`;
  const cached = readReverseGeoCache(fineKey, coarseKey);
  if (cached) {
    return cached;
  }

  // 2b. Fast offline fallback without blocking on dead network fetches
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const nearestOffline = findNearestKnownCity(lat, lng, lang, 120);
    if (nearestOffline) {
      return {
        city: nearestOffline.city,
        country: nearestOffline.country,
        countryCode: nearestOffline.countryCode,
        label: nearestOffline.label,
      };
    }
    return null;
  }

  // Deduplicate concurrent identical lookups
  const existingInFlight = inFlightReverseLookups.get(fineKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const lookupPromise = (async () => {
    let city = "";
    let country: string | undefined;
    let countryCode: string | undefined;
    let provider: string | undefined;

    // 3. Server-side cached multi-provider proxy (Geoapify if configured + OSM Nominatim zoom=12 + Photon)
    const serverRev = await fetchJsonWithTimeout<{
      ok?: boolean;
      city?: string;
      country?: string;
      countryCode?: string;
      provider?: string;
    }>(
      `/api/location/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(
        String(lng)
      )}&lang=${lang}`,
      4500
    );

    if (serverRev?.ok && serverRev.city && !isPlaceholderCity(serverRev.city)) {
      city = serverRev.city.trim();
      countryCode = serverRev.countryCode?.toUpperCase();
      country = getLocalizedCountryName(countryCode, serverRev.country, lang);
      provider = serverRev.provider;
    }

    // 4a. Direct client OpenStreetMap Nominatim (zoom=12) fallback
    if (!city) {
      const nom = await fetchJsonWithTimeout<{
        address?: {
          city?: string;
          town?: string;
          village?: string;
          municipality?: string;
          city_district?: string;
          suburb?: string;
          county?: string;
          state?: string;
          country?: string;
          country_code?: string;
        };
      }>(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
          String(lat)
        )}&lon=${encodeURIComponent(String(lng))}&zoom=12&addressdetails=1&accept-language=${
          lang === "en" ? "en" : "ar"
        }`,
        4200
      );

      const a = nom?.address;
      const nomCity = (
        a?.city ||
        a?.town ||
        a?.village ||
        a?.municipality ||
        a?.city_district ||
        a?.suburb ||
        (a?.county ? cleanAdminPrefix(a.county) : "") ||
        (a?.state ? cleanAdminPrefix(a.state) : "")
      ).trim();

      if (nomCity && !isPlaceholderCity(nomCity)) {
        city = nomCity;
        countryCode = a?.country_code?.toUpperCase();
        country = getLocalizedCountryName(countryCode, a?.country, lang);
        provider = "openstreetmap-nominatim-client";
      }
    }

    // 4b. Direct Komoot Photon OSM reverse geocoder fallback
    if (!city) {
      const photon = await fetchJsonWithTimeout<{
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
      }>(
        `https://photon.komoot.io/reverse?lat=${encodeURIComponent(
          String(lat)
        )}&lon=${encodeURIComponent(String(lng))}&lang=${lang === "en" ? "en" : "default"}`,
        4000
      );

      const p = photon?.features?.[0]?.properties;
      const pCity = (
        p?.city ||
        p?.town ||
        p?.village ||
        (p?.county ? cleanAdminPrefix(p.county) : "") ||
        (p?.state ? cleanAdminPrefix(p.state) : "")
      ).trim();
      if (pCity && !isPlaceholderCity(pCity)) {
        city = pCity;
        countryCode = p?.countrycode?.toUpperCase();
        country = getLocalizedCountryName(countryCode, p?.country, lang);
        provider = "openstreetmap-photon-client";
      }
    }

    if (city) {
      const result = {
        city,
        country,
        countryCode,
        label: formatLocationLabel(lat, lng, lang, city, country, countryCode),
      };
      writeReverseGeoCache(fineKey, coarseKey, { ...result, provider });
      return result;
    }

    // 5. Broad regional city fallback (offline resilience only — not persisted to reverse-geo cache)
    const nearest = findNearestKnownCity(lat, lng, lang, 120);
    if (nearest) {
      return {
        city: nearest.city,
        country: nearest.country,
        countryCode: nearest.countryCode,
        label: nearest.label,
      };
    }

    return null;
  })();

  inFlightReverseLookups.set(fineKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightReverseLookups.delete(fineKey);
  }
}

interface DeviceGpsOutcome {
  result: AutoLocationResult | null;
  blocked: boolean;
  errorReason?: GpsErrorReason;
}

/**
 * Uses the standard W3C Geolocation API (`navigator.geolocation`) with staged quick+precise fixes
 * and optional short `watchPosition` refinement window when high accuracy is requested.
 */
async function tryDeviceGps(
  lang: AppLanguage = "ar",
  options?: {
    allowPrompt?: boolean;
    onHigherAccuracy?: (better: AutoLocationResult) => void;
  }
): Promise<DeviceGpsOutcome> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return { result: null, blocked: true, errorReason: "unsupported" };
  }

  try {
    let permState: PermissionState | "unknown" = "unknown";
    if (navigator.permissions?.query) {
      try {
        const status = await navigator.permissions.query({
          name: "geolocation" as PermissionName,
        });
        permState = status.state;
      } catch {
        permState = "unknown";
      }
    }

    if (permState === "denied") {
      return { result: null, blocked: true, errorReason: "denied" };
    }

    // Zero startup prompt: do not invoke Geolocation API if user hasn't granted permission yet unless explicitly requested
    if (permState !== "granted" && !options?.allowPrompt) {
      return { result: null, blocked: false };
    }

    const toResult = async (position: GeolocationPosition): Promise<AutoLocationResult> => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      const acc = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : undefined;
      const localized = await reverseGeocodeCity(lat, lng, lang);
      return {
        latitude: lat,
        longitude: lng,
        city: localized?.city,
        country: localized?.country,
        countryCode: localized?.countryCode,
        cityLang: lang,
        label: formatLocationLabel(
          lat,
          lng,
          lang,
          localized?.city,
          localized?.country,
          localized?.countryCode
        ),
        source: "gps",
        accuracyScore: getLocationAccuracyScore("gps", acc),
        accuracyMeters: acc,
        gpsBlocked: false,
      };
    };

    const getPos = (posOptions: PositionOptions) =>
      new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, posOptions);
      });

    let lastErrorReason: GpsErrorReason | undefined;
    const captureError = (err: unknown) => {
      if (typeof err === "object" && err && "code" in err) {
        const code = (err as GeolocationPositionError).code;
        if (code === 1) lastErrorReason = "denied";
        else if (code === 2) lastErrorReason = "unavailable";
        else if (code === 3) lastErrorReason = "timeout";
      }
      return null;
    };

    // Stage 1: Fast cached/network-assisted Geolocation API fix + concurrent high-accuracy fix
    const fastPromise = getPos({
      enableHighAccuracy: false,
      timeout: options?.allowPrompt ? 5000 : 2500,
      maximumAge: 60_000,
    }).catch(captureError);

    const precisePromise = getPos({
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    }).catch(captureError);

    const startWatchRefinement = (baseline: AutoLocationResult) => {
      if (!options?.onHigherAccuracy) return;
      if (typeof baseline.accuracyMeters === "number" && baseline.accuracyMeters <= 45) return;

      let watchId: number | null = null;
      let stopped = false;
      const stopWatch = () => {
        if (stopped) return;
        stopped = true;
        if (watchId !== null) {
          navigator.geolocation.clearWatch(watchId);
          watchId = null;
        }
      };

      const maxTimer = window.setTimeout(stopWatch, 5500);
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const acc = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined;
          const movedKm = haversineKm(
            baseline.latitude,
            baseline.longitude,
            pos.coords.latitude,
            pos.coords.longitude
          );
          const tighter =
            typeof acc === "number" &&
            (typeof baseline.accuracyMeters !== "number" || acc < baseline.accuracyMeters * 0.75);
          if (tighter || movedKm > 0.25) {
            void toResult(pos).then((better) => {
              options.onHigherAccuracy?.(better);
            });
          }
          if (typeof acc === "number" && acc <= 45) {
            window.clearTimeout(maxTimer);
            stopWatch();
          }
        },
        () => {
          window.clearTimeout(maxTimer);
          stopWatch();
        },
        { enableHighAccuracy: true, timeout: 5500, maximumAge: 0 }
      );
    };

    const fastPos = await fastPromise;
    if (fastPos) {
      const fastRes = await toResult(fastPos);
      if (options?.onHigherAccuracy) {
        void precisePromise.then(async (precisePos) => {
          if (!precisePos) {
            startWatchRefinement(fastRes);
            return;
          }
          const preciseRes = await toResult(precisePos);
          const movedKm = haversineKm(
            fastRes.latitude,
            fastRes.longitude,
            preciseRes.latitude,
            preciseRes.longitude
          );
          const strictlyTighter =
            typeof preciseRes.accuracyMeters === "number" &&
            typeof fastRes.accuracyMeters === "number" &&
            preciseRes.accuracyMeters < fastRes.accuracyMeters * 0.8;
          if (strictlyTighter || movedKm > 0.25 || preciseRes.accuracyScore > fastRes.accuracyScore) {
            options.onHigherAccuracy?.(preciseRes);
            startWatchRefinement(preciseRes);
          } else {
            startWatchRefinement(fastRes);
          }
        });
      }
      return { result: fastRes, blocked: false };
    }

    const precisePos = await precisePromise;
    if (precisePos) {
      const preciseRes = await toResult(precisePos);
      startWatchRefinement(preciseRes);
      return { result: preciseRes, blocked: false };
    }

    const denied = lastErrorReason === "denied" || permState !== "granted";
    return {
      result: null,
      blocked: denied,
      errorReason: lastErrorReason ?? (denied ? "denied" : "unavailable"),
    };
  } catch {
    return { result: null, blocked: true, errorReason: "denied" };
  }
}

/**
 * Checks whether geolocation permission is ALREADY granted and reads GPS silently.
 * NEVER triggers a browser/OS permission prompt when state is "prompt" or "denied".
 */
export async function trySilentGrantedGps(
  lang: AppLanguage = "ar",
  onHigherAccuracy?: (better: AutoLocationResult) => void
): Promise<AutoLocationResult | null> {
  const outcome = await tryDeviceGps(lang, { allowPrompt: false, onHigherAccuracy });
  return outcome.result;
}

/**
 * Searches matching built-in cities plus worldwide places via the server-cached
 * Geoapify / OpenStreetMap Nominatim / Photon endpoint (and direct Photon fallback).
 */
export async function searchPlacesByName(
  query: string,
  lang: AppLanguage = "ar"
): Promise<PlaceSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const normQ = normalizeSearchText(q);
  const localMatches: PlaceSearchResult[] = CITIES.filter(
    (c) =>
      normalizeSearchText(c.nameAr).includes(normQ) ||
      normalizeSearchText(c.nameEn).includes(normQ) ||
      normalizeSearchText(c.countryAr).includes(normQ) ||
      normalizeSearchText(c.countryEn).includes(normQ)
  )
    .slice(0, 5)
    .map((c) => {
      const city = lang === "en" ? c.nameEn : c.nameAr;
      const countryCode = inferCountryCodeFromEnglishName(c.countryEn);
      const country =
        getLocalizedCountryName(
          countryCode,
          lang === "en" ? c.countryEn : c.countryAr,
          lang
        ) || (lang === "en" ? c.countryEn : c.countryAr);
      return {
        id: `city-${c.id}`,
        latitude: c.latitude,
        longitude: c.longitude,
        city,
        country,
        countryCode,
        label: `${city} — ${country}`,
      };
    });

  const results: PlaceSearchResult[] = [...localMatches];

  const appendPlace = (item: {
    id: string;
    latitude: number;
    longitude: number;
    city: string;
    country?: string;
    countryCode?: string;
    subtitle?: string;
  }) => {
    const cc = item.countryCode?.toUpperCase();
    const localizedCountry = getLocalizedCountryName(cc, item.country, lang);
    const label = formatLocationLabel(
      item.latitude,
      item.longitude,
      lang,
      item.city,
      localizedCountry,
      cc
    );
    const isDup = results.some(
      (existing) =>
        haversineKm(existing.latitude, existing.longitude, item.latitude, item.longitude) < 4 &&
        normalizeSearchText(existing.city) === normalizeSearchText(item.city)
    );
    if (isDup) return;
    results.push({
      id: item.id,
      latitude: item.latitude,
      longitude: item.longitude,
      city: item.city,
      country: localizedCountry,
      countryCode: cc,
      label,
      subtitle: item.subtitle,
    });
  };

  // Query server-cached Geoapify / OSM Nominatim / Photon search proxy
  const serverSearch = await fetchJsonWithTimeout<{
    ok?: boolean;
    results?: Array<{
      id: string;
      latitude: number;
      longitude: number;
      city: string;
      country?: string;
      countryCode?: string;
      subtitle?: string;
    }>;
  }>(`/api/location/search?q=${encodeURIComponent(q)}&lang=${lang === "en" ? "en" : "ar"}`, 5000);

  if (serverSearch?.ok && Array.isArray(serverSearch.results)) {
    for (const item of serverSearch.results) {
      if (Number.isFinite(item.latitude) && Number.isFinite(item.longitude) && item.city) {
        appendPlace(item);
      }
    }
  }

  // Fallback directly to Komoot Photon OSM if needed
  if (results.length === localMatches.length) {
    const photon = await fetchJsonWithTimeout<{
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
    }>(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=${
        lang === "en" ? "en" : "default"
      }`,
      4200
    );

    for (const f of photon?.features ?? []) {
      const coords = f.geometry?.coordinates;
      const p = f.properties;
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      const cityBase = (p?.city || p?.town || p?.village || p?.name || p?.state || "").trim();
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !cityBase) continue;
      const displayCity = p?.name && p.name !== cityBase ? `${p.name}، ${cityBase}` : cityBase;
      appendPlace({
        id: `photon-${p?.osm_id ?? `${lat}-${lng}`}`,
        latitude: lat,
        longitude: lng,
        city: displayCity,
        country: p?.country,
        countryCode: p?.countrycode,
        subtitle: [p?.name, p?.city, p?.state, p?.country].filter(Boolean).join("، "),
      });
    }
  }

  return results.slice(0, 8);
}

interface CandidateGeo {
  latitude: number;
  longitude: number;
  city?: string;
  country?: string;
  countryCode?: string;
  source: LocationSource;
  accuracyScore: number;
}

/**
 * Automatically detects geolocation using the Geolocation API (when permitted or on explicit click)
 * and mapping/IP providers as fallback, resolving accurate city names via Geoapify / OpenStreetMap
 * and notifying `onHigherAccuracy` if a stricter coordinate refinement arrives afterwards.
 */
export async function detectAutoLocation(
  lang: AppLanguage = "ar",
  options?: {
    allowPrompt?: boolean;
    onHigherAccuracy?: (better: AutoLocationResult) => void;
  }
): Promise<AutoLocationResult | null> {
  // 1. Browser Geolocation API (silent when already granted; prompts only when allowPrompt is true)
  const gpsOutcome = await tryDeviceGps(lang, {
    allowPrompt: options?.allowPrompt,
    onHigherAccuracy: options?.onHigherAccuracy,
  });
  if (gpsOutcome.result) {
    return gpsOutcome.result;
  }

  const tzFallback = getDeviceTimezoneFallback(lang);
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return tzFallback
      ? { ...tzFallback, gpsBlocked: gpsOutcome.blocked, gpsErrorReason: gpsOutcome.errorReason }
      : null;
  }
  const langCode = lang === "en" ? "en" : "ar";

  // 2. Query reliable IP/Edge geolocation providers in parallel for highest-confidence fallback candidate
  const [serverSettled, ipwhoSettled, ipinfoSettled, geojsSettled] = await Promise.allSettled([
    fetchJsonWithTimeout<{
      ok?: boolean;
      latitude?: number;
      longitude?: number;
      city?: string;
      country?: string;
      countryCode?: string;
      isDatacenter?: boolean;
      accuracyScore?: number;
      source?: string;
    }>(`/api/location/auto?lang=${langCode}`, 4200),
    fetchJsonWithTimeout<{
      success?: boolean;
      latitude?: number;
      longitude?: number;
      city?: string;
      country?: string;
      country_code?: string;
      connection?: { isp?: string; org?: string };
    }>(`https://ipwho.is/?lang=${langCode}`, 4200),
    fetchJsonWithTimeout<{
      loc?: string;
      city?: string;
      country?: string;
      org?: string;
    }>("https://ipinfo.io/json", 4000),
    fetchJsonWithTimeout<{
      latitude?: string | number;
      longitude?: string | number;
      city?: string;
      country?: string;
      country_code?: string;
      organization_name?: string;
    }>("https://get.geojs.io/v1/ip/geo.json", 4000),
  ]);

  const candidates: CandidateGeo[] = [];

  if (serverSettled.status === "fulfilled" && serverSettled.value?.ok) {
    const s = serverSettled.value;
    if (
      typeof s.latitude === "number" &&
      typeof s.longitude === "number" &&
      Number.isFinite(s.latitude) &&
      Number.isFinite(s.longitude)
    ) {
      const isEdge = s.source === "cloud-headers" || s.source === "edge-headers";
      const baseScore = typeof s.accuracyScore === "number" ? s.accuracyScore : isEdge ? 64 : 52;
      candidates.push({
        latitude: s.latitude,
        longitude: s.longitude,
        city: s.city,
        country: s.country,
        countryCode: s.countryCode?.toUpperCase(),
        source: isEdge ? "ip" : "server",
        accuracyScore: s.isDatacenter ? Math.min(baseScore, 25) : baseScore,
      });
    }
  }

  if (ipwhoSettled.status === "fulfilled" && ipwhoSettled.value?.success) {
    const iw = ipwhoSettled.value;
    if (
      typeof iw.latitude === "number" &&
      typeof iw.longitude === "number" &&
      Number.isFinite(iw.latitude) &&
      Number.isFinite(iw.longitude)
    ) {
      const org = iw.connection?.org || iw.connection?.isp;
      candidates.push({
        latitude: iw.latitude,
        longitude: iw.longitude,
        city: iw.city,
        country: iw.country,
        countryCode: iw.country_code?.toUpperCase(),
        source: "ip",
        accuracyScore: (iw.city ? 58 : 50) - (isCloudProxyOrg(org) ? 25 : 0),
      });
    }
  }

  if (ipinfoSettled.status === "fulfilled" && typeof ipinfoSettled.value?.loc === "string") {
    const ii = ipinfoSettled.value;
    const [latStr, lngStr] = (ii.loc || "").split(",");
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      candidates.push({
        latitude: lat,
        longitude: lng,
        city: ii.city,
        countryCode: ii.country?.toUpperCase(),
        source: "ip",
        accuracyScore: (ii.city ? 57 : 49) - (isCloudProxyOrg(ii.org) ? 25 : 0),
      });
    }
  }

  if (geojsSettled.status === "fulfilled" && geojsSettled.value) {
    const gj = geojsSettled.value;
    const lat = Number(gj.latitude);
    const lng = Number(gj.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      candidates.push({
        latitude: lat,
        longitude: lng,
        city: gj.city,
        country: gj.country,
        countryCode: gj.country_code?.toUpperCase(),
        source: "ip",
        accuracyScore: (gj.city ? 54 : 46) - (isCloudProxyOrg(gj.organization_name) ? 25 : 0),
      });
    }
  }

  return await resolveBestCandidate(candidates, tzFallback, gpsOutcome, lang);
}

async function resolveBestCandidate(
  candidates: CandidateGeo[],
  tzFallback: AutoLocationResult | null,
  gpsOutcome: DeviceGpsOutcome,
  lang: AppLanguage
): Promise<AutoLocationResult | null> {
  // Filter out candidates whose country contradicts the device's IANA timezone (proxy/VPN mismatch)
  const regionConsistent = tzFallback?.countryCode
    ? candidates.filter(
        (c) => !c.countryCode || c.countryCode.toUpperCase() === tzFallback.countryCode?.toUpperCase()
      )
    : candidates;

  const pool = regionConsistent.length > 0 ? regionConsistent : candidates;
  if (pool.length === 0) {
    return tzFallback
      ? { ...tzFallback, gpsBlocked: gpsOutcome.blocked, gpsErrorReason: gpsOutcome.errorReason }
      : null;
  }

  // Sort by highest accuracyScore
  pool.sort((a, b) => b.accuracyScore - a.accuracyScore);
  const best = pool[0];

  if (
    tzFallback?.countryCode &&
    best.countryCode &&
    tzFallback.countryCode.toUpperCase() !== best.countryCode.toUpperCase()
  ) {
    return {
      ...tzFallback,
      gpsBlocked: gpsOutcome.blocked,
      gpsErrorReason: gpsOutcome.errorReason,
    };
  }

  // Resolve accurate localized city & country name via Geoapify / OpenStreetMap reverse geocoder
  const localized = await reverseGeocodeCity(best.latitude, best.longitude, lang);
  const city = localized?.city || best.city;
  const countryCode = localized?.countryCode || best.countryCode;
  const country = getLocalizedCountryName(countryCode, localized?.country || best.country, lang);

  return {
    latitude: best.latitude,
    longitude: best.longitude,
    city,
    country,
    countryCode,
    cityLang: lang,
    label: formatLocationLabel(best.latitude, best.longitude, lang, city, country, countryCode),
    source: best.source,
    accuracyScore: best.accuracyScore,
    gpsBlocked: gpsOutcome.blocked,
    gpsErrorReason: gpsOutcome.errorReason,
  };
}
