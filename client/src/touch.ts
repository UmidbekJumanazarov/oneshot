/**
 * Touch controls for mobile:
 *  - Left half of screen: virtual joystick for movement
 *  - Right half: drag for camera aim
 *  - Floating buttons: FIRE / JUMP / RELOAD / CROUCH
 *
 * Outputs:
 *  - getMoveInput() returns { forward, backward, left, right } booleans
 *  - getAimDelta() returns { dx, dy } pixel-equivalent rotation deltas (consumed each frame)
 *  - isFiring(), isJumping(), isReloading(), isCrouching() boolean state
 */

export const isMobile: boolean =
  'ontouchstart' in window ||
  (navigator as any).maxTouchPoints > 0 ||
  /Android|webOS|iPhone|iPad|iPod/i.test(navigator.userAgent);

import { icon } from './icons.js';

// Mutable touch UI settings (persisted via localStorage)
export const touchSettings = {
  buttonScale: parseFloat(localStorage.getItem('touch_btn_scale') || '1.0'),
};

export function setButtonScale(scale: number): void {
  touchSettings.buttonScale = scale;
  localStorage.setItem('touch_btn_scale', String(scale));
  // Re-apply size to live buttons if they exist
  const fireBtn = document.querySelector<HTMLElement>('#touch-fire');
  const jumpBtn = document.querySelector<HTMLElement>('#touch-jump');
  const reloadBtn = document.querySelector<HTMLElement>('#touch-reload');
  const crouchBtn = document.querySelector<HTMLElement>('#touch-crouch');
  if (fireBtn) sizeButton(fireBtn, 96 * scale, 'FIRE', '#ff571a');
  if (jumpBtn) sizeButton(jumpBtn, 76 * scale, 'JUMP', '#c3f400');
  if (reloadBtn) sizeButton(reloadBtn, 60 * scale, 'R', '#00bcd4');
  if (crouchBtn) sizeButton(crouchBtn, 56 * scale, 'C', '#ffd166');
}

function sizeButton(el: HTMLElement, size: number, label: string, color: string): void {
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.fontSize = `${Math.max(11, size / 5)}px`;
  const iconSize = Math.round(size * 0.4);
  const icons: Record<string, string> = {
    'FIRE': icon('crosshair', iconSize, color),
    'JUMP': icon('chevron-up', iconSize, color),
    'R': icon('refresh', iconSize, color),
    'C': icon('chevron-down', iconSize, color),
  };
  el.innerHTML = icons[label] || `<span style="font-family:'Anton',sans-serif;font-size:${Math.max(11, size/5)}px;">${label}</span>`;
  el.style.borderColor = color;
  el.style.color = color;
}

interface BtnPos { left?: number; right?: number; top?: number; bottom?: number; }

function applyButtonPosition(el: HTMLElement, key: string, def: BtnPos): void {
  el.style.position = 'fixed';
  el.style.zIndex = '50';
  el.style.pointerEvents = 'auto';
  // Try load saved position
  const saved = localStorage.getItem(`touch_pos_${key}`);
  let pos: BtnPos = def;
  if (saved) {
    try { pos = JSON.parse(saved); } catch { pos = def; }
  }
  el.style.left = pos.left !== undefined ? `${pos.left}px` : 'auto';
  el.style.right = pos.right !== undefined ? `${pos.right}px` : 'auto';
  el.style.top = pos.top !== undefined ? `${pos.top}px` : 'auto';
  el.style.bottom = pos.bottom !== undefined ? `${pos.bottom}px` : 'auto';
}

function saveButtonPosition(key: string, left: number, top: number): void {
  // Convert pixel position to right/bottom from screen edge for stability across rotations
  const w = window.innerWidth;
  const h = window.innerHeight;
  const pos: BtnPos = { left, top };
  // Prefer right/bottom anchor if button is on right/bottom half
  if (left > w / 2) {
    pos.right = w - left - 60; // approximate button width
    delete pos.left;
  }
  if (top > h / 2) {
    pos.bottom = h - top - 60;
    delete pos.top;
  }
  localStorage.setItem(`touch_pos_${key}`, JSON.stringify(pos));
}

