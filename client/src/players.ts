import { Scene, MeshBuilder, StandardMaterial, Color3, Vector3, Mesh } from '@babylonjs/core';
import { PlayerState, PLAYER_HEIGHT, TICK_MS } from 'shared';
import { NetworkClient } from './network.js';

interface RemotePlayer {
  mesh: Mesh;
  targetPos: Vector3;
  targetRotY: number;
}

export class PlayerRenderer {
  private remotePlayers = new Map<string, RemotePlayer>();
  private material: StandardMaterial;

  constructor(private scene: Scene, private network: NetworkClient) {
    this.material = new StandardMaterial('playerMat', scene);
    this.material.diffuseColor = new Color3(0.8, 0.2, 0.2);
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    // Lerp speed: reach target in ~1 tick (33ms). Higher = snappier.
    const lerpFactor = Math.min(1, dt * 20);

    // Add/update remote players from network state
    for (const [id, state] of this.network.players) {
      let remote = this.remotePlayers.get(id);
      if (!remote) {
        const mesh = MeshBuilder.CreateCapsule(`player_${id}`, { height: PLAYER_HEIGHT, radius: 0.4 }, this.scene);
        mesh.material = this.material;
        mesh.position.set(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z);
        remote = {
          mesh,
          targetPos: new Vector3(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z),
          targetRotY: state.rotationY,
        };
        this.remotePlayers.set(id, remote);
      } else {
        remote.targetPos.set(state.position.x, state.position.y - PLAYER_HEIGHT / 2, state.position.z);
        remote.targetRotY = state.rotationY;
      }
    }

    // Remove disconnected players
    for (const [id, remote] of this.remotePlayers) {
      if (!this.network.players.has(id)) {
        remote.mesh.dispose();
        this.remotePlayers.delete(id);
      }
    }

    // Lerp toward target — fast and smooth
    for (const remote of this.remotePlayers.values()) {
      remote.mesh.position.x += (remote.targetPos.x - remote.mesh.position.x) * lerpFactor;
      remote.mesh.position.y += (remote.targetPos.y - remote.mesh.position.y) * lerpFactor;
      remote.mesh.position.z += (remote.targetPos.z - remote.mesh.position.z) * lerpFactor;
      remote.mesh.rotation.y += (remote.targetRotY - remote.mesh.rotation.y) * lerpFactor;
    }
  }
}
