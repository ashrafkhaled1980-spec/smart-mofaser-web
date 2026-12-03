import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Search,
  WifiOff,
  X,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import type { LocationSource, MosquePlace } from "../types/islamic";
import { detectAutoLocation, reverseGeocodeCity } from "../utils/autoLocation";
import { useLanguage } from "../utils/i18n";

interface MosqueFinderModalProps {
  open: boolean;
  onClose: () => void;
  initialLatitude: number;
  initialLongitude: number;
  locationLabel: string;
  hasGpsCoords?: boolean;
  onGpsCoordinatesChange?: (
    latitude: number,
    longitude: number,
    label?: string,
    meta?: {
      city?: string;
      country?: string;
      countryCode?: string;
      source?: LocationSource;
      accuracyScore?: number;
      accuracyMeters?: number;
    }
  ) => void;
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface PhotonFeature {
  properties?: {
    osm_type?: string;
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    state?: string;
  };
  geometry?: {
    coordinates?: [number, number];
  };
}

interface NominatimItem {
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

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const MOSQUE_KEYWORD_RE = /(مسجد|جامع|مصلى|mosque|masjid|jami|camii|cami|prayer)/i;
const NON_MUSLIM_PLACE_RE = /(كنيسة|دير|معبد|كاتدرائية|church|cathedral|chapel|synagogue|temple|pagoda|gurdwara)/i;

function createTimeoutSignal(timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    try {
      controller.abort(new DOMException("TimeoutError", "TimeoutError"));
    } catch {
      controller.abort();
    }
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => window.clearTimeout(timer),
  };
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name?: unknown }).name || "") : "";
  const message = "message" in err ? String((err as { message?: unknown }).message || "") : "";
  return name === "TimeoutError" || name === "AbortError" || /timeout|timed out/i.test(message);
}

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

function buildOverpassQuery(lat: number, lng: number, radiusMeters: number): string {
  return `[out:json][timeout:18];
(
  node["amenity"="place_of_worship"]["religion"="muslim"](around:${radiusMeters},${lat},${lng});
  way["amenity"="place_of_worship"]["religion"="muslim"](around:${radiusMeters},${lat},${lng});
  relation["amenity"="place_of_worship"]["religion"="muslim"](around:${radiusMeters},${lat},${lng});
  node["building"="mosque"](around:${radiusMeters},${lat},${lng});
  way["building"="mosque"](around:${radiusMeters},${lat},${lng});
  relation["building"="mosque"](around:${radiusMeters},${lat},${lng});
  node["historic"="mosque"](around:${radiusMeters},${lat},${lng});
  way["historic"="mosque"](around:${radiusMeters},${lat},${lng});
  relation["historic"="mosque"](around:${radiusMeters},${lat},${lng});
  node["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radiusMeters},${lat},${lng});
  way["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radiusMeters},${lat},${lng});
  relation["amenity"="place_of_worship"]["name"~"مسجد|جامع|مصلى|Mosque|Masjid|Jami|Camii|Cami",i](around:${radiusMeters},${lat},${lng});
);
out center tags 180;`;
}

