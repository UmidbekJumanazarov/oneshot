import {
  Scene, MeshBuilder, StandardMaterial, Color3, Color4, Vector3, Vector4, Mesh,
  GlowLayer, Observer, AbstractMesh, DynamicTexture, Texture, VertexData, SceneLoader, VertexBuffer,
} from '@babylonjs/core';
import { loadBoxes, AABB, MapData } from 'shared';

const mapMeshes: AbstractMesh[] = [];

export function getMapMeshes(): AbstractMesh[] { return mapMeshes; }
const mapObservers: Observer<Scene>[] = [];
let glowLayer: GlowLayer | null = null;
export function getGlowLayer(): GlowLayer | null { return glowLayer; }
export let currentMapBoxes: AABB[] = [];
export function getMapBoxes(): AABB[] { return currentMapBoxes; }
export const pickupMeshes = new Map<string, AbstractMesh>();

// ─── Collision-box debug visualization (F4 toggle) ──────────────────
// Draws each AABB the SERVER uses for collision/raycast as a yellow
// wireframe so map-makers can verify their geometry matches what
// physics actually checks against.
let collisionDebugMeshes: Mesh[] = [];
let collisionDebugVisible = false;
export function toggleCollisionDebug(scene: Scene): void {
  collisionDebugVisible = !collisionDebugVisible;
  if (collisionDebugMeshes.length === 0 && collisionDebugVisible) {
    // Lazy-build wireframe boxes
    const mat = new StandardMaterial('collisionDebugMat', scene);
    mat.wireframe = true;
    mat.emissiveColor = new Color3(1, 0.9, 0);
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    for (const box of currentMapBoxes) {
      const sx = box.maxX - box.minX;
      const sy = box.maxY - box.minY;
      const sz = box.maxZ - box.minZ;
      const cx = (box.minX + box.maxX) / 2;
      const cy = (box.minY + box.maxY) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const m = MeshBuilder.CreateBox(`collisionDebug_${cx.toFixed(1)}_${cy.toFixed(1)}_${cz.toFixed(1)}`,
        { width: sx, height: sy, depth: sz }, scene);
      m.position.set(cx, cy, cz);
      m.material = mat;
      m.isPickable = false;
      collisionDebugMeshes.push(m);
    }
  }
  for (const m of collisionDebugMeshes) m.isVisible = collisionDebugVisible;
}

export async function loadMap(scene: Scene, mapName: string, providedMapData?: MapData): Promise<void> {
  // Clear previous map
  // Dispose old map meshes + their materials (recurse to children).
  for (const m of mapMeshes) m.dispose(false, true);
  mapMeshes.length = 0;

  // Remove old observers
  for (const obs of mapObservers) {
    scene.onBeforeRenderObservable.remove(obs);
  }
  mapObservers.length = 0;

  if (!providedMapData) {
    const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || '';
    const httpUrl = serverUrl 
      ? serverUrl.replace('ws://', 'http://').replace('wss://', 'https://')
      : `http://${location.hostname}:9001`;
    try {
      const res = await fetch(`${httpUrl}/api/maps`);
      const catalog = await res.json();
      providedMapData = catalog[mapName];
    } catch (err) {
      throw new Error(`loadMap('${mapName}') failed to fetch map data: ${err}`);
    }
    if (!providedMapData) {
      throw new Error(`loadMap('${mapName}') called without map data — map not found in catalog`);
    }
  }
  const mapData = providedMapData;

  currentMapBoxes = loadBoxes(mapData);
  // Dispose old collision-debug wireframes (next F4 toggle rebuilds them)
  for (const m of collisionDebugMeshes) m.dispose(false, true);
  collisionDebugMeshes = [];
  collisionDebugVisible = false;
  await buildMap(scene, mapData);
}

