/**
 * BoardView: the DOM of the player. It only draws.
 *
 * Two moods:
 *  - Onboarding: an empty dark screen with one large centred line at a time
 *    (fading in), sometimes one button, and a small text link.
 *  - Game: the village fills the screen like a board you are sitting at.
 *    Text lives at the edges: the question as one line along the top, each
 *    answer as a label on its landmark, a small dotted head in one corner
 *    with one quiet stat, and the note in another corner.
 *
 * When the planchette nears an answer, that answer and its landmark light up
 * in amber and the rest dims a little. Positions arrive in board units derived
 * from head angles in degrees; the percent and pixel math here is a rendering
 * detail. All words and numbers are real text, never part of an image.
 */

import type { OrbState } from "thinking-orbs/engine";
import type { HeadAngles, SafeRange } from "../src/angles.js";
import { HeadAvatar } from "../src/avatar/head-avatar.js";
import { CHART_LABEL, chartModel, renderSeriesSvg } from "../src/runtime/chart.js";
import { sessionReport } from "../src/runtime/session-report.js";
import type { Act, AnswerSpec, AnswerState, GameView, Hint, Mood, PauseInfo, SessionSummary, Waiting } from "../src/runtime/game-session.js";
import { LINES } from "../src/runtime/ghost-lines.js";
import type { HudModel, HudRow } from "../src/runtime/hud.js";
import type { BoardPoint } from "../src/runtime/layout.js";
import { imagesFor, lightingFor, planchettePosition, sceneParallax, type Scene, type SceneLayer, type SpotSide } from "../src/runtime/scene.js";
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

const ORB_FOR: Readonly<Record<Waiting, OrbState>> = { camera: "searching", warmup: "listening", next: "breathing" };

export interface IntroOptions {
  readonly button?: { readonly label: string; readonly onClick: () => void };
  readonly links?: ReadonlyArray<{ readonly label: string; readonly onClick: () => void }>;
  /** Small print under everything (the disclaimer on the first screens). */
  readonly foot?: string;
  readonly orb?: OrbState | null;
  /** Small cards to pick the game; the current one is marked. */
  readonly games?: ReadonlyArray<{ readonly id: string; readonly title: string; readonly current: boolean; readonly onClick: () => void }>;
}

interface Spot {
  readonly layer: SceneLayer;
  readonly node: HTMLElement;
}

interface Answer {
  readonly spec: AnswerSpec;
  readonly pin: HTMLButtonElement;
  readonly spot: SpotSide | null;
}

export class BoardView implements GameView {
  onPause: () => void = () => undefined;
  onLeave: () => void = () => undefined;
  onAnswerClick: (id: string) => void = () => undefined;
  onSound: () => void = () => undefined;

  private readonly app: HTMLElement;
  private readonly stageWrap: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly diorama: HTMLElement;
  private readonly floor: HTMLElement;
  private readonly planchette: HTMLElement;
  private readonly ringFill: SVGCircleElement;
  private readonly pins: HTMLElement;
  private readonly qline: HTMLElement;
  private readonly kicker: HTMLElement;
  private readonly qText: HTMLElement;
  private readonly nextOrbSlot: HTMLElement;
  private readonly intro: HTMLElement;
  private readonly introOrbSlot: HTMLElement;
  private readonly introLine: HTMLElement;
  private readonly introActions: HTMLElement;
  private readonly introFoot: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly softPause: HTMLElement;
  private readonly live: HTMLElement;
  private readonly stat: HTMLElement;
  private readonly avatar: HeadAvatar;
  private readonly orb: ThinkingOrbCanvas;
  private readonly soundBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly overlay: HTMLElement;
  private readonly overlayBody: HTMLElement;
  private readonly spots = new Map<SpotSide, Spot>();
  private answers = new Map<string, Answer>();
  private activeId: string | null = null;
  private focusId: string | null = null;
  private act: Act = "warmup";
  private panelKind: "pause" | "soft" | "other" | null = null;
  private avatarRange: SafeRange | null = null;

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
    this.app.append(el("div", "backdrop"));

    // ---- the scene, full screen ----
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
    this.floor = scene.kind === "cut" ? this.buildCutScene() : this.buildFlatBoard();
    this.floor.append(this.planchette);
    this.stageWrap.append(this.stage);
    this.pins = el("div", "pins");

