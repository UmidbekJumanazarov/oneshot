// ─── Bullet impacts ──────────────────────────────────────────────────
// Where the local player's bullet meets the map: a small dust puff,
// a couple of sparks and a bullet hole that stays on the wall.
//
// Cost is kept flat:
//   - one ray pick per shot, against map meshes only;
//   - two particle systems shared by every impact (manual emit);
//   - bullet holes are a ring buffer of instances of ONE plane mesh
//     (one draw call for all of them), the oldest is reused.

import {
  Scene, Vector3, Color4, Ray, Mesh, MeshBuilder, StandardMaterial, Color3,
  DynamicTexture, ParticleSystem, AbstractMesh, InstancedMesh, Space, Axis,
} from '@babylonjs/core';

const HOLE_POOL = 32;
const HOLE_SIZE = 0.09;

export interface ImpactHit {
  point: Vector3;
  normal: Vector3;
  distance: number;
}

export class ImpactEffects {
  private dust: ParticleSystem;
  private sparks: ParticleSystem;
  private hitPuff: ParticleSystem;
  private flashLocal: ParticleSystem;
  private flashRemote: ParticleSystem;
  private holeSource: Mesh;
  private holes: InstancedMesh[] = [];
  private holeIdx = 0;
  private mapSet = new Set<AbstractMesh>();
  private mapSetFor: AbstractMesh[] | null = null;
  private mapSetLen = -1;
  private isMapCache = new WeakMap<AbstractMesh, boolean>();
  private tmpRay = new Ray(Vector3.Zero(), Vector3.Forward(), 1);

  constructor(
    private scene: Scene,
    private getMapMeshes: () => AbstractMesh[],
    /** World positions of other players' bodies (to skip walls behind them). */
    private getBlockers: () => Iterable<{ x: number; y: number; z: number }>,
  ) {
    const soft = makeRadialTexture(scene, 'impactSoft', 64, false);
    const hard = makeRadialTexture(scene, 'impactSpark', 32, true);

    const dust = new ParticleSystem('impactDust', 120, scene);
    dust.particleTexture = soft;
    dust.emitter = Vector3.Zero();
    dust.minEmitBox = Vector3.Zero();
    dust.maxEmitBox = Vector3.Zero();
    dust.color1 = new Color4(0.62, 0.56, 0.48, 0.55);
    dust.color2 = new Color4(0.45, 0.42, 0.38, 0.45);
    dust.colorDead = new Color4(0.4, 0.38, 0.35, 0);
    dust.minSize = 0.08; dust.maxSize = 0.22;
    dust.minScaleX = 1; dust.maxScaleX = 1;
    dust.minLifeTime = 0.25; dust.maxLifeTime = 0.5;
    dust.minEmitPower = 0.6; dust.maxEmitPower = 1.6;
    dust.gravity = new Vector3(0, -1.5, 0);
    dust.emitRate = 0;
    dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    dust.addSizeGradient(0, 0.6);
    dust.addSizeGradient(1, 1.6);
    dust.start();
    this.dust = dust;

    const sparks = new ParticleSystem('impactSparks', 60, scene);
    sparks.particleTexture = hard;
    sparks.emitter = Vector3.Zero();
    sparks.minEmitBox = Vector3.Zero();
    sparks.maxEmitBox = Vector3.Zero();
    sparks.color1 = new Color4(1, 0.85, 0.45, 1);
    sparks.color2 = new Color4(1, 0.6, 0.2, 1);
    sparks.colorDead = new Color4(1, 0.3, 0, 0);
    sparks.minSize = 0.025; sparks.maxSize = 0.05;
    sparks.minLifeTime = 0.08; sparks.maxLifeTime = 0.18;
    sparks.minEmitPower = 3; sparks.maxEmitPower = 6;
    sparks.gravity = new Vector3(0, -9, 0);
    sparks.emitRate = 0;
    sparks.blendMode = ParticleSystem.BLENDMODE_ADD;
    sparks.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    sparks.start();
    this.sparks = sparks;

    // Hit on a player: short dark-red mist (no gore, reads well on any skin)
    const puff = new ParticleSystem('hitPuff', 80, scene);
    puff.particleTexture = soft;
    puff.emitter = Vector3.Zero();
    puff.minEmitBox = new Vector3(-0.04, -0.04, -0.04);
    puff.maxEmitBox = new Vector3(0.04, 0.04, 0.04);
    puff.color1 = new Color4(0.75, 0.08, 0.06, 0.85);
    puff.color2 = new Color4(0.5, 0.05, 0.04, 0.7);
    puff.colorDead = new Color4(0.3, 0.02, 0.02, 0);
    puff.minSize = 0.06; puff.maxSize = 0.16;
    puff.minLifeTime = 0.18; puff.maxLifeTime = 0.35;
    puff.minEmitPower = 0.8; puff.maxEmitPower = 2.0;
    puff.direction1 = new Vector3(-1, -0.3, -1);
    puff.direction2 = new Vector3(1, 1, 1);
    puff.gravity = new Vector3(0, -4, 0);
    puff.emitRate = 0;
    puff.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    puff.addSizeGradient(0, 0.7);
    puff.addSizeGradient(1, 1.5);
    puff.start();
    this.hitPuff = puff;

    // Muzzle flashes: one bright additive particle, ~50 ms.
    // The local one draws in rendering group 1 together with the first-person gun.
    this.flashLocal = makeFlash(scene, 'muzzleFlashLocal', hard, 0.22, 0.32);
    this.flashLocal.renderingGroupId = 1;
    this.flashRemote = makeFlash(scene, 'muzzleFlashRemote', hard, 0.35, 0.5);

    // Bullet hole: dark scorched centre fading to transparent
    const holeTex = new DynamicTexture('bulletHoleTex', { width: 64, height: 64 }, scene, true);
    const ctx = holeTex.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 64, 64);
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(10,8,6,1)');
    g.addColorStop(0.35, 'rgba(25,20,16,0.95)');
    g.addColorStop(0.6, 'rgba(45,38,30,0.55)');
    g.addColorStop(1, 'rgba(60,50,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    holeTex.update();
    holeTex.hasAlpha = true;

    const mat = new StandardMaterial('bulletHoleMat', scene);
    mat.diffuseTexture = holeTex;
    mat.useAlphaFromDiffuseTexture = true;
    mat.specularColor = Color3.Black();
    mat.backFaceCulling = false;
    mat.zOffset = -2;                       // stay on top of the wall, no z-fighting
    mat.transparencyMode = 2;               // MATERIAL_ALPHABLEND
    mat.freeze();

    const src = MeshBuilder.CreatePlane('bulletHoleSrc', { size: HOLE_SIZE }, scene);
    src.material = mat;
    src.isPickable = false;
    src.isVisible = false;                  // source only feeds the instances
    src.doNotSyncBoundingInfo = true;
    this.holeSource = src;
  }

