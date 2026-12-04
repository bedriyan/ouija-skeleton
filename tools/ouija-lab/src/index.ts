#!/usr/bin/env node
/**
 * ouija-lab — MCP server (stdio).
 *
 * Lets Kiro "play" a generated Ouija game with simulated head
 * movements before a human does: feed a calibration (safe range or
 * prescription, or a recipe.json), the game's targets, and a
 * head-angle trace, and get back what got selected, whether any
 * target was out of reach, and where the jerk pause and edge
 * warnings kicked in.
 *
 * Runs the real head-motion engine from skeleton/src/pose — never a
 * copy — so what Kiro experiences is what a player would. All values
 * are head angles in degrees; nothing here touches a camera.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runSimulation, checkReach } from "./simulate.js";
import { loadRecipe, rampTrace, recipeSimInput } from "./recipe.js";

const angles = z.object({
  yaw: z.number().min(-90).max(90).describe("degrees, 0 = neutral"),
  pitch: z.number().min(-90).max(90).describe("degrees, 0 = neutral"),
  roll: z.number().min(-90).max(90).describe("degrees, 0 = neutral"),
});

const safeRange = z.object({
  minYaw: z.number(),
  maxYaw: z.number(),
  minPitch: z.number(),
  maxPitch: z.number(),
  minRoll: z.number(),
  maxRoll: z.number(),
});

const prescription = z.object({
  yaw: z.number().min(0).max(90).optional(),
  pitch: z.number().min(0).max(90).optional(),
  roll: z.number().min(0).max(90).optional(),
});

const targets = z
  .array(
    z.object({
      id: z.string().optional(),
      angles,
      zoneRadiusDeg: z.number().min(0).max(45).optional().describe("activation zone radius in degrees (default 6)"),
    }),
  )
  .min(1);

const tracePoint = z.object({
  t: z.number().optional().describe("monotonic ms (default: 30 Hz spacing)"),
  yaw: z.number().min(-90).max(90),
  pitch: z.number().min(-90).max(90),
  roll: z.number().min(-90).max(90),
  reliable: z.boolean().optional().describe("false marks an unreliable pose sample (pause path)"),
});

const simConfig = z.object({
  dwellMs: z.number().optional(),
  velocityDegPerSec: z.number().optional().describe("comfortable-speed ceiling (default 120)"),
  jerkDegPerSec2: z.number().optional(),
  stalenessMs: z.number().optional(),
  edgeBandFraction: z.number().optional(),
  resumeMs: z.number().optional(),
});

const server = new McpServer({ name: "ouija-lab", version: "0.1.0" });

/** Shared target/range resolution: inline input, or a recipe.json path. */
async function resolveInput(args: {
  recipePath?: string;
  questionId?: string;
  safeRange?: z.infer<typeof safeRange>;
  prescription?: z.infer<typeof prescription>;
  targets?: z.infer<typeof targets>;
}) {
  let range = args.safeRange;
  let presc = args.prescription;
  let tgts = args.targets;
  if (args.recipePath) {
    const sim = recipeSimInput(loadRecipe(args.recipePath), { safeRange: args.safeRange, questionId: args.questionId });
    range ??= sim.safeRange;
    presc ??= sim.prescription;
    tgts ??= [...sim.targets];
  }
  if (!tgts || tgts.length === 0) {
    throw new Error("give me targets (inline) or a recipePath to a game in the current recipe format");
  }
  return { range, presc, tgts };
}

server.registerTool(
  "simulate_game",
  {
    description:
      "Play a generated Ouija game with simulated head movements (angles in degrees). " +
      "Give the calibration (safeRange, prescription, calibrateFromTrace, or a recipePath), the game's targets, " +
      "and a head-angle trace. Returns: the safe range actually adopted (with conservative choices), per-target " +
      "requested-vs-placed angles (out-of-reach targets and clamped axes), which targets got selected and when, " +
      "dwell progress, where the jerk pause kicked in and when play resumed, and where edge warnings fired " +
      "(axis + ghost cue). Uses the real head-motion engine from skeleton/src/pose.",
    inputSchema: {
      recipePath: z.string().optional().describe("repo-relative path to a generated game's recipe.json (current recipe format). Targets come from the runtime's layout; ids are <questionId>/<optionId>"),
      questionId: z.string().optional().describe("with recipePath: only this question's targets"),
      safeRange: safeRange.optional(),
      prescription: prescription.optional().describe("per-axis prescribed maximums in degrees (physiotherapist)"),
      calibrateFromTrace: z
        .boolean()
        .optional()
        .describe("derive the safe range by running the real calibration over the trace"),
      targets: targets.optional(),
      trace: z.array(tracePoint).min(1).optional().describe("head-angle trace to replay, degrees"),
      traceMoves: z
        .array(
          z.object({
            to: angles.partial().optional().describe("destination angles (unspecified axes stay)"),
            holdMs: z.number().optional().describe("hold time at the destination (default 0)"),
          }),
        )
        .optional()
        .describe("compact alternative to trace: gentle moves, auto-converted to a 30 Hz trace"),
      config: simConfig.optional(),
    },
  },
  async (args) => {
    const { range, presc, tgts } = await resolveInput(args);
    let trace = args.trace;
    if (!trace && args.traceMoves) {
      trace = rampTrace(args.traceMoves.map((m) => ({ to: m.to ?? {}, holdMs: m.holdMs ?? 0 })));
    }
    if (!trace) throw new Error("give me a trace (or traceMoves)");
    const report = runSimulation({
      safeRange: range,
      prescription: presc,
      calibrateFromTrace: args.calibrateFromTrace,
      targets: tgts,
      trace,
      config: args.config,
    });
    return {
      content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
      structuredContent: report as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "check_targets",
  {
    description:
      "Check a game's targets against a calibration without simulating: reports the real clamped placement " +
      "per target, which axes were clamped, and which targets were out of reach. Give safeRange/prescription " +
      "or a recipePath, plus targets.",
    inputSchema: {
      recipePath: z.string().optional(),
      questionId: z.string().optional(),
      safeRange: safeRange.optional(),
      prescription: prescription.optional(),
      targets: targets.optional(),
    },
  },
  async (args) => {
    const { range, presc, tgts } = await resolveInput(args);
    const report = checkReach({ safeRange: range, prescription: presc, targets: tgts });
    return {
      content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
      structuredContent: report as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "calibrate",
  {
    description:
      "Run the real calibration over a head-angle trace: returns the calibrated safe range, which axes fell " +
      "back to conservative defaults, and every conservative choice recorded (prescription caps).",
    inputSchema: {
      prescription: prescription.optional(),
      trace: z.array(tracePoint).min(1).describe("calibration-walk trace (gentle turns through the comfortable range)"),
    },
  },
  async (args) => {
    const report = runSimulation({
      calibrateFromTrace: true,
      prescription: args.prescription,
      targets: [{ id: "noop", angles: { yaw: 0, pitch: 0, roll: 0 }, zoneRadiusDeg: 45 }],
      trace: args.trace,
    });
    const out = {
      safeRange: report.safeRange,
      fallbackAxes: report.fallbackAxes,
      conservativeChoices: report.conservativeChoices,
      tracePoints: report.tracePoints,
    };
    return {
      content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
      structuredContent: out as unknown as Record<string, unknown>,
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main().catch((err) => {
  console.error("ouija-lab failed to start:", err);
  process.exit(1);
});