const TOUCH_BUTTON_KEYS: Array<{ id: string; key: string }> = [
  { id: 'touch-fire', key: 'fire' },
  { id: 'touch-jump', key: 'jump' },
  { id: 'touch-reload', key: 'reload' },
  { id: 'touch-crouch', key: 'crouch' },
];

let editModeActive = false;
let editOverlay: HTMLElement | null = null;
let onExitCallback: (() => void) | null = null;

/** Toggle edit mode for button positioning. */
export function toggleButtonEditMode(onExit?: () => void): void {
  if (!isMobile) return;
  if (onExit) onExitCallback = onExit;
  editModeActive ? exitEditMode() : enterEditMode();
}

function enterEditMode(): void {
  editModeActive = true;

  // Dim background overlay (informational only - doesn't capture button taps)
  const overlay = document.createElement('div');
  overlay.id = 'btn-edit-overlay';
  overlay.style.cssText = `position:fixed;inset:0;z-index:48;background:rgba(0,0,0,0.6);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding-top:32px;font-family:'Anton','Impact',sans-serif;color:#c3f400;letter-spacing:0.15em;pointer-events:none;`;
  overlay.innerHTML = `
    <div style="font-size:18px;text-align:center;">DRAG BUTTONS TO REPOSITION</div>
    <div style="margin-top:24px;display:flex;gap:12px;pointer-events:auto;">
      <button id="btn-edit-reset" style="background:transparent;border:1px solid #ff571a;color:#ff571a;padding:10px 20px;font-family:'Anton',sans-serif;font-size:13px;letter-spacing:0.15em;cursor:pointer;">RESET</button>
      <button id="btn-edit-done" style="background:#c3f400;border:none;color:#161e00;padding:10px 24px;font-family:'Anton',sans-serif;font-size:13px;letter-spacing:0.15em;cursor:pointer;">DONE</button>
    </div>
  `;
  document.body.appendChild(overlay);
  editOverlay = overlay;

  overlay.querySelector('#btn-edit-done')!.addEventListener('click', exitEditMode);
  overlay.querySelector('#btn-edit-reset')!.addEventListener('click', () => {
    for (const { key } of TOUCH_BUTTON_KEYS) {
      localStorage.removeItem(`touch_pos_${key}`);
    }
    // Reload to apply defaults cleanly
    location.reload();
  });

  // Make each button draggable
  for (const { id, key } of TOUCH_BUTTON_KEYS) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.dataset.editKey = key;
    el.style.outline = '3px dashed #c3f400';
    el.style.outlineOffset = '2px';
    bindDrag(el, key);
  }
}

function exitEditMode(): void {
  editModeActive = false;
  if (editOverlay) {
    editOverlay.remove();
    editOverlay = null;
  }
  for (const { id } of TOUCH_BUTTON_KEYS) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.style.outline = '';
    el.style.outlineOffset = '';
    // Drag listeners are bound with named handlers in dataset for cleanup
    const cleanup = (el as any).__editCleanup;
    if (cleanup) cleanup();
  }
  if (onExitCallback) {
    const cb = onExitCallback;
    onExitCallback = null;
    cb();
  }
}

