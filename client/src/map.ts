import {
  Scene, MeshBuilder, StandardMaterial, Color3, Color4, Vector3, Vector4, Mesh,
  GlowLayer, Observer, AbstractMesh, DynamicTexture, Texture, VertexData,
} from '@babylonjs/core';
import { loadBoxes, AABB, MapData } from 'shared';

const mapMeshes: AbstractMesh[] = [];

export function getMapMeshes(): AbstractMesh[] { return mapMeshes; }
const mapObservers: Observer<Scene>[] = [];
let glowLayer: GlowLayer | null = null;
export function getGlowLayer(): GlowLayer | null { return glowLayer; }
export let currentMapBoxes: AABB[] = [];
export const pickupMeshes = new Map<string, Mesh>();

export async function loadMap(scene: Scene, mapName: string): Promise<void> {
  // Clear previous map
  for (const m of mapMeshes) m.dispose();
  mapMeshes.length = 0;

  // Remove old observers
  for (const obs of mapObservers) {
    scene.onBeforeRenderObservable.remove(obs);
  }
  mapObservers.length = 0;

  // Fetch map JSON
  const res = await fetch(`/maps/${mapName}.json`);
  const mapData = await res.json() as MapData;

  currentMapBoxes = loadBoxes(mapData);
  buildMap(scene, mapData);
}

