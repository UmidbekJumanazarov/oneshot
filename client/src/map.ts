import {
  Scene, MeshBuilder, StandardMaterial, Color3, Color4, Vector3, Mesh,
  GlowLayer, Observer, AbstractMesh, DynamicTexture, Texture,
} from '@babylonjs/core';
import { loadBoxes, AABB, MapData } from 'shared';

const mapMeshes: AbstractMesh[] = [];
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
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = skyColor;
  scene.fogDensity = 0.015;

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
  groundMat.diffuseColor = groundColor;
  groundMat.specularColor = new Color3(0, 0, 0);
  ground.material = groundMat;
  mapMeshes.push(ground);

  // Boxes — low-poly style: flat shading + per-box color variation
  const boxObjects = mapData.objects.filter(o => o.type === 'box' && o.position && o.size);
  if (boxObjects.length > 0) {
    // CS 1.6-style wooden crate texture, three brightness variants for variety
    const lightTex = makeCrateTexture(scene, new Color3(0.62, 0.46, 0.28), 256, 'crateLight');
    const darkTex = makeCrateTexture(scene, new Color3(0.42, 0.30, 0.18), 256, 'crateDark');
    const accentTex = makeCrateTexture(scene, new Color3(0.55, 0.40, 0.22), 256, 'crateAccent');

    const lightMat = new StandardMaterial('wallMatLight', scene);
    lightMat.diffuseTexture = lightTex;
    lightMat.specularColor = new Color3(0.05, 0.05, 0.05);

    const darkMat = new StandardMaterial('wallMatDark', scene);
    darkMat.diffuseTexture = darkTex;
    darkMat.specularColor = new Color3(0.05, 0.05, 0.05);

    const accentMat = new StandardMaterial('wallMatAccent', scene);
    accentMat.diffuseTexture = accentTex;
    accentMat.specularColor = new Color3(0.05, 0.05, 0.05);

    for (let bi = 0; bi < boxObjects.length; bi++) {
      const obj = boxObjects[bi];
      const box = MeshBuilder.CreateBox(`box_${obj.position!.join('_')}`, { size: 1 }, scene);
      box.position = new Vector3(obj.position![0], obj.position![1], obj.position![2]);
      box.scaling = new Vector3(obj.size![0], obj.size![1], obj.size![2]);
      const matChoice = bi % 3;
      box.material = matChoice === 0 ? lightMat : matChoice === 1 ? darkMat : accentMat;
      // Static - never moves; freeze world matrix to skip recomputation each frame
      box.freezeWorldMatrix();
      box.isPickable = false;
      mapMeshes.push(box);
    }
    lightMat.freeze();
    darkMat.freeze();
    accentMat.freeze();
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

/** CS 1.6-style wooden crate texture: planks + dark frame + corner rivets. */
function makeCrateTexture(scene: Scene, baseColor: Color3, size: number, name: string): DynamicTexture {
  const tex = new DynamicTexture(`tex_${name}`, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const random = rand(name.charCodeAt(0) * 7 + 13);

  const r = Math.round(baseColor.r * 255);
  const g = Math.round(baseColor.g * 255);
  const b = Math.round(baseColor.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, size, size);

  // Wood grain - vertical lines (plank direction)
  for (let x = 0; x < size; x += 2) {
    const a = 0.03 + random() * 0.06;
    ctx.fillStyle = `rgba(40,25,10,${a})`;
    ctx.fillRect(x, 0, 1, size);
  }

  // Plank seams - 3 horizontal dark grooves dividing into 3 planks
  const plankH = size / 3;
  ctx.fillStyle = 'rgba(20,12,5,0.9)';
  ctx.fillRect(0, plankH - 2, size, 3);
  ctx.fillRect(0, 2 * plankH - 2, size, 3);
  // Plank highlight just below each seam
  ctx.fillStyle = 'rgba(255,220,160,0.15)';
  ctx.fillRect(0, plankH + 1, size, 1);
  ctx.fillRect(0, 2 * plankH + 1, size, 1);

  // Knots (random round dark spots)
  for (let i = 0; i < 4; i++) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 6 + random() * 10;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, 'rgba(30,18,8,0.7)');
    grad.addColorStop(0.6, 'rgba(40,25,10,0.3)');
    grad.addColorStop(1, 'rgba(40,25,10,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }

  // Dark outer frame (the metal/dark wood border around crate)
  const frameW = 12;
  ctx.fillStyle = `rgb(${Math.round(r * 0.45)},${Math.round(g * 0.4)},${Math.round(b * 0.35)})`;
  ctx.fillRect(0, 0, size, frameW);                  // top
  ctx.fillRect(0, size - frameW, size, frameW);      // bottom
  ctx.fillRect(0, 0, frameW, size);                  // left
  ctx.fillRect(size - frameW, 0, frameW, size);      // right

  // Frame inner highlight (1px lighter line just inside frame)
  ctx.fillStyle = 'rgba(255,220,180,0.2)';
  ctx.fillRect(frameW, frameW, size - 2 * frameW, 1);
  ctx.fillRect(frameW, frameW, 1, size - 2 * frameW);
  // Frame outer shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(frameW - 1, frameW - 1, size - 2 * frameW + 2, 1);
  ctx.fillRect(frameW - 1, frameW - 1, 1, size - 2 * frameW + 2);

  // Rivets in 4 corners (dark dots with bright highlights = metal nails)
  const rivets: [number, number][] = [
    [frameW / 2 + 2, frameW / 2 + 2],
    [size - frameW / 2 - 2, frameW / 2 + 2],
    [frameW / 2 + 2, size - frameW / 2 - 2],
    [size - frameW / 2 - 2, size - frameW / 2 - 2],
  ];
  for (const [cx, cy] of rivets) {
    // Dark base
    ctx.fillStyle = 'rgba(15,15,15,0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
    // Highlight (top-left of rivet, simulating light from upper-left)
    ctx.fillStyle = 'rgba(200,200,200,0.6)';
    ctx.beginPath();
    ctx.arc(cx - 1, cy - 1, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  tex.update();
  return tex;
}
