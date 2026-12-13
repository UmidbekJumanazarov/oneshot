import { Scene, UniversalCamera, Vector3, PointLight, Color3, Color4, SceneLoader, TransformNode, MeshBuilder, Mesh, ParticleSystem, Texture, DynamicTexture } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS, getTeamWeapon } from 'shared';
import { playShoot, playReload } from './audio.js';
import { applyWeaponSkin, getTeamSkin, mergeWeaponMeshes } from './weaponSkins.js';
import { PlayerRenderer } from './players.js';
import { ImpactEffects } from './impacts.js';
import { getMapMeshes } from './map.js';

// W() removed - use this.W() class method below

export class ShootingManager {
  private canShoot = true;
  private armsRoot: TransformNode | null = null;
  /** True while the arms+weapon GLBs are being loaded/instantiated.
   *  tick() respects this flag so it doesn't prematurely show armsRoot
   *  during a team switch (which would expose disembodied hands until
   *  the weapon mesh finishes loading). */
  private armsLoading = false;
  private muzzlePoint: TransformNode | null = null;
  private tracerSystem: ParticleSystem | null = null;
  private impacts: ImpactEffects | null = null;
  public touch: { isFiring(): boolean; consumeReload(): boolean } | null = null;

  // AK-47 state
  private isFiring = false;
  private currentSpread = 0;
  private ammo = 30;  // both AK and M4 have 30
  private reloading = false;
  private lastShotTime = 0;
  private armsBaseY = -2.8;
  // View bob (CS 1.6 style head-bob when walking)
  private bobPhase = 0;
  private lastCamX = 0;
  private lastCamZ = 0;
  private bobOffsetX = 0;
  private bobOffsetY = 0;
  private armsBaseZ = 0.60;
  private reloadTimeout: any = null;

  /** Resolves once arms + weapon GLBs are loaded into the scene.
   *  main.ts awaits this so the loading screen stays up until the
   *  weapon mesh is visible — no more "weapon pops in late" bug. */
  public ready: Promise<void>;

  private disposed = false;
  private mouseDownHandler: ((e: MouseEvent) => void) | null = null;
  private mouseUpHandler: ((e: MouseEvent) => void) | null = null;
  private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private skinChangedHandler: (() => void) | null = null;
  private teamObserver: any = null;
  private tickHandler: (() => void) | null = null;

  /** Current weapon config based on team (M4 for blue, AK for red) */
  private W() {
    return WEAPONS[getTeamWeapon(this.network.myTeam ?? 1)];
  }

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.initTracerSystem();
    this.impacts = new ImpactEffects(scene, getMapMeshes, () => this.enemyPositions());
    
    this.mouseDownHandler = (e) => {
      if (this.disposed) return;
      if (e.button === 0 && document.pointerLockElement) this.isFiring = true;
    };
    this.mouseUpHandler = (e) => {
      if (this.disposed) return;
      if (e.button === 0) this.isFiring = false;
    };
    this.keyDownHandler = (e) => {
      if (this.disposed) return;
      if (e.code === 'KeyR' && !this.reloading && this.ammo < this.W().magazineSize) this.startReload();
    };
    this.skinChangedHandler = () => {
      if (this.disposed) return;
      this.reloadArms();
    };

    window.addEventListener('mousedown', this.mouseDownHandler);
    window.addEventListener('mouseup', this.mouseUpHandler);
    window.addEventListener('keydown', this.keyDownHandler);
    window.addEventListener('skin-changed', this.skinChangedHandler);

    this.ready = this.loadArms();

    // Reload arms+weapon when team becomes known (or changes between matches)
    let lastTeam = this.network.myTeam;
    this.teamObserver = this.scene.onBeforeRenderObservable.add(() => {
      if (this.disposed) return;
      if (this.network.myTeam !== lastTeam) {
        lastTeam = this.network.myTeam;
        this.reloadArms();
      }
    });

