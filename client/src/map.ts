import { Scene, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh } from '@babylonjs/core';

interface MapObject {
  type: string;
  position?: number[];
  size?: number[];
}

interface MapData {
  name: string;
  objects: MapObject[];
}

const mapMeshes: Mesh[] = [];

export async function loadMap(scene: Scene, mapName: string): Promise<void> {
  // Clear previous map
  for (const m of mapMeshes) m.dispose();
  mapMeshes.length = 0;

  // Fetch map JSON
  const res = await fetch(`/maps/${mapName}.json`);
  const mapData: MapData = await res.json();

  buildMap(scene, mapData);
}

function buildMap(scene: Scene, mapData: MapData): void {
  // Ground
  const groundObj = mapData.objects.find(o => o.type === 'ground');
  const groundSize = groundObj?.size || [40, 40];
  const ground = MeshBuilder.CreateGround('ground', { width: groundSize[0], height: groundSize[1] }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  groundMat.diffuseColor = new Color3(0.3, 0.3, 0.3);
  ground.material = groundMat;
  ground.checkCollisions = true;
  mapMeshes.push(ground);

  // Boxes
  const wallMat = new StandardMaterial('wallMat', scene);
  wallMat.diffuseColor = new Color3(0.6, 0.5, 0.4);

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
}

// Backwards-compat sync version (loads test_map by default)
export function createMap(scene: Scene): void {
  loadMap(scene, 'test_map');
}
