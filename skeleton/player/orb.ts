/**
 * A thinking orb on a plain canvas, from the MIT `thinking-orbs` library
 * (Libraries.dev, Jakub Antalik). Only its framework-free `thinking-orbs/engine`
 * entry is used: pure frame geometry plus a 2D-canvas painter with an ink
 * tint. Nothing from React is imported or bundled.
 *
 * Shown while the player waits: the camera starting, the warm-up learning
 * the range, and the short pause before the next question. Under reduced
 * motion it draws one still frame.
 */

import { MODE_FRAMES, paintFrame, resolvePreset, type OrbState } from "thinking-orbs/engine";

const SIZE = 64;
/** Candle amber, the one accent colour (matches --accent in styles.css). */
const AMBER = { r: 255, g: 184, b: 102 };

export class ThinkingOrbCanvas {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private state: OrbState = "breathing";
  private raf = 0;
  private running = false;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "orb";
    this.canvas.setAttribute("aria-hidden", "true");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(SIZE * dpr);
    this.canvas.height = Math.round(SIZE * dpr);
    this.ctx = this.canvas.getContext("2d");
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Show an orb in this state, or stop and clear it with `null`. */
  show(state: OrbState | null): void {
    if (state === null) {
      this.stop();
      this.ctx?.clearRect(0, 0, SIZE, SIZE);
      return;
    }
    this.state = state;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.stop();
      this.draw(0.6);
      return;
    }
    if (!this.running) {
      this.running = true;
      const loop = (): void => {
        if (!this.running) return;
        const { speed } = resolvePreset(this.state, SIZE);
        this.draw((performance.now() / 1000) * speed);
        this.raf = requestAnimationFrame(loop);
      };
      this.raf = requestAnimationFrame(loop);
    }
  }

  private stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private draw(t: number): void {
    if (!this.ctx) return;
    const { mode, opts } = resolvePreset(this.state, SIZE);
    this.ctx.clearRect(0, 0, SIZE, SIZE);
    paintFrame(this.ctx, MODE_FRAMES[mode](SIZE, t, opts), true, AMBER);
  }
}
