import { Scene, UniversalCamera, Vector3, PointLight, Color3, Ray, SceneLoader, TransformNode, AbstractMesh } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';
import { PlayerRenderer } from './players.js';

export class ShootingManager {
  private canShoot = true;
  private muzzleLight: PointLight;
  private armsRoot: TransformNode | null = null;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.muzzleLight = new PointLight('muzzle', new Vector3(0.3, -0.1, 1.0), scene);
    this.muzzleLight.parent = camera;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.diffuse = new Color3(1, 0.8, 0.3);

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.shoot();
    });

    this.loadArms();
  }

  private async loadArms(): Promise<void> {
    const container = await SceneLoader.LoadAssetContainerAsync('/models/', 'arms.glb', this.scene);
    const instance = container.instantiateModelsToScene();

    this.armsRoot = new TransformNode('armsRoot', this.scene);
    this.armsRoot.parent = this.camera;
    this.armsRoot.position = new Vector3(0.2, -2.7, 0.30);
    this.armsRoot.rotation = new Vector3(-0.08, 0, 0);
    this.armsRoot.scaling.setAll(0.89);

    for (const node of instance.rootNodes) {
      node.parent = this.armsRoot;
    }

    // Start idle animation
    const idleAg = instance.animationGroups.find(ag => ag.name.toLowerCase().includes('idle'));
    if (idleAg) idleAg.start(true);
  }

  private shoot(): void {
    if (!this.canShoot) return;
    this.canShoot = false;
    setTimeout(() => { this.canShoot = true; }, 1000 / WEAPONS.rifle.fireRate);

    this.muzzleLight.intensity = 2;
    setTimeout(() => { this.muzzleLight.intensity = 0; }, 50);
    playShoot();

    // Recoil
    if (this.armsRoot) {
      this.armsRoot.position.z -= 0.03;
      setTimeout(() => { if (this.armsRoot) this.armsRoot.position.z += 0.03; }, 60);
    }

    this.camera.rotation.x -= 0.008 + Math.random() * 0.005;
    this.camera.rotation.y += (Math.random() - 0.5) * 0.003;

    // Raycast
    const dir = this.camera.getForwardRay().direction;
    const origin = this.camera.position;
    const ray = new Ray(origin, dir, WEAPONS.rifle.range);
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
}
