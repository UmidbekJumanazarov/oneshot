import {
  Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight,
  Color3, Color4, SceneLoader, TransformNode,
} from '@babylonjs/core';
import { applyWeaponSkin, makeWeaponTexture } from './weaponSkins.js';
import { SKINS as SKIN_NAMES } from './weaponSkins.js';

/**
 * Per-skin previews of each team's weapon. Lazily generated on first call,
 * then cached forever. Returns dataURL strings for each (team, skin) pair
 * that the UI can use directly as `<img src>`.
 *
 * Implementation: spins up a tiny Babylon engine on an offscreen canvas,
 * loads the weapon GLB once per team, and re-renders the scene with each
 * skin applied. Frames captured via canvas.toDataURL().
 */

type Team = 'blue' | 'red';
const WEAPON_BY_TEAM: Record<Team, string> = { blue: 'm4a1', red: 'ak47' };

/** Manual orientation overrides applied AFTER auto-axis detection.
 *  Each entry adds a rotation in local space (radians, around X/Y/Z).
 *  Use this when an exporter's axis convention makes auto-detect flip
 *  the model the wrong way. */
const ORIENT_OVERRIDE: Record<string, [number, number, number]> = {
  // M4A1: flip 180° around X (was upside-down) + small Z tilt to lift the
  // barrel up so the nose is level with the stock (the M4 GLB has an
  // intrinsic downward angle that AK47 doesn't have).
  m4a1: [Math.PI, 0, -0.22],
};

type PreviewMap = { [team: string]: { [skin: string]: string } };

let cache: PreviewMap | null = null;
let inFlight: Promise<PreviewMap> | null = null;

