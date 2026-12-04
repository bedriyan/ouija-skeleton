/**
 * BoardView: the DOM for the séance scene. It only draws.
 *
 * The scene is a stack of layers (see src/runtime/scene.ts): a base image,
 * answer spots, a planchette, candles and an apparition, each placed in
 * percent of the scene and shifted a little with the player's head
 * (parallax). Positions arrive in board units derived from head angles in
 * degrees; the pixel math here is a rendering detail. All words and
 * numbers are real text, never part of an image.
 */

import { CHART_LABEL, chartModel, renderSeriesSvg } from "../src/runtime/chart.js";
import type { AnswerSpec, AnswerState, GameView, Mood, PauseInfo, SessionSummary } from "../src/runtime/game-session.js";
import type { HudModel, HudRow } from "../src/runtime/hud.js";
import type { BoardPoint } from "../src/runtime/layout.js";
import { centre, parallaxShift, type Scene, type SceneLayer, type SpotSide } from "../src/runtime/scene.js";
import type { SessionRecord } from "../src/runtime/session-record.js";

export type { AnswerSpec, AnswerState, Mood };

export interface ViewAssets {
  readonly cover: string;
  /** Apparition image per mood (the fallback scene swaps these). */
  readonly ghost: Readonly<Record<Mood, string>>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface LayerNode {
  readonly layer: SceneLayer;
  readonly node: HTMLElement;
  readonly lit: HTMLElement | null;
}

export class BoardView implements GameView {
  onPause: () => void = () => undefined;
  onLeave: () => void = () => undefined;
  onAnswerClick: (id: string) => void = () => undefined;
  onSound: () => void = () => undefined;

  private readonly app: HTMLElement;
  private readonly kicker: HTMLElement;
  private readonly qText: HTMLElement;
  private readonly qSub: HTMLElement;
  private readonly stepFill: HTMLElement;
  private readonly stepBar: HTMLElement;
  private readonly stageWrap: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly plane: HTMLElement;
  private readonly planchette: HTMLElement;
  private readonly ringFill: SVGCircleElement;
  private readonly caption: HTMLElement;
  private readonly ledger: HTMLElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly overlay: HTMLElement;
  private readonly overlayBody: HTMLElement;
  private readonly depthNodes: LayerNode[] = [];
  private readonly spotNodes = new Map<SpotSide, LayerNode>();
  private readonly fogNodes: HTMLElement[] = [];
  private apparitionImg: HTMLImageElement | null = null;
  private answers = new Map<string, { spec: AnswerSpec; node: HTMLButtonElement; spot: SpotSide | null }>();
  private lastPoint: BoardPoint = { x: 0, y: 0 };
  private panelKind: "pause" | "other" | null = null;
  private hudKey = "";
  private hudRows = new Map<string, { now: HTMLElement; target: HTMLElement; best: HTMLElement; reps: HTMLElement; gauge: SVGSVGElement }>();
  private stageHeading: HTMLElement | null = null;

