// src/host/config.js
import z from "@deepseek-ai/schemastery";

// src/shared/lexicon.js
var ASSISTANT_REQUEST = {
  englishOpeners: /^(please|can you|could you)\b/i,
  chineseOpeners: [
    "\u5E2E\u6211",
    "\u5E2E\u5FD9",
    "\u8BF7",
    "\u9EBB\u70E6",
    "\u80FD\u5426",
    "\u80FD\u4E0D\u80FD",
    "\u53EF\u4EE5\u5E2E\u6211",
    "\u7ED9\u6211",
    "\u4F60\u80FD",
    "\u60A8\u80FD",
    "\u4F60\u80FD\u4E0D\u80FD"
  ],
  /** Cue that a Chinese opener is aimed at the assistant. */
  addressedToAssistant: /[你您]|吗\s*$|[？?]\s*$/
};
var META_COMMENTARY = [
  "\u4E0D\u9700\u8981\u8865\u5168",
  "\u4E0D\u9700\u8981\u8865\u5145",
  "\u5B8C\u6574\u7684\u53E5\u5B50",
  "\u5DF2\u7ECF\u5B8C\u6574",
  "\u8FD4\u56DE\u7A7A",
  "\u7A7A\u5B57\u7B26\u4E32",
  "empty string",
  "nothing to add",
  "no completion",
  "reply with",
  "do not need",
  "does not need",
  "\u5B8C\u6574\u7684\u8BF7\u6C42",
  "\u5E94\u8F93\u51FA\u7A7A",
  "\u8F93\u51FA\u7A7A\u5B57\u7B26\u4E32",
  "\u6309\u89C4\u5219",
  "\u8FD9\u4E2Adraft",
  "draft \u662F"
];
var HARNESS_INJECTION = {
  tags: [
    "system-reminder",
    "relevant-memories",
    "goal_round",
    "available_skills",
    "scene-navigation",
    "memory-tools-guide",
    "user-persona",
    "aegis_dsh_routing_bootstrap"
  ],
  lines: [
    /^Time sampled while[^\n]*/gm,
    /^Browser time zone for this request:[^\n]*/gm,
    /^Current local time:?[^\n]*/gm,
    /^当前本地时间：[^\n]*/gm,
    /^距本会话上一条消息已过去[^\n]*/gm,
    /^Elapsed since[^\n]*/gm,
    /^Current DSH file policy:[^\n]*/gm,
    /^Current working directory:[^\n]*/gm,
    /^Approval prompts are disabled[^\n]*/gm,
    /^You are the root agent[^\n]*/gm
  ]
};
var MEMORY_QUOTA = [
  { type: "persona", lines: 1 },
  // identity: name, role, relationship
  { type: "user_communication", lines: 1 },
  // how they want to be answered
  { type: "user_behavior", lines: 1 },
  // habits and decision style
  { type: "user_hobby", lines: 1 },
  // taste: writing, images, music, video
  { type: "instruction", lines: 2 },
  // standing rules and boundaries
  { type: "work_fact", lines: 2 },
  // project, stack, environment facts
  { type: "work_method", lines: 1 },
  // how this person gets work done
  { type: "work_artifact", lines: 1 },
  // documents, decks, files, formats
  { type: "tool_experience", lines: 1 },
  // the tools they actually reach for
  { type: "episodic", lines: 1 }
  // what happened, and when
];
var MEMORY_MAX_PER_TYPE = 4;
var DEFAULT_QUOTA = MEMORY_QUOTA.map((slot) => `${slot.type}${slot.lines}`).join(",");
function parseQuota(text) {
  if (typeof text !== "string" || text.trim() === "") return [...MEMORY_QUOTA];
  const slots = [];
  for (const chunk of text.split(",")) {
    const match = /^\s*([a-z_]+)\s*[:=]?\s*(\d+)\s*$/i.exec(chunk);
    if (!match) continue;
    const lines = Number(match[2]);
    if (!Number.isFinite(lines) || lines < 0) continue;
    slots.push({ type: match[1].toLowerCase(), lines: Math.trunc(lines) });
  }
  return slots.length > 0 ? slots : [...MEMORY_QUOTA];
}

