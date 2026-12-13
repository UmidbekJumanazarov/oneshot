// ─── Graphics quality presets ────────────────────────────────────────
// One place that decides how pretty vs. how fast the game renders.
//
//   low    — phones / weak laptops: no shadow map, soft blob shadows under
//            players, in-shader color grading (no extra full-screen pass).
//   medium — default on desktop: the map's shadows are baked ONCE into a
//            shadow map (static geometry, so the map renders into it only
//            when a map loads), players keep blob shadows.
//   high   — dynamic sun shadows for map + players + weapons, MSAA x4,
//            subtle bloom on bright highlights, sharper resolution.
//   auto   — low on mobile, medium elsewhere, plus dynamic resolution:
//            render resolution drops (to 60% at worst) while FPS is below
//            target and climbs back when there is headroom.
//
// The choice lives in localStorage ('oneshot_gfx_quality') and is applied
// live from the settings screen via window.__applyGraphicsQuality.

import {
  Engine, Scene, DirectionalLight, HemisphericLight, Camera, ShadowGenerator,
  DefaultRenderingPipeline, AbstractMesh, Mesh, MeshBuilder, StandardMaterial,
  Color3, Color4, Vector3, VertexBuffer, ImageProcessingConfiguration, Material,
  RenderTargetTexture,
} from '@babylonjs/core';

import { GfxSetting, GfxLevel, getGfxSetting, setGfxSetting, resolveGfxLevel } from './gfxSettings.js';
import { Atmosphere } from './atmosphere.js';
export type { GfxSetting, GfxLevel };

type DeviceKind = 'mobile' | 'apple' | 'desktop';

// Max device-pixel-ratio rendered per level. Above 1 costs fill-rate
// quadratically, so phones and fanless Macs stay conservative.
const DPR_CAP: Record<GfxLevel, Record<DeviceKind, number>> = {
  low:    { mobile: 1.0,  apple: 1.0, desktop: 1.0 },
  medium: { mobile: 1.25, apple: 1.0, desktop: 1.5 },
  high:   { mobile: 1.5,  apple: 1.5, desktop: 2.0 },
};

export interface GraphicsOptions {
  isMobile: boolean;
  isApple: boolean;
  /** Map meshes (from map.ts) — re-read after every map load. */
  getMapMeshes: () => AbstractMesh[];
  /** Turn the cheap blob shadows under players on/off. */
  setBlobShadows: (on: boolean) => void;
  /** Turn normal maps on map surfaces on/off. */
  setMapNormalMaps: (on: boolean) => void;
  /** Current map name (picks the weather: snow on ice maps, dust elsewhere). */
  getMapName: () => string | null | undefined;
}

export class GraphicsManager {
  private level: GfxLevel = 'medium';
  private setting: GfxSetting = 'auto';
  private shadowGen: ShadowGenerator | null = null;
  private pipeline: DefaultRenderingPipeline | null = null;
  private sky: Mesh | null = null;
  private mapSet = new Set<AbstractMesh>();
  private device: DeviceKind;
  private atmosphere: Atmosphere;

  // Dynamic resolution state (auto only)
  private baseScaling = 1;     // hardware scaling level at full quality
  private dynFactor = 1;       // 1 = full res, 0.6 = 60% res
  private lowSince = 0;
  private highSince = 0;
  private dynTimer: number | null = null;

  constructor(
    private engine: Engine,
    private scene: Scene,
    private camera: Camera,
    private sun: DirectionalLight,
    private ambient: HemisphericLight,
    private opts: GraphicsOptions,
  ) {
    this.device = opts.isMobile ? 'mobile' : opts.isApple ? 'apple' : 'desktop';
    this.atmosphere = new Atmosphere(scene, camera);

    // Sun shadow camera sits up the light direction, above the map.
    this.sun.position = this.sun.direction.scale(-60);

    // Color grading once for everyone (was desktop-only through an extra
    // full-screen post-process pass; in-shader it costs a few ALU ops).
    const ip = scene.imageProcessingConfiguration;
    ip.isEnabled = true;
    ip.contrast = 1.12;
    ip.exposure = 1.05;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_STANDARD;

    // Far plane: maps are ~60 m across, the sky dome is 400 m. The default
    // (10 km) wastes depth precision → z-fighting on distant box faces.
    camera.maxZ = 600;

    (window as any).__applyGraphicsQuality = (s: GfxSetting) => this.apply(s);
  }

