import { UniversalCamera, Vector3, Scene } from '@babylonjs/core';
import { PLAYER_HEIGHT } from 'shared';

export function createFPSCamera(scene: Scene, canvas: HTMLCanvasElement): UniversalCamera {
  const camera = new UniversalCamera('fps', new Vector3(0, PLAYER_HEIGHT, 0), scene);

  // Do NOT use attachControl — it conflicts with custom movement
  camera.minZ = 0.1;

  // Manual mouse look via pointer lock
  const sensitivity = 0.002;

  canvas.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    camera.rotation.y += e.movementX * sensitivity;
    camera.rotation.x += e.movementY * sensitivity;
    // Clamp vertical
    camera.rotation.x = Math.max(-1.4, Math.min(1.4, camera.rotation.x));
  });

  return camera;
}