function parseOverpassElements(
  elements: OverpassElement[],
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  lang: "ar" | "en",
  textQuery: string
): MosquePlace[] {
  const q = textQuery.trim().toLowerCase();

  interface Candidate extends MosquePlace {
    hasExplicitName: boolean;
  }

  const candidates: Candidate[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < elements.length; idx++) {
    const el = elements[idx];
    const pLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const pLng = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (typeof pLat !== "number" || typeof pLng !== "number") continue;

    const id = `${el.type || "osm"}-${el.id || idx}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const tags = el.tags || {};
    const religion = tags["religion"]?.trim().toLowerCase();
    if (religion && religion !== "muslim") continue;

    const distanceMeters = haversineMeters(centerLat, centerLng, pLat, pLng);
    if (distanceMeters > radiusMeters) continue;

    const rawName = (
      lang === "en"
        ? tags["name:en"] || tags.name || tags["name:ar"]
        : tags["name:ar"] || tags.name || tags["name:en"]
    )?.trim();

    const addressParts = [
      tags["addr:full"],
      tags["addr:street"],
      tags["addr:suburb"] || tags["addr:district"] || tags["addr:neighbourhood"],
      tags["addr:city"],
    ].filter((part): part is string => Boolean(part && part.trim()));
    const address = Array.from(new Set(addressParts)).join(lang === "en" ? ", " : "، ");

    const hasExplicitName = Boolean(rawName);
    const streetHint = tags["addr:street"]?.trim();
    const name =
      rawName ||
      (streetHint
        ? lang === "en"
          ? `Mosque (${streetHint})`
          : `مسجد (${streetHint})`
        : lang === "en"
        ? "Mosque (OpenStreetMap)"
        : "مسجد (OpenStreetMap)");

    if (q) {
      const haystack = `${name} ${tags["name:ar"] || ""} ${tags["name:en"] || ""} ${address}`.toLowerCase();
      if (!haystack.includes(q)) continue;
    }

    candidates.push({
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

  candidates.sort((a, b) => {
    if (a.hasExplicitName !== b.hasExplicitName) return a.hasExplicitName ? -1 : 1;
    return a.distanceMeters - b.distanceMeters;
  });

  const deduped: Candidate[] = [];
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
}

async function fetchMosquesFromPhoton(
  lat: number,
  lng: number,
  radiusMeters: number,
  lang: "ar" | "en",
  textQuery: string
): Promise<{ mosques: MosquePlace[]; succeeded: boolean; timedOut: boolean }> {
  const q = textQuery.trim();
  const qLower = q.toLowerCase();
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const bbox = `${(lng - dLon).toFixed(5)},${(lat - dLat).toFixed(5)},${(lng + dLon).toFixed(5)},${(lat + dLat).toFixed(5)}`;

  const collected: PhotonFeature[] = [];
  let succeeded = false;
  let timedOut = false;

  const queryPhoton = async (term: string, useBbox: boolean, osmTag?: string): Promise<PhotonFeature[]> => {
    const { signal, cleanup } = createTimeoutSignal(9000);
    try {
      const params = new URLSearchParams({
        q: term,
        lat: String(lat),
        lon: String(lng),
        limit: "45",
      });
      if (useBbox) params.set("bbox", bbox);
      if (osmTag) params.set("osm_tag", osmTag);
      const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, { signal });
      if (!res.ok) {
        if (res.status === 504 || res.status === 408 || res.status === 429) timedOut = true;
        return [];
      }
      const json = (await res.json().catch(() => null)) as { features?: PhotonFeature[] } | null;
      if (json && Array.isArray(json.features)) {
        succeeded = true;
        return json.features;
      }
      return [];
    } catch (err) {
      if (isTimeoutError(err)) timedOut = true;
      return [];
    } finally {
      cleanup();
    }
  };

  if (q) {
    collected.push(...(await queryPhoton(q, true, "amenity:place_of_worship")));
    if (collected.length === 0) {
      await new Promise((r) => window.setTimeout(r, 140));
      collected.push(...(await queryPhoton(q, false, "amenity:place_of_worship")));
    }
  } else {
    const terms = lang === "en" ? ["mosque", "مسجد", "masjid"] : ["مسجد", "mosque", "جامع"];
    for (let i = 0; i < terms.length; i++) {
      if (i > 0) await new Promise((r) => window.setTimeout(r, 150));
      const batch = await queryPhoton(terms[i], true, "amenity:place_of_worship");
      collected.push(...batch);
      if (collected.length >= 18) break;
    }
    if (collected.length < 4) {
      await new Promise((r) => window.setTimeout(r, 150));
      collected.push(...(await queryPhoton(lang === "en" ? "mosque" : "مسجد", false, "amenity:place_of_worship")));
    }
  }

  interface Candidate extends MosquePlace {
    hasExplicitName: boolean;
  }

  const candidates: Candidate[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < collected.length; idx++) {
    const feat = collected[idx];
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const pLng = Number(coords[0]);
    const pLat = Number(coords[1]);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;

    const props = feat.properties || {};
    const id =
      props.osm_type && props.osm_id
        ? `photon-${props.osm_type}-${props.osm_id}`
        : `photon-${idx}-${pLat.toFixed(5)}-${pLng.toFixed(5)}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const isPlaceOfWorship =
      (props.osm_key === "amenity" && props.osm_value === "place_of_worship") ||
      (props.osm_key === "building" && props.osm_value === "mosque");
    if (!isPlaceOfWorship) continue;

    const distanceMeters = haversineMeters(lat, lng, pLat, pLng);
    if (distanceMeters > radiusMeters) continue;

    const rawName = props.name?.trim();
    if (rawName && NON_MUSLIM_PLACE_RE.test(rawName) && !MOSQUE_KEYWORD_RE.test(rawName)) {
      continue;
    }

    const addressParts = [
      props.street,
      props.district || props.locality,
      props.city || props.state,
    ].filter((part): part is string => Boolean(part && part.trim()));
    const address = Array.from(new Set(addressParts)).join(lang === "en" ? ", " : "، ");

    const hasExplicitName = Boolean(rawName);
    const name =
      rawName ||
      (props.street?.trim()
        ? lang === "en"
          ? `Mosque (${props.street.trim()})`
          : `مسجد (${props.street.trim()})`
        : lang === "en"
        ? "Mosque (OpenStreetMap)"
        : "مسجد (OpenStreetMap)");

    if (qLower) {
      const haystack = `${name} ${address}`.toLowerCase();
      if (!haystack.includes(qLower)) continue;
    }

    candidates.push({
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

  candidates.sort((a, b) => {
    if (a.hasExplicitName !== b.hasExplicitName) return a.hasExplicitName ? -1 : 1;
    return a.distanceMeters - b.distanceMeters;
  });

  const deduped: Candidate[] = [];
  for (const cand of candidates) {
    const isDup = deduped.some((existing) => {
      const gap = haversineMeters(existing.latitude, existing.longitude, cand.latitude, cand.longitude);
      if (gap < 35) return true;
      if (gap < 120 && existing.name.toLowerCase() === cand.name.toLowerCase()) return true;
      return false;
    });
    if (!isDup) deduped.push(cand);
  }

  return {
    mosques: deduped
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map(({ hasExplicitName: _ignored, ...rest }) => rest),
    succeeded,
    timedOut,
  };
}

async function fetchMosquesFromNominatim(
  lat: number,
  lng: number,
  radiusMeters: number,
  lang: "ar" | "en",
  textQuery: string
): Promise<{ mosques: MosquePlace[]; succeeded: boolean; timedOut: boolean }> {
  const q = textQuery.trim();
  const qLower = q.toLowerCase();
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const viewbox = `${(lng - dLon).toFixed(5)},${(lat + dLat).toFixed(5)},${(lng + dLon).toFixed(5)},${(lat - dLat).toFixed(5)}`;

  let succeeded = false;
  let timedOut = false;

  const queryNominatim = async (term: string, limit = 40): Promise<NominatimItem[]> => {
    const { signal, cleanup } = createTimeoutSignal(9000);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        term
      )}&viewbox=${viewbox}&bounded=1&limit=${limit}&extratags=1&namedetails=1&accept-language=${
        lang === "en" ? "en,ar" : "ar,en"
      }`;
      const res = await fetch(url, { signal });
      if (!res.ok) {
        if (res.status === 504 || res.status === 408 || res.status === 429) timedOut = true;
        return [];
      }
      const data = (await res.json().catch(() => null)) as unknown;
      if (Array.isArray(data)) {
        succeeded = true;
        return data as NominatimItem[];
      }
      return [];
    } catch (err) {
      if (isTimeoutError(err)) timedOut = true;
      return [];
    } finally {
      cleanup();
    }
  };

  const collected: NominatimItem[] = [];
  if (q) {
    collected.push(...(await queryNominatim(q, 35)));
    if (collected.length === 0) {
      await new Promise((r) => window.setTimeout(r, 200));
      collected.push(...(await queryNominatim("[amenity=place_of_worship]", 40)));
    }
  } else {
    collected.push(...(await queryNominatim("[amenity=place_of_worship]", 45)));
    if (collected.length < 4) {
      await new Promise((r) => window.setTimeout(r, 200));
      collected.push(...(await queryNominatim("mosque", 35)));
    }
  }

  interface Candidate extends MosquePlace {
    hasExplicitName: boolean;
  }

  const candidates: Candidate[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < collected.length; idx++) {
    const item = collected[idx];
    const pLat = Number(item.lat);
    const pLng = Number(item.lon);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;

    const id =
      item.osm_type && item.osm_id
        ? `nom-${item.osm_type}-${item.osm_id}`
        : `nom-${item.place_id || idx}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const distanceMeters = haversineMeters(lat, lng, pLat, pLng);
    if (distanceMeters > radiusMeters) continue;

    const religion = item.extratags?.religion?.trim().toLowerCase();
    const buildingTag = item.extratags?.building?.trim().toLowerCase();
    const isPlaceOfWorship = item.category === "amenity" && item.type === "place_of_worship";
    const isBuildingMosque =
      buildingTag === "mosque" || (item.category === "building" && item.type === "mosque");

    const nd = item.namedetails || {};
    const rawName = (
      lang === "en"
        ? nd["name:en"] || item.name || nd.name || nd["name:ar"]
        : nd["name:ar"] || item.name || nd.name || nd["name:en"]
    )?.trim();

    if (religion && religion !== "muslim") continue;
    if (!religion && !isBuildingMosque) {
      if (!isPlaceOfWorship || !rawName || !MOSQUE_KEYWORD_RE.test(rawName)) {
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
    const address = cleanAddressParts.join(lang === "en" ? ", " : "، ");

    const hasExplicitName = Boolean(rawName);
    const streetHint = cleanAddressParts[0];
    const name =
      rawName ||
      (streetHint
        ? lang === "en"
          ? `Mosque (${streetHint})`
          : `مسجد (${streetHint})`
        : lang === "en"
        ? "Mosque (OpenStreetMap)"
        : "مسجد (OpenStreetMap)");

    if (qLower) {
      const haystack = `${name} ${nd["name:ar"] || ""} ${nd["name:en"] || ""} ${
        item.display_name || ""
      }`.toLowerCase();
      if (!haystack.includes(qLower)) continue;
    }

    candidates.push({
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

  candidates.sort((a, b) => {
    if (a.hasExplicitName !== b.hasExplicitName) return a.hasExplicitName ? -1 : 1;
    return a.distanceMeters - b.distanceMeters;
  });

  const deduped: Candidate[] = [];
  for (const cand of candidates) {
    const isDup = deduped.some((existing) => {
      const gap = haversineMeters(existing.latitude, existing.longitude, cand.latitude, cand.longitude);
      if (gap < 35) return true;
      if (gap < 120 && existing.name.toLowerCase() === cand.name.toLowerCase()) return true;
      return false;
    });
    if (!isDup) deduped.push(cand);
  }

  return {
    mosques: deduped
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map(({ hasExplicitName: _ignored, ...rest }) => rest),
    succeeded,
    timedOut,
  };
}

function createUserLocationIcon(): L.DivIcon {
  return L.divIcon({
    className: "noor-user-pin",
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(37,99,235,0.28),0 2px 6px rgba(0,0,0,0.35);"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function createMosqueMarkerIcon(selected: boolean): L.DivIcon {
  const bg = selected ? "#855E2A" : "#14532D";
  const size = selected ? 34 : 28;
  const ring = selected ? "0 0 0 4px rgba(212,175,55,0.38)," : "";
  return L.divIcon({
    className: "noor-mosque-pin",
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;box-shadow:${ring}0 3px 8px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#FAF7F0;">
      <svg width="${Math.round(size * 0.52)}" height="${Math.round(size * 0.52)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2L14.5 6.5C16.5 8 18 10 18 13V21H6V13C6 10 7.5 8 9.5 6.5L12 2Z"/>
        <path d="M10 21V16C10 14.9 10.9 14 12 14C13.1 14 14 14.9 14 16V21"/>
      </svg>
    </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2)],
  });
}

export const MosqueFinderModal: React.FC<MosqueFinderModalProps> = ({
  open,
  onClose,
  initialLatitude,
  initialLongitude,
  locationLabel,
  hasGpsCoords = false,
  onGpsCoordinatesChange,
}) => {
  const { lang, t } = useLanguage();

  const [searchCenter, setSearchCenter] = useState<{ lat: number; lng: number }>({
    lat: initialLatitude,
    lng: initialLongitude,
  });
  const [usingGps, setUsingGps] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<{
    type: "denied" | "unavailable" | "info";
    text: string;
  } | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [radiusMeters, setRadiusMeters] = useState<number>(2000);
  const [textQuery, setTextQuery] = useState("");
  const [mosques, setMosques] = useState<MosquePlace[]>([]);
  const [selectedMosque, setSelectedMosque] = useState<MosquePlace | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchOutcome, setFetchOutcome] = useState<"idle" | "success" | "empty" | "timeout" | "error">("idle");
  const [tileWarning, setTileWarning] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const markerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const autoGeoAttemptedRef = useRef(false);
  const shouldFitBoundsRef = useRef(false);
  const openPopupIdRef = useRef<string | null>(null);

  // Sync online/offline browser state
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const formatDistance = useCallback(
    (meters: number) => {
      if (meters < 1000) {
        return lang === "en" ? `${meters} m` : `${meters} م`;
      }
      const km = (meters / 1000).toFixed(1);
      return lang === "en" ? `${km} km` : `${km} كم`;
    },
    [lang]
  );

  const requestUserLocation = useCallback(
    async (silentIfUnavailable = false) => {
      setLocating(true);
      if (!silentIfUnavailable) {
        setGeoNotice(null);
      }

      const applyDetected = (detected: Awaited<ReturnType<typeof detectAutoLocation>>) => {
        if (!detected) return;
        shouldFitBoundsRef.current = true;
        setSearchCenter({ lat: detected.latitude, lng: detected.longitude });
        setUsingGps(true);
        setGeoNotice(null);
        try {
          localStorage.setItem(
            "noor_gps_coords",
            JSON.stringify({
              latitude: detected.latitude,
              longitude: detected.longitude,
              city: detected.city,
              country: detected.country,
              countryCode: detected.countryCode,
              cityLang: lang,
              source: detected.source,
              accuracyScore: detected.accuracyScore,
              accuracyMeters: detected.accuracyMeters,
              updatedAt: Date.now(),
            })
          );
        } catch {
          // ignore
        }
        onGpsCoordinatesChange?.(detected.latitude, detected.longitude, detected.label, {
          city: detected.city,
          country: detected.country,
          countryCode: detected.countryCode,
          source: detected.source,
          accuracyScore: detected.accuracyScore,
          accuracyMeters: detected.accuracyMeters,
        });
      };

      const detected = await detectAutoLocation(lang, {
        allowPrompt: !silentIfUnavailable,
        onHigherAccuracy: (better) => {
          applyDetected(better);
        },
      });
      setLocating(false);

      if (detected) {
        applyDetected(detected);
      } else if (!silentIfUnavailable) {
        setGeoNotice({
          type: "unavailable",
          text: t(
            `تعذر تحديد موقعك تلقائياً حالياً؛ يتم عرض المساجد حول (${locationLabel}). يمكنك النقر على الخريطة لتحديد موقعك بدقة.`,
            `Unable to auto-detect location right now; showing mosques near (${locationLabel}). Tap anywhere on the map to adjust.`
          ),
        });
      }
    },
    [lang, locationLabel, onGpsCoordinatesChange, t]
  );

  // Reset modal session and use saved coordinates (or silently auto-locate via IP without prompts)
  useEffect(() => {
    if (!open) {
      autoGeoAttemptedRef.current = false;
      return;
    }

    if (autoGeoAttemptedRef.current) return;
    autoGeoAttemptedRef.current = true;

    let initialLat = initialLatitude;
    let initialLng = initialLongitude;
    let alreadyHasCoords = hasGpsCoords;

    if (!alreadyHasCoords) {
      try {
        const raw = localStorage.getItem("noor_gps_coords");
        if (raw) {
          const saved = JSON.parse(raw) as { latitude?: number; longitude?: number };
          if (
            typeof saved.latitude === "number" &&
            typeof saved.longitude === "number" &&
            Number.isFinite(saved.latitude) &&
            Number.isFinite(saved.longitude)
          ) {
            initialLat = saved.latitude;
            initialLng = saved.longitude;
            alreadyHasCoords = true;
          }
        }
      } catch {
        // ignore storage errors
      }
    }

    setSearchCenter({ lat: initialLat, lng: initialLng });
    setUsingGps(alreadyHasCoords);
    setSelectedMosque(null);
    setErrorMsg(null);
    setFetchOutcome("idle");
    setGeoNotice(null);
    setTileWarning(false);
    setRadiusMeters(2000);
    setIsOffline(typeof navigator !== "undefined" ? !navigator.onLine : false);

    if (!alreadyHasCoords) {
      void requestUserLocation(true);
    }
  }, [open, initialLatitude, initialLongitude, hasGpsCoords, requestUserLocation]);

  const fetchMosques = useCallback(
    async (lat: number, lng: number, radius: number, query: string) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOffline(true);
        setLoading(false);
        setMosques([]);
        setFetchOutcome("error");
        setErrorMsg(
          t(
            "لا يتوفر اتصال بالإنترنت حالياً. يرجى الاتصال بالشبكة لتحميل الخريطة والبحث عن المساجد القريبة عبر OpenStreetMap.",
            "No internet connection detected. Connect to the internet to load OpenStreetMap and query nearby mosques."
          )
        );
        return;
      }

      setLoading(true);
      setErrorMsg(null);
      setFetchOutcome("idle");

      let hadTimeout = false;
      const isNativeApp = Capacitor.isNativePlatform();

      try {
        let parsed: MosquePlace[] = [];
        let anyProviderSucceeded = false;

        // 1. Race Overpass API mirrors concurrently with WebView-safe timeouts (zero API keys)
        const overpassQuery = buildOverpassQuery(lat, lng, radius);
        try {
          parsed = await Promise.any(
            OVERPASS_MIRRORS.map(async (mirrorUrl) => {
              const { signal, cleanup } = createTimeoutSignal(13000);
              try {
                const directRes = await fetch(mirrorUrl, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                  },
                  body: new URLSearchParams({ data: overpassQuery }).toString(),
                  signal,
                });
                if (!directRes.ok) {
                  if (directRes.status === 504 || directRes.status === 408 || directRes.status === 429) {
                    hadTimeout = true;
                  }
                  throw new Error(`Overpass HTTP ${directRes.status}`);
                }
                const directJson = (await directRes.json().catch(() => null)) as {
                  elements?: OverpassElement[];
                  remark?: string;
                } | null;
                const remarkText = typeof directJson?.remark === "string" ? directJson.remark : "";
                const hasRemarkError =
                  remarkText.length > 0 && /timeout|timed out|runtime error|busy|rate limit/i.test(remarkText);
                if (hasRemarkError) {
                  if (/timeout|timed out/i.test(remarkText)) hadTimeout = true;
                  throw new Error(remarkText);
                }
                if (!directJson || !Array.isArray(directJson.elements)) {
                  throw new Error("Invalid Overpass JSON");
                }
                anyProviderSucceeded = true;
                const items = parseOverpassElements(directJson.elements, lat, lng, radius, lang, query);
                if (items.length === 0) {
                  throw new Error("EMPTY_OVERPASS_MIRROR");
                }
                return items;
              } catch (mirrorErr) {
                if (isTimeoutError(mirrorErr)) {
                  hadTimeout = true;
                }
                throw mirrorErr;
              } finally {
                cleanup();
              }
            })
          );
        } catch {
          // Overpass mirrors returned 0 or timed out/failed; proceed to fallbacks below
        }

        // 2. Direct frontend Photon fallback (works directly inside Capacitor Android APK and browsers with zero backend)
        if (parsed.length === 0) {
          const photonRes = await fetchMosquesFromPhoton(lat, lng, radius, lang, query);
          if (photonRes.timedOut) hadTimeout = true;
          if (photonRes.succeeded) {
            anyProviderSucceeded = true;
          }
          if (photonRes.mosques.length > 0) {
            parsed = photonRes.mosques;
          }
        }

        // 3. Direct frontend Nominatim fallback if Overpass & Photon returned 0 or failed
        if (parsed.length === 0) {
          const nomRes = await fetchMosquesFromNominatim(lat, lng, radius, lang, query);
          if (nomRes.timedOut) hadTimeout = true;
          if (nomRes.succeeded) {
            anyProviderSucceeded = true;
          }
          if (nomRes.mosques.length > 0) {
            parsed = nomRes.mosques;
          }
        }

        // 4. Optional Web-only server fallback when running alongside local backend (never called inside APK)
        if (parsed.length === 0 && !isNativeApp) {
          const { signal, cleanup } = createTimeoutSignal(22000);
          try {
            const proxyRes = await fetch("/api/mosques/nearby", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                latitude: lat,
                longitude: lng,
                radiusMeters: radius,
                textQuery: query.trim() || undefined,
                languageCode: lang,
              }),
              signal,
            });
            const proxyJson = (await proxyRes.json().catch(() => ({}))) as {
              mosques?: MosquePlace[];
              error?: string;
              code?: string;
            };

            if (proxyRes.ok && Array.isArray(proxyJson.mosques)) {
              anyProviderSucceeded = true;
              parsed = proxyJson.mosques;
            } else if (proxyRes.status === 504 || proxyJson.code === "OSM_TIMEOUT") {
              hadTimeout = true;
            }
          } catch (proxyErr) {
            if (isTimeoutError(proxyErr)) {
              hadTimeout = true;
            }
          } finally {
            cleanup();
          }
        }

        if (parsed.length === 0 && !anyProviderSucceeded) {
          throw new Error(
            hadTimeout
              ? t(
                  "انتهت مهلة الاتصال بخوادم الخرائط بسبب بطء الاستجابة. يرجى إعادة المحاولة.",
                  "Map search servers timed out while responding. Please try again."
                )
              : t(
                  "تعذر الاتصال بخوادم البحث عن المساجد حالياً. تأكد من اتصالك بالإنترنت وحاول مرة أخرى.",
                  "Could not reach mosque search servers right now. Please check your connection and try again."
                )
          );
        }

        openPopupIdRef.current = null;
        shouldFitBoundsRef.current = true;
        setMosques(parsed);
        setSelectedMosque(parsed[0] ?? null);
        setFetchOutcome(parsed.length > 0 ? "success" : "empty");
      } catch (err) {
        const isTimedOut = hadTimeout || isTimeoutError(err);
        setMosques([]);
        setSelectedMosque(null);
        setFetchOutcome(isTimedOut ? "timeout" : "error");
        setErrorMsg(
          !navigator.onLine
            ? t(
                "انقطع الاتصال بالإنترنت. يرجى التحقق من الشبكة والمحاولة مجدداً.",
                "Internet connection lost. Please check your network and retry."
              )
            : isTimedOut
            ? t(
                "بطء أو انقطاع في استجابة خوادم البحث عن المساجد. يرجى إعادة المحاولة.",
                "Mosque search servers were too slow to respond. Please retry."
              )
            : err instanceof Error
            ? err.message
            : t(
                "تعذر جلب المساجد القريبة من خوادم الخرائط. يرجى إعادة المحاولة.",
                "Failed to fetch nearby mosques from map servers. Please retry."
              )
        );
      } finally {
        setLoading(false);
      }
    },
    [lang, t]
  );

  // Trigger search whenever modal opens or coordinates/radius change
  useEffect(() => {
    if (!open) return;
    void fetchMosques(searchCenter.lat, searchCenter.lng, radiusMeters, textQuery);
  }, [open, searchCenter.lat, searchCenter.lng, radiusMeters, fetchMosques]);

  // Initialize Leaflet map once when modal is open
  useEffect(() => {
    if (!open || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [searchCenter.lat, searchCenter.lng],
      zoom: 14,
      zoomControl: true,
    });

    const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    });

    tileLayer.on("tileerror", () => {
      setTileWarning(true);
    });
    tileLayer.on("tileload", () => {
      setTileWarning(false);
    });

    tileLayer.addTo(map);
    const overlayGroup = L.layerGroup().addTo(map);

    map.on("click", (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      shouldFitBoundsRef.current = false;
      setSelectedMosque(null);
      setUsingGps(true);
      setGeoNotice(null);
      setSearchCenter({ lat, lng });
      void reverseGeocodeCity(lat, lng, lang).then((resolved) => {
        onGpsCoordinatesChange?.(lat, lng, resolved?.label, {
          city: resolved?.city,
          country: resolved?.country,
          countryCode: resolved?.countryCode,
          source: "manual-search",
        });
      });
    });

    mapInstanceRef.current = map;
    overlayLayerRef.current = overlayGroup;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      markerByIdRef.current.clear();
      map.remove();
      mapInstanceRef.current = null;
      overlayLayerRef.current = null;
    };
    // Intentionally initialize once per modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Update markers, radius circle, and bounds whenever center, radius, mosques, or selection changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const overlay = overlayLayerRef.current;
    if (!open || !map || !overlay) return;

    overlay.clearLayers();
    markerByIdRef.current.clear();

    // Radius circle around active center
    L.circle([searchCenter.lat, searchCenter.lng], {
      radius: radiusMeters,
      color: "#14532D",
      weight: 1.5,
      opacity: 0.45,
      fillColor: "#14532D",
      fillOpacity: 0.06,
    }).addTo(overlay);

    // User location pin
    const userLabel = usingGps
      ? t("موقعك الحالي", "Your Current Location")
      : `${locationLabel}`;
    const userMarker = L.marker([searchCenter.lat, searchCenter.lng], {
      icon: createUserLocationIcon(),
      zIndexOffset: 300,
    }).addTo(overlay);

    const userPopupEl = document.createElement("div");
    userPopupEl.className = "text-xs font-bold text-[#1C1917]";
    userPopupEl.textContent = userLabel;
    userMarker.bindPopup(userPopupEl);

    const bounds = L.latLngBounds([[searchCenter.lat, searchCenter.lng]]);

    mosques.forEach((mosque) => {
      const isSelected = selectedMosque?.id === mosque.id;
      const marker = L.marker([mosque.latitude, mosque.longitude], {
        icon: createMosqueMarkerIcon(isSelected),
        zIndexOffset: isSelected ? 500 : 100,
      }).addTo(overlay);

      // Build popup content with DOM nodes (XSS-safe)
      const popupContainer = document.createElement("div");
      popupContainer.style.minWidth = "175px";
      popupContainer.style.maxWidth = "230px";
      popupContainer.dir = lang === "en" ? "ltr" : "rtl";

      const titleEl = document.createElement("div");
      titleEl.style.fontWeight = "700";
      titleEl.style.fontSize = "13px";
      titleEl.style.color = "#1C1917";
      titleEl.style.marginBottom = "4px";
      titleEl.textContent = mosque.name;
      popupContainer.appendChild(titleEl);

      if (mosque.address) {
        const addrEl = document.createElement("div");
        addrEl.style.fontSize = "11px";
        addrEl.style.color = "#57534E";
        addrEl.style.marginBottom = "4px";
        addrEl.textContent = mosque.address;
        popupContainer.appendChild(addrEl);
      }

      const distEl = document.createElement("div");
      distEl.style.fontSize = "11px";
      distEl.style.fontWeight = "600";
      distEl.style.color = "#14532D";
      distEl.style.marginBottom = "8px";
      distEl.textContent =
        lang === "en"
          ? `${formatDistance(mosque.distanceMeters)} away`
          : `على بُعد ${formatDistance(mosque.distanceMeters)}`;
      popupContainer.appendChild(distEl);

      const actionsEl = document.createElement("div");
      actionsEl.style.display = "flex";
      actionsEl.style.gap = "8px";
      actionsEl.style.alignItems = "center";

      const dirLink = document.createElement("a");
      dirLink.href = mosque.directionsUri;
      dirLink.target = "_blank";
      dirLink.rel = "noopener noreferrer";
      dirLink.style.display = "inline-block";
      dirLink.style.padding = "4px 10px";
      dirLink.style.borderRadius = "6px";
      dirLink.style.background = "#14532D";
      dirLink.style.color = "#FFFFFF";
      dirLink.style.fontSize = "11px";
      dirLink.style.fontWeight = "600";
      dirLink.style.textDecoration = "none";
      dirLink.textContent = t("الاتجاهات", "Directions");
      actionsEl.appendChild(dirLink);

      const osmLink = document.createElement("a");
      osmLink.href = mosque.osmUri;
      osmLink.target = "_blank";
      osmLink.rel = "noopener noreferrer";
      osmLink.style.fontSize = "11px";
      osmLink.style.color = "#855E2A";
      osmLink.style.textDecoration = "underline";
      osmLink.textContent = "OSM";
      actionsEl.appendChild(osmLink);

      popupContainer.appendChild(actionsEl);
      marker.bindPopup(popupContainer);

      marker.on("click", () => {
        openPopupIdRef.current = mosque.id;
        setSelectedMosque(mosque);
      });

      markerByIdRef.current.set(mosque.id, marker);
    });

    if (shouldFitBoundsRef.current) {
      shouldFitBoundsRef.current = false;
      if (mosques.length > 0) {
        const nearbyForBounds = mosques.slice(0, 10);
        nearbyForBounds.forEach((m) => bounds.extend([m.latitude, m.longitude]));
        map.fitBounds(bounds.pad(0.18), { maxZoom: 16 });
      } else {
        map.setView([searchCenter.lat, searchCenter.lng], 15);
      }
    }

    if (openPopupIdRef.current && selectedMosque?.id === openPopupIdRef.current) {
      const selectedMarker = markerByIdRef.current.get(selectedMosque.id);
      if (selectedMarker) {
        selectedMarker.openPopup();
      }
    }
  }, [
    open,
    searchCenter.lat,
    searchCenter.lng,
    radiusMeters,
    mosques,
    selectedMosque,
    usingGps,
    locationLabel,
    lang,
    formatDistance,
    t,
  ]);

  const handleSelectMosqueCard = (mosque: MosquePlace) => {
    openPopupIdRef.current = mosque.id;
    setSelectedMosque(mosque);
    const map = mapInstanceRef.current;
    if (map) {
      map.flyTo([mosque.latitude, mosque.longitude], Math.max(map.getZoom(), 16), {
        duration: 0.45,
      });
    }
    const marker = markerByIdRef.current.get(mosque.id);
    if (marker) {
      marker.openPopup();
    }
  };

  const fallbackOsmSearchUrl = useMemo(
    () =>
      `https://www.openstreetmap.org/?mlat=${searchCenter.lat}&mlon=${searchCenter.lng}#map=15/${searchCenter.lat}/${searchCenter.lng}`,
    [searchCenter.lat, searchCenter.lng]
  );

  const isAndroidDevice = Capacitor.getPlatform() === "android";

  const deviceMapsUrl = useMemo(() => {
    const baseWord = lang === "en" ? "mosque" : "مسجد";
    const qTerm = textQuery.trim() ? `${baseWord} ${textQuery.trim()}` : baseWord;
    if (isAndroidDevice) {
      return `geo:${searchCenter.lat},${searchCenter.lng}?q=${encodeURIComponent(qTerm)}`;
    }
    return `https://www.google.com/maps/search/${encodeURIComponent(qTerm)}/@${searchCenter.lat},${searchCenter.lng},15z`;
  }, [isAndroidDevice, lang, searchCenter.lat, searchCenter.lng, textQuery]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-[#D6CEBE] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#151A18] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5DEC9] dark:border-[#242C29] bg-white dark:bg-[#111614] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#14532D]/10 dark:bg-[#10B981]/15 flex items-center justify-center text-[#14532D] dark:text-[#34D399]">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-serif-ar text-lg font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                {t("المساجد القريبة", "Nearby Mosques")}
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#A8A29E]">
                {usingGps
                  ? `${locationLabel} • ${t("انقر على الخريطة لتعديل موقعك", "Tap map to adjust")}`
                  : `${locationLabel} • OpenStreetMap`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => requestUserLocation(false)}
              disabled={locating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#14532D]/30 bg-[#14532D]/5 text-[#14532D] dark:border-[#34D399]/30 dark:text-[#6EE7B7] hover:bg-[#14532D]/10 cursor-pointer"
            >
              {locating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5" />
              )}
              {locating
                ? t("جاري التحديد...", "Locating...")
                : t("تحديد موقعي تلقائياً", "Auto-Detect Location")}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={t("إغلاق الخريطة", "Close map")}
              className="p-2 rounded-lg text-[#57534E] hover:bg-[#F3EFE6] dark:hover:bg-[#1B221F] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search & Radius Controls */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchMosques(searchCenter.lat, searchCenter.lng, radiusMeters, textQuery);
          }}
          className="px-5 py-3 border-b border-[#E5DEC9] dark:border-[#242C29] bg-[#FBF9F5] dark:bg-[#0D1110] flex flex-wrap items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className={`w-4 h-4 text-[#78716C] absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                lang === "en" ? "left-3" : "right-3"
              }`}
            />
            <input
              type="search"
              value={textQuery}
              onChange={(e) => setTextQuery(e.target.value)}
              placeholder={t(
                "تصفية باسم المسجد أو الحي (اختياري)...",
                "Filter by mosque name or street (optional)..."
              )}
              className={`w-full py-2 text-xs sm:text-sm rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9] focus:outline-none focus:border-[#14532D] ${
                lang === "en" ? "pl-9 pr-3" : "pr-9 pl-3"
              }`}
            />
          </div>

          <select
            value={radiusMeters}
            onChange={(e) => setRadiusMeters(Number(e.target.value))}
            aria-label={t("نطاق البحث", "Search radius")}
            className="px-3 py-2 text-xs rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] bg-white dark:bg-[#151A18] text-[#1C1917] dark:text-[#F2EFE9]"
          >
            <option value={1000}>{t("نطاق ١ كم", "Within 1 km")}</option>
            <option value={2000}>{t("نطاق ٢ كم", "Within 2 km")}</option>
            <option value={5000}>{t("نطاق ٥ كم", "Within 5 km")}</option>
            <option value={10000}>{t("نطاق ١٠ كم", "Within 10 km")}</option>
          </select>

          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#14532D] text-[#FBF9F5] hover:bg-[#166534] dark:bg-[#10B981] dark:text-[#052E16] disabled:opacity-50 cursor-pointer"
          >
            {loading ? t("جاري البحث...", "Searching...") : t("تحديث البحث", "Search")}
          </button>
        </form>

        {/* Notices: Offline, Permission Denied, Errors */}
        {(isOffline || geoNotice || errorMsg) && (
          <div className="px-5 pt-3 space-y-2">
            {isOffline && (
              <div className="p-3 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-900 dark:text-red-200 flex items-center gap-2">
                <WifiOff className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    "لا يوجد اتصال بالشبكة. يتطلب عرض خرائط OpenStreetMap وجلب المساجد من Overpass API اتصالاً بالإنترنت.",
                    "You are offline. Loading OpenStreetMap tiles and querying Overpass API requires an active internet connection."
                  )}
                </span>
              </div>
            )}

            {geoNotice && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>{geoNotice.text}</span>
                <button
                  type="button"
                  onClick={() => requestUserLocation(false)}
                  className="font-semibold underline cursor-pointer shrink-0"
                >
                  {t("إعادة المحاولة", "Retry GPS")}
                </button>
              </div>
            )}

            {errorMsg && !isOffline && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={() =>
                    void fetchMosques(searchCenter.lat, searchCenter.lng, radiusMeters, textQuery)
                  }
                  className="font-semibold underline cursor-pointer shrink-0"
                >
                  {t("إعادة المحاولة", "Retry")}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Body: Leaflet Interactive Map + Mosque List */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-7 p-4 flex flex-col gap-2">
            <div className="h-[340px] sm:h-[400px] w-full rounded-xl overflow-hidden border border-[#E5DEC9] dark:border-[#242C29] bg-[#EBE6DF] dark:bg-[#111614] relative">
              <div ref={mapContainerRef} className="w-full h-full z-0" />
              {tileWarning && (
                <div className="absolute bottom-2 inset-x-2 z-[400] px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#151A18]/95 border border-amber-300 text-[11px] text-amber-900 dark:text-amber-200 shadow">
                  {t(
                    "تعذر تحميل بعض أجزاء الخريطة من OpenStreetMap؛ تأكد من اتصال الإنترنت.",
                    "Some OpenStreetMap tiles could not load; check your internet connection."
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-start justify-between gap-2 text-[11px] text-[#78716C] dark:text-[#A8A29E] px-1">
              <span>
                {t(
                  "بيانات خرائط مجانية عبر OpenStreetMap و Overpass API",
                  "Free open-source data via OpenStreetMap & Overpass API"
                )}
              </span>
              <div className="flex flex-col items-end gap-1.5">
                <a
                  href={fallbackOsmSearchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#14532D] dark:text-[#6EE7B7] hover:underline"
                >
                  {t("عرض المنطقة في OSM", "Open area in OSM")}
                  <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={deviceMapsUrl}
                  target={isAndroidDevice ? undefined : "_blank"}
                  rel={isAndroidDevice ? undefined : "noopener noreferrer"}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#14532D]/10 text-[#14532D] dark:bg-[#10B981]/15 dark:text-[#6EE7B7] font-semibold hover:bg-[#14532D]/20 transition-colors"
                >
                  <MapPin className="w-3 h-3" />
                  {t("فتح البحث في خرائط الجهاز", "Open search in device Maps")}
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* Ranked Results List */}
          <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-s border-[#E5DEC9] dark:border-[#242C29] flex flex-col max-h-[430px] overflow-y-auto divide-y divide-[#E5DEC9]/70 dark:divide-[#242C29]">
            {loading ? (
              <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-[#57534E]">
                <Loader2 className="w-5 h-5 animate-spin text-[#14532D]" />
                <span>
                  {t(
                    "جاري الاستعلام عن المساجد القريبة عبر خوادم Overpass API...",
                    "Querying nearby mosques via Overpass API mirrors..."
                  )}
                </span>
              </div>
            ) : fetchOutcome === "timeout" || fetchOutcome === "error" || (errorMsg && mosques.length === 0) ? (
              <div className="p-8 text-center space-y-3 text-xs text-[#78716C] dark:text-[#A8A29E]">
                <p className="text-amber-800 dark:text-amber-300 font-medium leading-relaxed">
                  {errorMsg ||
                    (fetchOutcome === "timeout"
                      ? t(
                          "انتهت مهلة الاتصال بخوادم الخرائط بسبب بطء الاستجابة. يرجى إعادة المحاولة.",
                          "Map servers timed out due to slow response. Please retry."
                        )
                      : t(
                          "تعذر الاتصال بخوادم البحث عن المساجد حالياً. يرجى إعادة المحاولة.",
                          "Failed to connect to mosque search servers. Please retry."
                        ))}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      void fetchMosques(searchCenter.lat, searchCenter.lng, radiusMeters, textQuery)
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16] font-semibold cursor-pointer"
                  >
                    {t("إعادة المحاولة", "Retry")}
                  </button>
                  <a
                    href={deviceMapsUrl}
                    target={isAndroidDevice ? undefined : "_blank"}
                    rel={isAndroidDevice ? undefined : "noopener noreferrer"}
                    className="inline-flex items-center gap-1.5 text-[#14532D] dark:text-[#6EE7B7] font-semibold underline"
                  >
                    {t("فتح البحث في خرائط الجهاز", "Open search in device Maps")}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ) : mosques.length === 0 ? (
              <div className="p-8 text-center space-y-3 text-xs text-[#78716C] dark:text-[#A8A29E]">
                <p>
                  {t(
                    "لم يتم العثور على مساجد مسجلة ضمن هذا النطاق. جرب توسيع نطاق البحث إلى ٥ كم أو ١٠ كم.",
                    "No mapped mosques found within this radius. Try expanding the radius to 5 km or 10 km."
                  )}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      void fetchMosques(searchCenter.lat, searchCenter.lng, radiusMeters, textQuery)
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#D6CEBE] dark:border-[#2D3733] text-[#1C1917] dark:text-[#F2EFE9] font-medium hover:bg-[#F3EFE6] dark:hover:bg-[#1B221F] cursor-pointer"
                  >
                    {t("إعادة البحث", "Search Again")}
                  </button>
                  <a
                    href={deviceMapsUrl}
                    target={isAndroidDevice ? undefined : "_blank"}
                    rel={isAndroidDevice ? undefined : "noopener noreferrer"}
                    className="inline-flex items-center gap-1.5 text-[#14532D] dark:text-[#6EE7B7] font-semibold underline"
                  >
                    {t("فتح البحث في خرائط الجهاز", "Open search in device Maps")}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ) : (
              mosques.map((mosque, index) => {
                const isSelected = selectedMosque?.id === mosque.id;
                return (
                  <div
                    key={mosque.id}
                    onClick={() => handleSelectMosqueCard(mosque)}
                    className={`p-4 transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? "bg-[#14532D]/[0.07] dark:bg-[#10B981]/15"
                        : "hover:bg-[#F3EFE6]/60 dark:hover:bg-[#1B221F]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-bold text-[#1C1917] dark:text-[#F2EFE9]">
                          {index + 1}. {mosque.name}
                        </h3>
                        {mosque.address && (
                          <p className="text-xs text-[#57534E] dark:text-[#A8A29E]">
                            {mosque.address}
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] font-mono-nums font-semibold px-2 py-0.5 rounded bg-[#14532D]/10 text-[#14532D] dark:bg-[#10B981]/20 dark:text-[#6EE7B7] shrink-0">
                        {formatDistance(mosque.distanceMeters)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <a
                        href={mosque.directionsUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14532D] text-[#FBF9F5] dark:bg-[#10B981] dark:text-[#052E16] text-xs font-semibold hover:opacity-90"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        {t("الاتجاهات", "Directions")}
                      </a>
                      <a
                        href={mosque.osmUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 text-xs text-[#855E2A] dark:text-[#D4AF37] hover:underline"
                      >
                        OpenStreetMap
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
