import { createHash } from "node:crypto";

function decodeJsonPart(part) {
  const value = Buffer.from(part, "base64url").toString("utf8");
  const parsed = JSON.parse(value);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error("JWT 分段不是 JSON 对象");
  }
  return parsed;
}

function timestamp(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  let number = Number(value);
  if (!Number.isFinite(number)) return null;
  if (number > 1e12) number /= 1000;
  return number;
}

function isoTime(value) {
  if (value === null || !Number.isFinite(value)) return "";
  try {
    return new Date(value * 1000).toISOString();
  } catch {
    return "";
  }
}

const FREE_PLAN_TYPES = new Set(["free"]);

/**
 * Read chatgpt_plan_type from JWT payload (https://api.openai.com/auth).
 * Mirrors gptfree-register free_trial_check.token_plan_type.
 */
export function tokenPlanType(accessToken) {
  const token = String(accessToken || "").trim();
  if (token.split(".").length < 3) return "";
  try {
    const payload = decodeJsonPart(token.split(".")[1]);
    const auth = payload["https://api.openai.com/auth"];
    if (!auth || typeof auth !== "object" || Array.isArray(auth)) return "";
    return String(auth.chatgpt_plan_type || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

export function tokenIsFreeAccount(accessToken) {
  return FREE_PLAN_TYPES.has(tokenPlanType(accessToken));
}

export function checkToken(item, nowSeconds = Date.now() / 1000, leeway = 0) {
  const token = String(item.token || "").trim();
  const base = {
    source: item.source || "",
    label: item.label || "",
    fingerprint: createHash("sha256").update(token).digest("hex").slice(0, 12),
    status: "invalid",
    expiresAt: "",
    remainingSeconds: null,
    issuer: "",
    algorithm: "",
    detail: "",
  };

  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((part) => !part)) {
      throw new Error("不是完整的三段式 JWT");
    }

    const header = decodeJsonPart(parts[0]);
    const payload = decodeJsonPart(parts[1]);
    const exp = timestamp(payload.exp);
    const nbf = timestamp(payload.nbf);
    base.algorithm = String(header.alg || "");
    base.issuer = String(payload.iss || "");
    base.expiresAt = isoTime(exp);

    if (nbf !== null && nowSeconds + leeway < nbf) {
      return { ...base, status: "not_yet_valid", detail: `将在 ${isoTime(nbf)} 生效` };
    }
    if (exp === null) {
      return { ...base, status: "no_exp", detail: "payload 中没有有效的 exp" };
    }

    base.remainingSeconds = Math.trunc(exp - nowSeconds);
    if (nowSeconds - leeway >= exp) {
      return { ...base, status: "expired", detail: "已超过 exp" };
    }
    return {
      ...base,
      status: "time_valid",
      detail: "exp 尚未到期（仅时间检查，未验证签名或撤销状态）",
    };
  } catch (error) {
    return { ...base, status: "invalid", detail: error instanceof Error ? error.message : String(error) };
  }
}