function buildMap(scene: Scene, mapData: MapData): void {
  const theme = mapData.theme || {};
  const groundColor = theme.ground ? new Color3(theme.ground[0], theme.ground[1], theme.ground[2]) : new Color3(0.3, 0.3, 0.3);
  const wallColor = theme.wall ? new Color3(theme.wall[0], theme.wall[1], theme.wall[2]) : new Color3(0.6, 0.5, 0.4);
  const skyColor = theme.sky ? new Color3(theme.sky[0], theme.sky[1], theme.sky[2]) : new Color3(0.5, 0.6, 0.7);

  scene.clearColor = new Color4(skyColor.r, skyColor.g, skyColor.b, 1);
  // Very light fog (was 0.015 - too dense, hid players at distance)
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.85, 0.88, 0.92); // light hazy blue
  scene.fogDensity = 0.003;

  // Ensure GlowLayer exists (created once per scene)
  if (!glowLayer) {
    glowLayer = new GlowLayer('glow', scene);
    glowLayer.intensity = 0.15;
  }

  // Ground
  const groundObj = mapData.objects.find(o => o.type === 'ground');
  const groundSize = groundObj?.size || [40, 40];
  const ground = MeshBuilder.CreateGround('ground', { width: groundSize[0], height: groundSize[1] }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  // Kenney Retro Fantasy - stone floor tiles
  const groundTex = new Texture('/textures/kenney/floor_stone_pattern.png', scene);
  groundTex.uScale = groundSize[0] / 2;
  groundTex.vScale = groundSize[1] / 2;
  groundTex.anisotropicFilteringLevel = 16;
  groundMat.diffuseTexture = groundTex;
  groundMat.specularColor = new Color3(0, 0, 0);
  ground.material = groundMat;
  mapMeshes.push(ground);

  // Boxes — low-poly style: flat shading + per-box color variation
  const boxObjects = mapData.objects.filter(o => o.type === 'box' && o.position && o.size);
  if (boxObjects.length > 0) {
    // ─── Kenney Retro Fantasy textures ───

    // CRATE materials - wood + timber variants
    const crateWoodTex = new Texture('/textures/kenney/timber_square_planks.png', scene);
    crateWoodTex.anisotropicFilteringLevel = 16;
    const crateMilMat = new StandardMaterial('crateMilMat', scene);
    crateMilMat.diffuseTexture = crateWoodTex;
    crateMilMat.specularColor = new Color3(0.05, 0.05, 0.05);

    const crateWoodTex2 = new Texture('/textures/kenney/timber_square_planks_boarded.png', scene);
    crateWoodTex2.anisotropicFilteringLevel = 16;
    const crateMilMat2 = new StandardMaterial('crateMilMat2', scene);
    crateMilMat2.diffuseTexture = crateWoodTex2;
    crateMilMat2.specularColor = new Color3(0.05, 0.05, 0.05);

    const crateWoodTex3 = new Texture('/textures/kenney/floor_wood_planks.png', scene);
    crateWoodTex3.anisotropicFilteringLevel = 16;
    const crateWoodMat = new StandardMaterial('crateWoodMat', scene);
    crateWoodMat.diffuseTexture = crateWoodTex3;
    crateWoodMat.specularColor = new Color3(0.05, 0.05, 0.05);

    // WALL materials - 3 variants of Kenney stone/brick.
    // Tiling is done per-box via faceUV, so material uScale stays 1 + WRAP mode.
    const wallTexA = new Texture('/textures/kenney/wall_brick_stone_center.png', scene);
    wallTexA.wrapU = Texture.WRAP_ADDRESSMODE; wallTexA.wrapV = Texture.WRAP_ADDRESSMODE;
    wallTexA.anisotropicFilteringLevel = 16;
    const wallMatA = new StandardMaterial('wallMatA', scene);
    wallMatA.diffuseTexture = wallTexA;
    wallMatA.specularColor = new Color3(0.02, 0.02, 0.02);

    const wallTexB = new Texture('/textures/kenney/wall_stone.png', scene);
    wallTexB.wrapU = Texture.WRAP_ADDRESSMODE; wallTexB.wrapV = Texture.WRAP_ADDRESSMODE;
    wallTexB.anisotropicFilteringLevel = 16;
    const wallMatB = new StandardMaterial('wallMatB', scene);
    wallMatB.diffuseTexture = wallTexB;
    wallMatB.specularColor = new Color3(0.02, 0.02, 0.02);

    const wallTexC = new Texture('/textures/kenney/wall_rock.png', scene);
    wallTexC.wrapU = Texture.WRAP_ADDRESSMODE; wallTexC.wrapV = Texture.WRAP_ADDRESSMODE;
    wallTexC.anisotropicFilteringLevel = 16;
    const wallMatC = new StandardMaterial('wallMatC', scene);
    wallMatC.diffuseTexture = wallTexC;
    wallMatC.specularColor = new Color3(0.02, 0.02, 0.02);

    const wallMats = [wallMatA, wallMatB, wallMatC];
    // Crate variants: timber planks dominant, some boarded + wood
    const crateMats = [crateMilMat, crateMilMat2, crateMilMat, crateMilMat2, crateWoodMat, crateWoodMat];

    for (let bi = 0; bi < boxObjects.length; bi++) {
      const obj = boxObjects[bi];
      // Boxes with the invisible flag are server-collision only - don't render them.
      if ((obj as any).invisible) continue;
      const sx = obj.size![0], sy = obj.size![1], sz = obj.size![2];

      const isWall = Math.max(sx, sy, sz) >= 4;
      const hash = Math.abs(Math.floor(obj.position![0] * 7 + obj.position![2] * 13));

      // Tile texture by baking per-face UV ranges into the box geometry
      // (~1 tile per TILE world units). Single shared material - no clones,
      // so no extra GPU textures = no lag.
      const TILE = 2.5;
      const tu = (d: number) => Math.max(1, Math.round(d / TILE));
      // Babylon box face order: 0:+Z 1:-Z 2:+X 3:-X 4:+Y 5:-Y
      const faceUV = [
        new Vector4(0, 0, tu(sx), tu(sy)), // front (Z): w=sx h=sy
        new Vector4(0, 0, tu(sx), tu(sy)), // back
        new Vector4(0, 0, tu(sz), tu(sy)), // right (X): w=sz h=sy
        new Vector4(0, 0, tu(sz), tu(sy)), // left
        new Vector4(0, 0, tu(sx), tu(sz)), // top (Y): w=sx d=sz
        new Vector4(0, 0, tu(sx), tu(sz)), // bottom
      ];
      const box = MeshBuilder.CreateBox(`box_${obj.position!.join('_')}`, { size: 1, faceUV, wrap: true, updatable: false }, scene);
      box.position = new Vector3(obj.position![0], obj.position![1], obj.position![2]);
      box.scaling = new Vector3(sx, sy, sz);

      box.material = isWall ? wallMats[hash % 3] : crateMats[hash % 6];
      box.freezeWorldMatrix();
      box.isPickable = false;
      mapMeshes.push(box);
    }
    for (const m of [wallMatA, wallMatB, wallMatC, crateMilMat, crateMilMat2, crateWoodMat]) m.freeze();
  }

  // BSP-imported maps: render the raw triangle mesh
  if ((mapData as any).mesh) {
    const md = (mapData as any).mesh as { positions: number[]; indices: number[] };
    const meshObj = new Mesh('bspWorld', scene);
    const vd = new VertexData();
    vd.positions = md.positions;
    vd.indices = md.indices;
    // Compute normals so lighting works
    const normals: number[] = [];
    VertexData.ComputeNormals(md.positions, md.indices, normals);
    vd.normals = normals;
    vd.applyToMesh(meshObj, false);

    const meshMat = new StandardMaterial('bspMat', scene);
    meshMat.diffuseColor = wallColor;
    meshMat.specularColor = new Color3(0.05, 0.05, 0.05);
    meshObj.material = meshMat;
    meshObj.isPickable = false;
    meshObj.freezeWorldMatrix();
    meshMat.freeze();
    mapMeshes.push(meshObj);
  }

  // Freeze ground too
  ground.freezeWorldMatrix();
  ground.isPickable = false;
  groundMat.freeze();

  // Pickups
  for (const m of pickupMeshes.values()) m.dispose();
  pickupMeshes.clear();

  for (const pickup of mapData.pickups || []) {
    const isMega = pickup.type === 'mega';
    const root = createPickupVisual(scene, pickup.id, isMega);
    root.position = new Vector3(pickup.pos[0], pickup.pos[1], pickup.pos[2]);

    const baseY = pickup.pos[1];
    const startTime = performance.now() + Math.random() * 1000;
    const obs = scene.onBeforeRenderObservable.add(() => {
      if (root.isDisposed()) return;
      root.rotation.y += 0.02;
      const t = (performance.now() - startTime) / 1000;
      root.position.y = baseY + Math.sin(t * 2) * 0.15;
    });
    if (obs) mapObservers.push(obs);

    pickupMeshes.set(pickup.id, root);
    mapMeshes.push(root);
  }
}

