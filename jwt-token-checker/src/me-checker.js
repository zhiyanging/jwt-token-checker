import { createHash } from "node:crypto";
import { tokenPlanType } from "./checker.js";

export const ME_URL = "https://chatgpt.com/backend-api/me";

function messageFrom(body, fallback) {
  if (!body || typeof body !== "object") return fallback;
  const clean = (value) => {
    const text = String(value || "").trim();
    if (text.startsWith("<")) return "目标接口返回 HTML 页面，可能被风控或访问策略拦截";
    return text.slice(0, 300);
  };
  if (typeof body.error === "string") return clean(body.error);
  if (body.error && typeof body.error.message === "string") return body.error.message;
  if (typeof body.message === "string") return clean(body.message);
  if (typeof body.detail === "string") return clean(body.detail);
  return fallback;
}

function userSummary(body) {
  const parts = [];
  if (body.email) parts.push(body.email);
  if (body.name) parts.push(body.name);
  if (body.country) parts.push(body.country);
  return parts.length ? `用户信息读取成功：${parts.join(" / ")}` : "用户信息读取成功，Token 当前可用";
}

export function classifyMeResponse(httpStatus, body = {}) {
  if (httpStatus >= 200 && httpStatus < 300 && body?.object === "user") {
    return { status: "available", detail: userSummary(body) };
  }
  if (httpStatus === 401) {
    return { status: "expired_or_invalid", detail: messageFrom(body, "认证失败：Token 已过期、撤销或无效") };
  }
  if (httpStatus === 403) {
    return { status: "forbidden", detail: messageFrom(body, "权限或风控拒绝，无法判断是否过期") };
  }
  if (httpStatus === 429) {
    return { status: "rate_limited", detail: messageFrom(body, "请求被限流，无法判断是否过期") };
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return { status: "business_error", detail: messageFrom(body, `HTTP ${httpStatus}，请求未被接受`) };
  }
  return { status: "unknown", detail: messageFrom(body, `HTTP ${httpStatus || "未知"}，无法判断`) };
}

export async function checkMeToken(item, timeoutMs = 30_000, fetchImpl = fetch) {
  const token = String(item.token || "").trim();
  const base = {
    source: item.source || "",
    label: item.label || "",
    email: item.email || "",
    name: "",
    userId: "",
    country: "",
    plan_type: tokenPlanType(token) || "unknown",
    fingerprint: createHash("sha256").update(token).digest("hex").slice(0, 12),
    status: "unknown",
    httpStatus: null,
    detail: "",
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(ME_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36",
        "x-openai-target-path": "/backend-api/me",
        "x-openai-target-route": "/backend-api/me",
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { message: text.slice(0, 300) };
    }
    return {
      ...base,
      email: typeof body.email === "string" && body.email.trim() ? body.email.trim() : base.email,
      name: typeof body.name === "string" ? body.name : "",
      userId: typeof body.id === "string" ? body.id : "",
      country: typeof body.country === "string" ? body.country : "",
      httpStatus: response.status,
      ...classifyMeResponse(response.status, body),
    };
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return {
      ...base,
      status: "unknown",
      detail: timedOut ? `请求超过 ${Math.round(timeoutMs / 1000)} 秒` : `网络请求失败：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkMeConcurrently(items, requestedConcurrency = 5, timeoutMs = 30_000) {
  if (!items.length) return [];
  const concurrency = Math.max(1, Math.min(Number(requestedConcurrency) || 5, 20, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runner() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await checkMeToken(items[index], timeoutMs);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, runner));
  return results;
}
