import './index.css';
import { setupLobbyDOM } from './ui/lobby.js';

// Initialize the DOM elements before main.ts queries them
setupLobbyDOM();

import type { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture, Texture } from '@babylonjs/core';

import { cameraSettings } from './settings.js';
import { getGfxSetting, setGfxSetting, GfxSetting } from './gfxSettings.js';
import type { createFPSCamera, applyCameraSettings } from './camera.js';
import type { SpectatorCamera } from './spectator.js';
import type { loadMap, toggleCollisionDebug } from './map.js';
let mapModule: any;
import { drawMapPreview } from './mapPreview.js';
import { NetworkClient } from './network.js';
import type { InputManager } from './input.js';
import type { PlayerRenderer } from './players.js';
import type { ShootingManager } from './shooting.js';
import type { HUD } from './hud.js';
import { updateListener, uiHover, uiClick, playTakeDamage, playShootAt, playReloadAt } from './audio.js';
import { icon, fillIcons } from './icons.js';
import { fillTranslations, setLocale, getLocale, t } from './i18n.js';
import { TouchManager, isMobile, touchSettings, setButtonScale, setupMobileOrientation, toggleButtonEditMode, ensureFullscreenLandscape } from './touch.js';


import { PacketType, RoomInfo, SKIN_PRICES } from 'shared';

// Preallocated vectors for the per-frame audio listener update (avoid GC) are now inside startGameAfterJoin

const network = new NetworkClient();

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || '';
const httpUrl = serverUrl 
  ? serverUrl.replace('ws://', 'http://').replace('wss://', 'https://')
  : `http://${location.hostname}:9001`;

// Fetch map catalog via HTTP cache so WebSocket doesn't waste bandwidth
fetch(`${httpUrl}/api/maps`)
  .then(r => r.json())
  .then(maps => {
    network.mapsCatalog = maps;
    const host = document.getElementById('lobby-create-host');
    if (host && host.style.display !== 'none') renderMapPickerGrid();
  })
  .catch(err => console.error('Failed to load map catalog:', err));
let gameStarted = false;
let isLeavingRoom = false;

// ─── ASSET PRELOAD ────────────────────────────────────────────────
// Kick off background fetches of all heavy game assets as soon as the
// app loads. Files land in browser HTTP cache, so when the actual
// SceneLoader.LoadAssetContainerAsync runs later (after user picks a
// room), the response is instant. Without this, every game entry has
// to download multiple MB of GLBs sequentially.
const PRELOAD_ASSETS = [
  '/models/player.glb',
  '/models/arms.glb',
  '/models/weapons/ak47.glb',
  '/models/weapons/m4a1.glb',
  '/models/weapons-config.json',
  '/models/Textures/cyborgFemaleA.png',
  '/models/Textures/skaterFemaleA.png',
];
function preloadAssets() {
  const connection = (navigator as any).connection;
  const effectiveType = String(connection?.effectiveType || '');
  const saveData = !!connection?.saveData;
  const slowConnection = saveData || effectiveType === 'slow-2g' || effectiveType === '2g';
  if (slowConnection) return;

  const start = async () => {
    for (const url of PRELOAD_ASSETS) {
      try {
        await fetch(url, { cache: 'force-cache', priority: 'low' } as RequestInit & { priority: 'low' });
      } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
  };

  const requestIdle = (window as any).requestIdleCallback as undefined | ((cb: () => void, opts?: { timeout: number }) => number);
  if (requestIdle) {
    requestIdle(() => { void start(); }, { timeout: 4000 });
  } else {
    window.setTimeout(() => { void start(); }, 2500);
  }
}
preloadAssets();

// Replace data-icon placeholders in HTML with SVG
fillIcons();
fillTranslations();
setupMobileOrientation();
// Mark body so CSS can target true touch devices regardless of viewport width
if (isMobile) {
  document.body.classList.add('is-mobile');
}
// Localize the rotate overlay if it was created
if (isMobile && (window as any).__updateRotateOverlay) {
  (window as any).__updateRotateOverlay(t('rotateDevice'), t('landscapeRequired'), t('tapToFullscreen'));
}

// Global UI sound effects: any button or element with [data-sound] gets click/hover sounds
function setupGlobalUiSounds(): void {
  const isClickable = (el: Element): boolean => {
    const tag = el.tagName;
    if (tag === 'BUTTON') return true;
    if (el.classList.contains('nav-item')) return true;
    if (el.classList.contains('room-card')) return true;
    if (el.classList.contains('msb')) return true;
    if (el.hasAttribute('data-tab')) return true;
    if (el.hasAttribute('data-locale')) return true;
    if (el.hasAttribute('data-mtab')) return true;
    return false;
  };
  document.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    if (!target) return;
    let cur: Element | null = target;
    while (cur && cur !== document.body) {
      if (isClickable(cur)) {
        try { uiClick(); } catch {}
        return;
      }
      cur = cur.parentElement;
    }
  }, true);
  // Hover (desktop only - skip on touch to avoid spam)
  if (!isMobile) {
    document.addEventListener('mouseover', (e) => {
      const target = e.target as Element | null;
      if (!target) return;
      let cur: Element | null = target;
      while (cur && cur !== document.body) {
        if (isClickable(cur)) {
          try { uiHover(); } catch {}
          return;
        }
        cur = cur.parentElement;
      }
    }, true);
  }
}
setupGlobalUiSounds();

function showConfirmModal(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    const body = document.getElementById('confirm-modal-body');
    const acceptBtn = document.getElementById('confirm-modal-accept-btn') as HTMLButtonElement | null;
    const cancelBtn = document.getElementById('confirm-modal-cancel-btn') as HTMLButtonElement | null;
    if (!modal || !body || !acceptBtn || !cancelBtn) {
      resolve(false);
      return;
    }

    body.innerHTML = message;
    modal.style.display = 'flex';
    fillIcons();

    const cleanup = (result: boolean) => {
      modal.style.display = 'none';
      acceptBtn.onclick = null;
      cancelBtn.onclick = null;
      resolve(result);
    };

    acceptBtn.onclick = () => {
      uiClick();
      cleanup(true);
    };

    cancelBtn.onclick = () => {
      uiClick();
      cleanup(false);
    };
  });
}

function updateHeaderProfile(): void {
  const headerUsername = document.getElementById('header-username');
  const headerAvatarLetter = document.getElementById('header-avatar-letter');
  const mobileAvatarLetter = document.getElementById('mobile-avatar-letter');
  const profileAvatarImg = document.getElementById('profile-current-avatar-img') as HTMLImageElement;
  const profileAvatarFallback = document.getElementById('profile-current-avatar-fallback');
  const guestAvatarImg = document.getElementById('guest-current-avatar-img') as HTMLImageElement;
  const guestAvatarFallback = document.getElementById('guest-current-avatar-fallback');
  if (!headerUsername || !headerAvatarLetter) return;

  const currentUsername = network.username || localStorage.getItem('username') || 'PLAYER';
  const firstLetter = currentUsername.charAt(0).toUpperCase() || 'P';
  headerUsername.textContent = currentUsername.toUpperCase();

  const savedAvatar = localStorage.getItem('avatar');
  if (savedAvatar) {
    const avatarUrl = `https://api.dicebear.com/7.x/${savedAvatar}/svg?seed=${currentUsername}`;
    
    // Header
    headerAvatarLetter.style.display = 'none';
    const headerAvatarBox = headerAvatarLetter.parentElement;
    if (headerAvatarBox) {
      let img = headerAvatarBox.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.style.width = '100%'; img.style.height = '100%'; img.style.borderRadius = '4px';
        headerAvatarBox.appendChild(img);
      }
      img.src = avatarUrl;
      img.style.display = 'block';
    }

    // Mobile sidebar
    if (mobileAvatarLetter) {
      mobileAvatarLetter.style.display = 'none';
      const mobileAvatarBox = mobileAvatarLetter.parentElement;
      if (mobileAvatarBox) {
        let img = mobileAvatarBox.querySelector('img');
        if (!img) {
          img = document.createElement('img');
          img.style.width = '100%'; img.style.height = '100%'; img.style.borderRadius = '50%';
          mobileAvatarBox.appendChild(img);
        }
        img.src = avatarUrl;
        img.style.display = 'block';
      }
    }

    // Profile page (logged in)
    if (profileAvatarImg && profileAvatarFallback) {
      profileAvatarImg.src = avatarUrl;
      profileAvatarImg.style.display = 'block';
      profileAvatarFallback.style.display = 'none';
    }

    // Guest page (logged out)
    if (guestAvatarImg && guestAvatarFallback) {
      guestAvatarImg.src = avatarUrl;
      guestAvatarImg.style.display = 'block';
      guestAvatarFallback.style.display = 'none';
    }
  } else {
    // Default text fallback
    headerAvatarLetter.style.display = 'block';
    headerAvatarLetter.textContent = firstLetter;
    if (mobileAvatarLetter) {
      mobileAvatarLetter.style.display = 'block';
      mobileAvatarLetter.textContent = firstLetter;
    }
    const headerAvatarBox = headerAvatarLetter.parentElement;
    if (headerAvatarBox) {
      const img = headerAvatarBox.querySelector('img');
      if (img) img.style.display = 'none';
    }
    if (mobileAvatarLetter?.parentElement) {
      const img = mobileAvatarLetter.parentElement.querySelector('img');
      if (img) img.style.display = 'none';
    }
    if (profileAvatarImg && profileAvatarFallback) {
      profileAvatarImg.style.display = 'none';
      profileAvatarFallback.style.display = 'block';
    }
    if (guestAvatarImg && guestAvatarFallback) {
      guestAvatarImg.style.display = 'none';
      guestAvatarFallback.style.display = 'block';
    }
  }
}

function validateEquippedSkins(): void {
  const token = localStorage.getItem('jwt_token');
  const purchased = (cachedProfile && cachedProfile.purchasedSkins) || ['default'];
  
  for (const team of ['blue', 'red']) {
    const key = `skin_${team}`;
    const equipped = localStorage.getItem(key) || 'default';
    
    // If not logged in, or the skin is not owned, reset to default
    if (!token || !purchased.includes(equipped)) {
      if (equipped !== 'default') {
        console.log(`[skins] Skin "${equipped}" for team "${team}" is not owned by this account. Resetting to default.`);
        localStorage.setItem(key, 'default');
        // Dispatch skin-changed event to update the guns
        window.dispatchEvent(new CustomEvent('skin-changed', { detail: { team, skin: 'default' } }));
      }
    }
  }
}

function updateProfileTab(): void {
  updateHeaderProfile();
  const loggedInView = document.getElementById('profile-logged-in-view');
  const loggedOutView = document.getElementById('profile-logged-out-view');
  const token = localStorage.getItem('jwt_token');
  const skinsBtn = document.getElementById('lobby-skins-btn');
  const mobileSkinsBtn = document.getElementById('mobile-skins-btn');

  if (token) {
    if (loggedInView) loggedInView.style.display = 'flex';
    if (loggedOutView) loggedOutView.style.display = 'none';
    if (skinsBtn) skinsBtn.style.display = 'flex';
    if (mobileSkinsBtn) mobileSkinsBtn.style.display = 'flex';

    const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
    const lsUrl = localStorage.getItem('server_url') || undefined;
    const fallback = `${location.protocol}//${location.hostname}:9001`;
    const serverBase = envUrl || lsUrl || fallback;
    const httpUrl = serverBase.replace(/^ws/, 'http');

    fetch(`${httpUrl}/api/me?cb=${Date.now()}`, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    })
      .then(res => {
        if (res.status === 401 || res.status === 403) {
          localStorage.removeItem('jwt_token');
          updateProfileTab();
          throw new Error('Session expired');
        }
        if (!res.ok) throw new Error('Server error');
        return res.json();
      })
      .then(data => {
        cachedProfile = data;
        
        // Reset editor back to view mode on fresh load
        const viewModeEl = document.getElementById('username-view-mode');
        const editModeEl = document.getElementById('username-edit-mode');
        if (viewModeEl && editModeEl) {
          viewModeEl.style.display = 'flex';
          editModeEl.style.display = 'none';
        }

        const titleEl = document.getElementById('profile-logged-in-title');
        if (titleEl) titleEl.textContent = data.username.toUpperCase();

        const editInput = document.getElementById('profile-edit-username-input') as HTMLInputElement;
        if (editInput && document.activeElement !== editInput) {
          editInput.value = data.username;
        }

        const kills = data.kills || 0;
        const deaths = data.deaths || 0;
        const wins = data.wins || 0;
        const losses = data.losses || 0;
        const fired = data.shots_fired || 0;
        const hit = data.shots_hit || 0;
        const headshots = data.headshots || 0;
        const playtimeSeconds = data.playtime_seconds || 0;

        const kd = deaths > 0 ? (kills / deaths).toFixed(2) : kills.toFixed(2);
        const accuracy = fired > 0 ? ((hit / fired) * 100).toFixed(1) + '%' : '0.0%';
        const playtimeStr = playtimeSeconds >= 3600 
          ? `${Math.floor(playtimeSeconds / 3600)}h ${Math.floor((playtimeSeconds % 3600) / 60)}m`
          : `${Math.floor(playtimeSeconds / 60)}m`;

        const elKills = document.getElementById('global-stat-kills');
        const elDeaths = document.getElementById('global-stat-deaths');
        const elKd = document.getElementById('global-stat-kd');
        const elWins = document.getElementById('global-stat-wins');
        const elLosses = document.getElementById('global-stat-losses');
        const elAccuracy = document.getElementById('global-stat-accuracy');
        const elHeadshots = document.getElementById('global-stat-headshots');
        const elFired = document.getElementById('global-stat-fired');
        const elPlaytime = document.getElementById('global-stat-playtime');

        if (elKills) elKills.textContent = String(kills);
        if (elDeaths) elDeaths.textContent = String(deaths);
        if (elKd) elKd.textContent = String(kd);
        if (elWins) elWins.textContent = String(wins);
        if (elLosses) elLosses.textContent = String(losses);
        if (elAccuracy) elAccuracy.textContent = accuracy;
        if (elHeadshots) elHeadshots.textContent = String(headshots);
        if (elFired) elFired.textContent = String(fired);
        if (elPlaytime) elPlaytime.textContent = playtimeStr;

        // Balance & skins owned badge
        const elBalance = document.getElementById('profile-balance-value');
        const elSkinsCount = document.getElementById('profile-skins-count-badge');
        if (elBalance) elBalance.textContent = String(data.coins ?? 500);
        if (elSkinsCount) {
          const count = data.purchasedSkins ? data.purchasedSkins.length : 1;
          elSkinsCount.textContent = `${count} ${t('skinsOwned').toUpperCase()}`;
        }
        validateEquippedSkins();
      })
      .catch(err => {
        console.warn('[profile] failed to fetch profile stats:', err);
      });
  } else {
    cachedProfile = null;
    if (loggedInView) loggedInView.style.display = 'none';
    if (loggedOutView) loggedOutView.style.display = 'flex';
    if (skinsBtn) skinsBtn.style.display = 'none';
    if (mobileSkinsBtn) mobileSkinsBtn.style.display = 'none';

    // Redirect to servers screen if user gets logged out on skins screen
    const lobbySkinsHost = document.getElementById('lobby-skins-host');
    if (lobbySkinsHost && lobbySkinsHost.style.display !== 'none') {
      setActiveDesktopTab('servers');
      closeSkinsPanel();
    }
    const activeMobileTab = document.querySelector('.msb.active');
    if (activeMobileTab && (activeMobileTab as HTMLElement).dataset.mtab === 'skins') {
      setActiveMobileTab('servers');
      closeSkinsPanel();
      showScreen('rooms');
    }

    const initGoogle = (window as any).initGoogleSignIn;
    if (initGoogle) {
      try { initGoogle(); } catch (e) { console.warn('[auth] init google failed', e); }
    }
    validateEquippedSkins();
  }
}

