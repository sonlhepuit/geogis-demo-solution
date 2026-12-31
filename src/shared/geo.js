// Metres between two lon/lat points (equirectangular, fine at city scale).
export function distanceM([lon1, lat1], [lon2, lat2]) {
  const R = 6371008.8;
  const x = ((lon2 - lon1) * Math.PI) / 180 * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const y = ((lat2 - lat1) * Math.PI) / 180;
  return Math.hypot(x, y) * R;
}
