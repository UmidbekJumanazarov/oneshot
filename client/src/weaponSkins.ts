import { Scene, DynamicTexture, Color3, Mesh, Material, BaseTexture } from '@babylonjs/core';

export const SKINS = [
  'default', 'camo', 'carbon', 'gold', 'stealth',
  'urban', 'desert', 'forest', 'digital', 'neon',
  'frost', 'magma', 'chrome', 'toxic', 'crimson',
  'neon_strike', 'neon_cyber', 'neon_toxic', 'neon_plasma', 'neon_flash',
] as const;
export type SkinName = typeof SKINS[number];

/** Generate procedural weapon texture by skin name. 5 skins available. */
export function makeWeaponTexture(scene: Scene, team: number, skin: string = 'default'): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture(`weaponTex_${skin}`, size, scene, false);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const teamWarm = team === 1;

  switch (skin) {
    case 'camo': {
      const palette = teamWarm
        ? [['#332515','#5a3f25'],['#7a5d3a','#3d2a18'],['#a87a3f','#5d4220']]
        : [['#1f2530','#3a4555'],['#5a6878','#283040'],['#7a8694','#1a1f28']];
      ctx.fillStyle = palette[0][1];
      ctx.fillRect(0, 0, size, size);
      for (const [light, dark] of palette) {
        for (let i = 0; i < 50; i++) {
          const x = Math.random() * size;
          const y = Math.random() * size;
          const r = 12 + Math.random() * 28;
          ctx.fillStyle = light;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = dark;
          ctx.beginPath(); ctx.arc(x + 3, y + 3, r * 0.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      for (let i = 0; i < 3000; i++) {
        ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.3})`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      break;
    }
    case 'carbon': {
      ctx.fillStyle = '#15161a';
      ctx.fillRect(0, 0, size, size);
      const cell = 8;
      for (let y = 0; y < size; y += cell) {
        for (let x = 0; x < size; x += cell) {
          const dark = ((x + y) / cell) % 2 === 0;
          ctx.fillStyle = dark ? '#1a1c20' : '#252830';
          ctx.fillRect(x, y, cell, cell);
          ctx.fillStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.10)';
          ctx.beginPath();
          ctx.moveTo(x + 1, y + cell - 1);
          ctx.lineTo(x + cell - 1, y + 1);
          ctx.lineTo(x + cell - 1, y + 2);
          ctx.lineTo(x + 2, y + cell - 1);
          ctx.fill();
        }
      }
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(Math.PI / 4);
      const accentColor = teamWarm ? '#d2440f' : '#0085ff';
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(-size, -8, size * 2, 5);
      ctx.fillRect(-size, 12, size * 2, 2);
      ctx.restore();
      break;
    }
    case 'gold': {
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#fff5b8');
      grad.addColorStop(0.4, '#f6c545');
      grad.addColorStop(0.7, '#c08e1e');
      grad.addColorStop(1, '#6e4910');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(60,40,5,0.6)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        const cx = Math.random() * size;
        const cy = Math.random() * size;
        const r = 15 + Math.random() * 35;
        for (let a = 0; a < Math.PI * 2; a += 0.1) {
          const rr = r + Math.sin(a * 5) * 3;
          const px = cx + Math.cos(a) * rr;
          const py = cy + Math.sin(a) * rr;
          if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      for (let i = 0; i < 800; i++) {
        ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.7})`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      ctx.fillStyle = 'rgba(255,180,40,0.15)';
      ctx.fillRect(0, 0, size, size);
      break;
    }
    case 'stealth': {
      ctx.fillStyle = '#0a0b0e';
      ctx.fillRect(0, 0, size, size);
      const accent = teamWarm ? 'rgba(255,87,26,' : 'rgba(0,150,255,';
      const hexSize = 12;
      for (let y = 0; y < size + hexSize; y += hexSize * 1.5) {
        for (let x = 0; x < size + hexSize; x += hexSize * Math.sqrt(3)) {
          const off = (y / (hexSize * 1.5)) % 2 === 0 ? 0 : hexSize * Math.sqrt(3) / 2;
          const cx = x + off;
          const cy = y;
          ctx.strokeStyle = accent + (Math.random() * 0.15 + 0.08) + ')';
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (Math.PI / 3) * i + Math.PI / 6;
            const px = cx + Math.cos(a) * hexSize;
            const py = cy + Math.sin(a) * hexSize;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
          if (Math.random() < 0.06) {
            ctx.fillStyle = accent + '0.25)';
            ctx.fill();
          }
        }
      }
      break;
    }
    case 'urban': {
      // Tactical urban camo: light/dark grey blotches
      const palette = [['#5a5e66', '#3a3d44'], ['#7c8087', '#2a2d34'], ['#9aa0a8', '#1c1f24']];
      ctx.fillStyle = '#3a3d44';
      ctx.fillRect(0, 0, size, size);
      for (const [light, dark] of palette) {
        for (let i = 0; i < 60; i++) {
          ctx.fillStyle = light;
          const x = Math.random() * size, y = Math.random() * size, r = 8 + Math.random() * 22;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = dark;
          ctx.beginPath(); ctx.arc(x + 2, y + 2, r * 0.45, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Stencil number
      ctx.font = 'bold 36px sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText('07', size * 0.65, size * 0.85);
      break;
    }
    case 'desert': {
      // Sand/khaki camo
      const palette = [['#c9a86b', '#7a5d3a'], ['#9c7e4a', '#5d4525'], ['#dac28b', '#8e6f3c']];
      ctx.fillStyle = '#7a5d3a';
      ctx.fillRect(0, 0, size, size);
      for (const [light, dark] of palette) {
        for (let i = 0; i < 50; i++) {
          ctx.fillStyle = light;
          const x = Math.random() * size, y = Math.random() * size, r = 10 + Math.random() * 26;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = dark;
          ctx.beginPath(); ctx.arc(x + 3, y + 3, r * 0.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      for (let i = 0; i < 2500; i++) {
        ctx.fillStyle = `rgba(255,210,140,${Math.random() * 0.25})`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      break;
    }
    case 'forest': {
      // Forest woodland camo
      const palette = [['#3a5230', '#1c2818'], ['#5a7242', '#2a3a22'], ['#283a1c', '#0f1808']];
      ctx.fillStyle = '#1c2818';
      ctx.fillRect(0, 0, size, size);
      for (const [light, dark] of palette) {
        for (let i = 0; i < 55; i++) {
          ctx.fillStyle = light;
          const x = Math.random() * size, y = Math.random() * size, r = 10 + Math.random() * 28;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = dark;
          ctx.beginPath(); ctx.arc(x + 3, y + 3, r * 0.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Black tree-bark cracks
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2;
      for (let i = 0; i < 30; i++) {
        ctx.beginPath();
        const sx = Math.random() * size, sy = Math.random() * size;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (Math.random() - 0.5) * 40, sy + (Math.random() - 0.5) * 60);
        ctx.stroke();
      }
      break;
    }
    case 'digital': {
      // Pixelated 8-bit digital camo
      const palette = teamWarm
        ? ['#5a2a18', '#7d3920', '#3a1c12', '#2a1208', '#a04022']
        : ['#1a3550', '#284d72', '#0f2238', '#06121e', '#3a6a96'];
      const cell = 10;
      for (let y = 0; y < size; y += cell) {
        for (let x = 0; x < size; x += cell) {
          ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
          ctx.fillRect(x, y, cell, cell);
        }
      }
      // Sub-cell highlights
      for (let i = 0; i < 800; i++) {
        const x = Math.floor(Math.random() * (size / 5)) * 5;
        const y = Math.floor(Math.random() * (size / 5)) * 5;
        ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.12})`;
        ctx.fillRect(x, y, 5, 5);
      }
      break;
    }
    case 'neon':
    case 'neon_strike':
    case 'neon_cyber':
    case 'neon_toxic':
    case 'neon_plasma':
    case 'neon_flash': {
      ctx.fillStyle = '#0a0612';
      ctx.fillRect(0, 0, size, size);
      
      let a, b;
      if (skin === 'neon' || skin === 'neon_strike') {
        a = teamWarm ? '255,80,180' : '0,220,255';
        b = teamWarm ? '255,180,40' : '160,80,255';
      } else if (skin === 'neon_cyber') {
        a = teamWarm ? '255,0,80' : '0,255,180';
        b = teamWarm ? '180,0,255' : '0,100,255';
      } else if (skin === 'neon_toxic') {
        a = teamWarm ? '180,255,0' : '80,255,0';
        b = teamWarm ? '255,100,0' : '0,255,100';
      } else if (skin === 'neon_plasma') {
        a = teamWarm ? '255,100,0' : '0,150,255';
        b = teamWarm ? '255,200,0' : '0,255,200';
      } else if (skin === 'neon_flash') {
        a = teamWarm ? '255,255,0' : '255,255,255';
        b = teamWarm ? '255,150,0' : '200,200,255';
      } else {
        a = '255,255,255'; b = '100,100,100';
      }

      // Wide diagonal stripes
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(-Math.PI / 5);
      for (let i = -size; i < size; i += 22) {
        const grad = ctx.createLinearGradient(i, 0, i + 8, 0);
        grad.addColorStop(0, `rgba(${a}, 0)`);
        grad.addColorStop(0.5, `rgba(${a}, 0.85)`);
        grad.addColorStop(1, `rgba(${a}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(i, -size, 8, size * 2);
      }
      for (let i = -size; i < size; i += 28) {
        const grad = ctx.createLinearGradient(i, 0, i + 4, 0);
        grad.addColorStop(0, `rgba(${b}, 0)`);
        grad.addColorStop(0.5, `rgba(${b}, 0.6)`);
        grad.addColorStop(1, `rgba(${b}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(i + 12, -size, 4, size * 2);
      }
      ctx.restore();
      // Dot glow
      for (let i = 0; i < 80; i++) {
        ctx.fillStyle = `rgba(${i % 2 ? a : b}, ${0.3 + Math.random() * 0.5})`;
        ctx.beginPath();
        ctx.arc(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'frost': {
      // Ice blue with crystalline cracks
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#a8d4e8');
      grad.addColorStop(0.4, '#5a8ea8');
      grad.addColorStop(0.8, '#2c4858');
      grad.addColorStop(1, '#142028');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      // Crystalline white cracks
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 35; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const branches = 3 + Math.floor(Math.random() * 4);
        for (let b = 0; b < branches; b++) {
          const ang = Math.random() * Math.PI * 2;
          const len = 8 + Math.random() * 22;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
          ctx.stroke();
        }
      }
      // Sparkle dots
      for (let i = 0; i < 200; i++) {
        ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.7})`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      break;
    }
    case 'magma': {
      // Glowing lava/magma
      const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.9);
      grad.addColorStop(0, '#ffd040');
      grad.addColorStop(0.3, '#ff6010');
      grad.addColorStop(0.6, '#a02000');
      grad.addColorStop(1, '#1c0a05');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      // Crack veins (dark)
      ctx.strokeStyle = 'rgba(20,5,0,0.85)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 40; i++) {
        ctx.beginPath();
        const sx = Math.random() * size;
        const sy = Math.random() * size;
        ctx.moveTo(sx, sy);
        let x = sx, y = sy;
        for (let s = 0; s < 5; s++) {
          x += (Math.random() - 0.5) * 30;
          y += (Math.random() - 0.5) * 30;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      // Glowing spots
      for (let i = 0; i < 60; i++) {
        const radial = ctx.createRadialGradient(0, 0, 0, 0, 0, 8);
        radial.addColorStop(0, 'rgba(255,240,100,0.9)');
        radial.addColorStop(1, 'rgba(255,100,0,0)');
        ctx.fillStyle = radial;
        ctx.save();
        ctx.translate(Math.random() * size, Math.random() * size);
        ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'chrome': {
      // Mirror/chrome with rainbow sheen
      const grad = ctx.createLinearGradient(0, 0, 0, size);
      grad.addColorStop(0, '#f0f5ff');
      grad.addColorStop(0.3, '#a8b0c0');
      grad.addColorStop(0.5, '#d0d8e8');
      grad.addColorStop(0.7, '#586070');
      grad.addColorStop(1, '#101820');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      // Subtle rainbow shimmer
      const sheen = ctx.createLinearGradient(0, size * 0.4, size, size * 0.6);
      sheen.addColorStop(0, 'rgba(255,150,180,0)');
      sheen.addColorStop(0.4, 'rgba(180,200,255,0.25)');
      sheen.addColorStop(0.6, 'rgba(255,200,180,0.25)');
      sheen.addColorStop(1, 'rgba(150,255,200,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, size, size);
      // Brushed lines
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 0.5;
      for (let i = 0; i < 80; i++) {
        ctx.beginPath();
        const y = Math.random() * size;
        ctx.moveTo(0, y); ctx.lineTo(size, y + (Math.random() - 0.5) * 4);
        ctx.stroke();
      }
      break;
    }
    case 'toxic': {
      // Radioactive toxic green
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#1a3008');
      grad.addColorStop(0.5, '#3a6a14');
      grad.addColorStop(1, '#0a1404');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      // Glowing green spots
      for (let i = 0; i < 30; i++) {
        const radial = ctx.createRadialGradient(0, 0, 0, 0, 0, 14);
        radial.addColorStop(0, 'rgba(180,255,80,0.8)');
        radial.addColorStop(0.5, 'rgba(120,200,40,0.4)');
        radial.addColorStop(1, 'rgba(60,140,20,0)');
        ctx.fillStyle = radial;
        ctx.save();
        ctx.translate(Math.random() * size, Math.random() * size);
        ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      // Drip streaks
      ctx.strokeStyle = 'rgba(160,255,80,0.6)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        const x = Math.random() * size;
        const y = Math.random() * size * 0.5;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (Math.random() - 0.5) * 4, y + 30 + Math.random() * 50);
        ctx.stroke();
      }
      // Radiation symbol stencil
      ctx.fillStyle = 'rgba(220,255,150,0.5)';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('☢', size * 0.78, size * 0.22);
      break;
    }
    case 'crimson': {
      // Deep blood red leather
      const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.8);
      grad.addColorStop(0, '#a02218');
      grad.addColorStop(0.5, '#5c1208');
      grad.addColorStop(1, '#1c0604');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      // Leather texture: noise + curved lines
      for (let i = 0; i < 4000; i++) {
        const v = (Math.random() - 0.5) * 60;
        ctx.fillStyle = `rgba(${100 + v},${20 + v / 3},${15 + v / 4},0.5)`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      // Stitching pattern
      ctx.strokeStyle = 'rgba(255,200,100,0.4)';
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 5]);
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        const y = (size / 7) * (i + 1);
        ctx.moveTo(0, y); ctx.lineTo(size, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // Gold accent stripe
      ctx.fillStyle = 'rgba(220,170,60,0.7)';
      ctx.fillRect(0, size / 2 - 1, size, 2);
      break;
    }
    default: {
      // 'default' STEEL: brushed metal with team accent stripes
      const base = teamWarm ? { r: 60, g: 50, b: 40 } : { r: 50, g: 55, b: 65 };
      ctx.fillStyle = `rgb(${base.r}, ${base.g}, ${base.b})`;
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 1) {
        const v = (Math.random() - 0.5) * 30;
        ctx.fillStyle = `rgba(255,255,255,${Math.abs(v) / 100})`;
        ctx.fillRect(0, y, size, 1);
      }
      for (let i = 0; i < 4000; i++) {
        const v = (Math.random() - 0.5) * 50;
        const r = Math.max(0, Math.min(255, base.r + v));
        const g = Math.max(0, Math.min(255, base.g + v));
        const b = Math.max(0, Math.min(255, base.b + v));
        ctx.fillStyle = `rgba(${r|0}, ${g|0}, ${b|0}, 0.5)`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 0.4;
      for (let i = 0; i < 60; i++) {
        ctx.beginPath();
        const x = Math.random() * size;
        const y = Math.random() * size;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (Math.random() - 0.5) * 60, y + (Math.random() - 0.5) * 4);
        ctx.stroke();
      }
      const accent = teamWarm ? 'rgba(220,90,40,0.7)' : 'rgba(80,150,220,0.7)';
      ctx.fillStyle = accent;
      ctx.fillRect(0, size / 2 - 2, size, 1);
      ctx.fillStyle = teamWarm ? 'rgba(255,140,40,0.4)' : 'rgba(140,200,255,0.4)';
      ctx.fillRect(0, size / 2 - 4, size, 1);
      const grad2 = ctx.createRadialGradient(size/2, size/2, size*0.3, size/2, size/2, size*0.7);
      grad2.addColorStop(0, 'rgba(0,0,0,0)');
      grad2.addColorStop(1, 'rgba(0,0,0,0.5)');
      ctx.fillStyle = grad2;
      ctx.fillRect(0, 0, size, size);
    }
  }
  tex.update();
  return tex;
}

// ─── Shared skin resources ──────────────────────────────────────────
// Every remote player's weapon used to get its own 256px procedural
// DynamicTexture (thousands of canvas ops + a GPU upload) and one cloned
// material PER SUB-MESH (the AK has 8). Both are identical for a given
// team+skin, so they are now built once per scene and shared.
// Shared objects get a no-op dispose(): players call
// weaponMesh.dispose(false, true) on leave, which would otherwise destroy
// the texture/material other weapons still use (the old "white weapon"
// bug). They are really disposed together with their scene.
const sceneTexCache = new WeakMap<Scene, Map<string, DynamicTexture>>();
const sceneMatCache = new WeakMap<Scene, Map<string, Material>>();

function protectShared(obj: Material | BaseTexture, scene: Scene): void {
  const realDispose = obj.dispose.bind(obj);
  (obj as any).__sharedWeaponSkin = true;
  (obj as any).dispose = () => { /* shared: disposed with the scene */ };
  scene.onDisposeObservable.addOnce(() => { try { realDispose(); } catch {} });
}

/** Cached (per scene/team/skin) procedural weapon texture. Never dispose the result. */
export function getWeaponTexture(scene: Scene, team: number, skin: string): DynamicTexture {
  let cache = sceneTexCache.get(scene);
  if (!cache) { cache = new Map(); sceneTexCache.set(scene, cache); }
  const key = `${team}|${skin}`;
  let tex = cache.get(key);
  if (!tex) {
    tex = makeWeaponTexture(scene, team, skin);
    protectShared(tex, scene);
    cache.set(key, tex);
  }
  return tex;
}

function configureSkinMaterial(mat: any, tex: DynamicTexture, isNeon: boolean): void {
  if ('albedoTexture' in mat) {
    mat.albedoTexture = tex;
    if (mat.albedoColor) mat.albedoColor.set(1, 1, 1);
    if ('metallic' in mat) mat.metallic = 0.3; // was 0.8: with no environment map, PBR metal kept only 20% of the albedo → near-black guns
    if ('roughness' in mat) mat.roughness = 0.45;
    if (isNeon) {
      mat.emissiveTexture = tex;
      mat.emissiveColor = new Color3(1, 1, 1);
      if ('emissiveIntensity' in mat) mat.emissiveIntensity = 1.0;
    } else {
      mat.emissiveTexture = null;
      mat.emissiveColor = new Color3(0, 0, 0);
    }
  } else if ('diffuseTexture' in mat) {
    mat.diffuseTexture = tex;
    if (mat.diffuseColor) mat.diffuseColor.set(1, 1, 1);
    if ('specularPower' in mat) mat.specularPower = 64;
    if (isNeon) {
      mat.emissiveTexture = tex;
      mat.emissiveColor = new Color3(1, 1, 1);
    } else {
      mat.emissiveTexture = null;
      mat.emissiveColor = new Color3(0, 0, 0);
    }
  }
}

/**
 * Apply skin texture + material to all weapon meshes. All meshes end up
 * with ONE material (every sub-mesh got identical settings anyway), which
 * lets callers merge them into a single draw call (mergeWeaponMeshes).
 *
 * shared=true (default, 3rd-person weapons): the material is cached per
 * scene/team/skin and reused by every player with that skin.
 * shared=false (first-person weapon): a private clone, so per-view flags
 * like needDepthPrePass don't leak onto other players' weapons.
 */
export function applyWeaponSkin(scene: Scene, meshes: any[], team: number, skin: string, shared: boolean = true): void {
  const first = meshes.find(m => m.material);
  if (!first) return;
  const base = first.material as any;
  const tex = getWeaponTexture(scene, team, skin);
  const isNeon = skin.startsWith('neon');

  let mat: any;
  if (shared) {
    let cache = sceneMatCache.get(scene);
    if (!cache) { cache = new Map(); sceneMatCache.set(scene, cache); }
    const key = `${team}|${skin}|${base.getClassName?.()}|${base.name}`;
    mat = cache.get(key);
    if (!mat) {
      mat = base.clone(`weaponSkin_${team}_${skin}`);
      configureSkinMaterial(mat, tex, isNeon);
      protectShared(mat, scene);
      cache.set(key, mat);
    }
  } else {
    mat = base.clone(`${base.name}_skinned_${team}_${skin}`);
    configureSkinMaterial(mat, tex, isNeon);
  }
  const replaced = new Set<any>();
  for (const m of meshes) {
    if (!m.material) continue;
    if (m.material !== mat) replaced.add(m.material);
    m.material = mat;
  }
  // The replaced materials were per-instance clones made by
  // instantiateModelsToScene(…, cloneMaterials=true) and are now unused;
  // they used to pile up in scene.materials for every spawned weapon.
  // (Shared skin materials ignore dispose(); preview scenes pass
  // shared=false and manage their own materials.)
  if (shared) {
    for (const old of replaced) {
      if (old.__sharedWeaponSkin) continue;
      if (scene.meshes.some(m => m.material === old)) continue;
      try { old.dispose(false, false); } catch {}
    }
  }
}

/**
 * Merge static weapon sub-meshes that share one material into a single
 * mesh (AK: 8 draw calls -> 1). Each mesh's current world matrix is baked
 * into the vertices, so call this while the parent chain above the
 * meshes is at identity (fresh, unattached root). Returns null when
 * there is nothing to merge or materials differ.
 */
export function mergeWeaponMeshes(meshes: Mesh[], name: string): Mesh | null {
  const list = meshes.filter(m => m.getTotalVertices() > 0 && !m.skeleton);
  if (list.length < 2) return null;
  const mat = list[0].material;
  if (!mat || list.some(m => m.material !== mat)) return null;
  for (const m of list) m.computeWorldMatrix(true);
  const merged = Mesh.MergeMeshes(list, true, true, undefined, false, false);
  if (!merged) return null;
  merged.name = name;
  merged.material = mat;
  merged.isPickable = false;
  return merged;
}

/** Read selected skin from localStorage for a team. */
export function getTeamSkin(team: number): string {
  const teamKey = team === 0 ? 'blue' : 'red';
  return localStorage.getItem(`skin_${teamKey}`) || 'default';
}