function bindDrag(el: HTMLElement, key: string): void {
  let startX = 0;
  let startY = 0;
  let elStartX = 0;
  let elStartY = 0;
  let dragging = false;

  const onDown = (e: TouchEvent) => {
    if (!editModeActive) return;
    e.preventDefault();
    e.stopPropagation();
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    const r = el.getBoundingClientRect();
    elStartX = r.left;
    elStartY = r.top;
    dragging = true;
  };
  const onMove = (e: TouchEvent) => {
    if (!dragging || !editModeActive) return;
    e.preventDefault();
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    const newLeft = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, elStartX + dx));
    const newTop = Math.max(0, Math.min(window.innerHeight - el.offsetHeight, elStartY + dy));
    el.style.left = `${newLeft}px`;
    el.style.top = `${newTop}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    const r = el.getBoundingClientRect();
    saveButtonPosition(key, r.left, r.top);
    // Re-apply with edge anchors
    applyButtonPosition(el, key, {});
  };
  el.addEventListener('touchstart', onDown, { passive: false });
  el.addEventListener('touchmove', onMove, { passive: false });
  el.addEventListener('touchend', onUp);
  (el as any).__editCleanup = () => {
    el.removeEventListener('touchstart', onDown);
    el.removeEventListener('touchmove', onMove);
    el.removeEventListener('touchend', onUp);
  };
}

/**
 * Show "rotate your device" overlay when phone is in portrait.
 * Hide when landscape. The button enters fullscreen + locks orientation.
 *
 * No persistent suppression: if the device IS in portrait, we always
 * prompt — accidentally rotating mid-session shouldn't strand the user
 * in a broken layout. With soft leaveRoom() the fullscreen + landscape
 * lock persists across lobby ↔ game transitions, so this overlay only
 * actually appears on the very first visit (and any subsequent visit
 * where the user hasn't entered fullscreen yet).
 */

/**
 * Silently re-acquire fullscreen + landscape lock. Must be called from
 * a user gesture handler (tap), or browsers will reject it.
 * Use this on first room-join click after a reload to seamlessly
 * restore the immersive landscape state.
 */
export async function ensureFullscreenLandscape(): Promise<void> {
  if (!isMobile) return;
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
    if ((screen.orientation as any)?.lock) {
      await (screen.orientation as any).lock('landscape').catch(() => {});
    }
  } catch {}
}

export function setupMobileOrientation(): void {
  if (!isMobile) return;

  const overlay = document.createElement('div');
  overlay.id = 'rotate-overlay';
  overlay.style.cssText = `position:fixed;inset:0;z-index:9999;display:none;flex-direction:column;align-items:center;justify-content:center;background:#0a0a0d;color:#c3f400;font-family:'Anton','Impact',sans-serif;text-align:center;padding:16px;gap:12px;box-sizing:border-box;overflow-y:auto;`;
  overlay.innerHTML = `
    <div style="font-size:56px;animation:rotate-icon 2s ease-in-out infinite;line-height:1;">📱</div>
    <div id="rotate-title" style="font-size:18px;letter-spacing:0.12em;color:#fff;line-height:1.2;max-width:90vw;">ROTATE YOUR DEVICE</div>
    <div id="rotate-sub" style="font-size:11px;letter-spacing:0.08em;color:#888;font-family:'JetBrains Mono',monospace;max-width:90vw;line-height:1.4;">This game is best in landscape mode</div>
    <button id="rotate-fs-btn" style="margin-top:16px;background:#c3f400;border:none;padding:12px 22px;font-family:'Anton','Impact',sans-serif;font-size:12px;letter-spacing:0.12em;color:#161e00;cursor:pointer;max-width:92vw;word-break:break-word;line-height:1.2;border-radius:2px;">TAP TO ENTER FULLSCREEN</button>
    <style>@keyframes rotate-icon { 0%,100% { transform: rotate(-15deg); } 50% { transform: rotate(75deg); } }</style>
  `;
  document.body.appendChild(overlay);

  const titleEl = overlay.querySelector('#rotate-title') as HTMLElement;
  const subEl = overlay.querySelector('#rotate-sub') as HTMLElement;
  const fsBtn = overlay.querySelector('#rotate-fs-btn') as HTMLElement;

  // Allow callers to override texts via i18n
  (window as any).__updateRotateOverlay = (title: string, sub: string, btn: string) => {
    titleEl.textContent = title;
    subEl.textContent = sub;
    fsBtn.textContent = btn;
  };

  const update = () => {
    const isPortrait = window.innerHeight > window.innerWidth;
    overlay.style.display = isPortrait ? 'flex' : 'none';
  };

  update();
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  // NOTE: removed `fullscreenchange → location.reload()` listener.
  // It caused the rotate overlay to re-appear every time the user
  // exited fullscreen (e.g. swipe to lobby, browser UI shown, etc).
  // Now the session continues normally even if fullscreen is lost.

  fsBtn.addEventListener('click', async () => {
    await ensureFullscreenLandscape();
    update();
  });
}

