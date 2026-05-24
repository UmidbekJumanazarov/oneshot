import { Scene, UniversalCamera, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, PointLight, Ray } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';
import { PlayerRenderer } from './players.js';

export class ShootingManager {
  private canShoot = true;
  private weaponMesh: Mesh;
  private muzzleLight: PointLight;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.weaponMesh = MeshBuilder.CreateBox('weapon', { width: 0.08, height: 0.08, depth: 0.5 }, scene);
    const mat = new StandardMaterial('weaponMat', scene);
    mat.diffuseColor = new Color3(0.2, 0.2, 0.2);
    this.weaponMesh.material = mat;
    this.weaponMesh.parent = camera;
    this.weaponMesh.position = new Vector3(0.3, -0.2, 0.6);

    this.muzzleLight = new PointLight('muzzle', new Vector3(0.3, -0.1, 1.0), scene);
    this.muzzleLight.parent = camera;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.diffuse = new Color3(1, 0.8, 0.3);

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.shoot();
    });
  }

  private shoot(): void {
    if (!this.canShoot) return;
    this.canShoot = false;

    const fireInterval = 1000 / WEAPONS.rifle.fireRate;
    setTimeout(() => { this.canShoot = true; }, fireInterval);

    this.muzzleLight.intensity = 2;
    setTimeout(() => { this.muzzleLight.intensity = 0; }, 50);
    playShoot();

    this.weaponMesh.position.z -= 0.05;
    setTimeout(() => { this.weaponMesh.position.z += 0.05; }, 60);

    this.camera.rotation.x -= 0.008 + Math.random() * 0.005;
    this.camera.rotation.y += (Math.random() - 0.5) * 0.003;

    const dir = this.camera.getForwardRay().direction;
    const origin = this.camera.position;

    // Client-side raycast against real model meshes
    const ray = new Ray(origin, dir, WEAPONS.rifle.range);
    let bestHit: { dist: number; targetId: string; bodyPart: 'head' | 'torso' | 'legs' } | null = null;

    for (const [id, remote] of this.playerRenderer.getRemotePlayers()) {
      if (remote.hp <= 0) continue;
      // Raycast against actual body meshes
      for (const mesh of remote.bodyMeshes) {
        const hit = ray.intersectsMesh(mesh, false);
        if (hit.hit && hit.pickedPoint) {
          const d: number = hit.distance;
          if (!bestHit || d < bestHit.dist) {
            // Determine body part by Y position relative to bones
            let bodyPart: 'head' | 'torso' | 'legs' = 'torso';
            const hitY = hit.pickedPoint.y;
            const headY = remote.bones.head?.getAbsolutePosition().y ?? (remote.root.position.y + 1.6);
            const hipsY = remote.bones.hips?.getAbsolutePosition().y ?? (remote.root.position.y + 0.9);
            if (hitY > headY - 0.1) bodyPart = 'head';
            else if (hitY < hipsY) bodyPart = 'legs';
            else bodyPart = 'torso';
            bestHit = { dist: d, targetId: id, bodyPart };
          }
        }
      }
    }

    const claimedHit = bestHit as { dist: number; targetId: string; bodyPart: 'head' | 'torso' | 'legs' } | null;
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
