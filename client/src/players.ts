import { Scene, MeshBuilder, StandardMaterial, DynamicTexture, Texture, Color3, Vector3, Mesh, TransformNode, AssetContainer, AnimationGroup, Quaternion, Ray } from '@babylonjs/core';
import { AdvancedDynamicTexture, TextBlock, Rectangle } from '@babylonjs/gui';
import {
  PlayerState, PLAYER_HEIGHT, PLAYER_RADIUS, MAX_HP,
  HITBOX_HEAD_RADIUS, HITBOX_HEAD_TOP_Y, HITBOX_HEAD_BOT_Y,
  HITBOX_TORSO_RADIUS, HITBOX_TORSO_TOP_Y, HITBOX_TORSO_BOT_Y,
  HITBOX_LEGS_RADIUS, HITBOX_LEGS_TOP_Y, HITBOX_LEGS_BOT_Y,
  HITBOX_OFFSET_X_LOCAL, HITBOX_OFFSET_Z_LOCAL,
} from 'shared';
import { NetworkClient } from './network.js';
import { playShootAt } from './audio.js';
import { getGlowLayer, getMapMeshes } from './map.js';

export interface RemotePlayer {
  root: TransformNode;
  namePlane: Mesh;
  hpBarBg: Mesh;
  hpBarFill: Mesh;
  hpBarMat: StandardMaterial;
  // Debug visualization of the server-side hit capsule (cylinder/wireframe)
  serverCapsule?: Mesh;
  hitboxes: { mesh: Mesh; bone: TransformNode | null; bodyPart: 'head' | 'torso' | 'legs'; offsetY?: number; childBone?: TransformNode | null }[];
  bones: { head: TransformNode | null; spine: TransformNode | null; hips: TransformNode | null; leftFoot: TransformNode | null; rightFoot: TransformNode | null };
  bodyMeshes: Mesh[];
  skeleton: any | null;
  // Inst rootNodes (children of root) — we shift these per-frame to keep the
  // visible mesh centered on root, compensating for Hip animation offset
  // without moving root itself (preserves rotation pivot).
  instNodes: TransformNode[];
  // Their local positions AFTER the bind-pose centering at spawn (the base
  // we add the per-frame compensation to).
  baseInstX: number[];
  baseInstZ: number[];
  targetPos: Vector3;
  targetRotY: number;
  hp: number;
  anims: Map<string, AnimationGroup>;
  currentAnim: string;
  deathTime: number; // performance.now() when died, 0 if alive
  feetLift: number; // y offset to make feet touch ground
}

let DEBUG_HITBOXES = false;
let DEBUG_SERVER_CAPSULE = false;
// Runtime-tunable hitbox offsets - F5/F6/F7/F8 adjusts at runtime so the user
// can dial them in by visual feedback (F3 debug). Initialized from constants.
let runtimeHitboxOffsetX = HITBOX_OFFSET_X_LOCAL;
let runtimeHitboxOffsetZ = HITBOX_OFFSET_Z_LOCAL;
// F9/F10 rotates the offset frame. Useful if model's "forward" axis differs
// from the rotationY frame used by the server (e.g. by 180°).
let runtimeYawOffset = 0;

export class PlayerRenderer {
  private remotePlayers = new Map<string, RemotePlayer>();
  // Reusable temp vectors to avoid allocations in hot update loop
  private static readonly tmpDir = new Vector3();
  private static readonly tmpAxis = new Vector3();
  private static readonly UP_AXIS = Vector3.Up();
  private static readonly tmpRayOrigin = new Vector3();
  private static readonly tmpRay = new Ray(new Vector3(), new Vector3(), 1);
  // Name-tag occlusion is throttled (not every frame) - last check timestamps per id
  private nameOccludeNext = new Map<string, number>();
  // Per-player cull state for hysteresis (prevents flicker at threshold boundaries)
  private cullState = new Map<string, { far: boolean; behind: boolean }>();
  // Lazily-loaded team textures (one per team)
  private teamTextures: (Texture | null)[] = [null, null];
  // Lazily-created Babylon GUI fullscreen overlay - shared by all name labels
  private guiTexture: AdvancedDynamicTexture | null = null;
  // Map of player id -> their GUI controls (so we can dispose on player remove)
  private nameControls = new Map<string, Rectangle>();
  // GUI HP bars (per player id): bg + fill rectangles
  private hpBarControls = new Map<string, { bg: Rectangle; fill: Rectangle }>();

  private getTeamTexture(team: number): Texture {
    if (!this.teamTextures[team]) {
      const path = team === 0
        ? '/models/Textures/cyborgFemaleA.png'
        : '/models/Textures/skaterFemaleA.png';
      // invertY=false matches glTF UV convention (same fix as main.ts)
      const tex = new Texture(path, this.scene, false, false);
      tex.anisotropicFilteringLevel = 8;
      this.teamTextures[team] = tex;
    }
    return this.teamTextures[team]!;
  }

  getRemotePlayers() { return this.remotePlayers; }

