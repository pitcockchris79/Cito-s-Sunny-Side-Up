/**
 * httpError.ts — tiny error helper so every endpoint can throw and the
 * central handler turns it into a JSON error envelope. Keeps stack
 * traces out of prod responses.
 */

import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.js";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: "not_found", message: `No route for ${req.method} ${req.path}` } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  // Zod validation failure
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "validation_error",
        message: "Request body or query failed validation",
        details: err.issues.map(i => ({ path: i.path.join("."), message: i.message })),
      },
    });
    return;
  }
  // Our own HttpError
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  // Some route threw with httpCode attached (auth.ts uses this pattern)
  const httpCode = (err as { httpCode?: number })?.httpCode;
  if (typeof httpCode === "number") {
    res.status(httpCode).json({ error: { code: "request_failed", message: err instanceof Error ? err.message : String(err) } });
    return;
  }
  // Unknown
  const msg = err instanceof Error ? err.message : String(err);
  logger.error({ err, path: req.path, method: req.method }, "Unhandled error");
  if (process.env.NODE_ENV === "production") {
    res.status(500).json({ error: { code: "internal_error", message: "Internal server error" } });
  } else {
    res.status(500).json({ error: { code: "internal_error", message: msg, stack: err instanceof Error ? err.stack : undefined } });
  }
};

/** Async route helper so thrown errors hit errorHandler. */
export const ah = <T extends RequestHandler>(fn: T): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
