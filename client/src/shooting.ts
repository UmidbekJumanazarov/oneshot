import { Scene, UniversalCamera, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, PointLight, Ray, SceneLoader, TransformNode, AnimationGroup } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { NetworkClient } from './network.js';
import { PacketType, ShootPacket, WEAPONS } from 'shared';
import { playShoot } from './audio.js';
import { PlayerRenderer } from './players.js';

export class ShootingManager {
  private canShoot = true;
  private muzzleLight: PointLight;
  private fpRoot: TransformNode | null = null;
  private shootAnim: AnimationGroup | null = null;
  private idleAnim: AnimationGroup | null = null;

  constructor(private scene: Scene, private camera: UniversalCamera, private network: NetworkClient, private playerRenderer: PlayerRenderer) {
    this.muzzleLight = new PointLight('muzzle', new Vector3(0.3, -0.1, 1.0), scene);
    this.muzzleLight.parent = camera;
    this.muzzleLight.intensity = 0;
    this.muzzleLight.diffuse = new Color3(1, 0.8, 0.3);

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && document.pointerLockElement) this.shoot();
    });

    this.loadFPArms();
  }

  private async loadFPArms(): Promise<void> {
    const result = await SceneLoader.ImportMeshAsync(null, '/models/', 'arms.glb', this.scene);

    this.fpRoot = new TransformNode('fpRoot', this.scene);
    this.fpRoot.parent = this.camera;
    this.fpRoot.position = new Vector3(0, -0.5, 0.3);
    this.fpRoot.rotation = new Vector3(0, Math.PI, 0);
    this.fpRoot.scaling.setAll(0.48);
    console.log('fpRoot parent:', this.fpRoot.parent?.name, 'camera:', this.camera.name);

    // GLB root is meshes[0] (__root__) - parent it directly to camera
    // Find Armature or Root - the top-level node that contains everything
    const armature = result.transformNodes.find(n => 
      n.name === 'Armature' || n.name === 'Root' || n.name === 'root' || 
      n.name.includes('Armature') || (!n.parent && n.getChildTransformNodes(false).length > 0)
    );
    const rootNode = armature || result.transformNodes[0];
    if (rootNode) {
      rootNode.parent = this.camera;
      rootNode.position = new Vector3(0, 0, 2);
      rootNode.rotation = new Vector3(0, Math.PI, 0);
      rootNode.scaling.setAll(1.0);
      console.log('rootNode:', rootNode.name, 'children:', rootNode.getChildTransformNodes(false).length);
    }
    // Parent Armature (contains skeleton + mesh) to camera
    if (rootNode) {
      rootNode.parent = this.camera;
      rootNode.position = new Vector3(0.2, -1.8, 0.4);
      rootNode.rotation = new Vector3(0, 0, 0);
      rootNode.scaling.setAll(0.48);
    }

    // Make all meshes visible
    for (const mesh of result.meshes) {
      if (mesh.getTotalVertices?.() > 0) mesh.isVisible = true;
    }

    // Make all meshes visible
    for (const mesh of result.meshes) {
      if (mesh.getTotalVertices?.() > 0) {
        mesh.isVisible = true;
        const p = mesh.getAbsolutePosition();
        console.log(`mesh ${mesh.name}: visible=${mesh.isVisible} pos=(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)})`);
      }
    }

    // Map animations
    for (const ag of result.animationGroups) {
      ag.stop();
      const n = ag.name.toLowerCase();
      if (n.includes('holding-both-shoot') || n.includes('shoot') || n.includes('fire')) {
        this.shootAnim = ag;
      } else if (n.includes('holding-both') || n.includes('idle')) {
        this.idleAnim = ag;
      }
    }

    // Start idle
    if (this.idleAnim) this.idleAnim.start(true);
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

    // Shoot animation
    if (this.shootAnim && this.idleAnim) {
      this.idleAnim.stop();
      this.shootAnim.start(false);
      this.shootAnim.onAnimationEndObservable.addOnce(() => {
        this.idleAnim?.start(true);
      });
    } else if (this.fpRoot) {
      // Fallback recoil
      this.fpRoot.position.z -= 0.05;
      setTimeout(() => { if (this.fpRoot) this.fpRoot.position.z += 0.05; }, 60);
    }

    // Camera recoil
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
      if (m.targetId && m.bodyPart) {
        claimedHit = { targetId: m.targetId, bodyPart: m.bodyPart };
      }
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