  constructor(
    root: HTMLElement,
    private readonly scene: Scene,
    private readonly assets: ViewAssets,
    variant: string,
  ) {
    root.innerHTML = "";
    this.app = el("div", "app");
    this.app.dataset["variant"] = variant;
    this.app.dataset["layered"] = String(scene.layered);
    this.app.style.setProperty("--base-url", `url("${scene.base.src ?? ""}")`);
    this.app.style.setProperty("--cover-url", `url("${assets.cover}")`);
    this.app.style.setProperty("--aspect", String(scene.aspect));

    for (const c of ["backdrop", "moonlight", "vignette"]) this.app.append(el("div", c));

    // ---- top: question + controls ----
    const top = el("header", "top");
    const card = el("section", "question");
    card.setAttribute("aria-live", "polite");
    this.kicker = el("p", "q-kicker");
    this.qText = el("h2", "q-text");
    this.qSub = el("p", "q-sub");
    this.stepBar = el("div", "step-bar");
    this.stepFill = el("i");
    this.stepBar.append(this.stepFill);
    card.append(this.kicker, this.qText, this.qSub, this.stepBar);
    const controls = el("nav", "controls");
    controls.setAttribute("aria-label", "Game controls");
    this.pauseBtn = this.button("Pause", false, () => this.onPause());
    this.soundBtn = this.button("Sound on", false, () => this.onSound());
    controls.append(this.pauseBtn, this.soundBtn, this.button("Quit", false, () => this.onLeave()));
    top.append(card, controls);

    // ---- stage: the layer stack ----
    this.stageWrap = el("main", "stage-wrap");
    this.stage = el("div", "stage");
    this.plane = el("div", "plane");
    const baseNode = el("div", "layer base");
    this.plane.append(baseNode);

    this.planchette = el("div", "planchette");
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    const ringBg = document.createElementNS(SVG_NS, "circle");
    ringBg.setAttribute("class", "ring-bg");
    this.ringFill = document.createElementNS(SVG_NS, "circle");
    this.ringFill.setAttribute("class", "ring-fill");
    for (const c of [ringBg, this.ringFill]) {
      c.setAttribute("cx", "50");
      c.setAttribute("cy", "50");
      c.setAttribute("r", "46");
    }
    svg.append(ringBg, this.ringFill);
    this.planchette.append(el("div", "pl-glow"));

    for (const layer of scene.layers) {
      if (layer.role === "planchette") {
        if (layer.src) this.planchette.append(this.img(layer.src, scene.layered ? "cut" : "flat"));
        continue;
      }
      const node = el("div", `layer role-${layer.role}`);
      this.box(node, layer);
      node.style.zIndex = String(layer.z);
      let lit: HTMLElement | null = null;
      if (layer.src) {
        const image = this.img(layer.src, scene.layered ? "cut" : "flat");
        node.append(image);
        if (layer.role === "apparition") this.apparitionImg = image;
      } else {
        node.classList.add("drawn");
        if (layer.role === "candle") node.append(el("i", "wax"), el("i", "flame"));
      }
      if (layer.litSrc) {
        lit = this.img(layer.litSrc, "cut lit");
        node.append(lit);
      }
      if (layer.role === "candle") node.append(el("i", "candle-light"));
      const ln = { layer, node, lit };
      const side = layer.role.startsWith("answer-") ? (layer.role.slice(7) as SpotSide) : null;
      if (side) this.spotNodes.set(side, ln);
      if (layer.depth === 0) this.plane.append(node);
      else {
        this.stage.append(node);
        this.depthNodes.push(ln);
      }
    }
    this.planchette.append(svg);
    if (scene.planchette) {
      this.planchette.style.width = `${scene.planchette.w}%`;
      this.planchette.style.height = `${scene.planchette.h}%`;
    }
    this.plane.append(this.planchette);
    this.stage.prepend(this.plane);
    for (const cls of ["smoke a", "smoke b"]) {
      const f = el("div", cls);
      this.fogNodes.push(f);
      this.stage.append(f);
    }
    this.stageWrap.append(this.stage);

    // ---- bottom: the apparition's voice + the angle readout ----
    const bottom = el("footer", "bottom");
    this.caption = el("p", "caption");
    this.caption.setAttribute("role", "status");
    bottom.append(this.caption);
    this.ledger = el("aside", "ledger");
    this.ledger.setAttribute("aria-label", "Your movement, in degrees");

    const note = el("p", "note", "Not a substitute for your physiotherapist.");

    this.overlay = el("div", "overlay");
    this.overlay.hidden = true;
    this.overlayBody = el("div", "panel");
    this.overlay.append(this.overlayBody);

    this.app.append(top, this.stageWrap, this.ledger, bottom, note, this.overlay);
    root.append(this.app);

    this.setStepProgress(null);
    new ResizeObserver(() => this.layout()).observe(this.stageWrap);
    for (const src of Object.values(assets.ghost)) new Image().src = src;
    this.layout();
  }

  // ---- GameView ----

  setQuestion(opts: { kicker?: string; text: string; sub?: string }): void {
    this.kicker.textContent = opts.kicker ?? "";
    this.kicker.hidden = !opts.kicker;
    this.qText.textContent = opts.text;
    this.qSub.textContent = opts.sub ?? "";
    this.qSub.hidden = !opts.sub;
  }

