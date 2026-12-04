export const AXES = ["yaw", "pitch", "roll"] as const;
export type Axis = (typeof AXES)[number];

export interface Movement {
  axis: Axis;
  /** Prescribed amplitude each side of neutral, in head-angle degrees. */
  amplitudeDeg: number;
  reps: number;
  dwellSeconds: number;
}

export type Audience = "child" | "adult" | "senior";

export interface AmbiguityNote {
  field: string;
  choice: string;
  reason: string;
}

export function isAxis(value: unknown): value is Axis {
  return typeof value === "string" && (AXES as readonly string[]).includes(value);
}
