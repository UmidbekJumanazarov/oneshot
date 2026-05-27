import { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, DefaultRenderingPipeline, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createFPSCamera, cameraSettings, applyCameraSettings } from './camera.js';
import { loadMap, pickupMeshes } from './map.js';
import { NetworkClient } from './network.js';
import { InputManager } from './input.js';
import { PlayerRenderer } from './players.js';
import { ShootingManager } from './shooting.js';
import { HUD } from './hud.js';
import { updateListener, uiHover, uiClick, playTakeDamage, playShootAt } from './audio.js';
import { icon, fillIcons } from './icons.js';
import { fillTranslations, setLocale, getLocale, t } from './i18n.js';
import { TouchManager, isMobile, touchSettings, setButtonScale, setupMobileOrientation, toggleButtonEditMode } from './touch.js';
import { applyTouchAim } from './camera.js';
import { PacketType, RoomInfo } from 'shared';

const network = new NetworkClient();
let gameStarted = false;

// Replace data-icon placeholders in HTML with SVG
fillIcons();
fillTranslations();
setupMobileOrientation();
// Localize the rotate overlay if it was created
if (isMobile && (window as any).__updateRotateOverlay) {
  (window as any).__updateRotateOverlay(t('rotateDevice'), t('landscapeRequired'), t('tapToFullscreen'));
}

// Locale switcher (UZ/EN/RU)
function updateLocaleButtons() {
  document.querySelectorAll<HTMLButtonElement>('#locale-switcher button').forEach(b => {
    const isActive = b.dataset.locale === getLocale();
    b.style.background = isActive ? '#c3f400' : 'transparent';
    b.style.color = isActive ? '#161e00' : '#8e9379';
    b.style.borderColor = isActive ? '#c3f400' : 'rgba(255,255,255,0.1)';
  });
}
updateLocaleButtons();
document.querySelectorAll<HTMLButtonElement>('#locale-switcher button').forEach(b => {
  b.addEventListener('click', () => {
    uiClick();
    setLocale(b.dataset.locale as 'en' | 'ru' | 'uz');
    fillTranslations();
    updateLocaleButtons();
    if (isMobile && (window as any).__updateRotateOverlay) {
      (window as any).__updateRotateOverlay(t('rotateDevice'), t('landscapeRequired'), t('tapToFullscreen'));
    }
    // Force room list rebuild
    if (lastRooms.length > 0) {
      network.onRoomList?.(lastRooms);
    }
  });
});

