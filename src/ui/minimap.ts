import type { BlockInfo } from '../world/city';
import { ROAD_LINES } from '../world/nav';

export interface MinimapState {
  px: number;
  pz: number;
  heading: number;
  camYaw: number;
  marker: { x: number; z: number } | null;
  others: Array<{ x: number; z: number; color: string }>;
  cops: Array<{ x: number; z: number }>;
}

/** Circular, camera-aligned minimap drawn with Canvas 2D. */
export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private static readonly SIZE = 220;
  private static readonly CX = 110;
  private static readonly CY = 110;
  private static readonly R = 104;
  private static readonly SCALE = 0.6;

  private refreshHz = 0;
  private lastDraw = -1;
  private scratch = { dx: 0, dy: 0, d: 0 };

  constructor(
    private canvas: HTMLCanvasElement,
    private blocks: BlockInfo[]
  ) {
    canvas.width = Minimap.SIZE;
    canvas.height = Minimap.SIZE;
    this.ctx = canvas.getContext('2d')!;
  }

  /** Throttle redraws; the minimap does not need a new frame every render. */
  setRefreshHz(hz: number): void {
    this.refreshHz = hz;
  }

  private toScreen(s: MinimapState, x: number, z: number, cos: number, sin: number): { dx: number; dy: number; d: number } {
    const out = this.scratch;
    const dxw = x - s.px;
    const dzw = z - s.pz;
    out.dx = (dxw * cos - dzw * sin) * Minimap.SCALE;
    out.dy = (dxw * sin + dzw * cos) * Minimap.SCALE;
    out.d = Math.hypot(out.dx, out.dy);
    return out;
  }

  draw(s: MinimapState, time: number): void {
    if (this.refreshHz > 0 && this.lastDraw >= 0 && time - this.lastDraw < 1 / this.refreshHz - 0.0001) return;
    this.lastDraw = time;
    const c = this.ctx;
    const { CX, CY, R, SCALE } = Minimap;
    c.clearRect(0, 0, 220, 220);
    c.save();
    c.beginPath();
    c.arc(CX, CY, R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = '#14211c';
    c.fillRect(0, 0, 220, 220);

    const cos = Math.cos(s.camYaw);
    const sin = Math.sin(s.camYaw);

    // World-space drawing, rotated so camera-forward is up.
    c.save();
    c.translate(CX, CY);
    c.rotate(s.camYaw);
    c.scale(SCALE, SCALE);
    c.translate(-s.px, -s.pz);

    c.fillStyle = '#1d4d5c';
    c.fillRect(-460, -420, 323, 840);
    c.fillStyle = '#3b4c43';
    c.fillRect(-137, -160, 11, 320);

    for (const b of this.blocks) {
      c.fillStyle = b.theme === 'park' ? '#35593b' : b.theme === 'tech' ? '#28414a' : '#24332c';
      c.fillRect(b.cx - 24, b.cz - 24, 48, 48);
    }
    // landmarks: tech/dock/civic markers as faint darker blocks
    for (const b of this.blocks) {
      if (b.theme === 'tech' || b.theme === 'docks') {
        c.fillStyle = 'rgba(9,16,14,0.55)';
        c.fillRect(b.cx - 12, b.cz - 9, 24, 18);
      }
    }

    c.strokeStyle = '#c9bea6';
    c.lineWidth = 12;
    c.lineCap = 'butt';
    for (const l of ROAD_LINES) {
      c.beginPath();
      c.moveTo(l, -150);
      c.lineTo(l, 150);
      c.stroke();
      c.beginPath();
      c.moveTo(-146, l);
      c.lineTo(146, l);
      c.stroke();
    }
    c.strokeStyle = 'rgba(20,33,28,0.55)';
    c.lineWidth = 1.4;
    c.setLineDash([5, 6]);
    for (const l of ROAD_LINES) {
      c.beginPath();
      c.moveTo(l, -150);
      c.lineTo(l, 150);
      c.stroke();
      c.beginPath();
      c.moveTo(-146, l);
      c.lineTo(146, l);
      c.stroke();
    }
    c.setLineDash([]);
    c.restore();

    // Other characters
    for (const o of s.others) {
      const p = this.toScreen(s, o.x, o.z, cos, sin);
      if (p.d > R - 8) continue;
      c.beginPath();
      c.arc(CX + p.dx, CY + p.dy, 4.2, 0, Math.PI * 2);
      c.fillStyle = o.color;
      c.fill();
      c.lineWidth = 1.6;
      c.strokeStyle = '#0c1513';
      c.stroke();
    }

    // Police
    for (let i = 0; i < s.cops.length; i++) {
      const p0 = s.cops[i];
      const p = this.toScreen(s, p0.x, p0.z, cos, sin);
      if (p.d > R - 8) continue;
      const flash = Math.sin(time * 11 + i * 1.7) > 0;
      c.beginPath();
      c.arc(CX + p.dx, CY + p.dy, 4.4, 0, Math.PI * 2);
      c.fillStyle = flash ? '#ff4d4d' : '#4d7dff';
      c.fill();
      c.lineWidth = 1.4;
      c.strokeStyle = '#fff';
      c.stroke();
    }

    // Mission marker (clamped to rim if off-map)
    if (s.marker) {
      const p = this.toScreen(s, s.marker.x, s.marker.z, cos, sin);
      let dx = p.dx;
      let dy = p.dy;
      const lim = R - 16;
      if (p.d > lim) {
        dx = (dx / p.d) * lim;
        dy = (dy / p.d) * lim;
      }
      const mx = CX + dx;
      const my = CY + dy;
      const pulse = 0.5 + 0.5 * Math.sin(time * 5);
      c.beginPath();
      c.arc(mx, my, 11 + pulse * 4, 0, Math.PI * 2);
      c.strokeStyle = `rgba(255,184,77,${0.35 + pulse * 0.45})`;
      c.lineWidth = 2;
      c.stroke();
      c.save();
      c.translate(mx, my);
      c.rotate(Math.PI / 4);
      c.fillStyle = '#ffb84d';
      c.strokeStyle = '#17110a';
      c.lineWidth = 2;
      c.fillRect(-6, -6, 12, 12);
      c.strokeRect(-6, -6, 12, 12);
      c.restore();
      c.beginPath();
      c.arc(mx, my, 2.2, 0, Math.PI * 2);
      c.fillStyle = '#17110a';
      c.fill();
    }

    // Player arrow: camera-relative heading
    const hx = Math.sin(s.heading) * cos - Math.cos(s.heading) * sin;
    const hy = Math.sin(s.heading) * sin + Math.cos(s.heading) * cos;
    const ang = Math.atan2(hy, hx);
    c.save();
    c.translate(CX, CY);
    c.rotate(ang);
    c.beginPath();
    c.moveTo(12, 0);
    c.lineTo(-8, 7);
    c.lineTo(-3.5, 0);
    c.lineTo(-8, -7);
    c.closePath();
    c.fillStyle = '#fff6e4';
    c.strokeStyle = '#0c1513';
    c.lineWidth = 2.2;
    c.fill();
    c.stroke();
    c.restore();

    c.restore(); // clip

    // North marker on the rim
    const nx = CX + Math.sin(s.camYaw) * (R - 9);
    const ny = CY - Math.cos(s.camYaw) * (R - 9);
    c.beginPath();
    c.arc(nx, ny, 8.5, 0, Math.PI * 2);
    c.fillStyle = '#0c1513';
    c.fill();
    c.fillStyle = '#ffb84d';
    c.font = '700 10px Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', nx, ny + 0.5);
  }
}
