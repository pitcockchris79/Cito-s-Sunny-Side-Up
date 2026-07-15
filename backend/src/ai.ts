/**
 * ai.ts — thin wrapper around the Google Generative AI API.
 *
 * Why no SDK? The official @google/genai SDK is a heavy install. For
 * this backend we only need one POST to one model with a JSON prompt.
 * Using fetch keeps the dependency tree small and lets us degrade
 * gracefully when the key is missing.
 *
 * Contract:
 *   - analyze({ telemetry, systemCapacityW, question, range }):
 *     returns { ok: true, summary, suggestions[], anomalies[] }
 *     or { ok: false, error: 'no_key' | 'api_error' | 'parse_error', detail? }
 *
 *   The shape is intentionally small: {summary, suggestions, anomalies}.
 *   The frontend renders the summary as Markdown and the lists as bullet
 *   chips. We do not stream the response.
 */

import { logger } from "./logger.js";
import type { TelemetryRow } from "./db.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

// Models tried in order. We use whichever the user's key actually has
// access to. As of 2026-07, gemini-2.0-flash is widely available; older
// 1.5 models may still work for some keys but are being deprecated.
const MODEL_FALLBACKS = ["gemini-2.0-flash", "gemini-1.5-flash", "gemini-1.5-pro"];

export type AiOk = {
  ok: true;
  summary: string;
  suggestions: string[];
  anomalies: string[];
  model: string;
  generatedAt: string;
};
export type AiErr = { ok: false; error: "no_key" | "api_error" | "parse_error" | "no_data"; detail?: string };
export type AiResult = AiOk | AiErr;