function setupProfileAuthEvents(): void {
  const logoutBtn = document.getElementById('auth-logout-btn');
  const errorMsg = document.getElementById('auth-error-msg');

  const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
  const lsUrl = localStorage.getItem('server_url') || undefined;
  const fallback = `${location.protocol}//${location.hostname}:9001`;
  const serverBase = envUrl || lsUrl || fallback;
  const httpUrl = serverBase.replace(/^ws/, 'http');

  const setAuthError = (msg: string) => {
    if (errorMsg) {
      errorMsg.textContent = msg;
      errorMsg.style.display = 'block';
    }
  };

  const clearAuthError = () => {
    if (errorMsg) {
      errorMsg.textContent = '';
      errorMsg.style.display = 'none';
    }
  };

  logoutBtn?.addEventListener('click', () => {
    uiClick();
    localStorage.removeItem('jwt_token');
    // Generate new guest name on logout
    const defaultName = 'guest_' + Math.floor(Math.random() * 9000 + 1000);
    localStorage.setItem('username', defaultName);
    network.username = defaultName;
    const lobbyInput = document.getElementById('lobby-username-input') as HTMLInputElement;
    if (lobbyInput) lobbyInput.value = defaultName;
    network.forceReconnect();
    updateProfileTab();
  });

  const saveUsernameBtn = document.getElementById('profile-save-username-btn');
  const editUsernameInput = document.getElementById('profile-edit-username-input') as HTMLInputElement;
  const usernameMsg = document.getElementById('profile-username-msg');
  const editTriggerBtn = document.getElementById('profile-edit-trigger-btn');
  const cancelUsernameBtn = document.getElementById('profile-cancel-username-btn');
  const viewModeEl = document.getElementById('username-view-mode');
  const editModeEl = document.getElementById('username-edit-mode');

  const restoreViewMode = () => {
    if (viewModeEl && editModeEl) {
      viewModeEl.style.display = 'flex';
      editModeEl.style.display = 'none';
    }
    if (usernameMsg) usernameMsg.style.display = 'none';
  };

  editTriggerBtn?.addEventListener('click', () => {
    uiClick();
    if (viewModeEl && editModeEl && editUsernameInput) {
      viewModeEl.style.display = 'none';
      editModeEl.style.display = 'flex';
      editUsernameInput.focus();
    }
  });

  cancelUsernameBtn?.addEventListener('click', () => {
    uiClick();
    restoreViewMode();
  });

  editUsernameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      uiClick();
      saveUsernameBtn?.click();
    }
  });

  saveUsernameBtn?.addEventListener('click', () => {
    uiClick();
    if (!usernameMsg || !editUsernameInput) return;
    const newName = editUsernameInput.value.trim();
    if (!newName || newName.length < 3) {
      usernameMsg.textContent = 'Min 3 characters';
      usernameMsg.style.color = '#ff6060';
      usernameMsg.style.display = 'block';
      return;
    }
    const token = localStorage.getItem('jwt_token');
    if (!token) return;

    fetch(`${httpUrl}/api/user/update-username`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ username: newName })
    })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to update username');
        return data;
      })
      .then(data => {
        localStorage.setItem('jwt_token', data.token);
        localStorage.setItem('username', data.username);
        network.username = data.username;
        const lobbyInput = document.getElementById('lobby-username-input') as HTMLInputElement;
        if (lobbyInput) lobbyInput.value = data.username;
        usernameMsg.textContent = 'Username updated successfully!';
        usernameMsg.style.color = '#5acb6e';
        usernameMsg.style.display = 'block';
        restoreViewMode();
        network.forceReconnect();
        updateProfileTab();
        setTimeout(() => { usernameMsg.style.display = 'none'; }, 3000);
      })
      .catch(err => {
        usernameMsg.textContent = err.message || 'Error occurred';
        usernameMsg.style.color = '#ff6060';
        usernameMsg.style.display = 'block';
      });
  });

  // Google SDK credential callback
  (window as any).handleGoogleCredentialResponse = (response: any) => {
    const token = response.credential;
    if (!token) return;
    clearAuthError();

    fetch(`${httpUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: token })
    })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Google login failed');
        return data;
      })
      .then(data => {
        localStorage.setItem('jwt_token', data.token);
        localStorage.setItem('username', data.username);
        if (data.avatar) localStorage.setItem('avatar', data.avatar);
        network.username = data.username;
        const lobbyInput = document.getElementById('lobby-username-input') as HTMLInputElement;
        if (lobbyInput) lobbyInput.value = data.username;
        network.forceReconnect();
        updateProfileTab();
      })
      .catch(err => {
        setAuthError(err.message || 'Connection error');
      });
  };

  function initGoogleSignIn() {
    const google = (window as any).google;
    if (!google) {
      setTimeout(initGoogleSignIn, 200);
      return;
    }

    const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
    if (!googleClientId) {
      console.warn('[auth] VITE_GOOGLE_CLIENT_ID is not set in environment.');
      setAuthError('Auth Config Missing: Set VITE_GOOGLE_CLIENT_ID');
      return;
    }

    try {
      google.accounts.id.initialize({
        client_id: googleClientId,
        callback: (window as any).handleGoogleCredentialResponse
      });

      const btnContainer = document.getElementById('google-signin-btn');
      if (btnContainer) {
        btnContainer.innerHTML = '';
        google.accounts.id.renderButton(
          btnContainer,
          { theme: 'filled_blue', size: 'large', shape: 'pill', width: 240 }
        );
      }
    } catch (e) {
      console.warn('[auth] Google Sign-in initialization failed', e);
    }
  }

  // Initialize on startup
  initGoogleSignIn();

  // Expose function globally so updateProfileTab can call it on view toggle
  (window as any).initGoogleSignIn = initGoogleSignIn;
}
setupProfileAuthEvents();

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

  const sectionStyle = `padding:16px 18px;margin-bottom:10px;background:rgba(255,255,255,0.03);border-radius:6px;`;
  const labelStyle = `font-family:'JetBrains Mono',monospace;font-size:11px;color:#888;letter-spacing:0.15em;margin-bottom:12px;text-transform:uppercase;font-weight:700;`;
  const valStyle = `color:#c3f400;font-weight:700;font-size:14px;font-family:'JetBrains Mono',monospace;`;
  const tabBtn = (id: string, label: string, ic: string) => `
    <button data-tab="${id}" style="
      display:flex;align-items:center;gap:10px;
      width:100%;padding:12px 16px;
      background:${activeTab === id ? 'rgba(195,244,0,0.08)' : 'transparent'};
      border:none;border-left:3px solid ${activeTab === id ? '#c3f400' : 'transparent'};
      color:${activeTab === id ? '#c3f400' : '#666'};
      font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;letter-spacing:0.15em;
      cursor:pointer;text-align:left;text-transform:uppercase;min-height:48px;
      transition:all 0.1s;
    ">
      <span data-icon="${ic}" data-icon-size="16" data-icon-color="${activeTab === id ? '#c3f400' : '#666'}"></span>
      ${label}
    </button>
  `;

  const gfxCurrent = getGfxSetting();
  const game = `
    <div style="${sectionStyle}">
      <div style="${labelStyle}">${t('crosshair')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${(['plus','dot','cross','circle','none'] as const).map(s => `
          <button data-ls-cs="${s}" style="flex:1;min-width:70px;padding:10px 6px;background:${cameraSettings.crosshairStyle === s ? 'rgba(195,244,0,0.12)' : 'rgba(255,255,255,0.03)'};border:1px solid ${cameraSettings.crosshairStyle === s ? '#c3f400' : 'rgba(255,255,255,0.05)'};border-radius:4px;color:${cameraSettings.crosshairStyle === s ? '#c3f400' : '#666'};font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;letter-spacing:0.1em;cursor:pointer;text-transform:uppercase;min-height:40px;transition:all 0.1s;">${s}</button>
        `).join('')}
      </div>
      <div style="${labelStyle}margin-top:14px;">${t('crosshairColor')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        ${[
          { id: 'green',  hex: '#c3f400' },
          { id: 'red',    hex: '#ff3030' },
          { id: 'orange', hex: '#ff9000' },
          { id: 'cyan',   hex: '#00e5ff' },
          { id: 'pink',   hex: '#ff44b4' },
          { id: 'yellow', hex: '#ffe040' },
          { id: 'white',  hex: '#ffffff' },
          { id: 'black',  hex: '#000000' },
        ].map(c => `
          <button data-ls-cc="${c.hex}" title="${c.id}" style="
            width:36px;height:36px;
            background:${c.hex};
            border:2px solid ${cameraSettings.crosshairColor.toLowerCase() === c.hex.toLowerCase() ? '#c3f400' : 'rgba(255,255,255,0.1)'};
            border-radius:6px;cursor:pointer;
            box-shadow:${cameraSettings.crosshairColor.toLowerCase() === c.hex.toLowerCase() ? `0 0 12px ${c.hex}80` : 'none'};
            transition:all 0.15s;
          "></button>
        `).join('')}
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input id="ls-cc-custom" type="color" value="${cameraSettings.crosshairColor}" style="width:36px;height:36px;border:2px solid rgba(255,255,255,0.1);border-radius:6px;cursor:pointer;background:none;padding:0;" />
          <span style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#666;letter-spacing:0.1em;">${t('custom')}</span>
        </label>
      </div>
    </div>
    <div style="${sectionStyle}">
      <div style="${labelStyle}">${t('graphicsQuality')}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${([['auto', t('gfxAuto')], ['low', t('gfxLow')], ['medium', t('gfxMedium')], ['high', t('gfxHigh')]] as const).map(([q, label]) => `
          <button data-ls-gfx="${q}" style="flex:1;min-width:70px;padding:10px 6px;background:${gfxCurrent === q ? 'rgba(195,244,0,0.12)' : 'rgba(255,255,255,0.03)'};border:1px solid ${gfxCurrent === q ? '#c3f400' : 'rgba(255,255,255,0.05)'};border-radius:4px;color:${gfxCurrent === q ? '#c3f400' : '#666'};font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;letter-spacing:0.1em;cursor:pointer;text-transform:uppercase;min-height:40px;transition:all 0.1s;">${label}</button>
        `).join('')}
      </div>
      <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#666;letter-spacing:0.05em;margin-top:8px;">${t('gfxHint')}</div>
    </div>
  `;

  const controls = `
    ${!isMobile ? `
      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;${labelStyle}">
          <span>${t('mouseSensitivity')}</span>
          <span id="ls-sens-val" style="${valStyle}">${sensPercent}%</span>
        </div>
        <input id="ls-sens-slider" type="range" min="20" max="300" value="${sensPercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>
    ` : `
      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;${labelStyle}">
          <span>${t('touchSensitivity')}</span>
          <span id="ls-touch-val" style="${valStyle}">${touchSensPercent}%</span>
        </div>
        <input id="ls-touch-slider" type="range" min="20" max="300" value="${touchSensPercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>

      <div style="${sectionStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;${labelStyle}">
          <span>${t('buttonSize')}</span>
          <span id="ls-scale-val" style="${valStyle}">${btnScalePercent}%</span>
        </div>
        <input id="ls-scale-slider" type="range" min="60" max="160" value="${btnScalePercent}" style="width:100%;accent-color:#c3f400;height:36px;" />
      </div>

      <div style="${sectionStyle}">
        <div style="${labelStyle}">${t('customizeButtons')}</div>
        ${settingsReturnTo === 'pause' ? `
          <button id="ls-customize-btn" style="background:transparent;border:1px solid rgba(195,244,0,0.5);border-radius:6px;color:#c3f400;width:100%;padding:14px 0;font-family:'Anton','Impact',sans-serif;font-size:14px;letter-spacing:0.18em;cursor:pointer;text-transform:uppercase;min-height:50px;transition:all 0.15s;">${t('customizeButtons')}</button>
        ` : `
          <div style="font-size:12px;color:#8e9379;line-height:1.6;font-family:'JetBrains Mono',monospace;letter-spacing:0.05em;">${t('availableInGame')}</div>
        `}
      </div>
    `}
  `;

  const audio = `
    <div style="${sectionStyle}">
      <div style="display:flex;justify-content:space-between;align-items:center;${labelStyle}">
        <span>${t('masterVolume')}</span>
        <span id="ls-vol-val" style="${valStyle}">${masterVol}%</span>
      </div>
      <input id="ls-vol-slider" type="range" min="0" max="100" value="${masterVol}" style="width:100%;accent-color:#c3f400;height:36px;" />
    </div>
  `;

  const lang = `
    <div style="${sectionStyle}">
      <div style="${labelStyle}">${t('language')}</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${(['en','ru','uz'] as const).map(l => `
          <button data-ls-lang="${l}" style="
            text-align:left;padding:16px 20px;
            background:${getLocale() === l ? 'rgba(195,244,0,0.10)' : 'rgba(0,0,0,0.3)'};
            border:1px solid ${getLocale() === l ? '#c3f400' : 'rgba(255,255,255,0.06)'};
            border-radius:6px;
            color:${getLocale() === l ? '#c3f400' : '#bbb'};
            font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:700;letter-spacing:0.15em;
            cursor:pointer;min-height:54px;display:flex;align-items:center;gap:14px;
            transition:all 0.15s;
          ">
            <span style="font-family:'Anton',sans-serif;font-size:20px;width:36px;">${l.toUpperCase()}</span>
            <span style="opacity:0.7;font-size:11px;font-weight:400;letter-spacing:0.1em;">${l === 'en' ? 'English' : l === 'ru' ? 'Русский' : 'Oʻzbekcha'}</span>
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
    <div style="display:flex;width:100%;max-width:1000px;min-height:440px;background:rgba(8,10,14,0.97);border-radius:8px;overflow:hidden;">
      <!-- Left tabs -->
      <div id="ls-tabs" style="width:200px;flex-shrink:0;border-right:1px solid rgba(255,255,255,0.04);padding:12px 0;display:flex;flex-direction:column;background:rgba(0,0,0,0.3);">
        ${tabBtn('controls', t('controls'), 'gamepad')}
        ${tabBtn('game', t('gameplay'), 'crosshair')}
        ${tabBtn('audio', t('audio'), 'volume')}
        ${tabBtn('lang', t('language'), 'globe')}
      </div>
      <!-- Right content -->
      <div style="flex:1;padding:20px 24px;overflow-y:auto;">
        ${content}
      </div>
    </div>
  `;

  // Re-fill icons after innerHTML
  fillIcons();

  if (settingsReturnTo === 'rooms') {
    // Lobby (mobile OR desktop): render settings INSIDE the lobby's main
    // area so the sidebar nav stays visible. Don't switch to a separate
    // full-screen overlay.
    // (Settings opened from pause menu still uses the regular full-screen
    //  flow because the lobby isn't visible during a match.)
    const host = document.getElementById('mobile-settings-host');
    const settingsContent = document.getElementById('settings-content');
    const roomArea = document.getElementById('room-area');
    const profileHost = document.getElementById('mobile-profile-host');
    const skinsHost = document.getElementById('lobby-skins-host');
    if (host && settingsContent) {
      if (settingsContent.parentElement !== host) {
        host.appendChild(settingsContent);
      }
      host.style.display = 'flex';
      host.style.flexDirection = 'column';
      host.style.padding = '0';
      const ratingHost = document.getElementById('lobby-rating-host');
      if (roomArea) roomArea.style.display = 'none';
      if (profileHost) profileHost.style.display = 'none';
      if (skinsHost) skinsHost.style.display = 'none';
      if (ratingHost) ratingHost.style.display = 'none';
    }
    setActiveDesktopTab('settings');
    if (isMobile) setActiveMobileTab('settings');
  } else {
    // In-game pause: show as separate full-screen overlay
    closeMobileSettings();
    showScreen('settings');
    const hudMain = document.getElementById('hud-main');
    if (hudMain) hudMain.style.display = 'none';
  }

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
        if (hidePauseMenu) hidePauseMenu();
        if (activePauseOverlay) activePauseOverlay.style.display = 'none';
        toggleButtonEditMode(() => {
          screens.settings.style.display = 'flex';
        });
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
    // Crosshair color: preset swatches
    container.querySelectorAll<HTMLElement>('[data-ls-cc]').forEach(btn => {
      btn.addEventListener('click', () => {
        uiClick();
        const color = btn.dataset.lsCc!;
        cameraSettings.crosshairColor = color;
        localStorage.setItem('crosshair_color', color);
        (window as any).__hud?.rebuildCrosshair?.();
        openLobbySettings();
      });
    });
    // Graphics quality: stored, and applied live when a match is running
    container.querySelectorAll<HTMLElement>('[data-ls-gfx]').forEach(btn => {
      btn.addEventListener('click', () => {
        uiClick();
        const q = btn.dataset.lsGfx as GfxSetting;
        setGfxSetting(q);
        (window as any).__applyGraphicsQuality?.(q);
        openLobbySettings();
      });
    });
    // Crosshair color: custom HTML5 picker
    const customInput = container.querySelector('#ls-cc-custom') as HTMLInputElement | null;
    customInput?.addEventListener('input', () => {
      const color = customInput.value;
      cameraSettings.crosshairColor = color;
      localStorage.setItem('crosshair_color', color);
      (window as any).__hud?.rebuildCrosshair?.();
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
// Function to reshow pause menu (set when game starts)
let reshowPauseMenu: (() => void) | null = null;
let hidePauseMenu: (() => void) | null = null;

document.getElementById('settings-back-btn')?.addEventListener('click', () => {
  uiClick();
  const hudMain = document.getElementById('hud-main');
  if (settingsReturnTo === 'pause' && reshowPauseMenu) {
    screens.settings.style.display = 'none';
    if (hudMain) hudMain.style.display = 'block';
    reshowPauseMenu();
  } else if (settingsReturnTo === 'pause' && activePauseOverlay) {
    screens.settings.style.display = 'none';
    if (hudMain) hudMain.style.display = 'block';
    activePauseOverlay.style.display = 'flex';
  } else {
    showScreen('rooms');
  }
});
document.getElementById('lobby-profile-btn')?.addEventListener('click', () => {
  uiClick();
  setActiveDesktopTab('profile');
  closeSkinsPanel();
  closeCreatePanel();
  closeRatingPanel();
  openMobileProfile();  // host is shared between mobile + desktop
});
document.getElementById('header-profile-widget')?.addEventListener('click', () => {
  uiClick();
  setActiveDesktopTab('profile');
  closeSkinsPanel();
  closeCreatePanel();
  closeRatingPanel();
  openMobileProfile();
});
document.getElementById('lobby-servers-btn')?.addEventListener('click', () => {
  uiClick();
  setActiveDesktopTab('servers');
  closeMobileSettings();
  closeMobileProfile();
  closeSkinsPanel();
  closeCreatePanel();
  closeRatingPanel();
});
document.getElementById('lobby-rating-btn')?.addEventListener('click', () => {
  uiClick();
  setActiveDesktopTab('rating');
  closeMobileSettings();
  closeMobileProfile();
  closeSkinsPanel();
  closeCreatePanel();
  showRatingPanel();
});
document.getElementById('lobby-settings-btn')?.addEventListener('click', () => {
  uiClick();
  closeMobileProfile();
  closeSkinsPanel();
  closeCreatePanel();
  closeRatingPanel();
  settingsReturnTo = 'rooms';
  openLobbySettings();
});
// Skins button: use event delegation only (avoid double-fire)
document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target?.closest('#lobby-skins-btn')) {
    console.log('[skins] click');
    uiClick();
    setActiveDesktopTab('skins');
    closeCreatePanel();
    closeRatingPanel();
    showSkinsPanel();
  }
});

function closeSkinsPanel(): void {
  const host = document.getElementById('lobby-skins-host');
  const roomArea = document.getElementById('room-area');
  if (host) host.style.display = 'none';
  if (roomArea) roomArea.style.display = '';
}

/**
 * Render skins picker INLINE in the lobby's main area (mirrors
 * Profile/Settings panels — no modal overlay). Each skin is shown as a
 * 3D-rendered preview of the team's actual weapon model wearing that
 * skin. Previews are generated once via a hidden Babylon engine and
 * cached.
 */
let skinPreviewsCache: { [team: string]: { [skin: string]: string } } | null = null;
let cachedProfile: {
  username: string;
  coins: number;
  purchasedSkins: string[];
  kills?: number;
  deaths?: number;
  wins?: number;
  losses?: number;
  shots_fired?: number;
  shots_hit?: number;
  headshots?: number;
  playtime_seconds?: number;
} | null = null;

function showSkinsPanel(): void {
  const host = document.getElementById('lobby-skins-host');
  const roomArea = document.getElementById('room-area');
  if (!host) return;

  closeMobileSettings();
  closeMobileProfile();
  closeCreatePanel();
  if (roomArea) roomArea.style.display = 'none';
  host.style.display = 'flex';

  const token = localStorage.getItem('jwt_token');
  if (token) {
    const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
    const lsUrl = localStorage.getItem('server_url') || undefined;
    const fallback = `${location.protocol}//${location.hostname}:9001`;
    const serverBase = envUrl || lsUrl || fallback;
    const httpUrl = serverBase.replace(/^ws/, 'http');

    fetch(`${httpUrl}/api/me`, {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    })
    .then(res => {
      if (res.ok) return res.json();
      throw new Error('Failed to fetch balance');
    })
    .then(data => {
      cachedProfile = data;
      renderSkinsPanelContent(host, token, httpUrl);
    })
    .catch(err => {
      console.warn('[skins] fetch stats failed, rendering with cache/defaults:', err);
      renderSkinsPanelContent(host, token, httpUrl);
    });
  } else {
    cachedProfile = null;
    renderSkinsPanelContent(host, null, null);
  }
}

