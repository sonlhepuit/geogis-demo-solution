// Loads open terrain tiles (AWS Terrain Tiles, Terrarium encoding) for a bbox into one grid.
export const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const lonToX = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const latToY = (lat, z) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;

export async function loadDEM(bbox, z = 14) {
  const tx0 = Math.floor(lonToX(bbox[0], z));
  const tx1 = Math.floor(lonToX(bbox[2], z));
  const ty0 = Math.floor(latToY(bbox[3], z));
  const ty1 = Math.floor(latToY(bbox[1], z));
  const cols = tx1 - tx0 + 1;
  const rows = ty1 - ty0 + 1;
  const W = cols * 256;
  const H = rows * 256;
  const grid = new Float32Array(W * H);
  const jobs = [];
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      jobs.push(
        (async () => {
          const url = DEM_URL.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
          const blob = await (await fetch(url)).blob();
          const bmp = await createImageBitmap(blob);
          const c = new OffscreenCanvas(256, 256);
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(bmp, 0, 0);
          const px = g.getImageData(0, 0, 256, 256).data;
          const ox = (tx - tx0) * 256;
          const oy = (ty - ty0) * 256;
          for (let y = 0; y < 256; y++)
            for (let x = 0; x < 256; x++) {
              const i = (y * 256 + x) * 4;
              grid[(oy + y) * W + ox + x] = px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;
            }
        })(),
      );
    }
  }
  await Promise.all(jobs);
  const at = (lon, lat) => {
    const fx = (lonToX(lon, z) - tx0) * 256 - 0.5;
    const fy = (latToY(lat, z) - ty0) * 256 - 0.5;
    const x0 = Math.max(0, Math.min(W - 2, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(H - 2, Math.floor(fy)));
    const dx = Math.min(1, Math.max(0, fx - x0));
    const dy = Math.min(1, Math.max(0, fy - y0));
    const v = (x, y) => grid[y * W + x];
    return v(x0, y0) * (1 - dx) * (1 - dy) + v(x0 + 1, y0) * dx * (1 - dy) + v(x0, y0 + 1) * (1 - dx) * dy + v(x0 + 1, y0 + 1) * dx * dy;
  };
  return { at, z };
}

// Sorted sample of elevations, used to turn "how much is flooded" into a water level.
export function quantiles(values) {
  const s = Float32Array.from(values).sort();
  return (q) => s[Math.max(0, Math.min(s.length - 1, Math.floor(q * (s.length - 1))))];
}