// src/host/config.js
var DEFAULT_CONFIG = {
  /** `provider/model`; empty means "the model the user configured in DSH". */
  model: "",
  /** Override the memory database path; empty means the conventional one. */
  memoryDb: "",
  /** Extra memory files or directories to read on top of the discovered ones. */
  memoryPaths: [],
  /** How many memory lines reach the prompt. */
  memoryLimit: 12,
  /** One memory line is one sentence of this length. */
  memoryLineChars: 200,
  /** How long the parsed memory pool is reused. */
  memoryCacheMs: 6e4,
  /** Type quota, `type:lines` pairs separated by commas (see lexicon.js). */
  quota: DEFAULT_QUOTA,
  /** Recent messages of the live session that steer the continuation. */
  conversationMessages: 6,
  /** How much of one conversation message is kept. */
  conversationMessageChars: 400,
  /** Drafts shorter than this never reach the model. */
  minDraftChars: 4,
  /** A pasted draft is clipped to its tail of this length. */
  maxDraftChars: 4e3,
  /** A hint longer than this is not a hint. */
  maxPredictionChars: 120,
  /** Earlier sentences the client saw the user finish on this page. */
  historyMessages: 3,
  /** How much of one earlier sentence is kept. */
  historyChars: 200,
  /** One completion attempt never runs longer than this. */
  callTimeoutMs: 12e3,
  /** 0 means: derive it from maxPredictionChars, so nobody has to convert tokens by hand. */
  maxTokens: 0,
  /** Sampling temperature for the continuation. */
  temperature: 0.2,
  /** Debounce before the client asks the host, in milliseconds. */
  debounceMs: 2e3
};
var Config = z.object({
  model: z.string().default(DEFAULT_CONFIG.model).description("provider/model\uFF1B\u7559\u7A7A\u5219\u4F7F\u7528 DSH \u5F53\u524D\u914D\u7F6E\u7684\u6A21\u578B").volatile(),
  memoryDb: z.string().default(DEFAULT_CONFIG.memoryDb).description("\u8BB0\u5FC6\u5E93\u8DEF\u5F84\u8986\u76D6\uFF1B\u7559\u7A7A\u8BFB\u53D6 ~/.dsh/memory/memory.db").volatile(),
  memoryPaths: z.array(z.string()).default([...DEFAULT_CONFIG.memoryPaths]).description("\u989D\u5916\u8BB0\u5FC6\u6587\u4EF6\u6216\u76EE\u5F55").volatile(),
  memoryLimit: z.number().default(DEFAULT_CONFIG.memoryLimit).description("\u9001\u8FDB\u63D0\u793A\u8BCD\u7684\u8BB0\u5FC6\u884C\u6570").volatile(),
  memoryLineChars: z.number().default(DEFAULT_CONFIG.memoryLineChars).description("\u5355\u6761\u8BB0\u5FC6\u4FDD\u7559\u7684\u5B57\u6570").volatile(),
  memoryCacheMs: z.number().default(DEFAULT_CONFIG.memoryCacheMs).description("\u8BB0\u5FC6\u6C60\u7F13\u5B58\u6BEB\u79D2\u6570").volatile(),
  quota: z.string().default(DEFAULT_CONFIG.quota).description("\u8BB0\u5FC6\u7C7B\u578B\u914D\u989D\uFF0C\u5982 persona1,episodic2").volatile(),
  conversationMessages: z.number().default(DEFAULT_CONFIG.conversationMessages).description("\u6700\u8FD1\u4F1A\u8BDD\u6D88\u606F\u6761\u6570").volatile(),
  conversationMessageChars: z.number().default(DEFAULT_CONFIG.conversationMessageChars).description("\u5355\u6761\u4F1A\u8BDD\u6D88\u606F\u4FDD\u7559\u7684\u5B57\u6570").volatile(),
  minDraftChars: z.number().default(DEFAULT_CONFIG.minDraftChars).description("\u5C11\u4E8E\u6B64\u5B57\u6570\u7684\u8349\u7A3F\u4E0D\u9884\u6D4B").volatile(),
  maxDraftChars: z.number().default(DEFAULT_CONFIG.maxDraftChars).description("\u8349\u7A3F\u8D85\u8FC7\u6B64\u957F\u5EA6\u53EA\u53D6\u5C3E\u90E8").volatile(),
  maxPredictionChars: z.number().default(DEFAULT_CONFIG.maxPredictionChars).description("\u7EED\u5199\u6700\u591A\u5B57\u6570").volatile(),
  historyMessages: z.number().default(DEFAULT_CONFIG.historyMessages).description("\u672C\u9875\u6700\u8FD1\u8BF4\u5B8C\u7684\u53E5\u5B50\u6761\u6570").volatile(),
  historyChars: z.number().default(DEFAULT_CONFIG.historyChars).description("\u5355\u53E5\u8BED\u6C14\u4FDD\u7559\u7684\u5B57\u6570").volatile(),
  callTimeoutMs: z.number().default(DEFAULT_CONFIG.callTimeoutMs).description("\u5355\u6B21\u9884\u6D4B\u8D85\u65F6\u6BEB\u79D2\u6570").volatile(),
  maxTokens: z.number().default(DEFAULT_CONFIG.maxTokens).description("\u6A21\u578B\u5355\u6B21\u751F\u6210\u7684 token \u4E0A\u9650\uFF1B0 = \u6309\u7EED\u5199\u5B57\u6570\u81EA\u52A8\u4F30\u7B97").volatile(),
  temperature: z.number().default(DEFAULT_CONFIG.temperature).description("\u91C7\u6837\u6E29\u5EA6").volatile(),
  debounceMs: z.number().default(DEFAULT_CONFIG.debounceMs).description("\u8F93\u5165\u9632\u6296\u6BEB\u79D2\u6570\uFF08\u6700\u4F4E 1000\uFF0C\u65E7\u7684\u66F4\u5C0F\u503C\u4F1A\u88AB\u62AC\u5230 1000\uFF09").volatile()
});
function unwrap(value) {
  return value !== null && typeof value === "object" && typeof value.get === "function" ? value.get() : value;
}
function finiteNumber(value, fallback, { min = 0 } = {}) {
  const number = Number(unwrap(value));
  return Number.isFinite(number) && number >= min ? number : fallback;
}
function resolveConfig(config) {
  const source2 = config && typeof config === "object" ? config : {};
  const pick = (key) => Object.prototype.hasOwnProperty.call(source2, key) ? unwrap(source2[key]) : void 0;
  const paths = pick("memoryPaths");
  const model = pick("model");
  const memoryDb = pick("memoryDb");
  const quota = pick("quota");
  return {
    model: typeof model === "string" ? model : DEFAULT_CONFIG.model,
    memoryDb: typeof memoryDb === "string" ? memoryDb : DEFAULT_CONFIG.memoryDb,
    memoryPaths: Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path !== "") : [],
    memoryLimit: Math.trunc(finiteNumber(pick("memoryLimit"), DEFAULT_CONFIG.memoryLimit, { min: 1 })),
    memoryLineChars: Math.trunc(finiteNumber(pick("memoryLineChars"), DEFAULT_CONFIG.memoryLineChars, { min: 20 })),
    memoryCacheMs: Math.trunc(finiteNumber(pick("memoryCacheMs"), DEFAULT_CONFIG.memoryCacheMs, { min: 0 })),
    quota: parseQuota(typeof quota === "string" ? quota : DEFAULT_CONFIG.quota),
    conversationMessages: Math.trunc(
      finiteNumber(pick("conversationMessages"), DEFAULT_CONFIG.conversationMessages, { min: 0 })
    ),
    conversationMessageChars: Math.trunc(
      finiteNumber(pick("conversationMessageChars"), DEFAULT_CONFIG.conversationMessageChars, { min: 20 })
    ),
    minDraftChars: Math.trunc(finiteNumber(pick("minDraftChars"), DEFAULT_CONFIG.minDraftChars, { min: 1 })),
    maxDraftChars: Math.trunc(finiteNumber(pick("maxDraftChars"), DEFAULT_CONFIG.maxDraftChars, { min: 20 })),
    maxPredictionChars: Math.trunc(
      finiteNumber(pick("maxPredictionChars"), DEFAULT_CONFIG.maxPredictionChars, { min: 8 })
    ),
    historyMessages: Math.trunc(finiteNumber(pick("historyMessages"), DEFAULT_CONFIG.historyMessages, { min: 0 })),
    historyChars: Math.trunc(finiteNumber(pick("historyChars"), DEFAULT_CONFIG.historyChars, { min: 20 })),
    callTimeoutMs: Math.trunc(finiteNumber(pick("callTimeoutMs"), DEFAULT_CONFIG.callTimeoutMs, { min: 500 })),
    maxTokens: Math.trunc(finiteNumber(pick("maxTokens"), DEFAULT_CONFIG.maxTokens, { min: 0 })),
    temperature: finiteNumber(pick("temperature"), DEFAULT_CONFIG.temperature, { min: 0 }),
    // Old patches may still say 280: lift them instead of rejecting the boot.
    debounceMs: Math.max(1e3, Math.trunc(finiteNumber(pick("debounceMs"), DEFAULT_CONFIG.debounceMs, { min: 0 })))
  };
}

