#!/usr/bin/env node
/**
 * Quick GoldSrc BSP v30 parser:
 *   - reads entities (spawn points, etc.)
 *   - reads faces -> triangle mesh (vertices + indices)
 *   - reads models[0] world bounds
 *
 * Output: writes cs_mansion.json with entities/spawns and stores raw mesh for
 * later client rendering.
 *
 * Usage: node tools/bsp_parse.cjs <input.bsp> <output.json>
 */

'use strict';
const fs = require('fs');

const inFile = process.argv[2];
const outFile = process.argv[3] || 'cs_mansion.json';

if (!inFile || !fs.existsSync(inFile)) {
  console.error('Usage: node bsp_parse.cjs <input.bsp> [output.json]');
  process.exit(1);
}

const buf = fs.readFileSync(inFile);

// ─── Header ──────────────────────────────────────────────────────────────
const version = buf.readInt32LE(0);
if (version !== 30) {
  console.error('Expected BSP v30 (GoldSrc), got', version);
  process.exit(1);
}

const LUMPS = [
  'ENTITIES', 'PLANES', 'TEXTURES', 'VERTICES', 'VISIBILITY',
  'NODES', 'TEXINFO', 'FACES', 'LIGHTING', 'CLIPNODES',
  'LEAVES', 'MARKSURFACES', 'EDGES', 'SURFEDGES', 'MODELS',
];
const lumps = {};
for (let i = 0; i < 15; i++) {
  const off = buf.readInt32LE(4 + i * 8);
  const len = buf.readInt32LE(4 + i * 8 + 4);
  lumps[LUMPS[i]] = { off, len };
}
console.error('Lumps:');
for (const [name, l] of Object.entries(lumps)) {
  console.error(`  ${name.padEnd(14)} off=${l.off} len=${l.len}`);
}

// ─── Entities (text key/value) ───────────────────────────────────────────
const entitiesText = buf.toString('utf8', lumps.ENTITIES.off, lumps.ENTITIES.off + lumps.ENTITIES.len)
  .replace(/\0/g, '')
  .trim();

const entities = [];
const entityRe = /\{([\s\S]*?)\}/g;
let m;
while ((m = entityRe.exec(entitiesText)) !== null) {
  const entry = {};
  const pairs = m[1].matchAll(/"([^"]*)"\s+"([^"]*)"/g);
  for (const p of pairs) entry[p[1]] = p[2];
  entities.push(entry);
}
console.error('Entities parsed:', entities.length);

// ─── Vertices ────────────────────────────────────────────────────────────
const vertCount = lumps.VERTICES.len / 12;
const verts = new Float32Array(vertCount * 3);
for (let i = 0; i < vertCount; i++) {
  verts[i * 3 + 0] = buf.readFloatLE(lumps.VERTICES.off + i * 12);
  verts[i * 3 + 1] = buf.readFloatLE(lumps.VERTICES.off + i * 12 + 4);
  verts[i * 3 + 2] = buf.readFloatLE(lumps.VERTICES.off + i * 12 + 8);
}

// ─── Edges (each edge = 2 vertex indices) ────────────────────────────────
const edgeCount = lumps.EDGES.len / 4;
const edges = new Uint16Array(edgeCount * 2);
for (let i = 0; i < edgeCount; i++) {
  edges[i * 2 + 0] = buf.readUInt16LE(lumps.EDGES.off + i * 4);
  edges[i * 2 + 1] = buf.readUInt16LE(lumps.EDGES.off + i * 4 + 2);
}

// ─── Surfedges: signed ints, index into edges (negative = reverse) ───────
const surfedgeCount = lumps.SURFEDGES.len / 4;
const surfedges = new Int32Array(surfedgeCount);
for (let i = 0; i < surfedgeCount; i++) {
  surfedges[i] = buf.readInt32LE(lumps.SURFEDGES.off + i * 4);
}

// ─── Texinfo + Textures ──────────────────────────────────────────────────
// texinfo: vec3 s, float sShift, vec3 t, float tShift, int32 textureIdx, int32 flags
// = 40 bytes
const TI_SIZE = 40;
const texinfoCount = lumps.TEXINFO.len / TI_SIZE;
const texinfoToTexIdx = new Int32Array(texinfoCount);
for (let i = 0; i < texinfoCount; i++) {
  texinfoToTexIdx[i] = buf.readInt32LE(lumps.TEXINFO.off + i * TI_SIZE + 32);
}