// ─── Lobby Settings Modal ───
function openLobbySettings(): void {
  const container = document.querySelector('#settings-content > div') as HTMLElement;
  if (!container) return;

  // Active tab persisted in localStorage
  const activeTab: 'game' | 'controls' | 'audio' | 'lang' = (localStorage.getItem('settings_tab') as any) || 'controls';

  const sensPercent = Math.round((cameraSettings.sensitivity / 0.002) * 100);
  const touchSensPercent = Math.round((cameraSettings.touchSensitivity / 0.005) * 100);
  const btnScalePercent = Math.round(touchSettings.buttonScale * 100);
  const masterVol = Math.round(parseFloat(localStorage.getItem('vol_master') || '1') * 100);

  const sectionStyle = `padding:0;margin-bottom:24px;`;
  const labelStyle = `font-size:11px;color:#888;letter-spacing:0.2em;margin-bottom:14px;text-transform:uppercase;font-weight:700;`;
  const valStyle = `color:#c3f400;font-weight:700;font-size:13px;`;
  const tabBtn = (id: string, label: string, ic: string) => `
    <button data-tab="${id}" style="
      display:flex;align-items:center;gap:10px;
      width:100%;padding:14px 16px;
      background:${activeTab === id ? 'rgba(195,244,0,0.12)' : 'transparent'};
      border:none;border-left:3px solid ${activeTab === id ? '#c3f400' : 'transparent'};
      color:${activeTab === id ? '#c3f400' : '#888'};
      font-family:'Anton','Impact',sans-serif;font-size:13px;letter-spacing:0.18em;
      cursor:pointer;text-align:left;text-transform:uppercase;min-height:54px;
    ">
      <span data-icon="${ic}" data-icon-size="18" data-icon-color="${activeTab === id ? '#c3f400' : '#888'}"></span>
      ${label}
    </button>
  `;

  const game = `
    <div style="${sectionStyle}">
      <div style="${labelStyle}">${t('crosshair')}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${(['plus','dot','cross','circle','none'] as const).map(s => `
          <button data-ls-cs="${s}" style="flex:1;min-width:80px;padding:14px 8px;background:${cameraSettings.crosshairStyle === s ? 'rgba(195,244,0,0.15)' : 'rgba(255,255,255,0.04)'};border:1px solid ${cameraSettings.crosshairStyle === s ? '#c3f400' : 'rgba(255,255,255,0.08)'};color:${cameraSettings.crosshairStyle === s ? '#c3f400' : '#999'};font-family:'JetBrains Mono',monospace;font-size:11px;letter-spacing:0.1em;cursor:pointer;text-transform:uppercase;min-height:50px;">${s}</button>
        `).join('')}
      </div>
    </div>
  `;

  const controls = `
    ${!isMobile ? `
      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;${labelStyle}">
          <span>${t('mouseSensitivity')}</span>
          <span id="ls-sens-val" style="${valStyle}">${sensPercent}%</span>
        </div>
        <input id="ls-sens-slider" type="range" min="20" max="300" value="${sensPercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>
    ` : `
      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;${labelStyle}">
          <span>${t('touchSensitivity')}</span>
          <span id="ls-touch-val" style="${valStyle}">${touchSensPercent}%</span>
        </div>
        <input id="ls-touch-slider" type="range" min="20" max="300" value="${touchSensPercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>

      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;${labelStyle}">
          <span>${t('buttonSize')}</span>
          <span id="ls-scale-val" style="${valStyle}">${btnScalePercent}%</span>
        </div>
        <input id="ls-scale-slider" type="range" min="60" max="160" value="${btnScalePercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>

      <div style="${sectionStyle}">
        <div style="${labelStyle}">${t('customizeButtons')}</div>
        ${settingsReturnTo === 'pause' ? `
          <button id="ls-customize-btn" style="background:transparent;border:1px solid rgba(195,244,0,0.5);color:#c3f400;width:100%;padding:14px 0;font-family:'Anton','Impact',sans-serif;font-size:14px;letter-spacing:0.18em;cursor:pointer;text-transform:uppercase;min-height:50px;">${t('customizeButtons')}</button>
        ` : `
          <div style="font-size:12px;color:#888;line-height:1.5;">${t('availableInGame')}</div>
        `}
      </div>
    `}
  `;

  const audio = `
    <div style="${sectionStyle}">
      <div style="display:flex;justify-content:space-between;${labelStyle}">
        <span>MASTER VOLUME</span>
        <span id="ls-vol-val" style="${valStyle}">${masterVol}%</span>
      </div>
      <input id="ls-vol-slider" type="range" min="0" max="100" value="${masterVol}" style="width:100%;accent-color:#c3f400;height:36px;" />
    </div>
  `;

  const lang = `
    <div style="${sectionStyle}">
      <div style="${labelStyle}">LANGUAGE</div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(['en','ru','uz'] as const).map(l => `
          <button data-ls-lang="${l}" style="
            text-align:left;padding:16px 18px;
            background:${getLocale() === l ? 'rgba(195,244,0,0.12)' : 'rgba(255,255,255,0.04)'};
            border:1px solid ${getLocale() === l ? '#c3f400' : 'rgba(255,255,255,0.08)'};
            color:${getLocale() === l ? '#c3f400' : '#bbb'};
            font-family:'JetBrains Mono',monospace;font-size:13px;letter-spacing:0.15em;
            cursor:pointer;min-height:54px;display:flex;align-items:center;gap:14px;">
            <span style="font-family:'Anton',sans-serif;font-size:18px;width:32px;">${l.toUpperCase()}</span>
            <span style="opacity:0.7;font-size:11px;">${l === 'en' ? 'English' : l === 'ru' ? 'Русский' : 'Oʻzbekcha'}</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;

  const content = activeTab === 'game' ? game
    : activeTab === 'controls' ? controls
    : activeTab === 'audio' ? audio
    : lang;

  container.innerHTML = `
    <div style="display:flex;width:100%;max-width:1100px;min-height:480px;background:rgba(19,19,24,0.6);border:1px solid rgba(255,255,255,0.06);">
      <!-- Left tabs -->
      <div id="ls-tabs" style="width:220px;flex-shrink:0;border-right:1px solid rgba(255,255,255,0.06);padding:12px 0;display:flex;flex-direction:column;background:rgba(0,0,0,0.3);">
        ${tabBtn('controls', 'CONTROLS', 'gamepad')}
        ${tabBtn('game', 'GAMEPLAY', 'crosshair')}
        ${tabBtn('audio', 'AUDIO', 'volume')}
        ${tabBtn('lang', 'LANGUAGE', 'globe')}
      </div>
      <!-- Right content -->
      <div style="flex:1;padding:32px 36px;overflow-y:auto;">
        ${content}
      </div>
    </div>
  `;

  // Re-fill icons after innerHTML
  fillIcons();
  showScreen('settings');

  // Tab clicks
  container.querySelectorAll<HTMLElement>('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      uiClick();
      const tab = btn.dataset.tab as 'game' | 'controls' | 'audio' | 'lang';
      localStorage.setItem('settings_tab', tab);
      openLobbySettings();
    });
  });

  // Wire form controls based on active tab
  if (activeTab === 'controls') {
    if (isMobile) {
      const ts = container.querySelector('#ls-touch-slider') as HTMLInputElement;
      const tv = container.querySelector('#ls-touch-val') as HTMLElement;
      ts?.addEventListener('input', () => {
        const pct = parseInt(ts.value);
        cameraSettings.touchSensitivity = (pct / 100) * 0.005;
        localStorage.setItem('cam_touch_sens', String(cameraSettings.touchSensitivity));
        tv.textContent = `${pct}%`;
      });
      const ss = container.querySelector('#ls-scale-slider') as HTMLInputElement;
      const sv = container.querySelector('#ls-scale-val') as HTMLElement;
      ss?.addEventListener('input', () => {
        const pct = parseInt(ss.value);
        setButtonScale(pct / 100);
        sv.textContent = `${pct}%`;
      });
      const cbtn = container.querySelector('#ls-customize-btn') as HTMLElement;
      cbtn?.addEventListener('click', () => {
        uiClick();
        // Close settings + pause, enter edit mode
        screens.settings.style.display = 'none';
        if (activePauseOverlay) activePauseOverlay.style.display = 'none';
        toggleButtonEditMode();
      });
    } else {
      const sens = container.querySelector('#ls-sens-slider') as HTMLInputElement;
      const sv = container.querySelector('#ls-sens-val') as HTMLElement;
      sens?.addEventListener('input', () => {
        const pct = parseInt(sens.value);
        cameraSettings.sensitivity = (pct / 100) * 0.002;
        localStorage.setItem('cam_sens', String(cameraSettings.sensitivity));
        sv.textContent = `${pct}%`;
      });
    }
  }

  if (activeTab === 'game') {
    container.querySelectorAll<HTMLElement>('[data-ls-cs]').forEach(btn => {
      btn.addEventListener('click', () => {
        uiClick();
        const styleName = btn.dataset.lsCs as 'plus' | 'dot' | 'cross' | 'circle' | 'none';
        cameraSettings.crosshairStyle = styleName;
        localStorage.setItem('crosshair_style', styleName);
        // Apply immediately if HUD exists (in-game)
        (window as any).__hud?.rebuildCrosshair?.();
        openLobbySettings();
      });
    });
  }

  if (activeTab === 'audio') {
    const vs = container.querySelector('#ls-vol-slider') as HTMLInputElement;
    const vv = container.querySelector('#ls-vol-val') as HTMLElement;
    vs?.addEventListener('input', () => {
      const pct = parseInt(vs.value);
      const v = pct / 100;
      localStorage.setItem('vol_master', String(v));
      // Apply to audio module if exposed
      (window as any).__setMasterVolume?.(v);
      vv.textContent = `${pct}%`;
    });
  }

  if (activeTab === 'lang') {
    container.querySelectorAll<HTMLElement>('[data-ls-lang]').forEach(btn => {
      btn.addEventListener('click', () => {
        uiClick();
        const lang = btn.dataset.lsLang as 'en' | 'ru' | 'uz';
        setLocale(lang);
        fillTranslations();
        updateLocaleButtons();
        if (isMobile && (window as any).__updateRotateOverlay) {
          (window as any).__updateRotateOverlay(t('rotateDevice'), t('landscapeRequired'), t('tapToFullscreen'));
        }
        openLobbySettings();
      });
    });
  }
}

