/**
 * BoardView: the DOM of the player. It only draws.
 *
 * A quiet dark page with the village diorama in the middle (a stack of cut
 * layers from scene.json, moved as one rigid object for parallax), a rounded
 * bottom sheet with the question and its answers, a readout card with the
 * angles, and the permanent note. When the planchette nears an answer, that
 * answer and its landmark light up in amber and the rest dims a little.
 *
 * Positions arrive in board units derived from head angles in degrees; the
 * percent and pixel math here is a rendering detail. All words and numbers
 * are real text, never part of an image.
 */

import type { OrbState } from "thinking-orbs/engine";
import { CHART_LABEL, chartModel, renderSeriesSvg } from "../src/runtime/chart.js";
import type { Act, AnswerSpec, AnswerState, GameView, Mood, PauseInfo, SessionSummary, Waiting } from "../src/runtime/game-session.js";
import type { HudModel, HudRow } from "../src/runtime/hud.js";
import type { BoardPoint } from "../src/runtime/layout.js";
import {
  centre,
  imagesFor,
  lightingFor,
  planchettePosition,
  sceneParallax,
  type Scene,
  type SceneLayer,
  type SpotSide,
} from "../src/runtime/scene.js";
import type { SessionRecord } from "../src/runtime/session-record.js";
import { ThinkingOrbCanvas } from "./orb.js";

export type { AnswerSpec, AnswerState, Mood };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const WAITING: Readonly<Record<Waiting, { orb: OrbState; label: string }>> = {
  camera: { orb: "searching", label: "Waking the camera" },
  warmup: { orb: "listening", label: "Learning your range" },
  next: { orb: "breathing", label: "Next question shortly" },
};

/** Order of the answer cards in the sheet: as they sit around the board. */
const SIDE_ORDER: readonly SpotSide[] = ["left", "top", "bottom", "right"];

interface Spot {
  readonly layer: SceneLayer;
  readonly node: HTMLElement;
  readonly pin: HTMLElement | null;
}

interface Answer {
  readonly spec: AnswerSpec;
  readonly card: HTMLButtonElement;
  readonly spot: SpotSide | null;
}

export class BoardView implements GameView {
  onPause: () => void = () => undefined;
  onLeave: () => void = () => undefined;
  onAnswerClick: (id: string) => void = () => undefined;
  onSound: () => void = () => undefined;

  private readonly app: HTMLElement;
  private readonly backdrop: HTMLElement;
  private readonly stageWrap: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly diorama: HTMLElement;
  /** The surface the planchette moves in: the stage (cut set) or the board plane (fallback). */
  private readonly floor: HTMLElement;
  private readonly planchette: HTMLElement;
  private readonly ringFill: SVGCircleElement;
  private readonly kicker: HTMLElement;
  private readonly qText: HTMLElement;
  private readonly qSub: HTMLElement;
  private readonly stepBar: HTMLElement;
  private readonly stepFill: HTMLElement;
  private readonly answersRow: HTMLElement;
  private readonly caption: HTMLElement;
  private readonly waitBox: HTMLElement;
  private readonly waitLabel: HTMLElement;
  private readonly orb: ThinkingOrbCanvas;
  private readonly ledger: HTMLElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly overlay: HTMLElement;
  private readonly overlayBody: HTMLElement;
  private readonly spots = new Map<SpotSide, Spot>();
  private answers = new Map<string, Answer>();
  private activeId: string | null = null;
  private focusId: string | null = null;
  private panelKind: "pause" | "other" | null = null;
  private hudKey = "";
  private hudRows = new Map<string, { now: HTMLElement; target: HTMLElement; best: HTMLElement; reps: HTMLElement; gauge: SVGSVGElement }>();
  private stageHeading: HTMLElement | null = null;

