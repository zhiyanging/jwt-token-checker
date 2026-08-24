import { readFile } from "node:fs/promises";
import { extname } from "node:path";

// JWT 的 header/payload 都是 JSON，常规 base64url 编码以 eyJ 开头。
// 限定这个前缀可避免把 `name@example.com----JWT` 从邮箱处开始误匹配。
const JWT_RE = /(eyJ[A-Za-z0-9_-]*\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+)(?![A-Za-z0-9_-])/g;
const TOKEN_KEYS = new Set(["access_token", "accesstoken", "token", "jwt", "id_token", "idtoken"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function base64urlToBytes(str) {
  const base64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function base64urlDecode(str) {
  return new TextDecoder().decode(base64urlToBytes(str));
}

function normalizedKey(value) {
  return String(value).replaceAll("-", "_").toLowerCase();
}

function tokensIn(value) {
  return [...String(value || "").matchAll(JWT_RE)].map((match) => match[1]);
}

function emailValue(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return EMAIL_RE.test(text) ? text : "";
}

function emailFromObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  for (const key of ["email", "preferred_username", "upn", "unique_name"]) {
    const email = emailValue(value[key]);
    if (email) return email;
  }
  for (const child of [value.user, value.profile, value["https://api.openai.com/profile"]]) {
    const email = emailValue(child?.email);
    if (email) return email;
  }
  return "";
}

export function emailFromToken(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return "";
    const payload = JSON.parse(base64urlDecode(parts[1]));
    return emailFromObject(payload);
  } catch {
    return "";
  }
}

function mappingLabel(value, fallback = "") {
  for (const key of ["email", "name", "label", "account"]) {
    if (typeof value?.[key] === "string" && value[key].trim()) return value[key].trim();
  }
  return fallback;
}

function fromJson(value, source, label = "", inheritedEmail = "", output = []) {
  if (Array.isArray(value)) {
    value.forEach((child, index) => fromJson(child, source, label || `row-${index + 1}`, inheritedEmail, output));
    return output;
  }
  if (!value || typeof value !== "object") return output;

  const currentEmail = emailFromObject(value) || inheritedEmail;
  const currentLabel = currentEmail || mappingLabel(value, label);
  for (const [key, child] of Object.entries(value)) {
    if (TOKEN_KEYS.has(normalizedKey(key)) && typeof child === "string") {
      for (const token of tokensIn(child)) {
        const email = emailFromToken(token) || currentEmail;
        output.push({ source, label: email || currentLabel, email, token });
      }
    } else if (child && typeof child === "object") {
      fromJson(child, source, currentLabel, currentEmail, output);
    }
  }
  return output;
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value.length)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((value) => value.length)) rows.push(row);
  return rows;
}

function fromCsv(text, source) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map(normalizedKey);
  const output = [];
  rows.slice(1).forEach((values, rowIndex) => {
    const record = Object.fromEntries(headers.map((header, index) => [header, values[index] || ""]));
    const label = record.email || record.name || `row-${rowIndex + 2}`;
    for (const key of TOKEN_KEYS) {
      for (const token of tokensIn(record[key])) {
        const email = emailValue(record.email) || emailFromToken(token);
        output.push({ source, label: email || label, email, token });
      }
    }
  });
  return output;
}

function fromText(text, source) {
  const output = [];
  text.split(/\r?\n/).forEach((line, index) => {
    let label = `line-${index + 1}`;
    if (line.includes("----")) label = line.split("----", 1)[0].trim() || label;
    else if (line.includes("|")) label = line.split("|", 1)[0].trim() || label;
    for (const token of tokensIn(line)) {
      const email = emailValue(label) || emailFromToken(token);
      output.push({ source, label: email || label, email, token });
    }
  });
  return output;
}

export function parseContent(text, source = "stdin", extension = "") {
  const clean = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return [];

  if (extension === ".jsonl") {
    try {
      return clean.split(/\r?\n/).filter(Boolean).flatMap((line, index) => fromJson(JSON.parse(line), source, `row-${index + 1}`));
    } catch {
      return fromText(clean, source);
    }
  }
  if (extension === ".json" || clean.startsWith("{") || clean.startsWith("[")) {
    try {
      return fromJson(JSON.parse(clean), source);
    } catch {
      // 继续按文本查找，避免单条坏数据阻断整批导入。
    }
  }
  if (extension === ".csv") return fromCsv(clean, source);
  return fromText(clean, source);
}

export async function loadItems(files) {
  const items = [];
  if (!files || files.length === 0) {
    // 从 stdin 读取
    const chunks = [];
    for await (const chunk of process.stdin) {
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    items.push(...parseContent(text));
  } else {
    for (const file of files) {
      const content = await readFile(file, "utf8");
      items.push(...parseContent(content, file, extname(file).toLowerCase()));
    }
  }
  return items;
}