  setStepProgress(frac: number | null): void {
    this.stepBar.hidden = frac === null;
    if (frac !== null) this.stepFill.style.width = `${Math.round(Math.min(1, Math.max(0, frac)) * 100)}%`;
  }

  setAnswers(list: readonly AnswerSpec[]): void {
    for (const a of this.answers.values()) a.node.remove();
    this.answers = new Map();
    for (const s of this.spotNodes.values()) s.node.classList.remove("in-use", "active", "right", "wrong");
    for (const spec of list) {
      const node = el("button", "answer");
      node.type = "button";
      if (spec.cue) node.append(el("span", "dir", spec.cue));
      node.append(el("span", "text", spec.text));
      node.addEventListener("click", () => this.onAnswerClick(spec.id));
      this.plane.append(node);
      const spot = spotFor(spec.point);
      if (spot) this.spotNodes.get(spot)?.node.classList.add("in-use");
      this.answers.set(spec.id, { spec, node, spot });
    }
    this.layout();
  }

  markAnswer(id: string, state: AnswerState): void {
    const a = this.answers.get(id);
    if (!a) return;
    for (const [cls, on] of [["active", state === "active"], ["right", state === "right"], ["wrong", state === "wrong"]] as const) {
      a.node.classList.toggle(cls, on);
      if (a.spot) this.spotNodes.get(a.spot)?.node.classList.toggle(cls, on);
    }
  }

  clearMarks(): void {
    for (const id of this.answers.keys()) this.markAnswer(id, null);
  }

  setPlanchette(point: BoardPoint, state: { edge: boolean; frozen: boolean }): void {
    this.lastPoint = point;
    const c = this.toPct(point);
    this.planchette.style.left = `${c.x}%`;
    this.planchette.style.top = `${c.y}%`;
    this.planchette.classList.toggle("edge", state.edge);
    this.planchette.classList.toggle("frozen", state.frozen);
  }

  setParallax(head: BoardPoint): void {
    if (reducedMotion()) return;
    const w = this.stage.clientWidth;
    const move = (node: HTMLElement, depth: number): void => {
      const s = parallaxShift(depth, head);
      const px = (v: number): string => (Math.round(v * 10) / 10 + 0).toFixed(1);
      node.style.transform = `translate3d(${px((s.x / 100) * w)}px, ${px((s.y / 100) * w)}px, 0)`;
    };
    for (const d of this.depthNodes) move(d.node, d.layer.depth);
    this.fogNodes.forEach((f, i) => move(f, 0.85 + i * 0.25));
  }

  setDwell(fill: number): void {
    this.ringFill.style.strokeDashoffset = String(289 * (1 - Math.min(1, Math.max(0, fill))));
  }

  say(text: string, mood: Mood = "calm"): void {
    this.caption.textContent = text;
    this.caption.style.visibility = text ? "visible" : "hidden";
    this.app.dataset["mood"] = mood;
    if (!this.scene.layered && this.apparitionImg) {
      const src = this.assets.ghost[mood];
      if (!this.apparitionImg.src.endsWith(src)) this.apparitionImg.src = src;
    }
  }

  setHud(model: HudModel): void {
    const key = model.rows.map((r) => r.movementId).join("|");
    if (key !== this.hudKey) this.buildLedger(model);
    if (this.stageHeading) this.stageHeading.textContent = model.stage;
    for (const r of model.rows) {
      const n = this.hudRows.get(r.movementId);
      if (!n) continue;
      setText(n.now, r.currentText);
      setText(n.target, r.targetText);
      setText(n.best, r.bestText);
      setText(n.reps, `${r.reps} / ${r.prescribedReps}`);
      drawGauge(n.gauge, r);
    }
  }

  showPause(info: PauseInfo, actions: { onResume: () => void; onQuit: () => void; onUseKeys?: () => void }): void {
    this.say(info.text, "slow");
    this.showPanel((p) => {
      p.append(el("h2", undefined, "The board is waiting"), el("p", undefined, info.text));
      if (info.resumesItself) p.append(el("p", "small", "Play continues by itself once you're back near the middle and moving gently."));
      const row = el("div", "actions");
      if (actions.onUseKeys) row.append(this.button("Mouse or arrow keys", true, actions.onUseKeys));
      if (info.canResume) row.append(this.button("Resume", true, actions.onResume));
      row.append(this.button("Quit", false, actions.onQuit));
      p.append(row);
    });
    this.panelKind = "pause";
    this.pauseBtn.textContent = "Resume";
  }

