// Force-apply viewport, block pinch/zoom/context-menu/select on phones.
// Inputs/textareas remain editable + selectable.
const VIEWPORT = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, shrink-to-fit=no, viewport-fit=cover';

function applyViewport() {
  let meta = document.querySelector('meta[name=viewport]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'viewport');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', VIEWPORT);
}

applyViewport();
window.addEventListener('resize', applyViewport);
window.addEventListener('orientationchange', applyViewport);

// Block iOS Safari pinch-zoom (it ignores user-scalable=no since iOS 10)
document.addEventListener('gesturestart', (e) => { e.preventDefault(); }, { passive: false });
document.addEventListener('gesturechange', (e) => { e.preventDefault(); }, { passive: false });
document.addEventListener('gestureend', (e) => { e.preventDefault(); }, { passive: false });

// Double-tap zoom block (iOS / Android)
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTouchEnd < 300) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });

// Block right-click / long-press context menu (except on inputs)
document.addEventListener('contextmenu', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  e.preventDefault();
});

// Block text selection start (except on inputs)
document.addEventListener('selectstart', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  e.preventDefault();
});

// Block copy / cut (except from inputs)
(['copy', 'cut'] as const).forEach((evt) => {
  document.addEventListener(evt, (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    e.preventDefault();
  });
});

// Touch / mobile detection for CSS class
const isTouch = ('ontouchstart' in window) ||
  (navigator.maxTouchPoints > 0) ||
  /Android|webOS|iPhone|iPad|iPod/i.test(navigator.userAgent);
if (isTouch) {
  document.documentElement.classList.add('is-mobile');
}

// Clear the old persistent landscape-accepted flag
try {
  localStorage.removeItem('__landscape_accepted');
} catch {}