// Where to return after closing the full-screen settings page
let settingsReturnTo: 'pause' | 'rooms' = 'rooms';
// Holder for the running pause overlay (set by createPauseMenu via game start)
let activePauseOverlay: HTMLElement | null = null;

document.getElementById('settings-back-btn')?.addEventListener('click', () => {
  uiClick();
  if (settingsReturnTo === 'pause' && activePauseOverlay) {
    screens.settings.style.display = 'none';
    activePauseOverlay.style.display = 'flex';
  } else {
    showScreen('rooms');
  }
});
document.getElementById('lobby-settings-btn')?.addEventListener('click', () => { uiClick(); settingsReturnTo = 'rooms'; openLobbySettings(); });
document.getElementById('mobile-lobby-settings')?.addEventListener('click', () => { uiClick(); settingsReturnTo = 'rooms'; openLobbySettings(); });

// Mobile icon sidebar
function setActiveMobileTab(tab: 'home' | 'create' | 'settings'): void {
  document.querySelectorAll<HTMLElement>('.msb').forEach(b => {
    const isActive = b.dataset.mtab === tab;
    b.style.color = isActive ? '#c3f400' : '#888';
    b.style.borderLeft = isActive ? '3px solid #c3f400' : '3px solid transparent';
    b.style.marginLeft = '-3px';
    const ic = b.querySelector('[data-icon]') as HTMLElement;
    if (ic) ic.dataset.iconColor = isActive ? '#c3f400' : '#888';
  });
  fillIcons();
}

document.querySelectorAll<HTMLElement>('#mobile-icon-sidebar .msb').forEach(btn => {
  btn.addEventListener('click', () => {
    uiClick();
    const tab = btn.dataset.mtab as 'home' | 'create' | 'settings';
    if (tab === 'home') {
      setActiveMobileTab('home');
      showScreen('rooms');
    } else if (tab === 'create') {
      setActiveMobileTab('home');
      const cm = document.getElementById('create-modal') as HTMLElement;
      cm.style.display = 'flex';
      (document.getElementById('room-name') as HTMLInputElement)?.focus();
    } else if (tab === 'settings') {
      setActiveMobileTab('settings');
      settingsReturnTo = 'rooms';
      openLobbySettings();
    }
  });
});