export class AiClient {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
  ) {}

  hasKey(): boolean {
    return Boolean(this.apiKey);
  }

  async analyze(input: {
    telemetry: TelemetryRow[];
    systemCapacityW?: number;
    question?: string;
    range: "24h" | "7d" | "30d";
  }): Promise<AiResult> {
    if (!this.apiKey) return { ok: false, error: "no_key" };
    if (!input.telemetry || input.telemetry.length === 0) {
      return { ok: false, error: "no_data", detail: "No telemetry in range" };
    }

    const agg = aggregate(input.telemetry, input.systemCapacityW ?? 4000);
    const sample = input.telemetry.slice(-30); // last 30 rows; cheap
    const prompt = buildPrompt({ ...agg, sample, range: input.range, question: input.question });

    const body = JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: "application/json",
      },
      systemInstruction: {
        role: "system",
        parts: [{
          text: "You are Sunny Side Up, a concise solar inverter diagnostic assistant. Respond ONLY with valid JSON matching: {\"summary\": string, \"suggestions\": string[], \"anomalies\": string[]}. Use plain language, no Markdown.",
        }],
      },
    });

    // Try the configured model first; on 404 (model not available for this key)
    // fall back through known alternatives. We don't waste time on other status
    // codes — those will fail the same way for any model.
    const candidates = Array.from(new Set([this.model, ...MODEL_FALLBACKS]));
    let lastErr: { status: number; body: string; model: string } | null = null;
    for (const candidate of candidates) {
      const candidateUrl = `${ENDPOINT}/${encodeURIComponent(candidate)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      try {
        const res = await fetch(candidateUrl, { method: "POST", headers: { "content-type": "application/json" }, body });
        if (res.status === 404) {
          const errBody = await safeText(res);
          logger.warn({ model: candidate, status: 404, body: errBody.slice(0, 200) }, "Gemini model not found, trying next");
          lastErr = { status: 404, body: errBody, model: candidate };
          continue;
        }
        if (!res.ok) {
          const errBody = await safeText(res);
          logger.warn({ model: candidate, status: res.status, body: errBody }, "Gemini call failed");
          return { ok: false, error: "api_error", detail: `HTTP ${res.status} from ${candidate}` };
        }
        const json = await res.json() as GeminiResponse;
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const parsed = safeParseJson(text);
        if (!parsed) {
          logger.warn({ model: candidate, text: text.slice(0, 500) }, "Gemini returned unparseable JSON");
          return { ok: false, error: "parse_error", detail: text.slice(0, 500) };
        }
        return {
          ok: true,
          model: candidate,
          generatedAt: new Date().toISOString(),
          summary: String(parsed.summary ?? ""),
          suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.map(String) : [],
          anomalies: Array.isArray(parsed.anomalies) ? parsed.anomalies.map(String) : [],
        };
      } catch (e) {
        logger.error({ err: e, model: candidate }, "Gemini call threw");
        return { ok: false, error: "api_error", detail: e instanceof Error ? e.message : String(e) };
      }
    }
    return { ok: false, error: "api_error", detail: `No working model (tried: ${candidates.join(", ")}); last error: HTTP ${lastErr?.status} from ${lastErr?.model}` };
  }
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
};

function aggregate(rows: TelemetryRow[], capacityW: number) {
  const n = rows.length;
  let sumSolar = 0, sumInv = 0, sumLoss = 0, sumSoc = 0, socN = 0;
  let peakSolar = 0, peakInv = 0, minSoc = 100, maxSoc = 0;
  const weather = new Map<string, number>();
  for (const r of rows) {
    sumSolar += r.solar_w ?? 0;
    sumInv += r.inverter_w ?? 0;
    sumLoss += (r.solar_w ?? 0) - (r.inverter_w ?? 0);
    if (r.battery_soc !== null && r.battery_soc !== undefined) {
      sumSoc += r.battery_soc;
      socN++;
      if (r.battery_soc < minSoc) minSoc = r.battery_soc;
      if (r.battery_soc > maxSoc) maxSoc = r.battery_soc;
    }
    if (r.solar_w && r.solar_w > peakSolar) peakSolar = r.solar_w;
    if (r.inverter_w && r.inverter_w > peakInv) peakInv = r.inverter_w;
    if (r.weather) weather.set(r.weather, (weather.get(r.weather) ?? 0) + 1);
  }
  return {
    samples: n,
    avgSolar: n ? sumSolar / n : 0,
    avgInv: n ? sumInv / n : 0,
    avgLoss: n ? sumLoss / n : 0,
    avgSoc: socN ? sumSoc / socN : null,
    minSoc: socN ? minSoc : null,
    maxSoc: socN ? maxSoc : null,
    peakSolar,
    peakInv,
    efficiency: sumSolar > 0 ? sumInv / sumSolar : null,
    weatherCounts: Object.fromEntries(weather),
    capacityW,
  };
}

function buildPrompt(args: ReturnType<typeof aggregate> & {
  sample: TelemetryRow[];
  range: string;
  question?: string;
}): string {
  const {
    samples, avgSolar, avgInv, avgLoss, avgSoc, minSoc, maxSoc,
    peakSolar, peakInv, efficiency, weatherCounts, capacityW, range, question, sample,
  } = args;
  return `
Time window: ${range}
Samples in window: ${samples}
System capacity (DC nameplate): ${capacityW} W
Average solar DC input: ${avgSolar.toFixed(1)} W
Average inverter AC output: ${avgInv.toFixed(1)} W
Average loss: ${avgLoss.toFixed(1)} W
Inverter efficiency: ${efficiency !== null ? (efficiency * 100).toFixed(1) + "%" : "n/a"}
Peak DC: ${peakSolar} W  Peak AC: ${peakInv} W
Battery SoC avg/min/max: ${avgSoc !== null ? `${avgSoc.toFixed(1)}% / ${minSoc}% / ${maxSoc}%` : "n/a"}
Weather mix: ${JSON.stringify(weatherCounts)}

User question: ${question ?? "(none — give a general health snapshot)"}

Recent samples (most recent last; up to 30):
${JSON.stringify(sample.map(r => ({
  ts: r.ts,
  solar_w: r.solar_w, inverter_w: r.inverter_w, load_w: r.load_w, grid_w: r.grid_w,
  battery_soc: r.battery_soc, panel_temp_c: r.panel_temp_c, weather: r.weather,
})), null, 0)}

Return JSON with summary (1-3 sentences, plain language), suggestions (3-5 short imperative tips), and anomalies (0-5 short flags; empty array if nothing notable).
`;
}

function safeParseJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  // Strip ```json fences if the model ignored the mime type hint.
  const m = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(text);
  const body = m ? m[1] : text;
  try {
    const j = JSON.parse(body);
    if (j && typeof j === "object") return j as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

async function safeText(r: Response): Promise<string> {
  try { return await r.text(); } catch { return ""; }
}
