import { Box, IconButton, Slider, Tooltip, Typography } from "@mui/material";
import {
  MyLocationRounded,
  PauseRounded,
  PlaceRounded,
  PlayArrowRounded,
  ReplayRounded,
  StopRounded,
} from "@mui/icons-material";
import { Track, formatKm, formatMinutes, minutesBetween, sampleTrack } from "../utils/playback";
import maplibregl, { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { usePlayback, usePlaybackProgress } from "../playback/PlaybackContext";

import dayjs from "dayjs";

const FOLLOW_ZOOM = 16;
export const ROUTE_COLOR = "#234C87";
const ROUTE_DONE_COLOR = "#2F5FA6";
const ROUTE_DONE_EDGE = "#14213D";
const ROUTE_BG_COLOR = "#A9B3C1";

// MapLibre source / layer ids
const SRC_ROUTE = "playback-route";
const SRC_DONE = "playback-done";
const LAYERS = ["playback-route-line", "playback-route-arrows", "playback-done-edge", "playback-done-line"];

type LngLat = [number, number];
const lineOf = (coords: LngLat[]): GeoJSON.Feature<GeoJSON.LineString> => ({
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: coords },
});

/** White chevron pointing right (east); the symbol layer rotates it along the line */
function chevronImage(size = 24) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = size / 8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(size * 0.38, size * 0.25);
  ctx.lineTo(size * 0.63, size * 0.5);
  ctx.lineTo(size * 0.38, size * 0.75);
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}
const ARROW_IMAGE = "playback-chevron";

function createVehicleElement() {
  const root = document.createElement("div");
  root.className = "nav-vehicle";
  root.innerHTML = `
    <span class="nav-pulse"></span>
    <div class="nav-arrow">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path fill="#fff" d="M12 2 4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/>
      </svg>
    </div>`;
  return root;
}

function fitTrack(map: MapLibreMap, track: Track) {
  if (!track.points.length) return;
  const bounds = new maplibregl.LngLatBounds();
  track.points.forEach((p) => bounds.extend([p.lng, p.lat]));
  map.fitBounds(bounds, { padding: { top: 80, left: 40, right: 40, bottom: 220 }, maxZoom: 16, duration: 600 });
}

const fmtTime = (ms: number | null) => (ms ? dayjs(ms).format("hh:mm a") : "--:--");

