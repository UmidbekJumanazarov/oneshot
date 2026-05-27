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

  constructor() {
    if (!isMobile) return;
    this.buildUI();
    this.bindTouchEvents();
  }

  private buildUI(): void {
    // Joystick (initially hidden, appears at touch position)
    const joystick = document.createElement('div');
    joystick.id = 'touch-joystick';
    joystick.style.cssText = `position:fixed;width:140px;height:140px;border:2px solid rgba(195,244,0,0.3);border-radius:50%;display:none;pointer-events:none;z-index:50;background:rgba(0,0,0,0.2);`;
    const thumb = document.createElement('div');
    thumb.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:60px;height:60px;border-radius:50%;background:rgba(195,244,0,0.6);box-shadow:0 0 20px rgba(195,244,0,0.4);`;
    joystick.appendChild(thumb);
    document.body.appendChild(joystick);
    this.joystickEl = joystick;
    this.joystickThumbEl = thumb;

    // Action buttons (right side)
    const btnContainer = document.createElement('div');
    btnContainer.id = 'touch-buttons';
    btnContainer.style.cssText = `position:fixed;right:20px;bottom:20px;z-index:50;display:flex;flex-direction:column;gap:14px;align-items:flex-end;pointer-events:none;`;

    const fireBtn = this.makeButton('FIRE', '#ff571a', 96);
    const jumpBtn = this.makeButton('JUMP', '#c3f400', 76);
    const reloadBtn = this.makeButton('R', '#00bcd4', 60);

    // Group jump+reload row, fire below
    const topRow = document.createElement('div');
    topRow.style.cssText = `display:flex;gap:12px;align-items:flex-end;`;
    topRow.appendChild(reloadBtn);
    topRow.appendChild(jumpBtn);
    btnContainer.appendChild(topRow);
    btnContainer.appendChild(fireBtn);

    // Crouch (bottom-left, opposite of action buttons but above joystick area)
    const crouchBtn = this.makeButton('C', '#ffd166', 56);
    crouchBtn.id = 'touch-crouch';
    crouchBtn.style.position = 'fixed';
    crouchBtn.style.left = '20px';
    crouchBtn.style.bottom = '20px';
    crouchBtn.style.zIndex = '50';
    crouchBtn.style.pointerEvents = 'auto';

    document.body.appendChild(btnContainer);
    document.body.appendChild(crouchBtn);

    // Wire button events
    this.bindButton(fireBtn, v => { this.firing = v; });
    this.bindButton(jumpBtn, v => { this.jumping = v; });
    this.bindButton(reloadBtn, v => { if (v) this.reloadPressed = true; });
    this.bindButton(crouchBtn, v => { this.crouching = v; });
  }

  private makeButton(label: string, color: string, size: number): HTMLElement {
    const btn = document.createElement('div');
    btn.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:rgba(0,0,0,0.4);border:2px solid ${color};color:${color};display:flex;align-items:center;justify-content:center;font-family:'Anton','Impact',sans-serif;font-size:${Math.max(11, size / 5)}px;letter-spacing:0.05em;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;pointer-events:auto;backdrop-filter:blur(4px);`;
    btn.textContent = label;
    return btn;
  }

  private bindButton(el: HTMLElement, cb: (pressed: boolean) => void): void {
    const press = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      el.style.background = `${el.style.borderColor}33`;
      el.style.transform = 'scale(0.92)';
      cb(true);
    };
    const release = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      el.style.background = 'rgba(0,0,0,0.4)';
      el.style.transform = 'scale(1)';
      cb(false);
    };
    el.addEventListener('touchstart', press, { passive: false });
    el.addEventListener('touchend', release, { passive: false });
    el.addEventListener('touchcancel', release, { passive: false });
  }

  private bindTouchEvents(): void {
    const halfX = () => window.innerWidth / 2;

    document.addEventListener('touchstart', (e) => {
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
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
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
    }, { passive: true });

    const endTouch = (e: TouchEvent) => {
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
    document.addEventListener('touchend', endTouch, { passive: true });
    document.addEventListener('touchcancel', endTouch, { passive: true });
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
}
