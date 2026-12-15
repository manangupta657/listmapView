import { Track, distance, withHopGeometry } from "./playback";

/**
 * Fit to road: snap the day's track onto real roads with the OSRM `match`
 * service (map-matching), on the same self-hosted OSRM server the backend
 * uses for KM Actual. Free — no Google APIs.
 *
 * Calls go to `/osrm` on our own origin: the Vite dev server (vite.config.ts) and
 * Netlify (netlify.toml) forward them to http://139.59.64.241:5000, so the browser
 * never talks to the plain-HTTP IP directly. VITE_OSRM_URL overrides this.
 */
const OSRM_URL = ((import.meta.env.VITE_OSRM_URL as string | undefined) ?? "/osrm").replace(/\/+$/, "");

/** OSRM's default limit for coordinates in one match request */
const MAX_COORDS = 100;
/** how far (m) a reading may be from the road it is snapped to */
const SNAP_RADIUS_M = 50;

type LatLng = { lat: number; lng: number };

export function roadFitAvailable() {
  return !(window.location.protocol === "https:" && OSRM_URL.startsWith("http:"));
}

/**
 * A matched road path far longer than the straight hop means the reading was
 * snapped onto the wrong road (or a road missing from the map) — keep that hop straight.
 */
function isPlausible(roadM: number, straightM: number) {
  return !(roadM > straightM * 2.5 && roadM - straightM > 2000);
}

type OsrmLeg = { distance: number; steps: { geometry: { coordinates: [number, number][] } }[] };
type OsrmMatch = {
  code: string;
  matchings?: { legs: OsrmLeg[] }[];
  tracepoints?: ({ matchings_index: number; waypoint_index: number } | null)[];
};

/** Road path for every hop of `points` (null = keep straight) */
async function matchChunk(points: (LatLng & { t: number })[], signal?: AbortSignal) {
  const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
  const timestamps = points.map((p) => p.t).join(";");
  const radiuses = points.map(() => SNAP_RADIUS_M).join(";");
  const url =
    `${OSRM_URL}/match/v1/driving/${coords}?timestamps=${timestamps}&radiuses=${radiuses}` +
    `&steps=true&geometries=geojson&overview=false&gaps=ignore&tidy=false`;

  const hops: (LatLng[] | null)[] = points.slice(1).map(() => null);
  const res = await fetch(url, { signal });
  if (!res.ok) return hops;
  const json: OsrmMatch = await res.json();
  if (json.code !== "Ok" || !json.matchings || !json.tracepoints) return hops;

  for (let i = 0; i < hops.length; i++) {
    const a = json.tracepoints[i];
    const b = json.tracepoints[i + 1];
    // both readings matched, onto the same matching, as consecutive waypoints
    if (!a || !b || a.matchings_index !== b.matchings_index || b.waypoint_index !== a.waypoint_index + 1) continue;
    const leg = json.matchings[a.matchings_index]?.legs[a.waypoint_index];
    if (!leg) continue;
    const path = leg.steps.flatMap((s) => s.geometry.coordinates).map(([lng, lat]) => ({ lat, lng }));
    if (path.length >= 2 && isPlausible(leg.distance, distance(points[i], points[i + 1]))) hops[i] = path;
  }
  return hops;
}

const cache = new Map<string, Track>();

/** The same track, with every drive following the roads; null if routing isn't reachable */
export async function fitTrackToRoad(track: Track, signal?: AbortSignal): Promise<Track | null> {
  const pts = track.points;
  if (pts.length < 2 || !roadFitAvailable()) return null;

  const key = pts.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(";");
  const cached = cache.get(key);
  if (cached) return cached;

  // OSRM needs increasing timestamps (seconds): the time each reading was left
  let last = 0;
  const timed = pts.map((p) => {
    let t = Math.round(((p.departAt ?? p.arriveAt) ?? 0) / 1000);
    if (t <= last) t = last + 1;
    last = t;
    return { lat: p.lat, lng: p.lng, t };
  });

  const hops: (LatLng[] | null)[] = [];
  // consecutive chunks share their boundary point so every hop is covered once
  for (let start = 0; start < timed.length - 1; start += MAX_COORDS - 1) {
    hops.push(...(await matchChunk(timed.slice(start, start + MAX_COORDS), signal)));
  }

  const fitted = withHopGeometry(track, hops);
  cache.set(key, fitted);
  return fitted;
}