export async function getSkinPreviews(): Promise<PreviewMap> {
  if (cache) return cache;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const result: PreviewMap = { blue: {}, red: {} };

    // Hidden offscreen canvas for rendering. Aspect 10:7 matches the card
    // image box so we can use object-fit: contain without distortion.
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 280;
    canvas.style.cssText = 'position:absolute;left:-99999px;top:-99999px;pointer-events:none;';
    document.body.appendChild(canvas);

    const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });

    try {
      for (const teamKey of ['blue', 'red'] as Team[]) {
        const scene = new Scene(engine);
        // Transparent background — we'll re-composite each rendered frame
        // onto a final canvas with content-aware centering.
        scene.clearColor = new Color4(0, 0, 0, 0);

        // CS:GO weapon-inspect style framing: side profile, ~3/4 view,
        // close enough that the rifle fills most of the card, narrow FOV
        // so the perspective stays "flat" and elegant.
        const camera = new ArcRotateCamera(
          'cam',
          -Math.PI / 2.4,   // alpha: slight 3/4 tilt from pure side
          Math.PI / 2.05,   // beta: just below horizontal (gentle look-down)
          1.0,              // initial radius (overridden below)
          Vector3.Zero(),
          scene,
        );
        camera.fov = 0.55;  // ~31° — narrower than default 0.8, less wide-angle distortion
        camera.minZ = 0.05;

        // Brighter tri-light for nice metallic highlights — stealth/steel
        // skins are very dark, so we need strong specular contribution
        // to make their silhouettes legible.
        const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
        hemi.intensity = 0.9;
        hemi.diffuse = new Color3(1, 0.96, 0.88);
        hemi.groundColor = new Color3(0.3, 0.32, 0.4);

        const key = new DirectionalLight('key', new Vector3(-0.5, -0.8, -0.4), scene);
        key.intensity = 1.4;
        key.diffuse = new Color3(1, 1, 1);

        const fill = new DirectionalLight('fill', new Vector3(0.7, -0.2, 0.5), scene);
        fill.intensity = 0.6;
        fill.diffuse = new Color3(0.7, 0.85, 1);

        // Rim light from below/back to outline the weapon against the bg
        const rim = new DirectionalLight('rim', new Vector3(0.3, 0.6, 0.7), scene);
        rim.intensity = 0.5;
        rim.diffuse = new Color3(1, 1, 1);

        // Load weapon once per team
        const teamId = teamKey === 'blue' ? 0 : 1;
        const weaponName = WEAPON_BY_TEAM[teamKey];
        const container = await SceneLoader.LoadAssetContainerAsync(
          '/models/weapons/', `${weaponName}.glb`, scene
        );
        container.addAllToScene();
        const meshes = container.meshes;

        // Force-restore visibility + opacity on every mesh. Some GLBs ship
        // materials with alpha=0 or transparencyMode!=OPAQUE which would
        // make parts (or all) of the model invisible in our preview scene.
        for (const m of meshes) {
          (m as any).isVisible = true;
          (m as any).visibility = 1;
          const mat = m.material as any;
          if (mat) {
            if ('alpha' in mat) mat.alpha = 1;
            if ('transparencyMode' in mat) mat.transparencyMode = 0;  // OPAQUE
            if ('alphaMode' in mat) mat.alphaMode = 0;  // ALPHA_DISABLE
          }
        }

        // Reparent everything under a single root so we can normalize orientation.
        const root = new TransformNode('previewRoot', scene);
        for (const n of container.rootNodes) {
          if (!n.parent) n.parent = root;
        }

        // Render once so world matrices are computed before we measure bbox.
        scene.render();
        await new Promise(r => setTimeout(r, 50));
        // Warm-up render — ensures all GLB textures + materials are uploaded
        // to GPU before the first skin capture. Without this, the first one
        // or two skins of each team often render blank because the material
        // pipeline is still resolving.
        scene.render();

        // Compute initial bbox to figure out which axis is longest.
        // Filter out meshes with zero/degenerate bbox (empty placeholders).
        const computeBbox = () => {
          let min = new Vector3(Infinity, Infinity, Infinity);
          let max = new Vector3(-Infinity, -Infinity, -Infinity);
          for (const m of meshes) {
            if (!m.getBoundingInfo) continue;
            m.computeWorldMatrix(true);
            const bb = m.getBoundingInfo().boundingBox;
            const ext = bb.maximumWorld.subtract(bb.minimumWorld);
            // Skip degenerate (point/line) meshes — they break framing
            if (ext.lengthSquared() < 1e-6) continue;
            min = Vector3.Minimize(min, bb.minimumWorld);
            max = Vector3.Maximize(max, bb.maximumWorld);
          }
          if (!isFinite(min.x)) {
            return { min: Vector3.Zero(), max: Vector3.Zero(), size: Vector3.Zero(), center: Vector3.Zero() };
          }
          return { min, max, size: max.subtract(min), center: min.add(max).scale(0.5) };
        };

        let bb = computeBbox();
        // If long axis is Y, rotate 90° around Z so it becomes horizontal X.
        // If long axis is Z, rotate 90° around Y so it becomes X.
        if (bb.size.y > bb.size.x && bb.size.y > bb.size.z) {
          root.rotation.z = -Math.PI / 2;
        } else if (bb.size.z > bb.size.x) {
          root.rotation.y = Math.PI / 2;
        }
        // Per-weapon manual overrides for cases where the GLB exporter's
        // axis convention makes auto-detect choose the wrong "up" face.
        const override = ORIENT_OVERRIDE[weaponName];
        if (override) {
          root.addRotation(override[0], override[1], override[2]);
        }
        // Recompute after rotation
        bb = computeBbox();

        // Center the model at world origin so the camera target = origin.
        // Visual bottom-half offset is now applied in 2D post-processing
        // (captureAndCenter), not in 3D — keeps the orientation untouched.
        root.position = root.position.subtract(bb.center);
        bb = computeBbox();

        // Frame the camera based on the now-normalized bbox
        const longestDim = bb.size.x;
        camera.target = Vector3.Zero();
        camera.alpha = -Math.PI / 2 - 0.15;  // ~ -π/2.4: slight 3/4 angle from pure +Z side
        const halfFov = camera.fov / 2;
        // Slightly looser padding here — captureAndCenter will tighten it
        camera.radius = (longestDim / 2) / Math.tan(halfFov) * 1.4;

        for (const skin of SKIN_NAMES) {
          // Apply skin to all meshes with materials
          applyWeaponSkin(scene, meshes, teamId, skin, false);
          // Generate skin texture once, then force-apply to ALL textures
          // properties Babylon materials might use. This catches materials
          // applyWeaponSkin doesn't recognize (e.g. some PBR variations).
          const skinTex = makeWeaponTexture(scene, teamId, skin);
          for (const m of meshes) {
            const mat = m.material as any;
            if (!mat) continue;
            // Texture slots
            for (const prop of ['albedoTexture', 'diffuseTexture', 'baseTexture', 'emissiveTexture']) {
              if (prop in mat && (prop !== 'emissiveTexture' || !mat[prop])) {
                if (prop !== 'emissiveTexture') mat[prop] = skinTex;
              }
            }
            // CRITICAL: nuke textures that override our metallic/roughness property
            // values. M4 GLB ships with a baked metallicRoughnessTexture that
            // makes everything fully metallic — so without an environment map,
            // dark albedo (steel, camo) renders pure black.
            for (const nukeTex of [
              'metallicTexture', 'metallicRoughnessTexture',
              'reflectivityTexture', 'ambientTexture', 'lightmapTexture',
            ]) {
              if (nukeTex in mat) mat[nukeTex] = null;
            }
            // Reset base/diffuse color to white so the texture isn't tinted to black
            for (const colorProp of ['albedoColor', 'diffuseColor', 'baseColor']) {
              if (colorProp in mat && mat[colorProp]?.set) mat[colorProp].set(1, 1, 1);
            }
            // Visibility / opacity
            if ('alpha' in mat) mat.alpha = 1;
            if ('transparencyMode' in mat) mat.transparencyMode = 0;
            // Lighting response — direct-light friendly (no IBL in preview)
            if ('metallic' in mat) mat.metallic = 0.15;
            if ('roughness' in mat) mat.roughness = 0.7;
            if ('metallicF0Factor' in mat) mat.metallicF0Factor = 0.15;
            if ('specularPower' in mat) mat.specularPower = 32;
            // Increase max lights so all 4 directionals + hemi affect the mesh
            if ('maxSimultaneousLights' in mat) mat.maxSimultaneousLights = 8;
            // Tiny emissive lift — guarantees mesh is never pitch-black even
            // if PBR resolves to zero (some skins are very dark)
            if ('emissiveColor' in mat && mat.emissiveColor?.set) {
              mat.emissiveColor.set(0.06, 0.06, 0.07);
            }
          }
          // Robust capture: 5 render passes with real time delays so the GPU
          // can upload the new DynamicTexture and resolve material state.
          // We then verify the capture isn't blank — if it is, do another
          // pass before accepting.
          const renderAndDelay = async () => {
            scene.render();
            await new Promise(r => setTimeout(r, 30));
          };
          for (let i = 0; i < 5; i++) await renderAndDelay();

          let dataUrl = captureAndCenter(canvas, 0.06);
          // Re-capture once if the result looks blank/all-bg (very rare,
          // but happens on first skin sometimes when GPU isn't caught up)
          if (looksBlank(canvas)) {
            for (let i = 0; i < 3; i++) await renderAndDelay();
            dataUrl = captureAndCenter(canvas, 0.06);
          }
          result[teamKey][skin] = dataUrl;
        }
        scene.dispose();
      }
    } finally {
      engine.dispose();
      canvas.remove();
    }

    cache = result;
    inFlight = null;
    return result;
  })();

  return inFlight;
}

