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
   * Play a line: its recorded file, or speech synthesis (`synth: false` skips
   * the synthesized voice and only shows the text). Settles when the line has
   * finished, failed, or been cut off by the next line or a pause.
   */
  speak(line: Line, opts: { synth?: boolean } = {}): Promise<void> {
    this.stopSpeech();
    if (this.muted) return Promise.resolve();
    const token = ++this.lineToken;
    const synth = opts.synth ?? true;
    return new Promise<void>((resolve) => {
      this.settle = resolve;
      const done = (): void => {
        if (token !== this.lineToken) return;
        this.settle = null;
        resolve();
      };
      if (line.audio) {
        const audio = new Audio(this.url(line.audio));
        audio.volume = 0.9;
        audio.onended = done;
        this.lineAudio = audio;
        void audio.play().catch(() => {
          // The file would not play (autoplay rules or a bad file): read the text instead.
          if (token !== this.lineToken) return;
          if (synth) this.speakText(line.text, done);
          else done();
        });
        return;
      }
      if (synth) this.speakText(line.text, done);
      else done();
    });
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
    u.pitch = 1.15;
    u.volume = 0.9;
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
    settle?.();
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
