import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createFPSCamera } from './camera.js';
import { loadMap } from './map.js';
import { NetworkClient } from './network.js';
import { InputManager } from './input.js';
import { PlayerRenderer } from './players.js';
import { ShootingManager } from './shooting.js';
import { HUD } from './hud.js';
import { PacketType } from 'shared';

const network = new NetworkClient();
let gameStarted = false;

const screens = {
  username: document.getElementById('menu-username') as HTMLElement,
  rooms: document.getElementById('menu-rooms') as HTMLElement,
  create: document.getElementById('menu-create') as HTMLElement,
};
const showScreen = (name: 'username' | 'rooms' | 'create' | 'none') => {
  screens.username.style.display = name === 'username' ? 'flex' : 'none';
  screens.rooms.style.display = name === 'rooms' ? 'flex' : 'none';
  screens.create.style.display = name === 'create' ? 'flex' : 'none';
};

// Show connecting state initially
const loadingEl = document.getElementById('loading')!;
const loadingText = loadingEl.querySelector('div') as HTMLElement;
if (!network.connected) {
  loadingEl.style.display = 'flex';
  loadingText.textContent = 'CONNECTING...';
  showScreen('none');
}
network.onConnect = () => {
  loadingEl.style.display = 'none';
  if (!gameStarted) showScreen('username');
};

// Preload character model in background
let modelPreload: Promise<any> | null = null;
function preloadModel(scene: any) {
  if (!modelPreload) {
    modelPreload = SceneLoader.LoadAssetContainerAsync('/models/', 'player.glb', scene);
  }
  return modelPreload;
}

// Username screen
const usernameInput = document.getElementById('username') as HTMLInputElement;
const continueBtn = document.getElementById('continue-btn') as HTMLButtonElement;
const saved = localStorage.getItem('username');
usernameInput.value = saved || 'Player' + Math.floor(Math.random() * 1000);
usernameInput.focus();

const onContinue = () => {
  const username = usernameInput.value.trim() || 'Player';
  localStorage.setItem('username', username);
  network.username = username;
  document.getElementById('lobby-username')!.textContent = `Logged in as: ${username}`;
  network.send({ type: PacketType.Hello, username } as any);
  showScreen('rooms');
};
continueBtn.addEventListener('click', onContinue);
usernameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') onContinue(); });

// Rooms screen
const roomListEl = document.getElementById('room-list')!;
const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement;
const quickPlayBtn = document.getElementById('quick-play-btn') as HTMLButtonElement;
const showCreateBtn = document.getElementById('show-create-btn') as HTMLButtonElement;

let lastRooms: any[] = [];

network.onRoomList = (rooms) => {
  lastRooms = rooms;
  if (rooms.length === 0) {
    roomListEl.innerHTML = '<div class="room-empty">No rooms available. Create one!</div>';
    return;
  }
  roomListEl.innerHTML = rooms.map(r => {
    const isFull = r.playerCount >= r.maxPlayers;
    return `
      <div class="room-item${isFull ? ' full' : ''}" data-room-id="${r.id}">
        <div class="room-info">
          <div class="room-name">${r.name}</div>
          <div class="room-meta">
            <span class="map-tag">${r.mapName}</span>
            <span class="room-players">${r.playerCount}/${r.maxPlayers}</span>
          </div>
        </div>
        <button data-join="${r.id}" ${isFull ? 'disabled style="opacity:0.5;cursor:not-allowed"' : ''}>${isFull ? 'FULL' : 'JOIN'}</button>
      </div>
    `;
  }).join('');
  roomListEl.querySelectorAll('button[data-join]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const roomId = (btn as HTMLElement).dataset.join!;
      joinRoom(roomId);
    });
  });
};

refreshBtn.addEventListener('click', () => {
  network.send({ type: PacketType.ListRooms } as any);
});

quickPlayBtn.addEventListener('click', () => {
  // Join first available room with space
  const room = lastRooms.find(r => r.playerCount < r.maxPlayers);
  if (room) joinRoom(room.id);
});

showCreateBtn.addEventListener('click', () => showScreen('create'));

// Create room screen
const roomNameInput = document.getElementById('room-name') as HTMLInputElement;
const roomMapSelect = document.getElementById('room-map') as HTMLSelectElement;
const createBtn = document.getElementById('create-btn') as HTMLButtonElement;
const backBtn = document.getElementById('back-btn') as HTMLButtonElement;

createBtn.addEventListener('click', () => {
  const name = roomNameInput.value.trim() || 'New Room';
  const mapName = roomMapSelect.value;
  network.send({ type: PacketType.CreateRoom, name, mapName } as any);
  startGameAfterJoin();
});
backBtn.addEventListener('click', () => showScreen('rooms'));

function joinRoom(roomId: string) {
  network.send({ type: PacketType.JoinRoom, roomId } as any);
  startGameAfterJoin();
}

// Auto-refresh room list every 2 seconds while in lobby
setInterval(() => {
  if (screens.rooms.style.display !== 'none' && network.myId === '') {
    network.send({ type: PacketType.ListRooms } as any);
  }
}, 2000);

async function startGameAfterJoin() {
  if (gameStarted) return;
  gameStarted = true;
  showScreen('none');

  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const loading = document.getElementById('loading')!;
  loading.style.display = 'flex';

  // Wait for server to send PlayerJoined with mapName (max 2s)
  const waitForMap = async () => {
    const start = Date.now();
    while (network.myId === '' && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 50));
    }
  };
  await waitForMap();

  const engine = new Engine(canvas, true);
  const scene = new Scene(engine);

  new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  const sun = new DirectionalLight('sun', new Vector3(-1, -2, -1), scene);
  sun.intensity = 0.8;

  const camera = createFPSCamera(scene, canvas);
  console.log('Loading map:', network.currentMap);
  await loadMap(scene, network.currentMap || 'test_map');

  // Set camera to spawn position from server
  if (network.mySpawn) {
    camera.position.set(network.mySpawn.x, network.mySpawn.y, network.mySpawn.z);
    console.log('Spawned at:', network.mySpawn, 'team:', network.myTeam);
  }

  loading.textContent = 'Loading models...';
  const playerModel = await SceneLoader.LoadAssetContainerAsync('/models/', 'player.glb', scene);
  const models = [playerModel, playerModel];
  loading.style.display = 'none';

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
  network.onRespawn = (pos) => {
    camera.position.set(pos.x, pos.y, pos.z);
  };
  hud.setCamera(camera);

  engine.runRenderLoop(() => {
    input.update();
    playerRenderer.update();
    hud.update(engine);
    scene.render();
  });

  window.addEventListener('resize', () => engine.resize());
  canvas.addEventListener('click', () => canvas.requestPointerLock());

  window.addEventListener('keydown', async (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      document.exitPointerLock();
      await import('@babylonjs/inspector');
      scene.debugLayer.show();
    }
  });
}
