/**
 * auth.ts — JWT + bcrypt for single-user local mode.
 *
 * Why single-user? Sunny Side Up is a local-first logger that runs on
 * the homeowner's own box. There is exactly one human who needs access
 * (the owner). The "device token" model (see env.INGEST_TOKEN) covers
 * the ESP32 / phone ingest path separately, so ingest doesn't need a
 * user login.
 *
 * Setup flow:
 *   1. First boot: no user row, no LOCAL_PASSWORD_BCRYPT.
 *      POST /api/auth/setup accepts a plaintext password, hashes it,
 *      stores it, generates JWT_SECRET, writes both to .env.local,
 *      returns a JWT.
 *   2. Login: POST /api/auth/login with the same password. Returns JWT.
 *
 * JWT_SECRET is rotated on every fresh setup. If the operator wipes
 * the DB but leaves the env, the next /setup call will rewrite the
 * secret too.
 */

import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { Db, type UserRow } from "./db.js";
import { logger } from "./logger.js";

const BCRYPT_COST = 12; // ~250ms on a Pi 4, fine for one-shot login.

export type AuthedRequest = Request & { user?: UserRow };

export class Auth {
  constructor(
    private readonly db: Db,
    private readonly envPath: string,
  ) {}

  /** Hash a plaintext password with bcrypt. */
  static hash(password: string): Promise<string> {
    return bcrypt.hash(password, BCRYPT_COST);
  }

  /** Compare plaintext against a bcrypt hash. */
  static verify(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  /** Sign a JWT for the given user. */
  signToken(user: UserRow): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is not configured");
    const expiresIn = process.env.JWT_EXPIRES_IN ?? "7d";
    return jwt.sign(
      { sub: user.id, kind: "user" },
      secret,
      { expiresIn } as jwt.SignOptions,
    );
  }

  /** Verify a JWT. Throws on failure. */
  verifyToken(token: string): { sub: number; kind: string } {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is not configured");
    return jwt.verify(token, secret) as unknown as { sub: number; kind: string };
  }

  /**
   * First-run setup. Creates the user, writes a JWT secret + the bcrypt
   * hash back to .env.local, and returns a fresh JWT.
   *
   * Refuses to run if a user already exists.
   */
  async setup(plaintext: string): Promise<{ user: UserRow; token: string }> {
    if (this.db.hasUser()) {
      const err = new Error("Setup can only be run once. Use /api/auth/login.");
      (err as Error & { httpCode?: number }).httpCode = 409;
      throw err;
    }
    if (!plaintext || plaintext.length < 4) {
      const err = new Error("Password must be at least 4 characters");
      (err as Error & { httpCode?: number }).httpCode = 400;
      throw err;
    }
    const hash = await Auth.hash(plaintext);
    const user = this.db.insertUser(hash);
    const secret = process.env.JWT_SECRET || Db.newToken(32);
    this.writeEnv({ JWT_SECRET: secret, LOCAL_PASSWORD_BCRYPT: hash });
    process.env.JWT_SECRET = secret;
    process.env.LOCAL_PASSWORD_BCRYPT = hash;
    const token = this.signToken(user);
    logger.info("First-run setup complete; user created");
    return { user, token };
  }

  /**
   * Login. Reads the bcrypt hash from the env (set by /setup) and compares.
   * Falls back to the DB row if the env value is empty (e.g. .env.local
   * got nuked but the DB survived).
   */
  async login(plaintext: string): Promise<{ user: UserRow; token: string }> {
    const u = this.db.getUser();
    if (!u) {
      const err = new Error("No user is configured. Call /api/auth/setup first.");
      (err as Error & { httpCode?: number }).httpCode = 409;
      throw err;
    }
    const hash = process.env.LOCAL_PASSWORD_BCRYPT || u.password_hash;
    const ok = await Auth.verify(plaintext, hash);
    if (!ok) {
      const err = new Error("Invalid password");
      (err as Error & { httpCode?: number }).httpCode = 401;
      throw err;
    }
    // If the env lost the hash, restore it.
    if (!process.env.LOCAL_PASSWORD_BCRYPT) {
      this.writeEnv({ LOCAL_PASSWORD_BCRYPT: u.password_hash });
      process.env.LOCAL_PASSWORD_BCRYPT = u.password_hash;
    }
    return { user: u, token: this.signToken(u) };
  }

  /**
   * Express middleware: require a valid user JWT. Populates req.user.
   */
  requireUser: RequestHandler = async (req, res, next) => {
    const header = req.header("authorization") ?? "";
    const m = /^Bearer\s+(.+)$/i.exec(header);
    if (!m) {
      res.status(401).json({ error: { code: "unauthenticated", message: "Missing Bearer token" } });
      return;
    }
    try {
      const claims = this.verifyToken(m[1]);
      if (claims.kind !== "user") {
        res.status(401).json({ error: { code: "wrong_token_kind", message: "Expected user token" } });
        return;
      }
      const user = this.db.getUserById(Number(claims.sub));
      if (!user) {
        res.status(401).json({ error: { code: "user_gone", message: "User no longer exists" } });
        return;
      }
      (req as AuthedRequest).user = user;
      next();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Invalid token";
      res.status(401).json({ error: { code: "invalid_token", message: msg } });
    }
  };

  /**
   * Express middleware: require the device INGEST_TOKEN. No DB hit, no
   * JWT. Designed for ESP32 / phone on the LAN.
   */
  requireIngestToken: RequestHandler = (req, res, next) => {
    const expected = process.env.INGEST_TOKEN;
    if (!expected) {
      res.status(503).json({ error: { code: "ingest_disabled", message: "No INGEST_TOKEN configured" } });
      return;
    }
    const header = req.header("authorization") ?? "";
    const m = /^Bearer\s+(.+)$/i.exec(header);
    if (!m || !timingSafeEqual(m[1], expected)) {
      res.status(401).json({ error: { code: "unauthenticated", message: "Invalid ingest token" } });
      return;
    }
    next();
  };

  /**
   * Update .env.local with the given KEY=VALUE pairs. Creates the file
   * if it doesn't exist. Preserves existing keys we don't touch.
   */
  private writeEnv(updates: Record<string, string>): void {
    let lines: string[] = [];
    if (fs.existsSync(this.envPath)) {
      lines = fs.readFileSync(this.envPath, "utf8").split(/\r?\n/);
    }
    const remaining = new Map(Object.entries(updates));
    const out: string[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) { out.push(raw); continue; }
      const eq = line.indexOf("=");
      if (eq <= 0) { out.push(raw); continue; }
      const key = line.slice(0, eq).trim();
      if (remaining.has(key)) {
        out.push(`${key}=${quoteIfNeeded(remaining.get(key)!)}`);
        remaining.delete(key);
      } else {
        out.push(raw);
      }
    }
    for (const [k, v] of remaining) out.push(`${k}=${quoteIfNeeded(v)}`);
    fs.mkdirSync(path.dirname(this.envPath), { recursive: true });
    fs.writeFileSync(this.envPath, out.join("\n") + "\n", { mode: 0o600 });
    logger.info({ path: this.envPath, keys: Object.keys(updates) }, "Wrote .env.local");
  }
}

function quoteIfNeeded(v: string): string {
  if (/^[A-Za-z0-9_\-./:=+]+$/.test(v)) return v;
  return `"${v.replace(/"/g, '\\"')}"`;
}

/** Constant-time string compare so we don't leak the secret via timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Re-export the request type with next signature so route files can use it.
export type AuthMiddleware = (req: AuthedRequest, res: Response, next: NextFunction) => void;