  constructor(
    root: HTMLElement,
    private readonly scene: Scene,
    variant: string,
  ) {
    root.innerHTML = "";
    this.app = el("div", "app");
    this.app.dataset["variant"] = variant;
    this.app.dataset["scene"] = scene.kind;
    this.app.style.setProperty("--aspect", String(scene.aspect));

    this.backdrop = el("div", "backdrop");
    this.app.append(this.backdrop);

    // ---- top bar ----
    const top = el("header", "top");
    const controls = el("nav", "controls");
    controls.setAttribute("aria-label", "Game controls");
    this.pauseBtn = this.button("Pause", false, () => this.onPause());
    this.soundBtn = this.button("Sound on", false, () => this.onSound());
    controls.append(this.pauseBtn, this.soundBtn, this.button("Quit", false, () => this.onLeave()));
    top.append(el("p", "brand", "Spirit Board"), controls);

    // ---- stage: the diorama ----
    this.stageWrap = el("main", "stage-wrap");
    this.stage = el("div", "stage");
    this.diorama = el("div", "diorama");
    this.stage.append(this.diorama);

    this.planchette = el("div", "planchette");
    this.planchette.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.innerHTML =
      '<ellipse class="pl-shadow" cx="50" cy="56" rx="34" ry="30"/>' +
      '<path class="pl-body" d="M50 8 C70 8 88 26 88 50 C88 74 70 92 50 92 C30 92 12 74 12 50 C12 26 30 8 50 8 Z"/>' +
      '<circle class="pl-lens" cx="50" cy="50" r="15"/>' +
      '<circle class="ring-bg" cx="50" cy="50" r="46"/>';
    this.ringFill = document.createElementNS(SVG_NS, "circle");
    this.ringFill.setAttribute("class", "ring-fill");
    this.ringFill.setAttribute("cx", "50");
    this.ringFill.setAttribute("cy", "50");
    this.ringFill.setAttribute("r", "46");
    svg.append(this.ringFill);
    this.planchette.append(el("i", "pl-glow"), svg);

    if (scene.kind === "cut") {
      this.buildCutScene();
      this.floor = this.diorama;
    } else {
      this.floor = this.buildFlatBoard();
    }
    this.floor.append(this.planchette);
    this.stageWrap.append(this.stage);

    // ---- the readout card ----
    this.ledger = el("aside", "ledger card");
    this.ledger.setAttribute("aria-label", "Your movement, in degrees");

    // ---- bottom sheet: question, answers, the ghost's line ----
    const sheet = el("section", "sheet");
    sheet.setAttribute("aria-live", "polite");
    this.kicker = el("p", "kicker");
    this.qText = el("h2", "q-text");
    this.qSub = el("p", "q-sub");
    this.stepBar = el("div", "step-bar");
    this.stepFill = el("i");
    this.stepBar.append(this.stepFill);
    this.answersRow = el("div", "answers");
    const voice = el("div", "voice");
    this.orb = new ThinkingOrbCanvas();
    this.waitBox = el("div", "wait");
    this.waitLabel = el("span", "wait-label");
    this.waitBox.append(this.orb.canvas, this.waitLabel);
    this.waitBox.hidden = true;
    this.caption = el("p", "caption");
    this.caption.setAttribute("role", "status");
    voice.append(this.waitBox, this.caption);
    sheet.append(this.kicker, this.qText, this.qSub, this.stepBar, this.answersRow, voice);

    const note = el("p", "note", "Not a substitute for your physiotherapist.");

    this.overlay = el("div", "overlay");
    this.overlay.hidden = true;
    this.overlayBody = el("div", "panel card");
    this.overlay.append(this.overlayBody);

    this.app.append(top, this.stageWrap, this.ledger, sheet, note, this.overlay);
    root.append(this.app);

    this.setStepProgress(null);
    this.setAct("warmup");
    new ResizeObserver(() => this.fit()).observe(this.stageWrap);
    this.fit();
  }

  // ---- scene construction ----

  /** One <img> per lighting, so lighting changes crossfade. */
  private lightImgs(layer: SceneLayer, which: "src" | "litSrc", cls: string): HTMLElement[] {
    const names = this.scene.lighting?.names ?? [null];
    const out: HTMLElement[] = [];
    for (const name of names) {
      const src = imagesFor(layer, name, this.scene)[which];
      if (!src) continue;
      const img = el("img", cls);
      img.src = src;
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      if (name) img.dataset["light"] = name;
      out.push(img);
    }
    return out;
  }

  private place(node: HTMLElement, b: { x: number; y: number; w: number; h: number }): void {
    node.style.left = `${b.x}%`;
    node.style.top = `${b.y}%`;
    node.style.width = `${b.w}%`;
    node.style.height = `${b.h}%`;
  }

