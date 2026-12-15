// Pure circuit-matching helpers with no asset imports, so they also run in
// Node (the replay bake script) as well as in the browser.

export const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export const distanceKm = (lat1, lng1, lat2, lng2) => {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
};

export const centre = (coords) => {
  const lngs = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);
  return [
    (Math.min(...lats) + Math.max(...lats)) / 2,
    (Math.min(...lngs) + Math.max(...lngs)) / 2,
  ];
};

/**
 * Find the track layout for a Jolpica Circuit. Exact name first, then the
 * nearest layout within a few km of the API's coordinates. Names drift
 * between sources ("Losail" vs "Lusail"), coordinates don't. Returns null
 * for circuits the dataset doesn't have yet (e.g. new venues).
 */
export const findCircuit = (geojson, circuit) => {
  if (!geojson || !circuit) return null;
  const byName = geojson.features.find((f) => f.properties.Name === circuit.circuitName);
  if (byName) return byName;

  const lat = Number(circuit.Location.lat);
  const lng = Number(circuit.Location.long);
  let best = null;
  let bestKm = Infinity;
  for (const feature of geojson.features) {
    const [cLat, cLng] = centre(feature.geometry.coordinates);
    const km = distanceKm(lat, lng, cLat, cLng);
    if (km < bestKm) {
      best = feature;
      bestKm = km;
    }
  }
  return bestKm <= 5 ? best : null;
};
