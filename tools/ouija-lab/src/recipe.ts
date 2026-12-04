/**
 * Recipe loading for Ouija Lab.
 *
 * A recipe.json is the generated-game manifest the forge will emit
 * (skeleton/forge, still to come). The lab reads one when asked, so
 * Kiro can simulate a game straight from its recipe. The schema is
 * also what .kiro/hooks recipe validation enforces on save.
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { HeadAngles, SafeRange } from "../../../skeleton/src/angles.js";
import type { PerAxisMax } from "../../../skeleton/src/pose/types.js";
import type { SimTarget, TracePoint } from "./simulate.js";

export interface Recipe {
  readonly name: string;
  readonly game?: string;
  readonly prescription?: Partial<PerAxisMax>;
  readonly safeRange?: SafeRange;
  readonly targets: ReadonlyArray<SimTarget>;
  readonly assets?: Readonly<Record<string, string>>;
  readonly ghostLines?: Readonly<Record<string, string>>;
  readonly [k: string]: unknown;
}

const here = () => dirname(fileURLToPath(import.meta.url));
export const repoRoot = () => resolve(here(), "..", "..", "..");

export function resolveRecipePath(p: string): string {
  return resolve(repoRoot(), p);
}

export function loadRecipe(p: string): Recipe {
  const file = resolveRecipePath(p);
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error(`recipe is not a JSON object: ${file}`);
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || r.name.length === 0) throw new Error("recipe.name must be a non-empty string");
  if (!Array.isArray(r.targets) || r.targets.length === 0) throw new Error("recipe.targets must be a non-empty array");
  const targets: SimTarget[] = [];
  for (const t of r.targets as Array<Record<string, unknown>>) {
    if (typeof t.id !== "string" || t.id.length === 0) throw new Error("every recipe target needs a non-empty id");
    const a = t.angles as Record<string, unknown> | undefined;
    if (typeof a !== "object" || a === null) throw new Error(`target ${String(t.id)} needs angles {yaw, pitch, roll} in degrees`);
    const angles: HeadAngles = {
      yaw: numOr(a.yaw, "yaw"),
      pitch: numOr(a.pitch, "pitch"),
      roll: numOr(a.roll, "roll"),
    };
    targets.push({
      id: t.id,
      angles,
      zoneRadiusDeg: typeof t.zoneRadiusDeg === "number" ? t.zoneRadiusDeg : undefined,
    });
  }
  return { ...r, name: r.name, targets } as Recipe;
}

function numOr(v: unknown, axis: string): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  throw new Error(`target angle ${axis} must be a finite number (degrees)`);
}

/** Gentle 30 Hz trace helpers so callers can describe movement compactly. */

export function rampTrace(
  moves: ReadonlyArray<{ to: Partial<HeadAngles>; holdMs: number; stepMs?: number }>,
): TracePoint[] {
  const out: TracePoint[] = [];
  let t = 0;
  let cur: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  const push = (angles: HeadAngles) => {
    out.push({ t, yaw: angles.yaw, pitch: angles.pitch, roll: angles.roll, reliable: true });
  };
  push(cur);
  for (const m of moves) {
    const stepMs = m.stepMs ?? 100; // 100 ms per step keeps speeds gentle
    const dx = (m.to.yaw ?? cur.yaw) - cur.yaw;
    const dp = (m.to.pitch ?? cur.pitch) - cur.pitch;
    const dr = (m.to.roll ?? cur.roll) - cur.roll;
    const dist = Math.max(Math.abs(dx), Math.abs(dp), Math.abs(dr));
    const steps = Math.max(1, Math.ceil(dist / 5)); // ≤5° per step
    const start = cur;
    for (let i = 1; i <= steps; i++) {
      t += stepMs;
      cur = {
        yaw: start.yaw + (dx * i) / steps,
        pitch: start.pitch + (dp * i) / steps,
        roll: start.roll + (dr * i) / steps,
      };
      push(cur);
    }
    const holds = Math.max(1, Math.round(m.holdMs / 100));
    for (let i = 0; i < holds; i++) {
      t += 100;
      push(cur);
    }
  }
  return out;
}