  getLevel(): GfxLevel { return this.level; }
  getSetting(): GfxSetting { return this.setting; }

  /** Apply a quality setting (also stores it). Safe to call any time. */
  apply(setting: GfxSetting = getGfxSetting()): void {
    this.setting = setting;
    setGfxSetting(setting);
    const level = resolveGfxLevel(setting, this.opts.isMobile);
    this.level = level;

    // Resolution. Auto starts at the medium resolution cap and lets the
    // dynamic-resolution loop below step it down on slow devices.
    const dpr = window.devicePixelRatio || 1;
    const capLevel: GfxLevel = setting === 'auto' && level === 'low' ? 'medium' : level;
    this.baseScaling = 1 / Math.min(DPR_CAP[capLevel][this.device], dpr);
    this.dynFactor = 1;
    this.applyScaling();
    if (setting === 'auto') this.startDynamicResolution();
    else this.stopDynamicResolution();

    // Post-processing pipeline (high only)
    this.setupPipeline(level === 'high');

    // Shadows
    this.setupShadows();
    this.opts.setBlobShadows(level !== 'high');
    // Normal maps: a second texture fetch per pixel on map surfaces.
    this.opts.setMapNormalMaps(level !== 'low');
    // Soft darkening toward the screen corners draws the eye to the
    // crosshair. Part of the same in-shader image processing: no extra pass.
    const ip = this.scene.imageProcessingConfiguration;
    ip.vignetteEnabled = level !== 'low';
    ip.vignetteWeight = 1.6;
    ip.vignetteStretch = 0.3;
    ip.vignetteColor = new Color4(0, 0, 0, 0);
    ip.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
    this.atmosphere.update(this.opts.getMapName(), level);
  }

  /** Call after every map (re)load: rebuilds shadows, sky and fog colors. */
  onMapBuilt(): void {
    this.buildSky();
    this.setupShadows();
    this.atmosphere.update(this.opts.getMapName(), this.level);
  }

  // ── Resolution ────────────────────────────────────────────────────

  private applyScaling(): void {
    // Larger hardware scaling level = fewer pixels.
    this.engine.setHardwareScalingLevel(this.baseScaling / this.dynFactor);
  }

  private startDynamicResolution(): void {
    if (this.dynTimer !== null) return;
    this.lowSince = 0;
    this.highSince = 0;
    this.dynTimer = window.setInterval(() => {
      if (document.hidden) return;
      const fps = this.engine.getFps();
      const now = performance.now();
      // Target: steady 55+ fps. Drop after 2 s below 50, raise after 8 s
      // above 58 (asymmetric so it doesn't oscillate).
      if (fps < 50) {
        this.highSince = 0;
        if (!this.lowSince) this.lowSince = now;
        if (now - this.lowSince > 2000 && this.dynFactor > 0.6) {
          this.dynFactor = Math.max(0.6, Math.round((this.dynFactor - 0.1) * 10) / 10);
          this.applyScaling();
          this.lowSince = now;
        }
      } else if (fps >= 58) {
        this.lowSince = 0;
        if (!this.highSince) this.highSince = now;
        if (now - this.highSince > 8000 && this.dynFactor < 1) {
          this.dynFactor = Math.min(1, Math.round((this.dynFactor + 0.1) * 10) / 10);
          this.applyScaling();
          this.highSince = now;
        }
      } else {
        this.lowSince = 0;
        this.highSince = 0;
      }
    }, 500);
  }

  private stopDynamicResolution(): void {
    if (this.dynTimer !== null) { clearInterval(this.dynTimer); this.dynTimer = null; }
  }

  // ── Post-processing ───────────────────────────────────────────────