  hidePause(): void {
    this.pauseBtn.textContent = "Pause";
    if (this.panelKind === "pause") this.hidePanel();
  }

  showRetryCalibration(text: string, onRetry: () => void): void {
    this.showPanel((p) => {
      p.append(el("h2", undefined, "Once more"), el("p", undefined, text));
      const row = el("div", "actions");
      row.append(this.button("Warm up again", true, onRetry), this.button("Quit", false, () => this.onLeave()));
      p.append(row);
    });
  }

  showSummary(summary: SessionSummary): void {
    this.showPanel((p) => {
      p.classList.add("wide");
      p.append(el("h2", undefined, "The séance is over"), el("p", undefined, summary.outro));
      p.append(summaryTable(summary.hud.rows));
      p.append(el("p", "small", `${summary.reps} of ${summary.prescribedReps} reps in the plan. Progress indicator, not a clinical measurement.`));
      if (summary.saveError) p.append(el("p", "small warn", summary.saveError));
      p.append(this.chartBlock(summary.history));
      const row = el("div", "actions");
      row.append(this.button("Back to the start", true, () => this.onLeave()));
      p.append(row);
    });
  }

  // ---- other panels (start, progress, load error) ----

  showPanel(build: (panel: HTMLElement) => void, opts: { cover?: boolean } = {}): HTMLElement {
    this.panelKind = "other";
    this.overlayBody.innerHTML = "";
    this.overlayBody.className = "panel";
    build(this.overlayBody);
    this.overlay.classList.toggle("cover", opts.cover === true);
    this.overlay.hidden = false;
    this.overlayBody.querySelector<HTMLElement>("button")?.focus();
    return this.overlayBody;
  }

  hidePanel(): void {
    this.overlay.hidden = true;
    this.panelKind = null;
  }

  showProgress(history: readonly SessionRecord[], onBack: () => void): void {
    this.showPanel((p) => {
      p.classList.add("wide");
      p.append(el("h2", undefined, "Your progress"));
      const last = history[history.length - 1];
      if (last?.movements) {
        p.append(el("p", "small", `Last time, ${new Date(last.date).toLocaleDateString()}:`));
        p.append(summaryTableFromRecord(last));
      }
      p.append(this.chartBlock(history));
      const row = el("div", "actions");
      row.append(this.button("Back", true, onBack));
      p.append(row);
    }, { cover: true });
  }

  showLoadError(text: string, onBack?: () => void): void {
    this.say(text, "oops");
    this.showPanel((p) => {
      p.append(el("h2", undefined, "The board would not open"), el("p", undefined, text));
      const row = el("div", "actions");
      row.append(this.button(onBack ? "Choose another game" : "Reload", true, onBack ?? (() => location.reload())));
      p.append(row);
    }, { cover: true });
  }

  setSoundLabel(on: boolean): void {
    this.soundBtn.textContent = on ? "Sound on" : "Sound off";
  }

