// Modern compact HUD on Babylon GUI.
// Style: minimal, clean lines, subtle backgrounds, tight spacing.

import type { Scene } from '@babylonjs/core';
import {
  AdvancedDynamicTexture, Rectangle, TextBlock, StackPanel, Control, Image,
} from '@babylonjs/gui';
import { icon } from './icons.js';
import { t } from './i18n.js';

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
  weaponNameText: TextBlock;
  weaponIcon: Image;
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
  scoreboardCloseBtn: Rectangle;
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
  // Header Avatars Containers
  redAvatarsContainer: StackPanel;
  blueAvatarsContainer: StackPanel;
}

export function buildHudGui(scene: Scene, isMobile: boolean = false): HudGuiHandles {
  const tex = AdvancedDynamicTexture.CreateFullscreenUI('hudScreen', true, scene);
  tex.idealWidth = window.innerWidth || 1280;
  tex.useSmallestIdeal = false;
  window.addEventListener('resize', () => {
    tex.idealWidth = window.innerWidth || 1280;
  });

  const M = isMobile;

  // ===== HP / Armor block (Premium Modern Design - Matched with Scoreboard) =====
  const hpWrap = new Rectangle('hpWrap');
  hpWrap.thickness = 1;
  hpWrap.color = 'rgba(255,255,255,0.06)'; // Soft transparent border
  hpWrap.background = 'rgba(18,20,30,0.5)'; // Transparent glass background matching scoreboard
  hpWrap.cornerRadius = 6;
  hpWrap.width = M ? '200px' : '280px';
  hpWrap.height = M ? '54px' : '64px';
  hpWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpWrap.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpWrap.left = M ? '12px' : '24px';
  hpWrap.top = M ? '-12px' : '-24px';
  hpWrap.shadowColor = 'rgba(0,0,0,0.4)';
  hpWrap.shadowBlur = 15;
  hpWrap.isPointerBlocker = false;
  tex.addControl(hpWrap);

  const colW = M ? 78 : 110;

  // Inner frame for HP
  const hpInnerFrame = new Rectangle('hpInnerFrame');
  hpInnerFrame.width = M ? '85px' : '120px';
  hpInnerFrame.height = '80%';
  hpInnerFrame.thickness = 1;
  hpInnerFrame.color = 'rgba(255,255,255,0.08)';
  hpInnerFrame.background = 'rgba(10,12,16,0.8)'; // Semi-transparent dark frame for HP
  hpInnerFrame.cornerRadius = 4;
  hpInnerFrame.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpInnerFrame.left = M ? '8px' : '12px';
  hpWrap.addControl(hpInnerFrame);

  // ---- HP column (left half) ----
  const hpHeart = new Image('hpHeart',
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon('heart', 18, '#ff8e53'))}`);
  hpHeart.width = M ? '16px' : '20px';
  hpHeart.height = M ? '16px' : '20px';
  hpHeart.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpHeart.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  hpHeart.left = M ? '8px' : '12px';
  hpHeart.stretch = Image.STRETCH_UNIFORM;
  hpInnerFrame.addControl(hpHeart);

  // Big HP number
  const hpText = new TextBlock('hpText', '100');
  hpText.fontFamily = "'Anton', sans-serif";
  hpText.fontSize = M ? 24 : 32;
  hpText.color = '#ff8e53';
  hpText.shadowColor = 'rgba(0,0,0,0.8)';
  hpText.shadowBlur = 4;
  hpText.height = '100%';
  hpText.width = `${colW - (M ? 28 : 42)}px`;
  hpText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  hpText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpText.left = M ? '30px' : '40px';
  hpInnerFrame.addControl(hpText);

  // Subtle accent bar UNDER the HP number
  const hpBarFill = new Rectangle('hpFill');
  hpBarFill.width = M ? '40px' : '60px';
  hpBarFill.height = '2px';
  hpBarFill.background = '#ff8e53';
  hpBarFill.thickness = 0;
  hpBarFill.cornerRadius = 1;
  hpBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  hpBarFill.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  hpBarFill.left = M ? '30px' : '40px';
  hpBarFill.top = '-6px';
  hpInnerFrame.addControl(hpBarFill);

  // Inner frame for Armor
  const armorInnerFrame = new Rectangle('armorInnerFrame');
  armorInnerFrame.width = M ? '85px' : '120px';
  armorInnerFrame.height = '80%';
  armorInnerFrame.thickness = 1;
  armorInnerFrame.color = 'rgba(255,255,255,0.08)';
  armorInnerFrame.background = 'rgba(10,12,16,0.8)'; // Semi-transparent dark frame for Armor
  armorInnerFrame.cornerRadius = 4;
  armorInnerFrame.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  armorInnerFrame.left = M ? '-8px' : '-12px';
  hpWrap.addControl(armorInnerFrame);

  // ---- Armor column (right half) ----
  const arShield = new Image('arShield',
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon('shield', 18, '#4fc3f7'))}`);
  arShield.width = M ? '16px' : '20px';
  arShield.height = M ? '16px' : '20px';
  arShield.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  arShield.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  arShield.left = M ? '8px' : '12px';
  arShield.stretch = Image.STRETCH_UNIFORM;
  armorInnerFrame.addControl(arShield);

  // Big shield number
  const armorText = new TextBlock('armorText', '100');
  armorText.fontFamily = "'Anton', sans-serif";
  armorText.fontSize = M ? 24 : 32;
  armorText.color = '#4fc3f7';
  armorText.shadowColor = 'rgba(0,0,0,0.8)';
  armorText.shadowBlur = 4;
  armorText.height = '100%';
  armorText.width = `${colW - (M ? 28 : 42)}px`;
  armorText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  armorText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorText.left = M ? '30px' : '40px';
  armorInnerFrame.addControl(armorText);

  // Accent bar under armor number
  const armorBarFill = new Rectangle('armorFill');
  armorBarFill.width = M ? '40px' : '60px';
  armorBarFill.height = '2px';
  armorBarFill.background = '#4fc3f7';
  armorBarFill.thickness = 0;
  armorBarFill.cornerRadius = 1;
  armorBarFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  armorBarFill.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  armorBarFill.left = M ? '30px' : '40px';
  armorBarFill.top = '-6px';
  armorInnerFrame.addControl(armorBarFill);

  // ===== Ammo block (Premium Modern Design - Matched with Scoreboard) =====
  const ammoWrap = new Rectangle('ammoWrap');
  ammoWrap.thickness = 1;
  ammoWrap.color = 'rgba(255,255,255,0.06)'; // Soft transparent border
  ammoWrap.background = 'rgba(18,20,30,0.5)'; // Transparent glass background matching scoreboard
  ammoWrap.cornerRadius = 6;
  ammoWrap.width = M ? '170px' : '230px';
  ammoWrap.height = M ? '54px' : '64px';
  ammoWrap.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoWrap.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  ammoWrap.left = M ? '-12px' : '-24px';
  ammoWrap.top = M ? '-12px' : '-24px';
  ammoWrap.shadowColor = 'rgba(0,0,0,0.4)';
  ammoWrap.shadowBlur = 15;
  ammoWrap.isPointerBlocker = false;
  tex.addControl(ammoWrap);

  // Inner frame for weapon information
  const weaponInnerFrame = new Rectangle('weaponInnerFrame');
  weaponInnerFrame.width = M ? '90px' : '130px';
  weaponInnerFrame.height = '80%';
  weaponInnerFrame.thickness = 1;
  weaponInnerFrame.color = 'rgba(255,255,255,0.08)';
  weaponInnerFrame.background = 'rgba(10,12,16,0.8)'; // Dark semi-transparent inner frame
  weaponInnerFrame.cornerRadius = 4;
  weaponInnerFrame.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponInnerFrame.left = M ? '8px' : '12px';
  ammoWrap.addControl(weaponInnerFrame);

  // Weapon name (top, small, on the left)
  const weaponNameText = new TextBlock('weaponName', 'AK-47');
  weaponNameText.fontSize = M ? 9 : 11;
  weaponNameText.color = '#ff8e53';
  weaponNameText.height = '14px';
  weaponNameText.width = M ? '70px' : '90px';
  weaponNameText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  weaponNameText.fontWeight = '700';
  weaponNameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponNameText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponNameText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  weaponNameText.left = M ? '28px' : '36px';
  weaponNameText.top = M ? '6px' : '8px';
  weaponInnerFrame.addControl(weaponNameText);

  // Weapon icon
  const iconSvg = icon('crosshair', 16, '#ff8e53');
  const weaponIcon = new Image('weaponIcon', `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg)}`);
  weaponIcon.width = M ? '14px' : '18px';
  weaponIcon.height = M ? '14px' : '18px';
  weaponIcon.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  weaponIcon.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  weaponIcon.left = M ? '8px' : '10px';
  weaponIcon.top = M ? '6px' : '8px';
  weaponIcon.stretch = Image.STRETCH_UNIFORM;
  weaponInnerFrame.addControl(weaponIcon);

  // Inner frame for ammo counter
  const ammoInnerFrame = new Rectangle('ammoInnerFrame');
  ammoInnerFrame.width = M ? '55px' : '64px';
  ammoInnerFrame.height = '80%';
  ammoInnerFrame.thickness = 1;
  ammoInnerFrame.color = 'rgba(255,255,255,0.08)';
  ammoInnerFrame.background = 'rgba(10,12,16,0.8)'; // Dark semi-transparent inner frame for numbers
  ammoInnerFrame.cornerRadius = 4;
  ammoInnerFrame.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  ammoInnerFrame.left = M ? '-8px' : '-12px';
  ammoWrap.addControl(ammoInnerFrame);

  // Big ammo number (right)
  const ammoText = new TextBlock('ammoText', '30');
  ammoText.fontFamily = "'Anton', sans-serif";
  ammoText.fontSize = M ? 26 : 34;
  ammoText.color = '#fff';
  ammoText.height = '100%';
  ammoText.width = '100%';
  ammoText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  ammoText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  ammoText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  ammoInnerFrame.addControl(ammoText);

  // Ammo tick bar - removed from new compact design
  const ammoTicks: Rectangle[] = [];

  // ===== PING / FPS combined tag (Premium Theme Matched) =====
  const pingTag = new Rectangle('pingTag');
  pingTag.width = '78px';
  pingTag.height = '26px';
  pingTag.background = 'rgba(18,20,30,0.92)';
  pingTag.color = 'rgba(255,255,255,0.06)';
  pingTag.thickness = 1;
  pingTag.cornerRadius = 5;
  pingTag.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingTag.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  pingTag.left = '16px';
  pingTag.top = '16px';
  pingTag.isVisible = !M;
  pingTag.isPointerBlocker = false;
  tex.addControl(pingTag);

  const pingDot = new Rectangle('pingDot');
  pingDot.width = '6px';
  pingDot.height = '6px';
  pingDot.cornerRadius = 3;
  pingDot.background = '#4fc3f7'; // CT style light blue
  pingDot.thickness = 0;
  pingDot.left = '8px';
  pingDot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  pingTag.addControl(pingDot);

  const pingText = new TextBlock('pingText', '0 ms');
  pingText.fontSize = 11;
  pingText.color = '#fff';
  pingText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  pingText.fontWeight = '700';
  pingText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  pingText.left = '-8px';
  pingText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  pingTag.addControl(pingText);

  const fpsTag = new Rectangle('fpsTag');
  fpsTag.width = '78px';
  fpsTag.height = '26px';
  fpsTag.background = 'rgba(18,20,30,0.92)';
  fpsTag.color = 'rgba(255,255,255,0.06)';
  fpsTag.thickness = 1;
  fpsTag.cornerRadius = 5;
  fpsTag.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsTag.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  fpsTag.left = '100px';
  fpsTag.top = '16px';
  fpsTag.isVisible = !M;
  fpsTag.isPointerBlocker = false;
  tex.addControl(fpsTag);

  const fpsLabel = new TextBlock('fpsLabel', 'FPS');
  fpsLabel.fontSize = 9;
  fpsLabel.color = '#ff8e53'; // Terrorist style orange
  fpsLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsLabel.fontWeight = '700';
  fpsLabel.width = '24px';
  fpsLabel.left = '8px';
  fpsLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  fpsTag.addControl(fpsLabel);

  const fpsText = new TextBlock('fpsText', '0');
  fpsText.fontSize = 11;
  fpsText.color = '#fff';
  fpsText.fontFamily = "'JetBrains Mono', Consolas, monospace";
  fpsText.fontWeight = '700';
  fpsText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsText.left = '-8px';
  fpsText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  fpsTag.addControl(fpsText);

  // ===== Top-center Standoff 2 Header (Score, Timer, Avatars) =====
  // Entire header bar wrapped in a transparent glassmorphism outer container
  const scoreBar = new Rectangle('scoreBar');
  scoreBar.width = M ? '320px' : '580px';
  scoreBar.height = M ? '42px' : '68px';
  scoreBar.thickness = 1;
  scoreBar.color = 'rgba(255, 255, 255, 0.05)';
  scoreBar.background = 'rgba(18, 20, 30, 0.5)'; // Transparent glass background
  scoreBar.cornerRadius = 6;
  scoreBar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreBar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  scoreBar.top = M ? '6px' : '16px';
  scoreBar.shadowColor = 'rgba(0,0,0,0.4)';
  scoreBar.shadowBlur = 15;
  scoreBar.isPointerBlocker = false;
  tex.addControl(scoreBar);

  // 1. TERRORISTS (RED) SIDE (LEFT)
  const redAvatarArea = new Rectangle('redAvatarArea');
  redAvatarArea.width = M ? '100px' : '190px';
  redAvatarArea.height = '100%';
  redAvatarArea.thickness = 0;
  redAvatarArea.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  redAvatarArea.background = '';
  scoreBar.addControl(redAvatarArea);

  // Red Team Avatars (Placeholder boxes side-by-side)
  const redAvatarsContainer = new StackPanel('redAvatarsContainer');
  redAvatarsContainer.isVertical = false;
  redAvatarsContainer.spacing = M ? 3 : 5;
  redAvatarsContainer.width = '90%';
  redAvatarsContainer.height = M ? '28px' : '42px';
  redAvatarsContainer.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  redAvatarArea.addControl(redAvatarsContainer);

  const totalAvatarBoxes = 4;
  const avatarBoxSize = M ? '24px' : '40px';
  for (let i = 0; i < totalAvatarBoxes; i++) {
    const box = new Rectangle(`redBox_${i}`);
    box.width = avatarBoxSize;
    box.height = avatarBoxSize;
    box.background = 'rgba(20, 20, 25, 0.85)';
    box.color = 'rgba(255, 255, 255, 0.12)';
    box.thickness = 1;
    box.cornerRadius = 4;
    // Highlight first one as dynamic avatar demo
    if (i === 1) {
      const avatarImg = new Image(`redAv_${i}`, `https://api.dicebear.com/7.x/identicon/svg?seed=terrorist_${i}`);
      avatarImg.stretch = Image.STRETCH_UNIFORM;
      box.addControl(avatarImg);
      // Small red bottom underline indicator
      const und = new Rectangle(`redUnd_${i}`);
      und.width = '100%';
      und.height = M ? '1.5px' : '2px';
      und.background = '#ff8e53';
      und.thickness = 0;
      und.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
      box.addControl(und);
    }
    redAvatarsContainer.addControl(box);
  }

  // 2. CENTRAL PILLAR (Timer & Scores side-by-side with frames)
  const centerPillar = new Rectangle('centerPillar');
  centerPillar.width = M ? '100px' : '150px';
  centerPillar.height = '100%';
  centerPillar.thickness = 1;
  centerPillar.color = 'rgba(255, 255, 255, 0.08)';
  centerPillar.background = 'rgba(10, 12, 16, 0.8)'; // Dark semi-transparent frame
  centerPillar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreBar.addControl(centerPillar);

  // Time Countdown (Top Center inside the frame)
  const totalScoreText = new TextBlock('totalScoreText', '00:34');
  totalScoreText.fontSize = M ? 13 : 22;
  totalScoreText.color = '#fff';
  totalScoreText.fontFamily = "'Outfit', sans-serif";
  totalScoreText.fontWeight = '700';
  totalScoreText.height = M ? '16px' : '26px';
  totalScoreText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  totalScoreText.top = M ? '2px' : '6px';
  centerPillar.addControl(totalScoreText);

  // Split Scores container (Bottom Center inside the frame)
  const scoresRow = new StackPanel('scoresRow');
  scoresRow.isVertical = false;
  scoresRow.spacing = M ? 6 : 10;
  scoresRow.height = M ? '20px' : '28px';
  scoresRow.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  scoresRow.top = M ? '-2px' : '-6px';
  centerPillar.addControl(scoresRow);

  // Left red score (Terrorists)
  const redScoreText = new TextBlock('redScoreText', '0');
  redScoreText.fontSize = M ? 16 : 26;
  redScoreText.color = '#ff8e53';
  redScoreText.fontFamily = "'Anton', sans-serif";
  redScoreText.fontWeight = '900';
  redScoreText.width = M ? '20px' : '36px';
  scoresRow.addControl(redScoreText);

  // Divider line
  const scoreDivider = new TextBlock('scoreDivider', '|');
  scoreDivider.fontSize = M ? 11 : 16;
  scoreDivider.color = 'rgba(255, 255, 255, 0.15)';
  scoreDivider.width = '10px';
  scoresRow.addControl(scoreDivider);

  // Right blue score (Counter-Terrorists)
  const blueScoreText = new TextBlock('blueScoreText', '0');
  blueScoreText.fontSize = M ? 16 : 26;
  blueScoreText.color = '#4fc3f7';
  blueScoreText.fontFamily = "'Anton', sans-serif";
  blueScoreText.fontWeight = '900';
  blueScoreText.width = M ? '20px' : '36px';
  scoresRow.addControl(blueScoreText);

  // 3. COUNTER-TERRORISTS (BLUE) SIDE (RIGHT)
  const blueAvatarArea = new Rectangle('blueAvatarArea');
  blueAvatarArea.width = M ? '100px' : '190px';
  blueAvatarArea.height = '100%';
  blueAvatarArea.thickness = 0;
  blueAvatarArea.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  blueAvatarArea.background = '';
  scoreBar.addControl(blueAvatarArea);

  // Blue Team Avatars (Placeholder boxes side-by-side)
  const blueAvatarsContainer = new StackPanel('blueAvatarsContainer');
  blueAvatarsContainer.isVertical = false;
  blueAvatarsContainer.spacing = M ? 3 : 5;
  blueAvatarsContainer.width = '90%';
  blueAvatarsContainer.height = M ? '28px' : '42px';
  blueAvatarsContainer.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  blueAvatarArea.addControl(blueAvatarsContainer);

  for (let i = 0; i < totalAvatarBoxes; i++) {
    const box = new Rectangle(`blueBox_${i}`);
    box.width = avatarBoxSize;
    box.height = avatarBoxSize;
    box.background = 'rgba(20, 20, 25, 0.85)';
    box.color = 'rgba(255, 255, 255, 0.12)';
    box.thickness = 1;
    box.cornerRadius = 4;
    // Highlight two as dynamic avatar demo
    if (i === 1 || i === 2) {
      const avatarImg = new Image(`blueAv_${i}`, `https://api.dicebear.com/7.x/identicon/svg?seed=ct_${i}`);
      avatarImg.stretch = Image.STRETCH_UNIFORM;
      box.addControl(avatarImg);
      // Small blue bottom underline indicator
      const und = new Rectangle(`blueUnd_${i}`);
      und.width = '100%';
      und.height = M ? '1.5px' : '2px';
      und.background = '#4fc3f7';
      und.thickness = 0;
      und.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
      box.addControl(und);
    }
    blueAvatarsContainer.addControl(box);
  }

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

  // ===== Scoreboard (Tab) — CS2 style =====
  const scoreboardRoot = new Rectangle('scoreboardRoot');
  scoreboardRoot.width = M ? '100%' : '700px';
  scoreboardRoot.height = M ? '100%' : '480px';
  scoreboardRoot.background = 'rgba(8,10,14,0.97)';
  scoreboardRoot.color = PANEL_BORDER;
  scoreboardRoot.thickness = M ? 0 : 1;
  scoreboardRoot.cornerRadius = M ? 0 : 8;
  scoreboardRoot.shadowBlur = M ? 0 : 60;
  scoreboardRoot.shadowColor = 'rgba(0,0,0,0.8)';
  scoreboardRoot.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  scoreboardRoot.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
  scoreboardRoot.alpha = 0;
  scoreboardRoot.isVisible = false;
  scoreboardRoot.isPointerBlocker = true;
  scoreboardRoot.zIndex = 100;
  // (addControl deferred to end)

  const scoreboardContent = new StackPanel('scoreboardContent');
  scoreboardContent.isVertical = true;
  scoreboardContent.spacing = 0;
  scoreboardContent.width = '100%';
  scoreboardContent.paddingTop = M ? '8px' : '14px';
  scoreboardContent.paddingBottom = M ? '8px' : '14px';
  scoreboardRoot.addControl(scoreboardContent);

  // Close button (bottom-center)
  const sbCloseBtn = new Rectangle('sbCloseBtn');
  sbCloseBtn.width = '80px';
  sbCloseBtn.height = '32px';
  sbCloseBtn.background = 'rgba(255,87,26,0.15)';
  sbCloseBtn.color = 'rgba(255,87,26,0.6)';
  sbCloseBtn.thickness = 1;
  sbCloseBtn.cornerRadius = 4;
  sbCloseBtn.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  sbCloseBtn.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
  sbCloseBtn.top = '-12px';
  sbCloseBtn.isPointerBlocker = true;
  sbCloseBtn.hoverCursor = 'pointer';
  scoreboardRoot.addControl(sbCloseBtn);
  const sbCloseTxt = new TextBlock('sbCloseTxt', 'CLOSE');
  sbCloseTxt.fontSize = 11;
  sbCloseTxt.color = O;
  sbCloseTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
  sbCloseTxt.fontWeight = '700';
  sbCloseBtn.addControl(sbCloseTxt);

  // --- Top bar: BLUE score | SCOREBOARD | RED score ---
  const sbTopBar = new Rectangle('sbTopBar');
  sbTopBar.width = '100%';
  sbTopBar.height = M ? '44px' : '52px';
  sbTopBar.thickness = 0;
  sbTopBar.background = '';
  scoreboardContent.addControl(sbTopBar);

  const scoreboardBlueScore = new TextBlock('scoreboardBlueScore', '0');
  scoreboardBlueScore.fontSize = M ? 28 : 36;
  scoreboardBlueScore.color = CYAN;
  scoreboardBlueScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardBlueScore.width = '80px';
  scoreboardBlueScore.height = '100%';
  scoreboardBlueScore.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  scoreboardBlueScore.left = M ? '16px' : '24px';
  sbTopBar.addControl(scoreboardBlueScore);

  const scoreboardTitle = new TextBlock('scoreboardTitle', t('scoreboard'));
  scoreboardTitle.fontSize = M ? 11 : 13;
  scoreboardTitle.color = '#666';
  scoreboardTitle.fontFamily = "'JetBrains Mono', Consolas, monospace";
  scoreboardTitle.fontWeight = '700';
  scoreboardTitle.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
  sbTopBar.addControl(scoreboardTitle);

  const scoreboardRedScore = new TextBlock('scoreboardRedScore', '0');
  scoreboardRedScore.fontSize = M ? 28 : 36;
  scoreboardRedScore.color = O;
  scoreboardRedScore.fontFamily = "'Anton', Impact, sans-serif";
  scoreboardRedScore.width = '80px';
  scoreboardRedScore.height = '100%';
  scoreboardRedScore.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  scoreboardRedScore.left = M ? '-16px' : '-24px';
  scoreboardRedScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
  sbTopBar.addControl(scoreboardRedScore);

  // --- Blue team ---
  const blueHdr = new Rectangle('blueHdr');
  blueHdr.width = '100%'; blueHdr.height = M ? '22px' : '26px';
  blueHdr.background = 'rgba(0,188,212,0.10)'; blueHdr.thickness = 0;
  scoreboardContent.addControl(blueHdr);
  const blueHdrTxt = new TextBlock('blueHdrTxt', 'BLUE TEAM');
  blueHdrTxt.fontSize = M ? 9 : 10; blueHdrTxt.color = CYAN;
  blueHdrTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
  blueHdrTxt.fontWeight = '700'; blueHdrTxt.left = M ? '12px' : '20px';
  blueHdrTxt.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  blueHdr.addControl(blueHdrTxt);

  const scoreboardBlueRows = new StackPanel('blueRows');
  scoreboardBlueRows.isVertical = true; scoreboardBlueRows.spacing = 0;
  scoreboardBlueRows.width = '100%'; scoreboardBlueRows.height = M ? '35%' : '170px';
  scoreboardContent.addControl(scoreboardBlueRows);

  // --- Red team ---
  const redHdr = new Rectangle('redHdr');
  redHdr.width = '100%'; redHdr.height = M ? '22px' : '26px';
  redHdr.background = 'rgba(255,87,26,0.10)'; redHdr.thickness = 0;
  scoreboardContent.addControl(redHdr);
  const redHdrTxt = new TextBlock('redHdrTxt', 'RED TEAM');
  redHdrTxt.fontSize = M ? 9 : 10; redHdrTxt.color = O;
  redHdrTxt.fontFamily = "'JetBrains Mono', Consolas, monospace";
  redHdrTxt.fontWeight = '700'; redHdrTxt.left = M ? '12px' : '20px';
  redHdrTxt.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  redHdr.addControl(redHdrTxt);

  const scoreboardRedRows = new StackPanel('redRows');
  scoreboardRedRows.isVertical = true; scoreboardRedRows.spacing = 0;
  scoreboardRedRows.width = '100%'; scoreboardRedRows.height = M ? '35%' : '170px';
  scoreboardContent.addControl(scoreboardRedRows);

  // Damage vignette removed from GUI - kept as DOM in hud.ts because
  // Babylon GUI Rectangle is solid color and can't render gradient/inset shadow.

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

  // ===== Streak overlay (disabled - kept for interface compat) =====
  const streakRoot = new Rectangle('streakRoot');
  streakRoot.width = '1px';
  streakRoot.height = '1px';
  streakRoot.thickness = 0;
  streakRoot.alpha = 0;
  streakRoot.isVisible = false;
  tex.addControl(streakRoot);

  const streakStack = new StackPanel('streakStack');
  streakRoot.addControl(streakStack);

  const streakLabel = new TextBlock('streakLabel', '');
  streakLabel.fontSize = M ? 9 : 10;
  streakLabel.color = G;
  streakLabel.alpha = 0.85;
  streakLabel.fontFamily = "'JetBrains Mono', Consolas, monospace";
  streakLabel.fontWeight = '700';
  streakLabel.height = '14px';
  streakStack.addControl(streakLabel);

  const streakTitle = new TextBlock('streakTitle', '');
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

  // Scoreboard added LAST so it renders on top of pause/death/everything
  tex.addControl(scoreboardRoot);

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
  const pauseContinueBtn = makePauseButton(`▶  ${t('continue')}`, G, '#161e00', true);
  pauseContent.addControl(pauseContinueBtn);

  // SETTINGS button (outline)
  const pauseSettingsBtn = makePauseButton(t('settings'), 'transparent', '#fff', false);
  pauseContent.addControl(pauseSettingsBtn);

  // LEAVE ROOM button (red outline)
  const pauseLeaveBtn = makePauseButton(t('leaveRoom'), 'transparent', O, false, true);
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
    ammoText, weaponNameText, weaponIcon, ammoTicks, ammoWrap,
    pingText, fpsText,
    blueScoreText, redScoreText, totalScoreText, scoreBar,
    hitMarker, dmgIndicator,
    crosshair, reloadRingTicks, reloadRing,
    killFeedPanel,
    scoreboardRoot, scoreboardContent, scoreboardTitle,
    scoreboardBlueScore, scoreboardRedScore,
    scoreboardBlueRows, scoreboardRedRows,
    scoreboardCloseBtn: sbCloseBtn,
    pauseRoot: pauseBackdrop,  // pauseBackdrop wraps everything; show/hide on it
    pauseContinueBtn, pauseSettingsBtn, pauseLeaveBtn,
    deathRoot, deathTitle, deathSubtitle, deathKilledBy,
    deathRespawnBox, deathRespawnText,
    roundEndRoot, roundEndLabel, roundEndTitle, roundEndSubtitle,
    roundEndBlueScore, roundEndRedScore, roundEndRows, roundEndFooter,
    streakRoot, streakLabel, streakTitle, streakSub,
    redAvatarsContainer, blueAvatarsContainer
  };
}

// (vignette helper removed - using DOM box-shadow inset for smooth gradient)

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
