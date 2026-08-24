import { tokenPlanType } from "./checker.js";

const PROMO_URL = "https://chatgpt.com/backend-api/promo_campaign/check_coupon";
const CAMPAIGN_ID = "plus-1-month-free";
const ELIGIBLE_STATES = new Set(["eligible"]);
const INELIGIBLE_STATES = new Set([
  "ineligible",
  "not_eligible",
  "redeemed",
  "already_redeemed",
  "expired",
  "unavailable",
]);

function checkedAt() {
  return new Date().toISOString();
}

function baseFreeTrialResult() {
  return {
    campaign_id: CAMPAIGN_ID,
    status: "unknown",
    eligible: null,
    state: "",
    checked_at: checkedAt(),
    error: "",
    redeemed_by_user: false,
    redeemed_by_workspace: false,
  };
}

function classify(payload) {
  const state = String(payload.state || payload.status || payload.eligibility || "").trim().toLowerCase();
  const explicit = payload.eligible;
  if (ELIGIBLE_STATES.has(state) || explicit === true) {
    return { status: "eligible", eligible: true, state: state || "eligible" };
  }
  if (INELIGIBLE_STATES.has(state) || explicit === false) {
    return { status: "not_eligible", eligible: false, state: state || "not_eligible" };
  }
  return { status: "unknown", eligible: null, state: state || "unknown" };
}

export function parseFreeTrialResult(body, coupon) {
  const base = baseFreeTrialResult();
  base.campaign_id = coupon || base.campaign_id;
  if (!body || typeof body !== "object") {
    base.error = "invalid_response";
    return base;
  }
  const classified = classify(body);
  base.status = classified.status;
  base.eligible = classified.eligible;
  base.state = classified.state;
  const redemption = body.redemption;
  if (redemption && typeof redemption === "object") {
    base.redeemed_by_user = !!redemption.redeemed_by_user;
    base.redeemed_by_workspace = !!redemption.redeemed_by_workspace;
    if (redemption.redeemed_by_user) base.detail = "已兑换";
    else if (redemption.redeemed_by_workspace) base.detail = "已兑换（工作区）";
    else base.detail = "未兑换";
  }
  if (base.status === "unknown") base.error = "unrecognized_state";
  return base;
}

export async function checkFreeTrial(
  accessToken,
  {
    coupon = CAMPAIGN_ID,
    timeoutMs = 15_000,
    fetchImpl = fetch,
  } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = String(accessToken || "").trim();
    if (!token) return { ...baseFreeTrialResult(), error: "missing_access_token" };

    const planType = tokenPlanType(token);
    if (!["free", ""].includes(planType)) {
      return { ...baseFreeTrialResult(), status: "skipped", detail: `非 Free 账号（plan=${planType}）` };
    }

    const response = await fetchImpl(`${PROMO_URL}?coupon=${encodeURIComponent(coupon)}&is_coupon_from_query_param=false`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36",
        "x-openai-target-path": "/backend-api/promo_campaign/check_coupon",
        "x-openai-target-route": "/backend-api/promo_campaign/check_coupon",
      },
      signal: controller.signal,
    });

    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return { ...baseFreeTrialResult(), error: "invalid_json" };
    }

    if (response.status !== 200) {
      return { ...baseFreeTrialResult(), status: "http_error", error: `http_${response.status}` };
    }

    const result = parseFreeTrialResult(body, coupon);
    result.status = classify(body).status;
    return result;
  } catch (error) {
    return {
      ...baseFreeTrialResult(),
      error: error?.name === "AbortError" ? "timeout" : `exception:${error?.name || "Error"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkFreeTrialsForTokens(tokens, coupons, concurrency = 3, timeoutMs = 15_000) {
  const queue = [];
  for (const token of tokens) for (const coupon of coupons) queue.push({ token, coupon });
  if (!queue.length) return [];

  const results = new Array(queue.length);
  const limit = Math.max(1, Math.min(concurrency, 20, queue.length));
  let nextIndex = 0;

  async function runner() {
    while (nextIndex < queue.length) {
      const index = nextIndex++;
      const { token, coupon } = queue[index];
      results[index] = { token, coupon, ...(await checkFreeTrial(token, { coupon, timeoutMs })) };
    }
  }

  await Promise.all(Array.from({ length: limit }, runner));
  return results;
}
