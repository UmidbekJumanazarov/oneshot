// Modern compact HUD on Babylon GUI.
// Style: minimal, clean lines, subtle backgrounds, tight spacing.

import type { Scene } from '@babylonjs/core';
import {
  AdvancedDynamicTexture, Rectangle, TextBlock, StackPanel, Control,
} from '@babylonjs/gui';

const G = '#c3f400';
const O = '#ff571a';
const CYAN = '#00bcd4';
const PANEL_BG = 'rgba(15,17,21,0.78)';
const PANEL_BORDER = 'rgba(255,255,255,0.07)';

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
  // Pause menu (ESC)
  pauseRoot: Rectangle;
  pauseContinueBtn: Rectangle;
  pauseSettingsBtn: Rectangle;
  pauseLeaveBtn: Rectangle;
  // Death overlay
  deathRoot: Rectangle;
  deathTitle: TextBlock;
  deathSubtitle: TextBlock;
  deathKilledBy: TextBlock;
  deathRespawnBox: Rectangle;
  deathRespawnText: TextBlock;
  // Round end overlay
  roundEndRoot: Rectangle;
  roundEndLabel: TextBlock;
  roundEndTitle: TextBlock;
  roundEndSubtitle: TextBlock;
  roundEndBlueScore: TextBlock;
  roundEndRedScore: TextBlock;
  roundEndRows: StackPanel;
  roundEndFooter: TextBlock;
  // Streak overlay
  streakRoot: Rectangle;
  streakLabel: TextBlock;
  streakTitle: TextBlock;
  streakSub: TextBlock;
  // Damage vignette (4 edge rectangles)
  vignetteTop: Rectangle;
  vignetteBottom: Rectangle;
  vignetteLeft: Rectangle;
  vignetteRight: Rectangle;
}

