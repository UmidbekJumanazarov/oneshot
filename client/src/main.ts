import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3 } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createFPSCamera } from './camera.js';
import { createMap } from './map.js';
import { NetworkClient } from './network.js';
import { InputManager } from './input.js';
import { PlayerRenderer } from './players.js';
import { ShootingManager } from './shooting.js';
import { HUD } from './hud.js';

const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);

new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
const sun = new DirectionalLight('sun', new Vector3(-1, -2, -1), scene);
sun.intensity = 0.8;

const camera = createFPSCamera(scene, canvas);
createMap(scene);

const network = new NetworkClient();
const input = new InputManager(camera, network);
const playerRenderer = new PlayerRenderer(scene, network);
const shooting = new ShootingManager(scene, camera, network);
const hud = new HUD(network);

// Wire up callbacks
network.onReconcile = (pos) => input.reconcile(pos);
network.onHit = () => hud.showHitMarker();
network.onKill = (killerId, victimId) => hud.addKill(killerId, victimId);
network.onDamaged = (fromX, fromZ) => hud.showDamageIndicator(fromX, fromZ);
hud.setCamera(camera);

engine.runRenderLoop(() => {
  input.update();
  playerRenderer.update();
  hud.update(engine);
  scene.render();
});

window.addEventListener('resize', () => engine.resize());
canvas.addEventListener('click', () => canvas.requestPointerLock());