/** Map layers (route, travelled line, vehicle) + floating player UI */
export function RoutePlayback({ map }: { map: MapLibreMap }) {
  const {
    track,
    status,
    speed,
    follow,
    arrivedAt,
    atStop,
    play,
    pause,
    stop,
    seek,
    cycleSpeed,
    setFollow,
  } = usePlayback();
  const progress = usePlaybackProgress();

  const vehicleRef = useRef<maplibregl.Marker | null>(null);
  const arrowRef = useRef<HTMLElement | null>(null);
  const angleRef = useRef(0);
  const followRef = useRef(follow);
  followRef.current = follow;
  const statusRef = useRef(status);
  statusRef.current = status;

  const hasRoute = track.points.length >= 2;

  // ---- map objects -------------------------------------------------------
  useEffect(() => {
    if (!hasRoute) return;

    const coords: LngLat[] = track.points.map((p) => [p.lng, p.lat]);
    map.addSource(SRC_ROUTE, { type: "geojson", data: lineOf(coords) });
    map.addSource(SRC_DONE, { type: "geojson", data: lineOf([]) });

    const round = { "line-cap": "round", "line-join": "round" } as const;
    map.addLayer({ id: LAYERS[0], type: "line", source: SRC_ROUTE, layout: round, paint: { "line-color": ROUTE_BG_COLOR, "line-width": 6, "line-opacity": 0.95 } });
    // direction chevrons along the route
    if (!map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, chevronImage(), { pixelRatio: 2 });
    map.addLayer({
      id: LAYERS[1],
      type: "symbol",
      source: SRC_ROUTE,
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 90,
        "icon-image": ARROW_IMAGE,
        "icon-rotation-alignment": "map",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    });
    map.addLayer({ id: LAYERS[2], type: "line", source: SRC_DONE, layout: round, paint: { "line-color": ROUTE_DONE_EDGE, "line-width": 9 } });
    map.addLayer({ id: LAYERS[3], type: "line", source: SRC_DONE, layout: round, paint: { "line-color": ROUTE_DONE_COLOR, "line-width": 5 } });

    const el = createVehicleElement();
    el.style.zIndex = "10";
    const vehicle = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat(coords[0])
      .addTo(map);

    vehicleRef.current = vehicle;
    arrowRef.current = el.querySelector(".nav-arrow");
    angleRef.current = 0;

    // Show the whole day when it loads, unless a replay is running
    if (statusRef.current === "stopped") fitTrack(map, track);

    // Dragging the map means the user wants to look around — stop following.
    const onDrag = () => setFollow(false);
    map.on("dragstart", onDrag);

    return () => {
      map.off("dragstart", onDrag);
      vehicle.remove();
      vehicleRef.current = null;
      arrowRef.current = null;
      // the map may already be gone (new day / unmount)
      if (map.getStyle()) {
        LAYERS.forEach((id) => map.getLayer(id) && map.removeLayer(id));
        [SRC_ROUTE, SRC_DONE].forEach((id) => map.getSource(id) && map.removeSource(id));
      }
    };
  }, [map, track, hasRoute, setFollow]);

  /** Move the vehicle + travelled line to `dist` metres along the track */
  const renderAt = useCallback(
    (dist: number, pan: boolean, clear: boolean) => {
      const sample = sampleTrack(track, dist);
      const vehicle = vehicleRef.current;
      const done = map.getSource(SRC_DONE) as GeoJSONSource | undefined;
      if (!sample || !vehicle || !done) return;

      const here: LngLat = [sample.lng, sample.lat];
      vehicle.setLngLat(here);

      if (arrowRef.current) {
        // Rotate the shortest way round so the arrow never spins 350°
        const target = dist > 0 ? sample.heading : 0;
        const delta = ((target - angleRef.current + 540) % 360) - 180;
        angleRef.current += delta;
        arrowRef.current.style.transform = `rotate(${angleRef.current}deg)`;
      }

      // Travelled path = points[0..segIndex] + current position
      const path: LngLat[] = clear
        ? []
        : [...track.points.slice(0, sample.segIndex + 1).map((p) => [p.lng, p.lat] as LngLat), here];
      done.setData(lineOf(path));

      if (pan) map.jumpTo({ center: here });
    },
    [map, track],
  );

  // Draw on every progress tick (and after the layers are rebuilt)
  useEffect(() => {
    renderAt(progress, follow && status !== "stopped", status === "stopped");
  }, [progress, status, follow, renderAt]);

  // Camera reacts to status changes
  const prevStatus = useRef(status);
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = status;
    if (!hasRoute) return;
    if (status === "playing" && (prev === "stopped" || prev === "ended") && followRef.current) {
      const s = sampleTrack(track, progress);
      if (s) map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), FOLLOW_ZOOM), duration: 500 });
    }
    if (status === "stopped" && prev !== "stopped") fitTrack(map, track);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const toggleFollow = () => {
    const next = !follow;
    setFollow(next);
    if (next) {
      const s = sampleTrack(track, progress);
      if (s) map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), FOLLOW_ZOOM), duration: 500 });
    }
  };

  // ---- view --------------------------------------------------------------
  const sample = useMemo(() => sampleTrack(track, progress), [track, progress]);
  const marks = useMemo(() => track.stops.map((s) => ({ value: s.dist })), [track]);

  if (!hasRoute) return null;

  const first = track.points[0];
  const lastPoint = track.points[track.points.length - 1];
  const isPlaying = status === "playing";
  const nextStop = track.stops.find((s) => s.dist > progress + 0.5);
  const lastStop = track.stops[track.stops.length - 1];
  const clock =
    status === "stopped"
      ? first.arriveAt
      : arrivedAt
        ? arrivedAt.arriveAt
        : atStop !== null
          ? track.stops.find((s) => s.point.stopIndex === atStop)?.point.arriveAt ?? null
          : sample?.time ?? null;

  let statusText: string;
  if (status === "stopped") {
    statusText = `Ready to replay the day · ${track.stops.length} stops · ${formatKm(track.total)}`;
  } else if (status === "ended") {
    statusText = `Replay finished${lastStop ? ` · last seen at ${lastStop.point.address}` : ""}`;
  } else if (atStop !== null) {
    const s = track.stops.find((x) => x.point.stopIndex === atStop);
    statusText = `At stop ${atStop} · ${s?.point.address ?? ""}`;
  } else if (nextStop) {
    statusText = `En route to stop ${nextStop.point.stopIndex} · ${nextStop.point.address}`;
  } else {
    statusText = sample?.lastPoint.address || "On the move";
  }
  const showNext = status !== "stopped" && status !== "ended" && atStop === null && !!nextStop;

  return (
    <>
      <div className="map-legend" aria-hidden="true">
        <span><i className="legend-line done" />Travelled</span>
        <span><i className="legend-line" />Rest of day</span>
        <span><i className="legend-stop" />Stop</span>
      </div>

      <Tooltip title={follow ? "Following vehicle — drag the map to look around" : "Follow vehicle"} placement="left">
        <IconButton
          onClick={toggleFollow}
          aria-label="Follow vehicle"
          aria-pressed={follow}
          className={`map-follow-btn ${follow ? "on" : ""}`}
        >
          <MyLocationRounded />
        </IconButton>
      </Tooltip>

      <section className="playback-panel" aria-label="Route playback">
        {arrivedAt ? (
          <div className="playback-arrival">
            <span className="playback-arrival-badge">{arrivedAt.stopIndex}</span>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <div className="playback-eyebrow">Arrived at stop {arrivedAt.stopIndex}</div>
              <Typography variant="body1" noWrap fontWeight={600}>
                {arrivedAt.address}
              </Typography>
            </Box>
            {arrivedAt.startTime && arrivedAt.endTime ? (
              <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                <Typography variant="body2" fontWeight={600}>
                  {formatMinutes(minutesBetween(arrivedAt.startTime, arrivedAt.endTime))}
                </Typography>
                <Typography variant="caption" color="text.secondary" className="tabular">
                  {dayjs(arrivedAt.startTime).format("hh:mm a")} – {dayjs(arrivedAt.endTime).format("hh:mm a")}
                </Typography>
              </Box>
            ) : null}
          </div>
        ) : (
          <div className="playback-now">
            <PlaceRounded fontSize="small" sx={{ color: ROUTE_COLOR, flexShrink: 0 }} />
            <Typography variant="body1" noWrap fontWeight={600} sx={{ minWidth: 0, flex: 1 }}>
              {statusText}
            </Typography>
            {showNext && nextStop ? (
              <span className="playback-chip">{formatKm(nextStop.dist - progress)} to go</span>
            ) : null}
          </div>
        )}

        <Slider
          size="small"
          min={0}
          max={track.total}
          step={track.total / 1000 || 1}
          value={progress}
          marks={marks}
          onChange={(_, v) => seek(v as number)}
          valueLabelDisplay="auto"
          valueLabelFormat={(v) => fmtTime(sampleTrack(track, v)?.time ?? null)}
          aria-label="Playback position"
          getAriaValueText={(v) => fmtTime(sampleTrack(track, v)?.time ?? null)}
          className="playback-slider"
        />

        <div className="playback-controls">
          <div className="playback-meta">
            <span className="playback-clock tabular">{fmtTime(clock)}</span>
            <Typography variant="caption" color="text.secondary" className="tabular">
              {formatKm(progress)} of {formatKm(track.total)}
            </Typography>
          </div>

          <div className="playback-buttons">
            <Tooltip title="Stop">
              <span>
                <IconButton
                  onClick={stop}
                  disabled={status === "stopped"}
                  aria-label="Stop and reset"
                  className="playback-stop-btn"
                >
                  <StopRounded />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={isPlaying ? "Pause (Space)" : status === "ended" ? "Replay" : "Play (Space)"}>
              <IconButton
                onClick={isPlaying ? pause : play}
                aria-label={isPlaying ? "Pause" : status === "ended" ? "Replay from start" : "Play"}
                className="playback-main-btn"
              >
                {isPlaying ? (
                  <PauseRounded fontSize="large" />
                ) : status === "ended" ? (
                  <ReplayRounded fontSize="large" />
                ) : (
                  <PlayArrowRounded fontSize="large" />
                )}
              </IconButton>
            </Tooltip>
            <Tooltip title="Playback speed">
              <button type="button" className="playback-speed" onClick={cycleSpeed} aria-label={`Playback speed ${speed}×`}>
                {speed}×
              </button>
            </Tooltip>
          </div>

          <div className="playback-meta playback-meta-end">
            <Typography variant="caption" color="text.secondary" noWrap className="tabular">
              {fmtTime(first.arriveAt)} – {fmtTime(lastPoint.departAt ?? lastPoint.arriveAt)}
            </Typography>
          </div>
        </div>
      </section>
    </>
  );
}