export function buildHudGui(scene: Scene, isMobile: boolean = false): HudGuiHandles {
  const tex = AdvancedDynamicTexture.CreateFullscreenUI('hudScreen', true, scene);
  tex.idealWidth = window.innerWidth || 1280;
  tex.useSmallestIdeal = false;
  window.addEventListener('resize', () => {
    tex.idealWidth = window.innerWidth || 1280;
  });

  const M = isMobile;

  // ===== HP / Armor block =====
  // Layout: [HP big number] | [HP bar above ARMOR bar]
  const hpWrap = new Rectangle('hpWrap');
  hpWrap.thickness = 1;
  hpWrap.color = PANEL_BORDER;
  hpWrap.background = PANEL_BG;
  hpWrap.cornerRadius = 6;
  hpWrap.width = M ? '180px' : '230px';
  hpWrap.height = M ? '54px' : '64px';
  hpWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.verticalAlignment = M ? Control.VERTICAL_ALIGNMENT_TOP : Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpWrap.left = M ? '10px' : '20px';
  hpWrap.top = M ? '10px' : '-20px';
  hpWrap.isPointerBlocker = false;
  hpWrap.shadowBlur = 16;
  hpWrap.shadowColor = 'rgba(0,0,0,0.6)';
  tex.addControl(hpWrap);

  // Big HP number (left)
  const hpText = new TextBlock('hpText', '100');
  hpText.fontFamily = "'Anton', Impact, sans-serif";
  hpText.fontSize = M ? 30 : 38;
  hpText.color = '#fff';
  hpText.width = M ? '60px' : '76px';
  hpText.height = '100%';
  hpText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  hpText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  hpText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(hpText);

  // Vertical separator line
  const sep1 = new Rectangle('sep1');
  sep1.width = '1px';
  sep1.height = '70%';
  sep1.background = PANEL_BORDER;
  sep1.thickness = 0;
  sep1.left = M ? '60px' : '76px';
  sep1.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.addControl(sep1);

  // Right: HP bar then armor bar with armor number above
  const barW = M ? 100 : 130;
  const barWrapW = `${barW + 4}px`;
  const rightLeft = M ? '70px' : '90px';

  // HP icon/label (small)
  const hpLabel = new TextBlock('hpLabel', 'HP');
  hpLabel.fontSize = M ? 9 : 10;
  hpLabel.color = G;
  hpLabel.width = '20px';
  hpLabel.height = '12px';
  hpLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  hpLabel.fontWeight = '700';
  hpLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpLabel.left = rightLeft;
  hpLabel.top = M ? '10px' : '12px';
  hpWrap.addControl(hpLabel);

  // HP bar
  const hpBar = new Rectangle('hpBar');
  hpBar.width = barWrapW;
  hpBar.height = M ? '5px' : '6px';
  hpBar.background = 'rgba(0,0,0,0.5)';
  hpBar.thickness = 0;
  hpBar.cornerRadius = 2;
  hpBar.top = M ? '24px' : '24px';
  hpBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpBar.left = rightLeft;
  hpWrap.addControl(hpBar);
  const hpBarFill = new Rectangle('hpFill');
  hpBarFill.width = `${barW}px`;
  hpBarFill.height = M ? '3px' : '4px';
  hpBarFill.background = G;
  hpBarFill.thickness = 0;
  hpBarFill.cornerRadius = 1;
  hpBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpBar.addControl(hpBarFill);

  // ARMOR label
  const armorLabel = new TextBlock('armorLabel', 'AR');
  armorLabel.fontSize = M ? 9 : 10;
  armorLabel.color = CYAN;
  armorLabel.width = '20px';
  armorLabel.height = '12px';
  armorLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  armorLabel.fontWeight = '700';
  armorLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorLabel.left = rightLeft;
  armorLabel.top = M ? '32px' : '36px';
  hpWrap.addControl(armorLabel);

  // Armor number (right of label)
  const armorText = new TextBlock('armorText', '100');
  armorText.fontSize = M ? 11 : 12;
  armorText.color = CYAN;
  armorText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  armorText.fontWeight = '700';
  armorText.width = '40px';
  armorText.height = '14px';
  armorText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  armorText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  armorText.left = '-8px';
  armorText.top = M ? '32px' : '36px';
  armorText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  hpWrap.addControl(armorText);

  // Armor bar
  const armorBar = new Rectangle('armorBar');
  armorBar.width = barWrapW;
  armorBar.height = M ? '4px' : '5px';
  armorBar.background = 'rgba(0,0,0,0.5)';
  armorBar.thickness = 0;
  armorBar.cornerRadius = 2;
  armorBar.top = M ? '46px' : '50px';
  armorBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  armorBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorBar.left = rightLeft;
  hpWrap.addControl(armorBar);
  const armorBarFill = new Rectangle('armorFill');
  armorBarFill.width = `${barW}px`;
  armorBarFill.height = M ? '2px' : '3px';
  armorBarFill.background = CYAN;
  armorBarFill.thickness = 0;
  armorBarFill.cornerRadius = 1;
  armorBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorBar.addControl(armorBarFill);

  // ===== Ammo block =====
  const ammoWrap = new Rectangle('ammoWrap');
  ammoWrap.thickness = 1;
  ammoWrap.color = PANEL_BORDER;
  ammoWrap.background = PANEL_BG;
  ammoWrap.cornerRadius = 6;
  ammoWrap.width = M ? '170px' : '210px';
  ammoWrap.height = M ? '54px' : '64px';
  ammoWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.verticalAlignment = M ? Control.VERTICAL_ALIGNMENT_TOP : Control.VERTICAL_ALIGNMENT_BOTTOM;
  ammoWrap.left = M ? '-10px' : '-20px';
  ammoWrap.top = M ? '64px' : '-20px';
  ammoWrap.isPointerBlocker = false;
  ammoWrap.shadowBlur = 16;
  ammoWrap.shadowColor = 'rgba(0,0,0,0.6)';
  tex.addControl(ammoWrap);

  // Weapon name (top, small, on the left)
  const weaponNameText = new TextBlock('weaponName', 'AK-47');
  weaponNameText.fontSize = M ? 9 : 10;
  weaponNameText.color = G;
  weaponNameText.height = '12px';
  weaponNameText.width = M ? '90px' : '110px';
  weaponNameText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  weaponNameText.fontWeight = '700';
  weaponNameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponNameText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponNameText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  weaponNameText.left = '12px';
  weaponNameText.top = M ? '8px' : '10px';
  ammoWrap.addControl(weaponNameText);

  // Vertical separator
  const sep2 = new Rectangle('sep2');
  sep2.width = '1px';
  sep2.height = '70%';
  sep2.background = PANEL_BORDER;
  sep2.thickness = 0;
  sep2.left = M ? '-66px' : '-78px';
  sep2.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.addControl(sep2);

  // Big ammo number (right)
  const ammoText = new TextBlock('ammoText', '30');
  ammoText.fontFamily = "'Anton', Impact, sans-serif";
  ammoText.fontSize = M ? 30 : 38;
  ammoText.color = '#fff';
  ammoText.height = '100%';
  ammoText.width = M ? '60px' : '74px';
  ammoText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  ammoText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  ammoText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoText.left = M ? '-6px' : '-2px';
  ammoWrap.addControl(ammoText);

  // /max under weapon name
  const ammoMaxText = new TextBlock('ammoMaxText', '/ 30');
  ammoMaxText.fontSize = M ? 14 : 16;
  ammoMaxText.color = G;
  ammoMaxText.alpha = 0.5;
  ammoMaxText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  ammoMaxText.fontWeight = '700';
  ammoMaxText.width = M ? '60px' : '74px';
  ammoMaxText.height = '20px';
  ammoMaxText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  ammoMaxText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoMaxText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  ammoMaxText.left = M ? '-6px' : '-2px';
  ammoMaxText.top = M ? '-4px' : '-6px';
  ammoWrap.addControl(ammoMaxText);

  // Ammo tick bar - removed from new compact design
  const ammoTicks: Rectangle[] = [];

  // ===== PING / FPS combined tag =====
  const pingTag = new Rectangle('pingTag');
  pingTag.width = '76px';
  pingTag.height = '24px';
  pingTag.background = PANEL_BG;
  pingTag.color = PANEL_BORDER;
  pingTag.thickness = 1;
  pingTag.cornerRadius = 4;
  pingTag.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingTag.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  pingTag.left = '12px';
  pingTag.top = '12px';
  pingTag.isVisible = !M;
  pingTag.isPointerBlocker = false;
  tex.addControl(pingTag);
  const pingDot = new Rectangle('pingDot');
  pingDot.width = '6px';
  pingDot.height = '6px';
  pingDot.cornerRadius = 3;
  pingDot.background = G;
  pingDot.thickness = 0;
  pingDot.left = '8px';
  pingDot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingTag.addControl(pingDot);
  const pingText = new TextBlock('pingText', '0 ms');
  pingText.fontSize = 12;
  pingText.color = '#e4e1e9';
  pingText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pingText.fontWeight = '700';
  pingText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  pingText.left = '-8px';
  pingText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  pingTag.addControl(pingText);

  const fpsTag = new Rectangle('fpsTag');
  fpsTag.width = '70px';
  fpsTag.height = '24px';
  fpsTag.background = PANEL_BG;
  fpsTag.color = PANEL_BORDER;
  fpsTag.thickness = 1;
  fpsTag.cornerRadius = 4;
  fpsTag.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsTag.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  fpsTag.left = '94px';
  fpsTag.top = '12px';
  fpsTag.isVisible = !M;
  fpsTag.isPointerBlocker = false;
  tex.addControl(fpsTag);
  const fpsLabel = new TextBlock('fpsLabel', 'FPS');
  fpsLabel.fontSize = 9;
  fpsLabel.color = G;
  fpsLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsLabel.fontWeight = '700';
  fpsLabel.width = '24px';
  fpsLabel.left = '8px';
  fpsLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsTag.addControl(fpsLabel);
  const fpsText = new TextBlock('fpsText', '0');
  fpsText.fontSize = 12;
  fpsText.color = '#e4e1e9';
  fpsText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsText.fontWeight = '700';
  fpsText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsText.left = '-8px';
  fpsText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsTag.addControl(fpsText);

  // ===== Top-center score bar =====
  const scoreBar = new Rectangle('scoreBar');
  scoreBar.width = M ? '240px' : '320px';
  scoreBar.height = M ? '40px' : '46px';
  scoreBar.thickness = 1;
  scoreBar.color = PANEL_BORDER;
  scoreBar.background = PANEL_BG;
  scoreBar.cornerRadius = 6;
  scoreBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreBar.top = M ? '8px' : '12px';
  scoreBar.isPointerBlocker = false;
  scoreBar.shadowBlur = 16;
  scoreBar.shadowColor = 'rgba(0,0,0,0.6)';
  tex.addControl(scoreBar);

  // Blue score (left)
  const blueScoreText = new TextBlock('blueScoreText', '0');
  blueScoreText.fontSize = M ? 22 : 26;
  blueScoreText.color = CYAN;
  blueScoreText.fontFamily = "'Anton', Impact, sans-serif";
  blueScoreText.width = M ? '60px' : '80px';
  blueScoreText.height = '100%';
  blueScoreText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  blueScoreText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  blueScoreText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreBar.addControl(blueScoreText);

  // Center timer
  const totalScoreText = new TextBlock('totalScoreText', '--:--');
  totalScoreText.fontSize = M ? 16 : 18;
  totalScoreText.color = G;
  totalScoreText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  totalScoreText.fontWeight = '700';
  totalScoreText.width = M ? '120px' : '160px';
  totalScoreText.height = '100%';
  totalScoreText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  totalScoreText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  totalScoreText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreBar.addControl(totalScoreText);

  // Red score (right)
  const redScoreText = new TextBlock('redScoreText', '0');
  redScoreText.fontSize = M ? 22 : 26;
  redScoreText.color = O;
  redScoreText.fontFamily = "'Anton', Impact, sans-serif";
  redScoreText.width = M ? '60px' : '80px';
  redScoreText.height = '100%';
  redScoreText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  redScoreText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  redScoreText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreBar.addControl(redScoreText);

  // Color stripes top
  const blueStripe = new Rectangle('blueStripe');
  blueStripe.width = M ? '60px' : '80px';
  blueStripe.height = '3px';
  blueStripe.background = CYAN;
  blueStripe.thickness = 0;
  blueStripe.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  blueStripe.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreBar.addControl(blueStripe);
  const redStripe = new Rectangle('redStripe');
  redStripe.width = M ? '60px' : '80px';
  redStripe.height = '3px';
  redStripe.background = O;
  redStripe.thickness = 0;
  redStripe.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  redStripe.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreBar.addControl(redStripe);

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

  // ===== Damage indicator =====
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

  // ===== Crosshair =====
  const crosshair = new Rectangle('crosshair');
  crosshair.width = '60px';
  crosshair.height = '60px';
  crosshair.thickness = 0;
  crosshair.background = '';
  crosshair.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  crosshair.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  crosshair.isPointerBlocker = false;
  tex.addControl(crosshair);

  // ===== Reload ring =====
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
    const a = (i / RING_TICKS) * Math.PI * 2 - Math.PI / 2;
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

  // ===== Kill feed =====
  const killFeedPanel = new StackPanel('killFeed');
  killFeedPanel.isVertical = true;
  killFeedPanel.spacing = 4;
  killFeedPanel.width = M ? '200px' : '280px';
  killFeedPanel.height = M ? '120px' : '180px';
  killFeedPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  killFeedPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  killFeedPanel.left = M ? '-8px' : '-16px';
  killFeedPanel.top = M ? '60px' : '52px';
  killFeedPanel.isPointerBlocker = false;
  tex.addControl(killFeedPanel);

  // ===== Scoreboard (Tab) =====
  const scoreboardRoot = new Rectangle('scoreboardRoot');
  scoreboardRoot.width = M ? '94%' : '820px';
  scoreboardRoot.height = M ? '80%' : '580px';
  scoreboardRoot.background = 'rgba(12,14,18,0.96)';
  scoreboardRoot.color = PANEL_BORDER;
  scoreboardRoot.thickness = 1;
  scoreboardRoot.cornerRadius = 10;
  scoreboardRoot.shadowBlur = 80;
  scoreboardRoot.shadowColor = 'rgba(0,0,0,0.85)';
  scoreboardRoot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreboardRoot.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreboardRoot.alpha = 0;
  scoreboardRoot.isVisible = false;
  scoreboardRoot.isPointerBlocker = false;
  tex.addControl(scoreboardRoot);

  // Top accent stripe
  const sbTopStripe = new Rectangle('sbTopStripe');
  sbTopStripe.width = '100%';
  sbTopStripe.height = '3px';
  sbTopStripe.background = G;
  sbTopStripe.thickness = 0;
  sbTopStripe.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreboardRoot.addControl(sbTopStripe);

  const scoreboardContent = new StackPanel('scoreboardContent');
  scoreboardContent.isVertical = true;
  scoreboardContent.spacing = 12;
  scoreboardContent.width = M ? '94%' : '780px';
  scoreboardContent.paddingTop = '24px';
  scoreboardContent.paddingBottom = '24px';
  scoreboardRoot.addControl(scoreboardContent);

  // Header line: SCOREBOARD title with subtitle
  const sbHeaderWrap = new StackPanel('sbHeaderWrap');
  sbHeaderWrap.isVertical = true;
  sbHeaderWrap.spacing = 2;
  sbHeaderWrap.height = '44px';
  scoreboardContent.addControl(sbHeaderWrap);
  const sbSubtitle = new TextBlock('sbSubtitle', '— TACTICAL OVERVIEW —');
  sbSubtitle.fontSize = 9;
  sbSubtitle.color = G;
  sbSubtitle.alpha = 0.7;
  sbSubtitle.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbSubtitle.fontWeight = '700';
  sbSubtitle.height = '12px';
  sbHeaderWrap.addControl(sbSubtitle);
  const scoreboardTitle = new TextBlock('scoreboardTitle', 'SCOREBOARD');
  scoreboardTitle.fontSize = M ? 22 : 28;
  scoreboardTitle.color = '#fff';
  scoreboardTitle.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardTitle.height = '30px';
  sbHeaderWrap.addControl(scoreboardTitle);

  // Score showcase row: BLUE big | VS | RED big
  const scoreShowcase = new Rectangle('scoreShowcase');
  scoreShowcase.width = M ? '94%' : '500px';
  scoreShowcase.height = '70px';
  scoreShowcase.thickness = 0;
  scoreShowcase.background = '';
  scoreboardContent.addControl(scoreShowcase);

  const scoreRowSb = new StackPanel('scoreRowSb');
  scoreRowSb.isVertical = false;
  scoreRowSb.spacing = 16;
  scoreRowSb.height = '70px';
  scoreShowcase.addControl(scoreRowSb);

  // Blue showcase
  const sbBlueWrap = new Rectangle('sbBlueWrap');
  sbBlueWrap.width = '200px';
  sbBlueWrap.height = '70px';
  sbBlueWrap.thickness = 1;
  sbBlueWrap.color = 'rgba(0,188,212,0.3)';
  sbBlueWrap.background = 'rgba(0,188,212,0.08)';
  sbBlueWrap.cornerRadius = 4;
  scoreRowSb.addControl(sbBlueWrap);
  const sbBlueAccent = new Rectangle('sbBlueAccent');
  sbBlueAccent.width = '4px';
  sbBlueAccent.height = '50px';
  sbBlueAccent.background = CYAN;
  sbBlueAccent.thickness = 0;
  sbBlueAccent.left = '8px';
  sbBlueAccent.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  sbBlueWrap.addControl(sbBlueAccent);
  const sbBlueLabel = new TextBlock('sbBlueLabel', 'BLUE TEAM');
  sbBlueLabel.fontSize = 10;
  sbBlueLabel.color = CYAN;
  sbBlueLabel.alpha = 0.85;
  sbBlueLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbBlueLabel.fontWeight = '700';
  sbBlueLabel.height = '14px';
  sbBlueLabel.top = '12px';
  sbBlueLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  sbBlueLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  sbBlueLabel.left = '-12px';
  sbBlueWrap.addControl(sbBlueLabel);
  const scoreboardBlueScore = new TextBlock('scoreboardBlueScore', '0');
  scoreboardBlueScore.fontSize = 38;
  scoreboardBlueScore.color = CYAN;
  scoreboardBlueScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardBlueScore.height = '44px';
  scoreboardBlueScore.top = '-10px';
  scoreboardBlueScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  scoreboardBlueScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  scoreboardBlueScore.left = '-12px';
  sbBlueWrap.addControl(scoreboardBlueScore);

  const sbVs = new TextBlock('sbVs', 'VS');
  sbVs.fontSize = 18;
  sbVs.color = 'rgba(255,255,255,0.3)';
  sbVs.fontFamily = "'Anton', Impact, sans-serif";
  sbVs.width = '40px';
  sbVs.height = '70px';
  scoreRowSb.addControl(sbVs);

  // Red showcase
  const sbRedWrap = new Rectangle('sbRedWrap');
  sbRedWrap.width = '200px';
  sbRedWrap.height = '70px';
  sbRedWrap.thickness = 1;
  sbRedWrap.color = 'rgba(255,87,26,0.3)';
  sbRedWrap.background = 'rgba(255,87,26,0.08)';
  sbRedWrap.cornerRadius = 4;
  scoreRowSb.addControl(sbRedWrap);
  const sbRedAccent = new Rectangle('sbRedAccent');
  sbRedAccent.width = '4px';
  sbRedAccent.height = '50px';
  sbRedAccent.background = O;
  sbRedAccent.thickness = 0;
  sbRedAccent.left = '-8px';
  sbRedAccent.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  sbRedWrap.addControl(sbRedAccent);
  const sbRedLabel = new TextBlock('sbRedLabel', 'RED TEAM');
  sbRedLabel.fontSize = 10;
  sbRedLabel.color = O;
  sbRedLabel.alpha = 0.85;
  sbRedLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbRedLabel.fontWeight = '700';
  sbRedLabel.height = '14px';
  sbRedLabel.top = '12px';
  sbRedLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  sbRedLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  sbRedLabel.left = '12px';
  sbRedWrap.addControl(sbRedLabel);
  const scoreboardRedScore = new TextBlock('scoreboardRedScore', '0');
  scoreboardRedScore.fontSize = 38;
  scoreboardRedScore.color = O;
  scoreboardRedScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardRedScore.height = '44px';
  scoreboardRedScore.top = '-10px';
  scoreboardRedScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  scoreboardRedScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  scoreboardRedScore.left = '12px';
  sbRedWrap.addControl(scoreboardRedScore);

  // Player columns wrap
  const teamColsRow = new StackPanel('teamColsRow');
  teamColsRow.isVertical = false;
  teamColsRow.spacing = 12;
  teamColsRow.height = '380px';
  teamColsRow.width = M ? '94%' : '780px';
  scoreboardContent.addControl(teamColsRow);

  const blueCol = new Rectangle('blueCol');
  blueCol.width = '384px';
  blueCol.height = '380px';
  blueCol.background = 'rgba(0,188,212,0.04)';
  blueCol.color = 'rgba(0,188,212,0.25)';
  blueCol.thickness = 1;
  blueCol.cornerRadius = 6;
  teamColsRow.addControl(blueCol);
  const scoreboardBlueRows = new StackPanel('blueRows');
  scoreboardBlueRows.isVertical = true;
  scoreboardBlueRows.spacing = 1;
  scoreboardBlueRows.width = '380px';
  scoreboardBlueRows.height = '376px';
  blueCol.addControl(scoreboardBlueRows);

  const redCol = new Rectangle('redCol');
  redCol.width = '384px';
  redCol.height = '380px';
  redCol.background = 'rgba(255,87,26,0.04)';
  redCol.color = 'rgba(255,87,26,0.25)';
  redCol.thickness = 1;
  redCol.cornerRadius = 6;
  teamColsRow.addControl(redCol);
  const scoreboardRedRows = new StackPanel('redRows');
  scoreboardRedRows.isVertical = true;
  scoreboardRedRows.spacing = 1;
  scoreboardRedRows.width = '380px';
  scoreboardRedRows.height = '376px';
  redCol.addControl(scoreboardRedRows);

  // Footer hint
  const sbFooter = new TextBlock('sbFooter', M ? '[ TAP SCORE BAR TO CLOSE ]' : '[ HOLD TAB TO VIEW ]');
  sbFooter.fontSize = 9;
  sbFooter.color = '#555';
  sbFooter.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbFooter.fontWeight = '700';
  sbFooter.height = '14px';
  scoreboardContent.addControl(sbFooter);

  // ===== Damage vignette (4 edge bars - simulates inset shadow) =====
  // Each bar: orange semi-transparent. Bigger = stronger feedback.
  const vignetteTop = makeVignetteEdge('top');
  const vignetteBottom = makeVignetteEdge('bottom');
  const vignetteLeft = makeVignetteEdge('left');
  const vignetteRight = makeVignetteEdge('right');
  tex.addControl(vignetteTop);
  tex.addControl(vignetteBottom);
  tex.addControl(vignetteLeft);
  tex.addControl(vignetteRight);

  // ===== Death overlay =====
  const deathRoot = new Rectangle('deathRoot');
  deathRoot.width = '100%';
  deathRoot.height = '100%';
  deathRoot.background = 'rgba(80,0,0,0.55)';
  deathRoot.thickness = 0;
  deathRoot.alpha = 0;
  deathRoot.isVisible = false;
  deathRoot.isPointerBlocker = false;
  tex.addControl(deathRoot);

  const deathContent = new StackPanel('deathContent');
  deathContent.isVertical = true;
  deathContent.spacing = 12;
  deathContent.width = M ? '94%' : '600px';
  deathRoot.addControl(deathContent);

  const deathSubtitle = new TextBlock('deathSubtitle', 'YOU WERE ELIMINATED');
  deathSubtitle.fontSize = M ? 9 : 11;
  deathSubtitle.color = O;
  deathSubtitle.alpha = 0.8;
  deathSubtitle.fontFamily = "'JetBrains Mono', Consolas, monospace";
  deathSubtitle.fontWeight = '700';
  deathSubtitle.height = '14px';
  deathContent.addControl(deathSubtitle);

  const deathTitle = new TextBlock('deathTitle', 'YOU DIED');
  deathTitle.fontSize = M ? 64 : 110;
  deathTitle.color = O;
  deathTitle.fontFamily = "'Anton', Impact, sans-serif";
  deathTitle.shadowColor = O;
  deathTitle.shadowBlur = 30;
  deathTitle.height = M ? '70px' : '120px';
  deathContent.addControl(deathTitle);

  const deathKilledBy = new TextBlock('deathKilledBy', 'killed by ENEMY');
  deathKilledBy.fontSize = M ? 11 : 14;
  deathKilledBy.color = '#c4c9ac';
  deathKilledBy.fontFamily = "'JetBrains Mono', Consolas, monospace";
  deathKilledBy.height = '20px';
  deathContent.addControl(deathKilledBy);

  // Spacer
  const dSpacer = new Rectangle('dSpacer');
  dSpacer.height = '12px';
  dSpacer.width = '100%';
  dSpacer.thickness = 0;
  dSpacer.background = '';
  deathContent.addControl(dSpacer);

  // Respawn box
  const deathRespawnBox = new Rectangle('deathRespawnBox');
  deathRespawnBox.width = M ? '180px' : '240px';
  deathRespawnBox.height = M ? '70px' : '90px';
  deathRespawnBox.background = 'rgba(19,19,24,0.6)';
  deathRespawnBox.color = PANEL_BORDER;
  deathRespawnBox.thickness = 1;
  deathRespawnBox.cornerRadius = 6;
  deathContent.addControl(deathRespawnBox);
  const respawnLabel = new TextBlock('respawnLabel', 'RESPAWNING IN');
  respawnLabel.fontSize = M ? 9 : 10;
  respawnLabel.color = G;
  respawnLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  respawnLabel.fontWeight = '700';
  respawnLabel.height = M ? '14px' : '16px';
  respawnLabel.top = M ? '8px' : '10px';
  respawnLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  deathRespawnBox.addControl(respawnLabel);
  const deathRespawnText = new TextBlock('deathRespawnText', '3.0s');
  deathRespawnText.fontSize = M ? 28 : 42;
  deathRespawnText.color = '#fff';
  deathRespawnText.fontFamily = "'Anton', Impact, sans-serif";
  deathRespawnText.height = M ? '40px' : '50px';
  deathRespawnText.top = M ? '-8px' : '-10px';
  deathRespawnText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  deathRespawnBox.addControl(deathRespawnText);

  // ===== Round end overlay =====
  const roundEndRoot = new Rectangle('roundEndRoot');
  roundEndRoot.width = '100%';
  roundEndRoot.height = '100%';
  roundEndRoot.background = 'rgba(0,0,0,0.78)';
  roundEndRoot.thickness = 0;
  roundEndRoot.alpha = 0;
  roundEndRoot.isVisible = false;
  roundEndRoot.isPointerBlocker = false;
  tex.addControl(roundEndRoot);

  const roundEndContent = new StackPanel('roundEndContent');
  roundEndContent.isVertical = true;
  roundEndContent.spacing = 10;
  roundEndContent.width = M ? '94%' : '700px';
  roundEndRoot.addControl(roundEndContent);

  const roundEndLabel = new TextBlock('roundEndLabel', 'ROUND COMPLETE');
  roundEndLabel.fontSize = M ? 9 : 11;
  roundEndLabel.color = G;
  roundEndLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  roundEndLabel.fontWeight = '700';
  roundEndLabel.height = '14px';
  roundEndContent.addControl(roundEndLabel);

  const roundEndTitle = new TextBlock('roundEndTitle', 'BLUE');
  roundEndTitle.fontSize = M ? 48 : 80;
  roundEndTitle.color = CYAN;
  roundEndTitle.fontFamily = "'Anton', Impact, sans-serif";
  roundEndTitle.shadowColor = CYAN;
  roundEndTitle.shadowBlur = 40;
  roundEndTitle.height = M ? '56px' : '90px';
  roundEndContent.addControl(roundEndTitle);

  const roundEndSubtitle = new TextBlock('roundEndSubtitle', 'TEAM WINS');
  roundEndSubtitle.fontSize = M ? 18 : 28;
  roundEndSubtitle.color = '#fff';
  roundEndSubtitle.fontFamily = "'Anton', Impact, sans-serif";
  roundEndSubtitle.height = M ? '24px' : '32px';
  roundEndContent.addControl(roundEndSubtitle);

  // Score line: BLUE 5 — 3 RED
  const reScoreBox = new Rectangle('reScoreBox');
  reScoreBox.width = M ? '320px' : '440px';
  reScoreBox.height = M ? '64px' : '76px';
  reScoreBox.background = 'rgba(19,19,24,0.8)';
  reScoreBox.color = PANEL_BORDER;
  reScoreBox.thickness = 1;
  reScoreBox.cornerRadius = 6;
  roundEndContent.addControl(reScoreBox);
  const reScoreRow = new StackPanel('reScoreRow');
  reScoreRow.isVertical = false;
  reScoreRow.spacing = M ? 14 : 24;
  reScoreRow.height = '100%';
  reScoreBox.addControl(reScoreRow);
  // Blue
  const reBlueWrap = new Rectangle('reBlueWrap');
  reBlueWrap.width = M ? '90px' : '120px';
  reBlueWrap.height = '100%';
  reBlueWrap.thickness = 0;
  reBlueWrap.background = '';
  reScoreRow.addControl(reBlueWrap);
  const reBlueLabel = new TextBlock('reBlueLabel', 'BLUE');
  reBlueLabel.fontSize = M ? 8 : 9;
  reBlueLabel.color = CYAN;
  reBlueLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  reBlueLabel.fontWeight = '700';
  reBlueLabel.height = '12px';
  reBlueLabel.top = M ? '10px' : '12px';
  reBlueLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  reBlueWrap.addControl(reBlueLabel);
  const roundEndBlueScore = new TextBlock('roundEndBlueScore', '0');
  roundEndBlueScore.fontSize = M ? 26 : 36;
  roundEndBlueScore.color = CYAN;
  roundEndBlueScore.fontFamily = "'Anton', Impact, sans-serif";
  roundEndBlueScore.height = M ? '36px' : '46px';
  roundEndBlueScore.top = M ? '-6px' : '-8px';
  roundEndBlueScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  reBlueWrap.addControl(roundEndBlueScore);
  // Dash
  const reDash = new TextBlock('reDash', '—');
  reDash.fontSize = M ? 14 : 20;
  reDash.color = 'rgba(255,255,255,0.3)';
  reDash.width = '20px';
  reDash.height = '100%';
  reScoreRow.addControl(reDash);
  // Red
  const reRedWrap = new Rectangle('reRedWrap');
  reRedWrap.width = M ? '90px' : '120px';
  reRedWrap.height = '100%';
  reRedWrap.thickness = 0;
  reRedWrap.background = '';
  reScoreRow.addControl(reRedWrap);
  const roundEndRedScore = new TextBlock('roundEndRedScore', '0');
  roundEndRedScore.fontSize = M ? 26 : 36;
  roundEndRedScore.color = O;
  roundEndRedScore.fontFamily = "'Anton', Impact, sans-serif";
  roundEndRedScore.height = M ? '36px' : '46px';
  roundEndRedScore.top = M ? '-6px' : '-8px';
  roundEndRedScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  reRedWrap.addControl(roundEndRedScore);
  const reRedLabel = new TextBlock('reRedLabel', 'RED');
  reRedLabel.fontSize = M ? 8 : 9;
  reRedLabel.color = O;
  reRedLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  reRedLabel.fontWeight = '700';
  reRedLabel.height = '12px';
  reRedLabel.top = M ? '10px' : '12px';
  reRedLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  reRedWrap.addControl(reRedLabel);

  // Top players panel
  const roundEndRows = new StackPanel('roundEndRows');
  roundEndRows.isVertical = true;
  roundEndRows.spacing = 4;
  roundEndRows.width = M ? '94%' : '600px';
  roundEndRows.height = M ? '180px' : '210px';
  roundEndContent.addControl(roundEndRows);

  // Footer
  const roundEndFooter = new TextBlock('roundEndFooter', 'NEW ROUND IN 5');
  roundEndFooter.fontSize = M ? 10 : 11;
  roundEndFooter.color = G;
  roundEndFooter.fontFamily = "'JetBrains Mono', Consolas, monospace";
  roundEndFooter.fontWeight = '700';
  roundEndFooter.height = '16px';
  roundEndContent.addControl(roundEndFooter);

  // ===== Streak overlay =====
  const streakRoot = new Rectangle('streakRoot');
  streakRoot.width = M ? '320px' : '500px';
  streakRoot.height = M ? '90px' : '130px';
  streakRoot.thickness = 0;
  streakRoot.background = '';
  streakRoot.alpha = 0;
  streakRoot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  streakRoot.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  streakRoot.top = M ? '160px' : '200px';
  streakRoot.isPointerBlocker = false;
  tex.addControl(streakRoot);

  const streakStack = new StackPanel('streakStack');
  streakStack.isVertical = true;
  streakStack.spacing = 4;
  streakRoot.addControl(streakStack);

  const streakLabel = new TextBlock('streakLabel', '— YOU GOT —');
  streakLabel.fontSize = M ? 9 : 10;
  streakLabel.color = G;
  streakLabel.alpha = 0.85;
  streakLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  streakLabel.fontWeight = '700';
  streakLabel.height = '14px';
  streakStack.addControl(streakLabel);

  const streakTitle = new TextBlock('streakTitle', 'DOUBLE KILL');
  streakTitle.fontSize = M ? 32 : 56;
  streakTitle.color = G;
  streakTitle.fontFamily = "'Anton', Impact, sans-serif";
  streakTitle.shadowColor = G;
  streakTitle.shadowBlur = 30;
  streakTitle.height = M ? '40px' : '64px';
  streakStack.addControl(streakTitle);

  const streakSub = new TextBlock('streakSub', '');
  streakSub.fontSize = M ? 9 : 11;
  streakSub.color = '#fff';
  streakSub.alpha = 0.85;
  streakSub.fontFamily = "'JetBrains Mono', Consolas, monospace";
  streakSub.fontWeight = '700';
  streakSub.height = '14px';
  streakStack.addControl(streakSub);

  // ===== Pause menu (ESC) =====
  // Backdrop covers the whole screen with dim
  const pauseBackdrop = new Rectangle('pauseBackdrop');
  pauseBackdrop.width = '100%';
  pauseBackdrop.height = '100%';
  pauseBackdrop.background = 'rgba(0,0,0,0.7)';
  pauseBackdrop.thickness = 0;
  pauseBackdrop.alpha = 0;
  pauseBackdrop.isVisible = false;
  pauseBackdrop.isPointerBlocker = true;
  tex.addControl(pauseBackdrop);

  // Pause root (the actual modal box)
  const pauseRoot = new Rectangle('pauseRoot');
  pauseRoot.width = M ? '88%' : '380px';
  pauseRoot.height = M ? '380px' : '420px';
  pauseRoot.background = 'rgba(15,17,21,0.96)';
  pauseRoot.color = PANEL_BORDER;
  pauseRoot.thickness = 1;
  pauseRoot.cornerRadius = 10;
  pauseRoot.shadowBlur = 80;
  pauseRoot.shadowColor = 'rgba(0,0,0,0.85)';
  pauseRoot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  pauseRoot.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  pauseBackdrop.addControl(pauseRoot);

  // Top accent stripe
  const pauseStripe = new Rectangle('pauseStripe');
  pauseStripe.width = '100%';
  pauseStripe.height = '3px';
  pauseStripe.background = G;
  pauseStripe.thickness = 0;
  pauseStripe.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  pauseRoot.addControl(pauseStripe);

  const pauseContent = new StackPanel('pauseContent');
  pauseContent.isVertical = true;
  pauseContent.spacing = 14;
  pauseContent.width = M ? '88%' : '300px';
  pauseContent.paddingTop = '32px';
  pauseContent.paddingBottom = '24px';
  pauseRoot.addControl(pauseContent);

  // "GAME PAUSED" subtitle
  const pauseSubtitle = new TextBlock('pauseSubtitle', '— GAME PAUSED —');
  pauseSubtitle.fontSize = 10;
  pauseSubtitle.color = G;
  pauseSubtitle.alpha = 0.8;
  pauseSubtitle.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pauseSubtitle.fontWeight = '700';
  pauseSubtitle.height = '14px';
  pauseContent.addControl(pauseSubtitle);

  // Big PAUSED title
  const pauseTitle = new TextBlock('pauseTitle', 'PAUSED');
  pauseTitle.fontSize = M ? 38 : 48;
  pauseTitle.color = '#fff';
  pauseTitle.fontFamily = "'Anton', Impact, sans-serif";
  pauseTitle.height = M ? '46px' : '56px';
  pauseContent.addControl(pauseTitle);

  // Spacer
  const pauseSpacer = new Rectangle('pauseSpacer');
  pauseSpacer.height = '8px';
  pauseSpacer.width = '100%';
  pauseSpacer.thickness = 0;
  pauseSpacer.background = '';
  pauseContent.addControl(pauseSpacer);

  // CONTINUE button (primary green)
  const pauseContinueBtn = makePauseButton('▶  CONTINUE', G, '#161e00', true);
  pauseContent.addControl(pauseContinueBtn);

  // SETTINGS button (outline)
  const pauseSettingsBtn = makePauseButton('SETTINGS', 'transparent', '#fff', false);
  pauseContent.addControl(pauseSettingsBtn);

  // LEAVE ROOM button (red outline)
  const pauseLeaveBtn = makePauseButton('LEAVE ROOM', 'transparent', O, false, true);
  pauseContent.addControl(pauseLeaveBtn);

  // Footer hint
  const pauseFooter = new TextBlock('pauseFooter', '[ ESC TO CLOSE ]');
  pauseFooter.fontSize = 9;
  pauseFooter.color = '#555';
  pauseFooter.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pauseFooter.fontWeight = '700';
  pauseFooter.height = '14px';
  pauseContent.addControl(pauseFooter);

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
    pauseRoot: pauseBackdrop,  // pauseBackdrop wraps everything; show/hide on it
    pauseContinueBtn, pauseSettingsBtn, pauseLeaveBtn,
    deathRoot, deathTitle, deathSubtitle, deathKilledBy,
    deathRespawnBox, deathRespawnText,
    roundEndRoot, roundEndLabel, roundEndTitle, roundEndSubtitle,
    roundEndBlueScore, roundEndRedScore, roundEndRows, roundEndFooter,
    streakRoot, streakLabel, streakTitle, streakSub,
    vignetteTop, vignetteBottom, vignetteLeft, vignetteRight,
  };
}

