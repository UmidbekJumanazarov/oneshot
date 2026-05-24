import { Scene, MeshBuilder, StandardMaterial, DynamicTexture, Color3, Vector3, Mesh, TransformNode, AssetContainer, AnimationGroup, SceneLoader } from '@babylonjs/core';
import { PlayerState, PLAYER_HEIGHT, MAX_HP } from 'shared';
import { NetworkClient } from './network.js';

interface RemotePlayer {
  root: TransformNode;
  namePlane: Mesh;
  hpBarBg: Mesh;
  hpBarFill: Mesh;
  hpBarMat: StandardMaterial;
  targetPos: Vector3;
  targetRotY: number;
  hp: number;
  anims: Map<string, AnimationGroup>;
  currentAnim: string;
}

export class PlayerRenderer {
  private remotePlayers = new Map<string, RemotePlayer>();

  constructor(private scene: Scene, private network: NetworkClient, private models: AssetContainer[]) {}

  private playAnim(remote: RemotePlayer, name: string): void {
    if (remote.currentAnim === name) return;

    const next = remote.anims.get(name);
    if (!next) return;

    const current = remote.anims.get(remote.currentAnim);
    if (current) {
      current.stop();
    }

    const speedRatio = name === 'sprint' ? 2.0 : (name === 'walk' || name === 'crouch-walk' ? 1.5 : 1.0);
    next.start(true, speedRatio);
    remote.currentAnim = name;
  }

