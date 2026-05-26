import { Scene, UniversalCamera, Vector3, PointLight, Color3, Color4, Ray, SceneLoader, TransformNode, MeshBuilder, Mesh } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';
import { PlayerRenderer } from './players.js';

const W = WEAPONS.rifle;

export class ShootingManager {
  private canShoot = true;
  private armsRoot: TransformNode | null = null;
  private muzzlePoint: TransformNode | null = null;

  // AK-47 state
  private isFiring = false;
  private currentSpread = 0;
  private ammo = W.magazineSize;
  private reloading = false;
  private lastShotTime = 0;
  private armsBaseY = -2.8;
  private armsBaseZ = 0.60;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.isFiring = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.isFiring = false;
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && !this.reloading && this.ammo < W.magazineSize) this.startReload();
    });

    this.loadArms();
    this.scene.registerBeforeRender(() => this.tick());
  }

  private async loadArms(): Promise<void> {
    const container = await SceneLoader.LoadAssetContainerAsync('/models/', 'arms.glb', this.scene);
    const instance = container.instantiateModelsToScene();

    this.armsRoot = new TransformNode('armsRoot', this.scene);
    this.armsRoot.parent = this.camera;
    this.armsRoot.position = new Vector3(0.4, this.armsBaseY, this.armsBaseZ);
    this.armsRoot.scaling.setAll(0.89);

    // Muzzle point - attached to camera (not arms) so tracer always
    // emerges from screen center near barrel tip, regardless of model offset.
    // Position: slightly right (so it looks like coming from gun, not eye), down a bit, forward
    this.muzzlePoint = new TransformNode('muzzle', this.scene);
    this.muzzlePoint.parent = this.camera;
    this.muzzlePoint.position = new Vector3(0.15, -0.15, 1.2);

    for (const node of instance.rootNodes) {
      node.parent = this.armsRoot;
    }

    // FP arms render on top of world (no clipping through walls)
    this.scene.setRenderingAutoClearDepthStencil(1, true, true, false);
    for (const mesh of instance.rootNodes.flatMap(n => n.getChildMeshes())) {
      mesh.renderingGroupId = 1;
      if (mesh.material) mesh.material.needDepthPrePass = true;
    }

    const idleAg = instance.animationGroups.find(ag => ag.name.toLowerCase().includes('idle'));
    if (idleAg) idleAg.start(true);
  }

  private tick(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const now = performance.now();

    // Spread recovers when not firing
    this.currentSpread = Math.max(0, this.currentSpread - W.spreadRecoverPerSec * dt);

    // Smooth arms back to base position
    if (this.armsRoot) {
      this.armsRoot.position.z += (this.armsBaseZ - this.armsRoot.position.z) * Math.min(1, dt * 12);
      this.armsRoot.position.y += (this.armsBaseY - this.armsRoot.position.y) * Math.min(1, dt * 12);
    }

    // Full-auto fire
    if (this.isFiring && !this.reloading && this.ammo > 0 && this.canShoot) {
      const minInterval = 1000 / W.fireRate;
      if (now - this.lastShotTime >= minInterval) {
        this.fire(now);
      }
    }

    // Auto-reload when empty
    if (this.ammo === 0 && !this.reloading && this.isFiring) {
      this.startReload();
    }
  }

  private fire(now: number): void {
    this.lastShotTime = now;
    this.ammo--;

    playShoot();

    // Visual kickback on arms only (no camera shake)
    if (this.armsRoot) {
      this.armsRoot.position.z -= 0.04;
      this.armsRoot.position.y -= 0.015;
    }

    // No camera recoil - perfect aim at crosshair (slight bloom only)

    // Increase spread (bloom)
    this.currentSpread = Math.min(W.spread, this.currentSpread + W.spreadIncreasePerShot);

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
    const ray = new Ray(origin, dir, W.range);
    const pickInfo = this.scene.pickWithRay(ray, (mesh) => (mesh as any).isHitbox === true);

    let claimedHit: { targetId: string; bodyPart: 'head' | 'torso' | 'legs' } | null = null;
    if (pickInfo?.hit && pickInfo.pickedMesh) {
      const m = pickInfo.pickedMesh as any;
      if (m.targetId && m.bodyPart) claimedHit = { targetId: m.targetId, bodyPart: m.bodyPart };
    }

    // Spawn bullet tracer
    this.spawnTracer(dir);

    const packet: ShootPacket = {
      type: PacketType.Shoot,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      direction: { x: dir.x, y: dir.y, z: dir.z },
      targetId: claimedHit?.targetId,
      bodyPart: claimedHit?.bodyPart,
    };
    this.network.send(packet);
  }

  private spawnTracer(direction: Vector3): void {
    // Use real muzzle world position (attached to arms, follows recoil & sway)
    const start = this.muzzlePoint
      ? this.muzzlePoint.getAbsolutePosition()
      : this.camera.position.add(direction.scale(0.5));

    // Tracer length
    const tracerLength = 80;
    const end = start.add(direction.scale(tracerLength));

    const tracer = MeshBuilder.CreateLines('tracer', {
      points: [start, end],
      colors: [
        new Color4(1, 0.9, 0.4, 1),
        new Color4(1, 0.9, 0.4, 0),
      ],
    }, this.scene);
    tracer.color = new Color3(1, 0.9, 0.4);
    tracer.alpha = 0.9;
    tracer.isPickable = false;
    tracer.renderingGroupId = 1;

    let life = 0.08;
    const startTime = performance.now();
    const fadeObs = this.scene.onBeforeRenderObservable.add(() => {
      const elapsed = (performance.now() - startTime) / 1000;
      tracer.alpha = Math.max(0, 0.9 * (1 - elapsed / life));
      if (elapsed >= life) {
        tracer.dispose();
        this.scene.onBeforeRenderObservable.remove(fadeObs);
      }
    });
  }

  private startReload(): void {
    if (this.reloading || this.ammo === W.magazineSize) return;
    this.reloading = true;

    // Visual: arms drop down during reload
    if (this.armsRoot) {
      this.armsBaseY = -3.4;
    }

    setTimeout(() => {
      this.ammo = W.magazineSize;
      this.reloading = false;
      this.armsBaseY = -2.8;
    }, W.reloadTimeMs);
  }

  // Public getters for HUD
  getAmmo(): number { return this.ammo; }
  getMagazineSize(): number { return W.magazineSize; }
  isReloading(): boolean { return this.reloading; }
}
