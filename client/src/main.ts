import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, AssetContainer } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createFPSCamera } from './camera.js';
import { createMap } from './map.js';
import { NetworkClient } from './network.js';
import { InputManager } from './input.js';
import { PlayerRenderer } from './players.js';
import { ShootingManager } from './shooting.js';
import { HUD } from './hud.js';

async function main() {
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const loading = document.getElementById('loading')!;
  const engine = new Engine(canvas, true);
  const scene = new Scene(engine);

  // Lighting
  new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  const sun = new DirectionalLight('sun', new Vector3(-1, -2, -1), scene);
  sun.intensity = 0.8;

  // Camera
  const camera = createFPSCamera(scene, canvas);

  // Map
  createMap(scene);

  // Preload character models
  loading.textContent = 'Loading models...';
  const modelA = await SceneLoader.LoadAssetContainerAsync('/models/', 'character-a.glb', scene);
  const modelB = await SceneLoader.LoadAssetContainerAsync('/models/', 'character-b.glb', scene);
  const weaponModel = await SceneLoader.LoadAssetContainerAsync('/models/', 'blaster-a.glb', scene);
  const models = [modelA, modelB];

  // Hide loading screen
  loading.style.display = 'none';

  // Networking
  const network = new NetworkClient();
  const input = new InputManager(camera, network);
  const playerRenderer = new PlayerRenderer(scene, network, models, weaponModel);
  const shooting = new ShootingManager(scene, camera, network);
  const hud = new HUD(network);

  // Wire up callbacks
  network.onReconcile = (pos) => input.reconcile(pos);
  network.onHit = () => hud.showHitMarker();
  network.onKill = (killerId, victimId) => hud.addKill(killerId, victimId);
  network.onDamaged = (fromX, fromZ) => hud.showDamageIndicator(fromX, fromZ);
  hud.setCamera(camera);

  // Render loop
  engine.runRenderLoop(() => {
    input.update();
    playerRenderer.update();
    hud.update(engine);
    scene.render();
  });

  window.addEventListener('resize', () => engine.resize());
  canvas.addEventListener('click', () => canvas.requestPointerLock());

  // F1 = open Babylon.js Inspector (visual editor)
  window.addEventListener('keydown', async (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      document.exitPointerLock();
      // Spawn a test dummy in front of camera for tuning
      const dummyState = { id: 'dummy', position: { x: camera.position.x + Math.sin(camera.rotation.y) * 3, y: 1.8, z: camera.position.z + Math.cos(camera.rotation.y) * 3 }, rotationY: camera.rotation.y + Math.PI, hp: 100, team: 0, anim: 'holding-both' };
      network.players.set('dummy', dummyState as any);
      playerRenderer.update();
      await import('@babylonjs/inspector');
      scene.debugLayer.show();
    }
  });
}

main();
