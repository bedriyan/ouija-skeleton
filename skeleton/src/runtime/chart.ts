/**
 * Progress chart: reps per session (bars) and the largest angle reached per
 * session (line). It is a progress indicator for the player, not a
 * clinical measurement, and the label says so.
 */

import { largestAngle, type SessionRecord } from "./session-record.js";

export const CHART_LABEL = "Progress indicator, not a clinical measurement";
const MAX_SESSIONS = 12;

export interface ChartPoint {
  readonly label: string;
  readonly value: number;
}

export interface ChartModel {
  readonly reps: readonly ChartPoint[];
  readonly angle: readonly ChartPoint[];
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "?" : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** The most recent sessions, oldest first. */
export function chartModel(records: readonly SessionRecord[]): ChartModel {
  const recent = [...records].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_SESSIONS);
  return {
    reps: recent.map((r) => ({ label: shortDate(r.date), value: r.reps })),
    angle: recent.map((r) => ({ label: shortDate(r.date), value: largestAngle(r.maxAngles) })),
  };
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** SVG markup for one series. `kind` picks bars or a line. Text is escaped. */
export function renderSeriesSvg(points: readonly ChartPoint[], kind: "bars" | "line", title: string, unit: string): string {
  const W = 480;
  const H = 170;
  const pad = { l: 44, r: 14, t: 14, b: 30 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const top = Math.max(1, ...points.map((p) => p.value));
  const niceTop = top <= 10 ? Math.ceil(top) : Math.ceil(top / 5) * 5;
  const y = (v: number): number => pad.t + ih - (v / niceTop) * ih;
  const step = points.length > 0 ? iw / points.length : iw;
  const x = (i: number): number => pad.l + step * (i + 0.5);

  const parts: string[] = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${title}. ${CHART_LABEL}`)}" xmlns="http://www.w3.org/2000/svg">`);
  parts.push(`<line x1="${pad.l}" y1="${y(0)}" x2="${W - pad.r}" y2="${y(0)}" stroke="#b9bcc8" stroke-opacity="0.5"/>`);
  parts.push(`<line x1="${pad.l}" y1="${y(niceTop)}" x2="${W - pad.r}" y2="${y(niceTop)}" stroke="#b9bcc8" stroke-opacity="0.18"/>`);
  parts.push(`<text x="${pad.l - 6}" y="${y(niceTop) + 5}" text-anchor="end" font-size="14" fill="#f4f2ee">${niceTop}</text>`);
  parts.push(`<text x="${pad.l - 6}" y="${y(0) + 5}" text-anchor="end" font-size="14" fill="#f4f2ee">0</text>`);
  if (points.length === 0) {
    parts.push(`<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="18" fill="#b9bcc8">No sessions yet</text>`);
  } else if (kind === "bars") {
    const bw = Math.min(40, step * 0.6);
    points.forEach((p, i) => {
      parts.push(`<rect x="${x(i) - bw / 2}" y="${y(p.value)}" width="${bw}" height="${y(0) - y(p.value)}" rx="4" fill="#ffb866"/>`);
    });
  } else {
    const pts = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
    parts.push(`<polyline points="${pts}" fill="none" stroke="#ffb866" stroke-width="3" stroke-linejoin="round"/>`);
    points.forEach((p, i) => parts.push(`<circle cx="${x(i)}" cy="${y(p.value)}" r="5" fill="#f4f2ee"/>`));
  }
  points.forEach((p, i) => {
    parts.push(`<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="13" fill="#b9bcc8">${esc(p.label)}</text>`);
  });
  if (unit) parts.push(`<text x="${W - pad.r}" y="12" text-anchor="end" font-size="13" fill="#b9bcc8">${esc(unit)}</text>`);
  parts.push("</svg>");
  return parts.join("");
}