/** Quick heuristic: was the rendered canvas mostly empty? Used to detect
 *  when a render pass missed (texture not uploaded, material not resolved)
 *  so we can retry with more time. */
function looksBlank(srcCanvas: HTMLCanvasElement): boolean {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = w; tmp.height = h;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(srcCanvas, 0, 0);
  const data = tctx.getImageData(0, 0, w, h).data;
  let opaque = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 8) opaque++;
  }
  // If less than 0.5% of the canvas has any rendered pixels, it's blank.
  return opaque < (w * h) * 0.005;
}

/**
 * Read alpha pixels from the rendered canvas, find the bounding box of
 * visible (non-transparent) pixels, and re-draw the weapon centered in
 * a fresh canvas with consistent padding.
 *
 * This makes centering deterministic: the rifle will always sit exactly
 * in the visual middle regardless of 3D bbox quirks or asymmetric model
 * geometry. Returns dataURL.
 */
function captureAndCenter(srcCanvas: HTMLCanvasElement, padFrac = 0.06): string {
  const w = srcCanvas.width;
  const h = srcCanvas.height;

  // WebGL canvas can't expose a 2d context. Copy into a 2D scratch canvas
  // first so we can read the alpha channel via getImageData.
  const scratch = document.createElement('canvas');
  scratch.width = w;
  scratch.height = h;
  const sctx = scratch.getContext('2d')!;
  sctx.drawImage(srcCanvas, 0, 0);
  const data = sctx.getImageData(0, 0, w, h).data;

  // Find bounding box of non-transparent pixels
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // No content? Fall back to original canvas.
  if (maxX < 0) return srcCanvas.toDataURL('image/png');

  const contentW = maxX - minX + 1;
  const contentH = maxY - minY + 1;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const oc = out.getContext('2d')!;

  // Subtle radial gradient bg: medium gray center fading to very dark
  // edges — gives contrast for both bright (gold) and dark (stealth) skins
  // while still feeling like a unified card.
  const grad = oc.createRadialGradient(w / 2, h / 2, w * 0.1, w / 2, h / 2, w * 0.7);
  grad.addColorStop(0, '#2a2f38');
  grad.addColorStop(1, '#0f1116');
  oc.fillStyle = grad;
  oc.fillRect(0, 0, w, h);

  // Compute scale to fit content with padding on all sides
  const padW = w * padFrac;
  const padH = h * padFrac;
  const availW = w - padW * 2;
  const availH = h - padH * 2;
  const scale = Math.min(availW / contentW, availH / contentH);

  const drawW = contentW * scale;
  const drawH = contentH * scale;
  // Center horizontally; bias slightly downward so the rifle sits in the
  // bottom-half of the frame (CS:GO inspect feel).
  const drawX = (w - drawW) / 2;
  const drawY = (h - drawH) / 2 + h * 0.08;

  oc.drawImage(scratch, minX, minY, contentW, contentH, drawX, drawY, drawW, drawH);
  return out.toDataURL('image/png');
}
