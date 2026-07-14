/**
 * zodSchemas.ts — input validation for every route.
 *
 * Why zod? Single source of truth for types + runtime checks. The
 * route handlers stay tiny, and the data going into SQLite is already
 * coerced and bounded. Numbers only, sane ranges, ISO timestamps.
 *
 * The bounds here mirror the spec:
 *   voltages 0–500V, currents 0–200A, watts 0–100kW,
 *   soc 0–100%, freq 40–80Hz, temp -40–150°C.
 */

import { z } from "zod";

/** Bounded, optional number. Accepts null, coerces strings, rejects NaN. */
function boundedNum(min: number, max: number, label: string) {
  return z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    z.union([
      z.null(),
      z.coerce.number()
        .finite(`${label} must be finite`)
        .min(min, `${label} below ${min}`)
        .max(max, `${label} above ${max}`),
    ]),
  );
}

const nullableShortString = z
  .preprocess((v) => (v === "" ? null : v), z.union([z.null(), z.string().max(64)]))
  .optional();

/** A single telemetry record as it arrives over the wire. */
export const TelemetryInput = z.object({
  inverter_id: z.coerce.number().int().positive().optional(),
  ts:          z.string().datetime({ offset: true }).optional(),
  solar_v:      boundedNum(0, 500,  "solar_v"),
  solar_a:      boundedNum(0, 200,  "solar_a"),
  solar_w:      boundedNum(0, 100000, "solar_w"),
  battery_v:    boundedNum(0, 500,  "battery_v"),
  battery_a:    boundedNum(-200, 200, "battery_a"),     // charge (+), discharge (−)
  battery_w:    boundedNum(-100000, 100000, "battery_w"), // charge (+), discharge (−)
  battery_soc:  boundedNum(0, 100,  "battery_soc"),
  inverter_w:   boundedNum(0, 100000, "inverter_w"),
  load_w:       boundedNum(0, 100000, "load_w"),
  grid_w:       boundedNum(-100000, 100000, "grid_w"),  // grid_w can be negative (export)
  frequency_hz: boundedNum(40, 80,  "frequency_hz"),
  panel_temp_c: boundedNum(-40, 150, "panel_temp_c"),
  weather:      nullableShortString,
  source:       nullableShortString,
}).passthrough();

/** Ingest accepts one record or an array. */
export const TelemetryInputLoose = z.union([TelemetryInput, z.array(TelemetryInput)]);

/** Inverter CRUD. */
export const InverterInput = z.object({
  name:    z.string().min(1).max(120),
  model:   z.string().max(120).nullable().optional(),
  driver:  z.string().max(64).nullable().optional(),
  host:    z.string().max(255).nullable().optional(),
  port:    z.preprocess((v) => (v === "" || v === undefined ? null : v), z.union([z.null(), z.coerce.number().int().min(1).max(65535)])),
  unit_id: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.union([z.null(), z.coerce.number().int().min(1).max(255)])),
});

/** Login + setup. */
export const PasswordInput = z.object({
  password: z.string().min(4).max(256),
});

/** AI analyze. */
export const AiAnalyzeInput = z.object({
  range:    z.enum(["24h", "7d", "30d"]).default("24h"),
  question: z.string().max(2000).optional(),
});

/** Telemetry query string. */
export const TelemetryQuery = z.object({
  from:      z.string().datetime({ offset: true }).optional(),
  to:        z.string().datetime({ offset: true }).optional(),
  inverter:  z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int().positive().optional()),
  limit:     z.preprocess((v) => (v === "" || v === undefined ? 1000 : v), z.coerce.number().int().min(1).max(10000).default(1000)),
  afterId:   z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int().min(0).optional()),
});
