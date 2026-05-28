import { Engine, UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit } from './audio.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { isMobile } from './touch.js';

// Color palette (from old hitshot tactical HUD)
const G = '#c3f400';   // primary green accent
const O = '#ff571a';   // orange (red team)
const B = '#00bcd4';   // cyan (blue team)
const GLASS = 'rgba(19,19,24,0.75)';
const BORDER = 'rgba(255,255,255,0.1)';
const MONO = "'JetBrains Mono', 'Consolas', monospace";

export class HUD {
  private hpValueEl!: HTMLElement;
  private hpBarFillEl!: HTMLElement;
  private armorValueEl!: HTMLElement;
  private armorFillEl!: HTMLElement;
  private fpsValueEl!: HTMLElement;
  private pingValueEl!: HTMLElement;
  private hitMarker!: HTMLElement;
  private killFeed!: HTMLElement;
  private dmgIndicator!: HTMLElement;
  private damageVignette!: HTMLElement;
  private scoreboard!: HTMLElement;
  private redScoreEl!: HTMLElement;
  private blueScoreEl!: HTMLElement;
  private totalScoreEl!: HTMLElement;
  private roundEndOverlay!: HTMLElement;
  private deathOverlay!: HTMLElement;
  private streakOverlay!: HTMLElement;
  private streakTimeout = 0;
  private deathRespawnAt: number = 0;
  private hitTimeout = 0;
  private dmgTimeout = 0;
  private camera: UniversalCamera | null = null;
  private scoreboardVisible = false;
  private prevHp = 100;
  private smoothedPing = 50;
  private displayedHp = 100;
  private displayedAmmo = 30;
  private lastDamageVignetteAt = 0;
  private lastScoreboardDataHash = '';
  private ammoEl!: HTMLElement;
  private ammoMaxEl!: HTMLElement;
  private ammoBarEl!: HTMLElement;
  private weaponNameEl!: HTMLElement;
  public shooting: { getAmmo(): number; getMagazineSize(): number; isReloading(): boolean; getReloadProgress(): number } | null = null;

  // 3D HUD context (scene + camera) - set externally so HUD can spawn GUI controls
  // attached to world positions for damage numbers / hit-bone labels.
  private scene: any = null;
  setScene(scene: any) { this.scene = scene; }
  private worldGui: any = null; // Lazily-created shared AdvancedDynamicTexture
  // Each ephemeral world UI control owns its anchor mesh - we keep them so the
  // animation loop can update positions and clean up on expiry.

