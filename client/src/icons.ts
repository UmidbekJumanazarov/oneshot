// Lucide icons as inline SVG strings (PascalCase names from lucide-static).
import {
  Target, User, Zap, Home, Server, Users, LayoutGrid, Folder, Gamepad2,
  Swords, Lock, Pause, LogOut, Play, Crosshair, Skull, Trophy,
  RefreshCw, Plus, ArrowRight, ArrowLeft, Heart, Shield, Flame, Settings,
  Volume2, Globe, ChevronUp, ChevronDown, Edit2,
} from 'lucide-static';

const MAP: Record<string, string> = {
  target: Target as any,
  user: User as any,
  zap: Zap as any,
  home: Home as any,
  server: Server as any,
  users: Users as any,
  edit: Edit2 as any,
  grid: LayoutGrid as any,
  folder: Folder as any,
  gamepad: Gamepad2 as any,
  swords: Swords as any,
  lock: Lock as any,
  pause: Pause as any,
  logout: LogOut as any,
  play: Play as any,
  crosshair: Crosshair as any,
  skull: Skull as any,
  trophy: Trophy as any,
  refresh: RefreshCw as any,
  plus: Plus as any,
  arrow: ArrowRight as any,
  'arrow-left': ArrowLeft as any,
  settings: Settings as any,
  heart: Heart as any,
  shield: Shield as any,
  flame: Flame as any,
  volume: Volume2 as any,
  globe: Globe as any,
  'chevron-up': ChevronUp as any,
  'chevron-down': ChevronDown as any,
};

export type IconName = keyof typeof MAP;

/**
 * Returns SVG markup for the given icon, with size + color applied.
 * Use in innerHTML directly.
 */
export function icon(name: IconName, size: number = 16, color: string = 'currentColor'): string {
  const raw = MAP[name];
  if (!raw) return '';
  return raw
    .replace(/width="\d+"/, `width="${size}"`)
    .replace(/height="\d+"/, `height="${size}"`)
    .replace(/stroke="[^"]+"/, `stroke="${color}"`);
}

/**
 * Find all elements with `data-icon="name"` and replace their innerHTML
 * with the SVG. Optional `data-icon-size` and `data-icon-color` attributes.
 */
export function fillIcons(root: ParentNode = document): void {
  const els = root.querySelectorAll<HTMLElement>('[data-icon]');
  els.forEach(el => {
    const name = el.dataset.icon as IconName;
    const size = parseInt(el.dataset.iconSize || '16');
    const color = el.dataset.iconColor || 'currentColor';
    el.innerHTML = icon(name, size, color);
    // Remove attribute so it doesn't re-fill
    el.removeAttribute('data-icon');
  });
}