    // ---- edges of the game screen ----
    this.qline = el("header", "qline");
    this.qline.setAttribute("aria-live", "polite");
    this.kicker = el("span", "kicker");
    this.qText = el("h2", "q-text");
    this.nextOrbSlot = el("span", "next-orb");
    this.qline.append(this.kicker, this.qText, this.nextOrbSlot);

    const controls = el("nav", "controls");
    controls.setAttribute("aria-label", "Game controls");
    this.pauseBtn = this.button("Pause", false, () => this.onPause());
    this.soundBtn = this.button("Sound on", false, () => this.onSound());
    controls.append(this.pauseBtn, this.soundBtn, this.button("Quit", false, () => this.onLeave()));

    const corner = el("aside", "corner-head");
    corner.setAttribute("aria-label", "Your head position");
    this.avatar = new HeadAvatar(corner, { size: 160 });
    this.stat = el("p", "stat");
    corner.append(this.stat);

    this.hintEl = el("p", "hint");
    this.hintEl.setAttribute("aria-live", "polite");
    this.softPause = el("p", "soft-pause");
    this.softPause.setAttribute("role", "status");
    this.live = el("p", "sr-only");
    this.live.setAttribute("aria-live", "polite");
    const note = el("p", "note", "Not a substitute for your physiotherapist.");

    // ---- onboarding ----
    this.intro = el("section", "intro");
    this.introOrbSlot = el("div", "intro-orb");
    this.introLine = el("h1", "intro-line");
    this.introActions = el("div", "intro-actions");
    this.introFoot = el("p", "intro-foot");
    const brand = el("div", "brand");
    const logo = document.createElement("img");
    logo.src = "./logo.png";
    logo.alt = "";
    logo.width = 40;
    logo.height = 40;
    brand.append(logo, el("span", undefined, "Spirit Board"));
    this.intro.append(brand, this.introOrbSlot, this.introLine, this.introActions, this.introFoot);
    this.orb = new ThinkingOrbCanvas();

    this.overlay = el("div", "overlay");
    this.overlay.hidden = true;
    this.overlayBody = el("div", "panel card");
    this.overlay.append(this.overlayBody);

    this.app.append(this.stageWrap, this.pins, this.qline, corner, this.hintEl, this.softPause, this.intro, controls, note, this.live, this.overlay);
    root.append(this.app);

    this.setAct("warmup");
    new ResizeObserver(() => this.fit()).observe(this.app);
    this.avatar.start();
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

