import { spawn } from "node:child_process";
import { FatalForgeError } from "../core/errors.js";

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  /** Kill the command after this long. */
  timeoutMs: number;
  /** Called for each line the command writes to stderr (queue notices, progress). */
  onStderrLine?: (line: string) => void;
}

/** Runs a program (no shell) and collects its output. Injected so tests never start a process. */
export type Exec = (command: string, args: readonly string[], options: ExecOptions) => Promise<ExecResult>;

export const nodeExec: Exec = (command, args, { timeoutMs, onStderrLine }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let pending = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => {
      const text = d.toString("utf8");
      stderr = (stderr + text).slice(-4000);
      pending += text;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) onStderrLine?.(l.trim());
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        err.code === "ENOENT"
          ? new FatalForgeError(`${command} was not found on PATH. Install it, or use --provider gemini.`)
          : err,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (pending.trim()) onStderrLine?.(pending.trim());
      if (timedOut) return reject(new Error(`${command} timed out after ${Math.round(timeoutMs / 1000)}s`));
      if (code !== 0) return reject(new Error(`${command} failed (exit ${code}): ${stderr.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`));
      resolve({ stdout, stderr });
    });
  });