async function buildMap(scene: Scene, mapData: MapData): Promise<void> {
  const theme = mapData.theme || {};
  const groundColor = theme.ground ? new Color3(theme.ground[0], theme.ground[1], theme.ground[2]) : new Color3(0.3, 0.3, 0.3);
  const wallColor = theme.wall ? new Color3(theme.wall[0], theme.wall[1], theme.wall[2]) : new Color3(0.6, 0.5, 0.4);
  const skyColor = theme.sky ? new Color3(theme.sky[0], theme.sky[1], theme.sky[2]) : new Color3(0.5, 0.6, 0.7);

  scene.clearColor = new Color4(skyColor.r, skyColor.g, skyColor.b, 1);
  // Very light fog (was 0.015 - too dense, hid players at distance)
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.85, 0.88, 0.92); // light hazy blue
  scene.fogDensity = 0.003;

  // GlowLayer disabled: nothing actually used inclusion-only mode, and the
  // exclusion-only setup made the layer process ALL scene meshes every frame
  // for no benefit. DefaultRenderingPipeline.bloom already covers emissive glow.
  // (Kept getGlowLayer() returning null - all addExcludedMesh callers null-check.)

  // Ground
  const groundObj = mapData.objects.find(o => o.type === 'ground');
  const groundSize = groundObj?.size || [40, 40];
  const ground = MeshBuilder.CreateGround('ground', { width: groundSize[0], height: groundSize[1] }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  // Texture from theme, default = Kenney stone pattern
  const groundTexName = theme.groundTexture || 'kenney/floor_stone_pattern.png';
  const groundTex = new Texture(`/textures/${groundTexName}`, scene);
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
    // ─── Textures from theme (with Kenney defaults) ───
    const wallNames = (theme.wallTextures && theme.wallTextures.length > 0)
      ? theme.wallTextures
      : ['kenney/wall_brick_stone_center.png', 'kenney/wall_stone.png', 'kenney/wall_rock.png'];
    const crateNames = (theme.crateTextures && theme.crateTextures.length > 0)
      ? theme.crateTextures
      : ['kenney/timber_square_planks.png', 'kenney/timber_square_planks_boarded.png', 'kenney/floor_wood_planks.png'];

    const makeMat = (name: string, i: number, wrap: boolean): StandardMaterial => {
      const tex = new Texture(`/textures/${name}`, scene);
      if (wrap) { tex.wrapU = Texture.WRAP_ADDRESSMODE; tex.wrapV = Texture.WRAP_ADDRESSMODE; }
      tex.anisotropicFilteringLevel = 16;
      const mat = new StandardMaterial(`${wrap ? 'wall' : 'crate'}Mat${i}`, scene);
      mat.diffuseTexture = tex;
      mat.specularColor = new Color3(0.02, 0.02, 0.02);
      return mat;
    };

    const wallMats = wallNames.map((n, i) => makeMat(n, i, true));
    const crateMats = crateNames.map((n, i) => makeMat(n, i, false));

    // Cache for per-object texture overrides (shared by name so no dup materials)
    const overrideMats = new Map<string, StandardMaterial>();
    const getOverrideMat = (name: string): StandardMaterial => {
      let m = overrideMats.get(name);
      if (!m) { m = makeMat(name, overrideMats.size, true); m.freeze(); overrideMats.set(name, m); }
      return m;
    };

    const boxesByMat = new Map<StandardMaterial, Mesh[]>();
    const rampMats = new Map<StandardMaterial, StandardMaterial>();

    for (let bi = 0; bi < boxObjects.length; bi++) {
      const obj = boxObjects[bi];
      // Boxes with the invisible flag are server-collision only - don't render them.
      if (obj.invisible) continue;
      const sx = obj.size![0], sy = obj.size![1], sz = obj.size![2];

      if (obj.model) {
        try {
          const filename = obj.model.split('/').pop()!;
          const container = await SceneLoader.LoadAssetContainerAsync('/models/maps/', filename, scene);
          const entries = container.instantiateModelsToScene(name => `${name}_map_${bi}`);

          // Calculate bounding box of the instantiated meshes in local space (relative to container origin)
          let min = new Vector3(Infinity, Infinity, Infinity);
          let max = new Vector3(-Infinity, -Infinity, -Infinity);
          let hasBounds = false;
          for (const node of entries.rootNodes) {
            const childMeshes = node.getChildMeshes(false);
            for (const mesh of childMeshes) {
              const bounds = mesh.getBoundingInfo();
              min = Vector3.Minimize(min, bounds.boundingBox.minimumWorld);
              max = Vector3.Maximize(max, bounds.boundingBox.maximumWorld);
              hasBounds = true;
            }
          }

          // Center the visual meshes around rootNode's 0,0,0 coordinate system.
          // This fixes offset pivot points from 3D exports rendering meshes far outside map boundaries.
          const rootNode = new Mesh(`model_${bi}`, scene);
          const center = hasBounds ? min.add(max).scale(0.5) : new Vector3(0, 0, 0);
          for (const node of entries.rootNodes) {
            node.parent = rootNode;
            if (hasBounds) {
              node.position.subtractInPlace(center);
            }
          }

          rootNode.position = new Vector3(obj.position![0], obj.position![1], obj.position![2]);
          if (obj.rotationY) {
            rootNode.rotation.y = obj.rotationY * Math.PI / 180;
          }

          if (hasBounds) {
            const baseW = max.x - min.x;
            const baseH = max.y - min.y;
            const baseD = max.z - min.z;
            if (baseW > 0.01 && baseH > 0.01 && baseD > 0.01) {
              const isRotated90 = obj.rotationY && (Math.round(obj.rotationY / 90) % 2 !== 0);
              if (isRotated90) {
                rootNode.scaling.set(sz / baseW, sy / baseH, sx / baseD);
              } else {
                rootNode.scaling.set(sx / baseW, sy / baseH, sz / baseD);
              }
            }
          }

          // Clean up pickability and freeze matrices for performance
          for (const node of entries.rootNodes) {
            const childMeshes = node.getChildMeshes(false);
            for (const mesh of childMeshes) {
              mesh.isPickable = false;
              mesh.freezeWorldMatrix();
            }
          }
          rootNode.freezeWorldMatrix();
          mapMeshes.push(rootNode);
        } catch (e) {
          console.error(`[map] failed to load custom model ${obj.model}:`, e);
        }
        continue;
      }

      const isWall = Math.max(sx, sy, sz) >= 4;
      const hash = Math.abs(Math.floor(obj.position![0] * 7 + obj.position![2] * 13));

      // Tile texture by baking per-face UV ranges into the box geometry
      // (~1 tile per TILE world units).
      const TILE = 2.5;
      const tu = (d: number) => Math.max(1, Math.round(d / TILE));
      let faceUV: Vector4[];
      let box: Mesh;
      if (obj.shape === 'cylinder') {
        faceUV = [
          new Vector4(0, 0, tu(sx), tu(sy)), // front
          new Vector4(0, 0, tu(sx), tu(sy)), // back
          new Vector4(0, 0, tu(sz), tu(sy)), // right
          new Vector4(0, 0, tu(sz), tu(sy)), // left
          new Vector4(0, 0, tu(sx), tu(sz)), // top
          new Vector4(0, 0, tu(sx), tu(sz)), // bottom
        ];
        box = MeshBuilder.CreateCylinder(`cyl_${obj.position!.join('_')}`, { diameter: Math.max(sx, sz), height: sy, tessellation: 24 }, scene);
      } else if (obj.shape === 'sphere') {
        faceUV = [
          new Vector4(0, 0, tu(sx), tu(sy)), // front
          new Vector4(0, 0, tu(sx), tu(sy)), // back
          new Vector4(0, 0, tu(sz), tu(sy)), // right
          new Vector4(0, 0, tu(sz), tu(sy)), // left
          new Vector4(0, 0, tu(sx), tu(sz)), // top
          new Vector4(0, 0, tu(sx), tu(sz)), // bottom
        ];
        box = MeshBuilder.CreateSphere(`sph_${obj.position!.join('_')}`, { diameterX: sx, diameterY: sy, diameterZ: sz, segments: 16 }, scene);
      } else if (obj.shape === 'ramp') {
        const rot = obj.rotationY || 0;
        const isRotated90 = (Math.round(rot / 90) % 2 !== 0);
        const run = isRotated90 ? sx : sz;
        const width = isRotated90 ? sz : sx;

        const wedge = new Mesh(`ramp_${obj.position!.join('_')}`, scene);

        const w2 = width / 2;
        const h2 = sy / 2;
        const d2 = run / 2;
        const L = Math.sqrt(sy * sy + run * run);

        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];

        // 1. Bottom Face
        positions.push(
          -w2, -h2, -d2,
          -w2, -h2,  d2,
           w2, -h2,  d2,
           w2, -h2, -d2
        );
        uvs.push(
          0, 0,
          0, tu(run),
          tu(width), tu(run),
          tu(width), 0
        );
        indices.push(0, 3, 2, 0, 2, 1);

        // 2. Back Face
        positions.push(
           w2, -h2,  d2,
          -w2, -h2,  d2,
          -w2,  h2,  d2,
           w2,  h2,  d2
        );
        uvs.push(
          0, 0,
          tu(width), 0,
          tu(width), tu(sy),
          0, tu(sy)
        );
        indices.push(4, 7, 6, 4, 6, 5);

        // 3. Slanted Top Face
        positions.push(
          -w2, -h2, -d2,
           w2, -h2, -d2,
           w2,  h2,  d2,
          -w2,  h2,  d2
        );
        uvs.push(
          0, 0,
          tu(width), 0,
          tu(width), tu(L),
          0, tu(L)
        );
        indices.push(8, 11, 10, 8, 10, 9);

        // 4. Left Face
        positions.push(
          -w2, -h2, -d2,
          -w2, -h2,  d2,
          -w2,  h2,  d2
        );
        uvs.push(
          0, 0,
          tu(run), 0,
          tu(run), tu(sy)
        );
        indices.push(12, 13, 14);

        // 5. Right Face
        positions.push(
           w2, -h2, -d2,
           w2, -h2,  d2,
           w2,  h2,  d2
        );
        uvs.push(
          0, 0,
          tu(run), 0,
          tu(run), tu(sy)
        );
        indices.push(15, 17, 16);

        const normals: number[] = [];
        VertexData.ComputeNormals(positions, indices, normals);

        const vd = new VertexData();
        vd.positions = positions;
        vd.normals = normals;
        vd.uvs = uvs;
        vd.indices = indices;
        vd.applyToMesh(wedge);

        box = wedge;
        box.rotation.y = rot * Math.PI / 180;
      } else {
        faceUV = [
          new Vector4(0, 0, tu(sx), tu(sy)), // front (Z): w=sx h=sy
          new Vector4(0, 0, tu(sx), tu(sy)), // back
          new Vector4(0, 0, tu(sz), tu(sy)), // right (X): w=sz h=sy
          new Vector4(0, 0, tu(sz), tu(sy)), // left
          new Vector4(0, 0, tu(sx), tu(sz)), // top (Y): w=sx d=sz
          new Vector4(0, 0, tu(sx), tu(sz)), // bottom
        ];
        box = MeshBuilder.CreateBox(`box_${obj.position!.join('_')}`, { width: sx, height: sy, depth: sz, faceUV, wrap: true, updatable: false }, scene);
      }
      box.position = new Vector3(obj.position![0], obj.position![1], obj.position![2]);

      // Per-object texture override takes priority over the theme defaults
      const mat = obj.texture
        ? getOverrideMat(obj.texture)
        : (isWall ? wallMats[hash % wallMats.length] : crateMats[hash % crateMats.length]);
      box.isPickable = false;

      // Handle material and merging (skip ramps to avoid geometry corruption during merge)
      if (obj.shape === 'ramp') {
        // One double-sided clone per base material (was one per ramp).
        let rampMat = rampMats.get(mat);
        if (!rampMat) {
          rampMat = mat.clone(`${mat.name}_ramp`) as StandardMaterial;
          rampMat.backFaceCulling = false;
          rampMats.set(mat, rampMat);
        }
        box.material = rampMat;
        box.freezeWorldMatrix();
        mapMeshes.push(box);
      } else {
        box.material = mat;
        let arr = boxesByMat.get(mat);
        if (!arr) { arr = []; boxesByMat.set(mat, arr); }
        arr.push(box);
      }
    }

    // Merge boxes by material to reduce draw calls. Occlusion uses
    // raycastWalls (AABB from JSON) so doesn't need individual meshes.
    for (const [mat, group] of boxesByMat) {
      if (group.length <= 1) {
        for (const b of group) { b.freezeWorldMatrix(); mapMeshes.push(b); }
        continue;
      }
      const merged = Mesh.MergeMeshes(group, true, true, undefined, false, true);
      if (merged) {
        merged.material = mat;
        merged.isPickable = false;
        merged.freezeWorldMatrix();
        mapMeshes.push(merged);
      }
    }
    for (const m of [...wallMats, ...crateMats, ...rampMats.values()]) m.freeze();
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

  // Pickups. Visuals are instances of shared source meshes (one draw call
  // per pickup type instead of ~5 meshes + 2 materials per pickup), so they
  // are disposed WITHOUT their (shared) materials and are not in mapMeshes.
  for (const m of pickupMeshes.values()) m.dispose(false, false);
  pickupMeshes.clear();

  const animated: { root: AbstractMesh; baseY: number; startTime: number }[] = [];
  for (const pickup of mapData.pickups || []) {
    const isMega = pickup.type === 'mega';
    const root = createPickupVisual(scene, pickup.id, isMega);
    root.position = new Vector3(pickup.pos[0], pickup.pos[1], pickup.pos[2]);
    animated.push({ root, baseY: pickup.pos[1], startTime: performance.now() + Math.random() * 1000 });
    pickupMeshes.set(pickup.id, root);
  }
  // One observer animates every pickup (was one observer per pickup).
  if (animated.length > 0) {
    const obs = scene.onBeforeRenderObservable.add(() => {
      const now = performance.now();
      for (const a of animated) {
        if (a.root.isDisposed() || !a.root.isEnabled()) continue;
        a.root.rotation.y += 0.02;
        a.root.position.y = a.baseY + Math.sin((now - a.startTime) / 1000 * 2) * 0.15;
      }
    });
    if (obs) mapObservers.push(obs);
  }
}

