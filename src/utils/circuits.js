import geojsonUrl from "../extra/f1-circuits.geojson";
import { centre, toRad } from "./circuit-match.js";

export { findCircuit } from "./circuit-match.js";

// The GeoJSON (~120 KB) is a static asset; fetch it once per session.
let circuitsPromise;
export const loadCircuits = () => {
  circuitsPromise ??= fetch(geojsonUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`Circuit data failed (${res.status})`);
      return res.json();
    })
    .catch((error) => {
      circuitsPromise = undefined; // allow a retry
      throw error;
    });
  return circuitsPromise;
};

/**
 * Project a LineString to an SVG path that fits a `size`-unit square.
 * Equirectangular with cos(lat) scaling is accurate at circuit scale.
 */
export const circuitPath = (feature, size = 100, pad = 6) => {
  const coords = feature.geometry.coordinates;
  const [midLat] = centre(coords);
  const k = Math.cos(toRad(midLat));
  const pts = coords.map(([lng, lat]) => [lng * k, -lat]);

  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX;
  const h = Math.max(...ys) - minY;
  const scale = (size - pad * 2) / Math.max(w, h);
  const offX = (size - w * scale) / 2;
  const offY = (size - h * scale) / 2;

  const proj = pts.map(([x, y]) => [
    +((x - minX) * scale + offX).toFixed(2),
    +((y - minY) * scale + offY).toFixed(2),
  ]);
  const d = `M${proj.map((p) => p.join(",")).join("L")}`;
  return { d, start: proj[0] };
};

export const circuitLengthKm = (feature) =>
  feature?.properties?.length ? (feature.properties.length / 1000).toFixed(3) : null;