export class TouchManager {
  // Joystick state (left side)
  private joystickActive = false;
  private joystickPointerId: number | null = null;
  private joystickCenterX = 0;
  private joystickCenterY = 0;
  private joystickX = 0; // -1..1
  private joystickY = 0;

  // Aim drag state (right side)
  private aimPointerId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;
  private aimDeltaX = 0;
  private aimDeltaY = 0;

  // Buttons
  private firing = false;
  private jumping = false;
  private reloadPressed = false;
  private crouching = false;

  // DOM elements
  private joystickEl: HTMLElement | null = null;
  private joystickThumbEl: HTMLElement | null = null;
  private fireBtnEl: HTMLElement | null = null;
  private jumpBtnEl: HTMLElement | null = null;
  private reloadBtnEl: HTMLElement | null = null;
  private crouchBtnEl: HTMLElement | null = null;

  // Event handlers
  private touchStartHandler: ((e: TouchEvent) => void) | null = null;
  private touchMoveHandler: ((e: TouchEvent) => void) | null = null;
  private touchEndHandler: ((e: TouchEvent) => void) | null = null;

  constructor() {
    if (!isMobile) return;
    this.buildUI();
    this.bindTouchEvents();
  }

  private buildUI(): void {
    // Joystick (initially hidden, appears at touch position)
    const joystick = document.createElement('div');
    joystick.id = 'touch-joystick';
    joystick.style.cssText = `position:fixed;width:140px;height:140px;border:2px solid rgba(195,244,0,0.4);border-radius:50%;display:none;pointer-events:none;z-index:50;background:radial-gradient(circle, rgba(15,17,21,0.55), rgba(0,0,0,0.75));box-shadow:0 0 20px rgba(195,244,0,0.2), inset 0 0 16px rgba(195,244,0,0.1);`;
    const thumb = document.createElement('div');
    thumb.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60px;height:60px;border-radius:50%;background:radial-gradient(circle at 50% 35%, #d3ff20, #c3f400);box-shadow:0 0 24px rgba(195,244,0,0.6), inset 0 -4px 8px rgba(0,0,0,0.2);border:1px solid rgba(255,255,255,0.15);`;
    joystick.appendChild(thumb);
    document.body.appendChild(joystick);
    this.joystickEl = joystick;
    this.joystickThumbEl = thumb;

    // Action buttons - each independently positioned (draggable in edit mode)
    const scale = touchSettings.buttonScale;

    // Default positions: right offset from right edge, bottom offset from bottom
    // Stored as { right, bottom } in px (or 'auto')
    const fireDef = { right: 30, bottom: 30 };
    const jumpDef = { right: 140, bottom: 100 };
    const reloadDef = { right: 220, bottom: 140 };
    const crouchDef = { left: 30, bottom: 30 };

    const fireBtn = this.makeButton('FIRE', '#ff571a', 96 * scale);
    fireBtn.id = 'touch-fire';
    applyButtonPosition(fireBtn, 'fire', fireDef);

    const jumpBtn = this.makeButton('JUMP', '#c3f400', 76 * scale);
    jumpBtn.id = 'touch-jump';
    applyButtonPosition(jumpBtn, 'jump', jumpDef);

    const reloadBtn = this.makeButton('R', '#00bcd4', 60 * scale);
    reloadBtn.id = 'touch-reload';
    applyButtonPosition(reloadBtn, 'reload', reloadDef);

    document.body.appendChild(fireBtn);
    document.body.appendChild(jumpBtn);
    document.body.appendChild(reloadBtn);
    this.fireBtnEl = fireBtn;
    this.jumpBtnEl = jumpBtn;
    this.reloadBtnEl = reloadBtn;

    // Crouch (bottom-left, opposite of action buttons but above joystick area)
    const crouchBtn = this.makeButton('C', '#ffd166', 56 * scale);
    crouchBtn.id = 'touch-crouch';
    applyButtonPosition(crouchBtn, 'crouch', crouchDef);

    document.body.appendChild(crouchBtn);
    this.crouchBtnEl = crouchBtn;

    // Wire button events
    this.bindButton(fireBtn, v => { this.firing = v; });
    this.bindButton(jumpBtn, v => { this.jumping = v; });
    this.bindButton(reloadBtn, v => { if (v) this.reloadPressed = true; });
    this.bindButton(crouchBtn, v => { this.crouching = v; });
  }

  private makeButton(label: string, color: string, size: number): HTMLElement {
    const btn = document.createElement('div');
    btn.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:radial-gradient(circle at 50% 35%, rgba(15,17,21,0.92), rgba(0,0,0,0.78));border:2px solid ${color};color:${color};display:flex;align-items:center;justify-content:center;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;pointer-events:auto;box-shadow:0 0 16px ${color}40, inset 0 0 12px ${color}20;transition:transform 0.08s ease, box-shadow 0.15s, background 0.1s;`;
    // Icons from lucide pack
    const iconSize = Math.round(size * 0.4);
    const icons: Record<string, string> = {
      'FIRE': icon('crosshair', iconSize, color),
      'JUMP': icon('chevron-up', iconSize, color),
      'R': icon('refresh', iconSize, color),
      'C': icon('chevron-down', iconSize, color),
    };
    btn.innerHTML = icons[label] || `<span style="font-family:'Anton',sans-serif;font-size:${Math.max(11, size/5)}px;">${label}</span>`;
    return btn;
  }

  private bindButton(el: HTMLElement, cb: (pressed: boolean) => void): void {
    const press = (e: TouchEvent) => {
      if (editModeActive) return;
      e.preventDefault();
      e.stopPropagation();
      el.style.background = `radial-gradient(circle at 50% 35%, ${el.style.borderColor}40, ${el.style.borderColor}20)`;
      el.style.transform = 'scale(0.9)';
      el.style.boxShadow = `0 0 24px ${el.style.borderColor}80, inset 0 0 18px ${el.style.borderColor}40`;
      cb(true);
    };
    const release = (e: TouchEvent) => {
      if (editModeActive) return;
      e.preventDefault();
      e.stopPropagation();
      el.style.background = 'radial-gradient(circle at 50% 35%, rgba(15,17,21,0.85), rgba(0,0,0,0.65))';
      el.style.transform = 'scale(1)';
      el.style.boxShadow = `0 0 16px ${el.style.borderColor}40, inset 0 0 12px ${el.style.borderColor}20`;
      cb(false);
    };
    el.addEventListener('touchstart', press, { passive: false });
    el.addEventListener('touchend', release, { passive: false });
    el.addEventListener('touchcancel', release, { passive: false });
  }

  private bindTouchEvents(): void {
    const halfX = () => window.innerWidth / 2;

    this.touchStartHandler = (e) => {
      for (const t of Array.from(e.changedTouches)) {
        // Skip if touching a button (they handle their own events)
        const el = e.target as HTMLElement;
        if (el && (el.closest('#touch-buttons') || el.id === 'touch-crouch')) continue;

        if (t.clientX < halfX() && this.joystickPointerId === null) {
          this.joystickPointerId = t.identifier;
          this.joystickActive = true;
          this.joystickCenterX = t.clientX;
          this.joystickCenterY = t.clientY;
          if (this.joystickEl) {
            this.joystickEl.style.display = 'block';
            this.joystickEl.style.left = `${t.clientX - 70}px`;
            this.joystickEl.style.top = `${t.clientY - 70}px`;
          }
        } else if (t.clientX >= halfX() && this.aimPointerId === null) {
          this.aimPointerId = t.identifier;
          this.aimLastX = t.clientX;
          this.aimLastY = t.clientY;
        }
      }
    };

    this.touchMoveHandler = (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joystickPointerId) {
          const dx = t.clientX - this.joystickCenterX;
          const dy = t.clientY - this.joystickCenterY;
          const radius = 60;
          const dist = Math.min(radius, Math.sqrt(dx * dx + dy * dy));
          const angle = Math.atan2(dy, dx);
          const tx = Math.cos(angle) * dist;
          const ty = Math.sin(angle) * dist;
          this.joystickX = tx / radius;
          this.joystickY = ty / radius;
          if (this.joystickThumbEl) {
            this.joystickThumbEl.style.transform = `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px))`;
          }
        } else if (t.identifier === this.aimPointerId) {
          this.aimDeltaX += t.clientX - this.aimLastX;
          this.aimDeltaY += t.clientY - this.aimLastY;
          this.aimLastX = t.clientX;
          this.aimLastY = t.clientY;
        }
      }
    };

    this.touchEndHandler = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.joystickPointerId) {
          this.joystickPointerId = null;
          this.joystickActive = false;
          this.joystickX = 0;
          this.joystickY = 0;
          if (this.joystickEl) this.joystickEl.style.display = 'none';
          if (this.joystickThumbEl) this.joystickThumbEl.style.transform = 'translate(-50%,-50%)';
        }
        if (t.identifier === this.aimPointerId) {
          this.aimPointerId = null;
        }
      }
    };

    document.addEventListener('touchstart', this.touchStartHandler, { passive: true });
    document.addEventListener('touchmove', this.touchMoveHandler, { passive: true });
    document.addEventListener('touchend', this.touchEndHandler, { passive: true });
    document.addEventListener('touchcancel', this.touchEndHandler, { passive: true });
  }

  // ── Public getters ─────────────────────────────────
  getMoveInput(): { forward: boolean; backward: boolean; left: boolean; right: boolean } {
    if (!this.joystickActive) return { forward: false, backward: false, left: false, right: false };
    const dead = 0.2;
    return {
      forward: this.joystickY < -dead,
      backward: this.joystickY > dead,
      left: this.joystickX < -dead,
      right: this.joystickX > dead,
    };
  }

  /** Returns and resets accumulated aim delta in pixels (consumer reads each frame). */
  consumeAimDelta(): { dx: number; dy: number } {
    const r = { dx: this.aimDeltaX, dy: this.aimDeltaY };
    this.aimDeltaX = 0;
    this.aimDeltaY = 0;
    return r;
  }

  isFiring(): boolean { return this.firing; }
  isJumping(): boolean { return this.jumping; }
  consumeReload(): boolean {
    if (this.reloadPressed) { this.reloadPressed = false; return true; }
    return false;
  }
  isCrouching(): boolean { return this.crouching; }

  dispose(): void {
    if (this.touchStartHandler) {
      document.removeEventListener('touchstart', this.touchStartHandler);
    }
    if (this.touchMoveHandler) {
      document.removeEventListener('touchmove', this.touchMoveHandler);
    }
    if (this.touchEndHandler) {
      document.removeEventListener('touchend', this.touchEndHandler);
      document.removeEventListener('touchcancel', this.touchEndHandler);
    }

    if (editModeActive) {
      exitEditMode();
    }

    this.joystickEl?.remove();
    this.fireBtnEl?.remove();
    this.jumpBtnEl?.remove();
    this.reloadBtnEl?.remove();
    this.crouchBtnEl?.remove();
  }
}