interface PickupSources { health: Mesh; mega: Mesh; megaRing: Mesh }
const pickupSourceCache = new WeakMap<Scene, PickupSources>();

/** Hidden source meshes (built once per scene) that pickups instance. */
function getPickupSources(scene: Scene): PickupSources {
  const cached = pickupSourceCache.get(scene);
  if (cached && !cached.health.isDisposed()) return cached;

  const unlit = (name: string, emissive: Color3) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = new Color3(0, 0, 0);
    m.emissiveColor = emissive;
    m.specularColor = new Color3(0, 0, 0);
    m.disableLighting = true;
    return m;
  };

  // Health kit: white box + green plus on both sides, baked into ONE mesh
  // with vertex colors (unlit: final color = emissive(1) * vertexColor).
  const colorize = (mesh: Mesh, c: Color3) => {
    const n = mesh.getTotalVertices();
    const cols = new Array(n * 4);
    for (let i = 0; i < n; i++) { cols[i * 4] = c.r; cols[i * 4 + 1] = c.g; cols[i * 4 + 2] = c.b; cols[i * 4 + 3] = 1; }
    mesh.setVerticesData(VertexBuffer.ColorKind, cols);
  };
  const white = new Color3(0.85, 0.85, 0.85), green = new Color3(0.2, 0.85, 0.25);
  const parts: Mesh[] = [];
  const body = MeshBuilder.CreateBox('healthSrcBody', { width: 0.5, height: 0.5, depth: 0.5 }, scene);
  colorize(body, white); parts.push(body);
  for (const z of [0.26, -0.26]) {
    const v = MeshBuilder.CreateBox('healthSrcV', { width: 0.12, height: 0.36, depth: 0.05 }, scene);
    v.position.z = z; colorize(v, green); parts.push(v);
    const h = MeshBuilder.CreateBox('healthSrcH', { width: 0.36, height: 0.12, depth: 0.05 }, scene);
    h.position.z = z; colorize(h, green); parts.push(h);
  }
  const health = Mesh.MergeMeshes(parts, true, false)!;
  health.name = 'healthPickupSrc';
  health.material = unlit('healthPickupMat', new Color3(1, 1, 1));
  (health.material as StandardMaterial).freeze();

  const mega = MeshBuilder.CreateSphere('megaPickupSrc', { diameter: 0.7, segments: 16 }, scene);
  mega.material = unlit('megaPickupMat', new Color3(1, 0.7, 0.2));
  (mega.material as StandardMaterial).freeze();
  const megaRing = MeshBuilder.CreateTorus('megaRingSrc', { diameter: 1.0, thickness: 0.05, tessellation: 32 }, scene);
  const ringMat = unlit('megaRingMat', new Color3(1, 0.5, 0));
  ringMat.alpha = 0.7;
  megaRing.material = ringMat;
  ringMat.freeze();

  for (const src of [health, mega, megaRing]) {
    src.isPickable = false;
    // Invisible source: still drawn for its instances, never by itself.
    src.isVisible = false;
    if (glowLayer) glowLayer.addExcludedMesh(src);
  }
  const res = { health, mega, megaRing };
  pickupSourceCache.set(scene, res);
  return res;
}

function createPickupVisual(scene: Scene, id: string, isMega: boolean): AbstractMesh {
  const src = getPickupSources(scene);
  if (isMega) {
    const sphere = src.mega.createInstance(`mega_${id}`);
    sphere.isPickable = false;
    const ring = src.megaRing.createInstance(`megaRing_${id}`);
    ring.parent = sphere;
    ring.isPickable = false;
    return sphere;
  }
  const root = src.health.createInstance(`health_${id}`);
  root.isPickable = false;
  return root;
}

export function createMap(scene: Scene): void {
  loadMap(scene, 'dustfield');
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
