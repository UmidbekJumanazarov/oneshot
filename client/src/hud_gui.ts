// Phase 1: Babylon GUI replacement for HP/Armor/Ammo HUD blocks.
// Other HUD blocks (kill feed, scoreboard, overlays) still DOM-based for now.

import type { Scene } from '@babylonjs/core';
import {
  AdvancedDynamicTexture, Rectangle, TextBlock, StackPanel, Control,
} from '@babylonjs/gui';

const G = '#c3f400';
const O = '#ff571a';
const CYAN = '#00bcd4';
const GLASS = 'rgba(19,19,24,0.85)';
const BORDER = 'rgba(255,255,255,0.12)';

export interface HudGuiHandles {
  texture: AdvancedDynamicTexture;
  // HP / Armor
  hpText: TextBlock;
  armorText: TextBlock;
  hpBarFill: Rectangle;
  armorBarFill: Rectangle;
  hpWrap: Rectangle;
  // Ammo
  ammoText: TextBlock;
  ammoMaxText: TextBlock;
  weaponNameText: TextBlock;
  ammoTicks: Rectangle[];
  ammoWrap: Rectangle;
}

export function buildHudGui(scene: Scene): HudGuiHandles {
  const tex = AdvancedDynamicTexture.CreateFullscreenUI('hudScreen', true, scene);
  tex.idealWidth = 1920;
  tex.useSmallestIdeal = true;

  // ===== HP / Armor block (bottom-left) =====
  const hpWrap = new Rectangle('hpWrap');
  hpWrap.thickness = 0;
  hpWrap.background = '';
  hpWrap.width = '300px';
  hpWrap.height = '92px';
  hpWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpWrap.left = '24px';
  hpWrap.top = '-24px';
  hpWrap.isPointerBlocker = false;
  tex.addControl(hpWrap);

  // Big numbers row
  const numRow = new StackPanel('numRow');
  numRow.isVertical = false;
  numRow.height = '48px';
  numRow.width = '300px';
  numRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  numRow.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  numRow.spacing = 18;
  hpWrap.addControl(numRow);

  // HP number with label above
  const hpNumWrap = new Rectangle('hpNumWrap');
  hpNumWrap.width = '110px';
  hpNumWrap.height = '48px';
  hpNumWrap.thickness = 0;
  hpNumWrap.background = '';
  numRow.addControl(hpNumWrap);
  const hpLabel = new TextBlock('hpLabel', 'HEALTH');
  hpLabel.fontSize = 11;
  hpLabel.color = G;
  hpLabel.height = '14px';
  hpLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  hpLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpNumWrap.addControl(hpLabel);
  const hpText = new TextBlock('hpText', '100');
  hpText.fontFamily = "'Anton', Impact, sans-serif";
  hpText.fontSize = 40;
  hpText.color = '#fff';
  hpText.height = '40px';
  hpText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpNumWrap.addControl(hpText);

  // Armor number with label above
  const armorNumWrap = new Rectangle('armorNumWrap');
  armorNumWrap.width = '90px';
  armorNumWrap.height = '48px';
  armorNumWrap.thickness = 0;
  armorNumWrap.background = '';
  numRow.addControl(armorNumWrap);
  const armorLabel = new TextBlock('armorLabel', 'ARMOR');
  armorLabel.fontSize = 11;
  armorLabel.color = CYAN;
  armorLabel.height = '14px';
  armorLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  armorLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorNumWrap.addControl(armorLabel);
  const armorText = new TextBlock('armorText', '100');
  armorText.fontFamily = "'Anton', Impact, sans-serif";
  armorText.fontSize = 30;
  armorText.color = CYAN;
  armorText.height = '36px';
  armorText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  armorNumWrap.addControl(armorText);

  // HP bar
  const hpBar = new Rectangle('hpBar');
  hpBar.width = '300px';
  hpBar.height = '14px';
  hpBar.background = GLASS;
  hpBar.color = BORDER;
  hpBar.thickness = 1;
  hpBar.top = '54px';
  hpBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(hpBar);
  const hpBarFill = new Rectangle('hpFill');
  hpBarFill.width = '296px';
  hpBarFill.height = '10px';
  hpBarFill.background = G;
  hpBarFill.thickness = 0;
  hpBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpBar.addControl(hpBarFill);

  // Armor bar
  const armorBar = new Rectangle('armorBar');
  armorBar.width = '300px';
  armorBar.height = '8px';
  armorBar.background = GLASS;
  armorBar.color = BORDER;
  armorBar.thickness = 1;
  armorBar.top = '74px';
  armorBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(armorBar);
  const armorBarFill = new Rectangle('armorFill');
  armorBarFill.width = '296px';
  armorBarFill.height = '4px';
  armorBarFill.background = CYAN;
  armorBarFill.thickness = 0;
  armorBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorBar.addControl(armorBarFill);

  // ===== Ammo block (bottom-right) =====
  const ammoWrap = new Rectangle('ammoWrap');
  ammoWrap.thickness = 0;
  ammoWrap.background = '';
  ammoWrap.width = '260px';
  ammoWrap.height = '92px';
  ammoWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  ammoWrap.left = '-24px';
  ammoWrap.top = '-24px';
  ammoWrap.isPointerBlocker = false;
  tex.addControl(ammoWrap);

  const weaponNameText = new TextBlock('weaponName', 'AK-47');
  weaponNameText.fontSize = 11;
  weaponNameText.color = G;
  weaponNameText.height = '14px';
  weaponNameText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  weaponNameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  weaponNameText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoWrap.addControl(weaponNameText);

  const ammoText = new TextBlock('ammoText', '30');
  ammoText.fontFamily = "'Anton', Impact, sans-serif";
  ammoText.fontSize = 52;
  ammoText.color = '#fff';
  ammoText.height = '52px';
  ammoText.width = '160px';
  ammoText.top = '14px';
  ammoText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoText.left = '-50px';
  ammoWrap.addControl(ammoText);

  const ammoMaxText = new TextBlock('ammoMaxText', '/ 30');
  ammoMaxText.fontSize = 18;
  ammoMaxText.color = G;
  ammoMaxText.alpha = 0.6;
  ammoMaxText.height = '20px';
  ammoMaxText.width = '50px';
  ammoMaxText.top = '50px';
  ammoMaxText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoMaxText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoMaxText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.addControl(ammoMaxText);

  // Ammo tick bar (10 ticks)
  const ammoTicks: Rectangle[] = [];
  const tickStack = new StackPanel('tickStack');
  tickStack.isVertical = false;
  tickStack.spacing = 2;
  tickStack.height = '18px';
  tickStack.width = '70px';
  tickStack.top = '74px';
  tickStack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  tickStack.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoWrap.addControl(tickStack);
  for (let i = 0; i < 10; i++) {
    const tick = new Rectangle(`tick${i}`);
    tick.width = '5px';
    const heightPct = 50 + i * 5;
    tick.height = `${Math.round((heightPct / 100) * 18)}px`;
    tick.background = G;
    tick.thickness = 0;
    tick.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    tickStack.addControl(tick);
    ammoTicks.push(tick);
  }

  return {
    texture: tex,
    hpText, armorText, hpBarFill, armorBarFill, hpWrap,
    ammoText, ammoMaxText, weaponNameText, ammoTicks, ammoWrap,
  };
}
