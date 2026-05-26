import { UniversalCamera, Vector3, Scene } from '@babylonjs/core';
import { PLAYER_HEIGHT } from 'shared';

export const cameraSettings = {
  sensitivity: parseFloat(localStorage.getItem('cam_sens') || '0.002'),
  fov: parseFloat(localStorage.getItem('cam_fov') || '1.0'),
  crosshairStyle: (localStorage.getItem('crosshair_style') || 'plus') as 'plus' | 'dot' | 'cross' | 'circle' | 'none',
};

export function createFPSCamera(scene: Scene, canvas: HTMLCanvasElement): UniversalCamera {
  const camera = new UniversalCamera('fps', new Vector3(0, PLAYER_HEIGHT, 0), scene);
  camera.minZ = 0.1;
  camera.fov = cameraSettings.fov;

  canvas.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== canvas) return;
    camera.rotation.y += e.movementX * cameraSettings.sensitivity;
    camera.rotation.x += e.movementY * cameraSettings.sensitivity;
    camera.rotation.x = Math.max(-1.4, Math.min(1.4, camera.rotation.x));
  });

  return camera;
}

export function applyCameraSettings(camera: UniversalCamera): void {
  camera.fov = cameraSettings.fov;
}