  constructor(private network: NetworkClient) {
    // Remove default HUD if exists
    const oldHud = document.getElementById('hud');
    if (oldHud) oldHud.remove();

    // Inject font
    if (!document.getElementById('jetbrains-font')) {
      const link = document.createElement('link');
      link.id = 'jetbrains-font';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&family=Anton&display=swap';
      document.head.appendChild(link);
    }

    // Inject HUD mobile-friendly CSS once
    if (!document.getElementById('hud-mobile-style')) {
      const style = document.createElement('style');
      style.id = 'hud-mobile-style';
      style.textContent = `
        @media (max-width: 900px) and (orientation: landscape), (max-width: 700px) {
          /* === HP / Armor block - move from bottom-left to top-left === */
          body > div[style*="bottom:24px"][style*="left:24px"] {
            width: auto !important;
            bottom: auto !important;
            top: 10px !important;
            left: 10px !important;
            font-size: 12px;
          }
          #hud-hp { font-size: 22px !important; }
          #hud-armor { font-size: 18px !important; }
          /* HP/Armor labels smaller */
          body > div[style*="bottom:24px"][style*="left:24px"] div[style*="font-size:11px"] {
            font-size: 8px !important;
            letter-spacing: 0.05em !important;
          }
          /* HP/Armor bars thinner */
          body > div[style*="bottom:24px"][style*="left:24px"] div[style*="height:14px"] {
            height: 8px !important;
            width: 140px !important;
          }
          body > div[style*="bottom:24px"][style*="left:24px"] div[style*="height:8px"] {
            height: 5px !important;
            width: 140px !important;
          }
          /* Tighter spacing inside HP/Armor */
          body > div[style*="bottom:24px"][style*="left:24px"] > div:first-child {
            margin-bottom: 4px !important;
            gap: 12px !important;
          }

          /* === Ammo block - move from bottom-right to top-right (below gear) === */
          body > div[style*="bottom:24px"][style*="right:24px"] {
            bottom: auto !important;
            top: 70px !important;
            right: 10px !important;
            font-size: 11px;
          }
          #hud-ammo { font-size: 28px !important; }
          #hud-weapon-name { font-size: 9px !important; }
          /* Hide ammo bar (vertical bars) on mobile - just the number is enough */
          #hud-ammo-bar { display: none !important; }

          /* === Top-left FPS/PING tags hidden === */
          body > div[style*="top:16px"][style*="left:16px"] { display: none !important; }

          /* === Top-center scoreboard smaller === */
          body > div[style*="top:12px"][style*="left:50%"] { transform: translateX(-50%) scale(0.7) !important; }

          /* === Kill feed - move below scoreboard, smaller === */
          body > div[style*="top:56px"][style*="right:16px"] {
            top: 130px !important;
            right: 8px !important;
            max-width: 45% !important;
            font-size: 10px !important;
          }

          /* === Crosshair contrast boost on mobile === */
          #hud-crosshair { filter: drop-shadow(0 0 2px rgba(0,0,0,0.8)) !important; }

          /* === Gear button is already 44px (top:14;right:14) - leave alone === */
        }
      `;
      document.head.appendChild(style);
    }

    this.buildCrosshair();
    this.buildTopLeft();
    this.buildTopCenter();
    this.buildTopRight();
    this.buildBottomLeft();
    this.buildBottomRight();
    this.buildHitMarker();
    this.buildDamageIndicator();
    this.buildDamageVignette();
    this.buildScoreboard();
    this.buildRoundEndOverlay();
    this.buildDeathOverlay();
    this.buildStreakOverlay();

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        if (!this.scoreboardVisible) {
          this.scoreboardVisible = true;
          this.scoreboard.style.display = 'block';
          this.lastScoreboardDataHash = ''; // force re-render on show
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        this.scoreboardVisible = false;
        this.scoreboard.style.display = 'none';
      }
    });
  }

  private buildCrosshair(): void {
    const oldCh = document.getElementById('crosshair');
    if (oldCh) oldCh.remove();
    const style = (window.localStorage.getItem('crosshair_style') || 'plus') as 'plus' | 'dot' | 'cross' | 'circle' | 'none';
    if (style === 'none') return;
    const ch = document.createElement('div');
    ch.id = 'crosshair';
    ch.style.cssText = 'position:fixed;left:50%;top:50%;width:0;height:0;z-index:5;pointer-events:none;';
    const barColor = G;
    const shadow = '0 0 3px rgba(0,0,0,0.8)';

    if (style === 'plus') {
      const t = 2, l = 8, gap = 4;
      ch.innerHTML = `
        <div style="position:absolute;top:${-gap - l}px;left:${-t / 2}px;width:${t}px;height:${l}px;background:${barColor};box-shadow:${shadow};"></div>
        <div style="position:absolute;top:${gap}px;left:${-t / 2}px;width:${t}px;height:${l}px;background:${barColor};box-shadow:${shadow};"></div>
        <div style="position:absolute;left:${-gap - l}px;top:${-t / 2}px;height:${t}px;width:${l}px;background:${barColor};box-shadow:${shadow};"></div>
        <div style="position:absolute;left:${gap}px;top:${-t / 2}px;height:${t}px;width:${l}px;background:${barColor};box-shadow:${shadow};"></div>
      `;
    } else if (style === 'cross') {
      const t = 2, l = 12;
      ch.innerHTML = `
        <div style="position:absolute;top:${-l}px;left:${-t / 2}px;width:${t}px;height:${l * 2}px;background:${barColor};box-shadow:${shadow};"></div>
        <div style="position:absolute;left:${-l}px;top:${-t / 2}px;height:${t}px;width:${l * 2}px;background:${barColor};box-shadow:${shadow};"></div>
      `;
    } else if (style === 'circle') {
      ch.innerHTML = `
        <div style="position:absolute;left:-7px;top:-7px;width:14px;height:14px;border:2px solid ${barColor};border-radius:50%;box-shadow:${shadow};"></div>
      `;
    } else {
      // dot
      ch.innerHTML = `
        <div style="position:absolute;left:-2px;top:-2px;width:4px;height:4px;background:${barColor};border-radius:50%;box-shadow:0 0 6px ${barColor};"></div>
      `;
    }
    document.body.appendChild(ch);

    // Reload progress ring around crosshair (always present, animated only while reloading)
    const oldRing = document.getElementById('reload-ring');
    if (oldRing) oldRing.remove();
    const ring = document.createElement('div');
    ring.id = 'reload-ring';
    ring.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:6;pointer-events:none;opacity:0;transition:opacity 0.15s;';
    const R = 22; // radius
    const C = 2 * Math.PI * R;
    ring.innerHTML = `
      <svg width="${R * 2 + 4}" height="${R * 2 + 4}" viewBox="0 0 ${R * 2 + 4} ${R * 2 + 4}">
        <circle cx="${R + 2}" cy="${R + 2}" r="${R}" fill="none" stroke="rgba(0,0,0,0.4)" stroke-width="2"/>
        <circle id="reload-ring-fg" cx="${R + 2}" cy="${R + 2}" r="${R}" fill="none" stroke="${G}" stroke-width="2.5" stroke-linecap="round"
                stroke-dasharray="${C}" stroke-dashoffset="${C}"
                transform="rotate(-90 ${R + 2} ${R + 2})"/>
      </svg>
    `;
    document.body.appendChild(ring);
  }

  rebuildCrosshair(): void {
    this.buildCrosshair();
  }

  private glassTagStyle(): string {
    return `background:${GLASS};backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid ${BORDER};padding:4px 10px;display:flex;align-items:center;gap:6px;font-family:${MONO};`;
  }

  private buildTopLeft(): void {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;top:16px;left:16px;z-index:10;display:flex;flex-direction:column;gap:4px;pointer-events:none;';
    wrap.innerHTML = `
      <div style="${this.glassTagStyle()}">
        <span style="font-size:10px;letter-spacing:0.1em;color:${G};">PING:</span>
        <span id="hud-ping" style="font-size:10px;letter-spacing:0.05em;color:#e4e1e9;">0MS</span>
      </div>
      <div style="${this.glassTagStyle()}">
        <span style="font-size:10px;letter-spacing:0.1em;color:${G};">FPS:</span>
        <span id="hud-fps" style="font-size:10px;letter-spacing:0.05em;color:#e4e1e9;">0</span>
      </div>
    `;
    document.body.appendChild(wrap);
    this.pingValueEl = wrap.querySelector('#hud-ping') as HTMLElement;
    this.fpsValueEl = wrap.querySelector('#hud-fps') as HTMLElement;
  }

  private buildTopCenter(): void {
    const wrap = document.createElement('div');
    // Mobile: enable pointer-events so user can tap the score bar to open scoreboard
    wrap.style.cssText = `position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:10;pointer-events:${isMobile ? 'auto' : 'none'};${isMobile ? 'cursor:pointer;-webkit-tap-highlight-color:transparent;' : ''}`;
    wrap.innerHTML = `
      <div style="display:flex;align-items:stretch;overflow:hidden;border-radius:2px;box-shadow:0 4px 20px rgba(0,0,0,0.5);font-family:${MONO};">
        <div style="background:${B};padding:6px 20px;display:flex;flex-direction:column;align-items:center;">
          <span style="font-size:9px;color:rgba(255,255,255,0.7);letter-spacing:0.1em;">${t('blue')}</span>
          <span id="hud-blue-score" style="font-family:'Anton','Impact',sans-serif;font-size:22px;color:#fff;line-height:1;">0</span>
        </div>
        <div style="background:rgba(19,19,24,0.9);padding:4px 20px;display:flex;flex-direction:column;align-items:center;border-left:1px solid ${BORDER};border-right:1px solid ${BORDER};">
          <span style="font-size:9px;color:${G};letter-spacing:0.1em;">${t('timeLeft')}</span>
          <span id="hud-total-score" style="font-size:20px;font-weight:700;color:${G};line-height:1.2;font-family:${MONO};">--:--</span>
        </div>
        <div style="background:${O};padding:6px 20px;display:flex;flex-direction:column;align-items:center;">
          <span style="font-size:9px;color:rgba(255,255,255,0.7);letter-spacing:0.1em;">${t('red')}</span>
          <span id="hud-red-score" style="font-family:'Anton','Impact',sans-serif;font-size:22px;color:#fff;line-height:1;">0</span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    this.blueScoreEl = wrap.querySelector('#hud-blue-score') as HTMLElement;
    this.redScoreEl = wrap.querySelector('#hud-red-score') as HTMLElement;
    this.totalScoreEl = wrap.querySelector('#hud-total-score') as HTMLElement;

    // Mobile: tap top score bar to toggle scoreboard (Tab-key replacement)
    if (isMobile) {
      let autoHideTimer: number | null = null;
      const toggleScoreboard = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.scoreboardVisible) {
          this.scoreboardVisible = false;
          this.scoreboard.style.display = 'none';
          if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = null; }
        } else {
          this.scoreboardVisible = true;
          this.scoreboard.style.display = 'block';
          this.lastScoreboardDataHash = '';
          // Auto-hide after 5s on mobile so it doesn't block gameplay
          if (autoHideTimer) clearTimeout(autoHideTimer);
          autoHideTimer = window.setTimeout(() => {
            this.scoreboardVisible = false;
            this.scoreboard.style.display = 'none';
            autoHideTimer = null;
          }, 5000);
        }
      };
      wrap.addEventListener('click', toggleScoreboard);
      wrap.addEventListener('touchend', toggleScoreboard, { passive: false });
    }
  }

  private buildTopRight(): void {
    this.killFeed = document.createElement('div');
    this.killFeed.style.cssText = 'position:fixed;top:56px;right:16px;z-index:10;display:flex;flex-direction:column;gap:4px;align-items:flex-end;pointer-events:none;';
    document.body.appendChild(this.killFeed);
  }

  private buildBottomLeft(): void {
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:fixed;bottom:24px;left:24px;z-index:10;pointer-events:none;width:280px;font-family:${MONO};`;
    wrap.innerHTML = `
      <div style="display:flex;align-items:flex-end;gap:18px;margin-bottom:10px;">
        <div>
          <div style="font-size:11px;color:${G};letter-spacing:0.1em;">${t('health')}</div>
          <div id="hud-hp" style="font-family:'Anton','Impact',sans-serif;font-size:40px;color:#fff;line-height:1;">100</div>
        </div>
        <div>
          <div style="font-size:11px;color:#00bcd4;letter-spacing:0.1em;">${t('armor')}</div>
          <div id="hud-armor" style="font-family:'Anton','Impact',sans-serif;font-size:30px;color:#00bcd4;line-height:1;">100</div>
        </div>
      </div>
      <div style="height:14px;background:rgba(19,19,24,0.8);border:1px solid ${BORDER};padding:2px;margin-bottom:4px;">
        <div id="hud-hp-fill" style="height:100%;width:100%;background:${G};display:flex;gap:2px;transition:width 0.2s, background 0.2s;">
          ${Array.from({ length: 10 }).map((_, i) => `<div style="flex:1;border-right:${i < 9 ? '2px solid rgba(0,0,0,0.3)' : 'none'};"></div>`).join('')}
        </div>
      </div>
      <div style="height:8px;background:rgba(19,19,24,0.8);border:1px solid ${BORDER};padding:1px;">
        <div id="hud-armor-fill" style="height:100%;width:100%;background:#00bcd4;transition:width 0.2s;"></div>
      </div>
    `;
    document.body.appendChild(wrap);
    this.hpValueEl = wrap.querySelector('#hud-hp') as HTMLElement;
    this.hpBarFillEl = wrap.querySelector('#hud-hp-fill') as HTMLElement;
    this.armorValueEl = wrap.querySelector('#hud-armor') as HTMLElement;
    this.armorFillEl = wrap.querySelector('#hud-armor-fill') as HTMLElement;
  }

  private buildBottomRight(): void {
    const wrap = document.createElement('div');
    wrap.style.cssText = `position:fixed;bottom:24px;right:24px;z-index:10;pointer-events:none;text-align:right;font-family:${MONO};`;
    wrap.innerHTML = `
      <div id="hud-weapon-name" style="font-size:11px;color:${G};letter-spacing:0.15em;margin-bottom:2px;">AK-47</div>
      <div style="display:flex;align-items:baseline;gap:8px;justify-content:flex-end;">
        <span id="hud-ammo" style="font-family:'Anton','Impact',sans-serif;font-size:52px;color:#fff;line-height:1;">30</span>
        <span style="font-size:18px;color:${G};opacity:0.6;">/ <span id="hud-ammo-max">30</span></span>
      </div>
      <div id="hud-ammo-bar" style="display:flex;gap:2px;height:18px;align-items:flex-end;justify-content:flex-end;margin-top:6px;">
        ${Array.from({ length: 10 }).map((_, i) => `<div data-ammo-tick="${i}" style="width:5px;height:${50 + i * 5}%;background:${G};"></div>`).join('')}
      </div>
    `;
    document.body.appendChild(wrap);
    this.ammoEl = wrap.querySelector('#hud-ammo') as HTMLElement;
    this.ammoMaxEl = wrap.querySelector('#hud-ammo-max') as HTMLElement;
    this.ammoBarEl = wrap.querySelector('#hud-ammo-bar') as HTMLElement;
    this.weaponNameEl = wrap.querySelector('#hud-weapon-name') as HTMLElement;
  }

  private buildHitMarker(): void {
    this.hitMarker = document.createElement('div');
    this.hitMarker.style.cssText = `position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:6;pointer-events:none;font-family:${MONO};font-size:28px;color:${O};font-weight:700;text-shadow:0 0 12px ${O};opacity:0;transition:opacity 0.2s;`;
    this.hitMarker.textContent = '✕';
    document.body.appendChild(this.hitMarker);
  }

  private buildDamageIndicator(): void {
    this.dmgIndicator = document.createElement('div');
    this.dmgIndicator.style.cssText = 'position:fixed;top:50%;left:50%;width:120px;height:120px;transform:translate(-50%,-50%);pointer-events:none;z-index:7;opacity:0;transition:opacity 0.3s;';
    this.dmgIndicator.innerHTML = `<div style="position:absolute;top:0;left:50%;transform:translateX(-50%);width:8px;height:36px;background:${O};border-radius:4px;box-shadow:0 0 12px ${O};"></div>`;
    document.body.appendChild(this.dmgIndicator);
  }

  private buildDamageVignette(): void {
    this.damageVignette = document.createElement('div');
    this.damageVignette.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:8;box-shadow:inset 0 0 100px rgba(255,87,26,0);transition:box-shadow 0.3s;';
    document.body.appendChild(this.damageVignette);
  }

  private buildScoreboard(): void {
    this.scoreboard = document.createElement('div');
    if (isMobile) {
      // Mobile: smaller, fits screen, above touch buttons (z-index > 50)
      this.scoreboard.style.cssText = `position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:${GLASS};backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);color:white;font-family:${MONO};padding:14px 16px 16px;border:1px solid ${BORDER};border-radius:4px;display:none;z-index:200;width:94vw;max-width:380px;max-height:80vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,0.7);pointer-events:auto;`;
    } else {
      this.scoreboard.style.cssText = `position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:${GLASS};backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);color:white;font-family:${MONO};padding:28px 32px;border:1px solid ${BORDER};border-radius:4px;display:none;z-index:30;min-width:720px;max-width:90vw;box-shadow:0 20px 60px rgba(0,0,0,0.7);`;
    }
    document.body.appendChild(this.scoreboard);
  }

  private buildRoundEndOverlay(): void {
    this.roundEndOverlay = document.createElement('div');
    this.roundEndOverlay.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,0.75);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);display:none;align-items:center;justify-content:center;z-index:40;color:white;font-family:${MONO};text-align:center;pointer-events:none;`;
    document.body.appendChild(this.roundEndOverlay);
  }

  private buildDeathOverlay(): void {
    this.deathOverlay = document.createElement('div');
    this.deathOverlay.style.cssText = `position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;z-index:35;color:white;font-family:${MONO};text-align:center;pointer-events:none;background:radial-gradient(circle at center, rgba(100,0,0,0.6), rgba(0,0,0,0.92));backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);`;
    document.body.appendChild(this.deathOverlay);
  }

  showDeath(killerName: string): void {
    this.deathRespawnAt = Date.now() + 3000;
    this.deathOverlay.style.display = 'flex';
    this.updateDeathOverlay(killerName);
  }

  private updateDeathOverlay(killerName?: string): void {
    const remaining = Math.max(0, this.deathRespawnAt - Date.now());
    const seconds = (remaining / 1000).toFixed(1);
    const killer = killerName || (this.deathOverlay.dataset.killer || 'enemy');
    if (killerName) this.deathOverlay.dataset.killer = killerName;
    // Mobile: smaller scale to fit screen
    const titleSize = isMobile ? 64 : 120;
    const labelSize = isMobile ? 9 : 11;
    const subSize = isMobile ? 11 : 14;
    const respawnLabelSize = isMobile ? 9 : 10;
    const respawnNumSize = isMobile ? 30 : 48;
    const respawnPad = isMobile ? '10px 20px' : '16px 32px';
    const gapTop = isMobile ? 14 : 24;
    const gapRespawn = isMobile ? 18 : 32;
    this.deathOverlay.innerHTML = `
      <div style="position:relative;text-align:center;">
        <div style="font-size:${labelSize}px;letter-spacing:0.4em;color:${O};margin-bottom:${isMobile ? 8 : 14}px;opacity:0.7;">${t('youWereEliminated')}</div>
        <div style="font-family:'Anton','Impact',sans-serif;font-size:${titleSize}px;letter-spacing:0.08em;color:${O};text-shadow:0 0 40px ${O};line-height:1;margin-bottom:6px;">${t('youDied')}</div>
        <div style="font-size:${subSize}px;color:#c4c9ac;margin-top:${gapTop}px;letter-spacing:0.05em;">
          ${t('killedBy')} <span style="color:#fff;font-weight:700;">${killer.toUpperCase()}</span>
        </div>
        <div style="margin-top:${gapRespawn}px;padding:${respawnPad};background:rgba(19,19,24,0.6);border:1px solid rgba(255,255,255,0.08);display:inline-block;">
          <div style="font-size:${respawnLabelSize}px;color:${G};letter-spacing:0.25em;margin-bottom:6px;">${t('respawningIn')}</div>
          <div style="font-family:'Anton','Impact',sans-serif;font-size:${respawnNumSize}px;color:#fff;line-height:1;">${seconds}<span style="font-size:${Math.round(respawnNumSize * 0.4)}px;color:${G};">s</span></div>
        </div>
      </div>
    `;
  }

  hideDeath(): void {
    this.deathOverlay.style.display = 'none';
    this.deathRespawnAt = 0;
  }

  private buildStreakOverlay(): void {
    this.streakOverlay = document.createElement('div');
    this.streakOverlay.style.cssText = `position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:25;pointer-events:none;text-align:center;font-family:${MONO};opacity:0;transition:opacity 0.3s, transform 0.3s;`;
    document.body.appendChild(this.streakOverlay);
  }

  showStreak(kind: string, username: string, isMe: boolean): void {
    const titles: Record<string, { label: string; color: string }> = {
      first_blood:    { label: t('firstBlood'),    color: '#ff571a' },
      headshot:       { label: t('headshot'),      color: '#ffd700' },
      double_kill:    { label: t('doubleKill'),    color: '#c3f400' },
      triple_kill:    { label: t('tripleKill'),    color: '#c3f400' },
      multi_kill:     { label: t('multiKill'),     color: '#c3f400' },
      killing_spree:  { label: t('killingSpree'),  color: '#00bcd4' },
      unstoppable:    { label: t('unstoppable'),   color: '#ff00aa' },
      godlike:        { label: t('godlike'),       color: '#ffd700' },
    };
    const info = titles[kind];
    if (!info) return;

    const subText = isMe ? username : username;

    // Mobile gets smaller text (was 64/40, now 36/24 on mobile)
    const mainSize = isMobile ? (isMe ? 36 : 24) : (isMe ? 64 : 40);
    const labelSize = isMobile ? 9 : 10;
    const subSize = isMobile ? 9 : 11;
    const iconSize = isMobile ? 10 : 12;

    this.streakOverlay.innerHTML = `
      <div style="font-size:${labelSize}px;letter-spacing:0.4em;color:${info.color};opacity:0.7;margin-bottom:4px;display:inline-flex;align-items:center;gap:6px;justify-content:center;">${icon('swords', iconSize, info.color)} ${isMe ? t('youGot') : t('killEvent')} ${icon('swords', iconSize, info.color)}</div>
      <div style="font-family:'Anton','Impact',sans-serif;font-size:${mainSize}px;letter-spacing:0.1em;color:${info.color};text-shadow:0 0 30px ${info.color}, 0 0 8px ${info.color};line-height:1;">${info.label}</div>
      <div style="font-size:${subSize}px;letter-spacing:0.2em;color:#fff;margin-top:6px;opacity:0.8;">${subText}</div>
    `;
    this.streakOverlay.style.opacity = '1';
    this.streakOverlay.style.transform = 'translateX(-50%) scale(1)';

    clearTimeout(this.streakTimeout);
    this.streakTimeout = window.setTimeout(() => {
      this.streakOverlay.style.opacity = '0';
      this.streakOverlay.style.transform = 'translateX(-50%) scale(0.85)';
    }, isMe ? 2200 : 1400);
  }

  setCamera(camera: UniversalCamera): void {
    this.camera = camera;
  }

  showRoundEnd(winnerTeam: number, blue: number, red: number, topPlayers?: Array<{id:string;username:string;team:number;kills:number;deaths:number}>, mvpId?: string): void {
    const winnerColor = winnerTeam === 0 ? B : O;
    const winnerName = winnerTeam === 0 ? t('blue') : t('red');

    // Mobile-friendly sizes
    const M = isMobile;
    const titleSize = M ? 48 : 80;
    const winSize = M ? 18 : 30;
    const labelSize = M ? 9 : 11;
    const scoreNumSize = M ? 26 : 38;
    const scoreLabelSize = M ? 8 : 9;
    const scorePad = M ? '10px 22px' : '14px 40px';
    const scoreGap = M ? 18 : 28;

    const topRows = (topPlayers || []).map((p, i) => {
      const isMvp = p.id === mvpId;
      const isMe = p.id === this.network.myId;
      const teamColor = p.team === 0 ? B : O;
      const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills.toFixed(2);
      const rowPad = M ? '7px 12px' : '10px 18px';
      const rankSize = M ? 16 : 24;
      const nameSize = M ? 13 : 18;
      const statSize = M ? 13 : 18;
      const statLabel = M ? 8 : 9;
      const sublabel = M ? 9 : 10;
      const colGap = M ? 10 : 16;
      const statGap = M ? 12 : 18;
      return `
        <div style="display:flex;align-items:center;gap:${colGap}px;padding:${rowPad};background:${isMvp ? `linear-gradient(90deg, rgba(195,244,0,0.15), rgba(255,215,0,0.05))` : 'rgba(19,19,24,0.5)'};border:1px solid ${isMvp ? G : 'rgba(255,255,255,0.06)'};border-left:3px solid ${teamColor};margin-bottom:5px;">
          <div style="font-family:'Anton','Impact',sans-serif;font-size:${rankSize}px;color:${isMvp ? G : '#666'};min-width:${M ? 22 : 32}px;text-align:center;">${isMvp ? '★' : `#${i + 1}`}</div>
          <div style="flex:1;text-align:left;min-width:0;">
            <div style="font-family:'Anton','Impact',sans-serif;font-size:${nameSize}px;color:${teamColor};letter-spacing:0.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${isMe ? '★ ' : ''}${p.username}${isMvp ? ' <span style="color:'+G+';font-size:'+statLabel+'px;letter-spacing:0.3em;margin-left:6px;">'+t('mvp')+'</span>' : ''}</div>
            <div style="font-size:${sublabel}px;color:#888;letter-spacing:0.1em;margin-top:2px;">${p.team === 0 ? t('blue') : t('red')}</div>
          </div>
          <div style="display:flex;gap:${statGap}px;text-align:right;font-family:${MONO};">
            <div><div style="font-size:${statLabel}px;color:${G};letter-spacing:0.15em;">K</div><div style="font-size:${statSize}px;color:#fff;font-weight:700;">${p.kills}</div></div>
            <div><div style="font-size:${statLabel}px;color:${G};letter-spacing:0.15em;">D</div><div style="font-size:${statSize}px;color:#aaa;">${p.deaths}</div></div>
            <div><div style="font-size:${statLabel}px;color:${G};letter-spacing:0.15em;">K/D</div><div style="font-size:${statSize}px;color:${G};">${kd}</div></div>
          </div>
        </div>`;
    }).join('');

    this.roundEndOverlay.innerHTML = `
      <div style="position:relative;text-align:center;max-width:${M ? 360 : 680}px;width:${M ? 94 : 90}%;">
        <div style="font-size:${labelSize}px;letter-spacing:0.3em;color:${winnerColor};margin-bottom:${M ? 6 : 12}px;">${t('roundComplete')}</div>
        <div style="font-family:'Anton','Impact',sans-serif;font-size:${titleSize}px;letter-spacing:0.08em;color:${winnerColor};text-shadow:0 0 50px ${winnerColor};line-height:1;">${winnerName}</div>
        <div style="font-family:'Anton','Impact',sans-serif;font-size:${winSize}px;letter-spacing:0.15em;color:#fff;margin-top:-2px;">${t('teamWins')}</div>
        <div style="display:flex;align-items:center;justify-content:center;gap:${scoreGap}px;margin-top:${M ? 14 : 24}px;background:rgba(19,19,24,0.8);border:1px solid ${BORDER};padding:${scorePad};">
          <div style="text-align:center;">
            <div style="font-size:${scoreLabelSize}px;color:${B};letter-spacing:0.2em;">${t('blue')}</div>
            <div id="re-blue-score" style="font-family:'Anton','Impact',sans-serif;font-size:${scoreNumSize}px;color:${B};line-height:1;">0</div>
          </div>
          <div style="font-size:${M ? 14 : 20}px;color:rgba(255,255,255,0.2);">—</div>
          <div style="text-align:center;">
            <div style="font-size:${scoreLabelSize}px;color:${O};letter-spacing:0.2em;">${t('red')}</div>
            <div id="re-red-score" style="font-family:'Anton','Impact',sans-serif;font-size:${scoreNumSize}px;color:${O};line-height:1;">0</div>
          </div>
        </div>
        ${topRows ? `<div style="margin-top:${M ? 14 : 24}px;text-align:left;"><div style="font-size:${labelSize - 1}px;color:${G};letter-spacing:0.3em;margin-bottom:6px;text-align:center;display:inline-flex;align-items:center;gap:6px;justify-content:center;width:100%;">${icon('trophy', M ? 11 : 14, G)} ${t('topOperatives')} ${icon('trophy', M ? 11 : 14, G)}</div>${topRows}</div>` : ''}
        <div style="font-size:${labelSize}px;color:${G};letter-spacing:0.25em;margin-top:${M ? 12 : 18}px;">${t('newRoundIn')}</div>
      </div>
    `;
    this.roundEndOverlay.style.display = 'flex';

    // Count up animation
    const blueEl = document.getElementById('re-blue-score');
    const redEl = document.getElementById('re-red-score');
    if (blueEl && redEl) {
      const duration = 1200;
      const start = performance.now();
      const tick = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
        blueEl.textContent = String(Math.round(blue * eased));
        redEl.textContent = String(Math.round(red * eased));
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  hideRoundEnd(): void {
    this.roundEndOverlay.style.display = 'none';
  }

  showDamageNumber(screenX: number, screenY: number, damage: number, isHeadshot: boolean = false): void {
    const el = document.createElement('div');
    const color = isHeadshot ? '#ff3030' : damage > 50 ? '#ffd700' : '#fff';
    el.style.cssText = `position:fixed;left:${screenX}px;top:${screenY}px;color:${color};font-family:'Anton','Impact',sans-serif;font-size:${isHeadshot ? 28 : 22}px;font-weight:700;text-shadow:0 0 8px ${color},0 2px 4px rgba(0,0,0,0.8);pointer-events:none;z-index:18;transform:translate(-50%,-50%);transition:transform 0.7s ease-out,opacity 0.7s ease-out;letter-spacing:0.05em;`;
    el.textContent = isHeadshot ? `${damage}!` : String(damage);
    document.body.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transform = `translate(-50%,calc(-50% - 60px))`;
      el.style.opacity = '0';
    });
    setTimeout(() => el.remove(), 800);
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
    const { MeshBuilder } = await import('@babylonjs/core');
    const anchor = MeshBuilder.CreatePlane(`dmgAnchor_${Date.now()}_${Math.random()}`, { size: 0.01 }, this.scene);
    anchor.isVisible = false;
    anchor.isPickable = false;
    anchor.position.set(x, y, z);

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
      else { tb.dispose(); anchor.dispose(); }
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
    const { MeshBuilder } = await import('@babylonjs/core');
    const anchor = MeshBuilder.CreatePlane(`hbAnchor_${Date.now()}_${Math.random()}`, { size: 0.01 }, this.scene);
    anchor.isVisible = false;
    anchor.isPickable = false;
    anchor.position.set(x, y, z);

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
      else { tb.dispose(); anchor.dispose(); }
    };
    animate();
  }

  showHitMarker(): void {
    playHit();
    this.hitMarker.style.opacity = '1';
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => { this.hitMarker.style.opacity = '0'; }, 200);
  }

  showDamageIndicator(fromX: number, fromZ: number): void {
    if (!this.camera) return;
    const dx = fromX - this.camera.position.x;
    const dz = fromZ - this.camera.position.z;
    const attackAngle = Math.atan2(dx, dz);
    const cameraAngle = this.camera.rotation.y;
    const relAngle = attackAngle - cameraAngle;
    this.dmgIndicator.style.transform = `translate(-50%,-50%) rotate(${relAngle}rad)`;
    this.dmgIndicator.style.opacity = '1';
    // Damage vignette
    this.damageVignette.style.boxShadow = `inset 0 0 120px rgba(255,87,26,0.6)`;
    this.lastDamageVignetteAt = Date.now();
    clearTimeout(this.dmgTimeout);
    this.dmgTimeout = window.setTimeout(() => {
      this.dmgIndicator.style.opacity = '0';
      // Vignette will be re-evaluated by HP regen / pulse
    }, 600);
  }

  addKill(killerId: string, victimId: string): void {
    const myId = this.network.myId;
    const isMe = killerId === myId || victimId === myId;
    const killer = this.network.players.get(killerId)?.username || (killerId === myId ? 'YOU' : `P${killerId}`);
    const victim = this.network.players.get(victimId)?.username || (victimId === myId ? 'YOU' : `P${victimId}`);

    const line = document.createElement('div');
    line.style.cssText = `${this.glassTagStyle()}border-left:2px solid ${isMe ? G : BORDER};gap:10px;`;
    line.innerHTML = `
      <span style="font-size:11px;color:${isMe ? G : '#c4c9ac'};font-weight:700;">${killer}</span>
      <span style="display:inline-flex;align-items:center;gap:4px;color:#fff;">
        ${icon('crosshair', 14, '#fff')}
      </span>
      <span style="font-size:11px;color:#c4c9ac;">${victim}</span>
    `;
    this.killFeed.prepend(line);

    while (this.killFeed.childElementCount > 5) {
      this.killFeed.lastElementChild?.remove();
    }
    setTimeout(() => line.remove(), 5000);
  }

  private renderScoreboard(): void {
    const players = Array.from(this.network.players.values());
    const myId = this.network.myId;
    const myInState = myId ? this.network.players.get(myId) : null;
    if (myId && !myInState) {
      players.push({
        id: myId, team: this.network.myTeam ?? 0, hp: this.network.myHp,
        kills: this.network.myKills, deaths: this.network.myDeaths,
        ping: this.network.ping, username: this.network.username || 'You',
      } as any);
    }

    let blueScore = 0, redScore = 0;
    for (const p of players) {
      if (p.team === 0) blueScore += p.kills || 0;
      else redScore += p.kills || 0;
    }
    this.blueScoreEl.textContent = String(blueScore);
    this.redScoreEl.textContent = String(redScore);
    // Timer instead of total score
    if (this.network.roundEndsAt > 0) {
      const remaining = Math.max(0, this.network.roundEndsAt - Date.now());
      const m = Math.floor(remaining / 60000);
      const s = Math.floor((remaining % 60000) / 1000);
      this.totalScoreEl.textContent = `${m}:${s.toString().padStart(2, '0')}`;
      // Color red in last 30s
      this.totalScoreEl.style.color = remaining < 30000 ? O : G;
    } else {
      this.totalScoreEl.textContent = '--:--';
    }

    if (!this.scoreboardVisible) return;

    // Build hash of relevant data to detect changes
    const hash = `${blueScore}|${redScore}|` + players.map(p => `${p.id}:${p.kills || 0}:${p.deaths || 0}:${p.team}:${p.username || ''}`).join(',');
    if (hash === this.lastScoreboardDataHash) return;
    this.lastScoreboardDataHash = hash;

    const bluePlayers = players.filter(p => p.team === 0).sort((a, b) => (b.kills || 0) - (a.kills || 0));
    const redPlayers = players.filter(p => p.team === 1).sort((a, b) => (b.kills || 0) - (a.kills || 0));

    const renderTeam = (teamPlayers: any[], teamColor: string, teamName: string, score: number) => {
      const M = isMobile;
      const headerPad = M ? '6px 8px' : '14px 18px';
      const teamLabelSize = M ? 7 : 9;
      const teamNameSize = M ? 12 : 24;
      const scoreLabelSize = M ? 7 : 9;
      const scoreNumSize = M ? 16 : 32;
      const tableSize = M ? 9 : 12;
      const cellPad = M ? '4px 4px' : '8px 10px';
      const cellPadStat = M ? '4px 2px' : '8px 6px';
      const nameSize = M ? 10 : 14;
      const colHeadSize = M ? 7 : 9;
      const minWidth = M ? 0 : 280;
      const maxNameW = M ? 70 : undefined;
      const rows = teamPlayers.length === 0
        ? `<tr><td colspan="4" style="text-align:center;padding:${M ? 8 : 20}px;color:#555;font-size:${M ? 8 : 11}px;">— EMPTY —</td></tr>`
        : teamPlayers.map((p) => {
            const isMe = p.id === myId;
            const name = p.username || `Player ${p.id}`;
            const kd = (p.deaths || 0) > 0 ? ((p.kills || 0) / p.deaths).toFixed(2) : (p.kills || 0).toFixed(2);
            return `<tr style="${isMe ? `background:rgba(195,244,0,0.06);` : ''}border-bottom:1px solid rgba(255,255,255,0.04);">
              <td style="padding:${cellPad};color:${teamColor};font-family:'Anton','Impact',sans-serif;font-size:${nameSize}px;letter-spacing:0.05em;${maxNameW ? `max-width:${maxNameW}px;` : ''}white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${isMe ? '★ ' : ''}${name}
              </td>
              <td style="text-align:center;padding:${cellPadStat};color:#fff;font-weight:700;">${p.kills || 0}</td>
              <td style="text-align:center;padding:${cellPadStat};color:#aaa;">${p.deaths || 0}</td>
              <td style="text-align:center;padding:${cellPadStat};color:${G};font-size:${M ? 9 : 11}px;">${kd}</td>
            </tr>`;
          }).join('');
      return `
        <div style="flex:1;min-width:${minWidth}px;background:rgba(31,31,37,0.6);border:1px solid ${BORDER};border-top:3px solid ${teamColor};">
          <div style="padding:${headerPad};display:flex;justify-content:space-between;align-items:center;background:rgba(0,0,0,0.3);">
            <div>
              <div style="font-size:${teamLabelSize}px;color:${teamColor};letter-spacing:0.3em;opacity:0.7;">TEAM</div>
              <div style="font-family:'Anton','Impact',sans-serif;font-size:${teamNameSize}px;letter-spacing:0.1em;color:${teamColor};line-height:1;">${teamName}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:${scoreLabelSize}px;color:${teamColor};letter-spacing:0.3em;opacity:0.7;">SCORE</div>
              <div style="font-family:'Anton','Impact',sans-serif;font-size:${scoreNumSize}px;color:${teamColor};line-height:1;">${score}</div>
            </div>
          </div>
          <table style="width:100%;border-collapse:collapse;font-family:${MONO};font-size:${tableSize}px;">
            <thead>
              <tr style="border-bottom:1px solid ${teamColor};">
                <th style="text-align:left;padding:${cellPad};font-size:${colHeadSize}px;color:${G};letter-spacing:0.15em;font-weight:700;">${t('operative')}</th>
                <th style="text-align:center;padding:${cellPadStat};font-size:${colHeadSize}px;color:${G};letter-spacing:0.15em;font-weight:700;">K</th>
                <th style="text-align:center;padding:${cellPadStat};font-size:${colHeadSize}px;color:${G};letter-spacing:0.15em;font-weight:700;">D</th>
                <th style="text-align:center;padding:${cellPadStat};font-size:${colHeadSize}px;color:${G};letter-spacing:0.15em;font-weight:700;">K/D</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    };

    const M = isMobile;
    const closeBtn = M
      ? `<div id="sb-close" style="position:absolute;top:6px;right:8px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:22px;cursor:pointer;background:rgba(255,87,26,0.15);border:1px solid rgba(255,87,26,0.5);border-radius:4px;-webkit-tap-highlight-color:transparent;">✕</div>`
      : '';

    this.scoreboard.innerHTML = `
      <div style="position:relative;">
      ${closeBtn}
      <div style="text-align:center;margin-bottom:${M ? 10 : 20}px;">
        ${M ? '' : `<div style="font-size:10px;color:${G};letter-spacing:0.4em;opacity:0.8;display:inline-flex;align-items:center;gap:8px;justify-content:center;width:100%;">${icon('swords', 14, G)} ${t('tacticalOverview')} ${icon('swords', 14, G)}</div>`}
        <div style="font-family:'Anton','Impact',sans-serif;font-size:${M ? 18 : 32}px;letter-spacing:0.15em;color:#fff;margin-top:4px;">${t('scoreboard')}</div>
        <div style="display:flex;align-items:center;justify-content:center;gap:${M ? 14 : 24}px;margin-top:${M ? 8 : 14}px;padding:${M ? '6px 14px' : '10px 24px'};background:rgba(0,0,0,0.3);border:1px solid ${BORDER};border-radius:2px;">
          <div style="text-align:right;">
            <span style="color:${B};font-size:${M ? 8 : 10}px;letter-spacing:0.2em;">${t('blue')}</span>
            <span style="font-family:'Anton','Impact',sans-serif;font-size:${M ? 22 : 32}px;color:${B};margin-left:6px;">${blueScore}</span>
          </div>
          <div style="font-size:${M ? 11 : 14}px;color:rgba(255,255,255,0.3);">VS</div>
          <div style="text-align:left;">
            <span style="font-family:'Anton','Impact',sans-serif;font-size:${M ? 22 : 32}px;color:${O};">${redScore}</span>
            <span style="color:${O};font-size:${M ? 8 : 10}px;letter-spacing:0.2em;margin-left:6px;">${t('red')}</span>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:${M ? 6 : 16}px;">
        ${renderTeam(bluePlayers, B, 'BLUE', blueScore)}
        ${renderTeam(redPlayers, O, 'RED', redScore)}
      </div>
      <div style="text-align:center;margin-top:${M ? 8 : 14}px;font-size:9px;color:#555;letter-spacing:0.25em;">[ ${M ? 'TAP TO CLOSE' : 'HOLD TAB'} ]</div>
      </div>
    `;

    // Close button handler (mobile)
    if (M) {
      const closeEl = this.scoreboard.querySelector('#sb-close') as HTMLElement | null;
      if (closeEl) {
        const close = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          this.scoreboardVisible = false;
          this.scoreboard.style.display = 'none';
        };
        closeEl.addEventListener('click', close);
        closeEl.addEventListener('touchend', close, { passive: false });
      }
    }
  }

  update(engine: Engine): void {
    const fps = engine.getFps().toFixed(0);
    const hp = this.network.myHp;
    const ping = this.network.ping;
    const dt = 1 / Math.max(30, engine.getFps());

    // Smoothly lerp displayedHp toward target hp
    // Faster for damage (drop), slower for heal/regen (rise)
    const hpDelta = hp - this.displayedHp;
    const lerpRate = hpDelta < 0 ? 12 : 5; // dropping faster than rising
    this.displayedHp += hpDelta * Math.min(1, dt * lerpRate);
    if (Math.abs(hpDelta) < 0.5) this.displayedHp = hp;
    const displayHp = Math.round(this.displayedHp);

    this.hpValueEl.textContent = String(displayHp);
    const pct = Math.max(0, Math.min(100, this.displayedHp));
    this.hpBarFillEl.style.width = `${pct}%`;
    // Color code HP
    if (displayHp > 60) {
      this.hpBarFillEl.style.background = G;
      this.hpValueEl.style.color = '#fff';
    } else if (displayHp > 30) {
      this.hpBarFillEl.style.background = '#ffd166';
      this.hpValueEl.style.color = '#ffd166';
    } else {
      this.hpBarFillEl.style.background = O;
      this.hpValueEl.style.color = O;
    }

    // Low HP vignette pulse
    if (this.damageVignette) {
      if (hp > 0 && hp < 30) {
        const intensity = (30 - hp) / 30; // 0..1
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 200);
        const alpha = (0.25 + intensity * 0.45) * pulse;
        this.damageVignette.style.boxShadow = `inset 0 0 140px rgba(255,87,26,${alpha.toFixed(2)})`;
      } else if (this.damageVignette.style.boxShadow.includes('rgba(255,87,26')) {
        // Only override if currently in low-HP mode (not active damage)
        if (Date.now() - this.lastDamageVignetteAt > 600) {
          this.damageVignette.style.boxShadow = 'inset 0 0 100px rgba(255,87,26,0)';
        }
      }
    }

    this.fpsValueEl.textContent = String(fps);

    // Armor
    const armor = this.network.myArmor;
    this.armorValueEl.textContent = String(armor);
    this.armorFillEl.style.width = `${Math.max(0, Math.min(100, armor))}%`;
    this.armorValueEl.style.opacity = armor > 0 ? '1' : '0.3';
    // Strong smoothing - low-pass filter to hide jitter from packet queue
    this.smoothedPing = this.smoothedPing * 0.95 + ping * 0.05;
    const displayPing = Math.round(this.smoothedPing);
    this.pingValueEl.textContent = `${displayPing}MS`;
    this.pingValueEl.style.color = displayPing < 80 ? G : displayPing < 150 ? '#ffd166' : O;

    // Ammo with smooth count
    if (this.shooting) {
      const ammo = this.shooting.getAmmo();
      const max = this.shooting.getMagazineSize();
      const reloading = this.shooting.isReloading();
      this.ammoMaxEl.textContent = String(max);

      // Smooth lerp on ammo (only meaningful for reload jump from 0 to max)
      const ammoDelta = ammo - this.displayedAmmo;
      this.displayedAmmo += ammoDelta * Math.min(1, dt * 8);
      if (Math.abs(ammoDelta) < 0.5) this.displayedAmmo = ammo;
      const dispAmmo = Math.round(this.displayedAmmo);

      if (reloading) {
        this.ammoEl.textContent = '...';
        this.ammoEl.style.color = O;
        this.weaponNameEl.textContent = 'RELOADING';
      } else {
        this.ammoEl.textContent = String(dispAmmo);
        this.ammoEl.style.color = ammo === 0 ? O : ammo < max * 0.3 ? '#ffd166' : '#fff';
        this.weaponNameEl.textContent = 'AK-47';
      }

      // Reload ring around crosshair
      const ring = document.getElementById('reload-ring');
      const ringFg = document.getElementById('reload-ring-fg') as SVGCircleElement | null;
      if (ring && ringFg) {
        if (reloading) {
          ring.style.opacity = '1';
          const progress = this.shooting.getReloadProgress();
          const R = 22;
          const C = 2 * Math.PI * R;
          ringFg.setAttribute('stroke-dashoffset', String(C * (1 - progress)));
        } else {
          ring.style.opacity = '0';
        }
      }
      const ticks = this.ammoBarEl.querySelectorAll('[data-ammo-tick]');
      const filled = Math.ceil((dispAmmo / max) * 10);
      ticks.forEach((tick, i) => {
        (tick as HTMLElement).style.opacity = i < filled ? '1' : '0.2';
      });
    }

    this.prevHp = hp;
    this.renderScoreboard();

    // Update death overlay countdown
    if (this.deathOverlay.style.display === 'flex' && this.deathRespawnAt > 0) {
      this.updateDeathOverlay();
    }
  }
}