function renderSkinsPanelContent(host: HTMLElement, token: string | null, httpUrl: string | null) {
  const SKINS: { id: string; name: string; preview: string; accent: string }[] = [
    { id: 'default', name: 'STEEL',   accent: '#8a93a3', preview: 'linear-gradient(180deg,#3b4350 0%,#1a1f28 50%,#3b4350 51%,#1a1f28 100%)' },
    { id: 'camo',    name: 'CAMO',    accent: '#a87a3f', preview: 'radial-gradient(circle at 30% 35%,#7a5d3a 25%,#332515 60%),radial-gradient(circle at 70% 70%,#a87a3f 20%,transparent 60%),linear-gradient(135deg,#2a1f10,#3a2a18)' },
    { id: 'carbon',  name: 'CARBON',  accent: '#0085ff', preview: 'repeating-linear-gradient(45deg,#1a1c20,#1a1c20 4px,#252830 4px,#252830 8px)' },
    { id: 'gold',    name: 'GOLD',    accent: '#f6c545', preview: 'linear-gradient(135deg,#fff5b8,#f6c545 35%,#c08e1e 70%,#6e4910)' },
    { id: 'stealth', name: 'STEALTH', accent: '#3a4050', preview: 'radial-gradient(circle at 50% 50%,#1a1d23 0%,#0a0b0e 70%)' },
    { id: 'urban',   name: 'URBAN',   accent: '#9aa0a8', preview: 'radial-gradient(circle at 30% 40%,#7c8087 25%,#3a3d44 60%),radial-gradient(circle at 70% 65%,#9aa0a8 18%,transparent 60%),#3a3d44' },
    { id: 'desert',  name: 'DESERT',  accent: '#dac28b', preview: 'radial-gradient(circle at 35% 30%,#dac28b 22%,#7a5d3a 60%),radial-gradient(circle at 70% 70%,#9c7e4a 18%,transparent 55%),#7a5d3a' },
    { id: 'forest',  name: 'FOREST',  accent: '#5a7242', preview: 'radial-gradient(circle at 30% 35%,#5a7242 22%,#1c2818 60%),radial-gradient(circle at 70% 70%,#3a5230 18%,transparent 55%),#1c2818' },
    { id: 'digital', name: 'DIGITAL', accent: '#3a6a96', preview: 'repeating-conic-gradient(#1a3550 0 25%,#284d72 0 50%,#0f2238 0 75%,#06121e 0 100%)' },
    { id: 'neon',    name: 'NEON',    accent: '#ff50b4', preview: 'linear-gradient(135deg,#0a0612 0%,rgba(255,80,180,0.4) 30%,#0a0612 50%,rgba(0,220,255,0.4) 70%,#0a0612 100%)' },
    { id: 'frost',   name: 'FROST',   accent: '#a8d4e8', preview: 'linear-gradient(135deg,#a8d4e8 0%,#5a8ea8 40%,#2c4858 80%,#142028 100%)' },
    { id: 'magma',   name: 'MAGMA',   accent: '#ff6010', preview: 'radial-gradient(circle at 50% 50%,#ffd040 0%,#ff6010 30%,#a02000 60%,#1c0a05 100%)' },
    { id: 'chrome',  name: 'CHROME',  accent: '#d0d8e8', preview: 'linear-gradient(180deg,#f0f5ff 0%,#a8b0c0 30%,#d0d8e8 50%,#586070 70%,#101820 100%)' },
    { id: 'toxic',   name: 'TOXIC',   accent: '#b4ff50', preview: 'radial-gradient(circle at 40% 40%,#b4ff50 8%,#3a6a14 35%,#1a3008 70%,#0a1404 100%)' },
    { id: 'crimson', name: 'CRIMSON', accent: '#a02218', preview: 'radial-gradient(circle at 50% 50%,#a02218 0%,#5c1208 50%,#1c0604 100%)' },
    { id: 'neon_strike', name: 'NEON STRIKE', accent: '#ff0055', preview: 'repeating-linear-gradient(45deg,#0a0612,#0a0612 10px,#ff0055 10px,#ff0055 12px)' },
    { id: 'neon_cyber',  name: 'CYBER',       accent: '#00ffb4', preview: 'repeating-linear-gradient(-45deg,#0a0612,#0a0612 15px,#00ffb4 15px,#00ffb4 17px)' },
    { id: 'neon_toxic',  name: 'TOXIC NEON',  accent: '#b4ff00', preview: 'repeating-radial-gradient(circle at 50% 50%,#0a0612 0,#0a0612 10px,#b4ff00 10px,#b4ff00 12px)' },
    { id: 'neon_plasma', name: 'PLASMA',      accent: '#ff6400', preview: 'linear-gradient(135deg,#0a0612 20%,#ff6400 40%,#0096ff 60%,#0a0612 80%)' },
    { id: 'neon_flash',  name: 'FLASH',       accent: '#ffff00', preview: 'repeating-linear-gradient(90deg,#0a0612,#0a0612 8px,#ffff00 8px,#ffff00 10px)' },
  ];

  // Active team tab — persisted between renders + sessions
  const activeTeam = (localStorage.getItem('skins_tab') as 'blue' | 'red') || 'blue';
  const teamMeta = {
    blue: { accent: '#6496c8', label: t('blueTeam'), weapon: 'M4A1' },
    red:  { accent: '#ff571a', label: t('redTeam'),  weapon: 'AK47'  },
  } as const;

  const renderTeamRow = (teamKey: 'blue' | 'red', accent: string, label: string) => {
    const current = localStorage.getItem(`skin_${teamKey}`) || 'default';
    return `
      <div style="margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">
          <div style="width:4px;height:24px;background:${accent};box-shadow:0 0 12px ${accent}80;"></div>
          <div style="font-family:'Anton',sans-serif;font-size:22px;letter-spacing:0.2em;color:${accent};">${label}</div>
          <div style="flex:1;height:1px;background:linear-gradient(90deg,${accent}66,transparent);"></div>
        </div>
        <div class="skins-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;">
          ${SKINS.map(s => {
            const price = SKIN_PRICES[s.id] || 0;
            const isOwned = s.id === 'default' || (cachedProfile && cachedProfile.purchasedSkins && cachedProfile.purchasedSkins.includes(s.id));
            const selected = current === s.id;
            
            let actionHtml = '';
            let borderStyle = `border:2px solid ${selected ? '#c3f400' : 'rgba(255,255,255,0.08)'};`;
            let shadowStyle = selected ? 'box-shadow:0 0 18px rgba(195,244,0,0.3);' : '';
            let badgeHtml = '';
            let cardOpacity = 'opacity: 1;';

            if (isOwned) {
              if (selected) {
                badgeHtml = `<div style="position:absolute;top:6px;right:6px;background:#c3f400;color:#161e00;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-family:'Anton',sans-serif;font-size:12px;font-weight:700;">✓</div>`;
                actionHtml = `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:#c3f400;">${t('skinsEquipped').toUpperCase()}</span>`;
              } else {
                actionHtml = `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:#888;">${t('skinsEquip').toUpperCase()}</span>`;
              }
            } else {
              // Locked skin
              cardOpacity = 'opacity: 0.85;';
              borderStyle = 'border:2px solid rgba(255,255,255,0.04);';
              badgeHtml = `<div style="position:absolute;top:6px;right:6px;background:#f6c545;color:#1d1400;padding:2px 8px;border-radius:12px;font-family:'Anton',sans-serif;font-size:11px;font-weight:700;display:flex;align-items:center;gap:4px;">🪙 ${price}</div>`;
              
              if (token) {
                actionHtml = `<span style="font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;color:#f6c545;">${t('skinsBuy').toUpperCase()}</span>`;
              } else {
                actionHtml = `<span style="font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;color:#888;">${t('skinsLoginRequired').toUpperCase()}</span>`;
              }
            }

            const preview = skinPreviewsCache?.[teamKey]?.[s.id];
            const visualHtml = preview
              ? `<img src="${preview}" alt="${s.name}" style="width:100%;height:110px;object-fit:contain;display:block;background:#0a0c10;" />`
              : `<div style="width:100%;height:110px;background:${s.preview};display:flex;align-items:center;justify-content:center;">
                   <div style="width:18px;height:18px;border:2px solid rgba(255,255,255,0.15);border-top-color:#c3f400;border-radius:50%;animation:loader-spin 0.8s linear infinite;"></div>
                 </div>`;
            
            return `
              <button class="skin-card" data-team="${teamKey}" data-skin="${s.id}" style="
                position:relative;
                padding:0;
                cursor:pointer;
                ${borderStyle}
                ${shadowStyle}
                ${cardOpacity}
                border-radius:6px;
                overflow:hidden;
                background:transparent;
                transition:transform 0.15s, box-shadow 0.15s;
                font-family:inherit;
              ">
                <div style="position:relative;">
                  ${visualHtml}
                  ${badgeHtml}
                </div>
                <div style="padding:10px 12px;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(255,255,255,0.05);">
                  <div style="display:flex;flex-direction:column;align-items:flex-start;">
                    <div style="font-family:'Anton',sans-serif;font-size:13px;letter-spacing:0.1em;color:${selected ? '#c3f400' : '#fff'};">${s.name}</div>
                    <div style="margin-top:2px;">${actionHtml}</div>
                  </div>
                  <div style="width:8px;height:8px;border-radius:50%;background:${s.accent};box-shadow:0 0 8px ${s.accent};"></div>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;
  };

  const weaponTabBtn = (key: 'blue' | 'red') => {
    const m = teamMeta[key];
    const active = activeTeam === key;
    const letter = key === 'blue' ? 'M4' : 'AK';
    const color = m.accent;
    return `
      <button data-team-tab="${key}" style="
        width:90px;height:90px;
        background:${active ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.2)'};
        border:2px solid ${active ? color : 'rgba(255,255,255,0.05)'};
        border-radius:8px;cursor:pointer;
        display:flex;flex-direction:column;align-items:center;justify-content:center;
        transition:all 0.2s ease-in-out;
        box-shadow:${active ? `0 0 15px ${color}33` : 'none'};
      ">
        <div style="font-family:'Anton',sans-serif;font-size:28px;font-weight:900;color:${active ? color : '#555'};text-shadow:${active ? `0 0 8px ${color}80` : 'none'};line-height:1;">${letter}</div>
        <div style="font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;color:${active ? '#fff' : '#666'};letter-spacing:0.1em;margin-top:6px;text-transform:uppercase;">${m.weapon}</div>
      </button>
    `;
  };

  let rightHeaderHtml = '';
  if (token) {
    const balanceText = t('skinsBalance').replace('{amount}', String(cachedProfile?.coins ?? 500)).toUpperCase();
    rightHeaderHtml = `
      <div style="font-family:'Anton',sans-serif; font-size:18px; color:#fff; display:flex; align-items:center; gap:8px; background:rgba(195,244,0,0.1); border:1px solid rgba(195,244,0,0.25); padding:6px 14px; border-radius:6px; box-shadow: 0 0 12px rgba(195,244,0,0.05);">
        <span style="color:#c3f400;">🪙</span> ${balanceText}
      </div>
    `;
  } else {
    rightHeaderHtml = `
      <div style="font-size:11px; font-weight:700; color:#ff6060; border:1px solid rgba(255,96,96,0.2); padding:6px 12px; border-radius:6px; background:rgba(255,96,96,0.05); text-transform:uppercase;">
        ${t('skinsGuestHint')}
      </div>
    `;
  }

  host.innerHTML = `
    <style>@keyframes loader-spin { to { transform: rotate(360deg); } }</style>
    <div style="max-width:900px;width:100%;margin:0 auto;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:20px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:12px;">
          <span data-icon="zap" data-icon-size="22" data-icon-color="#c3f400"></span>
          <div>
            <div style="font-family:'Anton',sans-serif;font-size:26px;letter-spacing:0.18em;color:#fff;line-height:1;">${t('weaponSkins')}</div>
            <div style="font-size:10px;color:#666;letter-spacing:0.2em;margin-top:4px;">${t('skinsHint')}</div>
          </div>
        </div>
        ${rightHeaderHtml}
      </div>
      <div id="skins-msg" style="display:none;font-size:12px;font-family:'JetBrains Mono',monospace;font-weight:700;padding:12px;border-radius:6px;text-align:center;margin-bottom:18px;letter-spacing:0.05em;border:1px solid transparent;"></div>
      
      <div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap;">
        <!-- Left column: Weapon Tab Icons -->
        <div style="display:flex;flex-direction:column;gap:10px;flex-shrink:0;">
          ${weaponTabBtn('blue')}
          ${weaponTabBtn('red')}
        </div>
        <!-- Right column: Skins List -->
        <div style="flex:1;min-width:280px;">
          ${renderTeamRow(activeTeam, teamMeta[activeTeam].accent, `${teamMeta[activeTeam].label} · ${teamMeta[activeTeam].weapon}`)}
        </div>
      </div>
    </div>
  `;
  fillIcons();

  const showMsg = (text: string, type: 'success' | 'error') => {
    const el = document.getElementById('skins-msg');
    if (!el) return;
    el.textContent = text;
    el.style.display = 'block';
    if (type === 'success') {
      el.style.background = 'rgba(90, 203, 110, 0.1)';
      el.style.color = '#5acb6e';
      el.style.borderColor = 'rgba(90, 203, 110, 0.2)';
    } else {
      el.style.background = 'rgba(255, 96, 96, 0.1)';
      el.style.color = '#ff6060';
      el.style.borderColor = 'rgba(255, 96, 96, 0.2)';
    }
    setTimeout(() => { el.style.display = 'none'; }, 4000);
  };

  // Team tab clicks: persist + re-render
  host.querySelectorAll<HTMLButtonElement>('[data-team-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.teamTab as 'blue' | 'red';
      if (t === activeTeam) return;
      localStorage.setItem('skins_tab', t);
      uiClick();
      renderSkinsPanelContent(host, token, httpUrl);
    });
  });

  host.querySelectorAll<HTMLButtonElement>('.skin-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const teamKey = btn.dataset.team!;
      const skinId = btn.dataset.skin!;
      
      const price = SKIN_PRICES[skinId] || 0;
      const isOwned = skinId === 'default' || (cachedProfile && cachedProfile.purchasedSkins && cachedProfile.purchasedSkins.includes(skinId));

      if (isOwned) {
        // Equip skin
        localStorage.setItem(`skin_${teamKey}`, skinId);
        uiClick();
        window.dispatchEvent(new CustomEvent('skin-changed', { detail: { team: teamKey, skin: skinId } }));
        renderSkinsPanelContent(host, token, httpUrl);
      } else {
        // Buy skin
        if (!token) {
          showMsg(t('skinsLoginRequired') + '! ' + t('skinsGuestHint'), 'error');
          uiClick();
          return;
        }
        
        // Confirm purchase
        showConfirmModal(`Do you want to buy the <span style="color:#fff;font-weight:700;">${skinId.toUpperCase()}</span> skin for <span style="color:#c3f400;font-weight:700;">${price}</span> coins?`).then(confirmBuy => {
          if (!confirmBuy) return;

          uiClick();
          fetch(`${httpUrl}/api/skins/buy`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ skin: skinId })
          })
          .then(async res => {
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Purchase failed');
            return data;
          })
          .then(data => {
            // Update profile cache
            if (cachedProfile) {
              cachedProfile.coins = data.coins;
              cachedProfile.purchasedSkins = data.purchasedSkins;
            }
            showMsg(t('skinsPurchaseSuccess'), 'success');
            // Auto equip
            localStorage.setItem(`skin_${teamKey}`, skinId);
            window.dispatchEvent(new CustomEvent('skin-changed', { detail: { team: teamKey, skin: skinId } }));
            // Re-render
            renderSkinsPanelContent(host, token, httpUrl);
            updateProfileTab(); // Keep profile tab in sync
          })
          .catch(err => {
            showMsg(err.message || 'Error occurred', 'error');
          });
        });
      }
    });
    btn.addEventListener('mouseenter', () => { btn.style.transform = 'translateY(-2px)'; });
    btn.addEventListener('mouseleave', () => { btn.style.transform = ''; });
  });

  // If previews aren't cached yet, kick off the render and re-render the
  // panel when ready. The panel shows spinners in the meantime.
  if (!skinPreviewsCache) {
    import('./skinPreviews.js').then(m => m.getSkinPreviews()).then(previews => {
      skinPreviewsCache = previews;
      // Re-render only if user is still on the skins panel
      if (host.style.display !== 'none') renderSkinsPanelContent(host, token, httpUrl);
    }).catch(err => console.warn('[skin previews] failed', err));
  }
}
document.getElementById('mobile-lobby-settings')?.addEventListener('click', () => {
  uiClick();
  closeMobileProfile();
  closeSkinsPanel();
  closeCreatePanel();
  closeRatingPanel();
  settingsReturnTo = 'rooms';
  openLobbySettings();
});

// Mobile icon sidebar
function setActiveMobileTab(tab: 'profile' | 'servers' | 'skins' | 'create' | 'settings' | 'rating'): void {
  document.querySelectorAll<HTMLElement>('.msb').forEach(b => {
    const isActive = b.dataset.mtab === tab;
    b.style.color = isActive ? '#c3f400' : '#888';
    b.style.borderLeft = isActive ? '3px solid #c3f400' : '3px solid transparent';
    b.style.marginLeft = '-3px';
    if (isActive) {
      b.classList.add('active');
    } else {
      b.classList.remove('active');
    }
  });
  setMainHeader(tab);
}

/** Show/hide mobile profile panel (name input + stats). */
function openMobileProfile(): void {
  const host = document.getElementById('mobile-profile-host');
  const roomArea = document.getElementById('room-area');
  if (!host) return;
  closeMobileSettings();  // ensure settings panel is closed
  closeSkinsPanel();      // ensure skins panel is closed
  closeCreatePanel();     // ensure create panel is closed
  closeRatingPanel();     // ensure rating panel is closed
  host.style.display = 'flex';
  if (roomArea) roomArea.style.display = 'none';
  // Sync the input value with current username
  const input = document.getElementById('profile-username-input') as HTMLInputElement;
  if (input) input.value = network.username || localStorage.getItem('username') || '';
  updateProfileTab();
}
function closeMobileProfile(): void {
  const host = document.getElementById('mobile-profile-host');
  const roomArea = document.getElementById('room-area');
  if (host) host.style.display = 'none';
  if (roomArea) roomArea.style.display = '';
}

function showRatingPanel(): void {
  const host = document.getElementById('lobby-rating-host');
  const roomArea = document.getElementById('room-area');
  if (!host) return;
  closeMobileSettings();
  closeMobileProfile();
  closeSkinsPanel();
  closeCreatePanel();
  host.style.display = 'flex';
  if (roomArea) roomArea.style.display = 'none';
  fetchLeaderboard();
}

function closeRatingPanel(): void {
  const host = document.getElementById('lobby-rating-host');
  const roomArea = document.getElementById('room-area');
  if (host) host.style.display = 'none';
  if (roomArea) roomArea.style.display = '';
}

function fetchLeaderboard(): void {
  const container = document.getElementById('rating-list-body');
  if (!container) return;

  container.innerHTML = `<div style="text-align:center;padding:40px;color:#888;font-family:var(--mono);font-size:12px;letter-spacing:0.2em;">LOADING LEADERBOARD...</div>`;

  const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
  const lsUrl = localStorage.getItem('server_url') || undefined;
  const fallback = `${location.protocol}//${location.hostname}:9001`;
  const serverBase = envUrl || lsUrl || fallback;
  const httpUrl = serverBase.replace(/^ws/, 'http');

  fetch(`${httpUrl}/api/leaderboard?t=${Date.now()}`)
    .then(res => {
      if (!res.ok) throw new Error('Failed to fetch rating');
      return res.json();
    })
    .then(data => {
      container.innerHTML = '';
      if (!Array.isArray(data) || data.length === 0) {
        container.innerHTML = `<div style="text-align:center;padding:40px;color:#888;font-family:var(--mono);font-size:12px;letter-spacing:0.2em;">NO STATS RECORDED YET</div>`;
        return;
      }
      const myUsername = localStorage.getItem('username') || '';
      data.forEach(item => {
        const kd = item.deaths > 0 ? (item.kills / item.deaths).toFixed(2) : item.kills.toFixed(2);
        
        let rankClass = 'rank-normal';
        let medal = '';
        if (item.rank === 1) { rankClass = 'rank-1'; medal = '🥇'; }
        else if (item.rank === 2) { rankClass = 'rank-2'; medal = '🥈'; }
        else if (item.rank === 3) { rankClass = 'rank-3'; medal = '🥉'; }
        
        if (item.username === myUsername) {
          rankClass += ' rating-item-me';
        }
        
        const avatarUrl = `https://api.dicebear.com/7.x/${item.avatar || 'bottts'}/svg?seed=${item.username || 'PLAYER'}`;

        const div = document.createElement('div');
        div.className = `rating-item ${rankClass}`;
        div.innerHTML = `
          <div class="rating-item-rank">
            <span class="rating-medal">${medal}</span>
            <span class="rating-num">${item.rank}</span>
          </div>
          <div class="rating-item-player">
            <img class="rating-item-avatar" src="${avatarUrl}" alt="Avatar" />
            <span class="rating-item-name">${item.username.toUpperCase()}</span>
          </div>
          <div class="rating-item-stats">
            <div class="rating-stat">
              <span class="stat-label">KILLS</span>
              <span class="stat-value highlight">${item.kills}</span>
            </div>
            <div class="rating-stat">
              <span class="stat-label">K/D</span>
              <span class="stat-value">${kd}</span>
            </div>
            <div class="rating-stat hidden-mobile">
              <span class="stat-label">WINS</span>
              <span class="stat-value">${item.wins}</span>
            </div>
          </div>
        `;
        container.appendChild(div);
      });
    })
    .catch(err => {
      console.error(err);
      container.innerHTML = `<div style="text-align:center;padding:40px;color:#f44;font-family:var(--mono);font-size:12px;letter-spacing:0.2em;">ERROR LOADING LEADERBOARD</div>`;
    });
}

