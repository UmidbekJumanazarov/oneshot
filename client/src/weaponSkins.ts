import { Scene, DynamicTexture } from '@babylonjs/core';

export const SKINS = ['default', 'camo', 'carbon', 'gold', 'stealth'] as const;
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

/** Apply skin texture + materials to all weapon meshes. */
export function applyWeaponSkin(scene: Scene, meshes: any[], team: number, skin: string): void {
  const tex = makeWeaponTexture(scene, team, skin);
  for (const m of meshes) {
    const mat = m.material as any;
    if (!mat) continue;
    if ('albedoTexture' in mat) {
      mat.albedoTexture = tex;
      if (mat.albedoColor) mat.albedoColor.set(1, 1, 1);
      if ('metallic' in mat) mat.metallic = 0.8;
      if ('roughness' in mat) mat.roughness = 0.45;
    } else if ('diffuseTexture' in mat) {
      mat.diffuseTexture = tex;
      if (mat.diffuseColor) mat.diffuseColor.set(1, 1, 1);
      if ('specularPower' in mat) mat.specularPower = 64;
    }
  }
}

/** Read selected skin from localStorage for a team. */
export function getTeamSkin(team: number): string {
  const teamKey = team === 0 ? 'blue' : 'red';
  return localStorage.getItem(`skin_${teamKey}`) || 'default';
}
