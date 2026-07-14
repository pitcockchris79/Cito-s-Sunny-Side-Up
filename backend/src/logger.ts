/**
 * logger.ts — pino with a sensible dev default.
 *
 * In production we want line-delimited JSON (machine-parseable).
 * In development we pretty-print so the dev server is readable.
 *
 * If pino-pretty is not available (e.g. production deploy), we fall back
 * to the default JSON transport without crashing.
 */

import pino, { type Logger } from "pino";
import { existsSync } from "node:fs";

const isDev = process.env.NODE_ENV !== "production";
const level = process.env.LOG_LEVEL ?? (isDev ? "debug" : "info");

function buildLogger(): Logger {
  if (isDev) {
    // Try to load pino-pretty. It may not be installed everywhere.
    let transport: pino.TransportSingleOptions | undefined;
    try {
      // Resolve the pretty transport path; if missing, this throws.
      require.resolve("pino-pretty");
      transport = {
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:HH:MM:ss.l", ignore: "pid,hostname" },
      };
    } catch {
      transport = undefined;
    }
    return pino({ level, transport });
  }
  return pino({ level, base: { pid: process.pid } });
}

export const logger: Logger = buildLogger();

/** Convenience: don't spam test output. */
export function silenceForTests(): void {
  logger.level = "silent";
  if ("silent" in logger) (logger as unknown as { silent: () => void }).silent();
}

// Touch a file existence check to silence the linter in environments
// where the pretty module is not present. Cheap, but useful.
void existsSync;
