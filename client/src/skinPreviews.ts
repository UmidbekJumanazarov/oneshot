import {
  Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight,
  Color3, Color4, SceneLoader,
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

    // Hidden offscreen canvas for rendering. Smallish — these are thumbnails.
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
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

        // Frame the weapon: compute bounding box, position camera relative
        let min = new Vector3(Infinity, Infinity, Infinity);
        let max = new Vector3(-Infinity, -Infinity, -Infinity);
        for (const m of meshes) {
          if (!m.getBoundingInfo) continue;
          const bb = m.getBoundingInfo().boundingBox;
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
        const center = min.add(max).scale(0.5);
        const size = max.subtract(min);
        // For a rifle the "long" dimension is what matters most; we want
        // the weapon to span roughly 80% of the frame width.
        const longestDim = Math.max(size.x, size.z);  // typically X or Z is along the barrel
        camera.target = center;
        // Distance derived from FOV: half the dim should subtend ~half the FOV
        // radius = (half-dim) / tan(half-fov), with a small padding factor
        const halfFov = camera.fov / 2;
        camera.radius = (longestDim / 2) / Math.tan(halfFov) * 1.15;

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