  button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
    const b = el("button", primary ? "btn primary" : "btn", label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  // ---- internals ----

  private img(src: string, cls: string): HTMLImageElement {
    const i = el("img", cls);
    i.src = src;
    i.alt = "";
    i.draggable = false;
    i.decoding = "async";
    return i;
  }

  private box(node: HTMLElement, b: { x: number; y: number; w: number; h: number }): void {
    node.style.left = `${b.x}%`;
    node.style.top = `${b.y}%`;
    node.style.width = `${b.w}%`;
    node.style.height = `${b.h}%`;
  }

  /** Board units → percent of the stage, through the four answer spots. */
  private toPct(p: BoardPoint): { x: number; y: number } {
    const s = this.scene.spots;
    const L = s.left ? centre(s.left) : { x: 18, y: 50 };
    const R = s.right ? centre(s.right) : { x: 82, y: 50 };
    const T = s.top ? centre(s.top) : { x: 50, y: 22 };
    const B = s.bottom ? centre(s.bottom) : { x: 50, y: 82 };
    const cx = (L.x + R.x) / 2;
    const cy = (T.y + B.y) / 2;
    const x = p.x >= 0 ? cx + p.x * (R.x - cx) : cx + p.x * (cx - L.x);
    const y = p.y >= 0 ? cy + p.y * (B.y - cy) : cy + p.y * (cy - T.y);
    return { x, y };
  }

  /** Fit the stage inside its row at the scene's aspect, then place the answer labels. */
  layout(): void {
    const W = this.stageWrap.clientWidth;
    const H = this.stageWrap.clientHeight;
    if (W === 0 || H === 0) return;
    const a = this.scene.aspect;
    const w = Math.min(W, H * a);
    const h = w / a;
    this.stage.style.width = `${w}px`;
    this.stage.style.height = `${h}px`;

    // Room the labels may use around the stage (the stage sits centred in its row).
    const minX = -(W - w) / 2 + 6;
    const maxX = w + (W - w) / 2 - 6;
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const { spec, node, spot } of this.answers.values()) {
      const bw = node.offsetWidth;
      const bh = node.offsetHeight;
      const layer = spot ? this.scene.spots[spot] : undefined;
      const gap = 0.012 * w;
      let x: number;
      let y: number;
      if (layer) {
        // Left and right labels sit outside the board, beside their spot. The top
        // label sits right of its spot and the bottom label left of its spot, so
        // no two labels can meet in the middle.
        const L = (layer.x / 100) * w;
        const R = ((layer.x + layer.w) / 100) * w;
        const cy = (centre(layer).y / 100) * h;
        x = spot === "left" || spot === "bottom" ? L - gap - bw : R + gap;
        y = cy - bh / 2;
      } else {
        const c = this.toPct(spec.point);
        x = (c.x / 100) * w - bw / 2;
        y = (c.y / 100) * h + bh / 2;
      }
      x = Math.min(Math.max(minX, x), maxX - bw);
      y = Math.min(Math.max(2, y), h - bh - 2);
      // Last resort: nudge down past any label already placed.
      for (const p of placed) {
        if (x < p.x + p.w && p.x < x + bw && y < p.y + p.h && p.y < y + bh) y = Math.min(p.y + p.h + 4, h - bh - 2);
      }
      placed.push({ x, y, w: bw, h: bh });
      node.style.transform = `translate(${x}px, ${y}px)`;
    }
    this.setPlanchette(this.lastPoint, {
      edge: this.planchette.classList.contains("edge"),
      frozen: this.planchette.classList.contains("frozen"),
    });
  }

  private buildLedger(model: HudModel): void {
    this.hudKey = model.rows.map((r) => r.movementId).join("|");
    this.ledger.innerHTML = "";
    this.hudRows.clear();
    this.stageHeading = el("p", "ledger-stage", model.stage);
    this.ledger.append(this.stageHeading);
    for (const r of model.rows) {
      const row = el("div", "lrow");
      const head = el("div", "lhead");
      const now = el("span", "lnow");
      head.append(el("span", "laxis", r.label), now);
      const gauge = document.createElementNS(SVG_NS, "svg");
      gauge.setAttribute("viewBox", "0 0 200 28");
      gauge.setAttribute("preserveAspectRatio", "none");
      gauge.setAttribute("class", "gauge");
      gauge.setAttribute("aria-hidden", "true");
      const facts = el("div", "lfacts");
      const fact = (label: string): HTMLElement => {
        const f = el("span", "fact");
        const v = el("b");
        f.append(el("small", undefined, label), v);
        facts.append(f);
        return v;
      };
      const target = fact("Target");
      const best = fact("Best tonight");
      const reps = fact("Reps");
      row.append(head, gauge, facts);
      this.ledger.append(row);
      this.hudRows.set(r.movementId, { now, target, best, reps, gauge });
    }
  }

