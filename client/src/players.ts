import { Scene, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh, DynamicTexture, Plane } from '@babylonjs/core';
import { PlayerState, PLAYER_HEIGHT, MAX_HP } from 'shared';
import { NetworkClient } from './network.js';

interface RemotePlayer {
  mesh: Mesh;
  namePlane: Mesh;
  hpBarBg: Mesh;
  hpBarFill: Mesh;
  hpBarMat: StandardMaterial;
  targetPos: Vector3;
  targetRotY: number;
  hp: number;
}

export class PlayerRenderer {
  private remotePlayers = new Map<string, RemotePlayer>();
  private material: StandardMaterial;

  constructor(private scene: Scene, private network: NetworkClient) {
    this.material = new StandardMaterial('playerMat', scene);
    this.material.diffuseColor = new Color3(0.8, 0.2, 0.2);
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
    fill.position.z = -0.001; // slightly in front

    return { bg, fill, mat: fillMat };
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const lerpFactor = Math.min(1, dt * 25);

    for (const [id, state] of this.network.players) {
      let remote = this.remotePlayers.get(id);
      if (!remote) {
        const mesh = MeshBuilder.CreateCapsule(`player_${id}`, { height: PLAYER_HEIGHT, radius: 0.4 }, this.scene);
        mesh.material = this.material;
        mesh.position.set(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z);

        const namePlane = this.createNameLabel(id);
        const { bg, fill, mat } = this.createHpBar(id);

        remote = {
          mesh, namePlane, hpBarBg: bg, hpBarFill: fill, hpBarMat: mat,
          targetPos: new Vector3(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z),
          targetRotY: state.rotationY,
          hp: state.hp,
        };
        this.remotePlayers.set(id, remote);
      } else {
        remote.targetPos.set(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z);
        remote.targetRotY = state.rotationY;
        remote.hp = state.hp;
      }
    }

    // Remove disconnected
    for (const [id, remote] of this.remotePlayers) {
      if (!this.network.players.has(id)) {
        remote.mesh.dispose();
        remote.namePlane.dispose();
        remote.hpBarBg.dispose();
        remote.hpBarFill.dispose();
        this.remotePlayers.delete(id);
      }
    }

    // Update positions
    for (const remote of this.remotePlayers.values()) {
      // Snap if too far off (teleport/respawn), otherwise lerp
      const dx = remote.targetPos.x - remote.mesh.position.x;
      const dy = remote.targetPos.y - remote.mesh.position.y;
      const dz = remote.targetPos.z - remote.mesh.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (dist > 5) {
        // Snap immediately
        remote.mesh.position.copyFrom(remote.targetPos);
      } else {
        remote.mesh.position.x += dx * lerpFactor;
        remote.mesh.position.y += dy * lerpFactor;
        remote.mesh.position.z += dz * lerpFactor;
      }
      remote.mesh.rotation.y += (remote.targetRotY - remote.mesh.rotation.y) * lerpFactor;

      // Name above head
      remote.namePlane.position.copyFrom(remote.mesh.position);
      remote.namePlane.position.y += PLAYER_HEIGHT / 2 + 0.4;

      // HP bar below name
      remote.hpBarBg.position.copyFrom(remote.mesh.position);
      remote.hpBarBg.position.y += PLAYER_HEIGHT / 2 + 0.15;

      // Scale HP bar fill by health percentage (shrink from right)
      const hpPct = Math.max(0, remote.hp / MAX_HP);
      remote.hpBarFill.scaling.x = hpPct;
      remote.hpBarFill.position.x = -(1 - hpPct) * 0.38;

      // Color: green > yellow > red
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
