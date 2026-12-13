import { Engine, UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit, uiClick } from './audio.js';
import { icon, fillIcons } from './icons.js';
import { t } from './i18n.js';
import { isMobile } from './touch.js';
import { WEAPONS, getTeamWeapon } from 'shared';
import { cameraSettings } from './settings.js';

// Color palette (from old hitshot tactical HUD)
const G = '#c3f400';   // primary green accent
const O = '#ff571a';   // orange (red team)
const B = '#00bcd4';   // cyan (blue team)
const GLASS = 'rgba(19,19,24,0.75)';
const BORDER = 'rgba(255,255,255,0.1)';
const MONO = "'JetBrains Mono', 'Consolas', monospace";

export class HUD {
  private hudEl!: HTMLElement;
  private hpValEl!: HTMLElement;
  private hpFillEl!: HTMLElement;
  private armorValEl!: HTMLElement;
  private armorFillEl!: HTMLElement;
  private weaponNameEl!: HTMLElement;
  private weaponSilEl!: HTMLElement;
  private ammoValEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private scoreRedEl!: HTMLElement;
  private scoreBlueEl!: HTMLElement;
  private redAvatarsEl!: HTMLElement;
  private blueAvatarsEl!: HTMLElement;
  private pingEl!: HTMLElement;
  private pingDotEl!: HTMLElement;
  private fpsEl!: HTMLElement;
  private hitmarkerEl!: HTMLElement;
  private dmgIndEl!: HTMLElement;
  private reloadRingEl!: HTMLElement;
  private hpArmorEl!: HTMLElement;
  private weaponAmmoEl!: HTMLElement;
  private crosshairEl!: HTMLElement;
  private reOverlayEl!: HTMLElement;

  private damageVignette!: HTMLElement;
  private streakTimeout = 0;
  private deathRespawnAt: number = 0;
  private hitTimeout = 0;
  private dmgTimeout = 0;
  private camera: UniversalCamera | null = null;
  private scoreboardVisible = false;
  private prevHp = 100;
  private smoothedPing = 50;
  private lastScoreboardRenderTime = 0;
  private displayedHp = 100;
  private displayedAmmo = 30;
  // Last rendered values
  private _lastHpText = -1;
  private _lastHpW = -1;
  private _lastHpBg = '';
  private _lastArmor = -1;
  private _lastArmorW = -1;
  private _lastFps = '';
  private _lastPing = -1;
  private _lastAmmo = -1;
  private _lastAmmoReloading = false;
  private _lastTickFilled = -1;
  private _lastBlueScore = -1;
  private _lastRedScore = -1;
  private _lastTimer = '';
  private lastDamageVignetteAt = 0;
  private lastScoreboardDataHash = '';
  private lastBlueAvatarHash = '';
  private lastRedAvatarHash = '';
  private scoreboardEl: HTMLElement | null = null;
  public shooting: { getAmmo(): number; getMagazineSize(): number; isReloading(): boolean; getReloadProgress(): number } | null = null;