function createPickupVisual(scene: Scene, id: string, isMega: boolean): Mesh {
  if (isMega) {
    const sphere = MeshBuilder.CreateSphere(`mega_${id}`, { diameter: 0.7, segments: 16 }, scene);
    const mat = new StandardMaterial(`megaMat_${id}`, scene);
    mat.diffuseColor = new Color3(0, 0, 0);
    mat.emissiveColor = new Color3(1, 0.7, 0.2);
    mat.specularColor = new Color3(0, 0, 0);
    mat.disableLighting = true;
    sphere.material = mat;
    sphere.isPickable = false;

    const ring = MeshBuilder.CreateTorus(`megaRing_${id}`, { diameter: 1.0, thickness: 0.05, tessellation: 32 }, scene);
    const ringMat = new StandardMaterial(`megaRingMat_${id}`, scene);
    ringMat.diffuseColor = new Color3(0, 0, 0);
    ringMat.emissiveColor = new Color3(1, 0.5, 0);
    ringMat.specularColor = new Color3(0, 0, 0);
    ringMat.disableLighting = true;
    ringMat.alpha = 0.7;
    ring.material = ringMat;
    ring.parent = sphere;
    ring.isPickable = false;

    // Exclude pickup meshes from glow layer (no neon halo)
    if (glowLayer) {
      glowLayer.addExcludedMesh(sphere);
      glowLayer.addExcludedMesh(ring);
    }

    return sphere;
  }

  const root = MeshBuilder.CreateBox(`health_${id}`, { width: 0.5, height: 0.5, depth: 0.5 }, scene);
  const baseMat = new StandardMaterial(`healthMat_${id}`, scene);
  baseMat.diffuseColor = new Color3(0, 0, 0);
  baseMat.emissiveColor = new Color3(0.85, 0.85, 0.85);
  baseMat.specularColor = new Color3(0, 0, 0);
  baseMat.disableLighting = true;
  root.material = baseMat;
  root.isPickable = false;

  const plusMat = new StandardMaterial(`healthPlus_${id}`, scene);
  plusMat.diffuseColor = new Color3(0, 0, 0);
  plusMat.emissiveColor = new Color3(0.2, 0.85, 0.25);
  plusMat.specularColor = new Color3(0, 0, 0);
  plusMat.disableLighting = true;

  const vBar = MeshBuilder.CreateBox(`healthV_${id}`, { width: 0.12, height: 0.36, depth: 0.05 }, scene);
  vBar.material = plusMat;
  vBar.isPickable = false;
  vBar.parent = root;
  vBar.position.z = 0.26;

  const hBar = MeshBuilder.CreateBox(`healthH_${id}`, { width: 0.36, height: 0.12, depth: 0.05 }, scene);
  hBar.material = plusMat;
  hBar.isPickable = false;
  hBar.parent = root;
  hBar.position.z = 0.26;

  const vBarBack = vBar.clone(`healthVb_${id}`);
  vBarBack.position.z = -0.26;
  vBarBack.parent = root;
  const hBarBack = hBar.clone(`healthHb_${id}`);
  hBarBack.position.z = -0.26;
  hBarBack.parent = root;

  // Exclude health pickup from glow
  if (glowLayer) {
    glowLayer.addExcludedMesh(root);
    for (const child of root.getChildMeshes()) glowLayer.addExcludedMesh(child as Mesh);
  }

  return root;
}