  private setupPipeline(on: boolean): void {
    if (!on) {
      if (this.pipeline) { this.pipeline.dispose(); this.pipeline = null; }
      return;
    }
    if (this.pipeline) return;
    const p = new DefaultRenderingPipeline('gfxPipeline', true, this.scene, [this.camera]);
    // Rendering into a texture loses the canvas' own antialiasing, so MSAA
    // has to be requested here (fanless Macs: 2 samples).
    p.samples = this.device === 'desktop' ? 4 : 2;
    p.fxaaEnabled = false;
    p.sharpenEnabled = false;
    p.bloomEnabled = true;
    p.bloomThreshold = 0.92;
    p.bloomWeight = 0.18;
    p.bloomKernel = 48;
    p.bloomScale = 0.5;
    // The pipeline's own image-processing step replaces the in-shader one
    // with the same scene settings (contrast/exposure/tonemap).
    p.imageProcessingEnabled = true;
    this.pipeline = p;
  }

  // ── Shadows ───────────────────────────────────────────────────────

  private setupShadows(): void {
    const level = this.level;
    const mapMeshes = this.opts.getMapMeshes().filter(m => !m.isDisposed());
    this.mapSet = new Set(mapMeshes);

    if (level === 'low') {
      if (this.shadowGen) { this.shadowGen.dispose(); this.shadowGen = null; }
      this.setReceivers(mapMeshes, false);
      return;
    }

    const size = level === 'high' ? 2048 : 1024;
    if (this.shadowGen && this.shadowGen.getShadowMap()?.getSize().width !== size) {
      this.shadowGen.dispose();
      this.shadowGen = null;
    }
    if (!this.shadowGen) {
      const sg = new ShadowGenerator(size, this.sun);
      sg.usePercentageCloserFiltering = true;
      sg.filteringQuality = level === 'high' ? ShadowGenerator.QUALITY_MEDIUM : ShadowGenerator.QUALITY_LOW;
      sg.bias = 0.0015;
      sg.normalBias = 0.02;
      sg.darkness = 0.35;
      sg.transparencyShadow = false;
      this.shadowGen = sg;
    }
    const sg = this.shadowGen;
    const sm = sg.getShadowMap()!;

    // Casters: map geometry (not the ground plane), plus players + their
    // weapons on high. Pickups, sky, invisible anchors and the first-person
    // view model (rendering group 1) never cast.
    const isMapCaster = (m: AbstractMesh) => this.mapSet.has(m) && m.name !== 'ground';
    if (level === 'high') {
      sm.renderList = null;
      sm.renderListPredicate = (m: AbstractMesh) =>
        m.isEnabled() && m.isVisible && m.renderingGroupId === 0 &&
        (isMapCaster(m) || !!m.skeleton || m.name.startsWith('tpWeaponMesh_'));
      sm.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME;
    } else {
      // Static: render the map into the shadow map once per map load.
      (sm as any).renderListPredicate = null;
      sm.renderList = mapMeshes.filter(isMapCaster);
      sm.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      sm.resetRefreshCounter();
      // Casters whose depth shader isn't compiled yet are skipped by that
      // single render, so render it once more when the scene is ready.
      this.scene.executeWhenReady(() => { if (this.shadowGen === sg) sm.resetRefreshCounter(); });
    }
    // Fit the light's ortho frustum to the map now (map is static, players
    // stay inside it), then lock it so moving players don't re-fit it.
    this.fitLightToMap(mapMeshes);

    this.setReceivers(mapMeshes, true);
  }

