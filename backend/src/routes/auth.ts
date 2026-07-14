/**
 * routes/auth.ts — POST /api/auth/setup, POST /api/auth/login
 */

import { Router, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { Auth } from "../auth.js";
import { PasswordInput } from "../zodSchemas.js";
import { ah, HttpError } from "../httpError.js";

export function authRouter(auth: Auth): Router {
  const r = Router();

  // Login is the only externally brute-forceable surface. Setup can only
  // run once, so it doesn't need a limiter (calling it twice just 409s).
  const loginLimiter = process.env.NODE_ENV === "test"
    ? (_req: unknown, _res: unknown, next: (e?: unknown) => void) => next()
    : rateLimit({
        windowMs: 5 * 60 * 1000,
        limit: 5,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { error: { code: "rate_limited", message: "Too many login attempts. Try again in 5 min." } },
      });

  const setup: RequestHandler = async (req, res) => {
    const { password } = PasswordInput.parse(req.body);
    const { user, token } = await auth.setup(password);
    res.json({ ok: true, token, user: scrub(user) });
  };

  const login: RequestHandler = async (req, res) => {
    const { password } = PasswordInput.parse(req.body);
    try {
      const { user, token } = await auth.login(password);
      res.json({ ok: true, token, user: scrub(user) });
    } catch (e) {
      const code = (e as { httpCode?: number })?.httpCode;
      if (code === 401) throw new HttpError(401, "invalid_credentials", "Invalid password");
      if (code === 409) throw new HttpError(409, "not_initialized", "Run /api/auth/setup first");
      throw e;
    }
  };

  r.post("/setup", ah(setup));
  r.post("/login", loginLimiter, ah(login));
  return r;
}

function scrub(u: { id: number; email: string | null; system_mode: string; utility_rate: number; system_capacity_w: number; created_at: string; updated_at: string }) {
  return {
    id: u.id,
    email: u.email,
    system_mode: u.system_mode,
    utility_rate: u.utility_rate,
    system_capacity_w: u.system_capacity_w,
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}