    this.tickHandler = () => {
      if (this.disposed) return;
      this.tick();
    };
    this.scene.registerBeforeRender(this.tickHandler);
  }

  private async reloadArms(): Promise<void> {
    if (this.disposed) return;
    // Dispose existing arms + weapon and reload with current team's config
    if (this.armsRoot) {
      this.armsRoot.dispose(false, true);
      this.armsRoot = null;
    }
    const old = this.scene.getTransformNodeByName('weaponRoot');
    if (old) old.dispose(false, true);
    await this.loadArms();
  }

  private async loadArms(): Promise<void> {
    this.armsLoading = true;
    try {
      // Load per-team weapon config (positioned in /weapon-editor.html)
      let cfg: any = null;
      try {
        const res = await fetch('/models/weapons-config.json');
        const all = await res.json();
        const teamKey = (this.network.myTeam ?? 1) === 0 ? 'blue' : 'red';
        cfg = all[teamKey];
      } catch (e) {
        console.warn('[shooting] no weapons-config.json, using defaults', e);
      }

    const armsPos = cfg?.armsPosition || [0.4, this.armsBaseY, this.armsBaseZ];
    const armsScale = cfg?.armsScale || 0.89;
    // Update base values so tick()'s smooth-back-to-base uses the team's position
    this.armsBaseY = armsPos[1];
    this.armsBaseZ = armsPos[2];

    const v = (window as any).__gameSessionN || 1;
    const container = await SceneLoader.LoadAssetContainerAsync('/models/', `arms.glb?v=${v}`, this.scene);
    const instance = container.instantiateModelsToScene();

    this.armsRoot = new TransformNode('armsRoot', this.scene);
    this.armsRoot.parent = this.camera;
    this.armsRoot.position = new Vector3(armsPos[0], armsPos[1], armsPos[2]);
    this.armsRoot.scaling.setAll(armsScale);
    // Hide arms until the weapon GLB also finishes loading — otherwise on
    // team switch the player briefly sees disembodied hands before the
    // weapon mesh appears.
    this.armsRoot.setEnabled(false);

    this.muzzlePoint = new TransformNode('muzzle', this.scene);
    this.muzzlePoint.parent = this.camera;
    const mp = cfg?.muzzlePosition || [0.15, -0.15, 1.2];
    this.muzzlePoint.position = new Vector3(mp[0], mp[1], mp[2]);

    for (const node of instance.rootNodes) {
      node.parent = this.armsRoot;
    }

    // FP arms render on top of world (no clipping through walls)
    this.scene.setRenderingAutoClearDepthStencil(1, true, true, false);
    const armMeshes = instance.rootNodes.flatMap(n => n.getChildMeshes());
    for (const mesh of armMeshes) {
      mesh.renderingGroupId = 1;
      if (mesh.material) mesh.material.needDepthPrePass = true;
    }

    // Apply team-specific texture so player's own arms match their team's
    // colors (blue uses cyborgFemaleA.png, red uses skaterFemaleA.png).
    // Without this both teams saw identical default arms.
    const teamIdx = this.network.myTeam ?? 1;
    const v_tex = (window as any).__gameSessionN || 1;
    const armsTexPath = teamIdx === 0
      ? `/models/Textures/cyborgFemaleA.png?v=${v_tex}`
      : `/models/Textures/skaterFemaleA.png?v=${v_tex}`;
    const armsTex = new Texture(armsTexPath, this.scene, false, false);
    armsTex.anisotropicFilteringLevel = 8;
    for (const mesh of armMeshes) {
      const mat = mesh.material as any;
      if (!mat) continue;
      // Skip the gun mesh — it gets the weapon-skin texture, not character one.
      // Heuristic: arm/glove/hand meshes have body-shaped materials with
      // albedo-or-diffuse texture; gun meshes get hidden via hiddenMeshes anyway.
      if ('albedoTexture' in mat) mat.albedoTexture = armsTex;
      else if ('diffuseTexture' in mat) mat.diffuseTexture = armsTex;
    }

    // Hide built-in gun meshes per team config (so external weapon model takes over)
    if (cfg?.hiddenMeshes && cfg.hiddenMeshes.length > 0) {
      const hiddenSet = new Set<string>(cfg.hiddenMeshes);
      for (const m of armMeshes) {
        if (hiddenSet.has(m.name)) m.isVisible = false;
      }
    }

    const idleAg = instance.animationGroups.find(ag => ag.name.toLowerCase().includes('idle'));
    if (idleAg) idleAg.start(true);

    // Load attached weapon model if configured
    if (cfg?.weaponModel) {
      await this.loadWeapon(cfg);
    }
    } finally {
      // ALWAYS clear loading flag, even if anything threw above.
      // tick() can resume gating arms visibility based on team.
      this.armsLoading = false;
      // Reveal the arms now that weapon GLB is in the scene
      if (this.armsRoot && this.network.myTeam !== -1) this.armsRoot.setEnabled(true);
    }
  }

  /** Generate procedural weapon texture by skin name. 5 skins available. */
  private makeWeaponTexture(team: number, skin: string = 'default'): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture(`weaponTex_${skin}`, size, this.scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const teamWarm = team === 1;

    switch (skin) {
      case 'camo': {
        // Multi-layer woodland/urban camo with darker outlines
        const palette = teamWarm
          ? [['#332515','#5a3f25'],['#7a5d3a','#3d2a18'],['#a87a3f','#5d4220']]
          : [['#1f2530','#3a4555'],['#5a6878','#283040'],['#7a8694','#1a1f28']];
        // Base
        ctx.fillStyle = palette[0][1];
        ctx.fillRect(0, 0, size, size);
        // Splotches with outline (digital camo style)
        for (const [light, dark] of palette) {
          for (let i = 0; i < 50; i++) {
            const x = Math.random() * size;
            const y = Math.random() * size;
            const r = 12 + Math.random() * 28;
            ctx.fillStyle = light;
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = dark;
            ctx.beginPath(); ctx.arc(x + 3, y + 3, r * 0.5, 0, Math.PI * 2); ctx.fill();
          }
        }
        // Grain overlay
        for (let i = 0; i < 3000; i++) {
          ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.3})`;
          ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
        }
        break;
      }
      case 'carbon': {
        // Carbon fiber weave + subtle accent stripes
        ctx.fillStyle = '#15161a';
        ctx.fillRect(0, 0, size, size);
        // Weave pattern (alternating squares)
        const cell = 8;
        for (let y = 0; y < size; y += cell) {
          for (let x = 0; x < size; x += cell) {
            const dark = ((x + y) / cell) % 2 === 0;
            ctx.fillStyle = dark ? '#1a1c20' : '#252830';
            ctx.fillRect(x, y, cell, cell);
            // Highlight on diagonal of each cell
            ctx.fillStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.10)';
            ctx.beginPath();
            ctx.moveTo(x + 1, y + cell - 1);
            ctx.lineTo(x + cell - 1, y + 1);
            ctx.lineTo(x + cell - 1, y + 2);
            ctx.lineTo(x + 2, y + cell - 1);
            ctx.fill();
          }
        }
        // Diagonal accent stripe
        ctx.save();
        ctx.translate(size / 2, size / 2);
        ctx.rotate(Math.PI / 4);
        const accentColor = teamWarm ? '#d2440f' : '#0085ff';
        ctx.fillStyle = accentColor;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(-size, -8, size * 2, 5);
        ctx.fillRect(-size, 12, size * 2, 2);
        ctx.restore();
        break;
      }
      case 'gold': {
        // Polished gold with engraved swirls and crown
        const grad = ctx.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, '#fff5b8');
        grad.addColorStop(0.4, '#f6c545');
        grad.addColorStop(0.7, '#c08e1e');
        grad.addColorStop(1, '#6e4910');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
        // Engraved swirls
        ctx.strokeStyle = 'rgba(60,40,5,0.6)';
        ctx.lineWidth = 1.2;
        for (let i = 0; i < 18; i++) {
          ctx.beginPath();
          const cx = Math.random() * size;
          const cy = Math.random() * size;
          const r = 15 + Math.random() * 35;
          for (let a = 0; a < Math.PI * 2; a += 0.1) {
            const rr = r + Math.sin(a * 5) * 3;
            const px = cx + Math.cos(a) * rr;
            const py = cy + Math.sin(a) * rr;
            if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        // Sparkle dots
        for (let i = 0; i < 800; i++) {
          ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.7})`;
          ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
        }
        // Tint overlay
        ctx.fillStyle = 'rgba(255,180,40,0.15)';
        ctx.fillRect(0, 0, size, size);
        break;
      }
      case 'stealth': {
        // Matte black + glowing tactical hexagons
        ctx.fillStyle = '#0a0b0e';
        ctx.fillRect(0, 0, size, size);
        // Hex grid (filled subtle)
        const accent = teamWarm ? 'rgba(255,87,26,' : 'rgba(0,150,255,';
        const hexSize = 12;
        for (let y = 0; y < size + hexSize; y += hexSize * 1.5) {
          for (let x = 0; x < size + hexSize; x += hexSize * Math.sqrt(3)) {
            const off = (y / (hexSize * 1.5)) % 2 === 0 ? 0 : hexSize * Math.sqrt(3) / 2;
            const cx = x + off;
            const cy = y;
            // Outline
            ctx.strokeStyle = accent + (Math.random() * 0.15 + 0.08) + ')';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let i = 0; i < 6; i++) {
              const a = (Math.PI / 3) * i + Math.PI / 6;
              const px = cx + Math.cos(a) * hexSize;
              const py = cy + Math.sin(a) * hexSize;
              if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.stroke();
            // Random glow on some
            if (Math.random() < 0.06) {
              ctx.fillStyle = accent + '0.25)';
              ctx.fill();
            }
          }
        }
        break;
      }
      default: {
        // 'default' STEEL: brushed metal with team accent stripes
        const base = teamWarm ? { r: 60, g: 50, b: 40 } : { r: 50, g: 55, b: 65 };
        ctx.fillStyle = `rgb(${base.r}, ${base.g}, ${base.b})`;
        ctx.fillRect(0, 0, size, size);
        // Horizontal brush lines
        for (let y = 0; y < size; y += 1) {
          const v = (Math.random() - 0.5) * 30;
          ctx.fillStyle = `rgba(255,255,255,${Math.abs(v) / 100})`;
          ctx.fillRect(0, y, size, 1);
        }
        // Pixel noise
        for (let i = 0; i < 4000; i++) {
          const v = (Math.random() - 0.5) * 50;
          const r = Math.max(0, Math.min(255, base.r + v));
          const g = Math.max(0, Math.min(255, base.g + v));
          const b = Math.max(0, Math.min(255, base.b + v));
          ctx.fillStyle = `rgba(${r|0}, ${g|0}, ${b|0}, 0.5)`;
          ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
        }
        // Scratches
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 0.4;
        for (let i = 0; i < 60; i++) {
          ctx.beginPath();
          const x = Math.random() * size;
          const y = Math.random() * size;
          ctx.moveTo(x, y);
          ctx.lineTo(x + (Math.random() - 0.5) * 60, y + (Math.random() - 0.5) * 4);
          ctx.stroke();
        }
        // Team accent stripe across center
        const accent = teamWarm ? 'rgba(220,90,40,0.7)' : 'rgba(80,150,220,0.7)';
        ctx.fillStyle = accent;
        ctx.fillRect(0, size / 2 - 2, size, 1);
        ctx.fillStyle = teamWarm ? 'rgba(255,140,40,0.4)' : 'rgba(140,200,255,0.4)';
        ctx.fillRect(0, size / 2 - 4, size, 1);
        // Vignette
        const grad2 = ctx.createRadialGradient(size/2, size/2, size*0.3, size/2, size/2, size*0.7);
        grad2.addColorStop(0, 'rgba(0,0,0,0)');
        grad2.addColorStop(1, 'rgba(0,0,0,0.5)');
        ctx.fillStyle = grad2;
        ctx.fillRect(0, 0, size, size);
      }
    }
    tex.update();
    return tex;
  }

  /** Available skins. */
  public static readonly SKINS = ['default', 'camo', 'carbon', 'gold', 'stealth'];

  /** Load external weapon GLB. Parents to armsRoot so weapon follows arms animations
   *  (reload, idle, recoil). Editor positions are in CAMERA-local space, so convert
   *  to arms-local: subtract arms position, divide by arms scale.
   */
  private async loadWeapon(cfg: any): Promise<void> {
    if (!this.armsRoot) return;
    const v = (window as any).__gameSessionN || 1;
    const wcontainer = await SceneLoader.LoadAssetContainerAsync('/models/weapons/', `${cfg.weaponModel}.glb?v=${v}`, this.scene);
    const winst = wcontainer.instantiateModelsToScene(name => name, true, { doNotInstantiate: true });
    const weaponRoot = new TransformNode('weaponRoot', this.scene);
    weaponRoot.parent = this.armsRoot;
    const innerNode = new TransformNode('weaponInner', this.scene);
    innerNode.parent = weaponRoot;
    for (const node of winst.rootNodes) node.parent = innerNode;
    let wmeshes = winst.rootNodes.flatMap(n => n.getChildMeshes());
    // Apply procedural team-colored gun texture (skin from localStorage).
    // Private material (shared=false): needDepthPrePass is FP-only.
    const team = this.network.myTeam ?? 1;
    const skin = getTeamSkin(team);
    applyWeaponSkin(this.scene, wmeshes, team, skin, false);
    for (const m of wmeshes) {
      m.renderingGroupId = 1;
      if (m.material) m.material.needDepthPrePass = true;
    }
    // Center model on bbox so transforms apply consistently
    if (wmeshes.length > 0) {
      weaponRoot.parent = null;
      this.scene.updateTransformMatrix();
      for (const m of wmeshes) m.computeWorldMatrix(true);
      let minV: Vector3 | null = null, maxV: Vector3 | null = null;
      for (const m of wmeshes) {
        const bb = m.getBoundingInfo().boundingBox;
        if (!minV) { minV = bb.minimumWorld.clone(); maxV = bb.maximumWorld.clone(); }
        else { minV = Vector3.Minimize(minV, bb.minimumWorld); maxV = Vector3.Maximize(maxV!, bb.maximumWorld); }
      }
      if (minV && maxV) {
        const center = minV.add(maxV).scale(0.5);
        innerNode.position.subtractInPlace(center);
      }
      // Merge sub-meshes into one draw call while weaponRoot is detached
      // and at identity (vertices are baked in weaponRoot space).
      const merged = mergeWeaponMeshes(wmeshes as Mesh[], 'fpWeaponMesh');
      if (merged) {
        merged.renderingGroupId = 1;
        merged.parent = weaponRoot;
        innerNode.dispose(false, false);
        wmeshes = [merged];
      }
      weaponRoot.parent = this.armsRoot;
    }
    // Convert camera-frame editor values to arms-frame
    const ap = this.armsRoot.position;
    const as = this.armsRoot.scaling.x;
    const wp = cfg.weaponPosition;
    weaponRoot.position = new Vector3(
      (wp[0] - ap.x) / as,
      (wp[1] - ap.y) / as,
      (wp[2] - ap.z) / as,
    );
    weaponRoot.rotationQuaternion = null;
    weaponRoot.rotation = new Vector3(cfg.weaponRotation[0], cfg.weaponRotation[1], cfg.weaponRotation[2]);
    weaponRoot.scaling.setAll(cfg.weaponScale / as);
  }

  private tick(): void {
    // Spectator: hide arms + weapon entirely (no FP rendering needed).
    // While arms are still loading (e.g. team switch in progress),
    // leave armsRoot disabled so we don't show hands without a weapon.
    if (this.armsRoot && !this.armsLoading) {
      this.armsRoot.setEnabled(this.network.myTeam !== -1);
    }
    if (this.network.myTeam === -1) return;

    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const now = performance.now();

    // Spread recovers when not firing
    this.currentSpread = Math.max(0, this.currentSpread - this.W().spreadRecoverPerSec * dt);

    // ── View bob (CS 1.6 style) ──
    // Compute horizontal speed from camera position delta
    const cx = this.camera.position.x, cz = this.camera.position.z;
    const horizDelta = Math.sqrt((cx - this.lastCamX) ** 2 + (cz - this.lastCamZ) ** 2);
    const horizSpeed = horizDelta / Math.max(0.0001, dt);
    this.lastCamX = cx; this.lastCamZ = cz;

    // Only bob when walking on ground (not jumping). Approximate grounded by
    // zero vertical camera motion.
    const isMoving = horizSpeed > 1.0;  // > 1 m/s = walking
    if (isMoving) {
      // Faster bob when sprinting (~higher horizSpeed)
      const bobFreq = horizSpeed > 5 ? 12 : 8;  // sprint vs walk
      this.bobPhase += dt * bobFreq;
      const amp = horizSpeed > 5 ? 0.045 : 0.030;  // higher amp when sprint
      // Y bob = 2x phase frequency (foot down twice per stride cycle)
      const targetY = Math.sin(this.bobPhase * 2) * amp;
      const targetX = Math.sin(this.bobPhase) * amp * 0.6;
      // Smooth toward target
      this.bobOffsetY += (targetY - this.bobOffsetY) * Math.min(1, dt * 15);
      this.bobOffsetX += (targetX - this.bobOffsetX) * Math.min(1, dt * 15);
    } else {
      // Decay back to 0
      this.bobOffsetY += (0 - this.bobOffsetY) * Math.min(1, dt * 8);
      this.bobOffsetX += (0 - this.bobOffsetX) * Math.min(1, dt * 8);
    }

    // Smooth arms back to base position + apply bob offset
    if (this.armsRoot) {
      this.armsRoot.position.z += (this.armsBaseZ - this.armsRoot.position.z) * Math.min(1, dt * 12);
      this.armsRoot.position.y += ((this.armsBaseY + this.bobOffsetY) - this.armsRoot.position.y) * Math.min(1, dt * 12);
      this.armsRoot.position.x += ((0.4 + this.bobOffsetX) - this.armsRoot.position.x) * Math.min(1, dt * 12);
    }

    // Full-auto fire
    // Hide arms if dead
    const isDead = this.network.myHp <= 0;
    if (this.armsRoot) {
      this.armsRoot.setEnabled(!isDead);
    }

    // Full-auto fire (only when alive)
    const fireWanted = (this.isFiring || !!this.touch?.isFiring());
    if (this.touch?.consumeReload() && !this.reloading && this.ammo < this.W().magazineSize) {
      this.startReload();
    }
    if (!isDead && fireWanted && !this.reloading && this.ammo > 0 && this.canShoot) {
      const minInterval = 1000 / this.W().fireRate;
      if (now - this.lastShotTime >= minInterval) {
        this.fire(now);
      }
    }

    // Auto-reload when empty (keyboard OR touch fire pressed)
    if (this.ammo === 0 && !this.reloading && fireWanted) {
      this.startReload();
    }
  }

  private fire(now: number): void {
    this.lastShotTime = now;
    this.ammo--;

    playShoot(this.network.myTeam ?? 1);

    // Visual kickback on arms only (no camera shake)
    if (this.armsRoot) {
      this.armsRoot.position.z -= 0.04;
      this.armsRoot.position.y -= 0.015;
    }

    // No camera recoil - perfect aim at crosshair (slight bloom only)

    // Increase spread (bloom)
    this.currentSpread = Math.min(this.W().spread, this.currentSpread + this.W().spreadIncreasePerShot);

    // Apply spread to direction
    const baseDir = this.camera.getForwardRay().direction;
    let dir: Vector3;
    if (this.currentSpread > 0.001) {
      const spreadAng = this.currentSpread;
      const ax = (Math.random() - 0.5) * spreadAng;
      const ay = (Math.random() - 0.5) * spreadAng;
      const right = Vector3.Cross(baseDir, Vector3.Up()).normalize();
      const up = Vector3.Cross(right, baseDir).normalize();
      dir = baseDir.add(right.scale(ax)).add(up.scale(ay)).normalize();
    } else {
      dir = baseDir;
    }

    const origin = this.camera.position;

    // Muzzle flash at the gun tip
    if (this.muzzlePoint) this.impacts?.muzzleFlashLocal(this.muzzlePoint.getAbsolutePosition());

    // Wall impact (dust, sparks, bullet hole); also tells the tracer where to stop
    const impact = this.impacts?.onShot(origin, dir, this.W().range) ?? null;

    // Spawn bullet tracer
    this.spawnTracer(dir, impact ? impact.distance : Infinity);

    const packet: ShootPacket = {
      type: PacketType.Shoot,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      direction: { x: dir.x, y: dir.y, z: dir.z },
    };
    this.network.send(packet);
  }

  private initTracerSystem(): void {
    // Procedural texture for tracer particle (white horizontal streak)
    const tex = new Texture('data:image/svg+xml;base64,' + btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="8"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="white" stop-opacity="0"/><stop offset="0.5" stop-color="white" stop-opacity="1"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient></defs><rect width="64" height="8" fill="url(#g)"/></svg>'
    ), this.scene);

    const ps = new ParticleSystem('tracers', 200, this.scene);
    ps.particleTexture = tex;
    ps.emitter = Vector3.Zero(); // override per emit
    ps.minEmitBox = Vector3.Zero();
    ps.maxEmitBox = Vector3.Zero();
    ps.color1 = new Color4(1, 0.9, 0.4, 1);
    ps.color2 = new Color4(1, 0.7, 0.2, 1);
    ps.colorDead = new Color4(1, 0.5, 0, 0);
    ps.minSize = 0.12;
    ps.maxSize = 0.22;
    ps.minLifeTime = 0.10;
    ps.maxLifeTime = 0.16;
    ps.emitRate = 0; // manual emit only
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.gravity = Vector3.Zero();
    ps.minEmitPower = 0;
    ps.maxEmitPower = 0;
    ps.updateSpeed = 0.016;
    ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    ps.minInitialRotation = 0;
    ps.maxInitialRotation = 0;
    ps.start();
    this.tracerSystem = ps;
  }

  private spawnTracer(direction: Vector3, maxDist = Infinity): void {
    if (!this.tracerSystem) return;
    const start = this.muzzlePoint
      ? this.muzzlePoint.getAbsolutePosition()
      : this.camera.position.add(direction.scale(0.5));
    const speed = 200; // m/s, very fast - looks like instant beam
    const ps = this.tracerSystem;
    // Set emitter to muzzle and direction along ray
    (ps.emitter as Vector3).copyFrom(start);
    ps.direction1 = direction.scale(speed);
    ps.direction2 = direction.scale(speed);
    ps.minEmitPower = speed;
    ps.maxEmitPower = speed;
    // Die at the wall instead of flying through it (life 0.10-0.16 s = 20-32 m)
    const lifeCap = maxDist / speed;
    ps.minLifeTime = Math.min(0.10, lifeCap);
    ps.maxLifeTime = Math.min(0.16, lifeCap);
    ps.manualEmitCount = 1;
  }

  private reloadStartTime = 0;

  private startReload(): void {
    if (this.reloading || this.ammo === this.W().magazineSize) return;
    this.reloading = true;
    this.reloadStartTime = performance.now();
    playReload();
    // Tell server to start reload (server-side ammo enforcement)
    this.network.send({ type: PacketType.Reload });

    // Visual: arms drop down during reload
    if (this.armsRoot) {
      this.armsBaseY = -3.4;
    }

    if (this.reloadTimeout) clearTimeout(this.reloadTimeout);
    this.reloadTimeout = setTimeout(() => {
      this.reloadTimeout = null;
      this.ammo = this.W().magazineSize;
      this.reloading = false;
      this.armsBaseY = -2.8;
    }, this.W().reloadTimeMs);
  }

  // Public getters for HUD
  getAmmo(): number { return this.ammo; }
  getMagazineSize(): number { return this.W().magazineSize; }

  /** Refill the magazine and cancel any in-flight reload. Called on
   *  respawn so the player starts fresh — server already restored
   *  ammo on its side; this just keeps the client in sync. */
  resetAmmoForRespawn(): void {
    this.ammo = this.W().magazineSize;
    this.reloading = false;
    if (this.reloadTimeout) {
      clearTimeout(this.reloadTimeout);
      this.reloadTimeout = null;
    }
    this.armsBaseY = -2.8;
  }
  isReloading(): boolean { return this.reloading; }
  getReloadProgress(): number {
    if (!this.reloading) return 0;
    return Math.min(1, (performance.now() - this.reloadStartTime) / this.W().reloadTimeMs);
  }

  dispose(): void {
    this.disposed = true;
    if (this.mouseDownHandler) window.removeEventListener('mousedown', this.mouseDownHandler);
    if (this.mouseUpHandler) window.removeEventListener('mouseup', this.mouseUpHandler);
    if (this.keyDownHandler) window.removeEventListener('keydown', this.keyDownHandler);
    if (this.skinChangedHandler) window.removeEventListener('skin-changed', this.skinChangedHandler);

    if (this.teamObserver && this.scene) {
      this.scene.onBeforeRenderObservable.remove(this.teamObserver);
    }
    if (this.tickHandler && this.scene) {
      this.scene.unregisterBeforeRender(this.tickHandler);
    }

    if (this.reloadTimeout) {
      clearTimeout(this.reloadTimeout);
      this.reloadTimeout = null;
    }

    if (this.armsRoot) {
      this.armsRoot.dispose(false, true);
      this.armsRoot = null;
    }
    const old = this.scene.getTransformNodeByName('weaponRoot');
    if (old) old.dispose(false, true);
    if (this.muzzlePoint) {
      this.muzzlePoint.dispose();
      this.muzzlePoint = null;
    }
    if (this.tracerSystem) {
      this.tracerSystem.dispose();
      this.tracerSystem = null;
    }
    if (this.impacts) {
      this.impacts.dispose();
      this.impacts = null;
    }
  }

  /** Effects for server events: a confirmed hit and another player's shot. */
  showPlayerHit(x: number, y: number, z: number, headshot: boolean): void {
    this.impacts?.onPlayerHit(x, y, z, headshot);
  }
  showRemoteMuzzleFlash(shooterId: string | undefined): void {
    if (!shooterId || !this.impacts) return;
    const remote = this.playerRenderer.getRemotePlayers().get(shooterId);
    const w = remote?.weaponMesh;
    if (!w || w.isDisposed() || !w.isEnabled()) return;
    this.impacts.muzzleFlashRemote(w.getBoundingInfo().boundingBox.centerWorld);
  }

  /** Remove bullet holes (map change / new round). */
  clearImpacts(): void {
    this.impacts?.clearHoles();
  }

  private *enemyPositions(): Iterable<{ x: number; y: number; z: number }> {
    const myTeam = this.network.myTeam;
    for (const [id, st] of this.network.players) {
      if (id === this.network.myId) continue;
      if (!st || (st as any).hp <= 0) continue;
      const team = (st as any).team;
      if (team === -1 || team === myTeam) continue;
      yield st.position;
    }
  }
}
