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
        scene.clearColor = new Color4(0.04, 0.04, 0.06, 1);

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

        // Center the model at world origin so the camera target = origin
        root.position = root.position.subtract(bb.center);
        bb = computeBbox();

        // Now shift the whole model DOWN so the rifle sits in the bottom
        // half of the frame (CS:GO inspect-screen feel). This is purely a
        // model translation — camera angles stay identical so orientation
        // never gets flipped.
        root.position.y -= bb.size.y * 0.18;

        // Frame the camera based on the now-normalized bbox
        const longestDim = bb.size.x;
        camera.target = Vector3.Zero();
        camera.alpha = -Math.PI / 2 - 0.15;  // ~ -π/2.4: slight 3/4 angle from pure +Z side
        const halfFov = camera.fov / 2;
        // Tighter padding: 1.0 = barely contained, 1.2 was too loose
        camera.radius = (longestDim / 2) / Math.tan(halfFov) * 1.0;

        for (const skin of SKIN_NAMES) {
          // Apply skin to all meshes with materials
          applyWeaponSkin(scene, meshes, teamId, skin);
          // Render two frames (some skin textures load async)
          scene.render();
          await new Promise(r => requestAnimationFrame(() => r(null)));
          scene.render();
          // Capture
          result[teamKey][skin] = canvas.toDataURL('image/png');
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