  /** Ray from the shooter's eye. Returns the wall hit (or null) and shows the effects. */
  onShot(origin: Vector3, dir: Vector3, range: number): ImpactHit | null {
    const hit = this.pickMap(origin, dir, range);
    if (!hit) return null;
    if (this.blockedByPlayer(origin, dir, hit.distance)) return null;

    const p = hit.point;
    const n = hit.normal;

    (this.dust.emitter as Vector3).copyFrom(p).addInPlace(n.scale(0.03));
    this.dust.direction1 = n.add(new Vector3(-0.5, 0.2, -0.5));
    this.dust.direction2 = n.add(new Vector3(0.5, 0.8, 0.5));
    this.dust.manualEmitCount = 6;

    (this.sparks.emitter as Vector3).copyFrom(p).addInPlace(n.scale(0.02));
    this.sparks.direction1 = n.add(new Vector3(-0.7, -0.2, -0.7));
    this.sparks.direction2 = n.add(new Vector3(0.7, 0.7, 0.7));
    this.sparks.manualEmitCount = 3;

    this.placeHole(p, n);
    return hit;
  }

  /** Server-confirmed hit on a player at this point. */
  onPlayerHit(x: number, y: number, z: number, headshot: boolean): void {
    (this.hitPuff.emitter as Vector3).set(x, y, z);
    this.hitPuff.manualEmitCount = headshot ? 14 : 8;
  }

  /** Flash at the first-person muzzle. */
  muzzleFlashLocal(pos: Vector3): void {
    (this.flashLocal.emitter as Vector3).copyFrom(pos);
    this.flashLocal.manualEmitCount = 1;
  }

  /** Flash at another player's gun. */
  muzzleFlashRemote(pos: Vector3): void {
    (this.flashRemote.emitter as Vector3).copyFrom(pos);
    this.flashRemote.manualEmitCount = 1;
  }

  /** Remove all bullet holes (new map / new round). */
  clearHoles(): void {
    for (const h of this.holes) h.setEnabled(false);
  }

  dispose(): void {
    this.dust.dispose();
    this.sparks.dispose();
    this.hitPuff.dispose();
    this.flashLocal.dispose();
    this.flashRemote.dispose();
    for (const h of this.holes) h.dispose();
    this.holes = [];
    const mat = this.holeSource.material;
    this.holeSource.dispose();
    mat?.dispose(true, true);
  }

  // ── internals ──────────────────────────────────────────────────────

