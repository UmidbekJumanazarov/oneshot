import { Scene, MeshBuilder, StandardMaterial, DynamicTexture, Color3, Vector3, Mesh, TransformNode, AssetContainer, AnimationGroup } from '@babylonjs/core';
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
  runAnim: AnimationGroup | null;
  isPlaying: boolean;
  currentAnim: string;
}

export class PlayerRenderer {
  private remotePlayers = new Map<string, RemotePlayer>();

  constructor(private scene: Scene, private network: NetworkClient, private models: AssetContainer[]) {}

  private playAnim(remote: RemotePlayer, name: string): void {
    const shouldPlay = (name === 'walk' || name === 'sprint' || name === 'crouch-walk');
    if (shouldPlay && !remote.isPlaying && remote.runAnim) {
      remote.runAnim.start(true);
      remote.isPlaying = true;
    } else if (!shouldPlay && remote.isPlaying && remote.runAnim) {
      remote.runAnim.stop();
      remote.runAnim.reset();
      remote.isPlaying = false;
    }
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

  private instantiateModel(team: number, root: TransformNode): AnimationGroup | null {
    const container = this.models[team] || this.models[0];
    const instance = container.instantiateModelsToScene(
      (name) => `${name}_${root.name}`,
      false,
      { doNotInstantiate: false }
    );

    const wrapper = new TransformNode(`modelWrapper_${root.name}`, this.scene);
    wrapper.parent = root;
    wrapper.position.setAll(0);
    wrapper.rotation.setAll(0);
    wrapper.scaling.setAll(1);

    for (const node of instance.rootNodes) {
      node.parent = wrapper;
    }
    root.scaling.setAll(1.0);

    // Get the run/walk animation
    let runAnim: AnimationGroup | null = null;
    for (const ag of instance.animationGroups) {
      ag.stop();
      if (!runAnim) runAnim = ag; // take first animation
    }
    return runAnim;
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const lerpFactor = Math.min(1, dt * 25);

    for (const [id, state] of this.network.players) {
      let remote = this.remotePlayers.get(id);
      if (!remote) {
        const root = new TransformNode(`playerRoot_${id}`, this.scene);
        root.position.set(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z);

        const runAnim = this.instantiateModel(state.team, root);

        const namePlane = this.createNameLabel(id);
        const { bg, fill, mat } = this.createHpBar(id);

        remote = {
          root, namePlane, hpBarBg: bg, hpBarFill: fill, hpBarMat: mat,
          targetPos: new Vector3(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z),
          targetRotY: state.rotationY,
          hp: state.hp,
          runAnim,
          isPlaying: false,
          currentAnim: '',
        };
        this.remotePlayers.set(id, remote);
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
