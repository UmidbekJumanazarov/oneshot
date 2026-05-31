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
const WEAPON_BY_TEAM: Record<Team, string> = { blue: 'm4', red: 'ak' };

let cache: { [team: string]: { [skin: string]: string } } | null = null;
let inFlight: Promise<typeof cache> | null = null;

export async function getSkinPreviews(): Promise<{ [team: string]: { [skin: string]: string } }> {
  if (cache) return cache;
  if (inFlight) return inFlight as Promise<any>;

  inFlight = (async () => {
    const result: { [team: string]: { [skin: string]: string } } = { blue: {}, red: {} };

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

        const camera = new ArcRotateCamera('cam', -Math.PI / 2.5, Math.PI / 2.3, 1.6, Vector3.Zero(), scene);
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
        const maxDim = Math.max(size.x, size.y, size.z);
        camera.target = center;
        camera.radius = maxDim * 1.7;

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

  return inFlight as Promise<any>;
}
