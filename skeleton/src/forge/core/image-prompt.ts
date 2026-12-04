import type { Images } from "../recipe-format.js";

export type ImageKey = keyof Images;

/** Shared style sentence from .kiro/skills/make-art. Keep in sync with that skill. */
export const STYLE_SENTENCE =
  "An old wooden Ouija spirit board, warm candlelight, soft fog, a friendly little ghost, " +
  "cute-spooky Halloween illustration, cozy and inviting, hand-painted texture, muted warm palette.";

export const NO_TEXT_CLAUSE =
  "No letters, no numbers, no words, no writing, no text of any kind anywhere in the image. " +
  "Not scary, not gory, warm and friendly.";

export interface ImageSpec {
  key: ImageKey;
  /** File stem inside images/. */
  file: string;
  /** Folder under skeleton/assets/ holding the shared scene art for this slot. */
  sharedDir: string;
  aspectRatio: "3:2" | "1:1";
  subject: string;
}

export const IMAGE_SPECS: readonly ImageSpec[] = [
  { key: "board", sharedDir: "board-top", file: "board", aspectRatio: "3:2", subject: "A blank wooden Ouija board seen from directly above, filling the whole frame, ornate carved border, aged brass corners, empty surface" },
  { key: "cover", sharedDir: "cover", file: "cover", aspectRatio: "3:2", subject: "A cozy cover scene: a friendly little ghost hovering beside a blank old wooden Ouija board by candlelight, inviting and playful" },
  { key: "planchette", sharedDir: "planchette", file: "planchette", aspectRatio: "1:1", subject: "A single small wooden Ouija planchette with a round clear glass window in the middle, seen from above, centered on a plain dark background" },
  { key: "ghostCalm", sharedDir: "ghost-calm", file: "ghost-calm", aspectRatio: "1:1", subject: "A rounded friendly little ghost with big soft eyes and a calm gentle smile, floating, centered on a plain dark background" },
  { key: "ghostHappy", sharedDir: "ghost-happy", file: "ghost-happy", aspectRatio: "1:1", subject: "A rounded friendly little ghost with big soft eyes, cheering with a big happy smile and tiny raised arms, centered on a plain dark background" },
  { key: "ghostOops", sharedDir: "ghost-oops", file: "ghost-oops", aspectRatio: "1:1", subject: "A rounded friendly little ghost with big soft eyes and a sheepish kind smile, tilting its head as if saying nevermind, centered on a plain dark background" },
  { key: "ghostSlow", sharedDir: "ghost-slow", file: "ghost-slow", aspectRatio: "1:1", subject: "A rounded friendly little ghost with big soft eyes, one hand raised in a gentle slow-down gesture, soft reassuring smile, centered on a plain dark background" },
];

export function buildImagePrompt(subject: string, themeMotifs: string): string {
  return `${STYLE_SENTENCE} ${subject}. Subtle decorative motifs inspired by: ${themeMotifs}. ${NO_TEXT_CLAUSE}`;
}

export function buildStyleRubricPrompt(subject: string): string {
  return [
    "You are checking a generated game illustration. Answer with JSON only: {\"passed\": boolean, \"reason\": string}.",
    `Intended subject: ${subject}.`,
    "Pass only if ALL are true:",
    "1. The subject is clearly recognizable and the image is sharp, not garbled or cropped badly.",
    "2. The style is cute-spooky and cozy: old wood, warm candlelight, muted warm palette, hand-painted look.",
    "3. There are NO letters, numbers, words, or symbols that look like writing anywhere.",
    "4. Nothing scary, gory, or disturbing.",
    "If it fails, put the main reason in `reason` in one short sentence.",
  ].join("\n");
}