  private buildCutScene(): HTMLElement {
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
      if (side) this.spots.set(side, { layer, node });
    }
    return this.diorama;
  }

  /** Fallback: the bundled board image laid down in isometric view, with drawn plaques. */
  private buildFlatBoard(): HTMLElement {
    const plane = el("div", "plane");
    if (this.scene.base.src) plane.style.backgroundImage = `url("${this.scene.base.src}")`;
    for (const [side, layer] of Object.entries(this.scene.spots) as Array<[SpotSide, SceneLayer]>) {
      const node = el("div", "layer piece plaque");
      this.place(node, layer);
      plane.append(node);
      this.spots.set(side, { layer, node });
    }
    this.diorama.append(plane);
    return plane;
  }

  /**
   * Fit the whole village (board and every landmark) into the space below the
   * question line, slightly smaller than that space and centred in it.
   */
  private fit(): void {
    const W = this.app.clientWidth;
    const H = this.app.clientHeight;
    if (W === 0 || H === 0) return;
    const a = this.scene.aspect;
    // The village sits in the space between the question line and the bottom
    // edge, a little smaller than that space, so no text covers a landmark.
    const qBottom = this.qline.offsetHeight > 0 ? this.qline.offsetHeight * 0.7 : H * 0.12;
    const top = Math.max(H * 0.12, qBottom);
    const bottom = H * 0.06;
    const mx = W * 0.04;
    let bb = { x0: 0.3, x1: 0.7, y0: 0.3, y1: 0.7 };
    if (this.scene.kind === "cut") {
      // Everything that must stay clear: the board and every landmark, whole.
      const spots = [...this.spots.values()].map((s) => s.layer);
      const b0 = this.scene.board;
      const xs0 = [...spots.map((b) => b.x), ...(b0 ? [b0.x] : [])];
      const xs1 = [...spots.map((b) => b.x + b.w), ...(b0 ? [b0.x + b0.w] : [])];
      const ys0 = [...spots.map((b) => b.y), ...(b0 ? [b0.y] : [])];
      const ys1 = [...spots.map((b) => b.y + b.h), ...(b0 ? [b0.y + b0.h] : [])];
      bb = { x0: Math.min(...xs0) / 100, x1: Math.max(...xs1) / 100, y0: Math.min(...ys0) / 100, y1: Math.max(...ys1) / 100 };
    }
    const fitW = (W - 2 * mx) / (bb.x1 - bb.x0);
    const fitH = ((H - top - bottom) / (bb.y1 - bb.y0)) * a;
    const w = Math.min(fitW, fitH) * 0.94;
    const h = w / a;
    // Centre the landmarks' box in the free space.
    const left = W / 2 - ((bb.x0 + bb.x1) / 2) * w;
    const topPx = top + (H - top - bottom) / 2 - ((bb.y0 + bb.y1) / 2) * h;
    this.stage.style.width = `${w}px`;
    this.stage.style.height = `${h}px`;
    this.stage.style.left = `${left}px`;
    this.stage.style.top = `${topPx}px`;
    this.placePins();
  }

  /** Each answer's label sits on its landmark (its lower body), kept on screen. */
  private placePins(): void {
    if (this.answers.size === 0) return;
    const W = this.app.clientWidth;
    const H = this.app.clientHeight;
    const appBox = this.app.getBoundingClientRect();
    for (const a of this.answers.values()) {
      const s = a.spot ? this.spots.get(a.spot) : undefined;
      let x: number;
      let y: number;
      if (s) {
        const r = s.node.getBoundingClientRect();
        x = r.left - appBox.left + r.width / 2;
        y = r.top - appBox.top + r.height * (this.scene.kind === "cut" ? 0.66 : 0.5);
      } else {
        // An answer between spots (a tilt): next to the board centre in that direction.
        const p = planchettePosition(this.scene, a.spec.point);
        const sr = this.stage.getBoundingClientRect();
        x = sr.left - appBox.left + (p.x / 100) * sr.width;
        y = sr.top - appBox.top + (p.y / 100) * sr.height;
      }
      const bw = a.pin.offsetWidth;
      const bh = a.pin.offsetHeight;
      const px = Math.min(Math.max(8, x - bw / 2), W - bw - 8);
      const py = Math.min(Math.max(H * 0.1, y - bh / 2), H - bh - 12);
      a.pin.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
    }
  }

  // ---- onboarding ----

  /** One line at a time on an empty screen, fading in, with at most one button. */
  showIntro(text: string, opts: IntroOptions = {}): void {
    this.app.dataset["act"] = "warmup";
    this.act = "warmup";
    if (this.introLine.textContent !== text) {
      this.introLine.classList.remove("in");
      this.introLine.textContent = text;
      void this.introLine.offsetWidth;
      this.introLine.classList.add("in");
    }
    this.live.textContent = text;
    this.introActions.innerHTML = "";
    if (opts.button) {
      const b = this.button(opts.button.label, true, opts.button.onClick);
      b.classList.add("big");
      this.introActions.append(b);
    }
    if (opts.links && opts.links.length > 0) {
      const row = el("p", "links");
      for (const l of opts.links) {
        const a = el("button", "link", l.label);
        a.type = "button";
        a.addEventListener("click", l.onClick);
        row.append(a);
      }
      this.introActions.append(row);
    }
    if (opts.games && opts.games.length > 1) {
      const row = el("div", "game-cards");
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", "Choose a game");
      for (const g of opts.games) {
        const c = el("button", g.current ? "game-card current" : "game-card");
        c.type = "button";
        c.setAttribute("aria-pressed", String(g.current));
        c.append(el("span", "game-kicker", g.current ? "Selected" : "Play this"), el("span", "game-title", g.title));
        if (!g.current) c.addEventListener("click", g.onClick);
        row.append(c);
      }
      this.introActions.append(row);
    }
    this.introFoot.textContent = opts.foot ?? "";
    if (opts.orb !== undefined) this.showOrb(opts.orb, this.introOrbSlot);
    this.introActions.querySelector<HTMLElement>("button")?.focus();
  }

  private showOrb(state: OrbState | null, slot: HTMLElement): void {
    if (state === null) {
      this.orb.show(null);
      this.orb.canvas.remove();
      return;
    }
    if (this.orb.canvas.parentElement !== slot) slot.append(this.orb.canvas);
    this.orb.show(state);
  }

  // ---- GameView ----

  setQuestion(opts: { kicker?: string; text: string; sub?: string }): void {
    if (this.act === "warmup") {
      this.showIntro(opts.text, { orb: undefined });
      return;
    }
    this.kicker.textContent = opts.kicker ?? "";
    this.kicker.hidden = !opts.kicker;
    if (this.qText.textContent !== opts.text) {
      this.qText.classList.remove("in");
      this.qText.textContent = opts.text;
      void this.qText.offsetWidth;
      this.qText.classList.add("in");
    }
  }

  setStepProgress(): void {
    // Deliberately nothing: the onboarding shows one line and nothing else.
  }

  showReady(text: string, onStart: () => void): void {
    this.showIntro(text, { button: { label: "Start", onClick: onStart }, orb: null });
  }

  setAnswers(list: readonly AnswerSpec[]): void {
    this.pins.innerHTML = "";
    this.answers = new Map();
    this.activeId = null;
    this.focusId = null;
    for (const s of this.spots.values()) {
      s.node.classList.remove("in-use", "focus", "right", "wrong");
      s.node.style.removeProperty("--lit");
    }
    for (const spec of list) {
      const pin = el("button", "pin");
      pin.type = "button";
      if (spec.cue) pin.append(el("span", "cue", spec.cue));
      pin.append(el("span", "text", spec.text));
      pin.addEventListener("click", () => this.onAnswerClick(spec.id));
      this.pins.append(pin);
      const spot = spotFor(spec.point);
      if (spot) this.spots.get(spot)?.node.classList.add("in-use");
      this.answers.set(spec.id, { spec, pin, spot });
    }
    this.applyFocus(0);
    this.placePins();
    requestAnimationFrame(() => this.placePins());
  }

  markAnswer(id: string, state: AnswerState): void {
    const a = this.answers.get(id);
    if (!a) return;
    if (state === "active") this.activeId = id;
    else if (this.activeId === id) {
      this.activeId = null;
      a.pin.style.setProperty("--dwell", "0");
    }
    a.pin.classList.toggle("dwelling", state === "active");
    a.pin.classList.toggle("right", state === "right");
    a.pin.classList.toggle("wrong", state === "wrong");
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
    if (reducedMotion() || this.act === "warmup") return;
    const p = sceneParallax(head);
    const f = (v: number): string => (Math.round(v * 100) / 100 + 0).toFixed(2);
    this.diorama.style.transform = `translate(${f(p.diorama.x)}%, ${f(p.diorama.y)}%) rotateX(${f(p.diorama.rotX)}deg) rotateY(${f(p.diorama.rotY)}deg)`;
    if (this.answers.size > 0) this.placePins();
  }

  setDwell(fill: number): void {
    const v = Math.min(1, Math.max(0, fill));
    this.ringFill.style.strokeDashoffset = String(289 * (1 - v));
    const a = this.activeId ? this.answers.get(this.activeId) : undefined;
    a?.pin.style.setProperty("--dwell", v.toFixed(3));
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
    a.pin.classList.toggle("focus", on);
    const s = a.spot ? this.spots.get(a.spot) : undefined;
    s?.node.classList.toggle("focus", on);
  }

  private applyFocus(level: number): void {
    const v = Math.min(1, Math.max(0, level)).toFixed(3);
    this.app.style.setProperty("--focus", v);
    this.app.classList.toggle("has-focus", level > 0);
    const a = this.focusId ? this.answers.get(this.focusId) : undefined;
    a?.pin.style.setProperty("--lit", v);
    const s = a?.spot ? this.spots.get(a.spot) : undefined;
    s?.node.style.setProperty("--lit", v);
  }

  setWaiting(waiting: Waiting | null): void {
    if (waiting === null) {
      this.showOrb(null, this.introOrbSlot);
      return;
    }
    this.showOrb(ORB_FOR[waiting], waiting === "next" ? this.nextOrbSlot : this.introOrbSlot);
  }

  setAct(act: Act): void {
    this.act = act;
    const light = lightingFor(this.scene, act);
    if (light) {
      this.diorama.dataset["light"] = light;
      this.app.dataset["light"] = light;
    }
    this.app.dataset["act"] = act;
    if (act !== "warmup") this.fit();
  }

  say(text: string): void {
    this.live.textContent = text;
  }

  setHud(model: HudModel): void {
    const done = model.rows.reduce((n, r) => n + r.reps, 0);
    const plan = model.rows.reduce((n, r) => n + r.prescribedReps, 0);
    setText(this.stat, plan > 0 ? `${done} of ${plan} reps` : "");
  }

  setHead(angles: HeadAngles | null, range: SafeRange | null): void {
    if (range !== this.avatarRange && (range === null || this.avatarRange === null || !sameRange(range, this.avatarRange))) {
      this.avatarRange = range;
      this.avatar.setRange(range);
    }
    if (angles) this.avatar.setPose(angles);
    this.avatar.setTracking(angles !== null);
  }

  setHint(hint: Hint | null): void {
    if (hint === null) {
      this.hintEl.classList.remove("show");
      return;
    }
    this.hintEl.textContent = hint === "slower" ? LINES.hintSlower : LINES.hintEdge;
    this.hintEl.classList.add("show");
  }

  showPause(info: PauseInfo, actions: { onResume: () => void; onQuit: () => void; onUseKeys?: () => void }): void {
    this.live.textContent = info.detail;
    this.pauseBtn.textContent = "Resume";
    if (info.resumesItself) {
      // A safety pause: one calm line over the frozen scene; it clears itself.
      this.softPause.textContent = info.text;
      this.softPause.classList.add("show");
      this.app.classList.add("paused");
      this.panelKind = "soft";
      return;
    }
    this.showPanel((p) => {
      p.append(el("h2", undefined, info.text), el("p", undefined, info.detail));
      const row = el("div", "actions");
      if (actions.onUseKeys) row.append(this.button("Mouse or arrow keys", true, actions.onUseKeys));
      if (info.canResume) row.append(this.button("Resume", true, actions.onResume));
      row.append(this.button("Quit", false, actions.onQuit));
      p.append(row);
    });
    this.panelKind = "pause";
  }

  hidePause(): void {
    this.pauseBtn.textContent = "Pause";
    this.softPause.classList.remove("show");
    this.app.classList.remove("paused");
    if (this.panelKind === "pause") this.hidePanel();
    if (this.panelKind === "soft") this.panelKind = null;
  }

  showRetryCalibration(text: string, onRetry: () => void): void {
    this.showIntro(text, { button: { label: "Warm up again", onClick: onRetry }, links: [{ label: "Quit", onClick: () => this.onLeave() }], orb: null });
  }

  showSummary(summary: SessionSummary): void {
    const report = sessionReport(summary.record, summary.jerkPauses);
    this.showPanel((p) => {
      p.classList.add("wide", "report");
      p.append(el("h2", undefined, report.heading));
      const dl = el("dl", "report-rows");
      for (const [k, v] of report.rows) dl.append(el("dt", undefined, k), el("dd", undefined, v));
      p.append(dl);
      p.append(el("p", "small", report.note));
      if (summary.saveError) p.append(el("p", "small warn", summary.saveError));
      p.append(this.chartBlock(summary.history));
      const row = el("div", "actions");
      row.append(
        this.button("Download report", true, () => {
          const url = URL.createObjectURL(new Blob([report.text], { type: "text/plain" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = `session-report-${summary.record.date.slice(0, 10)}.txt`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }),
        this.button("Print", false, () => window.print()),
        this.button("Back to the start", false, () => this.onLeave()),
      );
      p.append(row);
    });
  }

  // ---- panels (progress, load error, manual pause, summary) ----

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
      if (last?.movements) p.append(summaryTableFromRecord(last));
      p.append(this.chartBlock(history));
      const row = el("div", "actions");
      row.append(this.button("Back", true, onBack));
      p.append(row);
    });
  }

  showLoadError(text: string, onBack?: () => void): void {
    this.showIntro(text, { button: { label: onBack ? "Choose another game" : "Reload", onClick: onBack ?? (() => location.reload()) }, orb: null });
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

function sameRange(a: SafeRange, b: SafeRange): boolean {
  return a.minYaw === b.minYaw && a.maxYaw === b.maxYaw && a.minPitch === b.minPitch && a.maxPitch === b.maxPitch && a.minRoll === b.minRoll && a.maxRoll === b.maxRoll;
}

/** Which of the four spots a board point is, if any. */
function spotFor(p: BoardPoint): SpotSide | null {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  if (near(p.y, 0) && near(Math.abs(p.x), 1)) return p.x < 0 ? "left" : "right";
  if (near(p.x, 0) && near(Math.abs(p.y), 1)) return p.y < 0 ? "top" : "bottom";
  return null;
}

/** The numbers, for the end of the session only. */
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
  for (const h of ["Movement", "Prescribed", "Best last time", "Reps"]) head.append(el("th", undefined, h));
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