/** Highlight active desktop sidebar nav item. */
function setActiveDesktopTab(tab: 'profile' | 'servers' | 'skins' | 'create' | 'settings' | 'rating'): void {
  document.querySelectorAll<HTMLElement>('[data-dtab]').forEach(el => {
    if (el.dataset.dtab === tab) el.classList.add('active');
    else el.classList.remove('active');
  });
  setMainHeader(tab);
}

/**
 * Update the lobby main panel's header (icon + title + right-side hint)
 * to reflect the currently visible content. Without this the header
 * stayed locked on "GAME ROOMS" even after switching to Profile/Skins/etc.
 */
function setMainHeader(tab: 'profile' | 'servers' | 'skins' | 'create' | 'settings' | 'rating'): void {
  const iconEl = document.getElementById('main-header-icon');
  const titleEl = document.getElementById('main-header-title');
  const rightEl = document.getElementById('main-header-right');
  if (!iconEl || !titleEl || !rightEl) return;

  const config: Record<typeof tab, { icon: string; titleKey: 'gameRooms' | 'profileTitle' | 'skinsTitle' | 'createNewRoom' | 'settings' | 'ratingTitle'; showStatus: boolean }> = {
    servers:  { icon: 'gamepad',  titleKey: 'gameRooms',     showStatus: true  },
    profile:  { icon: 'user',     titleKey: 'profileTitle',  showStatus: false },
    skins:    { icon: 'zap',      titleKey: 'skinsTitle',    showStatus: false },
    create:   { icon: 'plus',     titleKey: 'createNewRoom', showStatus: false },
    settings: { icon: 'settings', titleKey: 'settings',      showStatus: false },
    rating:   { icon: 'trophy',   titleKey: 'ratingTitle',   showStatus: false },
  };
  const c = config[tab];

  iconEl.dataset.icon = c.icon;
  titleEl.textContent = t(c.titleKey);
  // Strip stale data-t so applyTranslations() doesn't overwrite the
  // dynamic title back to gameRooms on locale change.
  titleEl.removeAttribute('data-t');
  titleEl.dataset.t = c.titleKey;
  rightEl.style.display = c.showStatus ? 'flex' : 'none';
  // Re-render the icon (icons.ts reads data-icon and replaces innerHTML).
  fillIcons();
  // If we're showing the status pill, kick off a value refresh.
  if (c.showStatus) updateHeaderStatus();
}

/** Pushes current ping (ms) + server region into the lobby header pill.
 *  Called on tab switch and every second while the lobby is open. */
