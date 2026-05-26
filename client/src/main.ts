import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createFPSCamera } from './camera.js';
import { loadMap } from './map.js';
import { NetworkClient } from './network.js';
import { InputManager } from './input.js';
import { PlayerRenderer } from './players.js';
import { ShootingManager } from './shooting.js';
import { HUD } from './hud.js';

async function startGame(username: string) {
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const loading = document.getElementById('loading')!;
  const menu = document.getElementById('menu')!;
  menu.style.display = 'none';
  loading.style.display = 'flex';

  const engine = new Engine(canvas, true);
  const scene = new Scene(engine);

  new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  const sun = new DirectionalLight('sun', new Vector3(-1, -2, -1), scene);
  sun.intensity = 0.8;

  const camera = createFPSCamera(scene, canvas);
  // Load default map first; will be overwritten by server's map name
  await loadMap(scene, 'test_map');

  loading.textContent = 'Loading models...';
  const playerModel = await SceneLoader.LoadAssetContainerAsync('/models/', 'player.glb', scene);
  const models = [playerModel, playerModel];

  loading.style.display = 'none';

  const network = new NetworkClient();
  network.username = username;
  const input = new InputManager(camera, network);
  const playerRenderer = new PlayerRenderer(scene, network, models);
  const shooting = new ShootingManager(scene, camera, network, playerRenderer);
  const hud = new HUD(network);

  network.onReconcile = (pos) => input.reconcile(pos);
  network.onHit = () => hud.showHitMarker();
  network.onKill = (killerId, victimId) => hud.addKill(killerId, victimId);
  network.onDamaged = (fromX, fromZ) => hud.showDamageIndicator(fromX, fromZ);
  network.onRoundEnd = (winner, blue, red) => hud.showRoundEnd(winner, blue, red);
  network.onRoundStart = () => hud.hideRoundEnd();
  network.onMapChange = (mapName) => loadMap(scene, mapName);
  hud.setCamera(camera);

  engine.runRenderLoop(() => {
    input.update();
    playerRenderer.update();
    hud.update(engine);
    scene.render();
  });

  window.addEventListener('resize', () => engine.resize());
  canvas.addEventListener('click', () => canvas.requestPointerLock());

  // F1 = inspector
  window.addEventListener('keydown', async (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      document.exitPointerLock();
      await import('@babylonjs/inspector');
      scene.debugLayer.show();
    }
  });
}

// Main menu
const usernameInput = document.getElementById('username') as HTMLInputElement;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;

// Restore saved username
const saved = localStorage.getItem('username');
if (saved) usernameInput.value = saved;
else usernameInput.value = 'Player' + Math.floor(Math.random() * 1000);

const handlePlay = () => {
  const username = usernameInput.value.trim() || 'Player';
  localStorage.setItem('username', username);
  startGame(username);
};

playBtn.addEventListener('click', handlePlay);
usernameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handlePlay();
});
usernameInput.focus();
