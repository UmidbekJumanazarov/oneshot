import { Scene, MeshBuilder, StandardMaterial, DynamicTexture, Texture, Color3, Vector3, Mesh, TransformNode, AssetContainer, AnimationGroup, Quaternion, SceneLoader, BoundingInfo, InstancedMesh } from '@babylonjs/core';
import { AdvancedDynamicTexture, TextBlock, Rectangle } from '@babylonjs/gui';
import {
  PlayerState, PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, PLAYER_RADIUS, MAX_HP,
  HITBOX_HEAD_RADIUS, HITBOX_HEAD_TOP_Y, HITBOX_HEAD_BOT_Y,
  HITBOX_TORSO_RADIUS, HITBOX_TORSO_TOP_Y, HITBOX_TORSO_BOT_Y,
  HITBOX_LEGS_RADIUS, HITBOX_LEGS_TOP_Y, HITBOX_LEGS_BOT_Y,
  HITBOX_OFFSET_X_LOCAL, HITBOX_OFFSET_Z_LOCAL,
} from 'shared';
import { NetworkClient } from './network.js';
import { playShootAt, playStepAt } from './audio.js';
import { applyWeaponSkin, getTeamSkin, mergeWeaponMeshes } from './weaponSkins.js';
import { getGlowLayer, getMapBoxes } from './map.js';
import { raycastWalls } from 'shared';