const screens = {
  rooms: document.getElementById('menu-rooms') as HTMLElement,
  settings: document.getElementById('menu-settings') as HTMLElement,
};
const showScreen = (name: 'rooms' | 'settings' | 'none') => {
  screens.rooms.style.display = name === 'rooms' ? 'flex' : 'none';
  screens.settings.style.display = name === 'settings' ? 'flex' : 'none';
};

// Loading screen
const loadingEl = document.getElementById('loading')!;
const loadingTextEl = document.getElementById('loading-text') as HTMLElement;
if (!network.connected) {
  loadingEl.style.display = 'flex';
  loadingTextEl.textContent = t('connecting');
  showScreen('none');
}
network.onConnect = () => {
  loadingEl.style.display = 'none';
  if (gameStarted) return;
  // Always go straight to lobby - name is editable in sidebar
  const savedName = localStorage.getItem('username') || 'guest_' + Math.floor(Math.random() * 9000 + 1000);
  network.username = savedName;
  localStorage.setItem('username', savedName);
  lobbyUsernameInput.value = savedName;
  network.send({ type: PacketType.Hello, username: savedName });
  showScreen('rooms');
};

// On disconnect mid-game - reload page to start fresh (avoid stale identity/state)
network.onDisconnect = () => {
  if (gameStarted) {
    setTimeout(() => location.reload(), 500);
  }
};

// ─── LOBBY USERNAME (in sidebar) ───
const lobbyUsernameInput = document.getElementById('lobby-username-input') as HTMLInputElement;

// Update name from lobby input
lobbyUsernameInput.addEventListener('change', () => {
  const newName = lobbyUsernameInput.value.trim() || 'guest';
  localStorage.setItem('username', newName);
  network.username = newName;
});

// ─── LOBBY ROOMS LIST ───
const roomAreaEl = document.getElementById('room-area')!;
const quickPlayBtn = document.getElementById('quick-play-btn') as HTMLButtonElement;
const statOnline = document.getElementById('stat-online')!;
const statRooms = document.getElementById('stat-rooms')!;

let lastRooms: RoomInfo[] = [];

