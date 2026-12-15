import { ReactNode, useEffect, useRef } from "react";
import { Root, createRoot } from "react-dom/client";
import maplibregl, { Map as MapLibreMap } from "maplibre-gl";

interface CustomMarkerProps {
    map: MapLibreMap;
    position: { lat: number; lng: number };
    children: ReactNode;
    onClick?: (() => void) | null;
    /** stacking order among markers (higher = on top) */
    zIndex?: number;
}

/** A MapLibre marker whose content is rendered by React (centred on its position) */
export function CustomMarker({ map, position, children, onClick, zIndex }: CustomMarkerProps) {
    const rootRef = useRef<Root | null>(null);
    const markerRef = useRef<maplibregl.Marker | null>(null);

    useEffect(() => {
        const el = document.createElement("div");
        const root = createRoot(el);
        const marker = new maplibregl.Marker({ element: el, anchor: "center" })
            .setLngLat([position.lng, position.lat])
            .addTo(map);
        rootRef.current = root;
        markerRef.current = marker;

        return () => {
            marker.remove();
            rootRef.current = null;
            markerRef.current = null;
            // unmount after React finishes the current render
            setTimeout(() => root.unmount());
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map]);

    useEffect(() => {
        markerRef.current?.setLngLat([position.lng, position.lat]);
    }, [position.lat, position.lng]);

    useEffect(() => {
        rootRef.current?.render(children);
    }, [children]);

    useEffect(() => {
        const el = markerRef.current?.getElement();
        if (el && zIndex !== undefined) el.style.zIndex = String(zIndex);
    }, [zIndex]);

    useEffect(() => {
        const el = markerRef.current?.getElement();
        if (!el || !onClick) return;
        el.addEventListener("click", onClick);
        return () => el.removeEventListener("click", onClick);
    }, [onClick]);

    return null;
}
