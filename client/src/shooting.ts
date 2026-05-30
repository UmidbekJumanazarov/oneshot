import { Scene, UniversalCamera, Vector3, PointLight, Color3, Color4, SceneLoader, TransformNode, MeshBuilder, Mesh, ParticleSystem, Texture, DynamicTexture } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS, getTeamWeapon } from 'shared';
import { playShoot, playReload } from './audio.js';
import { PlayerRenderer } from './players.js';

// W() removed - use this.W() class method below

export class ShootingManager {
  private canShoot = true;
  private armsRoot: TransformNode | null = null;
  private muzzlePoint: TransformNode | null = null;
  private tracerSystem: ParticleSystem | null = null;
  public touch: { isFiring(): boolean; consumeReload(): boolean } | null = null;

  // AK-47 state
  private isFiring = false;
  private currentSpread = 0;
  private ammo = 30;  // both AK and M4 have 30
  private reloading = false;
  private lastShotTime = 0;
  private armsBaseY = -2.8;
  private armsBaseZ = 0.60;

  /** Current weapon config based on team (M4 for blue, AK for red) */
  private W() {
    return WEAPONS[getTeamWeapon(this.network.myTeam ?? 1)];
  }

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.initTracerSystem();
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.isFiring = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.isFiring = false;
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && !this.reloading && this.ammo < this.W().magazineSize) this.startReload();
    });

    this.loadArms();

    // Reload arms+weapon when team becomes known (or changes between matches)
    let lastTeam = this.network.myTeam;
    this.scene.onBeforeRenderObservable.add(() => {
      if (this.network.myTeam !== lastTeam) {
        lastTeam = this.network.myTeam;
        this.reloadArms();
      }
    });
    this.scene.registerBeforeRender(() => this.tick());
  }

  private async reloadArms(): Promise<void> {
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

    const container = await SceneLoader.LoadAssetContainerAsync('/models/', 'arms.glb', this.scene);
    const instance = container.instantiateModelsToScene();

    this.armsRoot = new TransformNode('armsRoot', this.scene);
    this.armsRoot.parent = this.camera;
    this.armsRoot.position = new Vector3(armsPos[0], armsPos[1], armsPos[2]);
    this.armsRoot.scaling.setAll(armsScale);

    this.muzzlePoint = new TransformNode('muzzle', this.scene);
    this.muzzlePoint.parent = this.camera;
    this.muzzlePoint.position = new Vector3(0.15, -0.15, 1.2);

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
  }

  /** Generate a procedural metal+scratches texture with team-colored tint.
   *  Returns a DynamicTexture ready to use as albedoTexture.
   */
  private makeWeaponTexture(team: number): DynamicTexture {
    const size = 256;
    const tex = new DynamicTexture('weaponTex', size, this.scene, false);
    const ctx = tex.getContext();
    // Base metal tone (tinted by team)
    const base = team === 0
      ? { r: 60, g: 70, b: 80 }     // blue team: tactical dark gray-blue
      : { r: 80, g: 65, b: 50 };    // red team: warm gunmetal/wood-ish
    ctx.fillStyle = `rgb(${base.r}, ${base.g}, ${base.b})`;
    ctx.fillRect(0, 0, size, size);
    // Noise / wear
    for (let i = 0; i < 6000; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const v = (Math.random() - 0.5) * 50;
      const r = Math.max(0, Math.min(255, base.r + v));
      const g = Math.max(0, Math.min(255, base.g + v));
      const b = Math.max(0, Math.min(255, base.b + v));
      ctx.fillStyle = `rgba(${r|0}, ${g|0}, ${b|0}, 0.6)`;
      ctx.fillRect(x, y, 1, 1);
    }
    // Scratches (random thin lines)
    ctx.strokeStyle = `rgba(${base.r + 40 | 0}, ${base.g + 40 | 0}, ${base.b + 40 | 0}, 0.3)`;
    ctx.lineWidth = 0.5;
    for (let i = 0; i < 80; i++) {
      ctx.beginPath();
      const x = Math.random() * size;
      const y = Math.random() * size;
      const len = 5 + Math.random() * 30;
      const ang = Math.random() * Math.PI * 2;
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    // Slightly darker corners (vignette)
    const grad = ctx.createRadialGradient(size/2, size/2, size*0.3, size/2, size/2, size*0.7);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    tex.update();
    return tex;
  }

  /** Load external weapon GLB. Parents to armsRoot so weapon follows arms animations
   *  (reload, idle, recoil). Editor positions are in CAMERA-local space, so convert
   *  to arms-local: subtract arms position, divide by arms scale.
   */
  private async loadWeapon(cfg: any): Promise<void> {
    if (!this.armsRoot) return;
    const wcontainer = await SceneLoader.LoadAssetContainerAsync('/models/weapons/', `${cfg.weaponModel}.glb`, this.scene);
    const winst = wcontainer.instantiateModelsToScene();
    const weaponRoot = new TransformNode('weaponRoot', this.scene);
    weaponRoot.parent = this.armsRoot;
    const innerNode = new TransformNode('weaponInner', this.scene);
    innerNode.parent = weaponRoot;
    for (const node of winst.rootNodes) node.parent = innerNode;
    const wmeshes = winst.rootNodes.flatMap(n => n.getChildMeshes());
    for (const m of wmeshes) {
      m.renderingGroupId = 1;
      if (m.material) m.material.needDepthPrePass = true;
    }
    // Apply procedural team-colored gun texture
    const team = this.network.myTeam ?? 1;
    const gunTex = this.makeWeaponTexture(team);
    for (const m of wmeshes) {
      const mat = m.material as any;
      if (!mat) continue;
      if ('albedoTexture' in mat) {
        mat.albedoTexture = gunTex;
        if ('metallic' in mat) mat.metallic = 0.8;
        if ('roughness' in mat) mat.roughness = 0.45;
      } else if ('diffuseTexture' in mat) {
        mat.diffuseTexture = gunTex;
        if ('specularPower' in mat) mat.specularPower = 64;
      }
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
        // Muzzle = front of weapon (+Z extreme of bbox in inner-local space)
        // After centering, the most-positive Z of bbox = barrel tip in inner-frame
        const halfZ = (maxV.z - minV.z) / 2;
        if (this.muzzlePoint) {
          this.muzzlePoint.parent = weaponRoot;
          this.muzzlePoint.position.set(0, 0, halfZ);
        }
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
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const now = performance.now();

    // Spread recovers when not firing
    this.currentSpread = Math.max(0, this.currentSpread - this.W().spreadRecoverPerSec * dt);

    // Smooth arms back to base position
    if (this.armsRoot) {
      this.armsRoot.position.z += (this.armsBaseZ - this.armsRoot.position.z) * Math.min(1, dt * 12);
      this.armsRoot.position.y += (this.armsBaseY - this.armsRoot.position.y) * Math.min(1, dt * 12);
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

    // Spawn bullet tracer
    this.spawnTracer(dir);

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
    ps.minSize = 0.05;
    ps.maxSize = 0.1;
    ps.minLifeTime = 0.08;
    ps.maxLifeTime = 0.12;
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

  private spawnTracer(direction: Vector3): void {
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

    setTimeout(() => {
      this.ammo = this.W().magazineSize;
      this.reloading = false;
      this.armsBaseY = -2.8;
    }, this.W().reloadTimeMs);
  }

  // Public getters for HUD
  getAmmo(): number { return this.ammo; }
  getMagazineSize(): number { return this.W().magazineSize; }
  isReloading(): boolean { return this.reloading; }
  getReloadProgress(): number {
    if (!this.reloading) return 0;
    return Math.min(1, (performance.now() - this.reloadStartTime) / this.W().reloadTimeMs);
  }
}
