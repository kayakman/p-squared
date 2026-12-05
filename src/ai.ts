// Preset generation from a text request ("Sweet Child tone for bass"). The model is
// Claude, run through the Claude Code CLI already signed in on this Mac (no API key):
// it gets the pedal's catalog (modules, models, parameters and what each model is based
// on) plus the user files in the pedal, and answers with presets in the same JSON that
// `p2 apply` takes. Every variant is checked here like `apply` would, and once more by
// the model if something is wrong. Nothing is written to the pedal.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P2 } from "./device.js";
import { FILE_KINDS, listFiles } from "./files.js";
import { L, LANG } from "./i18n.js";
import { MODEL_NOTES } from "./model-notes.js";
import { MODULE_TYPES, USER_FILE_TYPE } from "./models.js";
import { PARAMS, paramDefs, Scale } from "./params.js";
import { Preset } from "./preset.js";
import { normalizeTarget, TargetPreset } from "./write.js";

export interface AiVariant extends TargetPreset {
  name: string;
  summary: string;
}

const MAX_MODULES = 10;

// Parameters whose value is an output level: near 0 the preset is almost silent.
const LEVEL_PARAMS: Record<number, string[]> = { 1: ["Vol"], 2: ["Master"], 3: ["Gain"], 4: ["Level"], 9: ["Level"], 11: ["Master"] };
const MIN_LEVEL = 20;

const SCHEMA = {
  type: "object",
  properties: {
    variants: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Preset name, 1-20 ASCII characters" },
          summary: { type: "string", description: "One or two sentences: the idea of this variant and how to adjust it" },
          chain: {
            type: "array",
            items: {
              type: "object",
              properties: {
                module: { type: "string", enum: MODULE_TYPES.filter((m) => m.models.length).map((m) => m.key) },
                model: { type: "string", description: "Model name from the catalog; omit when userFile is given" },
                userFile: { type: "string", description: "Name of a user file in the pedal (cab: IR; drive, amp, entire: capture)" },
                enabled: { type: "boolean" },
                params: { type: "object", additionalProperties: { type: ["number", "string"] }, description: "Every parameter of the model, by name" },
              },
              required: ["module", "enabled", "params"],
            },
          },
        },
        required: ["name", "summary", "chain"],
      },
    },
    notes: { type: "string", description: "2-4 short lines of playing advice (instrument settings, technique); do not repeat the variants" },
  },
  required: ["variants", "notes"],
};

function scaleText(s: Scale) {
  const unit = s.unit ? ` ${s.unit}` : "";
  const step = s.step !== 1 ? ` step ${s.step}` : "";
  return `${s.min}–${s.max}${unit}${step}${s.off ? " or OFF" : ""}`;
}

function paramsText(defs: { name: string; scale: Scale }[]) {
  return defs.map((d) => (d.scale.min === 0 && d.scale.max === 100 && d.scale.step === 1 && !d.scale.unit ? d.name : `${d.name} (${scaleText(d.scale)})`)).join(", ");
}

/** Modules, models and their parameters, as compact text for the prompt. */
export function catalogText() {
  const out: string[] = [];
  for (const t of MODULE_TYPES.filter((m) => m.models.length)) {
    out.push(`\n## module "${t.key}" (${t.name})${USER_FILE_TYPE[t.type] ? " — also takes user files" : ""}`);
    const shared = PARAMS[t.type]?.all;
    if (shared) out.push(`params (all models; knobs 0–100 unless shown): ${paramsText(shared)}`);
    const groups = new Map<string, string[]>();
    t.models.forEach((model, id) => {
      const note = MODEL_NOTES[`${t.key}:${model}`];
      const label = note ? `${model} [${note}]` : model;
      const key = shared ? "" : paramsText(paramDefs(t.type, id));
      groups.set(key, [...(groups.get(key) ?? []), label]);
    });
    for (const [params, models] of groups) {
      if (params) out.push(`params: ${params}`);
      out.push(`models: ${models.join("; ")}`);
    }
  }
  return out.join("\n");
}

async function userFilesText(p2: P2 | null) {
  if (!p2) return "Unknown: the pedal is not connected. Do not use userFile.";
  const forModule: Record<string, string> = { gir: "cab", drive: "drive", preamp: "amp", entire: "entire" };
  const lines: string[] = [];
  for (const kind of Object.keys(FILE_KINDS)) {
    const used = (await listFiles(p2, kind)).filter((f) => f.used).map((f) => f.name);
    lines.push(`- ${forModule[kind]} (${FILE_KINDS[kind].label}): ${used.length ? used.join(", ") : "none"}`);
  }
  return lines.join("\n");
}

