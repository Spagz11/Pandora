import type { View } from './view';

interface Ptr {
  x: number;
  y: number;
  sx: number;
  sy: number;
  t: number;
}

export interface InputHandlers {
  tap(sx: number, sy: number): void;
  doubleTap(sx: number, sy: number): void;
  longPress(sx: number, sy: number): void;
  paint(sx: number, sy: number, first: boolean): void;
  userMoved(): void;
}

/** Touch-first camera control: drag to pan (with momentum), pinch to zoom, tap / double-tap / long-press. */
export class Input {
  mode: 'pan' | 'paint' = 'pan';
  private ptrs = new Map<number, Ptr>();
  private moved = false;
  private multi = false;
  private pressTimer = 0;
  private longFired = false;
  private lastTap = { t: 0, x: 0, y: 0 };
  private vel = { x: 0, y: 0 };
  private lastMoveT = 0;
  private painting = false;

  constructor(private el: HTMLElement, private view: View, private h: InputHandlers) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('pointerleave', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down = (e: PointerEvent) => {
    this.el.setPointerCapture?.(e.pointerId);
    const p = this.local(e);
    this.ptrs.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, t: performance.now() });
    this.vel.x = this.vel.y = 0;
    if (this.ptrs.size === 1) {
      this.moved = false;
      this.multi = false;
      this.longFired = false;
      clearTimeout(this.pressTimer);
      this.pressTimer = window.setTimeout(() => {
        if (!this.moved && !this.multi && this.ptrs.size === 1 && this.mode === 'pan') {
          this.longFired = true;
          this.h.longPress(p.x, p.y);
        }
      }, 550);
      if (this.mode === 'paint') {
        this.painting = true;
        this.h.paint(p.x, p.y, true);
      }
    } else {
      this.multi = true;
      this.painting = false;
      clearTimeout(this.pressTimer);
    }
  };

  private move = (e: PointerEvent) => {
    const ptr = this.ptrs.get(e.pointerId);
    if (!ptr) return;
    const p = this.local(e);
    const cam = this.view.cam;
    if (this.ptrs.size === 1) {
      const dx = p.x - ptr.x;
      const dy = p.y - ptr.y;
      if (Math.hypot(p.x - ptr.sx, p.y - ptr.sy) > 9) {
        if (!this.moved) clearTimeout(this.pressTimer);
        this.moved = true;
      }
      if (this.painting) {
        this.h.paint(p.x, p.y, false);
      } else if (this.moved && !this.multi) {
        cam.x -= dx / cam.zoom;
        cam.y -= dy / cam.zoom;
        const now = performance.now();
        const dtm = Math.max(1, now - this.lastMoveT);
        this.lastMoveT = now;
        this.vel.x = (this.vel.x * 0.5 + (-dx / cam.zoom / dtm) * 1000 * 0.5);
        this.vel.y = (this.vel.y * 0.5 + (-dy / cam.zoom / dtm) * 1000 * 0.5);
        this.h.userMoved();
      }
      ptr.x = p.x;
      ptr.y = p.y;
    } else if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      const prevMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const prevDist = Math.hypot(a.x - b.x, a.y - b.y);
      ptr.x = p.x;
      ptr.y = p.y;
      const [a2, b2] = [...this.ptrs.values()];
      const mid = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
      const dist = Math.hypot(a2.x - b2.x, a2.y - b2.y);
      const wp = this.view.screenToWorld(prevMid.x, prevMid.y);
      if (prevDist > 10) cam.zoom *= dist / prevDist;
      cam.zoom = Math.max(0.18, Math.min(2.6, cam.zoom));
      const s = this.view.app.screen;
      cam.x = wp.x - (mid.x - s.width / 2) / cam.zoom;
      cam.y = wp.y - (mid.y - s.height / 2) / cam.zoom;
      this.moved = true;
      this.h.userMoved();
    }
  };

  private up = (e: PointerEvent) => {
    const ptr = this.ptrs.get(e.pointerId);
    if (!ptr) return;
    this.ptrs.delete(e.pointerId);
    clearTimeout(this.pressTimer);
    if (this.ptrs.size === 0) {
      this.painting = false;
      const quick = performance.now() - ptr.t < 350;
      if (!this.moved && !this.multi && !this.longFired && quick && e.type === 'pointerup' && this.mode === 'pan') {
        const now = performance.now();
        if (now - this.lastTap.t < 300 && Math.hypot(ptr.x - this.lastTap.x, ptr.y - this.lastTap.y) < 30) {
          this.h.doubleTap(ptr.x, ptr.y);
          this.lastTap.t = 0;
        } else {
          this.h.tap(ptr.x, ptr.y);
          this.lastTap = { t: now, x: ptr.x, y: ptr.y };
        }
      }
      if (performance.now() - this.lastMoveT > 80) this.vel.x = this.vel.y = 0;
    }
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.local(e);
    const cam = this.view.cam;
    const wp = this.view.screenToWorld(p.x, p.y);
    cam.zoom = Math.max(0.18, Math.min(2.6, cam.zoom * Math.exp(-e.deltaY * 0.0015)));
    const s = this.view.app.screen;
    cam.x = wp.x - (p.x - s.width / 2) / cam.zoom;
    cam.y = wp.y - (p.y - s.height / 2) / cam.zoom;
    this.h.userMoved();
  };

  /** Pan momentum after a flick. */
  update(dt: number): void {
    if (this.ptrs.size > 0) return;
    const sp = Math.hypot(this.vel.x, this.vel.y);
    if (sp < 5) return;
    this.view.cam.x += this.vel.x * dt;
    this.view.cam.y += this.vel.y * dt;
    const decay = Math.exp(-dt * 5);
    this.vel.x *= decay;
    this.vel.y *= decay;
  }
}