  private placeHole(p: Vector3, n: Vector3): void {
    let h: InstancedMesh;
    if (this.holes.length < HOLE_POOL) {
      h = this.holeSource.createInstance('bulletHole' + this.holes.length);
      h.isPickable = false;
      this.holes.push(h);
    } else {
      h = this.holes[this.holeIdx % HOLE_POOL];
      h.setEnabled(true);
    }
    this.holeIdx++;
    h.position.copyFrom(p).addInPlace(n.scale(0.004));
    // Face the plane along the surface normal, random roll so holes don't repeat
    h.rotationQuaternion = null;
    h.lookAt(p.add(n));
    h.rotate(Axis.Z, Math.random() * Math.PI * 2, Space.LOCAL);
    const s = 0.8 + Math.random() * 0.45;
    h.scaling.set(s, s, s);
  }

  private pickMap(origin: Vector3, dir: Vector3, range: number): ImpactHit | null {
    this.refreshMapSet();
    const ray = this.tmpRay;
    ray.origin.copyFrom(origin);
    ray.direction.copyFrom(dir);
    ray.length = range;
    const pick = this.scene.pickWithRay(ray, (m) => this.isMapMesh(m), false);
    if (!pick || !pick.hit || !pick.pickedPoint) return null;
    const normal = pick.getNormal(true, true);
    if (!normal) return null;
    // Normal should face the shooter
    if (Vector3.Dot(normal, dir) > 0) normal.scaleInPlace(-1);
    return { point: pick.pickedPoint.clone(), normal, distance: pick.distance };
  }

  private refreshMapSet(): void {
    const list = this.getMapMeshes();
    if (list === this.mapSetFor && list.length === this.mapSetLen) return;
    this.mapSet = new Set(list);
    this.mapSetFor = list;
    this.mapSetLen = list.length;
    this.isMapCache = new WeakMap();
  }

  /** Map meshes and their children (glTF props are registered by root node). */
  private isMapMesh(m: AbstractMesh): boolean {
    if (!m.isEnabled() || !m.isVisible) return false;
    const cached = this.isMapCache.get(m);
    if (cached !== undefined) return cached;
    let node: any = m;
    let ok = false;
    for (let i = 0; i < 6 && node; i++) {
      if (this.mapSet.has(node)) { ok = true; break; }
      node = node.parent;
    }
    this.isMapCache.set(m, ok);
    return ok;
  }

  /** A player body between the shooter and the wall: no hole behind them. */
  private blockedByPlayer(origin: Vector3, dir: Vector3, maxDist: number): boolean {
    for (const b of this.getBlockers()) {
      // Body centre ~0.8 m below the eye position the server reports
      const cx = b.x - origin.x, cy = (b.y - 0.8) - origin.y, cz = b.z - origin.z;
      const along = cx * dir.x + cy * dir.y + cz * dir.z;
      if (along <= 0 || along >= maxDist) continue;
      const px = cx - dir.x * along, py = cy - dir.y * along, pz = cz - dir.z * along;
      // Capsule-ish: 0.45 m sideways, 1.0 m vertically
      if (px * px + pz * pz < 0.45 * 0.45 && Math.abs(py) < 1.0) return true;
    }
    return false;
  }
}

function makeRadialTexture(scene: Scene, name: string, size: number, hardCore: boolean): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  if (hardCore) {
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.update();
  tex.hasAlpha = true;
  return tex;
}

function makeFlash(scene: Scene, name: string, tex: DynamicTexture, minSize: number, maxSize: number): ParticleSystem {
  const ps = new ParticleSystem(name, 8, scene);
  ps.particleTexture = tex;
  ps.emitter = Vector3.Zero();
  ps.minEmitBox = Vector3.Zero();
  ps.maxEmitBox = Vector3.Zero();
  ps.color1 = new Color4(1, 0.92, 0.6, 1);
  ps.color2 = new Color4(1, 0.75, 0.35, 1);
  ps.colorDead = new Color4(1, 0.5, 0.1, 0);
  ps.minSize = minSize; ps.maxSize = maxSize;
  ps.minLifeTime = 0.04; ps.maxLifeTime = 0.06;
  ps.minEmitPower = 0; ps.maxEmitPower = 0;
  ps.direction1 = Vector3.Zero();
  ps.direction2 = Vector3.Zero();
  ps.gravity = Vector3.Zero();
  ps.minAngularSpeed = 0; ps.maxAngularSpeed = 0;
  ps.minInitialRotation = 0; ps.maxInitialRotation = Math.PI * 2;
  ps.emitRate = 0;
  ps.blendMode = ParticleSystem.BLENDMODE_ADD;
  ps.start();
  return ps;
}