function systemPrompt() {
  const lang = LANG === "en" ? "English" : "Spanish (Spain)";
  return `You design presets for the MOOER Prime P2 multi-effects pedal. A preset is a chain of up to ${MAX_MODULES} modules, processed in order (input first).

Rules:
- Use only the modules, model names and parameter names of the catalog below, spelled exactly. Model names are MOOER's names for real gear; the text in brackets says which. Names without a note are newer models: infer what they are from the name only when it is obvious (AMPOG = Ampeg, MVRKBASS = Markbass, AKUILA = Aguilar), otherwise do not rely on them.
- Give EVERY parameter of every module, within its range. Knobs are 0–100.
- Output levels must leave the preset audible: drive Vol, amp Master, cab Gain, dyna/EQ Level around 40–75 (50 is about unity); never below ${MIN_LEVEL} on an enabled module.
- A cab module (or a user IR) after the amp, unless the module is an entire amp that already includes one.
- Prefer the user's own files (IRs and captures listed below) when they fit the request: give "userFile" with the file name instead of "model".
- Disabled modules are fine for things worth switching on (a boost, a solo delay).
- Names: up to 20 ASCII characters. Summaries and notes in ${lang}, short and concrete.
- The variants must differ in a meaningful way (amp choice, gain structure, effects), not only in small values.`;
}

