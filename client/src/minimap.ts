/**
 * Top-down mini-map in the corner of the screen.
 *
 * Built on Babylon GUI: a small panel that draws the local player at the
 * center, teammates as colored dots, enemies as red dots, and the rotation
 * of each dot reflects the player heading.
 *
 * The minimap rotates with the player's camera so "up" on the minimap is
 * always the direction the player is facing.
 */

import { Scene, UniversalCamera } from '@babylonjs/core';
import { AdvancedDynamicTexture, Rectangle, Ellipse, Control, Line } from '@babylonjs/gui';
import { NetworkClient } from './network.js';
import { isMobile } from './touch.js';

// World units shown on the minimap (radius from player)
const RANGE = 25;

export class Minimap {
  private gui: AdvancedDynamicTexture;
  private root: Rectangle;
  private inner: Rectangle;
  private playerDot: Ellipse;
  private playerArrow: Line;
  // Cache dots per remote player id so we update instead of recreate every frame
  private dots = new Map<string, Ellipse>();

  constructor(private scene: Scene, private network: NetworkClient, private camera: UniversalCamera) {
    this.gui = AdvancedDynamicTexture.CreateFullscreenUI('minimapUI', true, scene);
    this.gui.idealWidth = 1280;

    const size = isMobile ? 110 : 150;

    // Outer panel
    this.root = new Rectangle('minimap');
    this.root.width = `${size}px`;
    this.root.height = `${size}px`;
    this.root.cornerRadius = size / 2; // round
    this.root.thickness = 2;
    this.root.color = 'rgba(195,244,0,0.45)';
    this.root.background = 'rgba(10,12,16,0.55)';
    this.root.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this.root.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.root.paddingTop = isMobile ? '60px' : '80px';
    this.root.paddingRight = '14px';
    this.gui.addControl(this.root);

    // Inner clip area (hides anything outside the circle visually)
    this.inner = new Rectangle('minimapInner');
    this.inner.width = `${size - 4}px`;
    this.inner.height = `${size - 4}px`;
    this.inner.thickness = 0;
    this.inner.cornerRadius = (size - 4) / 2;
    this.inner.background = 'transparent';
    this.inner.clipChildren = true;
    this.root.addControl(this.inner);

    // Cardinal arrow at top of frame (outside) - shows the "forward" direction
    const tip = new Rectangle('minimapTip');
    tip.width = '8px';
    tip.height = '8px';
    tip.thickness = 0;
    tip.background = '#c3f400';
    tip.rotation = Math.PI / 4;
    tip.top = `${-size / 2 + 4}px`;
    this.root.addControl(tip);

    // Center cross-hairs
    const crossH = new Rectangle('mmCrossH');
    crossH.width = '12px'; crossH.height = '1px'; crossH.thickness = 0;
    crossH.background = 'rgba(255,255,255,0.18)';
    this.inner.addControl(crossH);
    const crossV = new Rectangle('mmCrossV');
    crossV.width = '1px'; crossV.height = '12px'; crossV.thickness = 0;
    crossV.background = 'rgba(255,255,255,0.18)';
    this.inner.addControl(crossV);

    // Player dot at center
    this.playerDot = new Ellipse('playerDot');
    this.playerDot.width = '8px';
    this.playerDot.height = '8px';
    this.playerDot.thickness = 1;
    this.playerDot.color = '#fff';
    this.playerDot.background = '#c3f400';
    this.inner.addControl(this.playerDot);

    // Player heading arrow - small line in front of dot
    this.playerArrow = new Line();
    this.playerArrow.lineWidth = 2;
    this.playerArrow.color = '#c3f400';
    // We'll set x1/y1/x2/y2 each frame based on rotation
    this.inner.addControl(this.playerArrow);
  }

  update(): void {
    if (!this.network.players) return;

    const myId = this.network.myId;
    if (!myId) return;
    const myCam = this.camera;
    const myX = myCam.position.x;
    const myZ = myCam.position.z;
    const yaw = myCam.rotation.y; // radians, world heading

    const innerSize = this.inner.widthInPixels || 100;
    const half = innerSize / 2;
    const scale = half / RANGE; // px per world unit

    // Heading arrow: 14px line pointing "up" on minimap (always forward)
    this.playerArrow.x1 = `${0}px`; // relative to inner center
    this.playerArrow.y1 = `${0}px`;
    this.playerArrow.x2 = `${0}px`;
    this.playerArrow.y2 = `${-12}px`;

    const myTeam = this.network.myTeam ?? 0;
    const seenIds = new Set<string>();

    // Position remote players (and your own remote-state, if any)
    for (const [id, p] of this.network.players) {
      if (id === myId) continue;
      const dx = p.position.x - myX;
      const dz = p.position.z - myZ;
      // Rotate by -yaw so "up on minimap" = "forward in world"
      const rx = dx * Math.cos(-yaw) - dz * Math.sin(-yaw);
      const rz = dx * Math.sin(-yaw) + dz * Math.cos(-yaw);
      // Convert to minimap pixels (note: minimap z grows downward so -rz)
      const px = rx * scale;
      const py = -rz * scale;
      // Skip if outside circle
      if (Math.hypot(px, py) > half - 4) {
        // Hide if exists
        const existing = this.dots.get(id);
        if (existing) existing.isVisible = false;
        continue;
      }
      seenIds.add(id);
      let dot = this.dots.get(id);
      if (!dot) {
        dot = new Ellipse(`mmDot_${id}`);
        dot.width = '7px';
        dot.height = '7px';
        dot.thickness = 1;
        dot.color = '#fff';
        this.inner.addControl(dot);
        this.dots.set(id, dot);
      }
      const isAlly = p.team === myTeam;
      dot.background = isAlly ? '#3aaaff' : '#ff5040';
      dot.isVisible = true;
      // Position via left/top relative to inner top-left
      dot.left = `${px}px`;
      dot.top = `${py}px`;
    }

    // Hide dots for disconnected players
    for (const [id, dot] of this.dots) {
      if (!this.network.players.has(id) || id === myId) {
        dot.dispose();
        this.dots.delete(id);
      } else if (!seenIds.has(id)) {
        dot.isVisible = false;
      }
    }
  }

  dispose(): void {
    this.gui.dispose();
  }
}