// Helper: build a vignette edge bar
function makeVignetteEdge(side: 'top'|'bottom'|'left'|'right'): Rectangle {
  const r = new Rectangle();
  if (side === 'top' || side === 'bottom') {
    r.width = '100%';
    r.height = '120px';
  } else {
    r.width = '120px';
    r.height = '100%';
  }
  r.background = O;
  r.thickness = 0;
  r.alpha = 0;
  r.isPointerBlocker = false;
  if (side === 'top') r.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  else if (side === 'bottom') r.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  else if (side === 'left') r.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  else r.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  return r;
}

// Helper: build a pause-menu button
function makePauseButton(label: string, bg: string, fg: string, glow: boolean = false, danger: boolean = false): Rectangle {
  const btn = new Rectangle();
  btn.width = '100%';
  btn.height = '46px';
  btn.cornerRadius = 6;
  btn.thickness = bg === 'transparent' ? 1 : 0;
  btn.color = danger ? 'rgba(255,87,26,0.5)' : 'rgba(255,255,255,0.2)';
  btn.background = bg === 'transparent' ? '' : bg;
  if (glow) {
    btn.shadowBlur = 20;
    btn.shadowColor = 'rgba(195,244,0,0.4)';
  }
  btn.isPointerBlocker = true;
  btn.hoverCursor = 'pointer';
  const txt = new TextBlock();
  txt.text = label;
  txt.fontSize = 16;
  txt.color = fg;
  txt.fontFamily = "'Anton', Impact, sans-serif";
  btn.addControl(txt);
  return btn;
}
