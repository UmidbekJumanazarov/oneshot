import { Scene, MeshBuilder, StandardMaterial, Color3, Color4, Vector3, Mesh } from '@babylonjs/core';
import { loadBoxes, AABB } from 'shared';

interface MapObject {
  type: string;
  position?: number[];
  size?: number[];
}

interface MapTheme {
  ground?: number[];
  wall?: number[];
  sky?: number[];
  ambient?: number[];
}

interface MapPickup {
  id: string;
  type: 'health' | 'mega';
  pos: number[];
}

interface MapData {
  name: string;
  theme?: MapTheme;
  pickups?: MapPickup[];
  objects: MapObject[];
}

const mapMeshes: Mesh[] = [];
export let currentMapBoxes: AABB[] = [];
export const pickupMeshes = new Map<string, Mesh>();

export async function loadMap(scene: Scene, mapName: string): Promise<void> {
  // Clear previous map
  for (const m of mapMeshes) m.dispose();
  mapMeshes.length = 0;

  // Fetch map JSON
  const res = await fetch(`/maps/${mapName}.json`);
  const mapData: MapData = await res.json();

  // Update collision boxes for client-side prediction
  currentMapBoxes = loadBoxes(mapData as any);

  buildMap(scene, mapData);
}

function buildMap(scene: Scene, mapData: MapData): void {
  const theme = mapData.theme || {};
  const groundColor = theme.ground ? new Color3(theme.ground[0], theme.ground[1], theme.ground[2]) : new Color3(0.3, 0.3, 0.3);
  const wallColor = theme.wall ? new Color3(theme.wall[0], theme.wall[1], theme.wall[2]) : new Color3(0.6, 0.5, 0.4);
  const skyColor = theme.sky ? new Color3(theme.sky[0], theme.sky[1], theme.sky[2]) : new Color3(0.5, 0.6, 0.7);

  // Sky / clear color
  scene.clearColor = new Color4(skyColor.r, skyColor.g, skyColor.b, 1);

  // Fog for atmosphere
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = skyColor;
  scene.fogDensity = 0.015;

  // Ground
  const groundObj = mapData.objects.find(o => o.type === 'ground');
  const groundSize = groundObj?.size || [40, 40];
  const ground = MeshBuilder.CreateGround('ground', { width: groundSize[0], height: groundSize[1] }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  groundMat.diffuseColor = groundColor;
  groundMat.specularColor = new Color3(0.05, 0.05, 0.05);
  ground.material = groundMat;
  ground.checkCollisions = true;
  mapMeshes.push(ground);

  // Boxes
  const wallMat = new StandardMaterial('wallMat', scene);
  wallMat.diffuseColor = wallColor;
  wallMat.specularColor = new Color3(0.1, 0.1, 0.1);

  for (const obj of mapData.objects) {
    if (obj.type === 'box' && obj.position && obj.size) {
      const box = MeshBuilder.CreateBox(
        `box_${obj.position.join('_')}`,
        { width: obj.size[0], height: obj.size[1], depth: obj.size[2] },
        scene
      );
      box.position = new Vector3(obj.position[0], obj.position[1], obj.position[2]);
      box.material = wallMat;
      box.checkCollisions = true;
      mapMeshes.push(box);
    }
  }

  // Pickups
  for (const m of pickupMeshes.values()) m.dispose();
  pickupMeshes.clear();

  for (const pickup of mapData.pickups || []) {
    const isMega = pickup.type === 'mega';
    const root = createPickupVisual(scene, pickup.id, isMega);
    root.position = new Vector3(pickup.pos[0], pickup.pos[1], pickup.pos[2]);

    // Spin & bob animation
    const baseY = pickup.pos[1];
    const startTime = performance.now() + Math.random() * 1000;
    scene.onBeforeRenderObservable.add(() => {
      if (root.isDisposed()) return;
      root.rotation.y += 0.02;
      const t = (performance.now() - startTime) / 1000;
      root.position.y = baseY + Math.sin(t * 2) * 0.15;
    });

    pickupMeshes.set(pickup.id, root as unknown as Mesh);
    mapMeshes.push(root as unknown as Mesh);
  }
}

function createPickupVisual(scene: Scene, id: string, isMega: boolean): Mesh {
  if (isMega) {
    // Mega: glowing golden sphere with halo ring
    const sphere = MeshBuilder.CreateSphere(`mega_${id}`, { diameter: 0.7, segments: 16 }, scene);
    const mat = new StandardMaterial(`megaMat_${id}`, scene);
    mat.diffuseColor = new Color3(1, 0.85, 0.3);
    mat.specularColor = new Color3(1, 1, 0.6);
    mat.emissiveColor = new Color3(0.9, 0.6, 0.1);
    sphere.material = mat;
    sphere.isPickable = false;

    // Halo ring around it
    const ring = MeshBuilder.CreateTorus(`megaRing_${id}`, { diameter: 1.0, thickness: 0.05, tessellation: 32 }, scene);
    const ringMat = new StandardMaterial(`megaRingMat_${id}`, scene);
    ringMat.diffuseColor = new Color3(1, 0.5, 0);
    ringMat.emissiveColor = new Color3(1, 0.5, 0);
    ringMat.alpha = 0.7;
    ring.material = ringMat;
    ring.parent = sphere;
    ring.isPickable = false;

    return sphere;
  }

  // Health: white cube with green plus cross
  const root = MeshBuilder.CreateBox(`health_${id}`, { width: 0.5, height: 0.5, depth: 0.5 }, scene);
  const baseMat = new StandardMaterial(`healthMat_${id}`, scene);
  baseMat.diffuseColor = new Color3(0.95, 0.95, 0.95);
  baseMat.emissiveColor = new Color3(0.3, 0.3, 0.3);
  root.material = baseMat;
  root.isPickable = false;

  // Plus cross on faces
  const plusMat = new StandardMaterial(`healthPlus_${id}`, scene);
  plusMat.diffuseColor = new Color3(0.2, 1, 0.3);
  plusMat.emissiveColor = new Color3(0.1, 0.9, 0.2);
  plusMat.specularColor = new Color3(0.5, 1, 0.5);

  // Vertical bar (front face)
  const vBar = MeshBuilder.CreateBox(`healthV_${id}`, { width: 0.12, height: 0.36, depth: 0.05 }, scene);
  vBar.material = plusMat;
  vBar.isPickable = false;
  vBar.parent = root;
  vBar.position.z = 0.26;

  // Horizontal bar (front face)
  const hBar = MeshBuilder.CreateBox(`healthH_${id}`, { width: 0.36, height: 0.12, depth: 0.05 }, scene);
  hBar.material = plusMat;
  hBar.isPickable = false;
  hBar.parent = root;
  hBar.position.z = 0.26;

  // Mirror cross on back
  const vBarBack = vBar.clone(`healthVb_${id}`);
  vBarBack.position.z = -0.26;
  vBarBack.parent = root;
  const hBarBack = hBar.clone(`healthHb_${id}`);
  hBarBack.position.z = -0.26;
  hBarBack.parent = root;

  // Glow point light for visibility (subtle)
  return root;
}

// Backwards-compat sync version
export function createMap(scene: Scene): void {
  loadMap(scene, 'test_map');
}