  private fitLightToMap(mapMeshes: AbstractMesh[]): void {
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of mapMeshes) {
      if (m.name === 'ground') continue;
      m.computeWorldMatrix(true);
      const bb = m.getBoundingInfo().boundingBox;
      min = Vector3.Minimize(min, bb.minimumWorld);
      max = Vector3.Maximize(max, bb.maximumWorld);
    }
    if (!isFinite(min.x)) return;
    // Players stand up to ~2 m above the tallest box top / ground.
    max.y += 2.5;
    min.y = Math.min(min.y, 0);
    const center = min.add(max).scale(0.5);
    const radius = max.subtract(min).length() / 2;
    this.sun.position = center.subtract(this.sun.direction.normalizeToNew().scale(radius + 10));
    this.sun.autoUpdateExtends = false;
    this.sun.autoCalcShadowZBounds = false;
    this.sun.orthoLeft = -radius;
    this.sun.orthoRight = radius;
    this.sun.orthoTop = radius;
    this.sun.orthoBottom = -radius;
    this.sun.shadowMinZ = 1;
    this.sun.shadowMaxZ = 2 * radius + 20;
  }

  /** Toggle receiveShadows on map meshes. Their materials are frozen, so
   *  unfreeze → let them recompile with the shadow define → freeze again. */
  private setReceivers(meshes: AbstractMesh[], on: boolean): void {
    const mats = new Set<Material>();
    for (const m of meshes) {
      if (m.receiveShadows === on) continue;
      if (m.material) mats.add(m.material);
      for (const c of m.getChildMeshes(false)) {
        if (c.material) mats.add(c.material);
        c.receiveShadows = on;
      }
    }
    for (const mat of mats) if (mat.isFrozen) mat.unfreeze();
    for (const m of meshes) m.receiveShadows = on;
    if (mats.size === 0) return;
    this.scene.executeWhenReady(() => {
      for (const mat of mats) if (!mat.isFrozen && this.scene.materials.includes(mat)) mat.freeze();
    });
  }

  // ── Sky ───────────────────────────────────────────────────────────

  /** Gradient sky dome from the map's sky color (set by map.ts as the
   *  clear color), with the fog tinted to the horizon so far geometry
   *  melts into the sky instead of into a flat grey wall. */
  private buildSky(): void {
    const c = this.scene.clearColor;
    const sky = new Color3(c.r, c.g, c.b);
    const haze = new Color3(0.92, 0.94, 0.96);
    const horizon = Color3.Lerp(sky, haze, 0.55);
    const zenith = sky.scale(0.78);
    const below = Color3.Lerp(horizon, new Color3(0.6, 0.6, 0.58), 0.4);

    if (this.sky) { this.sky.dispose(false, true); this.sky = null; }
    const dome = MeshBuilder.CreateSphere('gfxSkyDome', { diameter: 400, segments: 16, sideOrientation: Mesh.BACKSIDE }, this.scene);
    const pos = dome.getVerticesData(VertexBuffer.PositionKind)!;
    const cols = new Float32Array((pos.length / 3) * 4);
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 4) {
      const h = pos[i + 1] / 200; // -1..1
      let col: Color3;
      if (h >= 0) col = Color3.Lerp(horizon, zenith, Math.pow(h, 0.6));
      else col = Color3.Lerp(horizon, below, Math.min(1, -h * 4));
      cols[j] = col.r; cols[j + 1] = col.g; cols[j + 2] = col.b; cols[j + 3] = 1;
    }
    dome.setVerticesData(VertexBuffer.ColorKind, cols);
    const mat = new StandardMaterial('gfxSkyMat', this.scene);
    mat.disableLighting = true;
    mat.emissiveColor = new Color3(1, 1, 1);
    mat.diffuseColor = new Color3(0, 0, 0);
    mat.specularColor = new Color3(0, 0, 0);
    mat.fogEnabled = false;
    // No depth write: anything in front simply overwrites the sky. The sky
    // is graded like the rest of the scene so it matches the fog color.
    mat.disableDepthWrite = true;
    mat.freeze();
    dome.material = mat;
    dome.infiniteDistance = true;
    dome.isPickable = false;
    dome.applyFog = false;
    dome.renderingGroupId = 0;
    dome.freezeWorldMatrix();
    this.sky = dome;

    this.scene.fogColor = horizon.clone();
    this.scene.clearColor = new Color4(horizon.r, horizon.g, horizon.b, 1);

    // Ambient ground bounce takes a little of the horizon tint.
    this.ambient.groundColor = Color3.Lerp(new Color3(0.5, 0.45, 0.35), horizon, 0.15);
  }
}
