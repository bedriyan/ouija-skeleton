/**
 * Browser sound for the runtime: the named slots, the looping whisper, and
 * lines read aloud.
 *
 * - Slots (`correct`, `wrong`, `edgeWarning`, `whisper`) play the recipe's
 *   file when it has one, otherwise a built-in soft synthesized sound.
 * - A Line plays its audio file if it has one, otherwise the browser's
 *   speech synthesis reads its text in the recipe's language. If neither
 *   is available the text on screen is all there is.
 * - Nothing starts before `unlock()` (called from a button click), every
 *   sound fades, and levels stay gentle.
 */

import type { SoundPort, SoundSlotName } from "./game-session.js";
import type { Line, Recipe } from "./recipe.js";
import { SYNTH_RATE, synthCorrect, synthEdgeWarning, synthWhisper, synthWrong } from "./synth.js";

/** Recorded ghost clips and the browser voice sit below full scale so they are never loud. */
const CLIP_VOLUME = 0.55;
const SYNTH_VOLUME = 0.6;
const MASTER = 0.8;
const WHISPER_MAX = 0.6;
const WHISPER_TIME_CONSTANT = 0.35;

export class WebAudioSounds implements SoundPort {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private whisperGain: GainNode | null = null;
  private whisperSrc: AudioBufferSourceNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private lineAudio: HTMLAudioElement | null = null;
  private muted = false;
  private lineToken = 0;

  constructor(
    private readonly recipe: Recipe,
    private readonly url: (path: string) => string,
  ) {}

  /** Start audio. Must be called from a player gesture (a click). */
  async unlock(): Promise<void> {
    if (this.ctx) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : MASTER;
    master.connect(ctx.destination);
    this.master = master;
    await ctx.resume().catch(() => undefined);

    const files = this.recipe.sounds ?? {};
    const synth: Record<string, () => Float32Array> = {
      whisper: () => synthWhisper(),
      correct: () => synthCorrect(),
      wrong: () => synthWrong(),
      edgeWarning: () => synthEdgeWarning(),
    };
    await Promise.all(
      Object.entries(synth).map(async ([name, make]) => {
        const path = (files as Record<string, string | undefined>)[name];
        let buf: AudioBuffer | null = null;
        if (path) {
          try {
            const res = await fetch(this.url(path));
            buf = await ctx.decodeAudioData(await res.arrayBuffer());
          } catch {
            buf = null;
          }
        }
        if (!buf) {
          const data = make();
          buf = ctx.createBuffer(1, data.length, SYNTH_RATE);
          buf.getChannelData(0).set(data);
        }
        this.buffers.set(name, buf);
      }),
    );
    this.startWhisper();
  }

  private startWhisper(): void {
    const { ctx, master } = this;
    const buf = this.buffers.get("whisper");
    if (!ctx || !master || !buf) return;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(master);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    src.start();
    this.whisperGain = gain;
    this.whisperSrc = src;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stopSpeech();
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : MASTER, this.ctx.currentTime, 0.1);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  slot(name: SoundSlotName): void {
    const { ctx, master } = this;
    const buf = this.buffers.get(name);
    if (!ctx || !master || !buf || this.muted) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    // Short fade-in so even a recipe's own file cannot start with a click.
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.04);
    src.connect(g).connect(master);
    src.start();
  }

  whisper(level: number): void {
    const { ctx, whisperGain } = this;
    if (!ctx || !whisperGain) return;
    const target = Math.min(1, Math.max(0, level)) * WHISPER_MAX;
    whisperGain.gain.setTargetAtTime(target, ctx.currentTime, WHISPER_TIME_CONSTANT);
  }

  /**
   * Play a line, one voice at a time. A line with a recorded file plays only
   * that file (never also the browser voice); a line without one is read with
   * speech synthesis (`synth: false` only shows the text). A new line waits for
   * the one playing to finish; of several waiting lines only the latest is
   * kept. `interrupt: true` cuts the current line first (safety pauses).
   * Settles when the line has finished, failed, or been dropped or cut off.
   */
  speak(line: Line, opts: { synth?: boolean; interrupt?: boolean } = {}): Promise<void> {
    if (this.muted) return Promise.resolve();
    if (opts.interrupt) this.stopSpeech();
    return new Promise<void>((resolve) => {
      for (const dropped of this.queue.splice(0)) dropped.resolve();
      this.queue.push({ line, synth: opts.synth ?? true, resolve });
      this.pump();
    });
  }

  private queue: Array<{ line: Line; synth: boolean; resolve: () => void }> = [];
  private playing = false;

  private pump(): void {
    if (this.playing) return;
    const next = this.queue.shift();
    if (!next) return;
    this.playing = true;
    const token = ++this.lineToken;
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (finished || token !== this.lineToken) return;
      finished = true;
      clearTimeout(timer);
      this.settle = null;
      this.playing = false;
      next.resolve();
      this.pump();
    };
    this.settle = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      next.resolve();
    };
    // A voice that never reports its end must not block every later line.
    timer = setTimeout(done, 25000);
    if (next.line.audio) {
      const audio = new Audio(this.url(next.line.audio));
      audio.volume = CLIP_VOLUME;
      audio.onended = done;
      audio.onerror = done;
      this.lineAudio = audio;
      // A clip that will not play is skipped; it is never read aloud as well.
      void audio.play().catch(done);
      return;
    }
    if (next.synth) this.speakText(next.line.text, done);
    else done();
  }

  private settle: (() => void) | null = null;

  private speakText(text: string, done: () => void): void {
    if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") {
      done();
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.recipe.language ?? "en";
    u.rate = 0.9;
    u.pitch = 1.1;
    u.volume = SYNTH_VOLUME;
    u.onend = done;
    u.onerror = done;
    speechSynthesis.speak(u);
  }

  stopSpeech(): void {
    this.lineToken += 1;
    if (this.lineAudio) {
      this.lineAudio.onended = null;
      this.lineAudio.pause();
      this.lineAudio = null;
    }
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    const settle = this.settle;
    this.settle = null;
    this.playing = false;
    settle?.();
    for (const dropped of this.queue.splice(0)) dropped.resolve();
  }

  silence(): void {
    this.stopSpeech();
    this.whisper(0);
  }

  dispose(): void {
    this.silence();
    this.whisperSrc?.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
