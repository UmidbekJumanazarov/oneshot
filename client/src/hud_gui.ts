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
  // Top-left tags
  pingText: TextBlock;
  fpsText: TextBlock;
  // Top-center score bar
  blueScoreText: TextBlock;
  redScoreText: TextBlock;
  totalScoreText: TextBlock;
  scoreBar: Rectangle;
  // Center effects
  hitMarker: TextBlock;
  dmgIndicator: Rectangle;
  // Crosshair + reload ring
  crosshair: Rectangle;
  reloadRingTicks: Rectangle[];
  reloadRing: Rectangle;
  // Kill feed (top-right, entries appended dynamically)
  killFeedPanel: StackPanel;
  // Scoreboard (Tab)
  scoreboardRoot: Rectangle;
  scoreboardContent: StackPanel;
  scoreboardTitle: TextBlock;
  scoreboardBlueScore: TextBlock;
  scoreboardRedScore: TextBlock;
  scoreboardBlueRows: StackPanel;
  scoreboardRedRows: StackPanel;
}

export function buildHudGui(scene: Scene, isMobile: boolean = false): HudGuiHandles {
  const tex = AdvancedDynamicTexture.CreateFullscreenUI('hudScreen', true, scene);
  // Map fontSize to actual screen pixels: idealWidth = current window width
  tex.idealWidth = window.innerWidth || 1280;
  tex.useSmallestIdeal = false;
  // Re-fit on viewport change
  window.addEventListener('resize', () => {
    tex.idealWidth = window.innerWidth || 1280;
  });

  // Scale factor for mobile vs desktop blocks
  const M = isMobile;

  // ===== HP / Armor block (bottom-left on desktop, top-left on mobile) =====
  const hpWrap = new Rectangle('hpWrap');
  hpWrap.thickness = 0;
  hpWrap.background = '';
  hpWrap.width = M ? '170px' : '300px';
  hpWrap.height = M ? '64px' : '92px';
  hpWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.verticalAlignment = M ? Control.VERTICAL_ALIGNMENT_TOP : Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpWrap.left = M ? '10px' : '24px';
  hpWrap.top = M ? '10px' : '-24px';
  hpWrap.isPointerBlocker = false;
  tex.addControl(hpWrap);

  // Big numbers row
  const numRow = new StackPanel('numRow');
  numRow.isVertical = false;
  numRow.height = M ? '32px' : '48px';
  numRow.width = M ? '170px' : '300px';
  numRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  numRow.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  numRow.spacing = M ? 12 : 18;
  hpWrap.addControl(numRow);

  // HP number with label above
  const hpNumWrap = new Rectangle('hpNumWrap');
  hpNumWrap.width = M ? '70px' : '110px';
  hpNumWrap.height = M ? '32px' : '48px';
  hpNumWrap.thickness = 0;
  hpNumWrap.background = '';
  numRow.addControl(hpNumWrap);
  const hpLabel = new TextBlock('hpLabel', 'HEALTH');
  hpLabel.fontSize = M ? 8 : 11;
  hpLabel.color = G;
  hpLabel.height = M ? '10px' : '14px';
  hpLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  hpLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpNumWrap.addControl(hpLabel);
  const hpText = new TextBlock('hpText', '100');
  hpText.fontFamily = "'Anton', Impact, sans-serif";
  hpText.fontSize = M ? 22 : 40;
  hpText.color = '#fff';
  hpText.height = M ? '24px' : '40px';
  hpText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpNumWrap.addControl(hpText);

  // Armor number with label above
  const armorNumWrap = new Rectangle('armorNumWrap');
  armorNumWrap.width = M ? '60px' : '90px';
  armorNumWrap.height = M ? '32px' : '48px';
  armorNumWrap.thickness = 0;
  armorNumWrap.background = '';
  numRow.addControl(armorNumWrap);
  const armorLabel = new TextBlock('armorLabel', 'ARMOR');
  armorLabel.fontSize = M ? 8 : 11;
  armorLabel.color = CYAN;
  armorLabel.height = M ? '10px' : '14px';
  armorLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  armorLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorNumWrap.addControl(armorLabel);
  const armorText = new TextBlock('armorText', '100');
  armorText.fontFamily = "'Anton', Impact, sans-serif";
  armorText.fontSize = M ? 18 : 30;
  armorText.color = CYAN;
  armorText.height = M ? '22px' : '36px';
  armorText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  armorNumWrap.addControl(armorText);

  const barW = M ? 150 : 296;
  const barWrapW = M ? '160px' : '300px';

  // HP bar
  const hpBar = new Rectangle('hpBar');
  hpBar.width = barWrapW;
  hpBar.height = M ? '8px' : '14px';
  hpBar.background = GLASS;
  hpBar.color = BORDER;
  hpBar.thickness = 1;
  hpBar.top = M ? '36px' : '54px';
  hpBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(hpBar);
  const hpBarFill = new Rectangle('hpFill');
  hpBarFill.width = `${barW}px`;
  hpBarFill.height = M ? '6px' : '10px';
  hpBarFill.background = G;
  hpBarFill.thickness = 0;
  hpBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpBar.addControl(hpBarFill);

  // Armor bar
  const armorBar = new Rectangle('armorBar');
  armorBar.width = barWrapW;
  armorBar.height = M ? '5px' : '8px';
  armorBar.background = GLASS;
  armorBar.color = BORDER;
  armorBar.thickness = 1;
  armorBar.top = M ? '50px' : '74px';
  armorBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(armorBar);
  const armorBarFill = new Rectangle('armorFill');
  armorBarFill.width = `${barW}px`;
  armorBarFill.height = M ? '3px' : '4px';
  armorBarFill.background = CYAN;
  armorBarFill.thickness = 0;
  armorBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorBar.addControl(armorBarFill);

  // ===== Ammo block (bottom-right desktop, top-right mobile) =====
  const ammoWrap = new Rectangle('ammoWrap');
  ammoWrap.thickness = 0;
  ammoWrap.background = '';
  ammoWrap.width = M ? '160px' : '260px';
  ammoWrap.height = M ? '60px' : '92px';
  ammoWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.verticalAlignment = M ? Control.VERTICAL_ALIGNMENT_TOP : Control.VERTICAL_ALIGNMENT_BOTTOM;
  ammoWrap.left = M ? '-10px' : '-24px';
  ammoWrap.top = M ? '70px' : '-24px';
  ammoWrap.isPointerBlocker = false;
  tex.addControl(ammoWrap);

  const weaponNameText = new TextBlock('weaponName', 'AK-47');
  weaponNameText.fontSize = M ? 9 : 11;
  weaponNameText.color = G;
  weaponNameText.height = M ? '10px' : '14px';
  weaponNameText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  weaponNameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  weaponNameText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoWrap.addControl(weaponNameText);

  const ammoText = new TextBlock('ammoText', '30');
  ammoText.fontFamily = "'Anton', Impact, sans-serif";
  ammoText.fontSize = M ? 28 : 52;
  ammoText.color = '#fff';
  ammoText.height = M ? '32px' : '52px';
  ammoText.width = M ? '100px' : '160px';
  ammoText.top = M ? '12px' : '14px';
  ammoText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoText.left = M ? '-30px' : '-50px';
  ammoWrap.addControl(ammoText);

  const ammoMaxText = new TextBlock('ammoMaxText', '/ 30');
  ammoMaxText.fontSize = M ? 12 : 18;
  ammoMaxText.color = G;
  ammoMaxText.alpha = 0.6;
  ammoMaxText.height = M ? '14px' : '20px';
  ammoMaxText.width = M ? '32px' : '50px';
  ammoMaxText.top = M ? '32px' : '50px';
  ammoMaxText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoMaxText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  ammoMaxText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.addControl(ammoMaxText);

  // Ammo tick bar (10 ticks) - hidden on mobile
  const ammoTicks: Rectangle[] = [];
  if (!M) {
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
  }

  // ===== Top-left tags (PING / FPS) - hidden on mobile =====
  const pingTag = makeGlassTag(36, 22);
  pingTag.isVisible = !M;
  const pingLabel = new TextBlock('pingLabel', 'PING:');
  pingLabel.fontSize = 13;
  pingLabel.color = G;
  pingLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pingLabel.fontWeight = '700';
  pingLabel.width = '50px';
  pingLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingLabel.left = '10px';
  pingTag.addControl(pingLabel);
  const pingText = new TextBlock('pingText', '0MS');
  pingText.fontSize = 13;
  pingText.color = '#e4e1e9';
  pingText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pingText.fontWeight = '700';
  pingText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingText.left = '70px';
  pingTag.addControl(pingText);
  tex.addControl(pingTag);

  const fpsTag = makeGlassTag(64, 22);
  fpsTag.isVisible = !M;
  const fpsLabel = new TextBlock('fpsLabel', 'FPS:');
  fpsLabel.fontSize = 13;
  fpsLabel.color = G;
  fpsLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsLabel.fontWeight = '700';
  fpsLabel.width = '50px';
  fpsLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsLabel.left = '10px';
  fpsTag.addControl(fpsLabel);
  const fpsText = new TextBlock('fpsText', '0');
  fpsText.fontSize = 13;
  fpsText.color = '#e4e1e9';
  fpsText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsText.fontWeight = '700';
  fpsText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsText.left = '70px';
  fpsTag.addControl(fpsText);
  tex.addControl(fpsTag);

  // ===== Top-center score bar =====
  const scoreBar = new Rectangle('scoreBar');
  scoreBar.width = M ? '280px' : '420px';
  scoreBar.height = M ? '38px' : '52px';
  scoreBar.thickness = 0;
  scoreBar.background = '';
  scoreBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreBar.top = M ? '6px' : '12px';
  scoreBar.isPointerBlocker = false;
  tex.addControl(scoreBar);

  const scoreRow = new StackPanel('scoreRow');
  scoreRow.isVertical = false;
  scoreRow.height = M ? '38px' : '52px';
  scoreRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreBar.addControl(scoreRow);

  const blueBox = new Rectangle('blueBox');
  blueBox.width = M ? '80px' : '120px';
  blueBox.height = M ? '38px' : '52px';
  blueBox.background = CYAN;
  blueBox.thickness = 0;
  scoreRow.addControl(blueBox);
  const blueLabel = new TextBlock('blueLabel', 'BLUE');
  blueLabel.fontSize = M ? 7 : 9;
  blueLabel.color = 'rgba(255,255,255,0.7)';
  blueLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  blueLabel.height = M ? '10px' : '14px';
  blueLabel.top = M ? '4px' : '6px';
  blueLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  blueBox.addControl(blueLabel);
  const blueScoreText = new TextBlock('blueScoreText', '0');
  blueScoreText.fontSize = M ? 16 : 22;
  blueScoreText.color = '#fff';
  blueScoreText.fontFamily = "'Anton', Impact, sans-serif";
  blueScoreText.height = M ? '20px' : '28px';
  blueScoreText.top = M ? '-4px' : '-6px';
  blueScoreText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  blueBox.addControl(blueScoreText);

  const centerBox = new Rectangle('centerBox');
  centerBox.width = M ? '120px' : '160px';
  centerBox.height = M ? '38px' : '52px';
  centerBox.background = 'rgba(19,19,24,0.9)';
  centerBox.thickness = 1;
  centerBox.color = BORDER;
  scoreRow.addControl(centerBox);
  const centerLabel = new TextBlock('centerLabel', 'TIME LEFT');
  centerLabel.fontSize = M ? 7 : 9;
  centerLabel.color = G;
  centerLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  centerLabel.height = M ? '10px' : '12px';
  centerLabel.top = M ? '3px' : '4px';
  centerLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  centerBox.addControl(centerLabel);
  const totalScoreText = new TextBlock('totalScoreText', '--:--');
  totalScoreText.fontSize = M ? 14 : 20;
  totalScoreText.color = G;
  totalScoreText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  totalScoreText.height = M ? '18px' : '28px';
  totalScoreText.top = M ? '-2px' : '-4px';
  totalScoreText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  centerBox.addControl(totalScoreText);

  const redBox = new Rectangle('redBox');
  redBox.width = M ? '80px' : '120px';
  redBox.height = M ? '38px' : '52px';
  redBox.background = O;
  redBox.thickness = 0;
  scoreRow.addControl(redBox);
  const redLabel = new TextBlock('redLabel', 'RED');
  redLabel.fontSize = M ? 7 : 9;
  redLabel.color = 'rgba(255,255,255,0.7)';
  redLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  redLabel.height = M ? '10px' : '14px';
  redLabel.top = M ? '4px' : '6px';
  redLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  redBox.addControl(redLabel);
  const redScoreText = new TextBlock('redScoreText', '0');
  redScoreText.fontSize = M ? 16 : 22;
  redScoreText.color = '#fff';
  redScoreText.fontFamily = "'Anton', Impact, sans-serif";
  redScoreText.height = M ? '20px' : '28px';
  redScoreText.top = M ? '-4px' : '-6px';
  redScoreText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  redBox.addControl(redScoreText);

  // ===== Hit marker (center) =====
  const hitMarker = new TextBlock('hitMarker', '✕');
  hitMarker.fontFamily = "'JetBrains Mono', Consolas, monospace";
  hitMarker.fontSize = 28;
  hitMarker.fontWeight = '700';
  hitMarker.color = O;
  hitMarker.shadowColor = O;
  hitMarker.shadowBlur = 12;
  hitMarker.alpha = 0;
  hitMarker.width = '60px';
  hitMarker.height = '40px';
  hitMarker.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  hitMarker.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  tex.addControl(hitMarker);

  // ===== Damage indicator (center, rotating arrow above crosshair) =====
  const dmgIndicator = new Rectangle('dmgIndicator');
  dmgIndicator.width = '120px';
  dmgIndicator.height = '120px';
  dmgIndicator.thickness = 0;
  dmgIndicator.background = '';
  dmgIndicator.alpha = 0;
  dmgIndicator.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  dmgIndicator.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  dmgIndicator.isPointerBlocker = false;
  tex.addControl(dmgIndicator);
  // Arrow blade pointing up
  const dmgArrow = new Rectangle('dmgArrow');
  dmgArrow.width = '8px';
  dmgArrow.height = '36px';
  dmgArrow.background = O;
  dmgArrow.thickness = 0;
  dmgArrow.cornerRadius = 4;
  dmgArrow.shadowColor = O;
  dmgArrow.shadowBlur = 12;
  dmgArrow.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  dmgIndicator.addControl(dmgArrow);

  // ===== Crosshair (will be repopulated by buildCrosshair() in HUD) =====
  const crosshair = new Rectangle('crosshair');
  crosshair.width = '60px';
  crosshair.height = '60px';
  crosshair.thickness = 0;
  crosshair.background = '';
  crosshair.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  crosshair.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  crosshair.isPointerBlocker = false;
  tex.addControl(crosshair);

  // ===== Reload ring (24 ticks arranged in a circle) =====
  const reloadRing = new Rectangle('reloadRing');
  reloadRing.width = '60px';
  reloadRing.height = '60px';
  reloadRing.thickness = 0;
  reloadRing.background = '';
  reloadRing.alpha = 0;
  reloadRing.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  reloadRing.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  reloadRing.isPointerBlocker = false;
  tex.addControl(reloadRing);

  const reloadRingTicks: Rectangle[] = [];
  const RING_R = 24;
  const RING_TICKS = 24;
  for (let i = 0; i < RING_TICKS; i++) {
    const a = (i / RING_TICKS) * Math.PI * 2 - Math.PI / 2; // start at top
    const x = Math.cos(a) * RING_R;
    const y = Math.sin(a) * RING_R;
    const tick = new Rectangle(`ringTick${i}`);
    tick.width = '3px';
    tick.height = '4px';
    tick.background = G;
    tick.thickness = 0;
    tick.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    tick.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    tick.left = `${x.toFixed(1)}px`;
    tick.top = `${y.toFixed(1)}px`;
    tick.rotation = a + Math.PI / 2;
    tick.alpha = 0.2;
    reloadRing.addControl(tick);
    reloadRingTicks.push(tick);
  }

  // ===== Kill feed (top-right) =====
  const killFeedPanel = new StackPanel('killFeed');
  killFeedPanel.isVertical = true;
  killFeedPanel.spacing = 4;
  killFeedPanel.width = M ? '220px' : '320px';
  killFeedPanel.height = M ? '120px' : '180px';
  killFeedPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  killFeedPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  killFeedPanel.left = M ? '-8px' : '-16px';
  killFeedPanel.top = M ? '140px' : '76px';
  killFeedPanel.isPointerBlocker = false;
  tex.addControl(killFeedPanel);

  // ===== Scoreboard (Tab) =====
  const scoreboardRoot = new Rectangle('scoreboardRoot');
  scoreboardRoot.width = M ? '94%' : '760px';
  scoreboardRoot.height = M ? '80%' : '540px';
  scoreboardRoot.background = 'rgba(19,19,24,0.92)';
  scoreboardRoot.color = BORDER;
  scoreboardRoot.thickness = 1;
  scoreboardRoot.cornerRadius = 4;
  scoreboardRoot.shadowBlur = 60;
  scoreboardRoot.shadowColor = 'rgba(0,0,0,0.7)';
  scoreboardRoot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreboardRoot.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreboardRoot.alpha = 0;
  scoreboardRoot.isVisible = false;
  scoreboardRoot.isPointerBlocker = false;
  tex.addControl(scoreboardRoot);

  const scoreboardContent = new StackPanel('scoreboardContent');
  scoreboardContent.isVertical = true;
  scoreboardContent.spacing = 14;
  scoreboardContent.width = '720px';
  scoreboardContent.paddingTop = '24px';
  scoreboardContent.paddingBottom = '24px';
  scoreboardRoot.addControl(scoreboardContent);

  const scoreboardTitle = new TextBlock('scoreboardTitle', 'SCOREBOARD');
  scoreboardTitle.fontSize = 30;
  scoreboardTitle.color = '#fff';
  scoreboardTitle.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardTitle.height = '36px';
  scoreboardContent.addControl(scoreboardTitle);

  // Score row
  const scoreRowSb = new StackPanel('scoreRowSb');
  scoreRowSb.isVertical = false;
  scoreRowSb.spacing = 24;
  scoreRowSb.height = '50px';
  scoreboardContent.addControl(scoreRowSb);

  const sbBlueWrap = new Rectangle('sbBlueWrap');
  sbBlueWrap.width = '160px';
  sbBlueWrap.height = '46px';
  sbBlueWrap.thickness = 0;
  sbBlueWrap.background = '';
  scoreRowSb.addControl(sbBlueWrap);
  const sbBlueLabel = new TextBlock('sbBlueLabel', 'BLUE');
  sbBlueLabel.fontSize = 10;
  sbBlueLabel.color = CYAN;
  sbBlueLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbBlueLabel.height = '14px';
  sbBlueLabel.top = '4px';
  sbBlueLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  sbBlueLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  sbBlueWrap.addControl(sbBlueLabel);
  const scoreboardBlueScore = new TextBlock('scoreboardBlueScore', '0');
  scoreboardBlueScore.fontSize = 32;
  scoreboardBlueScore.color = CYAN;
  scoreboardBlueScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardBlueScore.height = '36px';
  scoreboardBlueScore.top = '-2px';
  scoreboardBlueScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  scoreboardBlueScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  sbBlueWrap.addControl(scoreboardBlueScore);

  const sbVs = new TextBlock('sbVs', 'VS');
  sbVs.fontSize = 14;
  sbVs.color = 'rgba(255,255,255,0.4)';
  sbVs.width = '40px';
  sbVs.height = '46px';
  scoreRowSb.addControl(sbVs);

  const sbRedWrap = new Rectangle('sbRedWrap');
  sbRedWrap.width = '160px';
  sbRedWrap.height = '46px';
  sbRedWrap.thickness = 0;
  sbRedWrap.background = '';
  scoreRowSb.addControl(sbRedWrap);
  const scoreboardRedScore = new TextBlock('scoreboardRedScore', '0');
  scoreboardRedScore.fontSize = 32;
  scoreboardRedScore.color = O;
  scoreboardRedScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardRedScore.height = '36px';
  scoreboardRedScore.top = '-2px';
  scoreboardRedScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  scoreboardRedScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  sbRedWrap.addControl(scoreboardRedScore);
  const sbRedLabel = new TextBlock('sbRedLabel', 'RED');
  sbRedLabel.fontSize = 10;
  sbRedLabel.color = O;
  sbRedLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbRedLabel.height = '14px';
  sbRedLabel.top = '4px';
  sbRedLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  sbRedLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  sbRedWrap.addControl(sbRedLabel);

  // Two columns of player rows
  const teamColsRow = new StackPanel('teamColsRow');
  teamColsRow.isVertical = false;
  teamColsRow.spacing = 16;
  teamColsRow.height = '380px';
  teamColsRow.width = '720px';
  scoreboardContent.addControl(teamColsRow);

  const blueCol = new Rectangle('blueCol');
  blueCol.width = '352px';
  blueCol.height = '380px';
  blueCol.background = 'rgba(31,31,37,0.6)';
  blueCol.color = BORDER;
  blueCol.thickness = 1;
  teamColsRow.addControl(blueCol);
  const scoreboardBlueRows = new StackPanel('blueRows');
  scoreboardBlueRows.isVertical = true;
  scoreboardBlueRows.spacing = 2;
  scoreboardBlueRows.width = '348px';
  scoreboardBlueRows.height = '376px';
  blueCol.addControl(scoreboardBlueRows);

  const redCol = new Rectangle('redCol');
  redCol.width = '352px';
  redCol.height = '380px';
  redCol.background = 'rgba(31,31,37,0.6)';
  redCol.color = BORDER;
  redCol.thickness = 1;
  teamColsRow.addControl(redCol);
  const scoreboardRedRows = new StackPanel('redRows');
  scoreboardRedRows.isVertical = true;
  scoreboardRedRows.spacing = 2;
  scoreboardRedRows.width = '348px';
  scoreboardRedRows.height = '376px';
  redCol.addControl(scoreboardRedRows);

  return {
    texture: tex,
    hpText, armorText, hpBarFill, armorBarFill, hpWrap,
    ammoText, ammoMaxText, weaponNameText, ammoTicks, ammoWrap,
    pingText, fpsText,
    blueScoreText, redScoreText, totalScoreText, scoreBar,
    hitMarker, dmgIndicator,
    crosshair, reloadRingTicks, reloadRing,
    killFeedPanel,
    scoreboardRoot, scoreboardContent, scoreboardTitle,
    scoreboardBlueScore, scoreboardRedScore,
    scoreboardBlueRows, scoreboardRedRows,
  };
}

// Helper to build a glass tag for the top-left
function makeGlassTag(top: number, height: number): Rectangle {
  const r = new Rectangle();
  r.width = '130px';
  r.height = `${height}px`;
  r.thickness = 1;
  r.color = BORDER;
  r.background = GLASS;
  r.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  r.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  r.left = '16px';
  r.top = `${top}px`;
  r.isPointerBlocker = false;
  r.cornerRadius = 2;
  return r;
}
