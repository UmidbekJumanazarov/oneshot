import { Scene, MeshBuilder, StandardMaterial, Color3, Vector3 } from '@babylonjs/core';
import mapData from '../../maps/test_map.json';

export function createMap(scene: Scene): void {
  // Ground
  const ground = MeshBuilder.CreateGround('ground', { width: 40, height: 40 }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  groundMat.diffuseColor = new Color3(0.3, 0.3, 0.3);
  ground.material = groundMat;
  ground.checkCollisions = true;

  // Boxes/walls from map data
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
    }
  }
}