// src/host/context.js
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
var CONTEXT_LIMITS = {
  messages: 6,
  messageChars: 400,
  memoryLines: 12,
  memoryLineChars: 200,
  cacheMs: 6e4
};
function stripInjected(text) {
  let out = text;
  for (const tag of HARNESS_INJECTION.tags) {
    out = out.replace(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, "gi"), " ");
  }
  for (const line of HARNESS_INJECTION.lines) out = out.replace(line, " ");
  return out.replace(/\s+/g, " ").trim();
}
function messageText(message) {
  const content = message?.content;
  if (typeof content === "string") return stripInjected(content);
  if (!Array.isArray(content)) return "";
  const joined = content.filter((block) => block && block.type === "text" && typeof block.text === "string").map((block) => block.text).join(" ");
  return stripInjected(joined);
}
function readConversation(sessions, sessionId, options = {}) {
  if (typeof sessionId !== "string" || sessionId === "") return [];
  if (typeof sessions?.get !== "function") return [];
  const session = sessions.get(sessionId);
  if (!session || typeof session.deriveMessages !== "function") return [];
  let messages = [];
  try {
    messages = session.deriveMessages();
  } catch {
    return [];
  }
  const max = options.messages ?? CONTEXT_LIMITS.messages;
  const maxChars = options.messageChars ?? CONTEXT_LIMITS.messageChars;
  const picked = [];
  for (const message of messages) {
    const role = message?.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = messageText(message).trim();
    if (text === "") continue;
    picked.push({ role, text: text.slice(0, maxChars) });
  }
  return picked.slice(-max);
}
function parseRecord(source2) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source2);
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const key = /^(\w+):\s*(.*)$/.exec(line);
    if (!key) continue;
    meta[key[1]] = key[2].replace(/^["']|["']$/g, "").trim();
  }
  const body = match[2].replace(/\s+/g, " ").trim();
  if (body === "") return null;
  return { meta, body };
}
function scoreOf(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
function compareRecords(a, b) {
  if (b.priority !== a.priority) return b.priority - a.priority;
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  if (a.body === b.body) return 0;
  return a.body < b.body ? -1 : 1;
}
function memoryDbPath() {
  return join(process.env.DSH_HOME || join(homedir(), ".dsh"), "memory", "memory.db");
}
function openMemoryDb(dbPath) {
  if (!existsSync(dbPath)) return null;
  const require2 = createRequire(import.meta.url);
  let DatabaseSync;
  try {
    ;
    ({ DatabaseSync } = require2("node:sqlite"));
  } catch {
    return null;
  }
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return null;
  }
}
function readMemoryDb(dbPath = memoryDbPath(), options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars;
  const db = openMemoryDb(dbPath);
  if (db === null) return [];
  const records = [];
  try {
    const tables = new Set(
      db.prepare("select name from sqlite_master where type = 'table'").all().map((row) => row.name)
    );
    if (tables.has("memories")) {
      for (const row of db.prepare("select text, tags, pinned from memories order by pinned desc, updated_at desc limit 500").all()) {
        const body = String(row.text ?? "").replace(/\s+/g, " ").trim().slice(0, maxChars);
        if (body === "") continue;
        const tag = String(row.tags ?? "").split(",")[0].trim();
        records.push({
          type: tag === "" ? "memory" : tag.toLowerCase(),
          priority: row.pinned ? 96 : 60,
          body
        });
      }
    }
    if (tables.has("l1_records")) {
      for (const row of db.prepare(
        "select content, type, priority from l1_records where valid_to is null or valid_to = '' order by priority desc limit 500"
      ).all()) {
        const body = String(row.content ?? "").replace(/\s+/g, " ").trim().slice(0, maxChars);
        if (body === "") continue;
        records.push({
          type: String(row.type ?? "").toLowerCase() || "memory",
          priority: scoreOf(row.priority),
          body
        });
      }
    }
  } catch {
  } finally {
    try {
      db.close();
    } catch {
    }
  }
  return records;
}
function memoryFileRoots(rootDir, options) {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  const cwd = process.cwd();
  const roots = [
    { dir: rootDir, depth: 2 },
    { dir: join(home, "memory"), depth: 2 },
    { dir: home, depth: 0 },
    { dir: join(cwd, ".dsh", "memory"), depth: 3 },
    { dir: join(cwd, ".dsh-meow"), depth: 2 },
    { dir: join(cwd, ".plugins", "memory"), depth: 3 }
  ];
  for (const extra of options.paths ?? []) {
    if (typeof extra === "string" && extra !== "") roots.push({ dir: extra, depth: 3 });
  }
  const seen = /* @__PURE__ */ new Set();
  return roots.filter((root) => {
    if (seen.has(root.dir)) return false;
    seen.add(root.dir);
    return existsSync(root.dir);
  });
}
function skipDir(name2) {
  return name2 === "node_modules" || name2 === ".git" || name2 === "dist" || name2 === "snapshots";
}
function walkFiles(dir, depth, limit = 200) {
  const files = [];
  const stack = [[dir, depth]];
  while (stack.length > 0 && files.length < limit) {
    const [current, left] = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files.length >= limit) break;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (left > 0 && !skipDir(entry.name)) stack.push([full, left - 1]);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  }
  return files;
}
function looksLikeMemoryFile(file) {
  const name2 = basename(file);
  if (name2.endsWith(".memory.md")) return true;
  if (/^(memory|MEMORY)\.md$/.test(name2)) return true;
  return /(^|[\\/])memory([\\/]|$)/i.test(file);
}
function markdownBlocks(source2) {
  const out = [];
  for (const raw of source2.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const lines = raw.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    if (lines.length === 0) continue;
    const first = lines[0];
    if (first.startsWith("#") || first.startsWith("```") || first.startsWith(">")) continue;
    if (lines.every((line) => /^[-*+]\s+/.test(line))) {
      for (const line of lines) out.push(line.replace(/^[-*+]\s+/, ""));
      continue;
    }
    out.push(lines.join(" "));
  }
  return out.map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line.length >= 8 && line.length <= 400);
}
function readMemoryFiles(roots, options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars;
  const records = [];
  const visited = /* @__PURE__ */ new Set();
  for (const root of roots) {
    for (const file of walkFiles(root.dir, root.depth)) {
      if (visited.has(file)) continue;
      visited.add(file);
      const name2 = basename(file);
      if (!file.endsWith(".md") || !looksLikeMemoryFile(file) || name2.startsWith("_") || /readme|changelog|license/i.test(name2)) continue;
      let source2;
      try {
        source2 = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const type = basename(dirname(file)).toLowerCase() || "memory";
      if (file.endsWith(".memory.md") || source2.startsWith("---")) {
        const record = parseRecord(source2);
        if (!record || record.meta.retired === "true") continue;
        const recordType = (record.meta.type || type).toLowerCase();
        records.push({
          type: recordType === "" ? "memory" : recordType,
          priority: scoreOf(record.meta.priority),
          body: record.body.slice(0, maxChars)
        });
        continue;
      }
      const parent = basename(dirname(file)).toLowerCase();
      const stem = basename(file, ".md").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "memory";
      const plainType = parent === "memory" || parent === "memories" || parent.startsWith(".") ? stem : parent;
      for (const body of markdownBlocks(source2)) {
        records.push({ type: plainType === "" ? "memory" : plainType, priority: 70, body: body.slice(0, maxChars) });
      }
    }
  }
  return records;
}
function readMemoryJsonl(roots, options = {}) {
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars;
  const fields = ["text", "content", "body", "memory", "note", "value", "summary"];
  const records = [];
  const visited = /* @__PURE__ */ new Set();
  for (const root of roots) {
    for (const file of walkFiles(root.dir, root.depth)) {
      if (visited.has(file) || !file.endsWith(".jsonl")) continue;
      visited.add(file);
      let source2;
      try {
        source2 = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      for (const line of source2.split("\n")) {
        const trimmed = line.trim();
        if (trimmed === "") continue;
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (parsed === null || typeof parsed !== "object") continue;
        const body = fields.map((field) => parsed[field]).find((value) => typeof value === "string");
        if (typeof body !== "string") continue;
        const text = body.replace(/\s+/g, " ").trim().slice(0, maxChars);
        if (text === "") continue;
        records.push({
          type: String(parsed.type ?? "memory").toLowerCase() || "memory",
          priority: scoreOf(parsed.priority ?? 65),
          body: text
        });
      }
    }
  }
  return records;
}
function memoryDbFiles(options = {}) {
  if (options.dbPath === null) return [];
  if (typeof options.dbPath === "string" && options.dbPath !== "") return [options.dbPath];
  const files = /* @__PURE__ */ new Set([memoryDbPath()]);
  const base = dirname(memoryDbPath());
  for (const file of walkFiles(base, 2, 40)) {
    if (file.endsWith(".db")) files.add(file);
  }
  const cwd = process.cwd();
  for (const dir of [join(cwd, ".dsh", "memory"), join(cwd, ".dsh-meow")]) {
    for (const file of walkFiles(dir, 1, 20)) {
      if (file.endsWith(".db")) files.add(file);
    }
  }
  return [...files].filter((file) => existsSync(file));
}
function readMemory(rootDir = memoryRoot(), options = {}) {
  const limit = options.limit ?? CONTEXT_LIMITS.memoryLines;
  const maxChars = options.chars ?? CONTEXT_LIMITS.memoryLineChars;
  const dbPath = options.dbPath !== void 0 ? options.dbPath : rootDir === memoryRoot() ? memoryDbPath() : null;
  let types = [];
  try {
    types = readdirSync(rootDir, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith(".")
    );
  } catch {
    types = [];
  }
  const records = [];
  const seen = /* @__PURE__ */ new Map();
  const keyOf = (body) => body.replace(/[\s\p{P}\p{S}]+/gu, "").toLowerCase();
  const MERGE_PREFIX = 600;
  const add = (record) => {
    const key = keyOf(record.body);
    const body = record.body.slice(0, maxChars);
    const hit = seen.get(key);
    if (hit !== void 0) {
      if (record.body.length > records[hit].body.length) records[hit] = { ...record, body };
      return;
    }
    for (const [other, index] of seen) {
      if (!key.startsWith(other) && !other.startsWith(key)) continue;
      if (record.body.length > records[index].body.length) {
        records[index] = { ...record, body };
        seen.delete(other);
        seen.set(key, index);
      }
      return;
    }
    for (const [other, index] of seen) {
      if (records[index].type !== record.type) continue;
      const shared = Math.min(other.length, key.length, MERGE_PREFIX);
      if (shared < MERGE_PREFIX || other.slice(0, shared) !== key.slice(0, shared)) continue;
      if (record.body.length > records[index].body.length) {
        records[index] = { ...record, body };
        seen.delete(other);
        seen.set(key, index);
      }
      return;
    }
    seen.set(key, records.length);
    records.push({ ...record, body });
  };
  for (const type of types) {
    let files;
    try {
      files = readdirSync(join(rootDir, type.name));
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".memory.md")) continue;
      try {
        const record = parseRecord(readFileSync(join(rootDir, type.name, file), "utf8"));
        if (!record || record.meta.retired === "true") continue;
        add({ type: type.name, priority: scoreOf(record.meta.priority), body: record.body });
      } catch {
      }
    }
  }
  for (const record of dbPath === null ? [] : readMemoryDb(dbPath, { chars: Number.MAX_SAFE_INTEGER })) {
    add(record);
  }
  const customRoot = rootDir !== memoryRoot();
  const fileRoots = customRoot ? [{ dir: rootDir, depth: 2 }, ...(options.paths ?? []).map((dir) => ({ dir, depth: 3 }))] : memoryFileRoots(rootDir, options);
  for (const record of readMemoryFiles(fileRoots, { chars: maxChars })) add(record);
  for (const record of readMemoryJsonl(fileRoots, { chars: maxChars })) add(record);
  const dbFiles = options.dbPath !== void 0 ? options.dbPath === null ? [] : [options.dbPath] : customRoot ? [] : memoryDbFiles(options);
  for (const path of dbFiles) {
    if (path === dbPath) continue;
    for (const record of readMemoryDb(path, { chars: Number.MAX_SAFE_INTEGER })) add(record);
  }
  records.sort(compareRecords);
  const quota = Array.isArray(options.quota) && options.quota.length > 0 ? options.quota : MEMORY_QUOTA;
  const maxPerType = options.maxPerType ?? MEMORY_MAX_PER_TYPE;
  const picked = [];
  const byType = /* @__PURE__ */ new Map();
  const countOf = (type) => byType.get(type) ?? 0;
  const take = (record) => {
    picked.push(`[${record.type}] ${record.body}`);
    byType.set(record.type, countOf(record.type) + 1);
  };
  const taken = /* @__PURE__ */ new Set();
  for (const slot of quota) {
    for (const record of records) {
      if (countOf(slot.type) >= slot.lines) break;
      if (record.type !== slot.type || taken.has(record)) continue;
      taken.add(record);
      take(record);
    }
  }
  for (const record of records) {
    if (picked.length >= limit) break;
    if (taken.has(record)) continue;
    if (countOf(record.type) >= maxPerType) continue;
    taken.add(record);
    take(record);
  }
  for (const record of records) {
    if (picked.length >= limit) break;
    if (taken.has(record)) continue;
    taken.add(record);
    take(record);
  }
  return picked.slice(0, limit);
}
function memoryRoot() {
  return join(process.env.DSH_HOME || join(homedir(), ".dsh"), "memory", "memories");
}
function createContextReader({
  sessions,
  memoryDir = memoryRoot(),
  memoryDb = memoryDbPath(),
  memoryPaths = [],
  memoryLimit = CONTEXT_LIMITS.memoryLines,
  memoryChars = CONTEXT_LIMITS.memoryLineChars,
  quota = MEMORY_QUOTA,
  maxPerType = MEMORY_MAX_PER_TYPE,
  messages = CONTEXT_LIMITS.messages,
  messageChars = CONTEXT_LIMITS.messageChars,
  cacheMs = CONTEXT_LIMITS.cacheMs
} = {}) {
  let memoryCache = { at: 0, lines: [] };
  return {
    conversation(sessionId) {
      return readConversation(sessions, sessionId, { messages, messageChars });
    },
    memory() {
      const now = Date.now();
      if (now - memoryCache.at < cacheMs) return memoryCache.lines;
      memoryCache = {
        at: now,
        lines: readMemory(memoryDir, {
          dbPath: memoryDb,
          paths: memoryPaths,
          limit: memoryLimit,
          chars: memoryChars,
          quota,
          maxPerType
        })
      };
      return memoryCache.lines;
    }
  };
}