  private createNameLabel(id: string): Mesh {
    const tex = new DynamicTexture(`nameTex_${id}`, { width: 256, height: 64 }, this.scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext() as any;
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = 'bold 32px monospace';
    ctx.fillStyle = 'white';
    ctx.textAlign = 'center';
    ctx.fillText(`Player ${id}`, 128, 40);
    tex.update();

    const mat = new StandardMaterial(`nameMat_${id}`, this.scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = new Color3(1, 1, 1);
    mat.disableLighting = true;
    mat.backFaceCulling = false;

    const plane = MeshBuilder.CreatePlane(`name_${id}`, { width: 1.2, height: 0.3 }, this.scene);
    plane.material = mat;
    plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
    return plane;
  }

  private createHpBar(id: string): { bg: Mesh; fill: Mesh; mat: StandardMaterial } {
    const bg = MeshBuilder.CreatePlane(`hpBg_${id}`, { width: 0.8, height: 0.08 }, this.scene);
    const bgMat = new StandardMaterial(`hpBgMat_${id}`, this.scene);
    bgMat.diffuseColor = new Color3(0.2, 0.2, 0.2);
    bgMat.emissiveColor = new Color3(0.1, 0.1, 0.1);
    bgMat.disableLighting = true;
    bgMat.backFaceCulling = false;
    bg.material = bgMat;
    bg.billboardMode = Mesh.BILLBOARDMODE_ALL;

    const fill = MeshBuilder.CreatePlane(`hpFill_${id}`, { width: 0.76, height: 0.06 }, this.scene);
    const fillMat = new StandardMaterial(`hpFillMat_${id}`, this.scene);
    fillMat.diffuseColor = new Color3(0.2, 0.9, 0.2);
    fillMat.emissiveColor = new Color3(0.2, 0.9, 0.2);
    fillMat.disableLighting = true;
    fillMat.backFaceCulling = false;
    fill.material = fillMat;
    fill.parent = bg;
    fill.position.z = -0.001;

    return { bg, fill, mat: fillMat };
  }

  private async instantiateModel(team: number, root: TransformNode): Promise<Map<string, AnimationGroup>> {
    const result = await SceneLoader.ImportMeshAsync(null, '/models/', 'player.glb', this.scene);

    for (const mesh of result.meshes) {
      if (!mesh.parent) {
        mesh.parent = root;
      }
    }
    root.scaling.setAll(0.48);

    // Auto-center: find combined bounding box of all meshes, offset to put feet at (0,0,0) and center XZ
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity;
    for (const mesh of result.meshes) {
      if (!mesh.getBoundingInfo) continue;
      const bb = mesh.getHierarchyBoundingVectors();
      if (bb.min.x < minX) minX = bb.min.x;
      if (bb.max.x > maxX) maxX = bb.max.x;
      if (bb.min.z < minZ) minZ = bb.min.z;
      if (bb.max.z > maxZ) maxZ = bb.max.z;
      if (bb.min.y < minY) minY = bb.min.y;
      break; // only first mesh which has full hierarchy
    }
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    // Offset all root meshes
    for (const mesh of result.meshes) {
      if (!mesh.parent || mesh.parent === root) {
        mesh.position.x -= centerX;
        mesh.position.z -= centerZ;
        mesh.position.y -= minY;
      }
    }

    const anims = new Map<string, AnimationGroup>();
    for (const ag of result.animationGroups) {
      ag.stop();
      if (ag.name === 'T' || ag.name.startsWith('T_')) continue;
      const toRemove = ag.targetedAnimations.filter((ta: any) => {
        const targetName = (ta.target?.name || '');
        return ta.animation.targetProperty === 'position' && (
          targetName.startsWith('HipsCtrl') ||
          targetName === 'Hips' ||
          targetName.startsWith('mixamorig:Hips') ||
          targetName.endsWith(':Hips') ||
          targetName === 'Armature'
        );
      });
      if (toRemove.length > 0) {
        console.log(`Removed ${toRemove.length} root motion tracks from ${ag.name}:`, toRemove.map((t: any) => t.target?.name));
      }
      for (const ta of toRemove) {
        ag.removeTargetedAnimation(ta.animation);
      }
    }

    const findAnim = (...keywords: string[]): AnimationGroup | null => {
      for (const kw of keywords) {
        for (const ag of result.animationGroups) {
          if (ag.name === 'T' || ag.name.startsWith('T_')) continue;
          if (ag.name.includes(kw)) return ag;
        }
      }
      return null;
    };
    const idleAnim = findAnim('idle', 'Idle');
    const runAnim = findAnim('run_forward', 'mixamo', 'run', 'Run');
    const dieAnim = findAnim('death', 'die');

    if (idleAnim) {
      anims.set('idle', idleAnim);
      anims.set('holding-both', idleAnim);
      anims.set('holding-both-shoot', idleAnim);
      anims.set('crouch', idleAnim);
    }
    if (dieAnim) anims.set('die', dieAnim);
    else if (idleAnim) anims.set('die', idleAnim);
    if (runAnim) {
      anims.set('walk', runAnim);
      anims.set('sprint', runAnim);
      anims.set('crouch-walk', runAnim);
    }
    return anims;
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const lerpFactor = Math.min(1, dt * 25);

    for (const [id, state] of this.network.players) {
      let remote = this.remotePlayers.get(id);
      if (!remote) {
        const root = new TransformNode(`playerRoot_${id}`, this.scene);
        root.position.set(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z);

        const namePlane = this.createNameLabel(id);
        const { bg, fill, mat } = this.createHpBar(id);

        remote = {
          root, namePlane, hpBarBg: bg, hpBarFill: fill, hpBarMat: mat,
          targetPos: new Vector3(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z),
          targetRotY: state.rotationY,
          hp: state.hp,
          anims: new Map(),
          currentAnim: '',
        };
        this.remotePlayers.set(id, remote);

        // Load model async
        this.instantiateModel(state.team, root).then(anims => {
          if (remote) {
            remote.anims = anims;
            this.playAnim(remote, 'idle');
          }
        });
      } else {
        remote.targetPos.set(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z);
        remote.targetRotY = state.rotationY;
        remote.hp = state.hp;

        // Switch animation if changed
        const targetAnim = state.anim || 'idle';
        if (remote.currentAnim !== targetAnim) {
          this.playAnim(remote, targetAnim);
        }
      }
    }

    // Remove disconnected
    for (const [id, remote] of this.remotePlayers) {
      if (!this.network.players.has(id)) {
        remote.root.dispose(false, true);
        remote.namePlane.dispose();
        remote.hpBarBg.dispose();
        remote.hpBarFill.dispose();
        this.remotePlayers.delete(id);
      }
    }

    // Update positions
    for (const remote of this.remotePlayers.values()) {
      const dx = remote.targetPos.x - remote.root.position.x;
      const dy = remote.targetPos.y - remote.root.position.y;
      const dz = remote.targetPos.z - remote.root.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (dist > 5) {
        remote.root.position.copyFrom(remote.targetPos);
      } else {
        remote.root.position.x += dx * lerpFactor;
        remote.root.position.y += dy * lerpFactor;
        remote.root.position.z += dz * lerpFactor;
      }
      remote.root.rotation.y = remote.targetRotY;

      // Name above head
      const headY = remote.root.position.y + PLAYER_HEIGHT + 0.2;
      remote.namePlane.position.set(remote.root.position.x, headY + 0.25, remote.root.position.z);

      // HP bar
      remote.hpBarBg.position.set(remote.root.position.x, headY, remote.root.position.z);

      const hpPct = Math.max(0, remote.hp / MAX_HP);
      remote.hpBarFill.scaling.x = hpPct;
      remote.hpBarFill.position.x = -(1 - hpPct) * 0.38;

      if (hpPct > 0.5) {
        remote.hpBarMat.diffuseColor.set(0.2, 0.9, 0.2);
        remote.hpBarMat.emissiveColor.set(0.2, 0.9, 0.2);
      } else if (hpPct > 0.25) {
        remote.hpBarMat.diffuseColor.set(0.9, 0.9, 0.2);
        remote.hpBarMat.emissiveColor.set(0.9, 0.9, 0.2);
      } else {
        remote.hpBarMat.diffuseColor.set(0.9, 0.2, 0.2);
        remote.hpBarMat.emissiveColor.set(0.9, 0.2, 0.2);
      }
    }
  }
}
