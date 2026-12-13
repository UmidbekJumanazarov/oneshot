// ─── Map atmosphere ──────────────────────────────────────────────────
// Light weather around the camera, picked by map name:
//   fy_iceworld → falling snow
//   anything else → slow drifting dust motes in the sunlight
//
// One particle system, emitted in a box that follows the camera, so the
// cost does not depend on map size. Off on Low, fewer particles on Medium.

import { Scene, Camera, Vector3, Color4, ParticleSystem, DynamicTexture, Observer } from '@babylonjs/core';
import type { GfxLevel } from './gfxSettings.js';

type Kind = 'snow' | 'dust';

export class Atmosphere {
  private ps: ParticleSystem | null = null;
  private kind: Kind | null = null;
  private level: GfxLevel | null = null;
  private follow: Observer<Scene> | null = null;
  private tex: DynamicTexture | null = null;

  constructor(private scene: Scene, private camera: Camera) {}

  /** Re-evaluate after a map load or a quality change. */
  update(mapName: string | null | undefined, level: GfxLevel): void {
    const kind: Kind = (mapName || '').toLowerCase().includes('ice') ? 'snow' : 'dust';
    if (level === 'low') { this.stop(); this.level = level; return; }
    if (this.ps && kind === this.kind && level === this.level) return;
    this.stop();
    this.kind = kind;
    this.level = level;
    this.ps = kind === 'snow' ? this.makeSnow(level) : this.makeDust(level);
    // Emit around the camera (particles live in world space, so they don't
    // swim with the view when you turn).
    const emitter = this.ps.emitter as Vector3;
    emitter.copyFrom(this.camera.position);
    this.follow = this.scene.onBeforeRenderObservable.add(() => {
      emitter.copyFrom(this.camera.position);
    });
    this.ps.start();
  }

  dispose(): void {
    this.stop();
    this.tex?.dispose();
    this.tex = null;
  }

  private stop(): void {
    if (this.follow) { this.scene.onBeforeRenderObservable.remove(this.follow); this.follow = null; }
    if (this.ps) { this.ps.dispose(false); this.ps = null; }
    this.kind = null;
  }

  private texture(): DynamicTexture {
    if (this.tex) return this.tex;
    const size = 32;
    const tex = new DynamicTexture('atmoFlake', { width: size, height: size }, this.scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    tex.update();
    tex.hasAlpha = true;
    this.tex = tex;
    return tex;
  }

  private makeSnow(level: GfxLevel): ParticleSystem {
    const count = level === 'high' ? 900 : 450;
    const ps = new ParticleSystem('atmoSnow', count, this.scene);
    ps.particleTexture = this.texture();
    ps.emitter = Vector3.Zero();
    ps.minEmitBox = new Vector3(-18, 6, -18);
    ps.maxEmitBox = new Vector3(18, 12, 18);
    ps.color1 = new Color4(1, 1, 1, 0.9);
    ps.color2 = new Color4(0.9, 0.95, 1, 0.75);
    ps.colorDead = new Color4(1, 1, 1, 0);
    ps.minSize = 0.04; ps.maxSize = 0.09;
    ps.minLifeTime = 5; ps.maxLifeTime = 8;
    ps.emitRate = count / 6.5;
    ps.direction1 = new Vector3(-0.35, -1, -0.2);
    ps.direction2 = new Vector3(0.35, -1, 0.3);
    ps.minEmitPower = 1.2; ps.maxEmitPower = 2.0;
    ps.gravity = Vector3.Zero();
    ps.minAngularSpeed = -1; ps.maxAngularSpeed = 1;
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.preWarmCycles = 120;
    ps.preWarmStepOffset = 5;
    return ps;
  }

  private makeDust(level: GfxLevel): ParticleSystem {
    const count = level === 'high' ? 260 : 140;
    const ps = new ParticleSystem('atmoDust', count, this.scene);
    ps.particleTexture = this.texture();
    ps.emitter = Vector3.Zero();
    ps.minEmitBox = new Vector3(-12, -1.5, -12);
    ps.maxEmitBox = new Vector3(12, 4, 12);
    ps.color1 = new Color4(1, 0.93, 0.78, 0.35);
    ps.color2 = new Color4(1, 0.88, 0.7, 0.22);
    ps.colorDead = new Color4(1, 0.9, 0.75, 0);
    ps.minSize = 0.02; ps.maxSize = 0.05;
    ps.minLifeTime = 6; ps.maxLifeTime = 10;
    ps.emitRate = count / 8;
    ps.direction1 = new Vector3(-0.15, -0.05, -0.15);
    ps.direction2 = new Vector3(0.15, 0.08, 0.15);
    ps.minEmitPower = 0.1; ps.maxEmitPower = 0.3;
    ps.gravity = Vector3.Zero();
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.preWarmCycles = 120;
    ps.preWarmStepOffset = 5;
    return ps;
  }
}
