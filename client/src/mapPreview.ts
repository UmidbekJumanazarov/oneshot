/**
 * Top-down 2D preview rendering for a map. Used in the create-room
 * picker so users can see each map's layout without per-map screenshots.
 *
 * Source of truth is the same MapData JSON the server sends — boxes,
 * spawns, pickups. We project everything into the XZ plane (top-down).
 */
import type { MapData } from 'shared';

export interface PreviewOptions {
  /** Background fill colour. */
  bg?: string;
  /** Wall / generic-box fill colour. */
  wall?: string;
  /** Wall outline colour. */
  wallStroke?: string;
  /** Blue-team spawn colour (dot). */
  blueSpawn?: string;
  /** Red-team spawn colour (dot). */
  redSpawn?: string;
  /** Health pickup colour. */
  health?: string;
  /** Mega health pickup colour. */
  mega?: string;
  /** Padding around content (in canvas pixels). */
  padding?: number;
}

const DEFAULTS: Required<PreviewOptions> = {
  bg:        '#0a0c10',
  wall:      'rgba(195, 244, 0, 0.18)',
  wallStroke:'rgba(195, 244, 0, 0.55)',
  blueSpawn: '#3a8eff',
  redSpawn:  '#ff571a',
  health:    '#5acb6e',
  mega:      '#9d5cff',
  padding:   8,
};

/**
 * Renders a top-down preview of `mapData` into `canvas`. Resizes the
 * drawing surface to the canvas's CSS dimensions, computes a scale that
 * fits all geometry, and paints walls + spawns + pickups.
 *
 * Canvas is cleared every call, so safe to re-invoke when data changes.
 */
export function drawMapPreview(
  canvas: HTMLCanvasElement,
  mapData: MapData,
  opts: PreviewOptions = {},
): void {
  const o = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Match drawing buffer to displayed pixel size (DPR-aware).
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  if (canvas.width !== cssW * dpr) canvas.width = cssW * dpr;
  if (canvas.height !== cssH * dpr) canvas.height = cssH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Clear with bg colour (rounded corners come from CSS, not here).
  ctx.fillStyle = o.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  // Compute world bounds from box objects (XZ plane).
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const boxes: { x: number; z: number; w: number; d: number }[] = [];
  for (const obj of mapData.objects ?? []) {
    if (obj.type !== 'box' || !obj.position || !obj.size) continue;
    const [px, , pz] = obj.position;
    const [sx, , sz] = obj.size;
    const x = px - sx / 2, z = pz - sz / 2;
    boxes.push({ x, z, w: sx, d: sz });
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x + sx > maxX) maxX = x + sx;
    if (z + sz > maxZ) maxZ = z + sz;
  }

  // Include spawns + pickups in bounds so they don't fall outside the frame.
  const blueSpawns = mapData.spawnPoints?.blue ?? [];
  const redSpawns = mapData.spawnPoints?.red ?? [];
  for (const sp of [...blueSpawns, ...redSpawns]) {
    const x = sp[0], z = sp[2];
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }
  for (const pu of mapData.pickups ?? []) {
    const [x, , z] = pu.pos;
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }

  // No geometry — nothing to draw.
  if (!isFinite(minX)) return;

  const worldW = maxX - minX || 1;
  const worldD = maxZ - minZ || 1;
  const drawW = cssW - o.padding * 2;
  const drawH = cssH - o.padding * 2;
  const scale = Math.min(drawW / worldW, drawH / worldD);
  // Centre the drawing.
  const offX = o.padding + (drawW - worldW * scale) / 2;
  const offY = o.padding + (drawH - worldD * scale) / 2;

  /** World-space (X, Z) → canvas-space (x, y). Z+ goes up in 3D, but
   *  in a top-down map we want Z+ to display "down" so the preview
   *  matches the player's natural birds-eye view (north-on-top).
   *  Flip Z so larger Z renders lower in canvas. */
  const wx = (x: number) => offX + (x - minX) * scale;
  const wz = (z: number) => offY + (maxZ - z) * scale;

  // Walls / generic boxes.
  ctx.fillStyle = o.wall;
  ctx.strokeStyle = o.wallStroke;
  ctx.lineWidth = 1;
  for (const b of boxes) {
    const x = wx(b.x);
    const y = wz(b.z + b.d); // top-left in canvas needs higher Z
    const w = b.w * scale;
    const h = b.d * scale;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  // Spawn points (blue + red).
  ctx.fillStyle = o.blueSpawn;
  for (const sp of blueSpawns) {
    const cx = wx(sp[0]), cy = wz(sp[2]);
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = o.redSpawn;
  for (const sp of redSpawns) {
    const cx = wx(sp[0]), cy = wz(sp[2]);
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Pickups.
  for (const pu of mapData.pickups ?? []) {
    const [x, , z] = pu.pos;
    const cx = wx(x), cy = wz(z);
    ctx.fillStyle = pu.type === 'mega' ? o.mega : o.health;
    ctx.fillRect(cx - 2.5, cy - 2.5, 5, 5);
  }
}