export function createMap(scene: Scene): void {
  loadMap(scene, 'test_map');
}

// ─── Procedural textures ──────────────────────────────────────────

function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

/** Concrete-style ground texture: noise + crack lines + occasional dark spots. */
function makeConcreteTexture(scene: Scene, baseColor: Color3, size: number, name: string): DynamicTexture {
  const tex = new DynamicTexture(`tex_${name}`, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const random = rand(42);

  // Base color
  const r = Math.round(baseColor.r * 255);
  const g = Math.round(baseColor.g * 255);
  const b = Math.round(baseColor.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, size, size);

  // Pixel-level noise
  const img = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (random() - 0.5) * 50; // ±25 luminance variation
    img.data[i]     = Math.max(0, Math.min(255, img.data[i]     + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);

  // Random dark spots (cracks/stains)
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#000';
  for (let i = 0; i < 60; i++) {
    const x = random() * size;
    const y = random() * size;
    const radius = 4 + random() * 20;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle horizontal lines (slabs)
  ctx.globalAlpha = 0.15;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1;
  for (let y = 0; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let x = 0; x < size; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  ctx.globalAlpha = 1.0;
  tex.update();
  return tex;
}

/** dust2-style sandstone brick wall: visible mortar joints + per-brick variation. */
function makeBrickWallTexture(scene: Scene, baseColor: Color3, size: number, name: string): DynamicTexture {
  const tex = new DynamicTexture(`tex_${name}`, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const random = rand(name.charCodeAt(0) * 11 + 5);

  const r = Math.round(baseColor.r * 255);
  const g = Math.round(baseColor.g * 255);
  const b = Math.round(baseColor.b * 255);

  // Mortar background (dark warm grey-brown)
  const mr = Math.round(r * 0.35);
  const mg = Math.round(g * 0.30);
  const mb = Math.round(b * 0.25);
  ctx.fillStyle = `rgb(${mr},${mg},${mb})`;
  ctx.fillRect(0, 0, size, size);

  // Brick rows - 12 rows (smaller, dust2-feel)
  const rows = 12;
  const brickH = Math.floor(size / rows);
  // Variable brick widths for irregularity, average ~size/5
  const avgBrickW = size / 5;
  const mortar = 2;

  for (let row = 0; row < rows; row++) {
    const offsetX = (row % 2) * (avgBrickW / 2);
    let x = -avgBrickW + offsetX;
    while (x < size + avgBrickW) {
      // Slight random width variation (±15%)
      const w = avgBrickW * (0.85 + random() * 0.3);
      const bx = Math.round(x + mortar);
      const by = row * brickH + mortar;
      const bw = Math.round(w - mortar * 2);
      const bh = brickH - mortar * 2;

      if (bx + bw > 0 && bx < size && bw > 0 && bh > 0) {
        // Per-brick color variation (sandstone has many shades)
        const dr = (random() - 0.4) * 35;
        const dg = (random() - 0.4) * 30;
        const db = (random() - 0.4) * 25;
        const br = Math.max(0, Math.min(255, r + dr));
        const bgC = Math.max(0, Math.min(255, g + dg));
        const bbC = Math.max(0, Math.min(255, b + db));
        ctx.fillStyle = `rgb(${Math.round(br)},${Math.round(bgC)},${Math.round(bbC)})`;
        ctx.fillRect(Math.max(0, bx), by, Math.min(size - bx, bw), bh);

        // Subtle weathering on each brick (1-3 dark spots)
        const spots = 1 + Math.floor(random() * 3);
        for (let s = 0; s < spots; s++) {
          const sx = bx + random() * bw;
          const sy = by + random() * bh;
          ctx.fillStyle = `rgba(0,0,0,${0.05 + random() * 0.10})`;
          ctx.beginPath();
          ctx.arc(sx, sy, 1 + random() * 2, 0, Math.PI * 2);
          ctx.fill();
        }
        // Top edge highlight (light from above)
        ctx.fillStyle = 'rgba(255,235,190,0.20)';
        ctx.fillRect(Math.max(0, bx), by, Math.min(size - bx, bw), 1);
        // Bottom edge shadow
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.fillRect(Math.max(0, bx), by + bh - 1, Math.min(size - bx, bw), 1);
      }
      x += w;
    }
  }

  tex.update();
  return tex;
}

/** Smooth dust2-style sand floor texture - bright warm sand with subtle detail. */
function makeSandTexture(scene: Scene, baseColor: Color3, size: number, name: string): DynamicTexture {
  const tex = new DynamicTexture(`tex_${name}`, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const random = rand(name.charCodeAt(0) * 13 + 1);

  const r = Math.round(baseColor.r * 255);
  const g = Math.round(baseColor.g * 255);
  const b = Math.round(baseColor.b * 255);

  // Base sand
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, size, size);

  // Very subtle per-pixel noise for grain (low amplitude)
  const img = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (random() - 0.5) * 18;
    img.data[i]     = Math.max(0, Math.min(255, img.data[i]     + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n * 0.85));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n * 0.6));
  }
  ctx.putImageData(img, 0, 0);

  // Small bright sand grains scattered (visible only up close)
  for (let i = 0; i < 600; i++) {
    const x = random() * size;
    const y = random() * size;
    ctx.fillStyle = `rgba(255,240,200,${0.08 + random() * 0.12})`;
    ctx.fillRect(x, y, 1, 1);
  }

  // Few darker scuff spots (very subtle)
  for (let i = 0; i < 12; i++) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 12 + random() * 25;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, 'rgba(80,60,30,0.10)');
    grad.addColorStop(1, 'rgba(80,60,30,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }

  tex.update();
  return tex;
}

/** CS 1.6 de_dust-style military crate: olive green metal + yellow/black hazard stripes. */
function makeCrateTexture(scene: Scene, baseColor: Color3, size: number, name: string): DynamicTexture {
  const tex = new DynamicTexture(`tex_${name}`, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const random = rand(name.charCodeAt(0) * 7 + 13);

  const r = Math.round(baseColor.r * 255);
  const g = Math.round(baseColor.g * 255);
  const b = Math.round(baseColor.b * 255);

  // Base olive-green metal
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, size, size);

  // Subtle metal noise / weathering
  for (let i = 0; i < 400; i++) {
    const x = random() * size;
    const y = random() * size;
    const a = 0.04 + random() * 0.08;
    ctx.fillStyle = random() > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a * 0.5})`;
    ctx.fillRect(x, y, 1 + random() * 2, 1 + random() * 2);
  }

  // Hazard stripes — yellow/black diagonal at top and bottom (signature de_dust look)
  const stripeH = Math.floor(size * 0.18);
  const drawHazardStripes = (yStart: number) => {
    // Background dark
    ctx.fillStyle = '#1a1a14';
    ctx.fillRect(0, yStart, size, stripeH);
    // Diagonal yellow stripes
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yStart, size, stripeH);
    ctx.clip();
    ctx.fillStyle = '#d6c238'; // dirty yellow
    const stripeW = 18;
    const period = stripeW * 2;
    for (let x = -size; x < size * 2; x += period) {
      ctx.beginPath();
      ctx.moveTo(x, yStart);
      ctx.lineTo(x + stripeW, yStart);
      ctx.lineTo(x + stripeW + stripeH, yStart + stripeH);
      ctx.lineTo(x + stripeH, yStart + stripeH);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Top + bottom edge shadow lines
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, yStart, size, 2);
    ctx.fillRect(0, yStart + stripeH - 2, size, 2);
  };
  drawHazardStripes(stripeH);                    // upper stripe band
  drawHazardStripes(size - 2 * stripeH);          // lower stripe band

  // Center panel (between stripes) — subtle horizontal panel divider
  const centerY = size / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, centerY - 1, size, 2);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, centerY + 1, size, 1);

  // Outer dark frame (metal edge)
  const frameW = 6;
  const dr = Math.round(r * 0.45);
  const dg = Math.round(g * 0.45);
  const db = Math.round(b * 0.45);
  ctx.fillStyle = `rgb(${dr},${dg},${db})`;
  ctx.fillRect(0, 0, size, frameW);
  ctx.fillRect(0, size - frameW, size, frameW);
  ctx.fillRect(0, 0, frameW, size);
  ctx.fillRect(size - frameW, 0, frameW, size);

  // Inner highlight + outer shadow on frame
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(frameW, frameW, size - 2 * frameW, 1);
  ctx.fillRect(frameW, frameW, 1, size - 2 * frameW);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(frameW - 1, frameW - 1, size - 2 * frameW + 2, 1);

  // Rivets in corners + along top/bottom of stripes
  const drawRivet = (cx: number, cy: number) => {
    ctx.fillStyle = 'rgba(15,15,15,0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(220,220,200,0.55)';
    ctx.beginPath();
    ctx.arc(cx - 1, cy - 1, 1.3, 0, Math.PI * 2);
    ctx.fill();
  };
  drawRivet(frameW + 4, frameW + 4);
  drawRivet(size - frameW - 4, frameW + 4);
  drawRivet(frameW + 4, size - frameW - 4);
  drawRivet(size - frameW - 4, size - frameW - 4);
  // 2 extra rivets in middle of left and right edges
  drawRivet(frameW + 4, size / 2);
  drawRivet(size - frameW - 4, size / 2);

  tex.update();
  return tex;
}