  private buildCutScene(): void {
    const base = el("div", "layer base");
    base.append(...this.lightImgs(this.scene.base, "src", "img"));
    this.diorama.append(base);
    for (const layer of this.scene.layers) {
      if (layer.role === "planchette") continue;
      const node = el("div", `layer piece role-${layer.role}`);
      node.style.zIndex = String(layer.z);
      this.place(node, layer);
      node.append(...this.lightImgs(layer, "src", "img"));
      node.append(...this.lightImgs(layer, "litSrc", "img lit"));
      this.diorama.append(node);
      const side = layer.role.startsWith("answer-") ? (layer.role.slice(7) as SpotSide) : null;
      if (side) {
        const pin = el("span", "pin");
        const c = centre(layer);
        pin.style.left = `${c.x}%`;
        pin.style.top = `${Math.min(94, layer.y + layer.h + 1)}%`;
        pin.hidden = true;
        this.diorama.append(pin);
        this.spots.set(side, { layer, node, pin });
      }
    }
  }

  /** Fallback: the bundled board image laid down in isometric view, with drawn plaques. */
  private buildFlatBoard(): HTMLElement {
    const plane = el("div", "plane");
    if (this.scene.base.src) plane.style.backgroundImage = `url("${this.scene.base.src}")`;
    for (const [side, layer] of Object.entries(this.scene.spots) as Array<[SpotSide, SceneLayer]>) {
      const node = el("div", "layer piece plaque");
      this.place(node, layer);
      plane.append(node);
      this.spots.set(side, { layer, node, pin: null });
    }
    this.diorama.append(plane);
    return plane;
  }

  /** Fit the stage inside its cell at the scene's aspect ratio. */
  private fit(): void {
    const W = this.stageWrap.clientWidth;
    const H = this.stageWrap.clientHeight;
    if (W === 0 || H === 0) return;
    const a = this.scene.aspect;
    const w = Math.min(W, H * a);
    this.stage.style.width = `${w}px`;
    this.stage.style.height = `${w / a}px`;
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
    this.answersRow.innerHTML = "";
    this.answers = new Map();
    this.activeId = null;
    this.focusId = null;
    for (const s of this.spots.values()) {
      s.node.classList.remove("in-use", "focus", "right", "wrong");
      s.node.style.removeProperty("--lit");
      if (s.pin) s.pin.hidden = true;
    }
    const rank = (a: AnswerSpec): number => {
      const side = spotFor(a.point);
      return side ? SIDE_ORDER.indexOf(side) : SIDE_ORDER.length;
    };
    for (const spec of [...list].sort((a, b) => rank(a) - rank(b))) {
      const card = el("button", "answer");
      card.type = "button";
      if (spec.cue) card.append(el("span", "cue", spec.cue));
      card.append(el("span", "text", spec.text));
      card.addEventListener("click", () => this.onAnswerClick(spec.id));
      this.answersRow.append(card);
      const spot = spotFor(spec.point);
      const s = spot ? this.spots.get(spot) : undefined;
      if (s) {
        s.node.classList.add("in-use");
        if (s.pin) {
          s.pin.textContent = spec.text;
          s.pin.hidden = false;
        }
      }
      this.answers.set(spec.id, { spec, card, spot });
    }
    this.answersRow.dataset["count"] = String(list.length);
    this.answersRow.hidden = list.length === 0;
    this.applyFocus(0);
  }

  markAnswer(id: string, state: AnswerState): void {
    const a = this.answers.get(id);
    if (!a) return;
    if (state === "active") this.activeId = id;
    else if (this.activeId === id) {
      this.activeId = null;
      a.card.style.setProperty("--dwell", "0");
    }
    a.card.classList.toggle("dwelling", state === "active");
    a.card.classList.toggle("right", state === "right");
    a.card.classList.toggle("wrong", state === "wrong");
    const s = a.spot ? this.spots.get(a.spot) : undefined;
    s?.node.classList.toggle("right", state === "right");
    s?.node.classList.toggle("wrong", state === "wrong");
    if (state === "right" || state === "wrong") this.app.classList.add("revealed");
  }

  clearMarks(): void {
    for (const id of this.answers.keys()) this.markAnswer(id, null);
    this.app.classList.remove("revealed");
  }

  setPlanchette(point: BoardPoint, state: { edge: boolean; frozen: boolean }): void {
    const c = planchettePosition(this.scene, point);
    this.planchette.style.left = `${c.x}%`;
    this.planchette.style.top = `${c.y}%`;
    this.planchette.classList.toggle("edge", state.edge);
    this.planchette.classList.toggle("frozen", state.frozen);
  }

  setParallax(head: BoardPoint): void {
    if (reducedMotion()) return;
    const p = sceneParallax(head);
    const f = (v: number): string => (Math.round(v * 100) / 100 + 0).toFixed(2);
    this.diorama.style.transform = `translate(${f(p.diorama.x)}%, ${f(p.diorama.y)}%) rotateX(${f(p.diorama.rotX)}deg) rotateY(${f(p.diorama.rotY)}deg)`;
    this.backdrop.style.transform = `translate(${f(p.backdrop.x)}%, ${f(p.backdrop.y)}%)`;
  }

