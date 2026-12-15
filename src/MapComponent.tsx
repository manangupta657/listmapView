import "maplibre-gl/dist/maplibre-gl.css";

import { Box, CircularProgress } from "@mui/material";
import { Cluster, Clusters } from "./types";
import maplibregl, { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { MapWrapper } from "./components/MapWrapper";
import Typography from "@mui/material/Typography";

/**
 * Free, keyless vector map: MapLibre GL + OpenFreeMap tiles (OpenStreetMap data).
 * No API key, no billing, works on localhost and in production alike.
 */
const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";

type Props = {
  data: Clusters | null;
  activeCluster: Cluster | null;
  apiInProgress: boolean;
  showOnlyStoppages: boolean;
};

const WeatherComponentStyle = {
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  position: "absolute",
  top: 0,
  left: 0,
  width: "100%",
  height: "100%",
  backgroundColor: "rgba(255, 255, 255, 0.8)",
  zIndex: 1000,
};

export default function MapView({
  data,
  activeCluster,
  apiInProgress,
  showOnlyStoppages,
}: Props) {
  const [map, setMap] = useState<MapLibreMap>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data?.length || !ref.current) return;

    const m = new maplibregl.Map({
      container: ref.current,
      style: MAP_STYLE,
      center: [data[0].lng, data[0].lat],
      zoom: 12,
      attributionControl: { compact: true },
      // north always up, so the vehicle arrow's compass heading stays correct
      dragRotate: false,
      pitchWithRotate: false,
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    // Layers can only be added once the style has loaded
    m.on("load", () => setMap(m));

    return () => {
      setMap(undefined);
      m.remove();
    };
  }, [data]);

  useEffect(() => {
    if (activeCluster && map) {
      map.flyTo({ center: [activeCluster.lng, activeCluster.lat], zoom: 15, duration: 600 });
    }
  }, [activeCluster, map]);

  if (apiInProgress) {
    return (
      <Box sx={WeatherComponentStyle}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <div className="map-container">
      {!data?.length ? (
        <Typography
          sx={{ display: { lg: "none", md: "none" } }}
          className="no-location"
        >
          No locations tracked on this date
        </Typography>
      ) : null}
      <div ref={ref} id="map" />
      {map ? (
        <MapWrapper
          map={map}
          data={data}
          activeCluster={activeCluster}
          showOnlyStoppages={showOnlyStoppages}
        />
      ) : null}
    </div>
  );
}