export interface RemotePlayer {
  root: TransformNode;
  namePlane: Mesh;
  hpBarBg: Mesh;
  hpBarFill: Mesh;
  hpBarMat: StandardMaterial;
  // Debug visualization of the server-side hit capsule (cylinder/wireframe)
  serverCapsule?: Mesh;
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
  // Interpolation buffer: recent server snapshots with timestamps, used to
  // smoothly interpolate between server ticks (eliminates "jitter" perception
  // when both players are moving). Held as plain numbers to avoid Vector3
  // allocations every state update. Trimmed to last ~200ms.
  snapshotTimes: number[];
  snapshotX: number[];
  snapshotY: number[];
  snapshotZ: number[];
  snapshotRotY: number[];
  snapshotAnim: string[];
  pendingRespawn?: boolean;
  spawnTick?: number;
  spawnTime?: number;
  hp: number;
  anims: Map<string, AnimationGroup>;
  currentAnim: string;
  deathTime: number; // performance.now() when died, 0 if alive
  feetLift: number; // y offset to make feet touch ground
  nextStepAt: number; // performance.now() of next allowed footstep
  // Bone-attached weapon mesh. Stored separately because attachToBone
  // overrides parent → won't be cleaned up by root.dispose(true).
  weaponMesh: Mesh | null;
  // Soft round shadow under the player (low/medium quality; instance of a
  // shared quad, so all blobs are one draw call).
  blob?: InstancedMesh;
  // Last skin applied to the weapon — used to detect server-side skin
  // changes (player picks a different skin after we've already
  // instantiated their model) so we can update the texture live.
  currentSkin: string;
  team: number;
}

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
  // Reusable objects for occlusion raycast (avoid per-ray allocations)
  private static readonly _occOrigin = { x: 0, y: 0, z: 0 };
  private static readonly _occDir = { x: 0, y: 0, z: 0 };
  private static readonly _testPts = Array.from({ length: 7 }, () => ({ x: 0, y: 0, z: 0 }));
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

  // Cache of weapon AssetContainers to prevent duplicate HTTP loading for bots/players
  private weaponContainers = new Map<string, Promise<AssetContainer>>();
  // Cache of weapons configuration to prevent duplicate HTTP fetches
  private weaponsConfigPromise: Promise<any> | null = null;
  private currentInterpolationDelay: number = 100;
  private clientServerTime: number = 0;

  private getTeamTexture(team: number): Texture {
    if (!this.teamTextures[team]) {
      const v = (window as any).__gameSessionN || 1;
      const path = team === 0
        ? `/models/Textures/cyborgFemaleA.png?v=${v}`
        : `/models/Textures/skaterFemaleA.png?v=${v}`;
      // invertY=false matches glTF UV convention (same fix as main.ts)
      const tex = new Texture(path, this.scene, false, false);
      tex.anisotropicFilteringLevel = 8;
      this.teamTextures[team] = tex;
    }
    return this.teamTextures[team]!;
  }

    private keyDownHandler: ((e: KeyboardEvent) => void) | null = null;

  getRemotePlayers() { return this.remotePlayers; }

  constructor(private scene: Scene, private network: NetworkClient, private models: AssetContainer[]) {
    this.keyDownHandler = (e) => {
      if (import.meta.env.DEV) {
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
      }
    };
    window.addEventListener('keydown', this.keyDownHandler);
  }

  dispose(): void {
    if (this.keyDownHandler) {
      window.removeEventListener('keydown', this.keyDownHandler);
    }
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
      // Disable Babylon's invalidate-rect optimisation: it caused the
      // "ghost line / square" artefact when nameplates toggled visibility
      // rapidly behind cover. The optimisation only redraws the bounding
      // rect of changed controls — residual pixels from a hidden control
      // sometimes survived. Forcing a full canvas redraw on every dirty
      // pass is cheap (we have <16 controls per scene) and clean.
      (this.guiTexture as any).useInvalidateRectOptimization = false;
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
    wrap.linkOffsetY = 4; // name center 4px BELOW anchor (sits next to head)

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
    hpBg.linkOffsetY = 15; // bar sits below name, also below anchor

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

  /** Load weapon GLB and attach to character's right-hand bone for 3rd-person view. */
  /**
   * Attaches the team's weapon GLB to the player's right-hand bone.
   * Returns the weaponRoot Mesh so the caller can track it for disposal
   * (Babylon's attachToBone overrides parent → playerRoot.dispose(true)
   * would NOT cascade-dispose this weapon. Caller must dispose it).
   */
  private async attachWeaponToBone(skeleton: any, playerRoot: TransformNode, weaponModel: string, skinnedMesh: Mesh | null, team: number, skin: string = 'default'): Promise<Mesh | null> {
    // Find right-hand bone STRICTLY (must contain both 'right' and 'hand', not 'finger/thumb/index')
    const handBone = skeleton.bones.find((b: any) => {
      const n = (b.name || '').toLowerCase();
      if (n.includes('thumb') || n.includes('index') || n.includes('finger') || n.includes('forearm')) return false;
      return n.includes('righthand') || (n.includes('right') && n.includes('hand'));
    });
    if (!handBone) {
      console.warn('[players] no right-hand bone found, skipping weapon attach');
      return null;
    }
    // Read 3p offset from weapons-config.json
    let tpPos = [0, 0, 0], tpRot = [0, 0, 0], tpScale = 0.5;
    try {
      if (!this.weaponsConfigPromise) {
        this.weaponsConfigPromise = fetch('/models/weapons-config.json').then(res => res.json());
      }
      const all = await this.weaponsConfigPromise;
      const teamKey = weaponModel === 'm4a1' ? 'blue' : 'red';
      const cfg = all[teamKey];
      if (cfg) {
        if (Array.isArray(cfg.tpWeaponPosition)) tpPos = cfg.tpWeaponPosition;
        if (Array.isArray(cfg.tpWeaponRotation)) tpRot = cfg.tpWeaponRotation;
        if (typeof cfg.tpWeaponScale === 'number') tpScale = cfg.tpWeaponScale;
      }
    } catch {}

    let containerPromise = this.weaponContainers.get(weaponModel);
    if (!containerPromise) {
      const v = (window as any).__gameSessionN || 1;
      containerPromise = SceneLoader.LoadAssetContainerAsync('/models/weapons/', `${weaponModel}.glb?v=${v}`, this.scene);
      this.weaponContainers.set(weaponModel, containerPromise);
    }
    const wcontainer = await containerPromise;

    // Player got disposed during the await above (e.g. bot rebalanced out)?
    // Bail without creating any meshes — otherwise we'd leave a giant
    // orphan rifle floating on the map.
    if (playerRoot.isDisposed()) {
      return null;
    }

    const winst = wcontainer.instantiateModelsToScene(name => name, true, { doNotInstantiate: true });
    // Use Mesh (not TransformNode) so we can use attachToBone API
    const weaponRoot = new Mesh(`tpWeapon_${weaponModel}`, this.scene);
    // CRITICAL: disable the weapon root until fully positioned + attached.
    // Otherwise the freshly-instantiated weapon sits at world origin with
    // default scale for a few frames — visible as a giant rifle outside
    // the map for everyone in the room.
    weaponRoot.setEnabled(false);
    const innerNode = new TransformNode(`tpWeaponInner_${weaponModel}`, this.scene);
    innerNode.parent = weaponRoot;
    for (const node of winst.rootNodes) node.parent = innerNode;
    // Center on bbox
    const allMeshes = winst.rootNodes.flatMap(n => n.getChildMeshes());
    if (allMeshes.length > 0) {
      this.scene.updateTransformMatrix();
      for (const m of allMeshes) m.computeWorldMatrix(true);
      let minV: Vector3 | null = null, maxV: Vector3 | null = null;
      for (const m of allMeshes) {
        const bb = m.getBoundingInfo().boundingBox;
        if (!minV) { minV = bb.minimumWorld.clone(); maxV = bb.maximumWorld.clone(); }
        else { minV = Vector3.Minimize(minV, bb.minimumWorld); maxV = Vector3.Maximize(maxV!, bb.maximumWorld); }
      }
      if (minV && maxV) {
        const center = minV.add(maxV).scale(0.5);
        innerNode.position.subtractInPlace(center);
      }
    }
    // Apply skin texture (server-synced - whatever the player chose for themselves)
    applyWeaponSkin(this.scene, allMeshes, team, skin);
    // Bake the weapon's sub-meshes (AK: 8) into one mesh -> 1 draw call per
    // player instead of 8. weaponRoot is still at the origin with identity
    // transform here, so the baked vertices are already in weaponRoot space.
    const merged = mergeWeaponMeshes(allMeshes as Mesh[], `tpWeaponMesh_${weaponModel}`);
    if (merged) {
      merged.parent = weaponRoot;
      innerNode.dispose(false, false); // only empty glTF transform nodes remain
    }
    // Attach to bone via Babylon's API (mesh follows bone with skinning).
    // Note: attachToBone reassigns weaponRoot.parent to the bone — this means
    // playerRoot.dispose(true) won't cascade-dispose this weapon. Instead,
    // we return the weaponRoot from this fn so the caller can track + dispose.
    if (skinnedMesh) {
      weaponRoot.attachToBone(handBone, skinnedMesh);
    } else {
      const boneNode = handBone.getTransformNode?.() || handBone;
      weaponRoot.parent = boneNode;
    }
    weaponRoot.position.set(tpPos[0], tpPos[1], tpPos[2]);
    weaponRoot.rotationQuaternion = null;
    weaponRoot.rotation.set(tpRot[0], tpRot[1], tpRot[2]);
    weaponRoot.scaling.setAll(tpScale);
    // Now safe to render — fully positioned + scaled + attached to bone
    weaponRoot.setEnabled(true);
    return weaponRoot;
  }

  private async instantiateModel(team: number, root: TransformNode, skin: string = 'default'): Promise<{ anims: Map<string, AnimationGroup>; bones: { head: TransformNode | null; spine: TransformNode | null; hips: TransformNode | null; leftFoot: TransformNode | null; rightFoot: TransformNode | null }; bodyMeshes: Mesh[]; skeleton: any | null; mainMesh: Mesh | null; feetLift: number; instNodes: TransformNode[]; baseInstX: number[]; baseInstZ: number[]; weaponMesh: Mesh | null }> {
    // Use shared AssetContainer (loaded once in main.ts) - clones meshes/skeletons/animations
    const container = this.models[0]; // single model for both teams for now
    const inst = container.instantiateModelsToScene(name => name, true, { doNotInstantiate: true });

    const bodyMeshes: Mesh[] = [];
    let mainMesh: Mesh | null = null;
    for (const node of inst.rootNodes) {
      node.parent = root;
      const childMeshes = node.getChildMeshes();
      for (const m of childMeshes) {
        if (m.getTotalVertices && m.getTotalVertices() > 0) {
          const n = m.name.toLowerCase();
          const isBody = n.includes('character') || n.includes('body') || n.includes('arm') || n.includes('hand') || n.includes('head') || n.includes('leg');
          if (isBody) {
            bodyMeshes.push(m as Mesh);
            if (!mainMesh) mainMesh = m as Mesh;
          } else {
            m.setEnabled(false);
          }
        }
      }
    }
    // Log mesh names once (so user can identify AK mesh to swap per team)
    if (!(globalThis as any).__loggedPlayerMeshes) {
      (globalThis as any).__loggedPlayerMeshes = true;
      const allMeshes = inst.rootNodes.flatMap(n => n.getChildMeshes());
      console.log('[players] ALL meshes in player.glb (vertex count + class):',
        allMeshes.map(m => `${m.name}(${m.getTotalVertices?.() ?? '?'},${(m as any).getClassName?.() ?? '?'})`));
      console.log('[players] bodyMeshes (>0 verts):', bodyMeshes.map(m => m.name));
    }

    // Log bones to find the right-hand attachment point (one-time)
    if (!(globalThis as any).__loggedBones && inst.skeletons.length > 0) {
      (globalThis as any).__loggedBones = true;
      const bones = inst.skeletons[0].bones;
      console.log('[players] bones in skeleton:', bones.map(b => b.name));
    }

    // Attach external weapon model to right-hand bone (per team).
    // We await this so callers receive the weaponMesh ref → can dispose it
    // when the player disconnects (attachToBone overrides parent so the
    // dispose-cascade from playerRoot won't reach this mesh).
    let weaponMesh: Mesh | null = null;
    if (inst.skeletons.length > 0) {
      const weaponModel = team === 0 ? 'm4a1' : 'ak47';
      const sk = inst.skeletons[0];
      const skinned = bodyMeshes.find(m => m.skeleton === sk) || null;
      try {
        weaponMesh = await this.attachWeaponToBone(sk, root, weaponModel, skinned, team, skin);
      } catch (err) {
        console.warn('[players] failed to attach weapon:', err);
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
    // Measure mesh center offset from root in bind pose, then set root's
    // pivot point so rotation happens around the mesh center. This avoids
    // shifting instNodes (which caused the mesh to orbit the hitbox on rotation).
    if (skeleton && (skeleton as any).returnToRest) {
      (skeleton as any).returnToRest();
    }
    root.computeWorldMatrix(true);
    for (const m of bodyMeshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo({ applySkeleton: true });
    }
    // (No instNode shifting — pivot adjustment handles the offset instead.)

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

    // Fixed feetLift: same model for all players, so the offset from root
    // origin to feet is constant. Auto-compute was unreliable (different
    // skeleton states at measure time gave different values per player,
    // causing some to sink into the ground). Value measured from bind pose.
    feetLift = 0.85;

    // Snapshot instNodes' local XZ AFTER the bind-pose centering above.
    const instNodes: TransformNode[] = [];
    const baseInstX: number[] = [];
    const baseInstZ: number[] = [];
    for (const node of inst.rootNodes) {
      instNodes.push(node as TransformNode);
      baseInstX.push((node as any).position.x);
      baseInstZ.push((node as any).position.z);
    }

    return { anims, bones, bodyMeshes, skeleton, mainMesh, feetLift, instNodes, baseInstX, baseInstZ, weaponMesh };
  }

  // ─── Blob shadows ─────────────────────────────────────────────────
  private blobShadows = true;
  private blobSource: Mesh | null = null;
  private static readonly _blobO = { x: 0, y: 0, z: 0 };
  private static readonly _blobD = { x: 0, y: -1, z: 0 };

  /** Cheap round contact shadows under players (used when the quality
   *  preset has no dynamic shadow map). */
  setBlobShadows(on: boolean): void {
    this.blobShadows = on;
    if (!on) {
      for (const r of this.remotePlayers.values()) {
        if (r.blob) { r.blob.dispose(); r.blob = undefined; }
      }
    }
  }

  private getBlobSource(): Mesh {
    if (this.blobSource && !this.blobSource.isDisposed()) return this.blobSource;
    const size = 64;
    const tex = new DynamicTexture('blobShadowTex', size, this.scene, true);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    tex.hasAlpha = true;
    tex.update();
    const mat = new StandardMaterial('blobShadowMat', this.scene);
    mat.diffuseTexture = tex;
    mat.useAlphaFromDiffuseTexture = true;
    mat.disableLighting = true;
    mat.emissiveColor = new Color3(0, 0, 0);
    mat.specularColor = new Color3(0, 0, 0);
    mat.backFaceCulling = true;
    mat.disableDepthWrite = true;
    mat.zOffset = -2; // draw on top of the floor without z-fighting
    mat.freeze();
    const plane = MeshBuilder.CreateGround('blobShadowSrc', { width: 1.1, height: 1.1 }, this.scene);
    plane.material = mat;
    plane.isPickable = false;
    plane.isVisible = false; // source only renders through its instances
    this.blobSource = plane;
    return plane;
  }

  private updateBlobShadow(id: string, remote: RemotePlayer, deathFadeDone: boolean): void {
    if (!this.blobShadows || remote.bodyMeshes.length === 0 || id === this.network.myId) {
      if (remote.blob && !this.blobShadows) { remote.blob.dispose(); remote.blob = undefined; }
      return;
    }
    if (!remote.blob) {
      remote.blob = this.getBlobSource().createInstance(`blob_${id}`);
      remote.blob.isPickable = false;
    }
    const blob = remote.blob;
    const show = remote.deathTime === 0 || !deathFadeDone;
    if (blob.isEnabled() !== show) blob.setEnabled(show);
    if (!show) return;
    const rp = remote.root.position;
    const feetY = rp.y - remote.feetLift;
    // Floor under the player: nearest box top below the feet, else y=0.
    const o = PlayerRenderer._blobO, d = PlayerRenderer._blobD;
    o.x = rp.x; o.y = feetY + 0.1; o.z = rp.z;
    const hit = raycastWalls(o, d, 30, getMapBoxes());
    const floorY = Math.max(0, o.y - hit);
    const h = Math.max(0, feetY - floorY);
    const s = 1 / (1 + h * 0.6); // shrink while airborne
    blob.position.set(rp.x, floorY + 0.02, rp.z);
    blob.scaling.set(s, 1, s);
  }

  update(): void {
    const dt = this.scene.getEngine().getDeltaTime() / 1000;
    const lerpFactor = Math.min(1, dt * 25);

    // Update dynamic interpolation delay based on network jitter
    const targetDelay = this.network.getInterpolationDelay();
    const rate = targetDelay > this.currentInterpolationDelay ? 5.0 : 0.5;
    this.currentInterpolationDelay += (targetDelay - this.currentInterpolationDelay) * rate * dt;

    const latestTick = this.network.latestTick;

    if (latestTick > 0) {
      if (this.clientServerTime === 0 || isNaN(this.clientServerTime)) {
        this.clientServerTime = latestTick - this.currentInterpolationDelay;
      } else {
        // Target render time based on smoothed clock offset (immune to arrival jitter)
        const estimatedServerTime = performance.now() + ((this.network as any).smoothedClockOffset || 0);
        const targetRenderTime = estimatedServerTime - this.currentInterpolationDelay;
        
        // Smoothly blend to correct any drift
        if (!isNaN(targetRenderTime)) {
          this.clientServerTime += (targetRenderTime - this.clientServerTime) * Math.min(1, dt * 5.0);
        }
      }
    }

    for (const [id, state] of this.network.players) {
      // Skip spectators (team=-1) — they have no visible body, just a free-cam.
      // If they later switch teams, server will broadcast PlayerSpawned with
      // a real team and this loop will instantiate them on the next tick.
      if (state.team === -1) {
        const existing = this.remotePlayers.get(id);
        if (existing) {
          this.removeRemotePlayer(id, existing);
        }
        continue;
      }
      let remote = this.remotePlayers.get(id);

      // Recreate entity completely if they changed team, to fetch new models and weapons.
      if (remote && remote.team !== state.team) {
        this.removeRemotePlayer(id, remote);
        remote = undefined;
      }

      if (!remote) {
        const root = new TransformNode(`playerRoot_${id}`, this.scene);
        const initialHeight = (state.anim === 'crouch' || state.anim === 'crouch-walk') ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
        root.position.set(state.position.x, Math.max(0, state.position.y - initialHeight), state.position.z);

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

        remote = {
          root, namePlane, hpBarBg: bg, hpBarFill: fill, hpBarMat: mat,
          serverCapsule,
          bones: { head: null, spine: null, hips: null, leftFoot: null, rightFoot: null },
          bodyMeshes: [],
          instNodes: [],
          baseInstX: [],
          baseInstZ: [],
          skeleton: null,
          targetPos: new Vector3(state.position.x, Math.max(0, state.position.y - initialHeight), state.position.z),
          targetRotY: state.rotationY,
          snapshotTimes: [],
          snapshotX: [],
          snapshotY: [],
          snapshotZ: [],
          snapshotRotY: [],
          snapshotAnim: [],
          hp: state.hp,
          anims: new Map(),
          currentAnim: '',
          deathTime: 0,
          spawnTime: performance.now(),
          spawnTick: 0,
          feetLift: 0,
          nextStepAt: 0,
          weaponMesh: null,
          currentSkin: (state as any).skin || 'default',
          team: state.team,
        };
        this.remotePlayers.set(id, remote);

        // Load model async
        this.instantiateModel(state.team, root, (state as any).skin || 'default').then(({ anims, bones, bodyMeshes, skeleton, mainMesh, feetLift, instNodes, baseInstX, baseInstZ, weaponMesh }) => {
          // Race-condition defense: if the player was removed (e.g. bot
          // got rebalanced out, server kicked them) WHILE instantiateModel
          // was running, drop the orphan weapon mesh so it doesn't float
          // in the scene as a giant rifle on the map.
          if (!this.remotePlayers.has(id)) {
            if (weaponMesh) { try { weaponMesh.dispose(false, true); } catch {} }
            return;
          }
          if (!remote) return;
          remote.anims = anims;
          remote.bones = bones;
          remote.bodyMeshes = bodyMeshes;
          remote.skeleton = skeleton;
          remote.weaponMesh = weaponMesh;
          remote.instNodes = instNodes;
          remote.baseInstX = baseInstX;
          remote.baseInstZ = baseInstZ;
          // Exclude player body from glow layer (no halo on characters)
          const gl = getGlowLayer();
          if (gl) {
            for (const m of bodyMeshes) gl.addExcludedMesh(m);
          }
          // Prevent frustum culling from hiding animated player models by setting a large local bounding box.
          // This avoids the texture-breaking issues of alwaysSelectAsActiveMesh = true.
          const isDead = state.hp <= 0;
          const localMin = new Vector3(-10, -10, -10);
          const localMax = new Vector3(10, 10, 10);
          const largeBounds = new BoundingInfo(localMin, localMax);
          for (const m of bodyMeshes) {
            m.setBoundingInfo(largeBounds);
            m.isPickable = false;
            m.setEnabled(!isDead);
            m.isVisible = !isDead;
          }
          if (weaponMesh) {
            weaponMesh.setEnabled(!isDead);
            for (const child of weaponMesh.getChildMeshes()) {
              child.setEnabled(!isDead);
            }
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

          // (Client-side bone hitboxes removed — server uses a single wide
          // capsule for hit detection, no per-bone tracking needed on client.)
        });
      } else {
        const currentHeight = (state.anim === 'crouch' || state.anim === 'crouch-walk') ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
        const groundY = Math.max(0, state.position.y - currentHeight);
        const isDead = state.hp <= 0;
        remote.targetPos.set(state.position.x, groundY + (isDead ? 0 : remote.feetLift), state.position.z);
        remote.targetRotY = state.rotationY;



        // Skin live-update: if the server says this player is now using a
        // different skin than what's painted on their weapon, re-apply.
        // This handles the case where a player joins, picks a skin, then
        // we receive their actual skin via the per-tick GameState (the
        // initial PlayerJoined arrived before they sent SetSkin).
        const newSkin = (state as any).skin || 'default';
        if (newSkin !== remote.currentSkin && remote.weaponMesh) {
          const allMeshes = remote.weaponMesh.getChildMeshes(false);
          if (allMeshes.length > 0) {
            applyWeaponSkin(this.scene, allMeshes, remote.team, newSkin);
          }
          remote.currentSkin = newSkin;
        }

        // Detect death and respawn
        if (remote.hp > 0 && state.hp <= 0) {
          remote.deathTime = performance.now();
          // Lay model flat: rotate 90° around X axis. Lift slightly so body
          // lies ON ground rather than half-submerged (rotation pivot is at
          // root, but the model has feet offset 0.85m up from root in bind
          // pose - after rotation that becomes Z offset, leaving body sunk).
          remote.root.rotation.x = Math.PI / 2;
          remote.root.position.y = groundY + 0.3;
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
          // Respawned - mark as pending, hide everything until teleport snap happens
          remote.pendingRespawn = true;
          remote.spawnTick = this.network.latestTick;
          // Keep deathTime > 0 so the fade out logic doesn't suddenly restore alpha
          for (const m of remote.bodyMeshes) {
            if ((m as any).getClassName?.() === 'InstancedMesh') continue;
            m.setEnabled(false);
            m.isVisible = false;
          }
          remote.namePlane.visibility = 0;
          const ctrl = this.nameControls.get(id);
          if (ctrl) ctrl.isVisible = false;
          const hpReset = this.hpBarControls.get(id);
          if (hpReset) hpReset.bg.isVisible = false;
          remote.hpBarBg.visibility = 0;
          remote.hpBarFill.visibility = 0;
        }
        remote.hp = state.hp;

        // Spawn protection: render player semi-transparent (ghost effect)
        const isProtected = (state as any).protected === true;
        const visibility = isProtected ? 0.7 : 1.0;
        for (const m of remote.bodyMeshes) {
          // Skip visibility on instances (warning), material.alpha already
          // handles transparency per-player (material is cloned per remote)
          if ((m as any).getClassName?.() !== 'InstancedMesh') {
            m.visibility = visibility;
          }
          if (m.material) {
            (m.material as any).transparencyMode = isProtected ? 2 : 0;
            (m.material as any).alpha = visibility;
          }
        }


      }
    }

    // Process queued GameState packets to push remote player snapshots
    for (const packet of this.network.stateQueue) {
      const snapTime = packet.tick;
      for (const p of packet.players) {
        if (p.id === this.network.myId) continue;
        const remote = this.remotePlayers.get(p.id);
        if (remote) {
          const currentHeight = (p.anim === 'crouch' || p.anim === 'crouch-walk') ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
          const groundY = Math.max(0, p.position.y - currentHeight);
          const isDead = p.hp <= 0;
          const targetY = groundY + (isDead ? 0 : remote.feetLift);

           const times = remote.snapshotTimes;
          if (times.length === 0 || times[times.length - 1] < snapTime) {
            remote.snapshotTimes.push(snapTime);
            remote.snapshotX.push(p.position.x);
            remote.snapshotY.push(targetY);
            remote.snapshotZ.push(p.position.z);
            remote.snapshotRotY.push(p.rotationY);
            remote.snapshotAnim.push(p.anim || 'idle');
          }
          // Optimize shifting by finding how many elements to remove instead of calling shift() in a loop
          let removeCount = 0;
          while (removeCount < times.length && snapTime - times[removeCount] > 1000) {
            removeCount++;
          }
          if (removeCount > 0) {
            remote.snapshotTimes.splice(0, removeCount);
            remote.snapshotX.splice(0, removeCount);
            remote.snapshotY.splice(0, removeCount);
            remote.snapshotZ.splice(0, removeCount);
            remote.snapshotRotY.splice(0, removeCount);
            remote.snapshotAnim.splice(0, removeCount);
          }
        }
      }
    }
    // Clear the queue since we've processed all packets
    this.network.stateQueue.length = 0;

    // Remove disconnected
    for (const [id, remote] of this.remotePlayers) {
      if (!this.network.players.has(id)) {
        this.removeRemotePlayer(id, remote);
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
      // Entity interpolation: render the player at where they were some delay ago,
      // smoothly interpolated between two server snapshots. Eliminates the
      // "jitter" that a hard snap-per-tick produces when both players are
      // moving (server tick 25ms vs client frame ~16ms).
      // Dynamic delay handles network jitter based on deviation.
      const renderTime = this.clientServerTime;
      const times = remote.snapshotTimes;
      let interpX = remote.targetPos.x, interpY = remote.targetPos.y, interpZ = remote.targetPos.z;
      let interpRotY = remote.targetRotY;
      let interpAnim = 'idle';
      if (times.length >= 2) {
        const latestIdx = times.length - 1;
        if (renderTime <= times[0]) {
          // renderTime is older than our oldest snapshot — use oldest
          interpX = remote.snapshotX[0];
          interpY = remote.snapshotY[0];
          interpZ = remote.snapshotZ[0];
          interpRotY = remote.snapshotRotY[0];
          interpAnim = remote.snapshotAnim[0];
        } else if (renderTime >= times[latestIdx]) {
          // Beyond newest snapshot — extrapolate from last 2 to keep moving
          // smoothly if a packet was delayed (cap extrapolation to 75ms so
          // we don't fly off if the player stopped).
          const prev = latestIdx - 1;
          const dt = Math.max(15, times[latestIdx] - times[prev]); // Prevent div by zero and explosion on micro-ticks
          if (dt > 0) {
            const extrap = Math.min(75, renderTime - times[latestIdx]);
            const a = (extrap + dt) / dt;  // a > 1 = extrapolate
            interpX = remote.snapshotX[prev] + (remote.snapshotX[latestIdx] - remote.snapshotX[prev]) * a;
            interpY = remote.snapshotY[prev] + (remote.snapshotY[latestIdx] - remote.snapshotY[prev]) * a;
            interpZ = remote.snapshotZ[prev] + (remote.snapshotZ[latestIdx] - remote.snapshotZ[prev]) * a;
            let dy = remote.snapshotRotY[latestIdx] - remote.snapshotRotY[prev];
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            interpRotY = remote.snapshotRotY[prev] + dy * a;
            interpAnim = remote.snapshotAnim[latestIdx];
          } else {
            interpX = remote.snapshotX[latestIdx];
            interpY = remote.snapshotY[latestIdx];
            interpZ = remote.snapshotZ[latestIdx];
            interpRotY = remote.snapshotRotY[latestIdx];
            interpAnim = remote.snapshotAnim[latestIdx];
          }
        } else {
          // Find the two snapshots bracketing renderTime
          let i = latestIdx;
          while (i > 0 && times[i] > renderTime) i--;
          if (i >= latestIdx) i = latestIdx - 1;
          const t0 = times[i], t1 = times[i + 1];
          const dtSnap = t1 - t0;
          
          const snapDistSq = Math.pow(remote.snapshotX[i + 1] - remote.snapshotX[i], 2)
                           + Math.pow(remote.snapshotY[i + 1] - remote.snapshotY[i], 2)
                           + Math.pow(remote.snapshotZ[i + 1] - remote.snapshotZ[i], 2);
                           
          if (snapDistSq > 16.0) {
            interpX = remote.snapshotX[i + 1];
            interpY = remote.snapshotY[i + 1];
            interpZ = remote.snapshotZ[i + 1];
            interpRotY = remote.snapshotRotY[i + 1];
            interpAnim = remote.snapshotAnim[i + 1];
          } else {
            const a = dtSnap > 0 ? (renderTime - t0) / dtSnap : 1;
            interpX = remote.snapshotX[i] + (remote.snapshotX[i + 1] - remote.snapshotX[i]) * a;
            interpY = remote.snapshotY[i] + (remote.snapshotY[i + 1] - remote.snapshotY[i]) * a;
            interpZ = remote.snapshotZ[i] + (remote.snapshotZ[i + 1] - remote.snapshotZ[i]) * a;
            let dy = remote.snapshotRotY[i + 1] - remote.snapshotRotY[i];
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            interpRotY = remote.snapshotRotY[i] + dy * a;
            interpAnim = a < 0.5 ? remote.snapshotAnim[i] : remote.snapshotAnim[i + 1];
          }
        }
      } else if (times.length === 1) {
        interpX = remote.snapshotX[0];
        interpY = remote.snapshotY[0];
        interpZ = remote.snapshotZ[0];
        interpRotY = remote.snapshotRotY[0];
        interpAnim = remote.snapshotAnim[0];
      } else {
        const state = this.network.players.get(id);
        interpAnim = state?.anim || 'idle';
      }

      // Smoothly blend the position to prevent teleports under packet loss / jitter.
      // If the difference is huge (e.g. > 2 meters), snap immediately (prevents sliding on spawn/teleport).
      const currentPos = remote.root.position;
      const dx = interpX - currentPos.x;
      const dy = interpY - currentPos.y;
      const dz = interpZ - currentPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      const canSpawn = remote.pendingRespawn && (renderTime >= (remote.spawnTick || 0) || distSq > 4.0);

      if (distSq > 4.0 || canSpawn) {
        remote.root.position.set(interpX, interpY, interpZ);
        remote.root.rotation.y = interpRotY;
        
        if (canSpawn) {
          remote.pendingRespawn = false;
          remote.deathTime = 0;
          remote.spawnTime = performance.now();
          remote.root.rotation.x = 0;
          for (const m of remote.bodyMeshes) {
            if ((m as any).getClassName?.() === 'InstancedMesh') continue;
            m.setEnabled(true);
            m.isVisible = true;
            m.visibility = 1;
          }
          if (remote.weaponMesh) {
            remote.weaponMesh.setEnabled(true);
            remote.weaponMesh.isVisible = true;
            remote.weaponMesh.visibility = 1;
            for (const child of remote.weaponMesh.getChildMeshes()) {
              child.setEnabled(true);
              child.isVisible = true;
              child.visibility = 1;
            }
          }
          remote.namePlane.visibility = 1;
          const ctrl = this.nameControls.get(id);
          if (ctrl) { ctrl.alpha = 0.85; ctrl.isVisible = true; }
          const hpReset = this.hpBarControls.get(id);
          if (hpReset) { hpReset.bg.alpha = 0.9; hpReset.bg.isVisible = true; }
          remote.hpBarBg.visibility = 1;
          remote.hpBarFill.visibility = 1;
          if (remote.skeleton) {
            for (const m of remote.bodyMeshes) {
              if ((m as any).getClassName?.() === 'InstancedMesh') continue;
              (m as any).skeleton = remote.skeleton;
            }
          }
          this.playAnim(remote, 'idle');
        }
      } else {
        remote.root.position.set(interpX, interpY, interpZ);
        remote.root.rotation.y = interpRotY;
      }

      // Switch animation and handle footsteps in sync with interpolation
      const isDead = remote.hp <= 0;
      if (!isDead) {
        const targetAnim = interpAnim;
        if (remote.currentAnim !== targetAnim) {
          this.playAnim(remote, targetAnim);
        }
        // Footsteps for remote players (spatial audio)
        // Skip own player, dead players, and crouching players (stealth)
        if (id !== this.network.myId) {
          const isRunning = targetAnim.startsWith('run_');
          // Note: crouch-walk is intentionally silent (stealth movement)
          if (isRunning) {
            const now = performance.now();
            if (now >= remote.nextStepAt) {
              // Distance cull: skip if too far (>25m camera)
              const cam = this.scene.activeCamera;
              if (cam) {
                const dx2 = remote.root.position.x - cam.position.x;
                const dy2 = remote.root.position.y - cam.position.y;
                const dz2 = remote.root.position.z - cam.position.z;
                const dSq = dx2*dx2 + dy2*dy2 + dz2*dz2;
                if (dSq < 625) { // 25m squared
                  playStepAt(
                    remote.root.position.x,
                    remote.root.position.y,
                    remote.root.position.z,
                  );
                }
              }
              remote.nextStepAt = now + 350;
            }
          } else {
            remote.nextStepAt = 0;
          }
        }
      }

      // Death fade computed FIRST so it runs even for far/behind dead players.
      // Without this, killed bots out of view would never fade -> name/body
      // pop back into existence when you turn around.
      let deathFadeAlpha = 1;
      let guiFadeAlpha = 1;
      let deathFadeDone = false;
      let guiFadeDone = false;

      if (remote.deathTime > 0) {
        const elapsed = (performance.now() - remote.deathTime) / 1000;
        const lingerSec = 0.5;
        const fadeSec = 1.5;
        if (elapsed > lingerSec) {
          deathFadeAlpha = Math.max(0, 1 - (elapsed - lingerSec) / fadeSec);
        }
        deathFadeDone = deathFadeAlpha <= 0.001;
        
        // GUI fades out much faster
        if (elapsed > 0.1) {
          guiFadeAlpha = Math.max(0, 1 - (elapsed - 0.1) / 0.3);
        }
        guiFadeDone = guiFadeAlpha <= 0.001;
      } else if (remote.spawnTime && remote.spawnTime > 0) {
        const elapsedSpawn = (performance.now() - remote.spawnTime) / 1000;
        if (elapsedSpawn < 3.0) {
          // Smoothly reveal over 3 seconds (spawn protection duration)
          guiFadeAlpha = elapsedSpawn / 3.0;
          guiFadeDone = false;
        } else {
          remote.spawnTime = 0;
        }
      }

      if (remote.deathTime > 0 || (remote.spawnTime && remote.spawnTime > 0)) {
        if (remote.deathTime > 0) {
          for (const m of remote.bodyMeshes) {
            if ((m as any).getClassName?.() === 'InstancedMesh') continue;
            m.visibility = deathFadeAlpha;
            if (deathFadeDone) m.setEnabled(false);
          }
          if (remote.weaponMesh) {
            remote.weaponMesh.visibility = deathFadeAlpha;
            if (deathFadeDone) remote.weaponMesh.setEnabled(false);
            for (const child of remote.weaponMesh.getChildMeshes()) {
              child.visibility = deathFadeAlpha;
              if (deathFadeDone) child.setEnabled(false);
            }
          }
        }
        remote.namePlane.visibility = guiFadeAlpha;
        const ctrlD = this.nameControls.get(id);
        if (ctrlD) {
          ctrlD.alpha = 0.85 * guiFadeAlpha;
        }
        const hpFade = this.hpBarControls.get(id);
        if (hpFade) {
          hpFade.bg.alpha = 0.9 * guiFadeAlpha;
        }
        remote.hpBarBg.visibility = guiFadeAlpha;
        remote.hpBarFill.visibility = guiFadeAlpha;
      }

      this.updateBlobShadow(id, remote, deathFadeDone);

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
        if (!cs.far && distSq > 60 * 60) cs.far = true;
        else if (cs.far && distSq < 55 * 55) cs.far = false;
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

      // Model-to-collider alignment: the GLB has internal rotations (Armature
      // 90° X, Hips 90° X) that create a small XZ offset when root rotates.
      // All runtime corrections (Hip tracking, instNode shifting) caused worse
      // artifacts (oscillation, wrong pivot, flicker). The wide 0.45m server
      // capsule covers the ~10cm visual offset. Shots register correctly.


      if (isFar || isBehind || guiFadeDone) {
        // Hide GUI for off-screen / very far players / fully faded out
        const ctrl = this.nameControls.get(id);
        if (ctrl && ctrl.isVisible) ctrl.isVisible = false;
        const hpUI = this.hpBarControls.get(id);
        if (hpUI && hpUI.bg.isVisible) hpUI.bg.isVisible = false;
        continue; // skip name/HP layout, occlusion
      }
      // (Don't force ctrl.isVisible=true here — occlusion test below manages it.
      // Only re-show when transitioning FROM culled state, handled by cull state change.)

      // (Per-frame XZ mesh-centering removed: it called computeWorldMatrix +
      // getBoundingInfo on every body mesh every frame = major GC/CPU cost and
      // FPS decay. The one-time bind-pose centering at spawn handles the static
      // offset; the wide 0.45m server capsule tolerates animation drift.)

      // (Foot Y correction is done above, before the cull early-out, so it
      // runs for both visible and culled players to keep Y consistent.)

      // Update hitbox positions from bone world positions
      // (Client-side bone hitboxes removed entirely.)

      // Name + HP bar anchor — stable root-based Y, slightly above head crown.
      // (Head bone bobs with animation; using root + fixed offset is smoother.)
      const anchorY = remote.root.position.y + PLAYER_HEIGHT - 0.15;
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
        let bodyY = remote.root.position.y + 0.9; // mid-torso (not head - head rays fly over low cover)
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
        // Quantize to 0.05 steps: GUI setters early-out on equal values,
        // so labels re-measure only when the step changes, not every frame.
        scale = Math.round(scale * 20) / 20;
        ctrl.scaleX = scale;
        ctrl.scaleY = scale;
        // Scale link offsets too so the gap above the head shrinks with distance
        ctrl.linkOffsetY = 4 * scale;

        // Occlusion: hide name when the player's body is fully blocked.
        // Sample 7 points spanning head/torso/feet AND left/right shoulder
        // offsets so a player peeking from a corner is still detected.
        // Compute a "right" vector perpendicular to camera->body in horizontal plane.
        const horizLen = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
        const rightX = -dz2 / horizLen;
        const rightZ = dx2 / horizLen;
        const SHOULDER = 0.35;
        const tp = PlayerRenderer._testPts;
        tp[0].x = bodyX;           tp[0].y = bodyY;       tp[0].z = bodyZ;
        tp[1].x = bodyX + rightX * SHOULDER; tp[1].y = bodyY - 0.2; tp[1].z = bodyZ + rightZ * SHOULDER;
        tp[2].x = bodyX - rightX * SHOULDER; tp[2].y = bodyY - 0.2; tp[2].z = bodyZ - rightZ * SHOULDER;
        tp[3].x = bodyX;           tp[3].y = bodyY - 0.6; tp[3].z = bodyZ;
        tp[4].x = bodyX + rightX * SHOULDER; tp[4].y = bodyY - 0.9; tp[4].z = bodyZ + rightZ * SHOULDER;
        tp[5].x = bodyX - rightX * SHOULDER; tp[5].y = bodyY - 0.9; tp[5].z = bodyZ - rightZ * SHOULDER;
        tp[6].x = bodyX;           tp[6].y = bodyY - 1.4; tp[6].z = bodyZ;
        let anyVisible = false;
        // Throttle the expensive ray occlusion test. Was 160 ms (≈6 Hz)
        // which produced a visible "name lingers behind a wall" artefact
        // for up to 10 frames. Tightened to 60 ms (~16 Hz) — still cheap
        // (7 ray-vs-AABB tests per player × 16 = 112 / s) and snappy enough
        // that the label vanishes within ~3-4 frames of going into cover.
        const nowMs = performance.now();
        const nextAt = this.nameOccludeNext.get(id) || 0;
        if (nowMs < nextAt) {
          // skip heavy test this frame
        } else {
          this.nameOccludeNext.set(id, nowMs + 60);
          const boxes = getMapBoxes();
          for (const p of tp) {
            const ddx = p.x - cam.x, ddy = p.y - cam.y, ddz = p.z - cam.z;
            const len = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
            if (len < 0.5) { anyVisible = true; break; }
            const invLen = 1 / len;
            const o = PlayerRenderer._occOrigin;
            const d = PlayerRenderer._occDir;
            o.x = cam.x; o.y = cam.y; o.z = cam.z;
            d.x = ddx * invLen; d.y = ddy * invLen; d.z = ddz * invLen;
            const wallDist = raycastWalls(o, d, len, boxes);
            if (wallDist >= len - 0.3) { anyVisible = true; break; }
          }
          ctrl.isVisible = anyVisible;
          // HP bar follows same occlusion as name
          const hpOcc = this.hpBarControls.get(id);
          if (hpOcc) hpOcc.bg.isVisible = anyVisible;
        }
      }

      // HP bar - update GUI controls (mesh hp bars hidden but kept for interface compat)
      remote.hpBarBg.isVisible = false;
      remote.hpBarFill.isVisible = false;
      remote.hpBarBg.position.set(remote.root.position.x, headY, remote.root.position.z);

      // Server hit capsule visualization: use the server's actual position
      // (from network state) so the debug shapes match exactly what the server
      // Server-hitbox debug visualization: bind to the interpolated render
      // position so the hitbox visually overlays the model. (Server's
      // hit-detection runs lag-compensated against the same ~render time
      // anyway, so this matches what actually gets shot.)
      // root.position.y = feet + feetLift (model bind-pose anchor offset).
      // Server's player.position.y is the player TOP. So undo feetLift, add
      // PLAYER_HEIGHT to get the equivalent top-of-player Y.
      if (remote.serverCapsule) {
        const node = remote.serverCapsule as unknown as TransformNode;
        const rp = remote.root.position;
        node.position.set(rp.x, rp.y - remote.feetLift + PLAYER_HEIGHT, rp.z);
      }

      // Clamp: a mega pickup lifts HP to 150 and the bar used to overflow its frame
      const hpPct = Math.min(1, Math.max(0, remote.hp / MAX_HP));
      const hpUI = this.hpBarControls.get(id);
      if (hpUI) {
        // Width (88px max) + color: only touch the GUI when HP changes
        // (was a new string + parse every frame for every player).
        const fillPx = Math.max(0, Math.round(88 * hpPct));
        const ui = hpUI as any;
        if (ui._lastFillPx !== fillPx) {
          ui._lastFillPx = fillPx;
          hpUI.fill.widthInPixels = fillPx;
          hpUI.fill.background = hpPct > 0.5 ? '#3eb84d' : hpPct > 0.25 ? '#e6c12c' : '#e63a2a';
        }
        // Apply same distance scale as the name (so HP bar shrinks together)
        if (ctrl) {
          hpUI.bg.scaleX = ctrl.scaleX;
          hpUI.bg.scaleY = ctrl.scaleY;
          hpUI.bg.isVisible = ctrl.isVisible;
          hpUI.bg.linkOffsetY = 15 * ctrl.scaleX; // bar below name, scales with distance
        }
      }

      // (Death fade now applied above, before the early-out, so it works
      // for far/behind dead players too.)
    }
  }

  private removeRemotePlayer(id: string, remote: RemotePlayer): void {
    // Dispose cloned per-mesh materials
    for (const m of remote.bodyMeshes) {
      const mat = m.material;
      if (mat) mat.dispose(false, false);
    }
    // Dispose animation groups
    if (remote.anims) {
      for (const ag of remote.anims.values()) { try { ag.dispose(); } catch {} }
      remote.anims.clear();
    }
    // Dispose weapon
    if (remote.weaponMesh) {
      try { remote.weaponMesh.dispose(false, true); } catch {}
      remote.weaponMesh = null;
    }
    if (remote.blob) { remote.blob.dispose(); remote.blob = undefined; }
    remote.root.dispose(false, true);
    remote.namePlane.dispose();
    
    // Dispose GUI
    const ctrl = this.nameControls.get(id);
    if (ctrl) { ctrl.dispose(); this.nameControls.delete(id); }
    const hpCtrl = this.hpBarControls.get(id);
    if (hpCtrl) { hpCtrl.bg.dispose(); this.hpBarControls.delete(id); }
    
    if (remote.hpBarBg) remote.hpBarBg.dispose();
    if (remote.hpBarFill) remote.hpBarFill.dispose();
    if (remote.serverCapsule) {
      const node = remote.serverCapsule as unknown as TransformNode;
      for (const child of node.getChildMeshes()) { if (child.material) child.material.dispose(); child.dispose(); }
      node.dispose();
    }
    this.nameOccludeNext.delete(id);
    this.cullState.delete(id);
    this.remotePlayers.delete(id);
  }
}