function updateHeaderStatus(): void {
  const pingValue = document.getElementById('header-ping-value');
  const pingDot = document.getElementById('header-ping-dot');
  const regionValue = document.getElementById('header-region-value');
  if (!pingValue || !regionValue || !pingDot) return;

  const ping = network.connected ? network.ping : -1;
  if (ping < 0) {
    pingValue.textContent = 'OFFLINE';
    pingValue.style.color = '#ff6060';
    pingDot.style.background = '#ff6060';
    pingDot.style.boxShadow = '0 0 8px rgba(255,96,96,0.7)';
  } else {
    pingValue.textContent = `${ping} MS`;
    // Colour bands: green ≤80, yellow ≤150, red >150 ms
    const colour = ping <= 80 ? '#5acb6e' : ping <= 150 ? '#f6c545' : '#ff6060';
    pingValue.style.color = colour;
    pingDot.style.background = colour;
    pingDot.style.boxShadow = `0 0 8px ${colour}80`;
  }
  regionValue.textContent = (network.serverRegion || '?').toUpperCase();
}
// Refresh every second so the displayed ping stays fresh.
setInterval(updateHeaderStatus, 1000);

/** Close the inline mobile settings panel (return to room list). */
function closeMobileSettings(): void {
  const host = document.getElementById('mobile-settings-host');
  const roomArea = document.getElementById('room-area');
  const settingsScreen = document.getElementById('menu-settings');
  const settingsContent = document.getElementById('settings-content');
  if (host && host.style.display !== 'none') {
    if (settingsContent && settingsScreen && settingsContent.parentElement === host) {
      settingsScreen.appendChild(settingsContent);
    }
    host.style.display = 'none';
  }
  if (roomArea) roomArea.style.display = '';
}

document.querySelectorAll<HTMLElement>('#mobile-icon-sidebar .msb').forEach(btn => {
  btn.addEventListener('click', () => {
    uiClick();
    const tab = btn.dataset.mtab as 'profile' | 'servers' | 'skins' | 'create' | 'settings' | 'rating';
    if (tab === 'profile') {
      setActiveMobileTab('profile');
      closeMobileSettings();
      closeSkinsPanel();
      closeCreatePanel();
      closeRatingPanel();
      openMobileProfile();
    } else if (tab === 'servers') {
      setActiveMobileTab('servers');
      closeMobileSettings();
      closeMobileProfile();
      closeSkinsPanel();
      closeCreatePanel();
      closeRatingPanel();
      showScreen('rooms');
    } else if (tab === 'skins') {
      setActiveMobileTab('skins');
      closeMobileSettings();
      closeMobileProfile();
      closeCreatePanel();
      closeRatingPanel();
      showSkinsPanel();
    } else if (tab === 'create') {
      setActiveMobileTab('create');
      closeMobileSettings();
      closeMobileProfile();
      closeSkinsPanel();
      closeRatingPanel();
      showCreatePanel();
    } else if (tab === 'settings') {
      setActiveMobileTab('settings');
      closeMobileProfile();
      closeSkinsPanel();
      closeCreatePanel();
      closeRatingPanel();
      settingsReturnTo = 'rooms';
      openLobbySettings();
    } else if (tab === 'rating') {
      setActiveMobileTab('rating');
      closeMobileSettings();
      closeMobileProfile();
      closeSkinsPanel();
      closeCreatePanel();
      showRatingPanel();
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
  // When showing the rooms screen, default to the SERVERS tab (close any
  // inline settings/profile/skins panels left from a prior session).
  if (name === 'rooms') {
    closeMobileSettings();
    closeMobileProfile();
    closeSkinsPanel();
    closeCreatePanel();
    setActiveDesktopTab('servers');
    if (isMobile) setActiveMobileTab('servers');
  }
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
  let savedName = localStorage.getItem('username');
  if (!savedName || savedName === 'undefined' || savedName === 'null') {
    savedName = 'guest_' + Math.floor(Math.random() * 9000 + 1000);
  }
  network.username = savedName;
  localStorage.setItem('username', savedName);
  lobbyUsernameInput.value = savedName;
  network.send({ type: PacketType.Hello, username: savedName });
  updateHeaderProfile();
  showScreen('rooms');
};

// ─── RECONNECT OFFER MODAL ─────────────────────────────────────────────────
const reconnectModal    = document.getElementById('reconnect-modal')!;
const reconnectRoomName = document.getElementById('reconnect-room-name')!;
const reconnectMapName  = document.getElementById('reconnect-map-name')!;
const reconnectTimer    = document.getElementById('reconnect-timer')!;
const reconnectTimerBar = document.getElementById('reconnect-timer-bar')!;
const reconnectAcceptBtn = document.getElementById('reconnect-accept-btn')!;
const reconnectLeaveBtn  = document.getElementById('reconnect-leave-btn')!;

let _reconnectCountdownId: number | null = null;
let _pendingReconnectRoomId: string | null = null;

function closeReconnectModal() {
  reconnectModal.style.display = 'none';
  if (_reconnectCountdownId !== null) {
    clearInterval(_reconnectCountdownId);
    _reconnectCountdownId = null;
  }
  _pendingReconnectRoomId = null;
}

function showReconnectModal(roomId: string, roomName: string, mapName: string) {
  _pendingReconnectRoomId = roomId;
  reconnectRoomName.textContent = roomName;
  reconnectMapName.textContent  = `${t('map')}: ${mapName.toUpperCase()}`;
  reconnectModal.style.display  = 'flex';
  // Apply locale-specific strings for title, session label, button texts
  fillTranslations(reconnectModal);

  // Reset timer state
  reconnectTimer.style.color = '#c3f400';

  // 30-second countdown matching server's reconnect window
  let secsLeft = 30;
  reconnectTimer.textContent = `${secsLeft}s`;

  // Reset bar to 100% instantly (no transition), then let 30s transition drain it to 0%
  reconnectTimerBar.style.transition = 'none';
  reconnectTimerBar.style.width = '100%';
  // Force a reflow so the browser registers the 100% before enabling transition
  void reconnectTimerBar.offsetWidth;
  reconnectTimerBar.style.transition = 'width 30s linear';
  reconnectTimerBar.style.width = '0%';

  if (_reconnectCountdownId !== null) clearInterval(_reconnectCountdownId);
  _reconnectCountdownId = window.setInterval(() => {
    secsLeft--;
    reconnectTimer.textContent = `${secsLeft}s`;
    // Last 10 seconds — change text color to red (do NOT touch bar style, it would reset the animation)
    if (secsLeft <= 10) {
      reconnectTimer.style.color = '#ff4d4d';
    }
    if (secsLeft <= 0) {
      closeReconnectModal();
    }
  }, 1000);
}

network.onReconnectOffer = (roomId, roomName, mapName) => {
  showReconnectModal(roomId, roomName, mapName);
};

reconnectAcceptBtn.addEventListener('click', () => {
  closeReconnectModal();
  // Tell server we're rejoining
  network.send({ type: PacketType.ReconnectAccept });
  // Start game as if we just joined — server will send PlayerJoined
  startGameAfterJoin();
});

reconnectLeaveBtn.addEventListener('click', () => {
  // Tell server to remove us from the room immediately
  network.send({ type: PacketType.LeaveRoom });
  closeReconnectModal();
  // Stay in lobby — server sends RoomList after LeaveRoom
  showScreen('rooms');
});

// On disconnect mid-game - reload page to start fresh (avoid stale identity/state).
// Skipped when we're intentionally leaving the room (soft-leave path).
network.onDisconnect = () => {
  if (network.isDuplicateLogin) {
    if (gameStarted) {
      leaveRoomSoft();
    }
    return;
  }
  if (gameStarted && !isLeavingRoom) {
    setTimeout(() => location.reload(), 500);
  }
};

/**
 * Soft leave-room: dispose game engine, send LeaveRoom to server, return
 * to lobby — WITHOUT page reload. This preserves fullscreen + landscape
 * orientation lock across the lobby ↔ game transition.
 *
 * Sending PacketType.LeaveRoom before closing the WS tells the server this
 * is an intentional exit so it skips the 30s reconnect window and removes
 * the player immediately. The network module still reconnects (500ms) but
 * the server treats the new connection as a fresh lobby session.
 */
function leaveRoomSoft(): void {
  if (!gameStarted) return;
  isLeavingRoom = true;
  gameStarted = false;
  (window as any).__gameStarted = false;
  window.onbeforeunload = null;

  // ── Step 1: silence all game audio callbacks immediately ──────────────────
  // These callbacks are set up by startGameAfterJoin. While in the lobby the
  // WS is still live for a moment (before close), packets like ShotFired keep
  // arriving from the room. Nulling callbacks prevents playShootAt / playReloadAt
  // from firing sounds in the background.
  network.onRemoteShot = null;
  network.onRemoteReload = null;
  network.onRoundEnd = null;
  network.onRoundStart = null;
  network.onRoundEndDetail = null;
  network.onStreak = null;
  network.onDamaged = null;
  network.onHit = null;
  network.onKill = null;
  network.onMyDeath = null;
  network.onRespawn = null;
  network.onPickupState = null;
  network.onReconcile = null;
  network.onMapChange = null;
  network.onTeamChange = null;

  // ── Step 2: dispose Babylon engine + scene + HUD ──────────────────────────
  const cleanup = (window as any).__cleanupGame as (() => void) | undefined;
  if (cleanup) {
    try { cleanup(); } catch (e) { console.warn('[leave] cleanup failed', e); }
  }

  // Bump session counter — startGameAfterJoin appends ?v=N to GLB / texture
  // URLs so Babylon's GLTF loader cannot re-use Texture instances bound to
  // the disposed engine. (Without this, the next room rendered all-white
  // because materials sampled dead-context textures.)
  (window as any).__gameSessionN = ((window as any).__gameSessionN || 1) + 1;

  // ── Step 3: send LeaveRoom packet, then close WS ──────────────────────────
  // The server handles LeaveRoom by removing us immediately (no 30s window).
  // We close the WS right after — network module auto-reconnects in 500ms.
  const ws = (network as any).ws as WebSocket | undefined;
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'leave_room' }));
    } catch {}
    // Give the frame 50ms to flush before closing
    setTimeout(() => {
      try { ws.close(); } catch {}
    }, 50);
  }

  // Show lobby UI immediately. After reconnect, network.onConnect will
  // re-trigger showScreen('rooms') so the lobby refreshes its room list.
  showScreen('rooms');

  // Reset the leaving flag once auto-reconnect should have completed.
  setTimeout(() => { isLeavingRoom = false; }, 3000);
}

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
let lastRoomsHash = '';

network.onRoomList = (rooms, maps) => {
  lastRooms = rooms;
  // Auto-populate maps dropdown when server sends fresh list
  if (maps && maps.length > 0) {
    const sel = document.getElementById('room-map') as HTMLSelectElement | null;
    if (sel) {
      const current = sel.value;
      while (sel.options.length > 0) sel.remove(0);
      for (const m of maps) {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = m.replace(/[_-]/g, ' ').toUpperCase();
        sel.appendChild(opt);
      }
      // Restore previous selection if still in list
      if (maps.includes(current)) sel.value = current;
    }
  }

  // Update stats (always, cheap)
  const totalPlayers = rooms.reduce((s, r) => s + r.playerCount, 0);
  statOnline.textContent = String(totalPlayers);
  statRooms.textContent = String(rooms.length);
  // Mirror to mobile profile panel stats
  const profOn = document.getElementById('profile-stat-online');
  const profRm = document.getElementById('profile-stat-rooms');
  if (profOn) profOn.textContent = String(totalPlayers);
  if (profRm) profRm.textContent = String(rooms.length);

  // Skip full re-render if rooms list is identical to last update
  const hash = rooms.map(r => `${r.id}:${r.name}:${r.mapName}:${r.playerCount}/${r.maxPlayers}:${r.blueCount ?? 0}/${r.redCount ?? 0}`).join('|');
  if (hash === lastRoomsHash) return;
  const isFirstRender = lastRoomsHash === '';
  lastRoomsHash = hash;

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
      console.log('[lobby] card clicked, room id =', id);
      uiClick();
      // Join as spectator. The team-select overlay auto-shows after spawn
      // (when myTeam=-1 from server's PlayerJoined response).
      joinRoom(id);
    });
    card.addEventListener('mouseenter', () => uiHover());
  });

  // Add slide-in animation only for the first render
  if (isFirstRender) {
    roomAreaEl.classList.add('room-area-anim');
    setTimeout(() => roomAreaEl.classList.remove('room-area-anim'), 600);
  }
};

