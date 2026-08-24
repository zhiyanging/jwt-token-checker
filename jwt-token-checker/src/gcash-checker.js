import crypto from "node:crypto";
import { ProxyAgent, fetch as undiciFetch } from "undici";

export const GCASH_CHECKOUT_URL = "https://chatgpt.com/backend-api/payments/checkout";
const HOME_URL = "https://chatgpt.com/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0.0.0 Safari/537.36";

export function decodeJwtClaims(token) {
  try {
    const part = String(token).split(".")[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - part.length % 4) % 4), "base64").toString("utf8"));
  } catch { return null; }
}

export function extractGcashCpms(payload) {
  const root = payload?.checkout_session && typeof payload.checkout_session === "object" ? payload.checkout_session : payload;
  const methods = Array.isArray(root?.custom_payment_methods) ? root.custom_payment_methods : [];
  return methods.map((item) => typeof item === "string" ? item : item?.id).filter((id) => String(id || "").startsWith("cpmt_"));
}

export function normalizeGcashProxy(raw) {
  const value = String(raw || "").trim();
  if (!value) return { ok: false, reason: "proxy-required", message: "GCash 查询需要 HTTP/HTTPS PH 代理" };
  if (/^socks5h?:\/\//i.test(value) || /gate\d+\.ipweb\.cc/i.test(value)) {
    return { ok: false, reason: "proxy-socks-unsupported", message: "GCash 查询仅支持 HTTP/HTTPS CONNECT 代理" };
  }
  let url = value;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const parts = url.match(/^([^\s:/@]+):(\d{1,5}):([^\s:/@]+):([^\s:/@]+)$/);
    const at = url.match(/^([^\s:/@]+):([^\s@]+)@([^\s:/@]+):(\d{1,5})$/);
    if (parts) url = `http://${parts[3]}:${parts[4]}@${parts[1]}:${parts[2]}`;
    else if (at) url = `http://${at[1]}:${at[2]}@${at[3]}:${at[4]}`;
  }
  // 常见代理用户名格式中的国家码强制改为 PH，保证建单地区一致。
  url = url.replace(/(\/\/B_\d+_)[A-Z]{2,3}(_)/i, "$1PH$2").replace(/([_-]country-)[A-Za-z]{2,3}([_-]|$)/i, "$1PH$2");
  return { ok: true, proxy: url };
}

function parseBody(text) { try { return JSON.parse(text); } catch { return null; } }
function cookieHeader(jar) { return Object.entries(jar).map(([key, value]) => `${key}=${value}`).join("; "); }
function mergeCookies(jar, headers) {
  const list = headers?.getSetCookie?.() || String(headers?.get("set-cookie") || "").split(/,(?=[^;]+?=)/).filter(Boolean);
  for (const raw of list) { const pair = String(raw).split(";", 1)[0]; const at = pair.indexOf("="); if (at > 0) jar[pair.slice(0, at)] = pair.slice(at + 1); }
}

async function request(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(5_000, options.timeoutMs || 30_000));
  try {
    const response = await (options.fetchImpl || undiciFetch)(url, { ...options, dispatcher: options.proxy ? new ProxyAgent(options.proxy) : undefined, signal: controller.signal });
    return { status: response.status, headers: response.headers, body: await response.text() };
  } finally { clearTimeout(timer); }
}

export async function checkGcashEligibility(token, { proxyUrl = "", timeoutMs = 30_000, fetchImpl } = {}) {
  const prepared = normalizeGcashProxy(proxyUrl);
  if (!prepared.ok) return { ok: false, has_gcash: null, reason: prepared.reason, message: prepared.message };
  const claims = decodeJwtClaims(token) || {};
  const auth = claims["https://api.openai.com/auth"] || {};
  const profile = claims["https://api.openai.com/profile"] || {};
  const email = profile.email || null;
  const accountId = auth.chatgpt_account_id || null;
  const deviceId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const jar = {};
  try {
    const warm = await request(HOME_URL, { method: "GET", proxy: prepared.proxy, timeoutMs: Math.min(timeoutMs, 15_000), fetchImpl, headers: { accept: "text/html,*/*", "accept-language": "en-PH,en;q=0.9", "user-agent": UA } });
    mergeCookies(jar, warm.headers);
  } catch { /* warmup is best effort */ }
  const headers = {
    authorization: `Bearer ${token}`, accept: "*/*", "content-type": "application/json", origin: "https://chatgpt.com", referer: "https://chatgpt.com/", "user-agent": UA,
    "accept-language": "en-PH,en;q=0.9", "oai-device-id": deviceId, "oai-session-id": sessionId,
    ...(accountId ? { "chatgpt-account-id": accountId } : {}), ...(cookieHeader(jar) ? { cookie: cookieHeader(jar) } : {}),
    "x-openai-target-path": "/backend-api/payments/checkout", "x-openai-target-route": "/backend-api/payments/checkout",
  };
  let response;
  try {
    response = await request(GCASH_CHECKOUT_URL, { method: "POST", proxy: prepared.proxy, timeoutMs, fetchImpl, headers, body: JSON.stringify({ entry_point: "all_plans_pricing_modal", plan_name: "chatgptplusplan", billing_details: { country: "PH", currency: "PHP" }, checkout_ui_mode: "custom" }) });
  } catch (error) {
    return { ok: false, has_gcash: false, reason: error?.name === "AbortError" ? "timeout" : "checkout-failed", email, account_id: accountId, message: "GCash 建单网络异常", error: String(error?.message || error).slice(0, 200) };
  }
  const body = parseBody(response.body);
  const base = { http_status: response.status, email, account_id: accountId };
  if (response.status === 401) return { ...base, ok: false, has_gcash: false, reason: "token-invalid", message: "AC token 无效或已失效" };
  if (response.status === 403 || /risk|forbidden/i.test(response.body || "")) return { ...base, ok: false, has_gcash: false, reason: "risk-blocked", message: "账号被风控或拒绝建单" };
  if (!body || typeof body !== "object") return { ...base, ok: false, has_gcash: false, reason: "checkout-failed", message: "建单响应无法解析" };
  const sessionIdFromBody = String(body.checkout_session_id || body.checkout_session?.id || body.checkout_session?.checkout_session_id || "");
  if (!sessionIdFromBody) return { ...base, ok: false, has_gcash: false, reason: "checkout-failed", message: "未拿到 checkout_session_id" };
  const cpmt = extractGcashCpms(body);
  return { ...base, ok: true, has_gcash: cpmt.length > 0, gcash_pm_eligible: cpmt.length > 0, reason: cpmt.length ? "ok" : "pm-unavailable", session_id: sessionIdFromBody, cpmt, message: cpmt.length ? "建单返回 GCash 支付方式 (cpmt)" : "当前账号不具备 GCash 支付资格（建单未返回 GCash 选项）" };
}
