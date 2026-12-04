/**
 * BoardView: the DOM for the spirit board. It only draws. Positions come in
 * as normalized board points (derived from head angles in degrees); the
 * pixel math here is a rendering detail. All text is real text.
 */

import type { BoardPoint } from "../src/runtime/layout.js";

export type Mood = "calm" | "happy" | "oops" | "slow";

export interface ViewAssets {
  readonly board: string;
  readonly planchette: string;
  readonly cover: string;
  readonly ghost: Readonly<Record<Mood, string>>;
}

export interface AnswerSpec {
  readonly id: string;
  readonly text: string;
  readonly point: BoardPoint;
  /** Small cue above the text, e.g. "turn left". */
  readonly cue?: string;
}

export type AnswerState = "active" | "right" | "wrong" | null;

/** How far a normalized point of 1 reaches, as a fraction of the half-stage. */
const REACH = 0.66;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class BoardView {
  onPause: () => void = () => undefined;
  onLeave: () => void = () => undefined;
  onAnswerClick: (id: string) => void = () => undefined;

  private readonly app: HTMLElement;
  private readonly kicker: HTMLElement;
  private readonly qText: HTMLElement;
  private readonly qSub: HTMLElement;
  private readonly stepBar: HTMLElement;
  private readonly stepFill: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly planchette: HTMLElement;
  private readonly ringFill: SVGCircleElement;
  private readonly ghostImg: HTMLImageElement;
  private readonly bubble: HTMLElement;
  private readonly repsEl: HTMLElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly overlay: HTMLElement;
  private readonly overlayBody: HTMLElement;
  private answers = new Map<string, { spec: AnswerSpec; node: HTMLButtonElement }>();
  private planchettePx = { x: 0, y: 0 };
  private lastPoint: BoardPoint = { x: 0, y: 0 };

  constructor(
    root: HTMLElement,
    private readonly assets: ViewAssets,
    variant: string,
  ) {
    root.innerHTML = "";
    this.app = el("div", "app");
    this.app.dataset["variant"] = variant;
    this.app.style.setProperty("--board-url", `url("${assets.board}")`);
    this.app.style.setProperty("--cover-url", `url("${assets.cover}")`);

    for (const c of ["bg", "vignette", "candle-glow", "fog", "fog b"]) this.app.append(el("div", c));
    for (const side of ["left", "right"]) {
      const candle = el("div", `candle ${side}`);
      candle.append(el("i", "flame"));
      this.app.append(candle);
    }

    // Question
    const q = el("section", "question");
    q.setAttribute("aria-live", "polite");
    const card = el("div", "question-card");
    this.kicker = el("p", "q-kicker");
    this.qText = el("h2", "q-text");
    this.qSub = el("p", "q-sub");
    this.stepBar = el("div", "step-bar");
    this.stepFill = el("i");
    this.stepBar.append(this.stepFill);
    card.append(this.kicker, this.qText, this.qSub, this.stepBar);
    q.append(card);

    // Stage
    this.stage = el("section", "stage");
    this.stage.append(el("div", "board-frame"));
    this.planchette = el("div", "planchette");
    const glow = el("div", "glow");
    const pimg = el("img");
    pimg.src = assets.planchette;
    pimg.alt = "";
    pimg.draggable = false;
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    const bgRing = document.createElementNS(svgNs, "circle");
    bgRing.setAttribute("class", "ring-bg");
    this.ringFill = document.createElementNS(svgNs, "circle");
    this.ringFill.setAttribute("class", "ring-fill");
    for (const c of [bgRing, this.ringFill]) {
      c.setAttribute("cx", "50");
      c.setAttribute("cy", "50");
      c.setAttribute("r", "46");
    }
    svg.append(bgRing, this.ringFill);
    this.planchette.append(glow, pimg, svg);
    this.stage.append(this.planchette);

    // Bottom bar: ghost + bubble, controls
    const bottom = el("section", "bottom");
    const ghostWrap = el("div", "ghost-wrap");
    const ghost = el("div", "ghost");
    this.ghostImg = el("img");
    this.ghostImg.alt = "A friendly little ghost guide";
    this.ghostImg.src = assets.ghost.calm;
    ghost.append(this.ghostImg);
    this.bubble = el("div", "bubble");
    this.bubble.setAttribute("role", "status");
    ghostWrap.append(ghost, this.bubble);
    const controls = el("div", "controls");
    this.repsEl = el("div", "reps");
    this.pauseBtn = el("button", "btn", "Pause");
    this.pauseBtn.type = "button";
    this.pauseBtn.addEventListener("click", () => this.onPause());
    const leave = el("button", "btn", "Quit");
    leave.type = "button";
    leave.addEventListener("click", () => this.onLeave());
    controls.append(this.repsEl, this.pauseBtn, leave);
    bottom.append(ghostWrap, controls);

    const note = el("p", "note", "Not a substitute for your physiotherapist.");

    this.overlay = el("div", "overlay");
    this.overlay.hidden = true;
    this.overlayBody = el("div", "panel");
    this.overlay.append(this.overlayBody);

    this.app.append(q, this.stage, bottom, note, this.overlay);
    root.append(this.app);

    this.setStepProgress(null);
    window.addEventListener("resize", () => this.layout());
    for (const src of [...Object.values(assets.ghost), assets.planchette]) {
      const i = new Image();
      i.src = src;
    }
  }

  setQuestion(opts: { kicker?: string; text: string; sub?: string }): void {
    this.kicker.textContent = opts.kicker ?? "";
    this.kicker.hidden = !opts.kicker;
    this.qText.textContent = opts.text;
    this.qSub.textContent = opts.sub ?? "";
    this.qSub.hidden = !opts.sub;
  }

  /** 0..1 shows the bar, null hides it. */
  setStepProgress(frac: number | null): void {
    this.stepBar.hidden = frac === null;
    if (frac !== null) this.stepFill.style.width = `${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%`;
  }

  setAnswers(list: readonly AnswerSpec[]): void {
    for (const a of this.answers.values()) a.node.remove();
    this.answers = new Map();
    for (const spec of list) {
      const node = el("button", "answer");
      node.type = "button";
      if (spec.cue) node.append(el("span", "dir", spec.cue));
      node.append(document.createTextNode(spec.text));
      node.addEventListener("click", () => this.onAnswerClick(spec.id));
      this.stage.append(node);
      this.answers.set(spec.id, { spec, node });
    }
    this.layout();
  }

  markAnswer(id: string, state: AnswerState): void {
    const a = this.answers.get(id);
    if (!a) return;
    a.node.classList.toggle("active", state === "active");
    a.node.classList.toggle("right", state === "right");
    a.node.classList.toggle("wrong", state === "wrong");
  }

  clearMarks(): void {
    for (const id of this.answers.keys()) this.markAnswer(id, null);
  }

  /** Position the planchette (px from the normalized point) and set its glow state. */
  setPlanchette(point: BoardPoint, state: { edge: boolean; frozen: boolean }): void {
    this.lastPoint = point;
    const px = this.toPx(point);
    this.planchettePx = px;
    const size = this.planchette.offsetWidth;
    this.planchette.style.transform = `translate(${px.x - size / 2}px, ${px.y - size / 2}px)`;
    this.planchette.classList.toggle("edge", state.edge);
    this.planchette.classList.toggle("frozen", state.frozen);
  }

  /** Dwell ring fill 0..1. */
  setDwell(fill: number): void {
    this.ringFill.style.strokeDashoffset = String(289 * (1 - Math.min(1, Math.max(0, fill))));
  }

  say(text: string, mood: Mood = "calm"): void {
    this.bubble.textContent = text;
    this.bubble.style.visibility = text ? "visible" : "hidden";
    const src = this.assets.ghost[mood];
    if (!this.ghostImg.src.endsWith(src)) this.ghostImg.src = src;
  }

  setReps(text: string): void {
    this.repsEl.textContent = text;
    this.repsEl.hidden = text === "";
  }

  setPauseLabel(label: string): void {
    this.pauseBtn.textContent = label;
  }

  /** Show a modal panel. `build` fills it with real elements. Returns the panel. */
  showPanel(build: (panel: HTMLElement) => void, opts: { cover?: boolean } = {}): HTMLElement {
    this.overlayBody.innerHTML = "";
    build(this.overlayBody);
    this.overlay.classList.toggle("cover", opts.cover === true);
    this.overlay.hidden = false;
    const first = this.overlayBody.querySelector<HTMLElement>("button");
    first?.focus();
    return this.overlayBody;
  }

  hidePanel(): void {
    this.overlay.hidden = true;
  }

  get panelOpen(): boolean {
    return !this.overlay.hidden;
  }

  ghostSrc(mood: Mood): string {
    return this.assets.ghost[mood];
  }

  /** Recompute pixel positions after a resize or when answers change. */
  layout(): void {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    const plR = this.planchette.offsetWidth / 2;
    for (const { spec, node } of this.answers.values()) {
      const c = this.toPx(spec.point);
      const bw = node.offsetWidth;
      const bh = node.offsetHeight;
      const below = spec.point.y < -0.3;
      let x = c.x - bw / 2;
      let y = below ? c.y + plR + 6 : c.y - plR - bh - 6;
      x = Math.min(Math.max(8, x), Math.max(8, w - bw - 8));
      y = Math.min(Math.max(4, y), Math.max(4, h - bh - 4));
      node.style.transform = `translate(${x}px, ${y}px)`;
    }
    this.setPlanchette(this.lastPoint, {
      edge: this.planchette.classList.contains("edge"),
      frozen: this.planchette.classList.contains("frozen"),
    });
  }

  private toPx(p: BoardPoint): { x: number; y: number } {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    return { x: w / 2 + p.x * (w / 2) * REACH, y: h / 2 + p.y * (h / 2) * REACH };
  }

  /** Pixel center of the planchette within the stage (rendering detail). */
  get planchetteCenter(): { x: number; y: number } {
    return this.planchettePx;
  }
}
