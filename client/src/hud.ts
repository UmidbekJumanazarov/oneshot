import { Engine, UniversalCamera } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { playHit, uiClick } from './audio.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { isMobile } from './touch.js';
import { buildHudGui, type HudGuiHandles } from './hud_gui.js';
import { Rectangle as GuiRectangle, TextBlock as GuiTextBlock, StackPanel as GuiStackPanel, Control as GuiControl } from '@babylonjs/gui';
import { WEAPONS, getTeamWeapon } from 'shared';
import { cameraSettings } from './camera.js';

// Color palette (from old hitshot tactical HUD)
const G = '#c3f400';   // primary green accent
const O = '#ff571a';   // orange (red team)
const B = '#00bcd4';   // cyan (blue team)
const GLASS = 'rgba(19,19,24,0.75)';
const BORDER = 'rgba(255,255,255,0.1)';
const MONO = "'JetBrains Mono', 'Consolas', monospace";

export class HUD {
  private gui: HudGuiHandles | null = null;
  private damageVignette!: HTMLElement;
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
  // Last rendered values - skip GUI writes when unchanged (avoids GUI dirty thrash)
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
  public shooting: { getAmmo(): number; getMagazineSize(): number; isReloading(): boolean; getReloadProgress(): number } | null = null;

  // 3D HUD context (scene + camera) - set externally so HUD can spawn GUI controls
  // attached to world positions for damage numbers / hit-bone labels.
  private scene: any = null;
  setScene(scene: any) {
    this.scene = scene;
    if (!this.gui && scene) {
      this.gui = buildHudGui(scene, isMobile);
      this.buildCrosshair();
      // Mobile: tap top score bar to toggle scoreboard
      if (isMobile) {
        let autoHideTimer: number | null = null;
        this.gui.scoreBar.isPointerBlocker = true;
        this.gui.scoreBar.onPointerUpObservable.add(() => {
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
        });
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
        @media (max-width: 900px) and (orientation: landscape),
               (max-width: 700px),
               (pointer: coarse) and (max-width: 1280px),
               (orientation: landscape) and (max-height: 500px) {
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
    if (!this.gui) return;
    const crosshair = this.gui.crosshair;
    crosshair.clearControls();
    const style = (window.localStorage.getItem('crosshair_style') || 'plus') as 'plus' | 'dot' | 'cross' | 'circle' | 'none';
    if (style === 'none') return;
    const barColor = cameraSettings.crosshairColor || G;
    const addBar = (left: number, top: number, w: number, h: number) => {
      const r = new GuiRectangle();
      r.width = `${w}px`;
      r.height = `${h}px`;
      r.background = barColor;
      r.thickness = 0;
      r.shadowColor = 'rgba(0,0,0,0.8)';
      r.shadowBlur = 3;
      r.left = `${left}px`;
      r.top = `${top}px`;
      r.horizontalAlignment = 2;
      r.verticalAlignment = 2;
      crosshair.addControl(r);
    };
    if (style === 'plus') {
      // Smaller, tighter plus — more like CS standard crosshair
      const t = 1.5, l = 5, gap = 3;
      addBar(0, -gap - l / 2 - l / 2, t, l); // top
      addBar(0, gap + l / 2, t, l);          // bottom
      addBar(-gap - l / 2 - l / 2, 0, l, t); // left
      addBar(gap + l / 2, 0, l, t);          // right
    } else if (style === 'cross') {
      const t = 2, l = 10;
      addBar(0, 0, t, l * 2);
      addBar(0, 0, l * 2, t);
    } else if (style === 'circle') {
      const r = new GuiRectangle();
      r.width = '12px';
      r.height = '12px';
      r.thickness = 2;
      r.color = barColor;
      r.cornerRadius = 6;
      r.background = '';
      r.shadowColor = 'rgba(0,0,0,0.8)';
      r.shadowBlur = 3;
      r.horizontalAlignment = 2;
      r.verticalAlignment = 2;
      crosshair.addControl(r);
    } else {
      // dot
      const r = new GuiRectangle();
      r.width = '3px';
      r.height = '3px';
      r.cornerRadius = 1.5;
      r.background = barColor;
      r.thickness = 0;
      r.shadowColor = barColor;
      r.shadowBlur = 6;
      r.horizontalAlignment = 2;
      r.verticalAlignment = 2;
      crosshair.addControl(r);
    }
  }

  rebuildCrosshair(): void {
    this.buildCrosshair();
  }

  private glassTagStyle(): string {
    return `background:${GLASS};backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid ${BORDER};padding:4px 10px;display:flex;align-items:center;gap:6px;font-family:${MONO};`;
  }

  private deathEl: HTMLElement | null = null;

  showDeath(killerName: string): void {
    this.deathRespawnAt = Date.now() + 3000;
    if (!this.deathEl) {
      const el = document.createElement('div');
      el.id = 'death-banner';
      el.style.cssText = `position:fixed;top:30%;left:50%;transform:translateX(-50%);z-index:80;pointer-events:none;text-align:center;font-family:'JetBrains Mono',monospace;`;
      el.innerHTML = `
        <div style="font-family:'Anton',sans-serif;font-size:42px;color:#ff571a;text-shadow:0 0 20px rgba(255,87,26,0.5);letter-spacing:0.1em;">${t('youDied')}</div>
        <div id="death-killer" style="font-size:12px;color:#c4c9ac;margin-top:6px;"></div>
        <div id="death-timer" style="font-family:'Anton',sans-serif;font-size:24px;color:#fff;margin-top:10px;"></div>
      `;
      document.body.appendChild(el);
      this.deathEl = el;
    }
    this.deathEl.style.display = 'block';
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
    if (!this.gui) return;
    // Hide touch controls during round end
    document.querySelectorAll<HTMLElement>('#touch-fire,#touch-jump,#touch-reload,#touch-crouch,#touch-joystick,#mobile-menu-btn').forEach(el => el.style.display = 'none');
    const winnerColor = winnerTeam === 0 ? B : O;
    const winnerName = winnerTeam === 0 ? t('blue').toUpperCase() : t('red').toUpperCase();

    this.gui.roundEndLabel.text = t('roundComplete').toUpperCase();
    this.gui.roundEndLabel.color = winnerColor;
    this.gui.roundEndTitle.text = winnerName;
    this.gui.roundEndTitle.color = winnerColor;
    this.gui.roundEndTitle.shadowColor = winnerColor;
    this.gui.roundEndSubtitle.text = t('teamWins').toUpperCase();
    this.gui.roundEndFooter.text = t('newRoundIn').toUpperCase();

    // Populate top players rows
    const panel = this.gui.roundEndRows;
    while (panel.children.length > 0) {
      panel.removeControl(panel.children[0]);
    }
    const myId = this.network.myId;
    (topPlayers || []).slice(0, 5).forEach((p, i) => {
      const isMvp = p.id === mvpId;
      const isMe = p.id === myId;
      const teamColor = p.team === 0 ? B : O;
      const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills.toFixed(2);

      const row = new GuiRectangle();
      row.height = isMobile ? '34px' : '40px';
      row.width = '100%';
      row.background = isMvp ? 'rgba(195,244,0,0.10)' : 'rgba(19,19,24,0.5)';
      row.color = isMvp ? G : 'rgba(255,255,255,0.06)';
      row.thickness = 1;
      row.cornerRadius = 4;
      panel.addControl(row);

      // Team color accent
      const teamAccent = new GuiRectangle();
      teamAccent.width = '3px';
      teamAccent.height = '70%';
      teamAccent.background = teamColor;
      teamAccent.thickness = 0;
      teamAccent.horizontalAlignment = 0;
      row.addControl(teamAccent);

      // Rank/MVP star
      const rankTxt = new GuiTextBlock();
      rankTxt.text = isMvp ? '★' : `#${i + 1}`;
      rankTxt.fontSize = isMobile ? 14 : 18;
      rankTxt.color = isMvp ? G : '#666';
      rankTxt.fontFamily = "'Anton', Impact, sans-serif";
      rankTxt.width = '32px';
      rankTxt.height = '100%';
      rankTxt.left = '8px';
      rankTxt.horizontalAlignment = 0;
      row.addControl(rankTxt);

      // Name + MVP tag
      const nameTxt = new GuiTextBlock();
      const nameStr = (isMe ? '★ ' : '') + p.username + (isMvp ? '  MVP' : '');
      nameTxt.text = nameStr.length > 22 ? nameStr.slice(0, 22) + '…' : nameStr;
      nameTxt.fontSize = isMobile ? 13 : 16;
      nameTxt.color = teamColor;
      nameTxt.fontFamily = "'Anton', Impact, sans-serif";
      nameTxt.width = isMobile ? '180px' : '260px';
      nameTxt.height = '100%';
      nameTxt.left = '46px';
      nameTxt.horizontalAlignment = 0;
      nameTxt.textHorizontalAlignment = 0;
      row.addControl(nameTxt);

      // K
      const kTxt = new GuiTextBlock();
      kTxt.text = `K ${p.kills}`;
      kTxt.fontSize = isMobile ? 12 : 14;
      kTxt.color = '#fff';
      kTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
      kTxt.fontWeight = '700';
      kTxt.width = '52px';
      kTxt.height = '100%';
      kTxt.left = isMobile ? '-110px' : '-140px';
      kTxt.horizontalAlignment = 1;
      kTxt.textHorizontalAlignment = 0;
      row.addControl(kTxt);
      // D
      const dTxt = new GuiTextBlock();
      dTxt.text = `D ${p.deaths}`;
      dTxt.fontSize = isMobile ? 12 : 14;
      dTxt.color = '#aaa';
      dTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
      dTxt.width = '52px';
      dTxt.height = '100%';
      dTxt.left = isMobile ? '-58px' : '-82px';
      dTxt.horizontalAlignment = 1;
      dTxt.textHorizontalAlignment = 0;
      row.addControl(dTxt);
      // K/D
      const kdTxt = new GuiTextBlock();
      kdTxt.text = kd;
      kdTxt.fontSize = isMobile ? 12 : 14;
      kdTxt.color = G;
      kdTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
      kdTxt.fontWeight = '700';
      kdTxt.width = '50px';
      kdTxt.height = '100%';
      kdTxt.left = '-12px';
      kdTxt.horizontalAlignment = 1;
      kdTxt.textHorizontalAlignment = 1;
      row.addControl(kdTxt);
    });

    this.gui.roundEndRoot.alpha = 1;
    this.gui.roundEndRoot.isVisible = true;

    // Count-up animation
    const guiBlue = this.gui.roundEndBlueScore;
    const guiRed = this.gui.roundEndRedScore;
    const duration = 1200;
    const startTime = performance.now();
    const tick = () => {
      const tt = Math.min(1, (performance.now() - startTime) / duration);
      const eased = 1 - Math.pow(1 - tt, 3);
      guiBlue.text = String(Math.round(blue * eased));
      guiRed.text = String(Math.round(red * eased));
      if (tt < 1 && this.gui?.roundEndRoot.isVisible) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  hideRoundEnd(): void {
    if (!this.gui) return;
    this.gui.roundEndRoot.alpha = 0;
    this.gui.roundEndRoot.isVisible = false;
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
    if (this.gui) {
      this.gui.hitMarker.alpha = 1;
    }
    clearTimeout(this.hitTimeout);
    this.hitTimeout = window.setTimeout(() => {
      if (this.gui) this.gui.hitMarker.alpha = 0;
    }, 200);
  }

  showDamageIndicator(fromX: number, fromZ: number): void {
    if (!this.camera) return;
    const dx = fromX - this.camera.position.x;
    const dz = fromZ - this.camera.position.z;
    const attackAngle = Math.atan2(dx, dz);
    const cameraAngle = this.camera.rotation.y;
    const relAngle = attackAngle - cameraAngle;
    if (this.gui) {
      this.gui.dmgIndicator.rotation = relAngle;
      this.gui.dmgIndicator.alpha = 1;
    }
    // Damage vignette via 4 edge rectangles
    this.setVignette(0.6);
    this.lastDamageVignetteAt = Date.now();
    clearTimeout(this.dmgTimeout);
    this.dmgTimeout = window.setTimeout(() => {
      if (this.gui) this.gui.dmgIndicator.alpha = 0;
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

  addKill(killerId: string, victimId: string, isHeadshot: boolean = false): void {
    if (!this.gui) return;
    const myId = this.network.myId;
    const isMyKill = killerId === myId;
    const isMyDeath = victimId === myId;
    const involvesMe = isMyKill || isMyDeath;

    // Resolve names (truncate so long Uzbek names don't break layout).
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

    // Team colours for name tinting.
    const killerTeam = this.network.players.get(killerId)?.team;
    const victimTeam = this.network.players.get(victimId)?.team;
    const teamColour = (t: number | undefined) =>
      t === 0 ? '#3a8eff' /* blue */ :
      t === 1 ? '#ff571a' /* red */ :
                '#aab';
    const killerColour = isMyKill ? G : teamColour(killerTeam);
    const victimColour = isMyDeath ? G : teamColour(victimTeam);

    // Sizes — mobile fits inside the 200 px panel; desktop fits in 280 px.
    const fontSize = isMobile ? 10 : 12;
    const rowH = isMobile ? 22 : 26;
    const padH = isMobile ? 6 : 10;

    // Outer row: hugs the right edge of the panel, dynamically wide.
    const row = new GuiRectangle();
    row.height = `${rowH}px`;
    row.background = isHeadshot
      ? 'rgba(60,12,8,0.92)'      // dark red bg for headshots
      : 'rgba(15,15,20,0.85)';
    row.thickness = 1;
    row.color = involvesMe ? G
      : isHeadshot ? 'rgba(255,87,26,0.5)'
      : 'rgba(255,255,255,0.10)';
    row.cornerRadius = 4;
    row.horizontalAlignment = GuiControl.HORIZONTAL_ALIGNMENT_RIGHT;
    row.adaptWidthToChildren = true;
    row.isPointerBlocker = false;

    // Inner horizontal stack: [killer]  [✕|☠]  [victim]  [HS?]
    const stack = new GuiStackPanel();
    stack.isVertical = false;
    stack.spacing = isMobile ? 5 : 7;
    stack.height = `${rowH}px`;
    stack.adaptWidthToChildren = true;
    stack.paddingLeft = `${padH}px`;
    stack.paddingRight = `${padH}px`;
    row.addControl(stack);

    const mkText = (text: string, color: string, opts: Partial<{ size: number; bold: boolean }> = {}) => {
      const t = new GuiTextBlock();
      t.text = text;
      t.color = color;
      t.fontSize = opts.size ?? fontSize;
      t.fontFamily = "'JetBrains Mono', Consolas, monospace";
      t.fontWeight = opts.bold === false ? '400' : '700';
      t.resizeToFit = true;
      t.height = `${rowH}px`;
      return t;
    };

    stack.addControl(mkText(killer, killerColour));

    // Separator: skull for headshots, crosshair X otherwise.
    const sep = mkText(isHeadshot ? '☠' : '✕',
      isHeadshot ? '#ff571a' : '#888',
      { size: isHeadshot ? fontSize + 4 : fontSize + 1 });
    stack.addControl(sep);

    stack.addControl(mkText(victim, victimColour));

    if (isHeadshot) {
      // Small badge after victim name.
      const badge = mkText('HS', '#ff571a', { size: fontSize - 2 });
      badge.fontStyle = '';
      stack.addControl(badge);
    }

    this.gui.killFeedPanel.addControl(row);

    // Trim to last 5 entries.
    while (this.gui.killFeedPanel.children.length > 5) {
      const oldest = this.gui.killFeedPanel.children[0];
      this.gui.killFeedPanel.removeControl(oldest);
    }
    setTimeout(() => {
      if (this.gui) this.gui.killFeedPanel.removeControl(row);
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

  private scoreboardEl: HTMLElement | null = null;

  private buildScoreboardDOM(): void {
    const el = document.createElement('div');
    el.id = 'scoreboard-overlay';
    el.style.cssText = `
      position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;
      background:rgba(8,10,14,0.42);
      backdrop-filter:blur(14px) saturate(140%);
      -webkit-backdrop-filter:blur(14px) saturate(140%);
      font-family:'JetBrains Mono',monospace;color:#e4e1e9;
    `;
    el.innerHTML = `
      <div style="
        width:100%;
        max-width:${isMobile ? 760 : 1040}px;
        padding:${isMobile ? '22px 24px' : '28px 32px'};
        background:linear-gradient(180deg,rgba(15,18,24,0.78) 0%,rgba(10,12,16,0.72) 100%);
        border:1px solid rgba(195,244,0,0.18);
        border-radius:10px;
        box-shadow:0 24px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04) inset;
        position:relative;
      ">
        <!-- Top accent line -->
        <div style="position:absolute;top:0;left:18px;right:18px;height:2px;background:linear-gradient(90deg,transparent,#c3f400,transparent);"></div>

        <div id="sb-top" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:${isMobile ? 14 : 20}px;">
          <span id="sb-blue-score" style="font-family:'Anton',sans-serif;font-size:${isMobile ? 42 : 56}px;color:#00bcd4;text-shadow:0 0 18px rgba(0,188,212,0.45);">0</span>
          <span id="sb-timer" style="font-size:${isMobile ? 12 : 14}px;color:#aab;letter-spacing:0.3em;font-weight:700;">${t('scoreboard')}</span>
          <span id="sb-red-score" style="font-family:'Anton',sans-serif;font-size:${isMobile ? 42 : 56}px;color:#ff571a;text-shadow:0 0 18px rgba(255,87,26,0.45);">0</span>
        </div>

        <div id="sb-blue-section" style="background:rgba(0,188,212,0.04);border:1px solid rgba(0,188,212,0.18);border-radius:6px;overflow:hidden;">
          <div style="background:linear-gradient(90deg,rgba(0,188,212,0.18),rgba(0,188,212,0.02));padding:${isMobile ? '8px 14px' : '10px 18px'};font-size:${isMobile ? 10 : 12}px;color:#00bcd4;font-weight:700;letter-spacing:0.25em;">${t('blueTeam')}</div>
          <div style="display:flex;padding:${isMobile ? '4px 14px' : '6px 18px'};font-size:${isMobile ? 9 : 11}px;color:#555;font-weight:700;letter-spacing:0.18em;">
            <span style="flex:1;">${t('player')}</span><span style="width:${isMobile ? 40 : 56}px;text-align:center;">K</span><span style="width:${isMobile ? 40 : 56}px;text-align:center;">D</span><span style="width:${isMobile ? 50 : 70}px;text-align:center;">PING</span>
          </div>
          <div id="sb-blue-rows"></div>
        </div>
        <div style="height:${isMobile ? 10 : 14}px;"></div>
        <div id="sb-red-section" style="background:rgba(255,87,26,0.04);border:1px solid rgba(255,87,26,0.18);border-radius:6px;overflow:hidden;">
          <div style="background:linear-gradient(90deg,rgba(255,87,26,0.18),rgba(255,87,26,0.02));padding:${isMobile ? '8px 14px' : '10px 18px'};font-size:${isMobile ? 10 : 12}px;color:#ff571a;font-weight:700;letter-spacing:0.25em;">${t('redTeam')}</div>
          <div style="display:flex;padding:${isMobile ? '4px 14px' : '6px 18px'};font-size:${isMobile ? 9 : 11}px;color:#555;font-weight:700;letter-spacing:0.18em;">
            <span style="flex:1;">${t('player')}</span><span style="width:${isMobile ? 40 : 56}px;text-align:center;">K</span><span style="width:${isMobile ? 40 : 56}px;text-align:center;">D</span><span style="width:${isMobile ? 50 : 70}px;text-align:center;">PING</span>
          </div>
          <div id="sb-red-rows"></div>
        </div>
        <div style="text-align:center;margin-top:${isMobile ? 16 : 22}px;">
          <button id="sb-close-btn" style="background:rgba(255,87,26,0.12);border:1px solid rgba(255,87,26,0.45);color:#ff571a;padding:${isMobile ? '9px 28px' : '11px 38px'};font-family:'JetBrains Mono',monospace;font-size:${isMobile ? 11 : 13}px;font-weight:700;letter-spacing:0.18em;cursor:pointer;border-radius:5px;transition:all 0.15s;">${t('closeText')}</button>
        </div>
      </div>
    `;
    document.body.appendChild(el);
    el.querySelector('#sb-close-btn')!.addEventListener('click', () => this.hideScoreboard());
    el.addEventListener('click', (e) => { if (e.target === el) this.hideScoreboard(); });
    this.scoreboardEl = el;
  }

  private pauseEl: HTMLElement | null = null;

  showPause(onContinue: () => void, onSettings: () => void, onLeave: () => void, onChooseTeam?: () => void): void {
    if (!this.pauseEl) {
      const el = document.createElement('div');
      el.id = 'pause-overlay';
      el.style.cssText = `
        position:fixed;inset:0;z-index:150;display:flex;align-items:center;justify-content:center;
        background:rgba(0,0,0,0.75);font-family:'JetBrains Mono',monospace;
      `;
      el.innerHTML = `
        <div style="text-align:center;width:320px;">
          <div style="font-size:10px;color:#c3f400;letter-spacing:0.4em;margin-bottom:6px;">— ${t('gamePaused')} —</div>
          <div style="font-family:'Anton',sans-serif;font-size:48px;color:#fff;letter-spacing:0.1em;margin-bottom:24px;">${t('paused')}</div>
          <button id="pause-continue" style="width:100%;padding:14px;margin-bottom:10px;background:#c3f400;border:none;border-radius:4px;font-family:'Anton',sans-serif;font-size:16px;letter-spacing:0.1em;color:#161e00;cursor:pointer;">▶  ${t('continue')}</button>
          <button id="pause-team" style="width:100%;padding:12px;margin-bottom:10px;background:transparent;border:1px solid rgba(195,244,0,0.4);border-radius:4px;font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:700;letter-spacing:0.15em;color:#c3f400;cursor:pointer;">${t('chooseTeam')}</button>
          <button id="pause-settings" style="width:100%;padding:12px;margin-bottom:10px;background:transparent;border:1px solid rgba(255,255,255,0.15);border-radius:4px;font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:700;letter-spacing:0.15em;color:#fff;cursor:pointer;">${t('settings')}</button>
          <button id="pause-leave" style="width:100%;padding:12px;background:transparent;border:1px solid rgba(255,87,26,0.5);border-radius:4px;font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:700;letter-spacing:0.15em;color:#ff571a;cursor:pointer;">${t('leaveRoom')}</button>
          <div style="margin-top:14px;font-size:9px;color:#555;letter-spacing:0.2em;">${t('escClose')}</div>
        </div>
      `;
      document.body.appendChild(el);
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
        ping: this.network.ping, username: this.network.username || 'You',
      } as any);
    }

    let blueScore = 0, redScore = 0;
    for (const p of players) {
      if (p.team === 0) blueScore += p.kills || 0;
      else redScore += p.kills || 0;
    }

    // Update top HUD score bar (GUI)
    if (this.gui) {
      if (this._lastBlueScore !== blueScore) { this.gui.blueScoreText.text = String(blueScore); this._lastBlueScore = blueScore; }
      if (this._lastRedScore !== redScore) { this.gui.redScoreText.text = String(redScore); this._lastRedScore = redScore; }
      let timerStr = '--:--';
      let timerCol = G;
      if (this.network.roundEndsAt > 0) {
        const remaining = Math.max(0, this.network.roundEndsAt - Date.now());
        const m = Math.floor(remaining / 60000);
        const s = Math.floor((remaining % 60000) / 1000);
        timerStr = `${m}:${s.toString().padStart(2, '0')}`;
        timerCol = remaining < 30000 ? O : G;
      }
      if (this._lastTimer !== timerStr) {
        this.gui.totalScoreText.text = timerStr;
        this.gui.totalScoreText.color = timerCol;
        this._lastTimer = timerStr;
      }
    }

    if (!this.scoreboardVisible || !this.scoreboardEl) return;

    // Hash to skip DOM rebuild when nothing changed
    const hash = `${blueScore}|${redScore}|` + players.map(p => `${p.id}:${p.kills || 0}:${p.deaths || 0}:${p.team}:${p.username || ''}`).join(',');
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
        timerEl.textContent = 'SCOREBOARD';
      }
    }

    const bluePlayers = players.filter(p => p.team === 0).sort((a, b) => (b.kills || 0) - (a.kills || 0));
    const redPlayers = players.filter(p => p.team === 1).sort((a, b) => (b.kills || 0) - (a.kills || 0));

    const renderRows = (container: HTMLElement, team: any[], color: string) => {
      container.innerHTML = team.map((p, i) => {
        const isMe = p.id === myId;
        const name = p.username || `Player ${p.id}`;
        return `<div style="display:flex;align-items:center;padding:${isMobile ? '6px 14px' : '9px 18px'};background:${isMe ? 'rgba(195,244,0,0.08)' : (i % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'transparent')};border-left:${isMe ? '3px solid #c3f400' : '3px solid transparent'};">
          <span style="flex:1;font-size:${isMobile ? 13 : 16}px;color:${isMe ? '#c3f400' : color};font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${isMe ? '► ' : ''}${name}</span>
          <span style="width:${isMobile ? 40 : 56}px;text-align:center;font-size:${isMobile ? 13 : 16}px;color:#fff;font-weight:700;">${p.kills || 0}</span>
          <span style="width:${isMobile ? 40 : 56}px;text-align:center;font-size:${isMobile ? 13 : 16}px;color:#888;">${p.deaths || 0}</span>
          <span style="width:${isMobile ? 50 : 70}px;text-align:center;font-size:${isMobile ? 11 : 13}px;color:#555;">${p.ping || 0}</span>
        </div>`;
      }).join('') || '<div style="padding:12px 14px;color:#444;font-size:11px;">— NO PLAYERS —</div>';
    };

    const blueRows = this.scoreboardEl.querySelector('#sb-blue-rows') as HTMLElement;
    const redRows = this.scoreboardEl.querySelector('#sb-red-rows') as HTMLElement;
    if (blueRows) renderRows(blueRows, bluePlayers, '#00bcd4');
    if (redRows) renderRows(redRows, redPlayers, '#ff571a');
  }

  update(engine: Engine): void {
    // Spectator UI: hide all combat HUD elements, show 'press M' indicator
    const isSpec = this.network.myTeam === -1;
    if (this.gui) {
      // Hide combat HUD chrome (HP/armor block, ammo block, weapon name,
      // crosshair, reload ring) when spectating. Kill-feed + scoreboard
      // stay visible so the spectator can still follow the match.
      const visibleForCombat = !isSpec;
      this.gui.hpWrap.isVisible = visibleForCombat;
      this.gui.ammoWrap.isVisible = visibleForCombat;
      this.gui.weaponNameText.isVisible = visibleForCombat;
      this.gui.crosshair.isVisible = visibleForCombat;
      this.gui.reloadRing.isVisible = visibleForCombat;
      this.gui.hpText.isVisible = visibleForCombat;
      this.gui.armorText.isVisible = visibleForCombat;
      this.gui.hpBarFill.isVisible = visibleForCombat;
      this.gui.armorBarFill.isVisible = visibleForCombat;
      this.gui.ammoText.isVisible = visibleForCombat;
      this.gui.weaponIcon.isVisible = visibleForCombat;
      for (const tick of this.gui.ammoTicks) tick.isVisible = visibleForCombat;
    }
    this.updateSpectatorBanner(isSpec);

    // FPS / ping always update (useful in spec mode too)
    const fps = engine.getFps().toFixed(0);
    const ping = this.network.ping;
    if (this.gui) {
      if (this._lastFps !== fps) { this.gui.fpsText.text = String(fps); this._lastFps = fps; }
      this.smoothedPing = this.smoothedPing * 0.95 + ping * 0.05;
      const displayPing = Math.round(this.smoothedPing);
      if (this._lastPing !== displayPing) {
        this.gui.pingText.text = `${displayPing} ms`;
        this.gui.pingText.color = displayPing < 80 ? G : displayPing < 150 ? '#ffd166' : O;
        this._lastPing = displayPing;
      }
    }

    // Score-bar + timer + scoreboard always update (spectators need them too)
    this.renderScoreboard();

    // Spectator: skip HP/armor/ammo/score-related updates
    if (isSpec) return;

    const hp = this.network.myHp;
    const dt = 1 / Math.max(30, engine.getFps());

    // Smoothly lerp displayedHp toward target hp
    // Faster for damage (drop), slower for heal/regen (rise)
    const hpDelta = hp - this.displayedHp;
    const lerpRate = hpDelta < 0 ? 12 : 5; // dropping faster than rising
    this.displayedHp += hpDelta * Math.min(1, dt * lerpRate);
    if (Math.abs(hpDelta) < 0.5) this.displayedHp = hp;
    const displayHp = Math.round(this.displayedHp);

    if (this.gui) {
      if (this._lastHpText !== displayHp) {
        this.gui.hpText.text = String(displayHp);
        this._lastHpText = displayHp;
      }
      const pct = Math.max(0, Math.min(100, this.displayedHp));
      // Bar widths now match the new column accent sizes (colW - inset).
      const colW = isMobile ? 78 : 100;
      const inset = isMobile ? 14 : 18;
      const fullW = colW - inset;
      const wpx = Math.round(fullW * pct / 100);
      if (this._lastHpW !== wpx) {
        this.gui.hpBarFill.width = `${wpx}px`;
        this._lastHpW = wpx;
      }
      // Color code HP
      const targetBg = displayHp > 60 ? G : displayHp > 30 ? '#ffd166' : O;
      const targetTxt = displayHp > 60 ? '#fff' : displayHp > 30 ? '#ffd166' : O;
      if (this._lastHpBg !== targetBg) {
        this.gui.hpBarFill.background = targetBg;
        this.gui.hpText.color = targetTxt;
        this._lastHpBg = targetBg;
      }
    }

    // Low HP vignette pulse
    if (this.gui) {
      if (hp > 0 && hp < 30) {
        const intensity = (30 - hp) / 30;
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 200);
        const alpha = (0.25 + intensity * 0.45) * pulse;
        this.setVignette(alpha);
      } else if (Date.now() - this.lastDamageVignetteAt > 600) {
        // Damage flash has expired and HP is healthy
        this.setVignette(0);
      }
    }

    if (this.gui) {
      if (this._lastFps !== fps) { this.gui.fpsText.text = String(fps); this._lastFps = fps; }
    }

    // Armor
    const armor = this.network.myArmor;
    if (this.gui) {
      if (this._lastArmor !== armor) {
        this.gui.armorText.text = String(armor);
        this.gui.armorText.alpha = armor > 0 ? 1 : 0.3;
        this._lastArmor = armor;
      }
      const colW2 = isMobile ? 78 : 100;
      const inset2 = isMobile ? 14 : 18;
      const aWpx = Math.round((colW2 - inset2) * Math.max(0, Math.min(100, armor)) / 100);
      if (this._lastArmorW !== aWpx) {
        this.gui.armorBarFill.width = `${aWpx}px`;
        this._lastArmorW = aWpx;
      }
    }
    // (ping/fps update moved above the spectator early-return so stats
    //  display correctly in spec mode too)

    // Ammo with smooth count
    if (this.shooting && this.gui) {
      const ammo = this.shooting.getAmmo();
      const max = this.shooting.getMagazineSize();
      const reloading = this.shooting.isReloading();
      // (Reserve-ammo "/30" display removed — magazine cap is constant
      // and reserve never depletes, so the text added clutter without
      // any signal value.)

      // Smooth lerp on ammo (only meaningful for reload jump from 0 to max)
      const ammoDelta = ammo - this.displayedAmmo;
      this.displayedAmmo += ammoDelta * Math.min(1, dt * 8);
      if (Math.abs(ammoDelta) < 0.5) this.displayedAmmo = ammo;
      const dispAmmo = Math.round(this.displayedAmmo);

      const reloadingChanged = this._lastAmmoReloading !== reloading;
      const ammoChanged = this._lastAmmo !== dispAmmo;
      // Update weapon name once per team change too (handles late team-assignment)
      const weaponName = WEAPONS[getTeamWeapon(this.network.myTeam ?? 1)].name;
      if (!reloading && this.gui.weaponNameText.text !== weaponName) {
        this.gui.weaponNameText.text = weaponName;
      }
      if (reloadingChanged || ammoChanged) {
        if (reloading) {
          if (reloadingChanged) {
            this.gui.ammoText.text = '...';
            this.gui.ammoText.color = O;
            this.gui.weaponNameText.text = 'RELOADING';
          }
        } else {
          this.gui.ammoText.text = String(dispAmmo);
          this.gui.ammoText.color = ammo === 0 ? O : ammo < max * 0.3 ? '#ffd166' : '#fff';
          if (reloadingChanged) this.gui.weaponNameText.text = WEAPONS[getTeamWeapon(this.network.myTeam ?? 1)].name;
        }
        this._lastAmmo = dispAmmo;
        this._lastAmmoReloading = reloading;
      }

      // Reload ring around crosshair (24 ticks lit by progress)
      if (this.gui) {
        if (reloading) {
          this.gui.reloadRing.alpha = 1;
          const progress = this.shooting.getReloadProgress();
          const total = this.gui.reloadRingTicks.length;
          const filledTicks = Math.floor(progress * total);
          for (let i = 0; i < total; i++) {
            this.gui.reloadRingTicks[i].alpha = i < filledTicks ? 1 : 0.2;
          }
        } else {
          this.gui.reloadRing.alpha = 0;
        }
      }
      const filled = Math.ceil((dispAmmo / max) * 10);
      if (this._lastTickFilled !== filled) {
        for (let i = 0; i < this.gui.ammoTicks.length; i++) {
          this.gui.ammoTicks[i].alpha = i < filled ? 1 : 0.2;
        }
        this._lastTickFilled = filled;
      }
    }

    this.prevHp = hp;
    // (renderScoreboard already called above, before the spec early-return)

    // Update death overlay countdown — gated on the DOM element being
    // visible (Babylon-GUI deathRoot is the legacy variant we no longer
    // render; the active overlay is the DOM #death-banner).
    if (this.deathEl && this.deathEl.style.display !== 'none' && this.deathRespawnAt > 0) {
      this.updateDeathOverlay();
    }
  }

  /**
   * Tear down all HUD DOM elements. Called by main.ts on soft leave-room
   * so a stale pause/death/scoreboard overlay doesn't linger when the
   * player returns to the lobby and joins a new room.
   */
  dispose(): void {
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