  setDwell(fill: number): void {
    const v = Math.min(1, Math.max(0, fill));
    this.ringFill.style.strokeDashoffset = String(289 * (1 - v));
    const a = this.activeId ? this.answers.get(this.activeId) : undefined;
    a?.card.style.setProperty("--dwell", v.toFixed(3));
  }

  setFocus(id: string | null, level: number): void {
    const next = id !== null && this.answers.has(id) && level > 0 ? id : null;
    if (next !== this.focusId) {
      if (this.focusId) this.lightUp(this.focusId, false);
      this.focusId = next;
      if (next) this.lightUp(next, true);
    }
    this.applyFocus(next ? level : 0);
  }

  private lightUp(id: string, on: boolean): void {
    const a = this.answers.get(id);
    if (!a) return;
    a.card.classList.toggle("focus", on);
    const s = a.spot ? this.spots.get(a.spot) : undefined;
    s?.node.classList.toggle("focus", on);
    s?.pin?.classList.toggle("focus", on);
  }

  private applyFocus(level: number): void {
    const v = Math.min(1, Math.max(0, level)).toFixed(3);
    this.app.style.setProperty("--focus", v);
    this.app.classList.toggle("has-focus", level > 0);
    const a = this.focusId ? this.answers.get(this.focusId) : undefined;
    a?.card.style.setProperty("--lit", v);
    const s = a?.spot ? this.spots.get(a.spot) : undefined;
    s?.node.style.setProperty("--lit", v);
  }

  setWaiting(waiting: Waiting | null): void {
    if (waiting === null) {
      this.waitBox.hidden = true;
      this.orb.show(null);
      return;
    }
    const w = WAITING[waiting];
    this.waitLabel.textContent = w.label;
    this.waitBox.hidden = false;
    this.orb.show(w.orb);
  }

  setAct(act: Act): void {
    const light = lightingFor(this.scene, act);
    if (light) this.diorama.dataset["light"] = light;
    this.app.dataset["act"] = act;
  }

  say(text: string, mood: Mood = "calm"): void {
    this.caption.textContent = text;
    this.caption.style.visibility = text ? "visible" : "hidden";
    this.app.dataset["mood"] = mood;
  }

  setHud(model: HudModel): void {
    const key = model.rows.map((r) => r.movementId).join("|");
    if (key !== this.hudKey) this.buildLedger(model);
    if (this.stageHeading) setText(this.stageHeading, model.stage);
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
      p.append(el("h2", undefined, "Paused"), el("p", undefined, info.text));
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
      p.append(el("h2", undefined, "That's all for tonight"), el("p", undefined, summary.outro));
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

  showPanel(build: (panel: HTMLElement) => void): HTMLElement {
    this.panelKind = "other";
    this.overlayBody.innerHTML = "";
    this.overlayBody.className = "panel card";
    build(this.overlayBody);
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
    });
  }

  showLoadError(text: string, onBack?: () => void): void {
    this.say(text, "oops");
    this.showPanel((p) => {
      p.append(el("h2", undefined, "This game would not open"), el("p", undefined, text));
      const row = el("div", "actions");
      row.append(this.button(onBack ? "Choose another game" : "Reload", true, onBack ?? (() => location.reload())));
      p.append(row);
    });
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

  // ---- readout ----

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
      const best = fact("Best");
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
  if (r.edge.negative > 0 || r.edge.positive > 0) parts.push(`<rect class="g-range" x="${x(-r.edge.negative)}" y="11" width="${x(r.edge.positive) - x(-r.edge.negative)}" height="6" rx="3"/>`);
  parts.push(`<line class="g-mid" x1="100" y1="6" x2="100" y2="22"/>`);
  for (const [side, sign] of [["negative", -1], ["positive", 1]] as const) {
    const b = r.best[side];
    if (b > 0.5) parts.push(`<line class="g-best" x1="${x(sign * b)}" y1="7" x2="${x(sign * b)}" y2="21"/>`);
    const t = r.targets[side];
    if (t !== undefined) parts.push(`<line class="g-target" x1="${x(sign * t)}" y1="3" x2="${x(sign * t)}" y2="25"/>`);
  }
  if (r.current !== null) parts.push(`<rect class="g-now" x="${x(r.current) - 1.8}" y="5" width="3.6" height="18" rx="1.8"/>`);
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
