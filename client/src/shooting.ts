import { Scene, UniversalCamera, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, PointLight } from '@babylonjs/core';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';

export class ShootingManager {
  private canShoot = true;
  private weaponMesh: Mesh;
  private muzzleLight: PointLight;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient) {
    // First-person weapon model (simple box)
    this.weaponMesh = MeshBuilder.CreateBox('weapon', { width: 0.08, height: 0.08, depth: 0.5 }, scene);
    const mat = new StandardMaterial('weaponMat', scene);
    mat.diffuseColor = new Color3(0.2, 0.2, 0.2);
    this.weaponMesh.material = mat;
    this.weaponMesh.parent = camera;
    this.weaponMesh.position = new Vector3(0.3, -0.2, 0.6);

    // Muzzle flash light
    this.muzzleLight = new PointLight('muzzle', new Vector3(0.3, -0.1, 1.0), scene);
    this.muzzleLight.parent = camera;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.diffuse = new Color3(1, 0.8, 0.3);

    // Shoot on click
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.shoot();
    });
  }

  private shoot(): void {
    if (!this.canShoot) return;
    this.canShoot = false;

    const fireInterval = 1000 / WEAPONS.rifle.fireRate;
    setTimeout(() => { this.canShoot = true; }, fireInterval);

    // Muzzle flash
    this.muzzleLight.intensity = 2;
    setTimeout(() => { this.muzzleLight.intensity = 0; }, 50);
    playShoot();

    // Recoil kick on weapon mesh
    this.weaponMesh.position.z -= 0.05;
    setTimeout(() => { this.weaponMesh.position.z += 0.05; }, 60);

    // Camera recoil
    this.camera.rotation.x -= 0.008 + Math.random() * 0.005;
    this.camera.rotation.y += (Math.random() - 0.5) * 0.003;

    // Send shoot packet
    const dir = this.camera.getForwardRay().direction;
    const packet: ShootPacket = {
      type: PacketType.Shoot,
      origin: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      direction: { x: dir.x, y: dir.y, z: dir.z },
    };
    this.network.send(packet);
  }
}
