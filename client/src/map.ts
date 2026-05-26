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
    const mesh = MeshBuilder.CreateBox(`pickup_${pickup.id}`, {
      width: 0.6, height: 0.6, depth: 0.6,
    }, scene);
    mesh.position = new Vector3(pickup.pos[0], pickup.pos[1], pickup.pos[2]);

    const mat = new StandardMaterial(`pickupMat_${pickup.id}`, scene);
    if (isMega) {
      mat.diffuseColor = new Color3(1, 0.8, 0.2);
      mat.emissiveColor = new Color3(1, 0.6, 0);
    } else {
      mat.diffuseColor = new Color3(0.2, 1, 0.3);
      mat.emissiveColor = new Color3(0.1, 0.8, 0.2);
    }
    mesh.material = mat;
    mesh.isPickable = false;

    // Spin & bob animation
    const spinSpeed = 0.02;
    const bobAmplitude = 0.15;
    const baseY = pickup.pos[1];
    const startTime = performance.now() + Math.random() * 1000;
    scene.onBeforeRenderObservable.add(() => {
      if (mesh.isDisposed()) return;
      mesh.rotation.y += spinSpeed;
      const t = (performance.now() - startTime) / 1000;
      mesh.position.y = baseY + Math.sin(t * 2) * bobAmplitude;
    });

    pickupMeshes.set(pickup.id, mesh);
    mapMeshes.push(mesh);
  }
}

// Backwards-compat sync version
export function createMap(scene: Scene): void {
  loadMap(scene, 'test_map');
}
