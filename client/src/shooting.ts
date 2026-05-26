import { Scene, UniversalCamera, Vector3, PointLight, Color3, Ray, SceneLoader, TransformNode } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';
import { PlayerRenderer } from './players.js';

const W = WEAPONS.rifle;

export class ShootingManager {
  private canShoot = true;
  private muzzleLight: PointLight;
  private armsRoot: TransformNode | null = null;

  // AK-47 state
  private isFiring = false;
  private currentSpread = 0;
  private ammo = W.magazineSize;
  private reloading = false;
  private lastShotTime = 0;
  private armsBaseY = -2.8;
  private armsBaseZ = 0.60;
  private cameraRecoilX = 0;
  private cameraRecoilY = 0;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.muzzleLight = new PointLight('muzzle', new Vector3(0.3, -0.1, 1.0), scene);
    this.muzzleLight.parent = camera;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.diffuse = new Color3(1, 0.8, 0.3);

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

    // Smooth camera recoil recovery
    this.cameraRecoilX *= Math.max(0, 1 - dt * 8);
    this.cameraRecoilY *= Math.max(0, 1 - dt * 8);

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

    // Muzzle flash
    this.muzzleLight.intensity = 2;
    setTimeout(() => { this.muzzleLight.intensity = 0; }, 40);
    playShoot();

    // Arms kickback
    if (this.armsRoot) {
      this.armsRoot.position.z -= 0.04;
      this.armsRoot.position.y -= 0.015;
    }

    // Camera recoil — small vertical kick, slight horizontal jitter
    const recoilUp = 0.012 + Math.random() * 0.004;
    const recoilSide = (Math.random() - 0.5) * 0.006;
    this.cameraRecoilX -= recoilUp;
    this.cameraRecoilY += recoilSide;
    this.camera.rotation.x += this.cameraRecoilX * 0.4;
    this.camera.rotation.y += this.cameraRecoilY * 0.4;

    // Increase spread (bloom)
    this.currentSpread = Math.min(W.spread, this.currentSpread + W.spreadIncreasePerShot);

    // Apply spread to direction
    const baseDir = this.camera.getForwardRay().direction;
    let dir: Vector3;
    if (this.currentSpread > 0.001) {
      const spreadAng = this.currentSpread;
      const ax = (Math.random() - 0.5) * spreadAng;
      const ay = (Math.random() - 0.5) * spreadAng;
      // Build right and up from camera basis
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

    const packet: ShootPacket = {
      type: PacketType.Shoot,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      direction: { x: dir.x, y: dir.y, z: dir.z },
      targetId: claimedHit?.targetId,
      bodyPart: claimedHit?.bodyPart,
    };
    this.network.send(packet);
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