// src/shared/protocol.js
var PREFIX = "/dsh-telepathy";
var ROUTES = {
  status: `${PREFIX}/status`,
  predict: `${PREFIX}/predict`,
  stream: `${PREFIX}/stream`,
  ping: `${PREFIX}/ping`,
  diag: `${PREFIX}/diag`
};
var LIMITS = {
  /** Shorter drafts are not worth a model call. */
  minDraft: 4,
  /** Longer drafts are clipped; the tail is what a continuation depends on. */
  maxDraft: 4e3,
  /** A hint longer than this is not a hint. */
  maxPrediction: 120,
  /** A single completion attempt never runs longer than this. */
  callTimeoutMs: 12e3,
  /** How many earlier messages steer the continuation. */
  historyMessages: 3,
  /** How much of one earlier message is kept. */
  historyChars: 200,
  profileLines: 8,
  profileChars: 120
};
function clipDraft(value, options = {}) {
  const resolved = typeof options === "number" ? { maxDraft: options } : options;
  const limit = resolved.maxDraft ?? LIMITS.maxDraft;
  const minDraft = resolved.minDraft ?? LIMITS.minDraft;
  if (typeof value !== "string") return "";
  const text = value.trimEnd();
  if (text === "") return "";
  if (text.trimStart().startsWith("/")) return "";
  if (/\s\/\S*$/.test(text)) return "";
  if (text.trim().length < minDraft) return "";
  if (!text.includes("/") && text.trim().length >= 6) {
    const head = text.trimStart();
    const chineseRequest = ASSISTANT_REQUEST.chineseOpeners.some((opener) => head.startsWith(opener)) && ASSISTANT_REQUEST.addressedToAssistant.test(text);
    if (ASSISTANT_REQUEST.englishOpeners.test(head) || chineseRequest) return "";
  }
  if (/[。！？!?…]+\s*$/.test(text)) return "";
  return text.length <= limit ? text : text.slice(-limit);
}
function buildMessages(draft) {
  return [{ role: "user", content: [{ type: "text", text: draft }] }];
}
function isMetaCommentary(text) {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return META_COMMENTARY.some((marker) => lower.includes(marker));
}
function withoutBrokenSurrogates(text) {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "").replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").replace(/\uFFFD/g, "");
}
function cleanPrediction(raw, draft, options = {}) {
  const limit = typeof options === "number" ? options : options.maxPrediction ?? LIMITS.maxPrediction;
  if (typeof raw !== "string") return "";
  const line = withoutBrokenSurrogates(raw).replace(/\s+/g, " ").trim().replace(/^["'“”‘’`「」『』]+|["'“”‘’`「」『』]+$/g, "").trim();
  if (line === "") return "";
  if (isMetaCommentary(line)) return "";
  const typed = typeof draft === "string" ? draft : "";
  if (typed.endsWith(line)) return "";
  for (let overlap = Math.min(line.length, typed.length); overlap > 0; overlap -= 1) {
    if (typed.endsWith(line.slice(0, overlap))) {
      const rest = line.slice(overlap);
      return rest.length > limit || rest === "" ? "" : rest;
    }
  }
  return line.length > limit ? "" : line;
}
function normalizeModel(value) {
  if (typeof value !== "string") return void 0;
  const text = value.trim();
  if (text === "" || text.length > 120) return void 0;
  const parts = text.split("/");
  if (parts.length > 2) return void 0;
  const id = parts.length === 2 ? parts[1] : parts[0];
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) return void 0;
  return text;
}
function normalizeProfile(value, { max = LIMITS.profileLines, chars = LIMITS.profileChars } = {}) {
  return normalizeHistory(value, { max, chars });
}
function normalizeHistory(value, { max = LIMITS.historyMessages, chars = LIMITS.historyChars } = {}) {
  if (!Array.isArray(value)) return [];
  const kept = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const text = entry.replace(/\s+/g, " ").trim();
    if (text === "") continue;
    kept.push(text.length > chars ? text.slice(0, chars) : text);
    if (kept.length === max) break;
  }
  return kept;
}