  constructor(private scene: Scene, private network: NetworkClient, private models: AssetContainer[]) {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        DEBUG_HITBOXES = !DEBUG_HITBOXES;
        let count = 0;
        for (const r of this.remotePlayers.values()) {
          for (const hb of r.hitboxes) {
            hb.mesh.setEnabled(DEBUG_HITBOXES);
            hb.mesh.visibility = DEBUG_HITBOXES ? 1 : 0;
            hb.mesh.isVisible = DEBUG_HITBOXES;
            if (DEBUG_HITBOXES && count < 3) {
              const p = hb.mesh.getAbsolutePosition();
              const s = hb.mesh.scaling;
              console.log(`hitbox ${hb.mesh.name}: pos(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}) scale(${s.x.toFixed(2)})`);
            }
            count++;
          }
        }
        console.log('Debug hitboxes:', DEBUG_HITBOXES, 'total:', count, 'players:', this.remotePlayers.size);
      }
      if (e.key === 'F3') {
        e.preventDefault();
        DEBUG_SERVER_CAPSULE = !DEBUG_SERVER_CAPSULE;
        for (const r of this.remotePlayers.values()) {
          if (r.serverCapsule) {
            // serverCapsule is actually a TransformNode parent of head/torso/legs meshes
            const node = r.serverCapsule as unknown as TransformNode;
            for (const child of node.getChildMeshes()) {
              child.isVisible = DEBUG_SERVER_CAPSULE;
            }
          }
        }
        // Dump per-player diagnostics so we can spot team-specific differences
        if (DEBUG_SERVER_CAPSULE) {
          for (const [id, state] of this.network.players) {
            const r = this.remotePlayers.get(id);
            const hipPos = r?.bones.hips?.getAbsolutePosition();
            // Compute actual mesh bounding center in world space
            let meshCenter = { x: 0, y: 0, z: 0 };
            if (r && r.bodyMeshes.length > 0) {
              let cx = 0, cy = 0, cz = 0, n = 0;
              for (const m of r.bodyMeshes) {
                m.computeWorldMatrix(true);
                const bb = m.getBoundingInfo().boundingBox.centerWorld;
                cx += bb.x; cy += bb.y; cz += bb.z; n++;
              }
              if (n > 0) meshCenter = { x: cx/n, y: cy/n, z: cz/n };
            }
            console.log(
              `[hbdbg] ${state.username || id} team:${state.team}`,
              `serverPos:(${state.position.x.toFixed(2)},${state.position.y.toFixed(2)},${state.position.z.toFixed(2)})`,
              `clientRoot:(${r?.root.position.x.toFixed(2)},${r?.root.position.y.toFixed(2)},${r?.root.position.z.toFixed(2)})`,
              `hipWorld:(${hipPos?.x.toFixed(2)},${hipPos?.y.toFixed(2)},${hipPos?.z.toFixed(2)})`,
              `meshCenter:(${meshCenter.x.toFixed(2)},${meshCenter.y.toFixed(2)},${meshCenter.z.toFixed(2)})`,
            );
          }
        }
        console.log('Debug server hitbox:', DEBUG_SERVER_CAPSULE);
      }
      // F5/F6: nudge hitbox left/right; F7/F8: nudge backward/forward
      const STEP = 0.02;
      if (e.key === 'F5') { e.preventDefault(); runtimeHitboxOffsetX -= STEP; console.log('hitbox offset X (left/right):', runtimeHitboxOffsetX.toFixed(3), 'Z:', runtimeHitboxOffsetZ.toFixed(3)); }
      if (e.key === 'F6') { e.preventDefault(); runtimeHitboxOffsetX += STEP; console.log('hitbox offset X (left/right):', runtimeHitboxOffsetX.toFixed(3), 'Z:', runtimeHitboxOffsetZ.toFixed(3)); }
      if (e.key === 'F7') { e.preventDefault(); runtimeHitboxOffsetZ -= STEP; console.log('hitbox offset Z (back/fwd):', runtimeHitboxOffsetZ.toFixed(3), 'X:', runtimeHitboxOffsetX.toFixed(3)); }
      if (e.key === 'F8') { e.preventDefault(); runtimeHitboxOffsetZ += STEP; console.log('hitbox offset Z (back/fwd):', runtimeHitboxOffsetZ.toFixed(3), 'X:', runtimeHitboxOffsetX.toFixed(3)); }
      // F9/F10: rotate offset frame ±0.1 rad (~5.7°) - to match model's "forward"
      const YAW_STEP = 0.1;
      if (e.key === 'F9')  { e.preventDefault(); runtimeYawOffset -= YAW_STEP; console.log('yaw offset:', runtimeYawOffset.toFixed(3), 'rad =', (runtimeYawOffset * 180 / Math.PI).toFixed(1), '°'); }
      if (e.key === 'F10') { e.preventDefault(); runtimeYawOffset += YAW_STEP; console.log('yaw offset:', runtimeYawOffset.toFixed(3), 'rad =', (runtimeYawOffset * 180 / Math.PI).toFixed(1), '°'); }
    });
  }

  private playAnim(remote: RemotePlayer, name: string): void {
    if (remote.currentAnim === name) return;

    const next = remote.anims.get(name);
    if (!next) return;

    const current = remote.anims.get(remote.currentAnim);
    if (current) {
      current.stop();
    }

    const speedRatio = name === 'sprint' ? 1.3 : (name === 'walk' || name === 'crouch-walk' ? 1.0 : 1.0);
    if (name === 'die') {
      // Death plays once, freezes on last frame (lying on ground)
      next.start(false, 1.0);
      const onEnd = next.onAnimationEndObservable.add(() => {
        next.pause();
        next.onAnimationEndObservable.remove(onEnd);
      });
    } else {
      next.start(true, speedRatio);
    }
    remote.currentAnim = name;
  }

  private createNameLabel(id: string, team: number, username: string): Mesh {
    // Lazily create the shared GUI overlay (fullscreen advanced dynamic texture)
    if (!this.guiTexture) {
      this.guiTexture = AdvancedDynamicTexture.CreateFullscreenUI('nameLabelsUI', true, this.scene);
      this.guiTexture.idealWidth = 1280; // logical resolution for control sizes
    }

    // Invisible anchor mesh attached at the label position - GUI control links to it
    const anchor = MeshBuilder.CreatePlane(`nameAnchor_${id}`, { width: 0.01, height: 0.01 }, this.scene);
    anchor.isVisible = false;
    anchor.isPickable = false;

    // GUI: rounded background + text
    const bgColor = team === 0 ? '#1f5c8a' : '#8a2f24';
    const textColor = team === 0 ? '#7fcfff' : '#ff8b80';

    const wrap = new Rectangle(`nameWrap_${id}`);
    wrap.width = '90px';
    wrap.height = '16px';
    wrap.thickness = 1;
    wrap.color = textColor; // border
    wrap.background = bgColor;
    wrap.alpha = 0.85;
    wrap.cornerRadius = 2;

    const label = new TextBlock(`nameText_${id}`, username || `Player ${id}`);
    label.color = '#ffffff';
    label.fontSize = 10;
    label.fontFamily = 'JetBrains Mono, monospace';
    label.fontWeight = '700';
    wrap.addControl(label);

    this.guiTexture.addControl(wrap);
    wrap.linkWithMesh(anchor);
    wrap.linkOffsetY = -14; // name center sits 14px above anchor

    this.nameControls.set(id, wrap);

    // GUI HP bar - stacked snugly under name, same width
    const hpBg = new Rectangle(`hpBg_${id}`);
    hpBg.width = '90px';
    hpBg.height = '6px';
    hpBg.thickness = 1;
    hpBg.color = '#000';
    hpBg.background = '#1a1a1a';
    hpBg.cornerRadius = 1;
    hpBg.alpha = 0.9;

    const hpFill = new Rectangle(`hpFill_${id}`);
    hpFill.width = '88px'; // inset 1px each side
    hpFill.height = '4px';
    hpFill.thickness = 0;
    hpFill.background = '#3eb84d';
    hpFill.horizontalAlignment = 0;
    hpFill.cornerRadius = 1;
    hpBg.addControl(hpFill);

    this.guiTexture.addControl(hpBg);
    hpBg.linkWithMesh(anchor);
    hpBg.linkOffsetY = -3; // bar top edge meets name bottom edge (no gap)

    this.hpBarControls.set(id, { bg: hpBg, fill: hpFill });

    return anchor;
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
    fillMat.diffuseColor = new Color3(0, 0, 0);
    fillMat.emissiveColor = new Color3(0.2, 0.9, 0.2);
    fillMat.specularColor = new Color3(0, 0, 0);
    fillMat.disableLighting = true;
    fillMat.backFaceCulling = false;
    fill.material = fillMat;
    fill.parent = bg;
    fill.position.z = -0.001;

    // Exclude from glow so HP bar doesn't bloom out
    const gl = getGlowLayer();
    if (gl) {
      gl.addExcludedMesh(bg);
      gl.addExcludedMesh(fill);
    }

    return { bg, fill, mat: fillMat };
  }

  private async instantiateModel(team: number, root: TransformNode): Promise<{ anims: Map<string, AnimationGroup>; bones: { head: TransformNode | null; spine: TransformNode | null; hips: TransformNode | null; leftFoot: TransformNode | null; rightFoot: TransformNode | null }; bodyMeshes: Mesh[]; skeleton: any | null; mainMesh: Mesh | null; feetLift: number; instNodes: TransformNode[]; baseInstX: number[]; baseInstZ: number[] }> {
    // Use shared AssetContainer (loaded once in main.ts) - clones meshes/skeletons/animations
    const container = this.models[0]; // single model for both teams for now
    const inst = container.instantiateModelsToScene(name => name, false, { doNotInstantiate: false });

    const bodyMeshes: Mesh[] = [];
    let mainMesh: Mesh | null = null;
    for (const node of inst.rootNodes) {
      node.parent = root;
      const childMeshes = node.getChildMeshes();
      for (const m of childMeshes) {
        if (m.getTotalVertices && m.getTotalVertices() > 0) {
          bodyMeshes.push(m as Mesh);
          if (!mainMesh) mainMesh = m as Mesh;
        }
      }
    }
    // Scale: width 0.52 matches PLAYER_RADIUS=0.43 on server,
    // height 0.58 makes the character look proper height (not stunted).
    root.scaling.set(0.52, 0.56, 0.52);

    // (mesh centering moved below, after animations are stopped, so bind pose is stable)

    // feetLift is calculated below from actual foot bone world Y once skeleton
    // is in T-pose (before any animations have moved hips).
    let feetLift = 0.1;

    const skeleton = inst.skeletons[0] || null;

    const anims = new Map<string, AnimationGroup>();
    for (const ag of inst.animationGroups) {
      ag.stop();
      ag.reset();
      // Force all bones back to bind pose by manually evaluating frame 0
      try { (ag as any).goToFrame?.(0); } catch {}
      if (ag.name === 'T' || ag.name.startsWith('T_')) continue;
      // Strip root-motion (Hips translation) from ALL anims. Also strip from
      // Armature, Root, RootNode and any node whose name contains 'Hips'.
      const toRemove = ag.targetedAnimations.filter((ta: any) => {
        const targetName = (ta.target?.name || '').toLowerCase();
        const prop = (ta.animation.targetProperty || '').toLowerCase();
        const isHipOrRoot =
          targetName.includes('hips') ||
          targetName === 'armature' ||
          targetName === 'root' ||
          targetName === 'rootnode' ||
          targetName === 'sketchfab_model' ||
          targetName.endsWith(':hips') ||
          targetName.startsWith('hipsctrl');
        const isPositionLike = prop.includes('position') || prop.includes('translation');
        return isHipOrRoot && isPositionLike;
      });
      for (const ta of toRemove) {
        ag.removeTargetedAnimation(ta.animation);
      }
      // Debug: log what remains targeting Hips/Armature
      if ((window as any).__bonesDebug) {
        const remain = ag.targetedAnimations.filter((ta: any) => {
          const n = (ta.target?.name || '').toLowerCase();
          return n.includes('hip') || n.includes('armature') || n.includes('root');
        });
        if (remain.length > 0) {
          console.log(`anim ${ag.name} still targets:`, remain.map((ta: any) => `${ta.target?.name}.${ta.animation.targetProperty}`));
        }
      }
    }

    // Now that animations are stopped, measure mesh bounds in BIND POSE
    // and shift rootNodes so visual mesh center = root world position.
    // Force skeleton back to rest pose so mesh bounds are deterministic.
    if (skeleton && (skeleton as any).returnToRest) {
      (skeleton as any).returnToRest();
    }
    root.computeWorldMatrix(true);
    for (const m of bodyMeshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo({ applySkeleton: true });
    }
    {
      let cx = 0, cz = 0, n = 0;
      for (const m of bodyMeshes) {
        const bb = m.getBoundingInfo().boundingBox.centerWorld;
        cx += bb.x; cz += bb.z; n++;
      }
      if (n > 0) {
        const meshCx = cx / n;
        const meshCz = cz / n;
        const offX = root.position.x - meshCx;
        const offZ = root.position.z - meshCz;
        for (const node of inst.rootNodes) {
          (node as any).position.x += offX / Math.max(0.001, root.scaling.x);
          (node as any).position.z += offZ / Math.max(0.001, root.scaling.z);
        }
      }
    }

    const findAnim = (...keywords: string[]): AnimationGroup | null => {
      for (const kw of keywords) {
        for (const ag of inst.animationGroups) {
          if (ag.name === 'T' || ag.name.startsWith('T_')) continue;
          if (ag.name.includes(kw)) return ag;
        }
      }
      return null;
    };
    const idleAnim = findAnim('idle', 'Idle');
    const runForward = findAnim('run_forward', 'run', 'Run', 'walk');
    const runBackward = findAnim('run_backward', 'back', 'Back');
    const runLeft = findAnim('run_left', 'strafe_left', 'left', 'Left');
    const runRight = findAnim('run_right', 'strafe_right', 'right', 'Right');
    const dieAnim = findAnim('death', 'die', 'Death');
    const jumpAnim = findAnim('Jump', 'jump');

    // Log available anim names once per player (helps spot missing dirs in the glb)
    if (!(globalThis as any).__loggedAnims) {
      (globalThis as any).__loggedAnims = true;
      console.log('[Player anims found]:', {
        forward: runForward?.name,
        backward: runBackward?.name,
        left: runLeft?.name,
        right: runRight?.name,
        die: dieAnim?.name,
        jump: jumpAnim?.name,
      });
    }

    if (idleAnim) {
      anims.set('idle', idleAnim);
      anims.set('holding-both', idleAnim);
      anims.set('holding-both-shoot', idleAnim);
      anims.set('crouch', idleAnim);
    }
    if (dieAnim) anims.set('die', dieAnim);
    else if (idleAnim) anims.set('die', idleAnim);
    if (runForward) {
      anims.set('run_forward', runForward);
      anims.set('walk', runForward);
      anims.set('sprint', runForward);
      anims.set('crouch-walk', runForward);
      // Fallbacks - if dedicated directional anim not in glb, reuse forward
      if (!runBackward) anims.set('run_backward', runForward);
      if (!runLeft) anims.set('run_left', runForward);
      if (!runRight) anims.set('run_right', runForward);
    }
    if (runBackward) anims.set('run_backward', runBackward);
    if (runLeft) anims.set('run_left', runLeft);
    if (runRight) anims.set('run_right', runRight);
    if (jumpAnim) anims.set('Jump', jumpAnim);
    // Find bones for hitbox attachment
    const allDescendants = root.getDescendants(false);
    const findBone = (kw: string) => {
      const node = allDescendants.find(n => n.name.includes(kw)) as TransformNode | undefined;
      return node || null;
    };
    const bones = {
      head: findBone('Head'),
      spine: findBone('Spine2') || findBone('Spine1') || findBone('Spine'),
      hips: findBone('Hips'),
      leftFoot: findBone('LeftToeBase') || findBone('LeftFoot'),
      rightFoot: findBone('RightToeBase') || findBone('RightFoot'),
    };

    // Note: model centering removed - we now rely solely on the
    // HITBOX_OFFSET_X_LOCAL / HITBOX_OFFSET_Z_LOCAL constants in shared/constants.
    // Adjust those if the hit volumes don't align with the visual mesh.

    // Auto-compute feetLift: lowest foot Y relative to root must be 0 so that
    // when root.y = server's bottom-of-capsule Y, the feet sit on the ground.
    // We need the world matrices fresh - force compute on root chain.
    root.computeWorldMatrix(true);
    bones.leftFoot?.computeWorldMatrix(true);
    // Auto-compute feetLift in bind pose (animations not yet started).
    root.computeWorldMatrix(true);
    bones.leftFoot?.computeWorldMatrix(true);
    bones.rightFoot?.computeWorldMatrix(true);
    if (bones.leftFoot || bones.rightFoot) {
      const lY = bones.leftFoot?.getAbsolutePosition().y ?? Infinity;
      const rY = bones.rightFoot?.getAbsolutePosition().y ?? Infinity;
      const lowestFootWorldY = Math.min(lY, rY);
      feetLift = -lowestFootWorldY;
      if (!isFinite(feetLift) || feetLift < -0.5 || feetLift > 1.5) feetLift = 0.1;
    }

    // Snapshot instNodes' local XZ AFTER the bind-pose centering above.
    const instNodes: TransformNode[] = [];
    const baseInstX: number[] = [];
    const baseInstZ: number[] = [];
    for (const node of inst.rootNodes) {
      instNodes.push(node as TransformNode);
      baseInstX.push((node as any).position.x);
      baseInstZ.push((node as any).position.z);
    }

    return { anims, bones, bodyMeshes, skeleton, mainMesh, feetLift, instNodes, baseInstX, baseInstZ };
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const lerpFactor = Math.min(1, dt * 25);

    for (const [id, state] of this.network.players) {
      let remote = this.remotePlayers.get(id);
      if (!remote) {
        const root = new TransformNode(`playerRoot_${id}`, this.scene);
        root.position.set(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z);

        const namePlane = this.createNameLabel(id, state.team, state.username || `Player ${id}`);
        const { bg, fill, mat } = this.createHpBar(id);

        // Server-hitbox debug visualization (toggle via F3): three meshes
        // matching the exact shapes used by the server for hit detection -
        // head sphere, torso capsule, legs capsule. This wraps them all in a
        // parent TransformNode so we can move/dispose together.
        const dbg = new TransformNode(`serverHitbox_${id}`, this.scene);
        const dbgMat = new StandardMaterial(`serverHbMat_${id}`, this.scene);
        dbgMat.wireframe = true;
        dbgMat.emissiveColor = new Color3(1, 0.2, 0.2);
        dbgMat.disableLighting = true;
        dbgMat.backFaceCulling = false;

        const headSphere = MeshBuilder.CreateCylinder(`hb_head_${id}`,
          { diameter: HITBOX_HEAD_RADIUS * 2, height: HITBOX_HEAD_TOP_Y - HITBOX_HEAD_BOT_Y, tessellation: 12 }, this.scene);
        headSphere.material = dbgMat;
        headSphere.parent = dbg;
        headSphere.position.y = (HITBOX_HEAD_TOP_Y + HITBOX_HEAD_BOT_Y) / 2;

        const torsoCap = MeshBuilder.CreateCylinder(`hb_torso_${id}`,
          { diameter: HITBOX_TORSO_RADIUS * 2, height: HITBOX_TORSO_TOP_Y - HITBOX_TORSO_BOT_Y, tessellation: 12 }, this.scene);
        torsoCap.material = dbgMat;
        torsoCap.parent = dbg;
        torsoCap.position.y = (HITBOX_TORSO_TOP_Y + HITBOX_TORSO_BOT_Y) / 2;

        const legsCap = MeshBuilder.CreateCylinder(`hb_legs_${id}`,
          { diameter: HITBOX_LEGS_RADIUS * 2, height: HITBOX_LEGS_TOP_Y - HITBOX_LEGS_BOT_Y, tessellation: 12 }, this.scene);
        legsCap.material = dbgMat;
        legsCap.parent = dbg;
        legsCap.position.y = (HITBOX_LEGS_TOP_Y + HITBOX_LEGS_BOT_Y) / 2;

        for (const m of [headSphere, torsoCap, legsCap]) {
          m.isPickable = false;
          m.isVisible = DEBUG_SERVER_CAPSULE;
          const gl3 = getGlowLayer();
          if (gl3) gl3.addExcludedMesh(m);
        }
        // Use serverCapsule slot (TransformNode acts as group root). We type
        // it as Mesh for interface compat and only use position/dispose.
        const serverCapsule = dbg as unknown as Mesh;

        // Hitbox debug: empty for now, populated after model loads with bones
        const hitboxes: { mesh: Mesh; bone: TransformNode | null; bodyPart: 'head' | 'torso' | 'legs'; offsetY?: number }[] = [];

        remote = {
          root, namePlane, hpBarBg: bg, hpBarFill: fill, hpBarMat: mat,
          serverCapsule,
          hitboxes,
          bones: { head: null, spine: null, hips: null, leftFoot: null, rightFoot: null },
          bodyMeshes: [],
          instNodes: [],
          baseInstX: [],
          baseInstZ: [],
          skeleton: null,
          targetPos: new Vector3(state.position.x, Math.max(0, state.position.y - PLAYER_HEIGHT), state.position.z),
          targetRotY: state.rotationY,
          hp: state.hp,
          anims: new Map(),
          currentAnim: '',
          deathTime: 0,
          feetLift: 0,
        };
        this.remotePlayers.set(id, remote);

        // Load model async, then attach hitboxes to bones
        this.instantiateModel(state.team, root).then(({ anims, bones, bodyMeshes, skeleton, mainMesh, feetLift, instNodes, baseInstX, baseInstZ }) => {
          if (!remote) return;
          remote.anims = anims;
          remote.bones = bones;
          remote.bodyMeshes = bodyMeshes;
          remote.skeleton = skeleton;
          remote.instNodes = instNodes;
          remote.baseInstX = baseInstX;
          remote.baseInstZ = baseInstZ;
          // Exclude player body from glow layer (no halo on characters)
          const gl = getGlowLayer();
          if (gl) {
            for (const m of bodyMeshes) gl.addExcludedMesh(m);
          }
          // Skip per-frame frustum culling for skinned meshes (expensive to compute
          // proper bounds with skeleton). Players are usually visible anyway.
          for (const m of bodyMeshes) {
            // m.alwaysSelectAsActiveMesh = true; // disabled - was breaking textures
            m.isPickable = false;
          }
          // Apply team-specific texture (cyborg for blue=0, skater for red=1)
          const teamTex = this.getTeamTexture(state.team);
          for (const m of bodyMeshes) {
            if ((m as any).getClassName?.() === 'InstancedMesh') continue;
            if (!m.material) continue;
            const cloned: any = m.material.clone(`mat_${id}_${m.name}`);
            if (!cloned) continue;
            if ('albedoTexture' in cloned) cloned.albedoTexture = teamTex;
            if ('diffuseTexture' in cloned) cloned.diffuseTexture = teamTex;
            m.material = cloned;
          }
          remote.feetLift = feetLift;
          // Apply feet lift immediately so model doesn't render in floor for one frame
          remote.root.position.y += feetLift;
          remote.targetPos.y += feetLift;
          this.playAnim(remote, 'idle');

          if (!skeleton || !mainMesh) return;

          // Use TransformNodes (not Bones) - they have correct world positions
          const allNodes = root.getDescendants(false);
          const findNode = (kw: string) => {
            return (allNodes.find(n => n.name.includes(kw)) as TransformNode | undefined) || null;
          };

          const makeMat = (color: Color3) => {
            const m = new StandardMaterial(`hbMat_${id}_${Math.random()}`, this.scene);
            m.diffuseColor = color;
            m.emissiveColor = color;
            m.disableLighting = true;
            m.wireframe = true;
            m.backFaceCulling = false;
            return m;
          };

          const addCapsule = (boneKw: string, childKw: string, radius: number, bodyPart: 'head' | 'torso' | 'legs', color: Color3) => {
            const bone = findNode(boneKw);
            const childBone = findNode(childKw);
            if (!bone) return;
            let height = 0.15;
            if (childBone) {
              const a = bone.getAbsolutePosition();
              const b = childBone.getAbsolutePosition();
              height = Math.max(0.05, Vector3.Distance(a, b));
            }
            const mesh = MeshBuilder.CreateCapsule(`hb_${id}_${boneKw}`, { height, radius }, this.scene);
            mesh.material = makeMat(color);
            mesh.visibility = DEBUG_HITBOXES ? 1 : 0;
            mesh.isVisible = DEBUG_HITBOXES;
            mesh.setEnabled(DEBUG_HITBOXES);
            // Skip auto-bound recompute (we manually update positions per frame from bones)
            mesh.doNotSyncBoundingInfo = true;
            (mesh as any).isHitbox = true;
            (mesh as any).bodyPart = bodyPart;
            (mesh as any).targetId = id;
            remote!.hitboxes.push({ mesh, bone, bodyPart, childBone });
          };

          const addSphere = (boneKw: string, radius: number, bodyPart: 'head' | 'torso' | 'legs', color: Color3, offsetY: number = 0) => {
            const bone = findNode(boneKw);
            if (!bone) return;
            const mesh = MeshBuilder.CreateSphere(`hb_${id}_${boneKw}`, { diameter: radius * 2 }, this.scene);
            mesh.material = makeMat(color);
            mesh.visibility = DEBUG_HITBOXES ? 1 : 0;
            mesh.isVisible = DEBUG_HITBOXES;
            mesh.setEnabled(DEBUG_HITBOXES);
            mesh.doNotSyncBoundingInfo = true;
            (mesh as any).isHitbox = true;
            (mesh as any).bodyPart = bodyPart;
            (mesh as any).targetId = id;
            remote!.hitboxes.push({ mesh, bone, bodyPart, offsetY });
          };

          // Head (red, 4x) - capsule from Head bone to HeadTop_End for proper centering
          addCapsule('Head', 'HeadTop_End', 0.14, 'head', new Color3(1, 0, 0));
          // Fallback if HeadTop_End not found
          if (!remote!.hitboxes.find(h => h.bodyPart === 'head')) {
            addSphere('Head', 0.16, 'head', new Color3(1, 0, 0), 0.12);
          }

          // Torso (yellow, 1x)
          addCapsule('Spine2', 'Neck', 0.22, 'torso', new Color3(1, 1, 0));
          addCapsule('Spine', 'Spine1', 0.20, 'torso', new Color3(1, 1, 0));

          // Arms (orange, 1x)
          addCapsule('LeftArm', 'LeftForeArm', 0.08, 'torso', new Color3(1, 0.5, 0));
          addCapsule('LeftForeArm', 'LeftHand', 0.07, 'torso', new Color3(1, 0.5, 0));
          addCapsule('RightArm', 'RightForeArm', 0.08, 'torso', new Color3(1, 0.5, 0));
          addCapsule('RightForeArm', 'RightHand', 0.07, 'torso', new Color3(1, 0.5, 0));

          // Legs (green, 0.5x)
          addCapsule('LeftUpLeg', 'LeftLeg', 0.12, 'legs', new Color3(0, 1, 0));
          addCapsule('LeftLeg', 'LeftFoot', 0.10, 'legs', new Color3(0, 1, 0));
          addCapsule('RightUpLeg', 'RightLeg', 0.12, 'legs', new Color3(0, 1, 0));
          addCapsule('RightLeg', 'RightFoot', 0.10, 'legs', new Color3(0, 1, 0));
        });
      } else {
        const groundY = Math.max(0, state.position.y - PLAYER_HEIGHT);
        const isDead = state.hp <= 0;
        remote.targetPos.set(state.position.x, groundY + (isDead ? 0 : remote.feetLift), state.position.z);
        remote.targetRotY = state.rotationY;

        // Detect death and respawn
        if (remote.hp > 0 && state.hp <= 0) {
          remote.deathTime = performance.now();
          // Lay model flat: rotate 90° around X axis and lower to ground
          remote.root.rotation.x = Math.PI / 2;
          remote.root.position.y = groundY;
          // Stop any active animation
          for (const ag of remote.anims.values()) ag.pause();
          // Freeze skeleton update - dead body doesn't need bone matrix recalc
          if (remote.skeleton) {
            for (const m of remote.bodyMeshes) {
              if ((m as any).getClassName?.() === 'InstancedMesh') continue;
              (m as any).skeleton = null; // detach so renderer skips skinning evaluation
            }
          }
        } else if (remote.hp <= 0 && state.hp > 0) {
          // Respawned - undo flat layout, restore visuals
          remote.deathTime = 0;
          remote.root.rotation.x = 0;
          remote.root.position.y = groundY + remote.feetLift;
          for (const m of remote.bodyMeshes) {
            if ((m as any).getClassName?.() === 'InstancedMesh') continue;
            m.setEnabled(true);
            m.visibility = 1;
          }
          remote.namePlane.visibility = 1;
          // Reset GUI label alpha + visibility (death-fade may have hidden it)
          const ctrl = this.nameControls.get(id);
          if (ctrl) { ctrl.alpha = 0.85; ctrl.isVisible = true; }
          const hpReset = this.hpBarControls.get(id);
          if (hpReset) { hpReset.bg.alpha = 0.9; hpReset.bg.isVisible = true; }
          remote.hpBarBg.visibility = 1;
          remote.hpBarFill.visibility = 1;
          // Re-attach skeleton for animation
          if (remote.skeleton) {
            for (const m of remote.bodyMeshes) {
              if ((m as any).getClassName?.() === 'InstancedMesh') continue;
              (m as any).skeleton = remote.skeleton;
            }
          }
          // Resume idle
          this.playAnim(remote, 'idle');
        }
        remote.hp = state.hp;

        // Switch animation only if alive
        if (!isDead) {
          const targetAnim = state.anim || 'idle';
          if (remote.currentAnim !== targetAnim) {
            this.playAnim(remote, targetAnim);
          }
        }
      }
    }

    // Remove disconnected
    for (const [id, remote] of this.remotePlayers) {
      if (!this.network.players.has(id)) {
        // Dispose cloned per-mesh materials (root.dispose disposeMaterials only
        // covers the meshes' CURRENT material refs reliably; do it explicitly).
        for (const m of remote.bodyMeshes) {
          const mat = m.material;
          if (mat) mat.dispose(true, true); // forceDisposeTextures
        }
        // Dispose animation groups (not auto-disposed with the TransformNode)
        if (remote.anims) {
          for (const ag of remote.anims.values()) { try { ag.dispose(); } catch {} }
          remote.anims.clear();
        }
        remote.root.dispose(false, true);
        remote.namePlane.dispose();
        const ctrl = this.nameControls.get(id);
        if (ctrl) { ctrl.dispose(); this.nameControls.delete(id); }
        const hpCtrl = this.hpBarControls.get(id);
        if (hpCtrl) { hpCtrl.bg.dispose(); this.hpBarControls.delete(id); }
        remote.hpBarBg.dispose();
        remote.hpBarFill.dispose();
        if (remote.serverCapsule) {
          const node = remote.serverCapsule as unknown as TransformNode;
          for (const child of node.getChildMeshes()) { if (child.material) child.material.dispose(); child.dispose(); }
          node.dispose();
        }
        for (const hb of remote.hitboxes) { if (hb.mesh.material) hb.mesh.material.dispose(); hb.mesh.dispose(); }
        this.nameOccludeNext.delete(id);
        this.cullState.delete(id);
        this.remotePlayers.delete(id);
      }
    }

    // Update positions
    const cam = this.scene.activeCamera?.position;
    // Camera forward in horizontal plane (XZ). Babylon FreeCamera uses Euler:
    // forward = (sin(yaw), 0, cos(yaw)). No allocations.
    let camFwdX = 0, camFwdZ = 1;
    if (this.scene.activeCamera) {
      const yaw = (this.scene.activeCamera as any).rotation?.y ?? 0;
      camFwdX = Math.sin(yaw);
      camFwdZ = Math.cos(yaw);
    }

    // (Cull thresholds with hysteresis applied per-player below: far enter
    // at 32m, exit at 28m; behind-camera enter at dot<-3, exit at dot>0.)

    for (const [id, remote] of this.remotePlayers) {
      // Snap to server position - no interpolation. Mesh visual may not match
      // exactly (animation moves bones), but server hit detection uses a wide
      // capsule that covers the body silhouette regardless.
      remote.root.position.copyFrom(remote.targetPos);
      remote.root.rotation.y = remote.targetRotY;

      // Death fade computed FIRST so it runs even for far/behind dead players.
      // Without this, killed bots out of view would never fade -> name/body
      // pop back into existence when you turn around.
      let deathFadeAlpha = 1;
      let deathFadeDone = false;
      if (remote.deathTime > 0) {
        const elapsed = (performance.now() - remote.deathTime) / 1000;
        const lingerSec = 0.5;
        const fadeSec = 1.5;
        if (elapsed > lingerSec) {
          deathFadeAlpha = Math.max(0, 1 - (elapsed - lingerSec) / fadeSec);
        }
        deathFadeDone = deathFadeAlpha <= 0.001;
      }
      if (remote.deathTime > 0) {
        // Apply fade to body + name + HP every frame regardless of culling
        for (const m of remote.bodyMeshes) {
          if ((m as any).getClassName?.() === 'InstancedMesh') continue;
          m.visibility = deathFadeAlpha;
          if (deathFadeDone) m.setEnabled(false);
        }
        remote.namePlane.visibility = deathFadeAlpha;
        const ctrlD = this.nameControls.get(id);
        if (ctrlD) {
          ctrlD.alpha = 0.85 * deathFadeAlpha;
          if (deathFadeDone && ctrlD.isVisible) ctrlD.isVisible = false;
        }
        const hpFade = this.hpBarControls.get(id);
        if (hpFade) {
          hpFade.bg.alpha = 0.9 * deathFadeAlpha;
          if (deathFadeDone && hpFade.bg.isVisible) hpFade.bg.isVisible = false;
        }
        remote.hpBarBg.visibility = deathFadeAlpha;
        remote.hpBarFill.visibility = deathFadeAlpha;
      }

      // Distance + behind-camera early-out: skip expensive per-frame work for
      // far or off-screen players. Biggest perf win for matches with many bots.
      // Hysteresis prevents flicker/jumping at the threshold boundaries.
      let cs = this.cullState.get(id);
      if (!cs) { cs = { far: false, behind: false }; this.cullState.set(id, cs); }
      let isFar = cs.far;
      let isBehind = cs.behind;
      if (cam) {
        const dx = remote.root.position.x - cam.x;
        const dz = remote.root.position.z - cam.z;
        const distSq = dx * dx + dz * dz;
        // Hysteresis: enter cull at >32m, exit at <28m
        if (!cs.far && distSq > 32 * 32) cs.far = true;
        else if (cs.far && distSq < 28 * 28) cs.far = false;
        isFar = cs.far;
        const dot = camFwdX * dx + camFwdZ * dz;
        // Hysteresis: hide at dot<-3, show at dot>0 (wide grace zone)
        if (!cs.behind && dot < -3) cs.behind = true;
        else if (cs.behind && dot > 0) cs.behind = false;
        isBehind = cs.behind;
      }

      // (Animation pause via speedRatio=0 was causing visible jumps when
      // un-paused: animation continued mid-step, foot correction snapped
      // root.y to compensate. Letting the skeleton continue running for far
      // players is cheaper than the visual artifact, so we skip pausing now.)

      // (Per-frame foot Y correction removed: it caused the body and the
      // attached name/HP labels to bounce up/down in sync with foot bones.
      // root.y is set to targetPos.y = groundY + feetLift each frame; the
      // bind-pose feetLift measured once at spawn keeps feet roughly on the
      // ground without per-frame jitter.)

      // Per-frame visual centering: keep mesh visually on root (= where the
      // server hitbox + name label sit) WITHOUT moving root. Shift the
      // inst.rootNodes (children of root) by the inverse of the Hip animation
      // offset so the body appears centered, while root itself stays as the
      // rotation pivot. This avoids the bug where rotating the player swung
      // the body around an off-center axis.
      if (remote.bones.hips && remote.deathTime === 0 && remote.instNodes.length > 0) {
        const hp = remote.bones.hips.getAbsolutePosition();
        // Hip world should equal root.position (we centered it at spawn).
        // The delta is how far the animation has dragged it.
        const offX = hp.x - remote.root.position.x;
        const offZ = hp.z - remote.root.position.z;
        // Convert world delta -> local delta on inst nodes (account for scale).
        // root rotation also rotates inst children, so transform delta into
        // root-local space using the inverse rotation.
        const sx = Math.max(0.001, remote.root.scaling.x);
        const sz = Math.max(0.001, remote.root.scaling.z);
        const cosY = Math.cos(remote.root.rotation.y);
        const sinY = Math.sin(remote.root.rotation.y);
        // World vector (offX, offZ) into local (rotated by -rotY then divided by scale)
        const localX = (offX * cosY - offZ * sinY) / sx;
        const localZ = (offX * sinY + offZ * cosY) / sz;
        // Apply to each inst node: base - delta (so visible mesh moves back to center).
        // Damped lightly to absorb getAbsolutePosition's 1-frame stale data.
        const D = 0.5;
        for (let i = 0; i < remote.instNodes.length; i++) {
          const n = remote.instNodes[i] as any;
          n.position.x = remote.baseInstX[i] - localX * D;
          n.position.z = remote.baseInstZ[i] - localZ * D;
        }
      }


      if (isFar || isBehind) {
        // Hide GUI for off-screen / very far players
        const ctrl = this.nameControls.get(id);
        if (ctrl && ctrl.isVisible) ctrl.isVisible = false;
        const hpUI = this.hpBarControls.get(id);
        if (hpUI && hpUI.bg.isVisible) hpUI.bg.isVisible = false;
        continue; // skip hitbox tracking, name/HP layout, occlusion
      } else {
        const ctrl = this.nameControls.get(id);
        if (ctrl && !ctrl.isVisible) ctrl.isVisible = true;
        const hpUI = this.hpBarControls.get(id);
        if (hpUI && !hpUI.bg.isVisible) hpUI.bg.isVisible = true;
      }

      // (Per-frame XZ mesh-centering removed: it called computeWorldMatrix +
      // getBoundingInfo on every body mesh every frame = major GC/CPU cost and
      // FPS decay. The one-time bind-pose centering at spawn handles the static
      // offset; the wide 0.45m server capsule tolerates animation drift.)

      // (Foot Y correction is done above, before the cull early-out, so it
      // runs for both visible and culled players to keep Y consistent.)

      // Update hitbox positions from bone world positions
      const tmpDir = PlayerRenderer.tmpDir;
      const tmpAxis = PlayerRenderer.tmpAxis;
      const UP = PlayerRenderer.UP_AXIS;
      // Skip hitbox bone tracking entirely when debug viz is off — these
      // 12 meshes per player are only visualization (server does its own
      // hit detection). Saves ~12 getAbsolutePosition + cross/quat per player.
      if (DEBUG_HITBOXES) {
        for (const hb of remote.hitboxes) {
          if (!hb.bone) continue;
          const a = hb.bone.getAbsolutePosition();
          if (hb.childBone) {
            const b = hb.childBone.getAbsolutePosition();
            // Center between bone and child
            hb.mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
            // Direction = (b - a) normalized, no allocation
            b.subtractToRef(a, tmpDir);
            tmpDir.normalize();
            const dot = Math.max(-1, Math.min(1, UP.x * tmpDir.x + UP.y * tmpDir.y + UP.z * tmpDir.z));
            const angle = Math.acos(dot);
            if (angle > 0.01) {
              Vector3.CrossToRef(UP, tmpDir, tmpAxis);
              tmpAxis.normalize();
              if (!hb.mesh.rotationQuaternion) hb.mesh.rotationQuaternion = new Quaternion();
              Quaternion.RotationAxisToRef(tmpAxis, angle, hb.mesh.rotationQuaternion);
            } else {
              if (!hb.mesh.rotationQuaternion) hb.mesh.rotationQuaternion = new Quaternion();
              else hb.mesh.rotationQuaternion.set(0, 0, 0, 1);
            }
          } else {
            hb.mesh.position.copyFrom(a);
            if (hb.offsetY) hb.mesh.position.y += hb.offsetY;
          }
        }
      }

      // Name + HP bar anchor — stable root-based Y, slightly above head crown.
      // (Head bone bobs with animation; using root + fixed offset is smoother.)
      const anchorY = remote.root.position.y + PLAYER_HEIGHT + 0.05;
      remote.namePlane.position.set(remote.root.position.x, anchorY, remote.root.position.z);
      const headY = anchorY;

      // Distance-based scale + occlusion (hide if behind wall) for name label
      const ctrl = this.nameControls.get(id);
      if (ctrl && this.scene.activeCamera) {
        const cam = this.scene.activeCamera.position;
        // For occlusion test, target the player's BODY (head bone or root),
        // not the floating anchor above the head. Otherwise label can poke
        // visibly above a crate while the body is hidden.
        let bodyX = remote.root.position.x;
        let bodyY = remote.root.position.y + 1.2; // chest area
        let bodyZ = remote.root.position.z;
        if (remote.bones.head) {
          const headW = remote.bones.head.absolutePosition;
          bodyX = headW.x; bodyY = headW.y; bodyZ = headW.z;
        }
        const dx2 = cam.x - bodyX;
        const dy2 = cam.y - bodyY;
        const dz2 = cam.z - bodyZ;
        const dist = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2);
        // Distance-based scale:
        // - Close (< 8m): grow proportional to perspective so labels stay readable
        //   relative to the (now larger) character. Capped at 1.4× to avoid huge.
        // - Mid/far (8m+): shrink linearly to 0.3× at 28m+ so far enemies aren't
        //   covered by giant text.
        const baseDist = 8;
        let scale: number;
        if (dist <= baseDist) {
          scale = Math.min(1.4, baseDist / Math.max(3, dist));
        } else {
          const t = Math.min(1, (dist - baseDist) / 20);
          scale = 1 - t * 0.7;
        }
        ctrl.scaleX = scale;
        ctrl.scaleY = scale;
        // Scale link offsets too so the gap above the head shrinks with distance
        ctrl.linkOffsetY = -14 * scale;

        // Occlusion: hide name when the player's body is fully blocked.
        // Sample 7 points spanning head/torso/feet AND left/right shoulder
        // offsets so a player peeking from a corner is still detected.
        // Compute a "right" vector perpendicular to camera->body in horizontal plane.
        const horizLen = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
        const rightX = -dz2 / horizLen;
        const rightZ = dx2 / horizLen;
        const SHOULDER = 0.35;
        const testPoints = [
          { x: bodyX, y: bodyY, z: bodyZ },                                   // head center
          { x: bodyX + rightX * SHOULDER, y: bodyY - 0.2, z: bodyZ + rightZ * SHOULDER }, // right shoulder
          { x: bodyX - rightX * SHOULDER, y: bodyY - 0.2, z: bodyZ - rightZ * SHOULDER }, // left shoulder
          { x: bodyX, y: bodyY - 0.6, z: bodyZ },                             // chest
          { x: bodyX + rightX * SHOULDER, y: bodyY - 0.9, z: bodyZ + rightZ * SHOULDER }, // right hip
          { x: bodyX - rightX * SHOULDER, y: bodyY - 0.9, z: bodyZ - rightZ * SHOULDER }, // left hip
          { x: bodyX, y: bodyY - 1.4, z: bodyZ },                             // legs
        ];
        let anyVisible = false;
        // Throttle the expensive ray occlusion test to ~6x/sec per player.
        // Between checks the previous ctrl.isVisible is kept.
        const nowMs = performance.now();
        const nextAt = this.nameOccludeNext.get(id) || 0;
        if (nowMs < nextAt) {
          // skip heavy test this frame
        } else {
          this.nameOccludeNext.set(id, nowMs + 160);
          const meshes = getMapMeshes();
          const ray = PlayerRenderer.tmpRay;
          PlayerRenderer.tmpRayOrigin.set(cam.x, cam.y, cam.z);
          for (const p of testPoints) {
            const ddx = p.x - cam.x, ddy = p.y - cam.y, ddz = p.z - cam.z;
            const len = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
            if (len < 0.001) { anyVisible = true; break; }
            ray.origin.copyFrom(PlayerRenderer.tmpRayOrigin);
            ray.direction.set(ddx / len, ddy / len, ddz / len);
            ray.length = len - 0.2;
            let blocked = false;
            for (const mapMesh of meshes) {
              if (!mapMesh.isEnabled() || mapMesh.isVisible === false) continue;
              const info = ray.intersectsMesh(mapMesh as any, true);
              if (info.hit) { blocked = true; break; }
            }
            if (!blocked) { anyVisible = true; break; }
          }
          ctrl.isVisible = anyVisible;
        }
      }

      // HP bar - update GUI controls (mesh hp bars hidden but kept for interface compat)
      remote.hpBarBg.isVisible = false;
      remote.hpBarFill.isVisible = false;
      remote.hpBarBg.position.set(remote.root.position.x, headY, remote.root.position.z);

      // Server hit capsule visualization: use the server's actual position
      // (from network state) so the debug shapes match exactly what the server
      // uses for hit detection. No offset, no rotation - server uses pos directly.
      if (remote.serverCapsule) {
        const node = remote.serverCapsule as unknown as TransformNode;
        const sp = this.network.players.get(id)?.position;
        if (sp) {
          // Server uses sp.x/y/z directly with no offset. F3 shows the same.
          node.position.set(sp.x, sp.y, sp.z);
        }
      }

      const hpPct = Math.max(0, remote.hp / MAX_HP);
      const hpUI = this.hpBarControls.get(id);
      if (hpUI) {
        // Width animation from 88px max
        hpUI.fill.width = `${Math.max(0, Math.round(88 * hpPct))}px`;
        // Color
        if (hpPct > 0.5) hpUI.fill.background = '#3eb84d';
        else if (hpPct > 0.25) hpUI.fill.background = '#e6c12c';
        else hpUI.fill.background = '#e63a2a';
        // Apply same distance scale as the name (so HP bar shrinks together)
        if (ctrl) {
          hpUI.bg.scaleX = ctrl.scaleX;
          hpUI.bg.scaleY = ctrl.scaleY;
          hpUI.bg.isVisible = ctrl.isVisible;
          hpUI.bg.linkOffsetY = -3 * ctrl.scaleX; // shrink gap below name with distance
        }
      }

      // (Death fade now applied above, before the early-out, so it works
      // for far/behind dead players too.)
    }
  }
}