function mapPreview(mapName: string): { bg: string; iconName: 'crosshair' | 'shield' | 'target' | 'flame' } {
  switch (mapName) {
    case 'dustfield': return { bg: 'linear-gradient(135deg,#c19a52,#7a5e2a)', iconName: 'flame' };
    case 'fy_iceworld': return { bg: 'linear-gradient(135deg,#1a3a4d,#0a1a25)', iconName: 'crosshair' };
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
const profileUsernameInput = document.getElementById('profile-username-input') as HTMLInputElement | null;

mobileQuickPlay?.addEventListener('click', () => {
  uiClick();
  const room = lastRooms.find(r => r.playerCount < r.maxPlayers);
  if (room) joinRoom(room.id);
});

// Sync the mobile profile name input with the main username field both ways.
// The main #lobby-username-input lives in the desktop sidebar (hidden on mobile)
// but it's the source of truth for username state.
if (profileUsernameInput && lobbyUsernameInput) {
  profileUsernameInput.value = lobbyUsernameInput.value;
  profileUsernameInput.addEventListener('input', () => {
    lobbyUsernameInput.value = profileUsernameInput.value;
    lobbyUsernameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  profileUsernameInput.addEventListener('change', () => {
    const newName = profileUsernameInput.value.trim() || 'guest';
    profileUsernameInput.value = newName;
    lobbyUsernameInput.value = newName;
    localStorage.setItem('username', newName);
    network.username = newName;
    updateHeaderProfile();
    network.forceReconnect();
  });
  lobbyUsernameInput.addEventListener('input', () => {
    profileUsernameInput.value = lobbyUsernameInput.value;
    updateHeaderProfile();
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

/** Show the inline create-room panel (mirrors profile/skins pattern). */
function showCreatePanel(): void {
  const host = document.getElementById('lobby-create-host');
  const roomArea = document.getElementById('room-area');
  if (!host) return;
  closeMobileSettings();
  closeMobileProfile();
  closeSkinsPanel();
  host.style.display = 'flex';
  if (roomArea) roomArea.style.display = 'none';
  renderMapPickerGrid();
  setTimeout(() => roomNameInput?.focus(), 50);
}

/**
 * Build the visual map-picker grid inside #map-picker-grid. Each card
 * contains a top-down 2D preview rendered via drawMapPreview() from
 * server-supplied MapData. The clicked card sets the hidden
 * <select id="room-map"> value (so existing CreateRoom logic keeps
 * working) and applies an active-state highlight.
 *
 * Re-runs on every showCreatePanel() — handles the case where the
 * MapsCatalog packet arrives after the user already opened the panel.
 */
function renderMapPickerGrid(): void {
  const grid = document.getElementById('map-picker-grid');
  const sel = document.getElementById('room-map') as HTMLSelectElement | null;
  if (!grid || !sel) return;

  const catalog = network.mapsCatalog || {};
  const names = Object.keys(catalog).sort();
  if (names.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:#666;font-size:11px;letter-spacing:0.2em;padding:24px 0;">${t('loadingMaps')}</div>`;
    return;
  }

  // Sync hidden <select> options with available maps so reading
  // sel.value later resolves to a real map name.
  while (sel.firstChild) sel.removeChild(sel.firstChild);
  for (const n of names) {
    const opt = document.createElement('option');
    opt.value = n;
    opt.textContent = n.toUpperCase();
    sel.appendChild(opt);
  }

  // Choose initial selection: keep prior selection if still present,
  // otherwise first available map.
  if (!names.includes(sel.value)) sel.value = names[0];

  // Build cards.
  grid.innerHTML = names.map(name => `
    <button type="button" data-map-name="${name}"
      style="position:relative;padding:0;border:1.5px solid rgba(255,255,255,0.08);background:rgba(0,0,0,0.4);border-radius:8px;cursor:pointer;overflow:hidden;font-family:'JetBrains Mono',monospace;text-align:left;transition:border-color 0.15s,transform 0.15s;">
      <canvas data-map-canvas="${name}" style="display:block;width:100%;height:120px;background:#0a0c10;"></canvas>
      <div style="padding:10px 12px;display:flex;align-items:center;justify-content:space-between;background:rgba(0,0,0,0.6);">
        <span style="color:#fff;font-size:12px;letter-spacing:0.15em;font-weight:700;">${name.toUpperCase()}</span>
        <span style="color:#666;font-size:9px;letter-spacing:0.2em;" data-objects-count></span>
      </div>
    </button>
  `).join('');

  // Render previews + wire object counters.
  for (const name of names) {
    const canvas = grid.querySelector<HTMLCanvasElement>(`canvas[data-map-canvas="${CSS.escape(name)}"]`);
    if (!canvas) continue;
    // Defer so canvas has its layout dimensions before we draw.
    requestAnimationFrame(() => drawMapPreview(canvas, catalog[name]));
    const card = canvas.closest('button')!;
    const counter = card.querySelector('[data-objects-count]');
    if (counter) {
      const objs = catalog[name].objects?.filter(o => o.type === 'box').length ?? 0;
      counter.textContent = `${objs} ${t('objects')}`;
    }
  }

  // Apply highlight to a card without firing a real click event
  // (avoids UI sound + double-handlers on initial render).
  const setActive = (name: string) => {
    sel.value = name;
    grid.querySelectorAll<HTMLButtonElement>('button[data-map-name]').forEach(b => {
      const active = b.dataset.mapName === name;
      b.style.borderColor = active ? '#c3f400' : 'rgba(255,255,255,0.08)';
      b.style.transform = active ? 'translateY(-1px)' : 'translateY(0)';
      b.style.boxShadow = active ? '0 6px 24px rgba(195,244,0,0.18)' : 'none';
    });
  };

  // Wire clicks.
  grid.querySelectorAll<HTMLButtonElement>('button[data-map-name]').forEach(btn => {
    btn.addEventListener('click', () => {
      uiClick();
      setActive(btn.dataset.mapName!);
    });
    btn.addEventListener('mouseenter', () => uiHover());
  });

  // Initial active state (silent).
  setActive(sel.value);
}

// Refresh the picker if MapsCatalog arrives after the panel is already open.
function closeCreatePanel(): void {
  const host = document.getElementById('lobby-create-host');
  const roomArea = document.getElementById('room-area');
  if (host) host.style.display = 'none';
  if (roomArea) roomArea.style.display = '';
}

openCreateBtn.addEventListener('click', () => {
  uiClick();
  setActiveDesktopTab('create');
  showCreatePanel();
});
openCreateBtn.addEventListener('mouseenter', () => uiHover());

mobileCreateRoom?.addEventListener('click', () => {
  uiClick();
  showCreatePanel();
});

createBtn.addEventListener('click', () => {
  uiClick();
  const name = roomNameInput.value.trim() || `Protocol ${Math.floor(Math.random() * 999)}`;
  const mapName = roomMapSelect.value;
  const durationMin = selectedDuration;
  const hpRegen = selectedHpRegen;
  network.send({ type: PacketType.CreateRoom, name, mapName, durationMin, hpRegen });
  closeCreatePanel();
  startGameAfterJoin();
});
createBtn.addEventListener('mouseenter', () => uiHover());
roomNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBtn.click();
  if (e.key === 'Escape') {
    closeCreatePanel();
    setActiveDesktopTab('servers');
  }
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

// HP regen picker — Modern (regen ON) vs Classic (regen OFF, like CS 1.6).
let selectedHpRegen = true;
const hpregenButtons = document.querySelectorAll<HTMLButtonElement>('#hpregen-picker button');
hpregenButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    uiClick();
    selectedHpRegen = btn.dataset.hpregen === '1';
    hpregenButtons.forEach(b => {
      const isActive = b === btn;
      b.style.background = isActive ? 'rgba(195,244,0,0.18)' : 'rgba(0,0,0,0.3)';
      b.style.borderColor = isActive ? 'var(--green)' : 'var(--border)';
      b.style.color = isActive ? 'var(--green)' : 'var(--muted)';
    });
  });
  btn.addEventListener('mouseenter', () => uiHover());
});

async function joinRoom(roomId: string, team?: number) {
  console.log('[lobby] joinRoom send', { roomId, team, connected: network.connected });
  // On mobile: silently re-acquire fullscreen + landscape lock (this call is
  // inside a user gesture handler so the browser will allow it).
  // Wait for it to settle before creating Babylon engine so the canvas
  // is sized for landscape from the start (avoids blurry / squished render).
  if (isMobile) {
    await ensureFullscreenLandscape();
    // Give browser a frame to actually apply the new dimensions
    await new Promise(r => setTimeout(r, 150));
  }
  // If the WebSocket is mid-reconnect (e.g. we just left another room <2s
  // ago), wait for it to come back before sending JoinRoom. Without this,
  // the JoinRoom packet gets queued and the server adds us to the room
  // AFTER startGameAfterJoin has already finished its waitForMap timeout
  // and built the scene with no map loaded.
  if (!network.connected) {
    console.log('[lobby] joinRoom: waiting for WS reconnect…');
    const start = Date.now();
    while (!network.connected && Date.now() - start < 5000) {
      await new Promise(r => setTimeout(r, 50));
    }
  }
  const avatar = localStorage.getItem('avatar') || undefined;
  network.send({ type: PacketType.JoinRoom, roomId, team, avatar });
  startGameAfterJoin();
}

/**
 * Show CS 1.6-style team-select modal. Sends ChooseTeam packet to server
 * with the selected team. Server validates + respawns. Used both:
 *   - automatically when player first joins a room (myTeam = -1)
 *   - when player presses M during a match to switch teams
 * roomId is optional — only used to look up team counts in the lobby cache.
 */
function showTeamSelect(roomId?: string): void {
  console.log('[team-select] show', roomId);
  const existing = document.getElementById('team-select-overlay');
  if (existing) existing.remove();

  // Find current team counts: prefer live from network.players (in-game),
  // fall back to lobby room cache.
  let blueCount = 0, redCount = 0, maxPerTeam = 5;
  if (gameStarted) {
    for (const p of network.players.values()) {
      if (p.isBot) continue; // Skip bots in the team capacity count!
      if (p.team === 0) blueCount++;
      else if (p.team === 1) redCount++;
    }
    if (network.myTeam === 0) blueCount++;
    else if (network.myTeam === 1) redCount++;
  } else if (roomId) {
    const room = lastRooms.find(r => r.id === roomId);
    blueCount = room?.blueCount ?? 0;
    redCount = room?.redCount ?? 0;
    maxPerTeam = Math.ceil((room?.maxPlayers ?? 10) / 2);
  }

  const myTeam = network.myTeam;
  const onSpectate = myTeam !== null;  // show spectate button to any connected player

  const el = document.createElement('div');
  el.id = 'team-select-overlay';
  el.style.cssText = `position:fixed;inset:0;z-index:99999;background:rgba(8,8,12,0.65);backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);display:flex;align-items:center;justify-content:center;font-family:'Outfit','Inter',sans-serif;`;
  el.innerHTML = `
    <style>
      #team-select-overlay {
        animation: fadeIn 0.25s ease-out forwards;
      }
      .ts-card {
        background: rgba(18, 20, 30, 0.6);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        padding: 24px 16px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
        position: relative;
        overflow: hidden;
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        width: 100%;
      }
      .ts-card::before {
        content: '';
        position: absolute;
        inset: 0;
        opacity: 0;
        transition: opacity 0.25s ease;
        z-index: 0;
      }
      .ts-card:hover {
        transform: translateY(-4px);
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
      }
      
      /* Blue Team Card Specifics */
      .ts-blue-card {
        color: #4fc3f7;
        border-color: rgba(79, 195, 247, 0.2);
      }
      .ts-blue-card::before {
        background: linear-gradient(180deg, rgba(79, 195, 247, 0.08) 0%, transparent 100%);
      }
      .ts-blue-card:hover {
        border-color: #4fc3f7;
        box-shadow: 0 12px 30px rgba(79, 195, 247, 0.15);
      }
      .ts-blue-card:hover::before {
        opacity: 1;
      }
      .ts-blue-card.active {
        border-color: #c3f400;
        box-shadow: 0 0 20px rgba(195, 244, 0, 0.25);
      }
      
      /* Red Team Card Specifics */
      .ts-red-card {
        color: #ff571a;
        border-color: rgba(255, 87, 26, 0.2);
      }
      .ts-red-card::before {
        background: linear-gradient(180deg, rgba(255, 87, 26, 0.08) 0%, transparent 100%);
      }
      .ts-red-card:hover {
        border-color: #ff571a;
        box-shadow: 0 12px 30px rgba(255, 87, 26, 0.15);
      }
      .ts-red-card:hover::before {
        opacity: 1;
      }
      .ts-red-card.active {
        border-color: #c3f400;
        box-shadow: 0 0 20px rgba(195, 244, 0, 0.25);
      }

      .ts-icon-wrapper {
        width: 64px;
        height: 64px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        margin-bottom: 16px;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.05);
        transition: all 0.25s ease;
        z-index: 1;
      }
      .ts-blue-card:hover .ts-icon-wrapper {
        background: rgba(79, 195, 247, 0.1);
        border-color: rgba(79, 195, 247, 0.2);
        transform: scale(1.05);
      }
      .ts-red-card:hover .ts-icon-wrapper {
        background: rgba(255, 87, 26, 0.1);
        border-color: rgba(255, 87, 26, 0.2);
        transform: scale(1.05);
      }

      .ts-icon-wrapper svg {
        width: 28px;
        height: 28px;
        transition: all 0.25s ease;
      }

      .ts-team-name {
        font-family: 'Anton', sans-serif;
        font-size: 24px;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        margin-bottom: 4px;
        z-index: 1;
      }
      
      .ts-team-count {
        font-family: 'Outfit', sans-serif;
        font-size: 13px;
        font-weight: 700;
        color: #888;
        z-index: 1;
      }

      .ts-secondary-btn {
        background: rgba(255, 255, 255, 0.02);
        border: 1px solid rgba(255, 255, 255, 0.06);
        color: #aaa;
        border-radius: 6px;
        padding: 8px 18px;
        font-family: 'Outfit', sans-serif;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.05em;
        cursor: pointer;
        transition: all 0.2s ease;
        outline: none;
      }
      .ts-secondary-btn:hover {
        background: rgba(255, 255, 255, 0.06);
        border-color: rgba(255, 255, 255, 0.15);
        color: #fff;
      }

      .ts-card:disabled {
        opacity: 0.35 !important;
        cursor: not-allowed !important;
        transform: none !important;
        box-shadow: none !important;
        border-color: rgba(255, 255, 255, 0.05) !important;
      }
      .ts-card:disabled::before {
        display: none !important;
      }
      .ts-card:disabled .ts-icon-wrapper {
        background: transparent !important;
        border-color: rgba(255, 255, 255, 0.03) !important;
        transform: none !important;
      }

      @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }

      @media (max-width: 500px) {
        .ts-container {
          padding: 24px 16px !important;
          border-radius: 12px !important;
        }
        .ts-title {
          font-size: 24px !important;
          margin-bottom: 2px !important;
        }
        .ts-subtitle {
          margin-bottom: 18px !important;
        }
        .ts-grid {
          gap: 10px !important;
          margin-bottom: 18px !important;
        }
        .ts-card {
          padding: 14px 8px !important;
          border-radius: 8px !important;
        }
        .ts-icon-wrapper {
          width: 44px !important;
          height: 44px !important;
          margin-bottom: 6px !important;
        }
        .ts-icon-wrapper svg {
          width: 20px !important;
          height: 20px !important;
        }
        .ts-team-name {
          font-size: 18px !important;
        }
        .ts-team-count {
          font-size: 11px !important;
        }
      }
    </style>
    <div class="ts-container" style="
      background: rgba(18, 20, 30, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      box-shadow: 0 30px 90px rgba(0,0,0,0.85);
      backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
      padding: 36px;
      width: min(480px, 94vw);
      text-align: center;
      position: relative;
    ">
      <div class="ts-title" style="font-family:'Anton',sans-serif;font-size:32px;color:#c3f400;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:4px;">
        ${t('selectTeam')}
      </div>
      <div class="ts-subtitle" style="font-family:'Outfit',sans-serif;font-size:11px;font-weight:700;color:#666;letter-spacing:0.15em;text-transform:uppercase;margin-bottom:28px;">
        ${t('chooseSide')}
      </div>

      <div class="ts-grid" style="display:flex;gap:18px;margin-bottom:24px;">
        <!-- Blue Team Button/Card -->
        <button id="ts-blue" class="ts-card ts-blue-card ${myTeam === 0 ? 'active' : ''}" style="flex:1;border-style:solid;border-width:2px;outline:none;">
          <div class="ts-icon-wrapper">
            <span data-icon="shield" data-icon-size="28" data-icon-color="#4fc3f7"></span>
          </div>
          <div class="ts-team-name">${t('blue')}</div>
          <div class="ts-team-count">${blueCount}/${maxPerTeam}</div>
        </button>

        <!-- Red Team Button/Card -->
        <button id="ts-red" class="ts-card ts-red-card ${myTeam === 1 ? 'active' : ''}" style="flex:1;border-style:solid;border-width:2px;outline:none;">
          <div class="ts-icon-wrapper">
            <span data-icon="swords" data-icon-size="28" data-icon-color="#ff571a"></span>
          </div>
          <div class="ts-team-name">${t('red')}</div>
          <div class="ts-team-count">${redCount}/${maxPerTeam}</div>
        </button>
      </div>

      <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
        ${onSpectate ? `<button id="ts-spec" class="ts-secondary-btn" style="text-transform:uppercase;">${t('spectateBtn')}</button>` : ''}
        ${myTeam === -1 ? `<div style="font-family:'Outfit',sans-serif;font-weight:700;font-size:10px;color:#555;letter-spacing:0.15em;text-transform:uppercase;">${t('currentlySpectating')}</div>` : ''}
        <button id="ts-cancel" style="background:transparent;border:none;color:#666;font-family:'Outfit',sans-serif;font-weight:700;font-size:11px;letter-spacing:0.05em;cursor:pointer;text-transform:uppercase;transition:color 0.2s;" onmouseover="this.style.color='#fff'" onmouseout="this.style.color='#666'">${t('closeEsc')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  fillIcons(el);

  const close = () => el.remove();
  const blueBtn = el.querySelector<HTMLButtonElement>('#ts-blue')!;
  const redBtn = el.querySelector<HTMLButtonElement>('#ts-red')!;
  if (blueCount >= maxPerTeam && myTeam !== 0) { blueBtn.disabled = true; }
  if (redCount >= maxPerTeam && myTeam !== 1) { redBtn.disabled = true; }
  blueBtn.addEventListener('click', () => {
    uiClick();
    network.send({ type: PacketType.ChooseTeam, team: 0 });
    close();
  });
  redBtn.addEventListener('click', () => {
    uiClick();
    network.send({ type: PacketType.ChooseTeam, team: 1 });
    close();
  });
  el.querySelector('#ts-spec')?.addEventListener('click', () => {
    uiClick();
    network.send({ type: PacketType.ChooseTeam, team: -1 });
    close();
  });
  el.querySelector('#ts-cancel')!.addEventListener('click', close);
}

// Expose to in-game M-key handler (set in startGameAfterJoin)
(window as any).__showTeamSelect = showTeamSelect;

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

  // Window/document listeners for this match are removed in __cleanupGame.
  // Previously they piled up across matches: after leaving, Esc still drove the
  // old (disposed) pause menu and leaving fullscreen re-armed the
  // "leave site?" prompt in the lobby.
  const gameListeners = new AbortController();
  const gameSignal = gameListeners.signal;

  // --- DYNAMIC IMPORTS FOR BABYLON CORE ---
  const { Engine, Scene, HemisphericLight, DirectionalLight, Vector3, SceneLoader, DefaultRenderingPipeline, Matrix, Color3, MeshBuilder, StandardMaterial, DynamicTexture, Texture } = await import('@babylonjs/core');
  await import('@babylonjs/loaders/glTF');
  const { createFPSCamera, applyCameraSettings, applyTouchAim } = await import('./camera.js');
  const { SpectatorCamera } = await import('./spectator.js');
  const mapModule = await import('./map.js');
  const loadMap = mapModule.loadMap;
  const toggleCollisionDebug = mapModule.toggleCollisionDebug;
  // mapModule.pickupMeshes will be accessed via mapModule.pickupMeshes
  const { InputManager } = await import('./input.js');
  const { PlayerRenderer } = await import('./players.js');
  const { ShootingManager } = await import('./shooting.js');
  const { HUD } = await import('./hud.js');
  // ----------------------------------------

  gameStarted = true;
  (window as any).__gameStarted = true;

  window.onbeforeunload = (e) => {
    e.preventDefault();
    e.returnValue = '';
    return '';
  };

  // CRITICAL ordering: build + append the loading overlay BEFORE we hide
  // the lobby. Otherwise there's a brief frame where the lobby is gone but
  // the overlay isn't in the DOM yet, exposing the empty Babylon canvas
  // (black) and giving the user a "black flash" before the loader fades in.

  // Polished loading overlay — stays visible until ALL assets (player +
  // arms + weapon GLBs, textures, server state) are fully loaded.
  // Replaces the old "hide when myTeam arrives" path that caused the
  // weapon to pop in late.
  let loadingEl = document.getElementById('connecting-overlay');
  if (!loadingEl) {
    loadingEl = document.createElement('div');
    loadingEl.id = 'connecting-overlay';
    loadingEl.style.cssText = `
      position:fixed;inset:0;z-index:300;
      background:radial-gradient(ellipse at center, #0e1320 0%, #050709 100%);
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      font-family:'JetBrains Mono',monospace;color:#fff;gap:0;overflow:hidden;
    `;
    loadingEl.innerHTML = `
      <style>
        @keyframes ld-pulse {
          0%, 100% { opacity: 0.85; text-shadow:0 0 28px rgba(255,87,26,0.55), 0 0 48px rgba(255,87,26,0.3); }
          50% { opacity: 1; text-shadow:0 0 36px rgba(255,87,26,0.8), 0 0 64px rgba(255,87,26,0.5); }
        }
        @keyframes ld-spin { to { transform: rotate(360deg); } }
        @keyframes ld-fade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes ld-grid {
          0% { background-position: 0 0; }
          100% { background-position: 80px 80px; }
        }
        @keyframes ld-scan {
          0% { transform: translateY(-100%); }
          100% { transform: translateY(100vh); }
        }

        #connecting-overlay { animation: ld-fade 0.35s ease-out; }

        /* Scanline + grid background */
        #connecting-overlay .ld-grid {
          position:absolute;inset:0;
          background-image:
            linear-gradient(rgba(195,244,0,0.04) 1px, transparent 1px),
            linear-gradient(90deg, rgba(195,244,0,0.04) 1px, transparent 1px);
          background-size: 80px 80px;
          animation: ld-grid 16s linear infinite;
          pointer-events:none;
          mask-image: radial-gradient(ellipse at center, black 30%, transparent 80%);
        }
        #connecting-overlay .ld-scanline {
          position:absolute;left:0;right:0;height:120px;
          background: linear-gradient(180deg, transparent, rgba(195,244,0,0.04), transparent);
          animation: ld-scan 3.6s linear infinite;
          pointer-events:none;
        }
        #connecting-overlay .ld-vignette {
          position:absolute;inset:0;
          background: radial-gradient(ellipse at center, transparent 50%, rgba(0,0,0,0.65));
          pointer-events:none;
        }

        #connecting-overlay .ld-card {
          position:relative;display:flex;flex-direction:column;align-items:center;gap:20px;
          padding: 28px 56px;
        }

        #connecting-overlay .ld-logo {
          font-family:'Anton','Impact',sans-serif;
          font-size:78px;letter-spacing:0.22em;
          color:#ff571a;
          animation: ld-pulse 2.0s ease-in-out infinite;
          line-height:1;
          margin-bottom:4px;
        }
        #connecting-overlay .ld-tag {
          font-family:'JetBrains Mono',monospace;
          font-size:9px;letter-spacing:0.6em;color:#c3f400;
          opacity:0.7;margin-top:-12px;
        }

        #connecting-overlay .ld-spinner {
          width:46px;height:46px;
          border:3px solid rgba(195,244,0,0.12);
          border-top-color:#c3f400;border-radius:50%;
          animation: ld-spin 0.9s linear infinite;
          box-shadow:0 0 24px rgba(195,244,0,0.2);
        }

        #connecting-overlay .ld-text {
          font-size:13px;letter-spacing:0.4em;color:#c3f400;
          font-weight:700;text-transform:uppercase;
        }
        #connecting-overlay .ld-sub {
          font-size:10px;letter-spacing:0.25em;color:#888;
          text-transform:uppercase;
          min-height:14px; /* avoid layout shift when sub text changes */
        }

        /* Progress: discrete-step bar (0-100) */
        #connecting-overlay .ld-progress {
          width:280px;height:4px;background:rgba(255,255,255,0.05);
          border-radius:4px;overflow:hidden;position:relative;
          border:1px solid rgba(255,255,255,0.04);
        }
        #connecting-overlay .ld-progress-fill {
          position:absolute;inset:0 auto 0 0;width:0%;
          background:linear-gradient(90deg, #c3f400, #ff571a);
          box-shadow:0 0 12px rgba(195,244,0,0.5);
          transition:width 0.35s ease-out;
        }

        /* Stage indicator dots */
        #connecting-overlay .ld-stages {
          display:flex;gap:6px;
          margin-top:6px;
        }
        #connecting-overlay .ld-stage {
          width:6px;height:6px;border-radius:50%;
          background:rgba(255,255,255,0.1);
          transition: background 0.3s, box-shadow 0.3s;
        }
        #connecting-overlay .ld-stage.active {
          background:#c3f400;box-shadow:0 0 10px rgba(195,244,0,0.8);
        }

        #connecting-overlay .ld-pct {
          font-family:'Anton',sans-serif;font-size:14px;letter-spacing:0.15em;color:#c3f400;
          margin-top:-2px;
          min-height:18px;
          font-weight:400;
        }
      </style>
      <div class="ld-grid"></div>
      <div class="ld-scanline"></div>
      <div class="ld-vignette"></div>

      <div class="ld-card">
        <div class="ld-logo">ONESHOT</div>
        <div class="ld-tag">TACTICAL · MULTIPLAYER · FPS</div>
        <div class="ld-spinner"></div>
        <div class="ld-text" id="ld-text">CONNECTING</div>
        <div class="ld-sub" id="ld-sub">establishing session</div>
        <div class="ld-progress"><div class="ld-progress-fill" id="ld-progress-fill"></div></div>
        <div class="ld-stages" id="ld-stages">
          <div class="ld-stage"></div>
          <div class="ld-stage"></div>
          <div class="ld-stage"></div>
          <div class="ld-stage"></div>
        </div>
        <div class="ld-pct" id="ld-pct">0%</div>
      </div>
    `;
    document.body.appendChild(loadingEl);
  } else {
    loadingEl.style.display = 'flex';
  }

  // Now safe to hide the lobby — overlay is already covering the page.
  showScreen('none');

  /** Update loader text + progress percentage. stage 1-4 controls dot indicator. */
  const setLoaderText = (main: string, sub?: string, stage?: number) => {
    const tx = document.getElementById('ld-text'); if (tx) tx.textContent = main;
    const sx = document.getElementById('ld-sub'); if (sx && sub !== undefined) sx.textContent = sub;
    if (stage !== undefined && stage >= 1 && stage <= 4) {
      const pct = stage * 25;
      const fill = document.getElementById('ld-progress-fill') as HTMLElement | null;
      if (fill) fill.style.width = `${pct}%`;
      const pctEl = document.getElementById('ld-pct'); if (pctEl) pctEl.textContent = `${pct}%`;
      const stages = document.querySelectorAll<HTMLElement>('#ld-stages .ld-stage');
      stages.forEach((el, i) => el.classList.toggle('active', i < stage));
    }
  };
  const hideLoader = () => {
    const el = document.getElementById('connecting-overlay');
    if (!el) return;
    // Push to 100% before fade so the user sees the bar complete.
    const fill = document.getElementById('ld-progress-fill') as HTMLElement | null;
    if (fill) fill.style.width = '100%';
    const pctEl = document.getElementById('ld-pct'); if (pctEl) pctEl.textContent = '100%';
    document.querySelectorAll<HTMLElement>('#ld-stages .ld-stage').forEach(s => s.classList.add('active'));
    // Smooth fade out, then hide.
    el.style.transition = 'opacity 0.35s ease-out';
    el.style.opacity = '0';
    setTimeout(() => { el.style.display = 'none'; el.style.opacity = '1'; }, 380);
  };

  // Try lock orientation to landscape on mobile
  if (isMobile) {
    try {
      if ((screen.orientation as any)?.lock) {
        await (screen.orientation as any).lock('landscape').catch(() => {});
      }
      // NOTE: requestFullscreen is intentionally NOT called here. By this
      // point in startGameAfterJoin we're past awaits, the original user-
      // gesture context is stale, and Chrome would log a warning. Fullscreen
      // is acquired earlier inside joinRoom() via ensureFullscreenLandscape()
      // which runs in the fresh tap handler.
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
  setLoaderText('SYNCING', 'waiting for server...', 1);

  // Wait for server to send PlayerJoined with mapName (max 2s)
  const waitForMap = async () => {
    const start = Date.now();
    while (network.myId === '' && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 50));
    }
  };
  await waitForMap();

  setLoaderText('BUILDING WORLD', 'loading map...', 2);

  const engine = new Engine(canvas, true);
  // Importing Babylon from the package root registers the IndexedDB
  // offline provider, which makes every texture/model load first request a
  // "<file>.manifest" (404 round-trip per asset) and caches into IndexedDB.
  // Assets already carry ?v= cache-busting, so skip that entirely.
  engine.enableOfflineSupport = false;
  engine.disableManifestCheck = true;
  const _audioFwd = new Vector3();
  const _FWD = Vector3.Forward();
  // Detect macOS / Apple Silicon (M-series) - Safari/WebKit on these reports
  // platform 'MacIntel' even on M-series. Used by the graphics presets to
  // keep fanless Macs at 1x resolution. (Render resolution itself is set by
  // GraphicsManager.apply() below.)
  const isAppleSilicon = /Mac/.test(navigator.platform);
  const scene = new Scene(engine);
  scene.skipPointerMovePicking = true;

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

  // ─── SKYBOX disabled (testing if it blocks character rendering) ───
  // const skyboxSize = 200;
  // const skybox = MeshBuilder.CreateBox('skybox', { size: skyboxSize }, scene);
  // skybox.infiniteDistance = true;
  // const skyMat = new StandardMaterial('skyMat', scene);
  // skyMat.backFaceCulling = false;
  // skyMat.disableLighting = true;
  // const skyTex = new DynamicTexture('skyGradient', { width: 16, height: 256 }, scene, false);
  // const skyCtx = skyTex.getContext() as CanvasRenderingContext2D;
  // const grad = skyCtx.createLinearGradient(0, 0, 0, 256);
  // grad.addColorStop(0.0, '#4a7fb8');
  // grad.addColorStop(0.5, '#8fb1d6');
  // grad.addColorStop(1.0, '#c5d4e2');
  // skyCtx.fillStyle = grad;
  // skyCtx.fillRect(0, 0, 16, 256);
  // skyTex.update();
  // skyMat.diffuseTexture = skyTex;
  // skyMat.emissiveTexture = skyTex;
  // skyMat.diffuseColor = new Color3(0, 0, 0);
  // skybox.material = skyMat;
  // skybox.isPickable = false;

  const camera = createFPSCamera(scene, canvas);

  // Spectator: if joined as team=-1, create + activate the free-cam.
  // Switching between cameras (FPS ↔ spectator) happens via team change events.
  let spectator: SpectatorCamera | null = null;
  const updateActiveCamera = () => {
    if (network.myTeam === -1) {
      if (!spectator) {
        const startPos = network.mySpawn
          ? new Vector3(network.mySpawn.x, network.mySpawn.y, network.mySpawn.z)
          : new Vector3(0, 12, 0);
        spectator = new SpectatorCamera(scene, canvas, startPos);
      }
      scene.activeCamera = spectator.camera;
    } else {
      if (spectator) {
        spectator.dispose();
        spectator = null;
      }
      scene.activeCamera = camera;
    }
  };
  updateActiveCamera();
  network.onTeamChange = (newTeam) => {
    console.log('[client] team changed to', newTeam);
    updateActiveCamera();
  };

  // Graphics quality presets: resolution, shadows, post-processing, sky.
  // (Replaces the old desktop-only DefaultRenderingPipeline; see graphics.ts.)
  const { GraphicsManager } = await import('./graphics.js');
  let blobShadowsOn = true;
  let playerRendererRef: PlayerRenderer | null = null;
  const gfx = new GraphicsManager(engine, scene, camera, sun, ambient, {
    isMobile,
    isApple: isAppleSilicon,
    getMapMeshes: () => mapModule.getMapMeshes(),
    setBlobShadows: (on) => { blobShadowsOn = on; playerRendererRef?.setBlobShadows(on); },
    setMapNormalMaps: (on) => mapModule.setMapNormalMaps(scene, on),
    getMapName: () => network.currentMap,
  });
  gfx.apply(getGfxSetting());
  console.log('Loading map:', network.currentMap);
  await loadMap(scene, network.currentMap || 'dustfield', network.currentMapData ?? undefined);
  gfx.onMapBuilt();

  if (network.mySpawn) {
    camera.position.set(network.mySpawn.x, network.mySpawn.y, network.mySpawn.z);
    // Look toward map center (0, 0, 0)
    const dx = 0 - network.mySpawn.x;
    const dz = 0 - network.mySpawn.z;
    camera.rotation.y = Math.atan2(dx, dz);
    console.log('Spawned at:', network.mySpawn, 'team:', network.myTeam);
  }

  setLoaderText('LOADING ASSETS', 'character model...', 3);
  const v = (window as any).__gameSessionN || 1;
  const playerModel = await SceneLoader.LoadAssetContainerAsync('/models/', `player.glb?v=${v}`, scene);
  // Apply character texture (cyborgFemaleA palette) to all materials.
  // invertY=false to match glTF's UV convention (V=0 at bottom-left).
  const charTex = new Texture(`/models/Textures/cyborgFemaleA.png?v=${v}`, scene, false, false);
  for (const mat of playerModel.materials) {
    const m: any = mat;
    if ('albedoTexture' in m) m.albedoTexture = charTex;
    if ('diffuseTexture' in m) m.diffuseTexture = charTex;
  }
  const models = [playerModel, playerModel];

  const input = new InputManager(camera, network);
  const playerRenderer = new PlayerRenderer(scene, network, models);
  playerRendererRef = playerRenderer;
  playerRenderer.setBlobShadows(blobShadowsOn);
  const shooting = new ShootingManager(scene, camera, network, playerRenderer);
  // Wait until arms + weapon GLBs are in the scene before hiding the loading
  // overlay. Without this the user briefly sees the world WITHOUT a weapon,
  // then the weapon "pops in" a moment later — bad UX.
  setLoaderText('PREPARING WEAPONS', 'arms + sights...', 4);
  await shooting.ready;
  // Force at least one full render BEFORE hiding the loader. Without this
  // the canvas is still empty (the render loop starts further down) and
  // the user briefly sees a black screen between hideLoader() and the
  // first runRenderLoop tick. scene.render() flushes the populated scene
  // synchronously, so the next frame paints visible geometry.
  scene.render();
  hideLoader();

  // ── Fullscreen mode: suppresses all browser keyboard shortcuts (Ctrl+W, Ctrl+T, etc.) ──
  // This is the ONLY reliable cross-browser way to prevent Ctrl+W from closing the tab.
  // We attempt to enter fullscreen automatically; if the user denies it or the browser
  // blocks it, onbeforeunload acts as a last-resort safety net.
  const enterFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
        // Fullscreen denied — use beforeunload as fallback
        window.onbeforeunload = () => '';
      });
    }
  };
  // Browsers require fullscreen to be triggered by a user gesture.
  // The canvas click (pointer lock) counts as such a gesture.
  const gameCanvas = document.querySelector('canvas');
  if (gameCanvas) {
    gameCanvas.addEventListener('click', () => enterFullscreen(), { signal: gameSignal });
  }
  // Also try immediately (works if called within user gesture context)
  // enterFullscreen();

  // When fullscreen exits (Esc), re-enable beforeunload guard so Ctrl+W still warns
  document.addEventListener('fullscreenchange', () => {
    window.onbeforeunload = document.fullscreenElement ? null : () => '';
  }, { signal: gameSignal });
  // Initial state: if not fullscreen yet, protect with beforeunload
  if (!document.fullscreenElement) window.onbeforeunload = () => '';

  const hud = new HUD(network);
  hud.setScene(scene);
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

  network.onReconcile = (pos, seq) => input.reconcile(pos, seq);
  network.onHit = (targetId, damage, bodyPart, hitX, hitY, hitZ) => {
    hud.showHitMarker();
    const remotes = playerRenderer.getRemotePlayers();
    const remote = remotes.get(targetId);
    // Use server-provided hit point if available, otherwise fall back to player position
    const px = hitX ?? remote?.root.position.x ?? 0;
    const py = hitY ?? ((remote?.root.position.y ?? 0) + 1.5);
    const pz = hitZ ?? remote?.root.position.z ?? 0;
    hud.showDamageNumber(damage, bodyPart === 'head');
    hud.showDamageNumber3D(px, py, pz, damage, bodyPart === 'head');
    shooting.showPlayerHit(px, py, pz, bodyPart === 'head');
    if (bodyPart) {
      hud.showHitBoneLabel(px, py, pz, bodyPart);
    }
  };
  network.onKill = (killerId, victimId, isHeadshot, assistId) => hud.addKill(killerId, victimId, isHeadshot, assistId);
  network.onDamaged = (fromX, fromZ) => {
    hud.showDamageIndicator(fromX, fromZ);
    playTakeDamage();
    if ('vibrate' in navigator) navigator.vibrate(50);
  };
  // Round end UI is drawn once, from the detailed callback (it used to run twice per round end)
  network.onRoundEnd = null;
  network.onRoundEndDetail = (winner, blue, red, topPlayers, mvpId) => hud.showRoundEnd(winner, blue, red, topPlayers, mvpId);
  network.onStreak = (kind, username, isMe) => hud.showStreak(kind, username, isMe);
  network.onRemoteShot = (pos, team, shooterId) => { playShootAt(pos.x, pos.y + 1, pos.z, team); shooting.showRemoteMuzzleFlash(shooterId); };
  network.onRemoteReload = (pos) => playReloadAt(pos.x, pos.y + 1, pos.z);
  network.onRoundStart = () => { hud.hideRoundEnd(); shooting.clearImpacts(); };
  network.onMapChange = (mapName, mapData) => { shooting.clearImpacts(); return loadMap(scene, mapName, mapData).then(() => gfx.onMapBuilt()); };
  network.onRespawn = (pos) => {
    camera.position.set(pos.x, pos.y, pos.z);
    // Face map center
    const dx = 0 - pos.x;
    const dz = 0 - pos.z;
    const rotationY = Math.atan2(dx, dz);
    camera.rotation.y = rotationY;
    camera.rotation.x = 0;
    hud.hideDeath();
    // Refill the local ammo state so HUD shows full magazine after spawn
    // (server already restored ammo, but ShootingManager kept its old count).
    shooting.resetAmmoForRespawn();
    input.resetPosition(pos, rotationY);
  };
  network.onMyDeath = (killerName) => {
    hud.showDeath(killerName);
    // Don't release pointer lock — death screen has no clickable
    // controls, and forcing the cursor back means the player has to
    // re-click after respawn to regain look-around. CS-style: lock
    // stays during the entire death → respawn cycle.
  };
  network.onPickupState = (pickups) => {
    for (const p of pickups) {
      const mesh = mapModule.pickupMeshes.get(p.id);
      if (mesh) mesh.setEnabled(p.active);
    }
  };
  hud.setCamera(camera);

  // (Pre-warm + SceneOptimizer disabled - were interfering with texture loading)
  scene.executeWhenReady(() => {
    // Single render to flush initial state - lighter than before
    scene.render();
  });

  engine.runRenderLoop(() => {
    if (!gameStarted) return;  // soft-leave will set gameStarted=false; render loop exits cleanly
    // In spectator mode, don't run player-input/shoot logic — just update
    // the free-cam and let the renderer do its thing.
    if (network.myTeam === -1) {
      if (spectator) spectator.update(engine);
      hud.update(engine);
      playerRenderer.update();
      scene.render();
      return;
    }
    input.update();
    playerRenderer.update();
    hud.update(engine);

    applyCameraSettings(camera);
    if (touchManager) {
      const d = touchManager.consumeAimDelta();
      applyTouchAim(camera, d.dx, d.dy);
    }
    // Update audio listener to camera (so spatial sounds are positioned correctly).
    // Reuse preallocated vectors instead of getForwardRay() which allocates a Ray each frame.
    camera.getDirectionToRef(_FWD, _audioFwd);
    updateListener(camera.position.x, camera.position.y, camera.position.z, _audioFwd.x, _audioFwd.y, _audioFwd.z);
    scene.render();
  });

  // Resize on viewport changes. Fire on a slight delay too — orientation
  // changes can fire 'resize' before the new dimensions are settled, so we
  // re-resize 200ms later to catch the final size.
  const triggerResize = () => {
    engine.resize();
    setTimeout(() => engine.resize(), 200);
  };
  window.addEventListener('resize', triggerResize, { signal: gameSignal });
  window.addEventListener('orientationchange', triggerResize, { signal: gameSignal });
  document.addEventListener('fullscreenchange', triggerResize, { signal: gameSignal });
  canvas.addEventListener('click', () => {
    if (!pauseVisible && !isMobile) (canvas.requestPointerLock() as any)?.catch?.(() => {});
  }, { signal: gameSignal });

  // Pause menu - now on Babylon GUI via HUD
  let pauseVisible = false;
  const setPauseVisible = (v: boolean) => {
    pauseVisible = v;
    if (v) {
      hud.showPause(
        () => { setPauseVisible(false); if (!isMobile) (canvas.requestPointerLock() as any)?.catch?.(() => {}); },
        () => { setPauseVisible(false); settingsReturnTo = 'pause'; openLobbySettings(); },
        () => { leaveRoomSoft(); },
        () => { setPauseVisible(false); showTeamSelect(); },
      );
    } else {
      hud.hidePause();
    }
  };
  reshowPauseMenu = () => setPauseVisible(true);
  hidePauseMenu = () => setPauseVisible(false);
  activePauseOverlay = null;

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
    // Team-select is now reachable through the gear (pause) menu's
    // CHOOSE TEAM button — no separate M key / M button needed.
  }

  // Auto-open team-select 500ms after entering as spectator
  // (gives time for camera + scene to be ready). After this, team-select
  // is reachable via Esc → CHOOSE TEAM button in the pause menu.
  if (network.myTeam === -1) {
    setTimeout(() => {
      if (network.myTeam === -1) showTeamSelect();
    }, 500);
  }

  window.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (pauseVisible) {
        setPauseVisible(false);
        if (!isMobile) (canvas.requestPointerLock() as any)?.catch?.(() => {});
      } else {
        setPauseVisible(true);
        document.exitPointerLock();
      }
    }
    if (e.key === 'F1') {
      e.preventDefault();
      // Inspector is dev-only. In production build it gets tree-shaken out.
      if (import.meta.env.DEV) {
        document.exitPointerLock();
        await import('@babylonjs/inspector');
        scene.debugLayer.show();
      }
    }
    if (e.key === 'F4') {
      if (import.meta.env.DEV) {
        // Toggle collision-AABB wireframe debug overlay (yellow boxes)
        e.preventDefault();
        toggleCollisionDebug(scene);
      }
    }
  }, { signal: gameSignal });

  // Soft-leave hook: leaveRoomSoft() calls this to dispose Babylon and
  // tear down the game's DOM overlays. After this runs, page can return
  // to lobby without reload — fullscreen + landscape lock stay intact.
  (window as any).__cleanupGame = () => {
    gameListeners.abort();
    try { engine.stopRenderLoop(); } catch {}
    
    // Dispose input handlers and mobile touch overlays
    if (touchManager) {
      try { touchManager.dispose(); } catch (e) { console.warn('[cleanup] touchManager dispose failed', e); }
    }
    try { shooting.dispose(); } catch (e) { console.warn('[cleanup] shooting dispose failed', e); }
    try { input.dispose(); } catch (e) { console.warn('[cleanup] input dispose failed', e); }
    try { playerRenderer.dispose(); } catch (e) { console.warn('[cleanup] playerRenderer dispose failed', e); }

    // Explicitly tear down every scene, material, and texture before
    // disposing the engine. engine.dispose() alone sometimes left textures
    // cached internally — when the next session loaded the same player.glb
    // / arms.glb, the GLTF loader handed back stale Texture instances bound
    // to the dead GL context, so all models rendered white.
    try {
      for (const s of engine.scenes.slice()) {
        // Walk in reverse so disposing a parent doesn't invalidate the array
        // mid-iteration.
        for (const tex of s.textures.slice().reverse()) { try { tex.dispose(); } catch {} }
        for (const mat of s.materials.slice().reverse()) { try { mat.dispose(true, true); } catch {} }
        try { s.dispose(); } catch {}
      }
    } catch {}
    try { engine.dispose(); } catch {}
    // Remove all HUD-owned DOM elements (pause overlay, scoreboard, death banner, etc).
    // CRITICAL: pause overlay must be removed — if user clicked LEAVE ROOM from inside
    // the pause menu, the overlay is still display:flex; new game would inherit it.
    try { hud.dispose(); } catch {}
    // Remove other DOM overlays added during game
    document.getElementById('mobile-menu-btn')?.remove();
    document.getElementById('mobile-team-btn')?.remove();
    document.getElementById('connecting-overlay')?.remove();
    document.getElementById('team-select-overlay')?.remove();
    document.getElementById('spectator-banner')?.remove();
    if (spectator) { try { spectator.dispose(); } catch {} spectator = null; }
    // Remove the beforeunload guard when returning to lobby
    window.onbeforeunload = null;
    delete (window as any).__cleanupGame;
  };
}

// (createPauseMenu removed - pause menu is now built via Babylon GUI in HUD)

// --- AVATAR PICKER LOGIC ---
const avatarStyles = ['adventurer', 'bottts', 'avataaars', 'fun-emoji', 'micah', 'personas', 'big-smile', 'pixel-art'];
const avatarPickerModal = document.getElementById('avatar-picker-modal');
const avatarPickerGrid = document.getElementById('avatar-picker-grid');

const openAvatarPicker = () => {
  uiClick();
  const modal = document.getElementById('avatar-picker-modal');
  const grid = document.getElementById('avatar-picker-grid');
  if (!modal || !grid) return;
  
  modal.style.display = 'flex';
  grid.innerHTML = '';
  
  const currentUsername = network.username || localStorage.getItem('username') || 'PLAYER';
  const currentAvatar = localStorage.getItem('avatar');


  
  // Default option (Fallback to letter/identicon)
  const defOpt = document.createElement('div');
  defOpt.className = 'avatar-option' + (!currentAvatar ? ' selected' : '');
  defOpt.innerHTML = `<span data-icon="user" data-icon-size="32" data-icon-color="#888"></span>`;
  defOpt.onclick = (e) => {
    e.stopPropagation();
    try {
      uiClick();
      localStorage.removeItem('avatar');
      updateHeaderProfile();
    } catch(err) { console.error(err); }
    if (modal) modal.style.display = 'none';
  };
  grid.appendChild(defOpt);
  
  avatarStyles.forEach(style => {
    const opt = document.createElement('div');
    opt.className = 'avatar-option' + (currentAvatar === style ? ' selected' : '');
    const img = document.createElement('img');
    img.src = `https://api.dicebear.com/7.x/${style}/svg?seed=${currentUsername}`;
    opt.appendChild(img);
    opt.onclick = (e) => {
      e.stopPropagation();
      try {
        uiClick();
        localStorage.setItem('avatar', style);
        updateHeaderProfile();
        
        // Save to backend if logged in
        const token = localStorage.getItem('jwt_token');
        if (token) {
          const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined);
          const lsUrl = localStorage.getItem('server_url') || undefined;
          const fallback = `${location.protocol}//${location.hostname}:9001`;
          const serverBase = envUrl || lsUrl || fallback;
          const httpUrl = serverBase.replace(/^ws/, 'http');
          
          fetch(`${httpUrl}/api/user/avatar`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ avatar: style })
          }).catch(err => console.error('Failed to sync avatar to DB:', err));
        }
      } catch(err) { console.error(err); }
      if (modal) modal.style.display = 'none';
    };
    grid.appendChild(opt);
  });

  // Re-process icons for the default option
  if (window.lucide) window.lucide.createIcons();
};

document.body.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('#profile-change-avatar-btn') || target.closest('#guest-change-avatar-btn')) {
    openAvatarPicker();
  }
  else if (target.closest('#avatar-picker-close-btn')) {
    uiClick();
    const modal = document.getElementById('avatar-picker-modal');
    if (modal) modal.style.display = 'none';
  }
});