// src/host/http.js
var JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};
function readJson(req, limit = LIMITS.bodyBytes) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}
function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { ...JSON_HEADERS, "content-length": Buffer.byteLength(body) });
  res.end(body);
}
function ownRoute(ctx, route) {
  try {
    const table = ctx.webServer.exact;
    if (table instanceof Map && table.has(route.path)) table.delete(route.path);
  } catch {
  }
  return ctx.effect(() => ctx.webServer.register(route));
}

// src/host/predict.js
import { clearTimeout, setTimeout } from "node:timers";
var PROMPT_LINES = [
  "You are the assistant the user already talks to in this host: same voice, same memory, no separate persona.",
  "The user is halfway through typing their next message. Your job is to guess what they are about to say \u2014 the thought they are reaching for \u2014 and write the rest of it, so the whole line reads as their own sentence.",
  "Predict the content they mean, not just the rhythm of their typing: use what is known about them and what this conversation is about to work out the intent behind the half-sentence.",
  "Read the draft as half of a thought. Decide where they are going with it, then write what they would actually type next to get there \u2014 a new point, a question, a decision, whatever the thread calls for. Do not echo, restate, paraphrase or extend the draft's own wording; if the continuation could be guessed by copying their last words, it is wrong.",
  "You are not the recipient of the draft and you are not being asked for help. Never answer, reply, explain, comment, greet, or speak in the assistant's voice. Never mention the draft or yourself.",
  "Write only the characters that come next in their sentence, in their language, tone and level of formality.",
  "Output ONLY the characters to insert after the draft: no quotes, no markdown, no repetition of the draft, no lead-in.",
  "Length: as long as the thought needs, up to __MAX_PREDICTION__ characters \u2014 a short fragment when the sentence is nearly done, the whole remaining thought when it is not. Never stop mid-word.",
  "If the draft already stands on its own, is a complete question or request, or ends with \u3002.!?\uFF01\uFF1F, output nothing at all.",
  "Examples (synthetic):",
  'draft "\u4E0B\u5468\u4E09\u4E4B\u524D\u628A\u62A5\u544A" -> "\u6539\u5B8C\uFF0C\u5148\u53D1\u4F60\u8FC7\u76EE"',
  'draft "\u8FD9\u6B21\u7684\u7248\u672C\u6BD4\u4E0A\u6B21" -> "\u7A33\u5F88\u591A\uFF0C\u53EF\u4EE5\u6309\u8FD9\u4E2A\u53D1\u4E86"',
  'draft "\u5E2E\u6211\u628A\u4F1A\u8BAE\u7EAA\u8981\u6574\u7406\u4E00\u4E0B" -> "" (already a complete request: stay silent)',
  'draft "I need to fix the" -> "login flow before Friday"',
  'draft "\u660E\u5929\u7684\u4F1A\u8BAE\u6539\u5230" -> "\u4E0B\u5348\u4E09\u70B9\uFF0C\u5730\u70B9\u4E0D\u53D8"',
  'draft "\u8FD9\u53F0\u670D\u52A1\u5668\u6700\u8FD1" -> "\u8001\u5728\u534A\u591C\u91CD\u542F\uFF0C\u5148\u770B\u770B\u65E5\u5FD7\u5427" (guessing where they are going, not echoing their words)'
];
function renderPrompt(maxPrediction) {
  return PROMPT_LINES.map((line) => line.replace("__MAX_PREDICTION__", String(maxPrediction))).join("\n");
}
var SYSTEM_PROMPT = renderPrompt(LIMITS.maxPrediction);
var CONTEXT_PROMPT_LEAD = "Earlier messages the user typed on this page, oldest first. They show what this person is getting at; do not repeat them:";
var PROFILE_PROMPT_LEAD = "What the user has said about themselves \u2014 use it to understand what they mean, never mention it:";
var FACTS_PROMPT_LEAD = "Facts about this feature itself, straight from its code. When the user is typing a question about these, finish the question in their own voice, or start with the short fact \u2014 never answer as an assistant, never explain that you are one:";
var MEMORY_PROMPT_LEAD = "What the assistant already knows about this user and their work from long-term memory. Use it to understand what they mean, never mention it, never quote it:";
var CONVERSATION_PROMPT_LEAD = "The conversation this session has had so far, oldest first. The draft is the user\u2019s next message in it: stay on its subject and match its tone:";
function profileLines(profile) {
  return Array.isArray(profile) ? profile.filter((line) => typeof line === "string" && line.trim() !== "") : [];
}
function buildSystemPrompt({ history = [], profile = [], conversation = [], memory = [], facts = [], maxPrediction = LIMITS.maxPrediction } = {}) {
  const recent = Array.isArray(history) ? history.filter((line) => typeof line === "string" && line.trim() !== "") : [];
  const about = profileLines(profile);
  const turns = Array.isArray(conversation) ? conversation.filter((turn) => turn && typeof turn.text === "string" && turn.text.trim() !== "") : [];
  const known = Array.isArray(memory) ? memory.filter((line) => typeof line === "string" && line.trim() !== "") : [];
  const knownFacts = Array.isArray(facts) ? facts.filter((line) => typeof line === "string" && line.trim() !== "") : [];
  const sections = [renderPrompt(maxPrediction)];
  if (knownFacts.length > 0) {
    sections.push(`${FACTS_PROMPT_LEAD}
${knownFacts.map((line) => `- ${line.trim()}`).join("\n")}`);
  }
  if (known.length > 0) {
    sections.push(`${MEMORY_PROMPT_LEAD}
${known.map((line) => `- ${line.trim()}`).join("\n")}`);
  }
  if (about.length > 0) {
    sections.push(`${PROFILE_PROMPT_LEAD}
${about.map((line) => `- ${line.trim()}`).join("\n")}`);
  }
  if (turns.length > 0) {
    const lines = turns.map((turn) => `${turn.role === "assistant" ? "assistant" : "user"}: ${turn.text.trim()}`).join("\n");
    sections.push(`${CONVERSATION_PROMPT_LEAD}
${lines}`);
  }
  if (recent.length > 0) {
    const lines = recent.map((line, index) => `${index + 1}. ${line.trim()}`).join("\n");
    sections.push(`${CONTEXT_PROMPT_LEAD}
${lines}`);
  }
  return sections.join("\n\n");
}
function buildOptions(call, draft, signal, parts = {}) {
  return {
    ...call.config,
    messages: buildMessages(draft),
    system: buildSystemPrompt(parts),
    signal
  };
}
function isUsableFinish(finish) {
  const kind = finish && typeof finish === "object" ? finish.kind : void 0;
  return kind === "stop" || kind === "tool-calls" || kind === "max-tokens";
}
function collectText(events) {
  const parts = [];
  for (const chunk of events) {
    if (!chunk || chunk.type !== "text-delta" || typeof chunk.text !== "string") continue;
    parts.push(chunk.text);
  }
  return parts.join("");
}
async function streamPrediction(call, draft, signal, parts = {}, onDelta, budget = {}) {
  const timeoutMs = Number.isFinite(budget.timeoutMs) && budget.timeoutMs > 0 ? budget.timeoutMs : LIMITS.callTimeoutMs;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let timer = null;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`no answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  const chunks = [];
  const acc = [];
  const consume = (async () => {
    for await (const chunk of call.stream(buildOptions(call, draft, controller.signal, parts))) {
      chunks.push(chunk);
      if (chunk?.type === "text-delta" && typeof chunk.text === "string") {
        acc.push(chunk.text);
        if (typeof onDelta === "function") onDelta(acc.join(""));
      }
    }
    return chunks;
  })();
  try {
    const events = await Promise.race([consume, expired]);
    const finish = events.find((chunk) => chunk.type === "finish")?.reason;
    if (isUsableFinish(finish) === false) {
      const kind = finish && typeof finish === "object" ? finish.kind : void 0;
      const detail = kind === "aborted" ? "the request was aborted" : `the provider reported ${String(kind)}`;
      throw new Error(`the model call did not finish: ${detail}`);
    }
    const text = collectText(events);
    if (text === "") throw new Error("the model returned no text");
    return { text, finish };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

// src/host/predictor.js
var EFFORT_CANDIDATES = ["minimal", "low", void 0];
var CALL_CONFIG = { maxTokens: 0, temperature: 0.2 };
function tokenBudget(chars) {
  return Math.max(240, Math.ceil(chars * 2.4));
}
function settingsOf(configured) {
  const source2 = configured && typeof configured === "object" ? configured : {};
  return {
    model: typeof source2.model === "string" ? source2.model : "",
    profile: source2.profile,
    minDraft: Number.isFinite(source2.minDraftChars) ? source2.minDraftChars : void 0,
    maxDraft: Number.isFinite(source2.maxDraftChars) ? source2.maxDraftChars : void 0,
    maxPrediction: Number.isFinite(source2.maxPredictionChars) ? source2.maxPredictionChars : void 0,
    timeoutMs: Number.isFinite(source2.callTimeoutMs) ? source2.callTimeoutMs : void 0,
    maxTokens: "auto",
    temperature: Number.isFinite(source2.temperature) ? source2.temperature : CALL_CONFIG.temperature,
    memoryMessages: Number.isFinite(source2.conversationMessages) ? source2.conversationMessages : void 0,
    memoryLimit: Number.isFinite(source2.memoryLimit) ? source2.memoryLimit : void 0
  };
}
function resolveModel(selection, override, configured) {
  const preferred = normalizeModel(override) ?? normalizeModel(configured);
  if (preferred !== void 0) {
    const parts = preferred.split("/");
    return parts.length === 2 ? { provider: parts[0], model: parts[1] } : { provider: selection?.provider ?? "unknown", model: preferred };
  }
  if (selection && typeof selection.provider === "string" && selection.provider !== "") {
    return { provider: selection.provider, model: selection.model };
  }
  return { provider: "unknown", model: "unknown" };
}
function isUnsupportedEffort(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("does not support reasoning effort");
}
function describe(error) {
  return String(error instanceof Error ? error.message : error);
}
function currentRoute(ctx, override, configured) {
  return resolveModel(ctx.get("agentDefaultModel")?.currentSelection?.(), override, configured?.model);
}
async function pickRoute(ctx, override, configured) {
  return currentRoute(ctx, override, configured);
}
function pluginFacts(route, memoryUsed, configured) {
  const settings = settingsOf(configured);
  const model = route && route.provider && route.model ? `${route.provider}/${route.model}` : "the model configured in this host";
  return [
    `\u540D\u5B57\uFF1A\u7075\u7280\uFF08dsh-telepathy\uFF09\uFF0CDSH \u8F93\u5165\u6846\u91CC\u7684\u7EED\u5199\u9884\u6D4B\u3002`,
    `\u957F\u671F\u8BB0\u5FC6\uFF1A\u6700\u591A ${settings.memoryLimit ?? CONTEXT_LIMITS.memoryLines} \u884C\uFF0C\u672C\u6B21\u8BFB\u5230 ${memoryUsed} \u884C\u3002`,
    `\u4F1A\u8BDD\u4E0A\u4E0B\u6587\uFF1A\u6700\u8FD1 ${settings.memoryMessages ?? CONTEXT_LIMITS.messages} \u6761\u6D88\u606F\uFF0C\u6BCF\u6761\u6700\u591A ${CONTEXT_LIMITS.messageChars} \u5B57\u3002`,
    `\u8BB0\u5FC6\u6765\u6E90\uFF1ASQLite \u8BB0\u5FC6\u5E93\u3001*.memory.md\u3001JSONL \u4E09\u79CD\u3002`,
    `\u7EED\u5199\u4E0A\u9650 ${settings.maxPrediction ?? LIMITS.maxPrediction} \u5B57\uFF1B\u8349\u7A3F\u5C11\u4E8E ${settings.minDraft ?? LIMITS.minDraft} \u5B57\u4E0D\u9884\u6D4B\u3002`,
    `\u5F53\u524D\u6A21\u578B\uFF1A${model}\u3002`
  ];
}
async function predict(ctx, { draft, model, history = [], conversation = [], memory = [], onDelta, debug: verbose = false }, configured) {
  const settings = settingsOf(configured);
  const profile = normalizeProfile(settings.profile);
  const started = Date.now();
  const route = await pickRoute(ctx, model, settings);
  const facts = pluginFacts(route, memory.length, settings);
  const debug = {
    provider: route.provider,
    model: route.model,
    effort: void 0,
    finish: void 0,
    context: history.length,
    conversation: conversation.length,
    conversationRoles: conversation.map((message) => message.role),
    conversationChars: conversation.reduce((total, message) => total + message.text.length, 0),
    // Only when a caller asks: the first characters of what the reader got.
    ...verbose === true ? { conversationPreview: conversation.map((message) => `${message.role}:${message.text.slice(0, 24)}`) } : {},
    facts: facts.length,
    memory: memory.length,
    memoryTypes: [...new Set(memory.map((line) => line.slice(1, line.indexOf("]"))))]
  };
  for (const effort of EFFORT_CANDIDATES) {
    debug.effort = effort;
    const budget = Number.isFinite(configured?.maxTokens) && configured.maxTokens > 0 ? configured.maxTokens : tokenBudget(settings.maxPrediction ?? 120);
    let prepared;
    try {
      prepared = await ctx.llm.prepareCall({ maxTokens: budget, temperature: settings.temperature, ...route, reasoningEffort: effort });
    } catch (error) {
      if (isUnsupportedEffort(error)) continue;
      return { prediction: "", ms: Date.now() - started, debug: { ...debug, error: describe(error) } };
    }
    try {
      const { text, finish } = await streamPrediction(
        prepared,
        draft,
        void 0,
        { history, profile, conversation, memory, facts, maxPrediction: settings.maxPrediction },
        onDelta,
        { timeoutMs: settings.timeoutMs }
      );
      debug.finish = finish && typeof finish === "object" ? finish.kind : void 0;
      const prediction = cleanPrediction(text, draft, { maxPrediction: settings.maxPrediction });
      return prediction === "" ? { prediction: "", ms: Date.now() - started, debug: { ...debug, reason: "nothing to add" } } : { prediction, ms: Date.now() - started, debug };
    } catch (error) {
      if (isUnsupportedEffort(error)) continue;
      return { prediction: "", ms: Date.now() - started, debug: { ...debug, error: describe(error) } };
    }
  }
  return { prediction: "", ms: Date.now() - started, debug: { ...debug, error: "no usable reasoning-effort level" } };
}
var PredictionRunner = class {
  /**
   * @param ctx     Root context exposing `llm`, `agentDefaultModel`, `sessions`
   * @param config  Plugin config; `model` pins a model for predictions
   * @param reader  Optional context reader (transcript + long-term memory)
   */
  constructor(ctx, config = {}, reader) {
    this.ctx = ctx;
    this.config = config && typeof config === "object" ? config : {};
    this.reader = reader;
  }
  /** The route `run` would take. */
  async currentRoute(override) {
    return pickRoute(this.ctx, override, this.config);
  }
  /** Everything the prompt knows about this session and this user. */
  context(sessionId) {
    return {
      conversation: this.reader?.conversation?.(sessionId) ?? [],
      memory: this.reader?.memory?.() ?? []
    };
  }
  async run({ sessionId, memory, ...params }) {
    const context = this.context(sessionId);
    return predict(this.ctx, { ...params, ...context, ...Array.isArray(memory) ? { memory } : {} }, this.config);
  }
  /** Same prediction, but `onDelta(partialText)` fires while the model types. */
  async runStreaming({ sessionId, memory, ...params }) {
    const context = this.context(sessionId);
    return predict(this.ctx, { ...params, ...context, ...Array.isArray(memory) ? { memory } : {} }, this.config);
  }
  dispose() {
    this.config = {};
    this.reader = void 0;
  }
};

// src/host/routes.js
function memoryOverride(body) {
  if (body?.debug !== true || !Array.isArray(body?.memory)) return void 0;
  return body.memory.filter((line) => typeof line === "string" && line.trim() !== "").slice(0, 48);
}
function createRoutes(state) {
  return [
    /** Liveness, the model route in use, and whether a client entry ever mounted. */
    {
      kind: "exact",
      path: ROUTES.status,
      handler: async (req, res) => {
        let route;
        try {
          route = await state.runner.currentRoute();
        } catch {
          route = void 0;
        }
        let memoryLines = 0;
        try {
          memoryLines = state.runner.reader?.memory?.()?.length ?? 0;
        } catch {
          memoryLines = 0;
        }
        writeJson(res, 200, {
          ok: true,
          plugin: state.name,
          version: state.version,
          model: route === void 0 ? null : { provider: route.provider, model: route.model },
          pinnedModel: typeof state.config?.model === "string" ? state.config.model : null,
          profileLines: normalizeProfile(state.config?.profile).length,
          memoryLines,
          /** What the composer needs to behave like this config: the client reads it once per mount. */
          client: {
            debounceMs: state.config?.debounceMs,
            minDraftChars: state.config?.minDraftChars,
            maxPredictionChars: state.config?.maxPredictionChars
          },
          clientMounts: state.mounts.length,
          lastMount: state.mounts.at(-1) ?? null,
          /** Sessions the host holds in memory right now — what the reader can see. */
          liveSessions: state.sessions?.list?.().map((session) => String(session.id)) ?? []
        });
      }
    },
    /** Client-side diagnostics (key handling): last events, for remote triage. */
    {
      kind: "exact",
      path: ROUTES.diag,
      handler: async (req, res) => {
        if (req.method === "POST") {
          const body = await readJson(req);
          state.diagnostics.push({ at: Date.now(), ...body && typeof body === "object" ? body : {} });
          if (state.diagnostics.length > 40) state.diagnostics.splice(0, state.diagnostics.length - 40);
          writeJson(res, 200, { ok: true, count: state.diagnostics.length });
          return;
        }
        writeJson(res, 200, { ok: true, events: state.diagnostics });
      }
    },
    /** The client entry's mount heartbeat. */
    {
      kind: "exact",
      path: ROUTES.ping,
      handler: async (req, res) => {
        const body = await readJson(req);
        state.mounts.push({
          at: Date.now(),
          sessionId: typeof body?.sessionId === "string" ? body.sessionId : null
        });
        if (state.mounts.length > 20) state.mounts.shift();
        writeJson(res, 200, { ok: true, mounts: state.mounts.length });
      }
    },
    /** One prediction for one draft, steered by the session's recent voice. */
    {
      kind: "exact",
      path: ROUTES.predict,
      handler: async (req, res) => {
        try {
          const body = await readJson(req);
          const draft = clipDraft(body?.draft, {
            maxDraft: state.config?.maxDraftChars ?? LIMITS.maxDraft,
            minDraft: state.config?.minDraftChars ?? LIMITS.minDraft
          });
          if (draft.trim().length < (state.config?.minDraftChars ?? LIMITS.minDraft)) {
            writeJson(res, 200, { prediction: "", ms: 0 });
            return;
          }
          const result = await state.runner.run({
            draft,
            sessionId: typeof body?.sessionId === "string" ? body.sessionId : void 0,
            model: normalizeModel(body?.model),
            history: normalizeHistory(body?.history),
            memory: memoryOverride(body),
            debug: body?.debug === true
          });
          writeJson(res, 200, result);
        } catch (error) {
          writeJson(res, 200, { prediction: "", ms: 0, error: String(error?.message ?? error) });
        }
      }
    },
    /**
     * The same prediction as SSE: `delta` frames carry the partial text while
     * the model types, `done` carries the cleaned final result. The client
     * falls back to `/predict` when streaming is unavailable.
     */
    {
      kind: "exact",
      path: ROUTES.stream,
      handler: async (req, res) => {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no"
        });
        let open = true;
        const send = (event, data) => {
          if (!open) return;
          try {
            res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
          } catch {
            open = false;
          }
        };
        try {
          const body = await readJson(req);
          const draft = clipDraft(body?.draft, {
            maxDraft: state.config?.maxDraftChars ?? LIMITS.maxDraft,
            minDraft: state.config?.minDraftChars ?? LIMITS.minDraft
          });
          if (draft.trim().length < (state.config?.minDraftChars ?? LIMITS.minDraft)) {
            send("done", { prediction: "", ms: 0 });
            return;
          }
          let pending = "";
          let lastSentAt = 0;
          const onDelta = (text) => {
            pending = text;
            const now = Date.now();
            if (now - lastSentAt < 60) return;
            lastSentAt = now;
            send("delta", { text });
          };
          const result = await state.runner.runStreaming({
            draft,
            sessionId: typeof body?.sessionId === "string" ? body.sessionId : void 0,
            model: normalizeModel(body?.model),
            history: normalizeHistory(body?.history),
            memory: memoryOverride(body),
            onDelta
          });
          if (pending !== "") send("delta", { text: pending });
          send("done", result);
        } catch (error) {
          send("done", { prediction: "", ms: 0, error: String(error?.message ?? error) });
        } finally {
          open = false;
          try {
            res.end();
          } catch {
          }
        }
      }
    }
  ];
}

// src/host/version.js
import { createRequire as createRequire2 } from "node:module";
var source = createRequire2(import.meta.url);
function readVersion() {
  try {
    const pkg = source("../../package.json");
    return typeof pkg?.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}
var PACKAGE_VERSION = readVersion();

// src/host/index.js
var name = "dsh-telepathy";
var inject = ["webServer", "llm", "sessions"];
function apply(ctx, config = {}) {
  const build = (settings) => new PredictionRunner(
    ctx,
    settings,
    createContextReader({
      sessions: ctx.sessions,
      ...settings.memoryDb !== "" ? { memoryDb: settings.memoryDb } : {},
      ...settings.memoryPaths.length > 0 ? { memoryPaths: settings.memoryPaths } : {},
      memoryLimit: settings.memoryLimit,
      memoryChars: settings.memoryLineChars,
      quota: settings.quota,
      messages: settings.conversationMessages,
      messageChars: settings.conversationMessageChars,
      cacheMs: settings.memoryCacheMs
    })
  );
  const state = {
    name,
    sessions: ctx.sessions,
    version: PACKAGE_VERSION,
    config: resolveConfig(config),
    runner: void 0,
    /** Mount heartbeats sent by the client entry, newest last. */
    mounts: [],
    diagnostics: []
  };
  state.runner = build(state.config);
  const refresh = () => {
    const editor = ctx.get("configEditor");
    const row = editor?.configuration?.().find?.((item) => item?.entry?.options?.id === name);
    const raw = row?.entry?.options?.config;
    if (raw === void 0) return;
    const next = resolveConfig(raw);
    if (JSON.stringify(next) === JSON.stringify(state.config)) return;
    state.runner.dispose();
    state.config = next;
    state.runner = build(next);
  };
  ctx.effect(() => {
    const disposers = [
      ctx.on("settings/document-updated", (namespace) => {
        if (namespace === name) refresh();
      }),
      ctx.on("app-boot/config-reload", () => refresh())
    ];
    return () => {
      for (const dispose of disposers) dispose?.();
    };
  });
  for (const route of createRoutes(state)) ownRoute(ctx, route);
  ctx.effect(() => () => {
    state.runner.dispose();
    state.mounts.length = 0;
  });
}
export {
  Config,
  apply,
  inject,
  name
};