/** Which Claude Code executable to run: $P2_CLAUDE, the PATH, or the usual install places. */
export function claudePath(): string | null {
  const home = os.homedir();
  const candidates = [process.env.P2_CLAUDE, `${home}/.bun/bin/claude`, `${home}/.local/bin/claude`, `${home}/.claude/local/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  try {
    candidates.splice(1, 0, execFileSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8" }).trim());
  } catch {}
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

interface ClaudeReply {
  structured: { variants: AiVariant[]; notes: string };
  model: string;
  costUsd: number;
}

/** One non-interactive Claude Code run: no tools, no MCP servers, no hooks, no saved session. */
function runClaude(system: string, prompt: string, model: string): Promise<ClaudeReply> {
  const exe = claudePath();
  if (!exe) throw new Error(L("No encuentro Claude Code (claude). Instálalo o indica su ruta en $P2_CLAUDE.", "Cannot find Claude Code (claude). Install it or set its path in $P2_CLAUDE."));
  const args = [
    "-p", "--output-format", "json", "--json-schema", JSON.stringify(SCHEMA), "--model", model,
    "--system-prompt", system, "--tools", "", "--no-session-persistence", "--disable-slash-commands",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--setting-sources", "", "--settings", '{"disableAllHooks":true}',
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      let r: Record<string, unknown>;
      try {
        r = JSON.parse(out);
      } catch {
        return reject(new Error(L(`Claude Code no respondió bien (código ${code}): ${(err || out).trim().slice(0, 400)}`, `Claude Code gave no usable answer (exit ${code}): ${(err || out).trim().slice(0, 400)}`)));
      }
      if (r.is_error || !r.structured_output) {
        const why = String(r.result ?? r.subtype ?? "error").slice(0, 400);
        if (/authenticat|oauth|log ?in/i.test(why)) {
          return reject(new Error(L(
            `Claude Code no tiene la sesión iniciada (${why}). Abre Terminal y ejecuta: claude auth login`,
            `Claude Code is not signed in (${why}). Open Terminal and run: claude auth login`,
          )));
        }
        return reject(new Error(`Claude Code: ${why}`));
      }
      const usage = (r.modelUsage ?? {}) as Record<string, unknown>;
      resolve({ structured: r.structured_output as ClaudeReply["structured"], model: Object.keys(usage)[0] ?? model, costUsd: Number(r.total_cost_usd ?? 0) });
    });
    child.stdin.end(prompt);
  });
}

/** Problems `apply` would refuse, plus missing parameters and near-silent levels. */
async function checkVariant(p2: P2 | null, v: AiVariant): Promise<string[]> {
  const errors: string[] = [];
  if (!/^[\x20-\x7e]{1,20}$/.test(v.name ?? "")) errors.push(`name "${v.name}": 1-20 ASCII characters`);
  if (!Array.isArray(v.chain) || !v.chain.length) return [...errors, "empty chain"];
  if (v.chain.length > MAX_MODULES) errors.push(`${v.chain.length} modules (max ${MAX_MODULES})`);
  if (!p2 && v.chain.some((m) => m.userFile !== undefined)) return [...errors, "userFile used, but the pedal is not connected: use catalog models only"];
  let modules;
  try {
    // The pedal is only asked about user files, which a variant without them does not have.
    modules = await normalizeTarget(p2 as P2, { name: v.name, chain: v.chain });
  } catch (e) {
    return [...errors, (e as Error).message];
  }
  modules.forEach((m, i) => {
    const t = MODULE_TYPES.find((x) => x.type === m.type)!;
    const defs = m.userFileName ? (PARAMS[m.type]?.all ?? []) : paramDefs(m.type, m.modelId);
    const given = new Set(m.setters.map((s) => s.i));
    const missing = defs.filter((_, k) => !given.has(k)).map((d) => d.name);
    const label = `module ${i + 1} (${m.userFileName ?? t.models[m.modelId]})`;
    if (missing.length) errors.push(`${label}: missing ${missing.join(", ")}`);
    if (!m.enabled) return;
    for (const name of LEVEL_PARAMS[m.type] ?? []) {
      const k = defs.findIndex((d) => d.name === name);
      const s = m.setters.find((x) => x.i === k);
      if (s && s.raw < MIN_LEVEL) errors.push(`${label}: ${name} ${s.raw} is too low, the preset would be almost silent`);
    }
  });
  return errors;
}

/**
 * Asks Claude for `count` presets matching `request` (or edits of `base`), checks them
 * and, if some are wrong, asks once more with the problems found.
 */
export async function generatePresets(p2: P2 | null, request: string, opts: { count: number; base?: Preset; instrument?: string; model?: string }) {
  const model = opts.model ?? process.env.P2_AI_MODEL ?? "opus";
  const system = `${systemPrompt()}\n\n# Catalog\n${catalogText()}\n\n# User files in this pedal\n${await userFilesText(p2)}`;
  const base = opts.base
    ? `\n\nStart from this preset (${opts.base.slot} "${opts.base.name}") and change what the request asks; keep the rest:\n` +
      JSON.stringify({ name: opts.base.name, chain: opts.base.chain.map((m) => ({ module: MODULE_TYPES.find((t) => t.type === m.type)?.key, model: m.userFile ? undefined : m.model, userFile: m.userFile, enabled: m.enabled, params: Object.fromEntries(m.params.map((p) => [p.name, p.value])) })) })
    : "";
  const instrument = opts.instrument ? `\nInstrument: ${opts.instrument}.` : "";
  let prompt = `Request: ${request}${instrument}${base}\n\nGive ${opts.count} variant${opts.count > 1 ? "s" : ""}.`;
  let reply = await runClaude(system, prompt, model);
  let cost = reply.costUsd;
  let variants = reply.structured.variants ?? [];
  let checks = await Promise.all(variants.map((v) => checkVariant(p2, v)));
  if (checks.some((c) => c.length)) {
    const problems = variants.map((v, i) => (checks[i].length ? `Variant ${i + 1} "${v.name}":\n- ${checks[i].join("\n- ")}` : "")).filter(Boolean).join("\n");
    prompt += `\n\nYour previous answer:\n${JSON.stringify(reply.structured)}\n\nThe pedal would reject or misplay some variants:\n${problems}\n\nReturn all ${opts.count} variants again, fixed.`;
    reply = await runClaude(system, prompt, model);
    cost += reply.costUsd;
    variants = reply.structured.variants ?? [];
    checks = await Promise.all(variants.map((v) => checkVariant(p2, v)));
  }
  const ok: AiVariant[] = [];
  const rejected: string[] = [];
  variants.forEach((v, i) => {
    if (checks[i].length) rejected.push(`"${v.name}": ${checks[i].join("; ")}`);
    else ok.push(v);
  });
  if (!ok.length) throw new Error(L(`Ninguna variante es válida: ${rejected.join(" · ")}`, `No valid variant: ${rejected.join(" · ")}`));
  return { request, variants: ok, rejected, notes: reply.structured.notes ?? "", model: reply.model, costUsd: Math.round(cost * 1000) / 1000 };
}

/** Writes one JSON per variant (ready for `p2 apply`) and the request, in a new folder. */
export function saveVariants(root: string, r: Awaited<ReturnType<typeof generatePresets>>) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 16);
  const slug = r.request.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "preset";
  const dir = path.join(root, `${stamp}-${slug}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = r.variants.map((v, i) => {
    const file = path.join(dir, `${i + 1}.json`);
    fs.writeFileSync(file, JSON.stringify({ name: v.name, summary: v.summary, chain: v.chain }, null, 1) + "\n");
    return file;
  });
  fs.writeFileSync(path.join(dir, "request.json"), JSON.stringify({ request: r.request, notes: r.notes, model: r.model, costUsd: r.costUsd, rejected: r.rejected }, null, 1) + "\n");
  return { dir, files };
}
