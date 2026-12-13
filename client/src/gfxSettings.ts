// Graphics quality setting (no Babylon import, so the lobby/settings
// screen can read and change it without pulling the 3D engine chunk).
export type GfxSetting = 'auto' | 'low' | 'medium' | 'high';
export type GfxLevel = 'low' | 'medium' | 'high';

const STORAGE_KEY = 'oneshot_gfx_quality';

export function getGfxSetting(): GfxSetting {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'low' || v === 'medium' || v === 'high' || v === 'auto') return v;
  } catch {}
  return 'auto';
}

export function setGfxSetting(v: GfxSetting): void {
  try { localStorage.setItem(STORAGE_KEY, v); } catch {}
}

export function resolveGfxLevel(setting: GfxSetting, isMobile: boolean): GfxLevel {
  if (setting !== 'auto') return setting;
  return isMobile ? 'low' : 'medium';
}