  private chartBlock(history: readonly SessionRecord[]): HTMLElement {
    const model = chartModel(history);
    const wrap = el("div", "chart");
    const a = el("div");
    a.append(el("h3", undefined, "Reps each session"));
    a.insertAdjacentHTML("beforeend", renderSeriesSvg(model.reps, "bars", "Reps per session", "reps"));
    const b = el("div");
    b.append(el("h3", undefined, "Largest angle each session"));
    b.insertAdjacentHTML("beforeend", renderSeriesSvg(model.angle, "line", "Largest angle per session", "degrees"));
    wrap.append(a, b, el("p", "label", CHART_LABEL));
    return wrap;
  }
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Which of the four spots a board point is, if any. */
function spotFor(p: BoardPoint): SpotSide | null {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  if (near(p.y, 0) && near(Math.abs(p.x), 1)) return p.x < 0 ? "left" : "right";
  if (near(p.x, 0) && near(Math.abs(p.y), 1)) return p.y < 0 ? "top" : "bottom";
  return null;
}

/** A scale from the far left (or down) edge to the far right (or up), with target, best and now. */
function drawGauge(svg: SVGSVGElement, r: HudRow): void {
  const span = Math.max(10, r.edge.negative, r.edge.positive, r.prescribedAngle) * 1.08;
  const x = (deg: number): number => 100 + (deg / span) * 94;
  const parts: string[] = [];
  parts.push(`<line class="g-track" x1="6" y1="14" x2="194" y2="14"/>`);
  if (r.edge.negative > 0) parts.push(`<rect class="g-range" x="${x(-r.edge.negative)}" y="11" width="${x(r.edge.positive) - x(-r.edge.negative)}" height="6" rx="3"/>`);
  parts.push(`<line class="g-mid" x1="100" y1="6" x2="100" y2="22"/>`);
  for (const [side, sign] of [["negative", -1], ["positive", 1]] as const) {
    const b = r.best[side];
    if (b > 0.5) parts.push(`<line class="g-best" x1="${x(sign * b)}" y1="7" x2="${x(sign * b)}" y2="21"/>`);
    const t = r.targets[side];
    if (t !== undefined) parts.push(`<path class="g-target" d="M${x(sign * t)} 3 l-4 -3 h8 z M${x(sign * t)} 25 l-4 3 h8 z"/><line class="g-target-line" x1="${x(sign * t)}" y1="4" x2="${x(sign * t)}" y2="24"/>`);
  }
  if (r.current !== null) parts.push(`<rect class="g-now" x="${x(r.current) - 1.6}" y="5" width="3.2" height="18" rx="1.6"/>`);
  svg.innerHTML = parts.join("");
}

function summaryTable(rows: readonly HudRow[]): HTMLElement {
  const t = el("table", "summary");
  const head = el("tr");
  for (const h of ["Movement", "Prescribed", "Best tonight", "Reps"]) head.append(el("th", undefined, h));
  t.append(head);
  for (const r of rows) {
    const tr = el("tr");
    tr.append(el("td", undefined, r.label), el("td", undefined, `${Math.round(r.prescribedAngle)}\u00B0`), el("td", undefined, r.bestText), el("td", undefined, `${r.reps} / ${r.prescribedReps}`));
    t.append(tr);
  }
  return t;
}

function summaryTableFromRecord(rec: SessionRecord): HTMLElement {
  const t = el("table", "summary");
  const head = el("tr");
  for (const h of ["Movement", "Prescribed", "Best", "Reps"]) head.append(el("th", undefined, h));
  t.append(head);
  const words: Record<string, [string, string, string]> = { yaw: ["Turn", "left", "right"], pitch: ["Nod", "down", "up"], roll: ["Tilt", "left", "right"] };
  for (const m of rec.movements ?? []) {
    const w = words[m.axis] ?? ["Move", "-", "+"];
    const best = rec.maxAngles[m.axis];
    const tr = el("tr");
    tr.append(
      el("td", undefined, w[0]),
      el("td", undefined, `${Math.round(m.angleDeg)}\u00B0`),
      el("td", undefined, `${w[1]} ${Math.round(best.negative)}\u00B0 \u00B7 ${w[2]} ${Math.round(best.positive)}\u00B0`),
      el("td", undefined, `${m.done} / ${m.reps}`),
    );
    t.append(tr);
  }
  return t;
}
