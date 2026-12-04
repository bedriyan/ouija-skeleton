# How Kiro was used: head-motion notes

Raw material for the "How Kiro was used" write-up.

## Workflow

Requirements (EARS), design, tasks and implementation were produced in one
pass without review gates, at the user's request. The spec-task-execution
sub-agent refused every dispatch ("mark this task as in_progress"), so the
tasks were implemented directly from the spec documents.

## Bug found by the tests: setPaused could never emit a reason change

`HeadMotionEngine.setPaused` assigned `this.pauseReason = reason` and then
checked `else if (reason !== this.pauseReason)`. After the assignment the two
values are always equal, so the branch was dead code. A pause for a new reason
while already paused was silent. Symptom in the integration test: after a
`stale-pose` pause, an unreliable sample produced no `unreliable-pose` event.
Found by instrumenting `freeze()` with logs: the unreliable branch ran, but
`setPaused` emitted nothing. Fix: capture `wasReason` before assigning and emit
when `!was || wasReason !== reason`.

My first attempt at the fix did not apply (the search string was mistyped and
the script ran from the wrong directory), and the test kept failing. Checking
the file contents, not assuming the patch landed, is what exposed it.

## fast-check failures and shrunk counterexamples

1. Property 6 (calibration), real engine bug.
   Shrunk to: one reliable sample at (0,0,0) with prescription
   `{yaw:1, pitch:1, roll:1}` and the stream treated as degenerate.
   Failure: `expected -20 to be greater than or equal to -1`. The fallback
   range (yaw +/-20) ignored the prescription cap. Fix: the fallback is now
   capped by the prescription too (the more conservative value wins).

2. Property 6 (calibration), wrong test oracle.
   Same counterexample, next failure: `expected -1 to be -20`. After fix 1 the
   range is correctly -1, so the test's expectation of exactly the fallback was
   wrong. The oracle now allows a prescription-capped fallback.

3. Property 3 (smoothing), generator bug.
   Shrunk to a stream with `pitch: NaN`: `expected NaN to be greater than or
   equal to NaN`. `fc.double` produces NaN by default. Fix: `noNaN: true` in
   the shared generators. (NaN is not a possible pose value from the adapter.)

Not fast-check, but caught by tests: the purity guard flagged `window.` in
`smoothing.ts` (a field name and comments, not the DOM). Renamed to `buf`. A
jerk resume test expected the first eligible tick at 1040 ms; the correct value
is 1000 ms.
