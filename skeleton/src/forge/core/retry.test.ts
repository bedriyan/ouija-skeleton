import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FatalForgeError } from "./errors.js";
import { buildForgeLog } from "./forge-log.js";
import { initialRetryState, isExhausted, nextRetryState, runWithRetries, type RejectionEvent } from "./retry.js";

describe("nextRetryState", () => {
  it("never exceeds max attempts and resolves exactly as specified", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...(["accepted", "rejected"] as const)), { maxLength: 8 }), fc.integer({ min: 1, max: 5 }), (results, max) => {
        let s = initialRetryState();
        for (const r of results) s = nextRetryState(s, r, max);
        expect(s.attempts).toBeLessThanOrEqual(max);
        const firstAccept = results.findIndex((r) => r === "accepted");
        const acceptedInTime = firstAccept !== -1 && firstAccept + 1 <= max;
        if (acceptedInTime) expect(s.outcome).toBe("accepted");
        else if (results.length >= max) {
          expect(s.outcome).toBe("fell-back");
          expect(isExhausted(s)).toBe(true);
        } else expect(s.outcome).toBe("pending");
      }),
    );
  });
});

describe("runWithRetries", () => {
  it("always resolves within max attempts, whatever the attempt does", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom("ok", "reject", "throw"), { minLength: 1, maxLength: 6 }), async (script) => {
        let calls = 0;
        const events: RejectionEvent[] = [];
        const r = await runWithRetries(
          async () => {
            const step = script[Math.min(calls++, script.length - 1)];
            if (step === "throw") throw new Error("boom");
            return step === "ok" ? { ok: true as const, value: calls } : { ok: false as const, reason: "bad" };
          },
          { onRejection: (e) => events.push(e) },
        );
        expect(calls).toBeLessThanOrEqual(3);
        const firstOk = script.slice(0, 3).indexOf("ok");
        if (firstOk !== -1) {
          expect(r.status).toBe("accepted");
          expect(events).toHaveLength(firstOk);
        } else {
          expect(r.status).toBe("fell-back");
          expect(events).toHaveLength(3);
          expect(events.filter((e) => e.outcome === "fell-back")).toHaveLength(1);
          expect(events[2]?.outcome).toBe("fell-back");
        }
      }),
    );
  });
  it("lets fatal errors through and sanitizes other error text", async () => {
    await expect(runWithRetries(async () => { throw new FatalForgeError("no key"); })).rejects.toBeInstanceOf(FatalForgeError);
    const events: RejectionEvent[] = [];
    await runWithRetries(async () => { throw new Error("SECRET123 leaked"); }, { onRejection: (e) => events.push(e), sanitize: (s) => s.replace("SECRET123", "[redacted]") });
    expect(events.every((e) => !e.reason.includes("SECRET123"))).toBe(true);
  });
});

describe("buildForgeLog", () => {
  it("has one entry per rejection, copied faithfully, and consistent counts", () => {
    const entry = fc.record({
      stage: fc.constantFrom(...(["prescription", "question", "image", "audio"] as const)),
      itemId: fc.string(),
      attempt: fc.integer({ min: 1, max: 3 }),
      reason: fc.string(),
      outcome: fc.constantFrom(...(["retried", "fell-back"] as const)),
    });
    const result = fc.record({
      stage: fc.constantFrom(...(["question", "image", "audio"] as const)),
      itemId: fc.string(),
      attempts: fc.integer({ min: 1, max: 3 }),
      final: fc.constantFrom(...(["accepted", "fell-back"] as const)),
    });
    fc.assert(
      fc.property(fc.array(entry, { maxLength: 10 }), fc.array(result, { maxLength: 10 }), (rej, res) => {
        const log = buildForgeLog(rej, res);
        expect(log.rejections).toEqual(rej);
        expect(log.summary.rejectedAttempts).toBe(rej.length);
        expect(log.summary.accepted + log.summary.fellBack).toBe(res.length);
        expect(JSON.parse(JSON.stringify(log))).toEqual(log);
      }),
    );
  });
});