  // 3D HUD context (scene + camera) - set externally so HUD can spawn GUI controls
  // attached to world positions for damage numbers / hit-bone labels.
  private scene: any = null;
  setScene(scene: any) {
    this.scene = scene;
    if (scene) {
      this.buildCrosshair();
      this.buildReloadRingSvg();
      
      // Mobile: tap top score bar to toggle scoreboard
      if (isMobile) {
        const scoreBar = document.getElementById('hud-top-header');
        if (scoreBar) {
          let autoHideTimer: number | null = null;
          scoreBar.style.pointerEvents = 'auto';
          scoreBar.onclick = () => {
            if (this.scoreboardVisible) {
              this.scoreboardVisible = false;
              this.hideScoreboard();
              if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = null; }
            } else {
              this.scoreboardVisible = true;
              this.showScoreboard();
              this.lastScoreboardDataHash = '';
              if (autoHideTimer) clearTimeout(autoHideTimer);
              autoHideTimer = window.setTimeout(() => {
                this.scoreboardVisible = false;
                this.hideScoreboard();
                autoHideTimer = null;
              }, 5000);
            }
          };
        }
      }
    }
  }
  private worldGui: any = null; // Lazily-created shared AdvancedDynamicTexture
  // Each ephemeral world UI control owns its anchor mesh - we keep them so the
  // animation loop can update positions and clean up on expiry.

  constructor(private network: NetworkClient) {
    // Remove default HUD if exists
    const oldHud = document.getElementById('hud');
    if (oldHud) oldHud.remove();
    const oldHudMain = document.getElementById('hud-main');
    if (oldHudMain) oldHudMain.remove();
    const oldRe = document.getElementById('hud-round-end-overlay');
    if (oldRe) oldRe.remove();

    // Inject font
    if (!document.getElementById('jetbrains-font')) {
      const link = document.createElement('link');
      link.id = 'jetbrains-font';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&family=Anton&display=swap';
      document.head.appendChild(link);
    }

    // Build DOM HUD Structure
    this.hudEl = document.createElement('div');
    this.hudEl.id = 'hud-main';
    this.hudEl.innerHTML = `
      <!-- 1. Top-Center Header -->
      <div class="hud-top-header hud-glass-panel" id="hud-top-header">
        <div class="hud-header-team red" id="hud-red-avatars"></div>
        <div class="hud-header-center hud-dark-frame">
          <div class="hud-timer" id="hud-timer">--:--</div>
          <div class="hud-scores">
            <span class="hud-score-red" id="hud-score-red">0</span>
            <span class="hud-score-divider">|</span>
            <span class="hud-score-blue" id="hud-score-blue">0</span>
          </div>
        </div>
        <div class="hud-header-team blue" id="hud-blue-avatars"></div>
      </div>

      <!-- 2. Top-Left Stats Panel -->
      <div class="hud-stats-panel" id="hud-stats">
        <div class="hud-stat-tag hud-glass-panel">
          <div class="hud-ping-dot" id="hud-ping-dot"></div>
          <span id="hud-ping">-- ms</span>
        </div>
        <div class="hud-stat-tag hud-glass-panel">
          <span class="hud-fps-label">FPS</span>
          <span id="hud-fps">--</span>
        </div>
      </div>

      <!-- 3. Bottom-Left HP / Armor (Unified Slanted Panel) -->
      <div class="hud-bottom-left hud-glass-panel" id="hud-hp-armor">
        <div class="hud-hp-armor-card">
          <div class="hud-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="#ff8e53" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>
            </svg>
          </div>
          <span class="hud-card-value red" id="hud-hp-value">--</span>
          <div class="hud-progress-track red" id="hud-hp-fill" style="width: 100%;"></div>
        </div>
        <div class="hud-hp-armor-card">
          <div class="hud-card-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="#4fc3f7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
          </div>
          <span class="hud-card-value blue" id="hud-armor-value">--</span>
          <div class="hud-progress-track blue" id="hud-armor-fill" style="width: 100%;"></div>
        </div>
      </div>

      <!-- 4. Bottom-Right Weapon / Ammo (Unified Slanted Panel) -->
      <div class="hud-bottom-right hud-glass-panel" id="hud-weapon-ammo">
        <div class="hud-weapon-card">
          <div class="hud-weapon-silhouette" id="hud-weapon-silhouette"></div>
          <span class="hud-weapon-name" id="hud-weapon-name">--</span>
        </div>
        <div class="hud-ammo-card">
          <span class="hud-ammo-value" id="hud-ammo-value">--</span>
        </div>
      </div>

      <!-- 5. Center overlays -->
      <div class="hud-crosshair-wrap" id="hud-crosshair"></div>
      <div class="hud-hitmarker" id="hud-hitmarker">✕</div>
      <div class="hud-dmg-indicator" id="hud-dmg-indicator">
        <div class="hud-dmg-arrow"></div>
      </div>
      <div class="hud-reload-ring" id="hud-reload-ring">
        <svg viewBox="0 0 100 100" width="100%" height="100%" id="hud-reload-svg"></svg>
      </div>

      <!-- 6. Kill Feed Container -->
      <div id="hud-killfeed" style="position:absolute;top:100px;right:16px;display:flex;flex-direction:column;gap:6px;align-items:flex-end;pointer-events:none;z-index:14;"></div>
    `;
    document.body.appendChild(this.hudEl);

    // Save handles
    this.hpValEl = this.hudEl.querySelector('#hud-hp-value')!;
    this.hpFillEl = this.hudEl.querySelector('#hud-hp-fill')!;
    this.armorValEl = this.hudEl.querySelector('#hud-armor-value')!;
    this.armorFillEl = this.hudEl.querySelector('#hud-armor-fill')!;
    this.weaponNameEl = this.hudEl.querySelector('#hud-weapon-name')!;
    this.weaponSilEl = this.hudEl.querySelector('#hud-weapon-silhouette')!;
    this.ammoValEl = this.hudEl.querySelector('#hud-ammo-value')!;
    this.timerEl = this.hudEl.querySelector('#hud-timer')!;
    this.scoreRedEl = this.hudEl.querySelector('#hud-score-red')!;
    this.scoreBlueEl = this.hudEl.querySelector('#hud-score-blue')!;
    this.redAvatarsEl = this.hudEl.querySelector('#hud-red-avatars')!;
    this.blueAvatarsEl = this.hudEl.querySelector('#hud-blue-avatars')!;
    this.pingEl = this.hudEl.querySelector('#hud-ping')!;
    this.pingDotEl = this.hudEl.querySelector('#hud-ping-dot')!;
    this.fpsEl = this.hudEl.querySelector('#hud-fps')!;
    this.hitmarkerEl = this.hudEl.querySelector('#hud-hitmarker')!;
    this.dmgIndEl = this.hudEl.querySelector('#hud-dmg-indicator')!;
    this.reloadRingEl = this.hudEl.querySelector('#hud-reload-ring')!;
    this.hpArmorEl = this.hudEl.querySelector('#hud-hp-armor')!;
    this.weaponAmmoEl = this.hudEl.querySelector('#hud-weapon-ammo')!;
    this.crosshairEl = this.hudEl.querySelector('#hud-crosshair')!;

    // Build Round End Overlay
    this.reOverlayEl = document.createElement('div');
    this.reOverlayEl.className = 'hud-round-end';
    this.reOverlayEl.id = 'hud-round-end-overlay';
    this.reOverlayEl.innerHTML = `
      <div class="hud-round-end-card">
        <div class="hud-re-label" id="hud-re-label">ROUND COMPLETE</div>
        <div class="hud-re-title" id="hud-re-title">BLUE TEAM</div>
        <div class="hud-re-subtitle" id="hud-re-subtitle">WINS THE ROUND</div>
        <div class="hud-re-scores">
          <span class="hud-re-score-val blue" id="hud-re-score-blue">0</span>
          <span class="hud-re-score-divider">:</span>
          <span class="hud-re-score-val red" id="hud-re-score-red">0</span>
        </div>
        <div class="hud-re-players" id="hud-re-players"></div>
        <div class="hud-re-footer" id="hud-re-footer">NEW ROUND IN --</div>
      </div>
    `;
    document.body.appendChild(this.reOverlayEl);

    // Damage vignette (DOM - GUI Rectangles can't do gradient)
    this.damageVignette = document.createElement('div');
    this.damageVignette.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:8;box-shadow:inset 0 0 100px rgba(255,87,26,0);transition:box-shadow 0.3s;';
    document.body.appendChild(this.damageVignette);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        if (!this.scoreboardVisible) {
          this.scoreboardVisible = true;
          this.showScoreboard();
          this.lastScoreboardDataHash = ''; // force re-render on show
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = false;
        this.hideScoreboard();
      }
    });
  }

  private buildCrosshair(): void {
    const container = this.hitmarkerEl.parentElement?.querySelector('#hud-crosshair');
    if (!container) return;
    container.innerHTML = '';
    const style = (window.localStorage.getItem('crosshair_style') || 'plus') as 'plus' | 'dot' | 'cross' | 'circle' | 'none';
    if (style === 'none') return;
    const barColor = cameraSettings.crosshairColor || G;
    
    this.hudEl.style.setProperty('--crosshair-color', barColor);

    const createBar = (x: number, y: number, w: number, h: number) => {
      const el = document.createElement('div');
      el.className = 'hud-crosshair-bar';
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.left = `calc(50% + ${x}px)`;
      el.style.top = `calc(50% + ${y}px)`;
      el.style.transform = 'translate(-50%, -50%)';
      container.appendChild(el);
    };

    if (style === 'plus') {
      const t = 2, l = 6, gap = 4;
      createBar(0, -gap - l/2, t, l);
      createBar(0, gap + l/2, t, l);
      createBar(-gap - l/2, 0, l, t);
      createBar(gap + l/2, 0, l, t);
    } else if (style === 'cross') {
      const t = 2, l = 10;
      createBar(0, 0, t, l * 2);
      createBar(0, 0, l * 2, t);
    } else if (style === 'circle') {
      const circle = document.createElement('div');
      circle.style.cssText = `width:12px;height:12px;border:2px solid ${barColor};border-radius:50%;box-shadow:0 0 2px rgba(0,0,0,0.8);position:absolute;`;
      container.appendChild(circle);
    } else {
      const dot = document.createElement('div');
      dot.style.cssText = `width:4px;height:4px;background:${barColor};border-radius:50%;box-shadow:0 0 2px rgba(0,0,0,0.8);position:absolute;`;
      container.appendChild(dot);
    }
  }

  private buildReloadRingSvg(): void {
    const svg = this.hudEl.querySelector('#hud-reload-svg');
    if (!svg) return;
    svg.innerHTML = '';
    const RING_R = 24;
    const RING_TICKS = 24;
    const barColor = cameraSettings.crosshairColor || G;
    for (let i = 0; i < RING_TICKS; i++) {
      const a = (i / RING_TICKS) * Math.PI * 2 - Math.PI / 2;
      const x = 50 + Math.cos(a) * RING_R;
      const y = 50 + Math.sin(a) * RING_R;
      const tick = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      tick.setAttribute('x1', String(x));
      tick.setAttribute('y1', String(y));
      tick.setAttribute('x2', String(50 + Math.cos(a) * (RING_R + 3)));
      tick.setAttribute('y2', String(50 + Math.sin(a) * (RING_R + 3)));
      tick.setAttribute('stroke', barColor);
      tick.setAttribute('stroke-width', '2');
      tick.setAttribute('opacity', '0.2');
      tick.id = `hud-reload-tick-${i}`;
      svg.appendChild(tick);
    }
  }

  rebuildCrosshair(): void {
    this.buildCrosshair();
    this.buildReloadRingSvg();
  }

  private glassTagStyle(): string {
    return `background:${GLASS};backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid ${BORDER};padding:4px 10px;display:flex;align-items:center;gap:6px;font-family:${MONO};`;
  }

  private deathEl: HTMLElement | null = null;

  showDeath(killerName: string): void {
    this.deathRespawnAt = Date.now() + 3000;
    if (!this.deathEl) {
      const el = document.createElement('div');
      el.id = 'death-banner-wrap';
      el.innerHTML = `
        <div class="hud-death-banner">
          <div class="hud-death-title">${t('youDied')}</div>
          <div class="hud-death-killer">
            <span data-icon="skull" data-icon-size="16"></span>
            <span id="death-killer"></span>
          </div>
        </div>
        <div class="hud-death-timer-box">
          <span class="hud-death-timer-label">${t('respawnIn') || 'RESPAWN IN'}</span>
          <span id="death-timer" class="hud-death-timer-val"></span>
        </div>
      `;
      document.body.appendChild(el);
      fillIcons(el);
      this.deathEl = el;
    }
    this.deathEl.style.display = 'flex';
    (this.deathEl.querySelector('#death-killer') as HTMLElement).textContent = `${t('killedBy')} ${killerName.toUpperCase()}`;
    this.updateDeathOverlay();
  }

  private updateDeathOverlay(): void {
    if (!this.deathEl) return;
    const remaining = Math.max(0, this.deathRespawnAt - Date.now());
    const seconds = (remaining / 1000).toFixed(1);
    (this.deathEl.querySelector('#death-timer') as HTMLElement).textContent = `${seconds}s`;
  }

  hideDeath(): void {
    if (this.deathEl) this.deathEl.style.display = 'none';
    this.deathRespawnAt = 0;
  }

  showStreak(kind: string, username: string, isMe: boolean): void {
    // Disabled — was blocking view during gameplay
  }

  setCamera(camera: UniversalCamera): void {
    this.camera = camera;
  }

  showRoundEnd(winnerTeam: number, blue: number, red: number, topPlayers?: Array<{id:string;username:string;team:number;kills:number;deaths:number}>, mvpId?: string): void {
    // Hide touch controls during round end
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch,#touch-joystick,#mobile-menu-btn').forEach(el => el.style.display = 'none');
    
    const isDraw = winnerTeam !== 0 && winnerTeam !== 1;
    const winnerName = isDraw ? t('draw').toUpperCase() : winnerTeam === 0 ? t('blue').toUpperCase() : t('red').toUpperCase();
    const labelEl = this.reOverlayEl.querySelector('#hud-re-label') as HTMLElement;
    const titleEl = this.reOverlayEl.querySelector('#hud-re-title') as HTMLElement;
    const subEl = this.reOverlayEl.querySelector('#hud-re-subtitle') as HTMLElement;
    const reBlueEl = this.reOverlayEl.querySelector('#hud-re-score-blue') as HTMLElement;
    const reRedEl = this.reOverlayEl.querySelector('#hud-re-score-red') as HTMLElement;
    const rowsEl = this.reOverlayEl.querySelector('#hud-re-players') as HTMLElement;

    const accent = isDraw ? '#e0e0e0' : winnerTeam === 0 ? B : O;
    labelEl.textContent = t('roundComplete').toUpperCase();
    titleEl.textContent = winnerName;
    titleEl.style.color = accent;
    titleEl.style.textShadow = `0 0 20px ${accent}`;
    subEl.textContent = isDraw ? t('drawSub').toUpperCase() : t('teamWins').toUpperCase();

    // Dynamic background based on winning team
    this.reOverlayEl.style.background = `radial-gradient(circle at center, transparent 20%, ${isDraw ? 'rgba(220,220,220,0.10)' : winnerTeam === 0 ? 'rgba(79,195,247,0.15)' : 'rgba(255,87,26,0.15)'} 100%)`;

    // Populate rows
    rowsEl.innerHTML = '';
    const myId = this.network.myId;
    (topPlayers || []).slice(0, 5).forEach((p, i) => {
      const isMvp = p.id === mvpId;
      const isMe = p.id === myId;
      const teamColor = p.team === 0 ? B : O;
      const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills.toFixed(2);

      const row = document.createElement('div');
      row.className = `hud-re-row ${isMvp ? 'mvp' : ''}`;
      row.innerHTML = `
        <span class="hud-re-rank">${isMvp ? '★' : `#${i + 1}`}</span>
        <span class="hud-re-name" style="color:${teamColor}">${(isMe ? '★ ' : '') + p.username + (isMvp ? '  MVP' : '')}</span>
        <div class="hud-re-stats">
          <span class="hud-re-stat">K <span>${p.kills}</span></span>
          <span class="hud-re-stat">D <span>${p.deaths}</span></span>
          <span class="hud-re-stat" style="color:${G}">KD <span>${kd}</span></span>
        </div>
      `;
      rowsEl.appendChild(row);
    });

    this.reOverlayEl.classList.add('active');

    // Count-up animation
    const duration = 1200;
    const startTime = performance.now();
    const tick = () => {
      const tt = Math.min(1, (performance.now() - startTime) / duration);
      const eased = 1 - Math.pow(1 - tt, 3);
      reBlueEl.textContent = String(Math.round(blue * eased));
      reRedEl.textContent = String(Math.round(red * eased));
      if (tt < 1 && this.reOverlayEl.classList.contains('active')) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  hideRoundEnd(): void {
    this.reOverlayEl.classList.remove('active');
    // Restore touch controls
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch').forEach(el => el.style.display = 'flex');
    const gear = document.getElementById('mobile-menu-btn');
    if (gear) gear.style.display = 'flex';
  }

  // Pool of damage number DOM elements (no create/remove per hit = no leak)
  private dmgPool: HTMLElement[] = [];
  private dmgPoolIdx = 0;

  showDamageNumber(damage: number, isHeadshot: boolean = false): void {
    // Init pool once
    if (this.dmgPool.length === 0) {
      for (let i = 0; i < 8; i++) {
        const el = document.createElement('div');
        el.style.cssText = `position:fixed;pointer-events:none;z-index:18;font-family:'Anton','Impact',sans-serif;font-weight:700;text-shadow:0 0 8px currentColor,0 2px 4px rgba(0,0,0,0.8);letter-spacing:0.05em;opacity:0;transition:transform 0.6s ease-out,opacity 0.5s ease-out;`;
        document.body.appendChild(el);
        this.dmgPool.push(el);
      }
    }

    const el = this.dmgPool[this.dmgPoolIdx % 8];
    this.dmgPoolIdx++;

    const color = isHeadshot ? '#ff3030' : damage > 40 ? '#ffd700' : '#fff';
    const size = isHeadshot ? 26 : 20;
    // Random offset from center so multiple hits don't stack
    const ox = (Math.random() - 0.5) * 60;
    const oy = (Math.random() - 0.5) * 30 - 20;

    el.style.left = `calc(50% + ${ox.toFixed(0)}px)`;
    el.style.top = `calc(50% + ${oy.toFixed(0)}px)`;
    el.style.fontSize = `${size}px`;
    el.style.color = color;
    el.style.transform = 'translate(-50%,-50%)';
    el.style.opacity = '1';
    el.style.transition = 'none';
    el.textContent = isHeadshot ? `${damage}!` : `-${damage}`;

    // Force reflow then animate
    void el.offsetWidth;
    el.style.transition = 'transform 0.6s ease-out, opacity 0.5s ease-out';
    el.style.transform = 'translate(-50%, calc(-50% - 40px))';
    el.style.opacity = '0';
  }

  // The world-label GUI layer is a fullscreen texture composited every
  // frame; keep it disabled while no damage number / hit label is alive.
  private worldLabelCount = 0;
  private worldLabelAdded(): void {
    this.worldLabelCount++;
    const layer = (this.worldGui as any)?.layer;
    if (layer) layer.isEnabled = true;
  }
  private worldLabelRemoved(): void {
    this.worldLabelCount = Math.max(0, this.worldLabelCount - 1);
    const layer = (this.worldGui as any)?.layer;
    if (layer && this.worldLabelCount === 0) layer.isEnabled = false;
  }

  /**
   * 3D damage number: spawns a Babylon GUI text linked to a world point that
   * was provided by the server. Floats up + fades out over ~700ms.
   */
  async showDamageNumber3D(x: number, y: number, z: number, damage: number, isHeadshot: boolean = false): Promise<void> {
    if (!this.scene) return;
    if (!this.worldGui) {
      const { AdvancedDynamicTexture } = await import('@babylonjs/gui');
      this.worldGui = AdvancedDynamicTexture.CreateFullscreenUI('hudWorldUI', true, this.scene);
      this.worldGui.idealWidth = 1280;
    }
    const { TextBlock } = await import('@babylonjs/gui');
    // Plain TransformNode anchor (was an invisible plane mesh per hit:
    // geometry + a scene mesh to cull every frame for nothing).
    const { TransformNode } = await import('@babylonjs/core');
    const anchor = new TransformNode('dmgAnchor', this.scene);
    anchor.position.set(x, y, z);
    this.worldLabelAdded();

    const tb = new TextBlock();
    tb.text = isHeadshot ? `${damage}!` : String(damage);
    tb.color = isHeadshot ? '#ff3030' : (damage > 50 ? '#ffd700' : '#ffffff');
    tb.fontFamily = 'Anton, Impact, sans-serif';
    tb.fontSize = isHeadshot ? 28 : 22;
    tb.fontWeight = '700';
    tb.outlineWidth = 4;
    tb.outlineColor = '#000000';
    tb.shadowColor = '#000';
    tb.shadowBlur = 4;
    tb.shadowOffsetY = 2;
    this.worldGui.addControl(tb);
    tb.linkWithMesh(anchor);
    tb.linkOffsetY = 0;

    const start = performance.now();
    const dur = 700;
    const animate = () => {
      const t = Math.min(1, (performance.now() - start) / dur);
      tb.linkOffsetY = -t * 60; // float up 60px
      tb.alpha = 1 - t;
      if (t < 1) requestAnimationFrame(animate);
      else { tb.dispose(); anchor.dispose(); this.worldLabelRemoved(); }
    };
    animate();
  }

  /**
   * Hit-bone label ("HEAD" / "BODY" / "LEG") shown at the impact point for ~0.4s.
   */
  async showHitBoneLabel(x: number, y: number, z: number, bodyPart: 'head' | 'torso' | 'legs'): Promise<void> {
    if (!this.scene) return;
    if (!this.worldGui) {
      const { AdvancedDynamicTexture } = await import('@babylonjs/gui');
      this.worldGui = AdvancedDynamicTexture.CreateFullscreenUI('hudWorldUI', true, this.scene);
      this.worldGui.idealWidth = 1280;
    }
    const { TextBlock } = await import('@babylonjs/gui');
    // Plain TransformNode anchor (was an invisible plane mesh per hit:
    // geometry + a scene mesh to cull every frame for nothing).
    const { TransformNode } = await import('@babylonjs/core');
    const anchor = new TransformNode('hbAnchor', this.scene);
    anchor.position.set(x, y, z);
    this.worldLabelAdded();

    const labels: Record<typeof bodyPart, string> = { head: 'HEAD', torso: 'BODY', legs: 'LEG' };
    const colors: Record<typeof bodyPart, string> = { head: '#ff3030', torso: '#ffd700', legs: '#ff8b50' };

    const tb = new TextBlock();
    tb.text = labels[bodyPart];
    tb.color = colors[bodyPart];
    tb.fontFamily = 'Anton, Impact, sans-serif';
    tb.fontSize = bodyPart === 'head' ? 16 : 13;
    tb.fontWeight = '700';
    tb.outlineWidth = 3;
    tb.outlineColor = '#000';
    this.worldGui.addControl(tb);
    tb.linkWithMesh(anchor);
    tb.linkOffsetX = 30; // sits to the right of the impact point
    tb.linkOffsetY = -10;

    const start = performance.now();
    const dur = 400;
    const animate = () => {
      const t = Math.min(1, (performance.now() - start) / dur);
      tb.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3; // hold then fade
      tb.linkOffsetX = 30 + t * 12;
      if (t < 1) requestAnimationFrame(animate);
      else { tb.dispose(); anchor.dispose(); this.worldLabelRemoved(); }
    };
    animate();
  }

  showHitMarker(): void {
    playHit();
    this.hitmarkerEl.classList.add('active');
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => {
      this.hitmarkerEl.classList.remove('active');
    }, 200);
  }

  showDamageIndicator(fromX: number, fromZ: number): void {
    if (!this.camera) return;
    const dx = fromX - this.camera.position.x;
    const dz = fromZ - this.camera.position.z;
    const attackAngle = Math.atan2(dx, dz);
    const cameraAngle = this.camera.rotation.y;
    const relAngle = attackAngle - cameraAngle;
    
    this.dmgIndEl.style.transform = `translate(-50%, -50%) rotate(${relAngle}rad)`;
    this.dmgIndEl.classList.add('active');

    this.setVignette(0.6);
    this.lastDamageVignetteAt = Date.now();
    clearTimeout(this.dmgTimeout);
    this.dmgTimeout = window.setTimeout(() => {
      this.dmgIndEl.classList.remove('active');
    }, 600);
  }

  private setVignette(alpha: number): void {
    if (!this.damageVignette) return;
    if (alpha <= 0) {
      this.damageVignette.style.boxShadow = 'inset 0 0 100px rgba(255,87,26,0)';
    } else {
      const blur = 100 + Math.round(alpha * 60);
      this.damageVignette.style.boxShadow = `inset 0 0 ${blur}px rgba(255,87,26,${alpha.toFixed(2)})`;
    }
  }

  addKill(killerId: string, victimId: string, isHeadshot: boolean = false, assistId?: string): void {
    const feed = document.getElementById('hud-killfeed');
    if (!feed) return;
    const myId = this.network.myId;
    const isMyKill = killerId === myId;
    const isMyDeath = victimId === myId;
    const involvesMe = isMyKill || isMyDeath;

    const truncate = (s: string, max: number) => s.length > max ? s.slice(0, max - 1) + '…' : s;
    const maxLen = isMobile ? 9 : 12;
    const killer = truncate(
      this.network.players.get(killerId)?.username || (killerId === myId ? 'YOU' : `P${killerId}`),
      maxLen,
    );
    const victim = truncate(
      this.network.players.get(victimId)?.username || (victimId === myId ? 'YOU' : `P${victimId}`),
      maxLen,
    );

    const killerTeam = this.network.players.get(killerId)?.team;
    const victimTeam = this.network.players.get(victimId)?.team;
    const teamColour = (t: number | undefined) =>
      t === 0 ? '#3a8eff' /* blue */ :
      t === 1 ? '#ff571a' /* red */ :
                '#aab';
    const killerColour = isMyKill ? G : teamColour(killerTeam);
    const victimColour = isMyDeath ? G : teamColour(victimTeam);

    let assistantName = '';
    let assistantColour = '#aab';
    if (assistId) {
      const assistantPlayer = this.network.players.get(assistId);
      assistantName = truncate(
        assistantPlayer?.username || (assistId === myId ? 'YOU' : `P${assistId}`),
        maxLen
      );
      const isMyAssist = assistId === myId;
      assistantColour = isMyAssist ? G : teamColour(assistantPlayer?.team);
    }

    const bg = isMyKill
      ? 'linear-gradient(90deg, rgba(195,244,0,0.22) 0%, rgba(20,20,30,0.9) 100%)'
      : isMyDeath
      ? 'linear-gradient(90deg, rgba(255,87,34,0.22) 0%, rgba(20,20,30,0.9) 100%)'
      : isHeadshot
      ? 'linear-gradient(90deg, rgba(50,20,20,0.85) 0%, rgba(20,20,30,0.9) 100%)'
      : 'linear-gradient(90deg, rgba(30,30,45,0.85) 0%, rgba(20,20,30,0.9) 100%)';

    const borderCol = isMyKill
      ? '#c3f400'
      : isMyDeath
      ? '#ff5722'
      : isHeadshot
      ? 'rgba(255,59,48,0.5)'
      : 'rgba(255,255,255,0.1)';

    const isAK = killerTeam === 1;
    const weaponIcon = isAK
      ? `<svg width="38" height="13" viewBox="0 0 38 13" fill="none" xmlns="http://www.w3.org/2000/svg" style="opacity: 0.85; flex-shrink: 0; color: #eee; margin: 0 4px;">
          <rect x="14" y="4.5" width="18" height="1.8" fill="currentColor"/>
          <rect x="14" y="3.2" width="12" height="1.2" fill="currentColor"/>
          <rect x="31" y="3.2" width="1" height="2.5" fill="currentColor"/>
          <rect x="32" y="4.7" width="4" height="1.2" fill="currentColor"/>
          <path d="M7 3 H14 V7.5 H7 Z" fill="currentColor"/>
          <path d="M10.5 7.5 C10.2 9.5 9.2 11.2 8.0 12.0 L9.3 12.5 C10.8 11.5 11.8 9.5 12.0 7.5 Z" fill="currentColor"/>
          <path d="M6 7.5 L5 10.5 H6.5 L7.5 7.5 Z" fill="currentColor"/>
          <path d="M0 3.5 H7 V7.5 L2 10.5 H0 Z" fill="currentColor"/>
        </svg>`
      : `<svg width="38" height="13" viewBox="0 0 38 13" fill="none" xmlns="http://www.w3.org/2000/svg" style="opacity: 0.85; flex-shrink: 0; color: #eee; margin: 0 4px;">
          <rect x="15" y="4.5" width="18" height="1.5" fill="currentColor"/>
          <rect x="32" y="3.5" width="1" height="2.5" fill="currentColor"/>
          <rect x="11" y="3.5" width="5" height="3.5" fill="currentColor"/>
          <path d="M7.5 2.2 H11 L11.5 3.5 H7 Z" fill="currentColor"/>
          <path d="M6 3.5 H11 V7.5 H6 Z" fill="currentColor"/>
          <path d="M9 7.5 L8.5 11.5 H10.2 L10.7 7.5 Z" fill="currentColor"/>
          <path d="M5.5 7.5 L4.5 10.5 H6 L7 7.5 Z" fill="currentColor"/>
          <path d="M0 3.5 H6 V7.5 H3 L0 6.5 Z" fill="currentColor"/>
        </svg>`;

    const skullIcon = isHeadshot
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="flex-shrink:0; margin: 0 2px; filter: drop-shadow(0 0 2px rgba(255, 59, 48, 0.7));">
          <path d="M12 2C6.48 2 2 6.48 2 12C2 15.43 3.73 18.45 6.35 20.24L7.5 22H16.5L17.65 20.24C20.27 18.45 22 15.43 22 12C22 6.48 17.52 2 12 2ZM9 16.5H7.5V15H9V16.5ZM9 13.5H7.5V12H9V13.5ZM16.5 16.5H15V15H16.5V16.5ZM16.5 13.5H15V12H16.5V13.5Z" fill="#ff3333" opacity="0.15"/>
          <path d="M12 3C7.03 3 3 7.03 3 12C3 15.11 4.58 17.85 7 19.5V21H17V19.5C19.42 17.85 21 15.11 21 12C21 7.03 16.97 3 12 3ZM8.5 11C7.67 11 7 10.33 7 9.5C7 8.67 7.67 8 8.5 8C9.33 8 10 8.67 10 9.5C10 10.33 9.33 11 8.5 11ZM15.5 11C14.67 11 14 10.33 14 9.5C14 8.67 14.67 8 15.5 8C16.33 8 17 8.67 17 9.5C17 10.33 16.33 11 15.5 11ZM12 18C10.34 18 9 16.66 9 15H15C15 16.66 13.66 18 12 18Z" fill="#ff3b30" stroke="#ff3b30" stroke-width="0.5"/>
          <circle cx="12" cy="7" r="3" stroke="#ffffff" stroke-width="1.2"/>
          <line x1="12" y1="3" x2="12" y2="11" stroke="#ffffff" stroke-width="1.2"/>
          <line x1="8" y1="7" x2="16" y2="7" stroke="#ffffff" stroke-width="1.2"/>
        </svg>`
      : '';

    const row = document.createElement('div');
    row.style.cssText = `
      display:flex;align-items:center;gap:10px;padding:6px 14px;border-radius:6px;
      font-family:'Outfit', 'Inter', sans-serif;font-size:${isMobile ? '11px' : '13px'};font-weight:700;
      background:${bg};
      border:1px solid ${borderCol};
      box-shadow:0 4px 16px rgba(0,0,0,0.5);
      backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
      pointer-events:none;
      transition: all 0.2s ease;
      animation: killfeed-in 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      white-space: nowrap;
    `;

    row.innerHTML = `
      <span style="color:${killerColour}">${killer}</span>
      ${assistId ? `<span style="color:#888;font-weight:500;font-size:11px;margin:0 2px;">+ <span style="color:${assistantColour};font-weight:700;font-size:${isMobile ? '10px' : '12px'};">${assistantName}</span></span>` : ''}
      ${weaponIcon}
      ${skullIcon}
      <span style="color:${victimColour}">${victim}</span>
    `;

    feed.appendChild(row);
    if (feed.children.length > 5) {
      feed.removeChild(feed.firstChild!);
    }
    setTimeout(() => {
      row.remove();
    }, 5000);
  }

  showScoreboard(): void {
    if (!this.scoreboardEl) this.buildScoreboardDOM();
    this.scoreboardEl!.style.display = 'flex';
    this.scoreboardVisible = true;
    // Hide touch controls
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch,#touch-joystick,#mobile-menu-btn').forEach(el => el.style.display = 'none');
    this.renderScoreboard();
  }

  hideScoreboard(): void {
    if (this.scoreboardEl) this.scoreboardEl.style.display = 'none';
    this.scoreboardVisible = false;
    // Restore touch controls
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch').forEach(el => el.style.display = 'flex');
    const gear = document.getElementById('mobile-menu-btn');
    if (gear) gear.style.display = 'flex';
  }

  private buildScoreboardDOM(): void {
    const el = document.createElement('div');
    el.id = 'scoreboard-overlay';
    el.style.cssText = `
      position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;
      background:rgba(0,0,0,0.45);
      backdrop-filter:blur(8px);
      -webkit-backdrop-filter:blur(8px);
      font-family:'Outfit',sans-serif;color:#fff;
    `;
    el.innerHTML = `
      <div id="scoreboard-container" style="
        width:95vw;
        max-width:1100px;
        background:rgba(18,20,30,0.92);
        border:1px solid rgba(255,255,255,0.06);
        border-radius:12px;
        box-shadow:0 30px 90px rgba(0,0,0,0.85);
        overflow:hidden;
        display:flex;
        flex-direction:column;
        transition: transform 0.2s ease;
      ">
        <!-- SCOREBOARD UPPER HEADER: SPLIT TEAMS -->
        <div style="display:flex;width:100%;height:68px;border-bottom:1px solid rgba(255,255,255,0.06);background:rgba(0,0,0,0.25);">
          <!-- Left Team Header (Terrorists) -->
          <div style="flex:1;display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:rgba(255,87,26,0.04);">
            <span style="font-family:'Anton',sans-serif;font-size:24px;letter-spacing:0.12em;color:#ff8e53;font-weight:900;text-transform:uppercase;">${t('redTeam')}</span>
            <span id="sb-red-score" style="font-family:'Anton',sans-serif;font-size:36px;color:#ff8e53;font-weight:900;text-shadow:0 0 16px rgba(255,142,83,0.3);">0</span>
          </div>

          <!-- Middle Timer Pillar -->
          <div style="width:120px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#181924;border-left:1px solid rgba(255,255,255,0.06);border-right:1px solid rgba(255,255,255,0.06);position:relative;">
            <div id="sb-timer" style="font-family:'Anton',sans-serif;font-size:26px;color:#c3f400;font-weight:900;letter-spacing:0.02em;">30</div>
            <div style="font-size:8px;color:#888;letter-spacing:0.2em;text-transform:uppercase;margin-top:-2px;">${t('timeLeft')}</div>
          </div>

          <!-- Right Team Header (Counter-Terrorists) -->
          <div style="flex:1;display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:rgba(0,188,212,0.04);flex-direction:row-reverse;">
            <span style="font-family:'Anton',sans-serif;font-size:24px;letter-spacing:0.12em;color:#4fc3f7;font-weight:900;text-transform:uppercase;">${t('blueTeam')}</span>
            <span id="sb-blue-score" style="font-family:'Anton',sans-serif;font-size:36px;color:#4fc3f7;font-weight:900;text-shadow:0 0 16px rgba(79,195,247,0.3);">0</span>
          </div>
        </div>

        <!-- TWO MAIN LISTS (SIDE BY SIDE) -->
        <div style="display:flex;flex-direction:row;width:100%;height:320px;background:rgba(0,0,0,0.15);">
          <!-- Left side: Red Team (Terrorists) -->
          <div style="flex:1;border-right:1px solid rgba(255,255,255,0.06);display:flex;flex-direction:column;">
            <!-- Column Labels -->
            <div style="display:flex;align-items:center;height:34px;background:rgba(255,255,255,0.02);border-bottom:1px solid rgba(255,255,255,0.03);padding:0 16px;font-size:10px;font-weight:800;color:#666;letter-spacing:0.1em;text-transform:uppercase;">
              <span style="width:40px;text-align:center;"><span data-icon="globe" data-icon-size="12"></span></span>
              <span style="flex:1;margin-left:10px;text-align:left;">${t('player')}</span>
              <span style="width:40px;text-align:center;"><span data-icon="skull" data-icon-size="12"></span></span>
              <span style="width:40px;text-align:center;"><span data-icon="target" data-icon-size="12"></span></span>
              <span style="width:40px;text-align:center;">RIP</span>
            </div>
            <!-- Rows Container -->
            <div id="sb-red-rows" style="flex:1;overflow-y:auto;background:rgba(0,0,0,0.15);"></div>
          </div>

          <!-- Right side: Blue Team (Counter-Terrorists) -->
          <div style="flex:1;display:flex;flex-direction:column;">
            <!-- Column Labels -->
            <div style="display:flex;align-items:center;height:34px;background:rgba(255,255,255,0.02);border-bottom:1px solid rgba(255,255,255,0.03);padding:0 16px;font-size:10px;font-weight:800;color:#666;letter-spacing:0.1em;text-transform:uppercase;">
              <span style="width:40px;text-align:center;"><span data-icon="globe" data-icon-size="12"></span></span>
              <span style="flex:1;margin-left:10px;text-align:left;">${t('player')}</span>
              <span style="width:40px;text-align:center;"><span data-icon="skull" data-icon-size="12"></span></span>
              <span style="width:40px;text-align:center;"><span data-icon="target" data-icon-size="12"></span></span>
              <span style="width:40px;text-align:center;">RIP</span>
            </div>
            <!-- Rows Container -->
            <div id="sb-blue-rows" style="flex:1;overflow-y:auto;background:rgba(0,0,0,0.15);"></div>
          </div>
        </div>

        <!-- BOTTOM STRIP / METADATA -->
        <div style="display:flex;align-items:center;justify-content:space-between;height:48px;padding:0 24px;background:#131520;border-top:1px solid rgba(255,255,255,0.06);font-size:11px;color:#666;letter-spacing:0.1em;">
          <div id="sb-meta-left" style="font-weight:700;text-transform:uppercase;">TEAM DEATHMATCH | MAP: ${this.network.currentMap ? this.network.currentMap.toUpperCase() : 'UNKNOWN'}</div>
          <div id="sb-meta-right" style="font-weight:700;color:#c3f400;text-transform:uppercase;">ONESHOT MULTIPLAYER</div>
        </div>
      </div>
    `;
    document.body.appendChild(el);
    
    // Find either of the close triggers (the overlay itself or the footer button)
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target === el || target.id === 'sb-meta-right' || target.closest('#sb-meta-right')) {
        this.hideScoreboard();
      }
    });

    this.scoreboardEl = el;
    fillIcons(el);
  }  private pauseEl: HTMLElement | null = null;

  showPause(onContinue: () => void, onSettings: () => void, onLeave: () => void, onChooseTeam?: () => void): void {
    if (!this.pauseEl) {
      const el = document.createElement('div');
      el.id = 'pause-overlay';
      el.style.cssText = `
        position:fixed;inset:0;z-index:150;display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,0.75);font-family:'JetBrains Mono',monospace;
      `;
      el.innerHTML = `
        <div style="text-align:center;width:540px;max-width:90vw;">
          <div style="font-size:10px;color:#c3f400;letter-spacing:0.4em;margin-bottom:6px;">— ${t('gamePaused')} —</div>
          <div style="font-family:'Anton',sans-serif;font-size:54px;color:#fff;letter-spacing:0.1em;margin-bottom:32px;">${t('paused')}</div>
          
          <div style="display:flex; gap:16px; justify-content:center; margin-bottom:24px; flex-wrap:wrap;">
            <button id="pause-continue" style="flex:1; min-width:110px; padding:24px 10px; background:rgba(195,244,0,0.1); border:1px solid rgba(195,244,0,0.4); border-radius:8px; color:#c3f400; cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:12px; transition:all 0.2s;">
              <span data-icon="play" data-icon-size="28"></span>
              <span style="font-family:'JetBrains Mono',monospace; font-size:12px; font-weight:700; letter-spacing:0.1em; text-transform:uppercase;">${t('continue')}</span>
            </button>
            <button id="pause-team" style="flex:1; min-width:110px; padding:24px 10px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); border-radius:8px; color:#fff; cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:12px; transition:all 0.2s;">
              <span data-icon="users" data-icon-size="28"></span>
              <span style="font-family:'JetBrains Mono',monospace; font-size:12px; font-weight:700; letter-spacing:0.1em; text-transform:uppercase;">${t('chooseTeam')}</span>
            </button>
            <button id="pause-settings" style="flex:1; min-width:110px; padding:24px 10px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.15); border-radius:8px; color:#fff; cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:12px; transition:all 0.2s;">
              <span data-icon="settings" data-icon-size="28"></span>
              <span style="font-family:'JetBrains Mono',monospace; font-size:12px; font-weight:700; letter-spacing:0.1em; text-transform:uppercase;">${t('settings')}</span>
            </button>
            <button id="pause-leave" style="flex:1; min-width:110px; padding:24px 10px; background:rgba(255,87,26,0.1); border:1px solid rgba(255,87,26,0.4); border-radius:8px; color:#ff571a; cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:12px; transition:all 0.2s;">
              <span data-icon="logout" data-icon-size="28"></span>
              <span style="font-family:'JetBrains Mono',monospace; font-size:12px; font-weight:700; letter-spacing:0.1em; text-transform:uppercase;">${t('leaveRoom')}</span>
            </button>
          </div>
          
          <div style="font-size:9px;color:#555;letter-spacing:0.2em;">${t('escClose')}</div>
        </div>
      `;
      document.body.appendChild(el);
      fillIcons(el);
      this.pauseEl = el;
    }
    this.pauseEl.style.display = 'flex';
    // Hide touch controls under pause
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch,#touch-joystick,#mobile-menu-btn,#mobile-team-btn').forEach(el => el.style.display = 'none');
    (this.pauseEl.querySelector('#pause-continue') as HTMLElement).onclick = () => { uiClick(); onContinue(); };
    (this.pauseEl.querySelector('#pause-settings') as HTMLElement).onclick = () => { uiClick(); onSettings(); };
    (this.pauseEl.querySelector('#pause-leave') as HTMLElement).onclick = () => { uiClick(); onLeave(); };
    const teamBtn = this.pauseEl.querySelector('#pause-team') as HTMLElement | null;
    if (teamBtn) teamBtn.onclick = () => { uiClick(); onChooseTeam?.(); };
  }

  /** Render a small overlay 'SPECTATING — press M to join a team' while
   *  the player has no team. Hidden when on a real team. */
  private specBannerEl: HTMLElement | null = null;
  private updateSpectatorBanner(visible: boolean): void {
    if (visible && !this.specBannerEl) {
      const el = document.createElement('div');
      el.id = 'spectator-banner';
      el.style.cssText = `
        position:fixed;bottom:24px;left:50%;transform:translateX(-50%);
        z-index:60;pointer-events:none;
        font-family:'JetBrains Mono',monospace;
        background:rgba(15,17,21,0.85);
        border:1px solid rgba(195,244,0,0.4);
        padding:10px 22px;border-radius:6px;
        backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);
      `;
      el.innerHTML = `
        <div style="font-family:'Anton',sans-serif;font-size:14px;letter-spacing:0.25em;color:#c3f400;text-align:center;">${t('spectating')}</div>
        <div style="font-size:9px;letter-spacing:0.2em;color:#888;text-align:center;margin-top:3px;">${t('chooseTeamHint')}</div>
      `;
      document.body.appendChild(el);
      this.specBannerEl = el;
    } else if (!visible && this.specBannerEl) {
      this.specBannerEl.remove();
      this.specBannerEl = null;
    }
  }

  hidePause(): void {
    if (this.pauseEl) this.pauseEl.style.display = 'none';
    // Restore touch controls
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch').forEach(el => el.style.display = 'flex');
    const gear = document.getElementById('mobile-menu-btn');
    if (gear) gear.style.display = 'flex';
  }

  private renderScoreboard(): void {
    const players = Array.from(this.network.players.values());
    const myId = this.network.myId;
    const myInState = myId ? this.network.players.get(myId) : null;
    if (myId && !myInState) {
      players.push({
        id: myId, team: this.network.myTeam ?? 0, hp: this.network.myHp,
        kills: this.network.myKills, deaths: this.network.myDeaths,
        assists: this.network.myAssists || 0,
        country: this.network.myCountry || 'uz',
        ping: this.network.ping, username: this.network.username || 'You',
        avatar: localStorage.getItem('avatar') || undefined
      } as any);
    }

    const blueScore = this.network.blueScore;
    const redScore = this.network.redScore;

    // Update top HUD score bar (DOM)
    if (this._lastBlueScore !== blueScore) { this.scoreBlueEl.textContent = String(blueScore); this._lastBlueScore = blueScore; }
    if (this._lastRedScore !== redScore) { this.scoreRedEl.textContent = String(redScore); this._lastRedScore = redScore; }
    let timerStr = '--:--';
    let timerCol = '#c3f400';
    if (this.network.roundEndsAt > 0) {
      const remaining = Math.max(0, this.network.roundEndsAt - Date.now());
      const m = Math.floor(remaining / 60000);
      const s = Math.floor((remaining % 60000) / 1000);
      timerStr = `${m}:${s.toString().padStart(2, '0')}`;
      timerCol = remaining < 30000 ? O : '#c3f400';
    }
    if (this._lastTimer !== timerStr) {
      this.timerEl.textContent = timerStr;
      this.timerEl.style.color = timerCol;
      this._lastTimer = timerStr;
    }

    // Dynamically sync Top Header Team Avatars to match players on the server
    const blueTeamPlayers = players.filter(p => p.team === 0).sort((a, b) => b.id.localeCompare(a.id));
    const redTeamPlayers = players.filter(p => p.team === 1).sort((a, b) => b.id.localeCompare(a.id));

    const syncAvatars = (container: HTMLElement, teamPlayers: any[], isRed: boolean) => {
      container.innerHTML = '';
      const maxBoxes = 5; // Max 5 players per team
      for (let i = 0; i < maxBoxes; i++) {
        const player = teamPlayers[i];
        if (!player) break; // Don't render empty boxes
        
        const box = document.createElement('div');
        box.className = 'hud-avatar-box';
        const avatarStyle = player.avatar || 'identicon';
        const avatarUrl = `https://api.dicebear.com/7.x/${avatarStyle}/svg?seed=${player.username || player.id}`;
        box.innerHTML = `
          <img src="${avatarUrl}" />
          <div class="hud-avatar-underline ${isRed ? 'red' : 'blue'}"></div>
        `;
        container.appendChild(box);
      }
    };

    const blueAvatarHash = blueTeamPlayers.map(p => `${p.id}:${p.avatar || ''}:${p.username || ''}`).join(',');
    const redAvatarHash = redTeamPlayers.map(p => `${p.id}:${p.avatar || ''}:${p.username || ''}`).join(',');

    if (blueAvatarHash !== this.lastBlueAvatarHash) {
      syncAvatars(this.blueAvatarsEl, blueTeamPlayers, false);
      this.lastBlueAvatarHash = blueAvatarHash;
    }
    if (redAvatarHash !== this.lastRedAvatarHash) {
      syncAvatars(this.redAvatarsEl, redTeamPlayers, true);
      this.lastRedAvatarHash = redAvatarHash;
    }

    if (!this.scoreboardVisible || !this.scoreboardEl) return;

    // Hash to skip DOM rebuild when nothing changed. Includes timerSec and ping for real-time updates.
    const timerSec = Math.floor(Date.now() / 1000);
    const hash = `${blueScore}|${redScore}|${timerSec}|` + players.map(p => `${p.id}:${p.kills || 0}:${p.deaths || 0}:${p.assists || 0}:${p.team}:${p.username || ''}:${Math.round(p.ping || 0)}:${p.isBot ? 1 : 0}`).join(',');
    if (hash === this.lastScoreboardDataHash) return;
    this.lastScoreboardDataHash = hash;

    // Update DOM scoreboard
    const blueScoreEl = this.scoreboardEl.querySelector('#sb-blue-score') as HTMLElement;
    const redScoreEl = this.scoreboardEl.querySelector('#sb-red-score') as HTMLElement;
    const timerEl = this.scoreboardEl.querySelector('#sb-timer') as HTMLElement;
    
    if (blueScoreEl) blueScoreEl.textContent = String(blueScore);
    if (redScoreEl) redScoreEl.textContent = String(redScore);
    if (timerEl) {
      if (this.network.roundEndsAt > 0) {
        const rem = Math.max(0, this.network.roundEndsAt - Date.now());
        const m = Math.floor(rem / 60000);
        const s = Math.floor((rem % 60000) / 1000);
        timerEl.textContent = `${m}:${s.toString().padStart(2, '0')}`;
      } else {
        timerEl.textContent = '--:--';
      }
    }

    const bluePlayers = players.filter(p => p.team === 0).sort((a, b) => (b.kills || 0) - (a.kills || 0));
    const redPlayers = players.filter(p => p.team === 1).sort((a, b) => (b.kills || 0) - (a.kills || 0));
    const renderRows = (container: HTMLElement, team: any[], color: string) => {
      container.innerHTML = team.map((p, i) => {
        const isMe = p.id === myId;
        const name = p.username || `Player ${p.id}`;
        const isVip = (p.id.charCodeAt(0) % 3 === 0) || name.includes('Juicy') || name.includes('Kinetic');
        
        const avatarStyle = p.avatar || 'identicon';
        const avatarUrl = `https://api.dicebear.com/7.x/${avatarStyle}/svg?seed=${name}`;
        const flagUrl = `https://flagcdn.com/24x18/${p.country || 'uz'}.png`;

        return `<div style="display:flex;align-items:center;height:48px;padding:0 16px;background:${isMe ? 'rgba(255,255,255,0.06)' : (i % 2 === 0 ? 'rgba(255,255,255,0.01)' : 'transparent')};border-bottom:1px solid rgba(255,255,255,0.02);font-size:13px;font-family:'Outfit',sans-serif;">
          <span style="width:40px;text-align:center;font-weight:700;color:${isMe ? '#c3f400' : '#aaa'};font-size:11px;">${p.isBot ? 'BOT' : Math.round(p.ping || 0)}</span>
          ${isVip ? `<span style="background:#ffc107;color:#000;font-size:8px;font-weight:900;padding:2px 4px;border-radius:3px;margin-right:6px;letter-spacing:0.05em;font-family:'Anton',sans-serif;">VIP</span>` : ''}
          <img src="${avatarUrl}" style="width:28px;height:28px;border-radius:4px;border:1px solid rgba(255,255,255,0.2);margin-right:10px;background:#181924;object-fit:cover;" />
          <span style="flex:1;font-weight:700;color:${isMe ? '#c3f400' : '#fff'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${name}</span>
          <img src="${flagUrl}" style="width:24px;height:14px;border-radius:2px;border:1px solid rgba(255,255,255,0.15);margin-right:20px;box-shadow:0 1px 3px rgba(0,0,0,0.3);flex-shrink:0;object-fit:cover;" />
          <span style="width:40px;text-align:center;font-weight:700;color:#fff;">${p.kills || 0}</span>
          <span style="width:40px;text-align:center;color:#aaa;">${p.assists || 0}</span>
          <span style="width:40px;text-align:center;color:#888;">${p.deaths || 0}</span>
        </div>`;
      }).join('') || '<div style="padding:20px;color:#444;font-size:12px;text-align:center;">— NO PLAYERS —</div>';
    };

    const blueRows = this.scoreboardEl.querySelector('#sb-blue-rows') as HTMLElement;
    const redRows = this.scoreboardEl.querySelector('#sb-red-rows') as HTMLElement;
    if (blueRows) renderRows(blueRows, bluePlayers, '#00bcd4');
    if (redRows) renderRows(redRows, redPlayers, '#ff571a');
  }

  private lastCombatVisible: boolean | null = null;

  update(engine: Engine): void {
    // Spectator UI: hide all combat HUD elements, show 'press M' indicator
    const isSpec = this.network.myTeam === -1;
    const visibleForCombat = !isSpec;
    // Only write DOM styles when spectator state flips (was 4 style writes
    // per frame; style writes can trigger style recalc on mobile browsers).
    if (this.lastCombatVisible !== visibleForCombat) {
      this.lastCombatVisible = visibleForCombat;
      const disp = visibleForCombat ? 'flex' : 'none';
      if (this.hpArmorEl) this.hpArmorEl.style.display = disp;
      if (this.weaponAmmoEl) this.weaponAmmoEl.style.display = disp;
      if (this.crosshairEl) this.crosshairEl.style.display = disp;
      if (this.reloadRingEl) this.reloadRingEl.style.display = disp;
    }

    this.updateSpectatorBanner(isSpec);

    // FPS / ping always update
    const fps = engine.getFps().toFixed(0);
    const ping = this.network.ping;
    if (this._lastFps !== fps) {
      this.fpsEl.textContent = String(fps);
      this._lastFps = fps;
    }
    // Ping is already smoothed in network.ts, but apply a light secondary filter to prevent flickering
    this.smoothedPing = this.smoothedPing * 0.75 + ping * 0.25;
    const displayPing = Math.round(this.smoothedPing);
    if (this._lastPing !== displayPing) {
      this.pingEl.textContent = `${displayPing} ms`;
      this.pingDotEl.style.backgroundColor = displayPing < 80 ? G : displayPing < 150 ? '#ffd166' : O;
      this._lastPing = displayPing;
    }

    // Score-bar + timer + scoreboard updates (throttled to 100ms to avoid unnecessary frame allocations)
    const now = Date.now();
    if (now - this.lastScoreboardRenderTime >= 100) {
      this.renderScoreboard();
      this.lastScoreboardRenderTime = now;
    }

    // Spectator: skip HP/armor/ammo updates
    if (isSpec) return;

    const hp = this.network.myHp;
    const dt = 1 / Math.max(30, engine.getFps());

    // Smoothly lerp displayedHp toward target hp
    const hpDelta = hp - this.displayedHp;
    const lerpRate = hpDelta < 0 ? 12 : 5;
    this.displayedHp += hpDelta * Math.min(1, dt * lerpRate);
    if (Math.abs(hpDelta) < 0.5) this.displayedHp = hp;
    const displayHp = Math.round(this.displayedHp);

    if (this._lastHpText !== displayHp) {
      if (this._lastHpText !== -1 && displayHp < this._lastHpText) {
        this.hpValEl.classList.remove('hud-pop');
        void this.hpValEl.offsetWidth;
        this.hpValEl.classList.add('hud-pop');
      }
      this.hpValEl.textContent = String(displayHp);
      this._lastHpText = displayHp;
    }
    const pct = Math.max(0, Math.min(100, this.displayedHp));
    if (this._lastHpW !== pct) {
      this.hpFillEl.style.width = `${pct}%`;
      this._lastHpW = pct;
    }
    const targetBg = displayHp > 60 ? G : displayHp > 30 ? '#ffd166' : O;
    const targetTxt = displayHp > 60 ? '#fff' : displayHp > 30 ? '#ffd166' : O;
    if (this._lastHpBg !== targetBg) {
      this.hpFillEl.style.backgroundColor = targetBg;
      this.hpValEl.style.color = targetTxt;
      this._lastHpBg = targetBg;
    }

    // Critical low health pulse on card container
    const hpCard = this.hpValEl.parentElement;
    if (hpCard) {
      if (hp > 0 && hp < 30) {
        hpCard.classList.add('hud-hp-critical');
      } else {
        hpCard.classList.remove('hud-hp-critical');
      }
    }

    // Low HP vignette pulse
    if (hp > 0 && hp < 30) {
      const intensity = (30 - hp) / 30;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 200);
      const alpha = (0.25 + intensity * 0.45) * pulse;
      this.setVignette(alpha);
    } else if (Date.now() - this.lastDamageVignetteAt > 600) {
      this.setVignette(0);
    }

    // Armor
    const armor = this.network.myArmor;
    if (this._lastArmor !== armor) {
      this.armorValEl.textContent = String(armor);
      this.armorValEl.style.opacity = armor > 0 ? '1' : '0.3';
      this._lastArmor = armor;
    }
    const aPct = Math.max(0, Math.min(100, armor));
    if (this._lastArmorW !== aPct) {
      this.armorFillEl.style.width = `${aPct}%`;
      this._lastArmorW = aPct;
    }

    // Ammo with smooth count
    if (this.shooting) {
      const ammo = this.shooting.getAmmo();
      const max = this.shooting.getMagazineSize();
      const reloading = this.shooting.isReloading();

      const ammoDelta = ammo - this.displayedAmmo;
      this.displayedAmmo += ammoDelta * Math.min(1, dt * 8);
      if (Math.abs(ammoDelta) < 0.5) this.displayedAmmo = ammo;
      const dispAmmo = Math.round(this.displayedAmmo);

      const reloadingChanged = this._lastAmmoReloading !== reloading;
      const ammoChanged = this._lastAmmo !== dispAmmo;
      const weaponName = WEAPONS[getTeamWeapon(this.network.myTeam ?? 1)].name;

      const weaponCard = this.weaponNameEl.parentElement;
      if (!reloading && this.weaponNameEl.textContent !== weaponName) {
        this.weaponNameEl.textContent = weaponName;
        if (weaponName.includes('AK')) {
          this.weaponSilEl.innerHTML = `
            <svg viewBox="0 0 100 30" fill="none" stroke="#ff8e53" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 10 h50" />
              <path d="M55 12 h15" />
              <path d="M5 8 h10" />
              <rect x="25" y="10" width="20" height="8" rx="1" fill="rgba(255,255,255,0.1)" />
              <path d="M30 18 c2 5, 5 8, 8 10" />
              <path d="M15 10 h10 v4 h-10 z" />
              <path d="M45 12 l15 6 v-10 z" />
              <path d="M41 18 l2 6 h-4 l-2 -6" />
              <path d="M10 8 v2" />
              <path d="M52 10 v-2" />
            </svg>
          `;
        } else {
          this.weaponSilEl.innerHTML = `
            <svg viewBox="0 0 100 30" fill="none" stroke="#4fc3f7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 11 h30" />
              <rect x="5" y="9" width="15" height="4" rx="0.5" />
              <rect x="35" y="10" width="22" height="7" rx="1" fill="rgba(255,255,255,0.1)" />
              <path d="M42 17 l2 10 h4 l-2 -10" />
              <path d="M38 10 v-2 h12 v2" />
              <path d="M20 11 h15 v4 h-15 z" />
              <path d="M57 11 h12 v5 h-12 z" />
              <path d="M52 17 l3 7 h-4 l-3 -7" />
            </svg>
          `;
        }
        if (weaponCard) {
          weaponCard.classList.remove('hud-weapon-swap');
          void weaponCard.offsetWidth;
          weaponCard.classList.add('hud-weapon-swap');
        }
      }
      if (reloadingChanged || ammoChanged) {
        if (reloading) {
          if (reloadingChanged) {
            this.ammoValEl.textContent = '...';
            this.ammoValEl.style.color = O;
            this.weaponNameEl.textContent = 'RELOADING';
          }
        } else {
          if (ammoChanged && this._lastAmmo !== -1 && dispAmmo < this._lastAmmo) {
            this.ammoValEl.classList.remove('hud-pop');
            void this.ammoValEl.offsetWidth;
            this.ammoValEl.classList.add('hud-pop');
          }
          this.ammoValEl.textContent = String(dispAmmo);
          this.ammoValEl.style.color = ammo === 0 ? O : ammo < max * 0.3 ? '#ffd166' : '#fff';
          if (reloadingChanged) this.weaponNameEl.textContent = weaponName;
        }
        this._lastAmmo = dispAmmo;
        this._lastAmmoReloading = reloading;
      }

      // Reload ring ticks opacity
      if (reloading) {
        this.reloadRingEl.classList.add('active');
        const progress = this.shooting.getReloadProgress();
        const total = 24;
        const filledTicks = Math.floor(progress * total);
        if (filledTicks !== this._lastTickFilled) {
          for (let i = 0; i < total; i++) {
            const tick = document.getElementById(`hud-reload-tick-${i}`);
            if (tick) tick.setAttribute('opacity', i < filledTicks ? '1' : '0.2');
          }
          this._lastTickFilled = filledTicks;
        }
      } else {
        this.reloadRingEl.classList.remove('active');
      }
    }

    this.prevHp = hp;

    if (this.deathEl && this.deathEl.style.display !== 'none' && this.deathRespawnAt > 0) {
      this.updateDeathOverlay();
    }
  }

  dispose(): void {
    this.hudEl?.remove();
    this.reOverlayEl?.remove();
    this.damageVignette?.remove();
    this.deathEl?.remove();
    this.scoreboardEl?.remove();
    this.pauseEl?.remove();
    this.specBannerEl?.remove();
    for (const el of this.dmgPool) el.remove();
    this.dmgPool = [];
    document.getElementById('hud-mobile-style')?.remove();
    document.getElementById('hud-mobile-style-extra')?.remove();
  }
}