network.onRoomList = (rooms) => {
  lastRooms = rooms;

  // Update stats
  const totalPlayers = rooms.reduce((s, r) => s + r.playerCount, 0);
  statOnline.textContent = String(totalPlayers);
  statRooms.textContent = String(rooms.length);

  if (rooms.length === 0) {
    roomAreaEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">${icon('target', 64, '#c3f400')}</div>
        <div class="empty-title">${t('noRooms')}</div>
        <div class="empty-text">${t('noRoomsDesc')}</div>
      </div>`;
    return;
  }

  roomAreaEl.innerHTML = rooms.map(r => {
    const full = r.playerCount >= r.maxPlayers;
    const mapDisplay = r.mapName.replace('_', ' ').toUpperCase();
    const blue = r.blueCount ?? 0;
    const red = r.redCount ?? 0;
    const preview = mapPreview(r.mapName);
    return `
      <div class="room-card${full ? ' full' : ''}" data-room-id="${r.id}">
        <div class="map-preview" style="width:48px;height:48px;background:${preview.bg};border:1px solid rgba(255,255,255,0.1);border-radius:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:#fff;">${icon(preview.iconName, 24, '#fff')}</div>
        <div class="room-info">
          <div class="room-name">${r.name}</div>
          <div class="room-meta">
            <span style="font-size:9px;color:#888;letter-spacing:0.15em;font-weight:700;">${mapDisplay}</span>
            <span style="margin:0 8px;color:rgba(255,255,255,0.15);">|</span>
            <span style="color:#00bcd4;">●×${blue}</span>
            <span style="margin:0 6px;color:rgba(255,255,255,0.2);">vs</span>
            <span style="color:#ff571a;">●×${red}</span>
          </div>
        </div>
        <div style="text-align:right;">
          <div class="room-count">${r.playerCount}/${r.maxPlayers}</div>
          <div class="room-count-lbl">${t('players')}</div>
        </div>
        ${!full ? `<div class="room-join-btn">${t('join')} ▶</div>` : `<div class="room-join-btn" style="border-color:#666;color:#666;">${t('full')}</div>`}
      </div>`;
  }).join('');
  roomAreaEl.querySelectorAll('.room-card:not(.full)').forEach(card => {
    card.addEventListener('click', () => {
      const id = (card as HTMLElement).dataset.roomId!;
      uiClick();
      joinRoom(id);
    });
    card.addEventListener('mouseenter', () => uiHover());
  });
};

function mapPreview(mapName: string): { bg: string; iconName: 'crosshair' | 'shield' | 'target' | 'flame' } {
  switch (mapName) {
    case 'dustfield': return { bg: 'linear-gradient(135deg,#c19a52,#7a5e2a)', iconName: 'flame' };
    case 'bunker':    return { bg: 'linear-gradient(135deg,#2a1a20,#0f0808)', iconName: 'shield' };
    case 'test_map':  return { bg: 'linear-gradient(135deg,#454858,#262830)', iconName: 'crosshair' };
    default:          return { bg: 'linear-gradient(135deg,#333,#111)', iconName: 'target' };
  }
}

quickPlayBtn.addEventListener('click', () => {
  uiClick();
  const room = lastRooms.find(r => r.playerCount < r.maxPlayers);
  if (room) joinRoom(room.id);
});
quickPlayBtn.addEventListener('mouseenter', () => uiHover());

// Mobile hero buttons mirror the desktop sidebar buttons
const mobileQuickPlay = document.getElementById('mobile-quick-play');
const mobileCreateRoom = document.getElementById('mobile-create-room');
const mobileUsernameInput = document.getElementById('mobile-username-input') as HTMLInputElement;

mobileQuickPlay?.addEventListener('click', () => {
  uiClick();
  const room = lastRooms.find(r => r.playerCount < r.maxPlayers);
  if (room) joinRoom(room.id);
});

// Sync mobile username with main username field both ways
if (mobileUsernameInput && lobbyUsernameInput) {
  mobileUsernameInput.value = lobbyUsernameInput.value;
  mobileUsernameInput.addEventListener('input', () => {
    lobbyUsernameInput.value = mobileUsernameInput.value;
    lobbyUsernameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  lobbyUsernameInput.addEventListener('input', () => {
    mobileUsernameInput.value = lobbyUsernameInput.value;
  });
}

// Mobile locale buttons
document.querySelectorAll<HTMLButtonElement>('[data-mobile-locale]').forEach(b => {
  const updateActive = () => {
    document.querySelectorAll<HTMLButtonElement>('[data-mobile-locale]').forEach(btn => {
      const isActive = btn.dataset.mobileLocale === getLocale();
      btn.style.background = isActive ? '#c3f400' : 'transparent';
      btn.style.color = isActive ? '#161e00' : '#8e9379';
      btn.style.borderColor = isActive ? '#c3f400' : 'rgba(255,255,255,0.08)';
    });
  };
  updateActive();
  b.addEventListener('click', () => {
    uiClick();
    setLocale(b.dataset.mobileLocale as 'en' | 'ru' | 'uz');
    fillTranslations();
    updateLocaleButtons();
    updateActive();
    if (isMobile && (window as any).__updateRotateOverlay) {
      (window as any).__updateRotateOverlay(t('rotateDevice'), t('landscapeRequired'), t('tapToFullscreen'));
    }
    if (lastRooms.length > 0) network.onRoomList?.(lastRooms);
  });
});

// ─── CREATE ROOM ───
const roomNameInput = document.getElementById('room-name') as HTMLInputElement;
const roomMapSelect = document.getElementById('room-map') as HTMLSelectElement;
const createBtn = document.getElementById('create-btn') as HTMLButtonElement;
const openCreateBtn = document.getElementById('open-create-btn') as HTMLButtonElement;
const createCancelBtn = document.getElementById('create-cancel-btn') as HTMLButtonElement;
const createModal = document.getElementById('create-modal') as HTMLElement;

openCreateBtn.addEventListener('click', () => {
  uiClick();
  createModal.style.display = 'flex';
  roomNameInput.focus();
});
openCreateBtn.addEventListener('mouseenter', () => uiHover());

mobileCreateRoom?.addEventListener('click', () => {
  uiClick();
  createModal.style.display = 'flex';
  roomNameInput.focus();
});

createCancelBtn.addEventListener('click', () => {
  uiClick();
  createModal.style.display = 'none';
});

createBtn.addEventListener('click', () => {
  uiClick();
  const name = roomNameInput.value.trim() || `Protocol ${Math.floor(Math.random() * 999)}`;
  const mapName = roomMapSelect.value;
  const durationMin = selectedDuration;
  network.send({ type: PacketType.CreateRoom, name, mapName, durationMin });
  createModal.style.display = 'none';
  startGameAfterJoin();
});
createBtn.addEventListener('mouseenter', () => uiHover());
roomNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBtn.click();
  if (e.key === 'Escape') createModal.style.display = 'none';
});

// Duration picker
let selectedDuration = 10;
const durationButtons = document.querySelectorAll<HTMLButtonElement>('#duration-picker button');
durationButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    uiClick();
    selectedDuration = parseInt(btn.dataset.duration!);
    durationButtons.forEach(b => {
      const isActive = b === btn;
      b.style.background = isActive ? 'rgba(195,244,0,0.2)' : 'rgba(255,255,255,0.05)';
      b.style.borderColor = isActive ? '#c3f400' : 'rgba(255,255,255,0.1)';
      b.style.color = isActive ? '#c3f400' : '#aab';
    });
  });
});

function joinRoom(roomId: string) {
  network.send({ type: PacketType.JoinRoom, roomId });
  startGameAfterJoin();
}

// Auto-refresh room list every 2 seconds while in lobby
let lobbyRefreshInterval: number = window.setInterval(() => {
  if (gameStarted) {
    clearInterval(lobbyRefreshInterval);
    return;
  }
  if (screens.rooms.style.display !== 'none' && network.myId === '') {
    network.send({ type: PacketType.ListRooms });
  }
}, 2000);

async function startGameAfterJoin() {
  if (gameStarted) return;
  gameStarted = true;
  showScreen('none');

  // Try lock orientation to landscape on mobile
  if (isMobile) {
    try {
      if ((screen.orientation as any)?.lock) {
        await (screen.orientation as any).lock('landscape').catch(() => {});
      }
      // Try fullscreen on first user gesture
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {}
  }

  // Remove focus from any input field so WSAD goes to game
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }

  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  canvas.tabIndex = 0;
  canvas.focus();

  loadingEl.style.display = 'flex';
  loadingTextEl.textContent = t('waitingServer');

  // Wait for server to send PlayerJoined with mapName (max 2s)
  const waitForMap = async () => {
    const start = Date.now();
    while (network.myId === '' && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 50));
    }
  };
  await waitForMap();

  loadingTextEl.textContent = t('buildingWorld');

  const engine = new Engine(canvas, true);
  // Use device pixel ratio for crisp rendering on high-DPI displays.
  // On mobile - cap and downscale slightly for performance.
  const dpr = window.devicePixelRatio || 1;
  if (isMobile) {
    // Mobile: 1/1.0 of DPR (full resolution) but cap DPR at 1.5 for perf
    engine.setHardwareScalingLevel(1 / Math.min(1.5, dpr));
  } else {
    // Desktop: render at full DPR (cap at 2 to limit GPU cost on 4K retina)
    engine.setHardwareScalingLevel(1 / Math.min(2, dpr));
  }
  const scene = new Scene(engine);
  // Scene-level optimizations
  scene.skipPointerMovePicking = true; // we don't use hover picking
  scene.blockMaterialDirtyMechanism = true; // we set materials once, don't recompute

  // dust2 atmosphere — sky-blue background
  scene.clearColor.set(0.65, 0.72, 0.78, 1.0);

  // Hemispheric ambient — bright neutral daylight (textures already warm-colored)
  const ambient = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  ambient.intensity = 1.0;
  ambient.diffuse = new Color3(1.0, 1.0, 0.95);
  ambient.groundColor = new Color3(0.5, 0.45, 0.35);

  // Directional sun — slight warm tone, daytime angle
  const sun = new DirectionalLight('sun', new Vector3(-0.4, -0.8, -0.5), scene);
  sun.intensity = 0.8;
  sun.diffuse = new Color3(1, 0.97, 0.88);
  sun.specular = new Color3(0.3, 0.3, 0.25);

  // ─── SKYBOX (dust2 horizon - gradient from blue top to warm haze) ───
  const skyboxSize = 200;
  const skybox = MeshBuilder.CreateBox('skybox', { size: skyboxSize }, scene);
  skybox.infiniteDistance = true;
  const skyMat = new StandardMaterial('skyMat', scene);
  skyMat.backFaceCulling = false; // render from inside
  skyMat.disableLighting = true;
  // Gradient texture: top blue, horizon warm haze
  const skyTex = new DynamicTexture('skyGradient', { width: 16, height: 256 }, scene, false);
  const skyCtx = skyTex.getContext() as CanvasRenderingContext2D;
  const grad = skyCtx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#9eb6d2');   // sky blue top
  grad.addColorStop(0.55, '#cdc4a6'); // hazy mid
  grad.addColorStop(1.0, '#dfc99a');   // warm sand horizon
  skyCtx.fillStyle = grad;
  skyCtx.fillRect(0, 0, 16, 256);
  skyTex.update();
  skyMat.diffuseTexture = skyTex;
  skyMat.emissiveTexture = skyTex; // self-lit, ignores scene light
  skyMat.diffuseColor = new Color3(0, 0, 0);
  skybox.material = skyMat;
  skybox.isPickable = false;

  const camera = createFPSCamera(scene, canvas);

  // DefaultRenderingPipeline: FXAA + subtle bloom on emissives (tracers, pickups)
  // Skip on mobile - GPU expensive
  if (!isMobile) {
    const pipeline = new DefaultRenderingPipeline('pipeline', true, scene, [camera]);
    pipeline.fxaaEnabled = true;
    pipeline.samples = 4; // MSAA 4x for sharp edges (only on desktop)
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.85;
    pipeline.bloomWeight = 0.25;
    pipeline.bloomKernel = 24;
    pipeline.bloomScale = 0.5;
    // Image processing - dust2 warm tone + slight contrast boost
    pipeline.imageProcessing.contrast = 1.15;
    pipeline.imageProcessing.exposure = 1.05;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.colorCurvesEnabled = true;
    if (pipeline.imageProcessing.colorCurves) {
      // Slight warm tint - boost reds/yellows in midtones
      pipeline.imageProcessing.colorCurves.globalSaturation = 110; // slightly more colorful
      pipeline.imageProcessing.colorCurves.midtonesHue = 30; // warm bias
      pipeline.imageProcessing.colorCurves.midtonesDensity = 8;
    }
    // Subtle sharpen (helps low-res CS textures)
    pipeline.sharpenEnabled = true;
    pipeline.sharpen.edgeAmount = 0.3;
    pipeline.sharpen.colorAmount = 1.0;

    // SSAO - ambient occlusion in corners and contact shadows under crates
    import('@babylonjs/core').then(({ SSAO2RenderingPipeline }) => {
      const ssao = new SSAO2RenderingPipeline('ssao', scene, 0.75, [camera]);
      ssao.radius = 1.0;
      ssao.totalStrength = 1.0;
      ssao.expensiveBlur = false;
      ssao.samples = 8;
      ssao.maxZ = 100;
      ssao.minZAspect = 0.5;
    }).catch(() => {});
  }
  console.log('Loading map:', network.currentMap);
  await loadMap(scene, network.currentMap || 'test_map');

  if (network.mySpawn) {
    camera.position.set(network.mySpawn.x, network.mySpawn.y, network.mySpawn.z);
    // Look toward map center (0, 0, 0)
    const dx = 0 - network.mySpawn.x;
    const dz = 0 - network.mySpawn.z;
    camera.rotation.y = Math.atan2(dx, dz);
    console.log('Spawned at:', network.mySpawn, 'team:', network.myTeam);
  }

  loadingTextEl.textContent = t('loadingAssets');
  const playerModel = await SceneLoader.LoadAssetContainerAsync('/models/', 'player.glb', scene);
  const models = [playerModel, playerModel];
  loadingEl.style.display = 'none';

  const input = new InputManager(camera, network);
  const playerRenderer = new PlayerRenderer(scene, network, models);
  const shooting = new ShootingManager(scene, camera, network, playerRenderer);
  const hud = new HUD(network);
  hud.shooting = shooting;
  (window as any).__hud = hud; // expose so settings can rebuild crosshair

  // Mobile: instantiate touch controls and wire to input/shooting
  const touchManager = isMobile ? new TouchManager() : null;
  if (touchManager) {
    input.touch = touchManager;
    shooting.touch = {
      isFiring: () => touchManager.isFiring(),
      consumeReload: () => touchManager.consumeReload(),
    };
  }

  network.onReconcile = (pos) => input.reconcile(pos);
  network.onHit = (targetId, damage) => {
    hud.showHitMarker();
    // Project remote player world position to screen for floating damage number
    const remotes = playerRenderer.getRemotePlayers();
    const remote = remotes.get(targetId);
    if (remote) {
      const worldPos = remote.root.position.clone();
      worldPos.y += 1.5; // offset upward to head
      const scrCoords = Vector3.Project(
        worldPos,
        Matrix.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
      );
      hud.showDamageNumber(scrCoords.x, scrCoords.y, damage, damage >= 100);
    }
  };
  network.onKill = (killerId, victimId) => hud.addKill(killerId, victimId);
  network.onDamaged = (fromX, fromZ) => {
    hud.showDamageIndicator(fromX, fromZ);
    playTakeDamage();
    if ('vibrate' in navigator) navigator.vibrate(50);
  };
  network.onRoundEnd = (winner, blue, red) => hud.showRoundEnd(winner, blue, red);
  network.onRoundEndDetail = (winner, blue, red, topPlayers, mvpId) => hud.showRoundEnd(winner, blue, red, topPlayers, mvpId);
  network.onStreak = (kind, username, isMe) => hud.showStreak(kind, username, isMe);
  network.onRemoteShot = (pos) => playShootAt(pos.x, pos.y + 1, pos.z);
  network.onRoundStart = () => hud.hideRoundEnd();
  network.onMapChange = (mapName) => loadMap(scene, mapName);
  network.onRespawn = (pos) => {
    camera.position.set(pos.x, pos.y, pos.z);
    // Face map center
    const dx = 0 - pos.x;
    const dz = 0 - pos.z;
    camera.rotation.y = Math.atan2(dx, dz);
    camera.rotation.x = 0;
    hud.hideDeath();
  };
  network.onMyDeath = (killerName) => {
    hud.showDeath(killerName);
    document.exitPointerLock();
  };
  network.onPickupState = (pickups) => {
    for (const p of pickups) {
      const mesh = pickupMeshes.get(p.id);
      if (mesh) mesh.setEnabled(p.active);
    }
  };
  hud.setCamera(camera);

  // Pre-warm: force shader compilation by rendering a few frames before
  // the main loop starts. Otherwise first appearance of each new mesh/material
  // causes a 50-200ms shader compile spike, leading to 120->60 FPS jitter.
  scene.executeWhenReady(() => {
    // Trigger ready - all currently loaded materials will compile here
    for (let i = 0; i < 3; i++) scene.render();

    // Auto-adapt quality if FPS drops
    // Targets 50 FPS; gracefully degrades by reducing render res, post-fx, etc.
    import('@babylonjs/core').then(({
      SceneOptimizer, SceneOptimizerOptions,
      HardwareScalingOptimization, PostProcessesOptimization, ParticlesOptimization,
    }) => {
      const opts = new SceneOptimizerOptions(50, 2000); // 50fps target, check every 2s
      opts.optimizations.push(new PostProcessesOptimization(0));
      opts.optimizations.push(new ParticlesOptimization(1));
      opts.optimizations.push(new HardwareScalingOptimization(2, 1.5, 0.25));
      SceneOptimizer.OptimizeAsync(scene, opts);
    }).catch(() => { /* skip optimizer if not available */ });
  });

  engine.runRenderLoop(() => {
    input.update();
    playerRenderer.update();
    hud.update(engine);
    applyCameraSettings(camera);
    if (touchManager) {
      const d = touchManager.consumeAimDelta();
      applyTouchAim(camera, d.dx, d.dy);
    }
    // Update audio listener to camera (so spatial sounds are positioned correctly)
    const fwd = camera.getForwardRay().direction;
    updateListener(camera.position.x, camera.position.y, camera.position.z, fwd.x, fwd.y, fwd.z);
    scene.render();
  });

  window.addEventListener('resize', () => engine.resize());
  canvas.addEventListener('click', () => {
    if (!pauseVisible && !isMobile) canvas.requestPointerLock();
  });

  // Pause menu
  const pauseMenu = createPauseMenu(() => {
    // Continue
    setPauseVisible(false);
    if (!isMobile) canvas.requestPointerLock();
  }, () => {
    // Leave room
    location.reload();
  }, () => {
    // Crosshair changed
    hud.rebuildCrosshair();
  });
  activePauseOverlay = pauseMenu;
  let pauseVisible = false;
  const setPauseVisible = (v: boolean) => {
    pauseVisible = v;
    pauseMenu.style.display = v ? 'flex' : 'none';
  };

  // Mobile: floating gear button (top-right) to open pause menu
  if (isMobile) {
    const gearBtn = document.createElement('div');
    gearBtn.id = 'mobile-menu-btn';
    gearBtn.style.cssText = `
      position:fixed;top:14px;right:14px;width:44px;height:44px;
      border-radius:50%;background:rgba(0,0,0,0.5);border:1px solid rgba(195,244,0,0.4);
      display:flex;align-items:center;justify-content:center;
      z-index:60;pointer-events:auto;cursor:pointer;
      backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);
      user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;
    `;
    gearBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#c3f400" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
    document.body.appendChild(gearBtn);

    const onTap = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      setPauseVisible(!pauseVisible);
    };
    gearBtn.addEventListener('touchstart', onTap, { passive: false });
    gearBtn.addEventListener('click', onTap);
  }

  window.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (pauseVisible) {
        setPauseVisible(false);
        if (!isMobile) canvas.requestPointerLock();
      } else {
        setPauseVisible(true);
        document.exitPointerLock();
      }
    }
    if (e.key === 'F1') {
      e.preventDefault();
      document.exitPointerLock();
      await import('@babylonjs/inspector');
      scene.debugLayer.show();
    }
  });
}

function createPauseMenu(onContinue: () => void, onLeave: () => void, _onCrosshairChange?: () => void): HTMLElement {
  const overlay = document.createElement('div');
  overlay.style.cssText = `position:fixed;inset:0;display:none;align-items:center;justify-content:center;z-index:50;background:rgba(0,0,0,0.7);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);font-family:'JetBrains Mono',monospace;`;

  overlay.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;align-items:stretch;background:rgba(19,19,24,0.92);border:1px solid rgba(255,255,255,0.08);padding:36px 44px;min-width:340px;box-shadow:0 20px 60px rgba(0,0,0,0.5);">
      <div style="text-align:center;margin-bottom:8px;">
        <div style="font-size:10px;letter-spacing:0.4em;color:#c3f400;opacity:0.7;display:inline-flex;align-items:center;gap:6px;">${icon('pause', 12, '#c3f400')} ${t('gamePaused')}</div>
        <div style="font-family:'Anton','Impact',sans-serif;font-size:42px;letter-spacing:0.15em;color:#fff;line-height:1;margin:6px 0 0;">${t('paused')}</div>
      </div>

      <button id="pause-continue" style="background:#c3f400;border:none;padding:14px 0;width:100%;font-family:'Anton','Impact',sans-serif;font-size:18px;letter-spacing:0.15em;color:#161e00;cursor:pointer;box-shadow:0 0 20px rgba(195,244,0,0.3);display:inline-flex;align-items:center;justify-content:center;gap:8px;">${icon('play', 18, '#161e00')} ${t('continue')}</button>

      <button id="pause-settings" style="background:transparent;border:1px solid rgba(255,255,255,0.2);padding:14px 0;width:100%;font-family:'Anton','Impact',sans-serif;font-size:16px;letter-spacing:0.15em;color:#fff;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;">${icon('settings', 16, '#fff')} ${t('settings')}</button>

      <button id="pause-leave" style="background:transparent;border:1px solid rgba(255,87,26,0.5);padding:14px 0;width:100%;font-family:'Anton','Impact',sans-serif;font-size:18px;letter-spacing:0.15em;color:#ff571a;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;">${icon('logout', 18, '#ff571a')} ${t('leaveRoom')}</button>
      <div style="text-align:center;font-size:10px;color:#666;letter-spacing:0.2em;margin-top:4px;">${t('escClose')}</div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('#pause-continue')!.addEventListener('click', onContinue);
  overlay.querySelector('#pause-leave')!.addEventListener('click', onLeave);
  overlay.querySelector('#pause-settings')!.addEventListener('click', () => {
    // Hide pause overlay, open full-screen settings; back returns to pause
    overlay.style.display = 'none';
    settingsReturnTo = 'pause';
    openLobbySettings();
  });

  return overlay;
}