// Texture lump: int32 numTextures, int32 offsets[numTextures]; then mipmap entries
// Each mip texture: char name[16], uint32 width, uint32 height, ...
const texturesOff = lumps.TEXTURES.off;
const numTextures = buf.readInt32LE(texturesOff);
const texOffsets = new Int32Array(numTextures);
for (let i = 0; i < numTextures; i++) texOffsets[i] = buf.readInt32LE(texturesOff + 4 + i * 4);
const texNames = [];
for (let i = 0; i < numTextures; i++) {
  if (texOffsets[i] < 0) { texNames.push(''); continue; }
  const nameOff = texturesOff + texOffsets[i];
  let name = '';
  for (let j = 0; j < 16; j++) {
    const c = buf[nameOff + j];
    if (c === 0) break;
    name += String.fromCharCode(c);
  }
  texNames.push(name.toLowerCase());
}
console.error('Textures:', numTextures, 'sample:', texNames.slice(0, 5));

// Faces lump revisit: parse texinfo per face -> texture name; compute AABB
const FACE_SIZE = 20;
const faceCount = lumps.FACES.len / FACE_SIZE;
console.error('Vertices:', vertCount, 'Faces:', faceCount);

// Triangulate each face into a list of triangles AND compute per-face AABB
const triangles = [];
const faceBoxes = [];
const SKIP_TEX = new Set(['sky', 'aaatrigger', 'origin', 'clip', 'null', 'hint', 'skip']);
for (let f = 0; f < faceCount; f++) {
  const off = lumps.FACES.off + f * FACE_SIZE;
  const firstSurfedge = buf.readInt32LE(off + 4);
  const numSurfedges = buf.readUInt16LE(off + 8);
  const texinfoIdx = buf.readUInt16LE(off + 10);
  const texIdx = texinfoIdx < texinfoCount ? texinfoToTexIdx[texinfoIdx] : -1;
  const texName = texIdx >= 0 && texIdx < texNames.length ? texNames[texIdx] : '';
  const isCollidable = !SKIP_TEX.has(texName) && !texName.startsWith('!') /* water */;
  if (numSurfedges < 3) continue;

  const faceVerts = [];
  for (let s = 0; s < numSurfedges; s++) {
    const sed = surfedges[firstSurfedge + s];
    const edgeIdx = Math.abs(sed);
    const v0 = edges[edgeIdx * 2];
    const v1 = edges[edgeIdx * 2 + 1];
    faceVerts.push(sed >= 0 ? v0 : v1);
  }
  for (let t = 1; t < faceVerts.length - 1; t++) {
    triangles.push(faceVerts[0], faceVerts[t], faceVerts[t + 1]);
  }

  if (!isCollidable) continue;
  // Compute face AABB in HL coords; convert later
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const vi of faceVerts) {
    const x = verts[vi * 3], y = verts[vi * 3 + 1], z = verts[vi * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  faceBoxes.push({ minX, minY, minZ, maxX, maxY, maxZ, tex: texName });
}
console.error('Triangles:', triangles.length / 3, 'Collidable faces:', faceBoxes.length);

// ─── Models[0] = world; bounds tell us map size ──────────────────────────
// model: float mins[3], float maxs[3], float origin[3], int32 headnode[4],
//        int32 visleafs, int32 firstface, int32 numfaces  -> 64 bytes
const M_SIZE = 64;
const m0Off = lumps.MODELS.off;
const worldMins = [
  buf.readFloatLE(m0Off + 0),
  buf.readFloatLE(m0Off + 4),
  buf.readFloatLE(m0Off + 8),
];
const worldMaxs = [
  buf.readFloatLE(m0Off + 12),
  buf.readFloatLE(m0Off + 16),
  buf.readFloatLE(m0Off + 20),
];
console.error('World bounds:', worldMins, '..', worldMaxs);

// Helper: parse "x y z" text -> tuple in HL coords (X Y Z, Z is up)
function parseOrigin(s) {
  const p = s.split(/\s+/).map(Number);
  return p.length === 3 ? p : null;
}

// Convert HL coords -> Babylon (HL: X=east,Y=north,Z=up; we treat Y=up so swap)
// HL units: 1 inch ≈ 0.025m. Player height (72 HL units) ~= 1.8m at SCALE 1/40.
const SCALE = 1 / 40;
// Compute world center BEFORE setup so we can shift everything to be centered on origin.
const worldCenterHL = [
  (buf.readFloatLE(lumps.MODELS.off + 0)  + buf.readFloatLE(lumps.MODELS.off + 12)) / 2,
  (buf.readFloatLE(lumps.MODELS.off + 4)  + buf.readFloatLE(lumps.MODELS.off + 16)) / 2,
  (buf.readFloatLE(lumps.MODELS.off + 8)  + buf.readFloatLE(lumps.MODELS.off + 20)) / 2,
];
function toGameCoords(hl) {
  // HL (x, y, z=up) -> game (x, y=up, z), shifted so map is centered.
  return [
    (hl[0] - worldCenterHL[0]) * SCALE,
    (hl[2] - worldCenterHL[2]) * SCALE,
    (hl[1] - worldCenterHL[1]) * SCALE,
  ];
}

// Spawn points
// CS 1.6 hostage map (cs_*) uses:
//   info_player_start          = CT  (rescue) -> blue
//   info_player_deathmatch     = T          -> red
const spawns = { blue: [], red: [] };
for (const e of entities) {
  if (!e.classname || !e.origin) continue;
  if (e.classname === 'info_player_start' || e.classname === 'info_player_counterterrorist') {
    const o = parseOrigin(e.origin);
    if (o) spawns.blue.push(toGameCoords(o));
  }
  if (e.classname === 'info_player_deathmatch' || e.classname === 'info_player_terrorist') {
    const o = parseOrigin(e.origin);
    if (o) spawns.red.push(toGameCoords(o));
  }
}
console.error('Spawns blue:', spawns.blue.length, 'red:', spawns.red.length);

// Build the final mesh data: a flat positions array + index array.
// Convert vertices to game coords too.
const positions = new Float32Array(vertCount * 3);
for (let i = 0; i < vertCount; i++) {
  const [x, y, z] = toGameCoords([verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]);
  positions[i * 3 + 0] = x;
  positions[i * 3 + 1] = y;
  positions[i * 3 + 2] = z;
}

// Convert face AABBs (HL coords) to game-coord boxes, dedup near-duplicates.
const triBoxes = [];
const seen = new Set();
for (const fb of faceBoxes) {
  const [minX, minY, minZ] = toGameCoords([fb.minX, fb.minY, fb.minZ]);
  const [maxX, maxY, maxZ] = toGameCoords([fb.maxX, fb.maxY, fb.maxZ]);
  const sizeX = Math.abs(maxX - minX);
  const sizeY = Math.abs(maxY - minY);
  const sizeZ = Math.abs(maxZ - minZ);
  if (Math.max(sizeX, sizeY, sizeZ) < 0.1) continue; // skip tiny

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;

  const PAD = 0.04;
  const sx = Math.max(0.1, sizeX) + PAD * 2;
  const sy = Math.max(0.1, sizeY) + PAD * 2;
  const sz = Math.max(0.1, sizeZ) + PAD * 2;

  // Dedup: snap to 0.1m grid for hash
  const key = `${Math.round(cx * 10)},${Math.round(cy * 10)},${Math.round(cz * 10)},${Math.round(sx * 10)},${Math.round(sy * 10)},${Math.round(sz * 10)}`;
  if (seen.has(key)) continue;
  seen.add(key);

  triBoxes.push({
    type: 'box',
    position: [cx, cy, cz],
    size: [sx, sy, sz],
    invisible: true,
  });
}
console.error('Collision boxes (deduped):', triBoxes.length);

// Output JSON in our map format. Keep boxes empty for now, but include
// raw mesh and spawns. We'll extend the loader to use raw mesh.
const output = {
  name: 'cs_mansion',
  source: 'BSP v30 import',
  theme: {
    ground: [0.50, 0.45, 0.30],
    wall:   [0.72, 0.66, 0.50],
    sky:    [0.55, 0.62, 0.72],
    ambient:[0.65, 0.60, 0.50],
  },
  spawnPoints: spawns,
  pickups: [],
  bounds: {
    min: toGameCoords(worldMins),
    max: toGameCoords(worldMaxs),
  },
  // Raw triangle mesh (positions x3, indices). Client renders this directly.
  mesh: {
    positions: Array.from(positions),
    indices: triangles,
  },
  objects: [
    { type: 'ground', size: [
      Math.ceil((worldMaxs[0] - worldMins[0]) * SCALE),
      Math.ceil((worldMaxs[1] - worldMins[1]) * SCALE),
    ]},
    ...triBoxes,
  ],
};

fs.writeFileSync(outFile, JSON.stringify(output, null, 0));
console.error('Wrote', outFile, 'size:', fs.statSync(outFile).size, 'bytes');
