#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { parseContent } from "./importer.js";
import { checkMeConcurrently, checkMeToken } from "./me-checker.js";
import { checkFreeTrial, checkFreeTrialsForTokens } from "./promo-checker.js";
import { checkGcashEligibility } from "./gcash-checker.js";

const ROOT = fileURLToPath(new URL("../public/", import.meta.url));
const PORT = Number(process.env.JWT_CHECKER_PORT || 8787);
const MAX_BODY = 25 * 1024 * 1024;
const DEFAULT_COUPONS = ["plus-1-month-free"];
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function json(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

function normalizeCoupons(value) {
  const coupons = Array.isArray(value)
    ? [...new Set(value.map((coupon) => String(coupon).trim()).filter(Boolean))]
    : [];
  return coupons.length ? coupons : DEFAULT_COUPONS;
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("导入内容超过 25 MB 限制");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function checkInputs(body) {
  const inputs = Array.isArray(body.inputs) ? body.inputs : [];
  const workers = Math.max(1, Math.min(Number(body.workers) || 5, 20));
  const timeoutMs = Math.max(5_000, Math.min(Number(body.timeoutSeconds) * 1000 || 30_000, 60_000));
  const coupons = normalizeCoupons(body.coupons);
  const gcash = body.gcash === true || body.gcashEnabled === true;
  const proxyUrl = String(body.proxyUrl || "").trim();
  const items = [];
  for (const input of inputs) {
    const name = String(input?.name || "粘贴内容");
    const content = String(input?.content || "");
    items.push(...parseContent(content, name, extname(name).toLowerCase()));
  }

  const seen = new Set();
  const unique = items.filter((item) => {
    if (seen.has(item.token)) return false;
    seen.add(item.token);
    return true;
  });
  return { unique, workers, timeoutMs, coupons, gcash, proxyUrl };
}

function writeNdjson(response, event) {
  response.write(`${JSON.stringify(event)}\n`);
}

async function checkPromoMap(token, coupons, timeoutMs) {
  const promos = {};
  await Promise.all(coupons.map(async (coupon) => {
    const promo = await checkFreeTrial(token, { coupon, timeoutMs });
    promos[coupon] = {
      state: promo.state || "",
      eligible: promo.eligible,
      detail: promo.detail || "",
      redeemed_by_user: promo.redeemed_by_user,
      redeemed_by_workspace: promo.redeemed_by_workspace,
    };
  }));
  return promos;
}

async function streamCheckRequest(body, response) {
  const { unique, workers, timeoutMs, coupons, gcash, proxyUrl } = checkInputs(body);
  if (!unique.length) return json(response, 400, { ok: false, error: "没有找到完整的三段式 JWT" });

  response.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Transfer-Encoding": "chunked",
  });
  writeNdjson(response, { type: "meta", total: unique.length, coupons, gcash });

  const counts = {};
  let nextIndex = 0;
  let completed = 0;

  async function runner() {
    while (nextIndex < unique.length) {
      const index = nextIndex++;
      const item = unique[index];
      const result = await checkMeToken(item, timeoutMs);
      if (coupons.length && result.status === "available") result.promos = await checkPromoMap(item.token, coupons, timeoutMs);
      if (gcash) result.gcash = await checkGcashEligibility(item.token, { proxyUrl, timeoutMs });
      counts[result.status] = (counts[result.status] || 0) + 1;
      completed += 1;
      writeNdjson(response, { type: "result", index, completed, total: unique.length, result, counts });
    }
  }

  await Promise.all(Array.from({ length: Math.min(workers, unique.length) }, runner));
  writeNdjson(response, { type: "done", total: unique.length, counts, coupons, gcash });
  response.end();
}

async function checkRequest(request, response) {
  try {
    const body = await readJson(request);
    if (body.stream) return streamCheckRequest(body, response);
    const { unique, workers, timeoutMs, coupons, gcash, proxyUrl } = checkInputs(body);
    if (!unique.length) return json(response, 400, { ok: false, error: "没有找到完整的三段式 JWT" });

    // 构建 token → fingerprint 映射，供优惠查询结果合并使用。
    const tokenToFp = new Map();
    for (const item of unique) {
      const fp = createHash("sha256").update(item.token).digest("hex").slice(0, 12);
      tokenToFp.set(item.token, fp);
    }

    const results = await checkMeConcurrently(unique, workers, timeoutMs);

    if (gcash) {
      await Promise.all(results.map(async (result, index) => {
        result.gcash = await checkGcashEligibility(unique[index].token, { proxyUrl, timeoutMs });
      }));
    }

    // 免费试用资格查询（优化版，对齐 Python 免费试用检测）
    if (coupons.length > 0) {
      const tokens = unique.map((item) => item.token);
      const promoList = await checkFreeTrialsForTokens(tokens, coupons, Math.min(workers, 5), timeoutMs);
      const promoMap = new Map();
      for (const entry of promoList) {
        const fp = tokenToFp.get(entry.token);
        if (!fp) continue;
        if (!promoMap.has(fp)) promoMap.set(fp, {});
        promoMap.get(fp)[entry.coupon] = {
          state: entry.state || "",
          eligible: entry.eligible,
          detail: entry.detail || "",
          redeemed_by_user: entry.redeemed_by_user,
          redeemed_by_workspace: entry.redeemed_by_workspace,
        };
      }
      for (const result of results) {
        const fp = result.fingerprint;
        if (promoMap.has(fp)) result.promos = promoMap.get(fp);
      }
    }

    const counts = results.reduce((acc, result) => {
      acc[result.status] = (acc[result.status] || 0) + 1;
      return acc;
    }, {});
    return json(response, 200, { ok: true, total: results.length, counts, coupons, gcash, results });
  } catch (error) {
    return json(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

async function staticRequest(request, response) {
  const url = new URL(request.url, "http://127.0.0.1");
  const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const safe = normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const path = join(ROOT, safe);
  if (!path.startsWith(ROOT)) return json(response, 404, { ok: false, error: "Not found" });
  try {
    const content = await readFile(path);
    response.writeHead(200, {
      "Content-Type": MIME[extname(path)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'",
    });
    response.end(content);
  } catch {
    json(response, 404, { ok: false, error: "Not found" });
  }
}

const server = createServer(async (request, response) => {
  if (request.method === "POST" && request.url === "/api/check") return checkRequest(request, response);
  if (request.method === "GET") return staticRequest(request, response);
  return json(response, 405, { ok: false, error: "Method not allowed" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`JWT Token Checker: http://127.0.0.1:${PORT}`);
});
