import {
  Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight,
  Color3, Color4, SceneLoader, TransformNode,
} from '@babylonjs/core';
import { applyWeaponSkin } from './weaponSkins.js';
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

        // Soft tri-light for nice metallic highlights
        const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
        hemi.intensity = 0.55;
        hemi.diffuse = new Color3(1, 0.96, 0.88);

        const key = new DirectionalLight('key', new Vector3(-0.5, -0.8, -0.4), scene);
        key.intensity = 0.85;
        key.diffuse = new Color3(1, 1, 1);

        const fill = new DirectionalLight('fill', new Vector3(0.7, -0.2, 0.5), scene);
        fill.intensity = 0.35;
        fill.diffuse = new Color3(0.7, 0.85, 1);

        // Load weapon once per team
        const teamId = teamKey === 'blue' ? 0 : 1;
        const weaponName = WEAPON_BY_TEAM[teamKey];
        const container = await SceneLoader.LoadAssetContainerAsync(
          '/models/weapons/', `${weaponName}.glb`, scene
        );
        container.addAllToScene();
        const meshes = container.meshes;

        // Reparent everything under a single root so we can normalize orientation.
        // Different GLBs have different internal axes — we rotate to make sure
        // the rifle's long axis always ends up horizontal along world X.
        const root = new TransformNode('previewRoot', scene);
        for (const n of container.rootNodes) {
          if (!n.parent) n.parent = root;
        }

        // Compute initial bbox to figure out which axis is longest
        const computeBbox = () => {
          let min = new Vector3(Infinity, Infinity, Infinity);
          let max = new Vector3(-Infinity, -Infinity, -Infinity);
          for (const m of meshes) {
            if (!m.getBoundingInfo) continue;
            m.computeWorldMatrix(true);  // refresh after parent rotation
            const bb = m.getBoundingInfo().boundingBox;
            min = Vector3.Minimize(min, bb.minimumWorld);
            max = Vector3.Maximize(max, bb.maximumWorld);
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
          applyWeaponSkin(scene, meshes, teamId, skin);
          // Render two frames (some skin textures load async)
          scene.render();
          await new Promise(r => requestAnimationFrame(() => r(null)));
          scene.render();
          // Capture + auto-center: find content bbox by scanning alpha,
          // then re-draw centered with padding into a final canvas.
          result[teamKey][skin] = captureAndCenter(canvas, 0.06);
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

  // Fill with the dark scene background that the cards expect
  oc.fillStyle = '#0a0c10';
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
