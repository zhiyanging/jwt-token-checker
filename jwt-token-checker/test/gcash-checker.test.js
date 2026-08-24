import assert from "node:assert/strict";
import test from "node:test";
import { checkGcashEligibility, extractGcashCpms, normalizeGcashProxy } from "../src/gcash-checker.js";

test("GCash 代理规范化并强制 PH", () => {
  assert.equal(normalizeGcashProxy("").reason, "proxy-required");
  assert.equal(normalizeGcashProxy("host:8080:user:pass").proxy, "http://user:pass@host:8080");
  assert.equal(normalizeGcashProxy("http://B_123_US_x:pass@proxy:80").proxy, "http://B_123_PH_x:pass@proxy:80");
  assert.equal(normalizeGcashProxy("socks5://127.0.0.1:1080").reason, "proxy-socks-unsupported");
});

test("只识别 cpmt_* GCash 支付方式", () => {
  assert.deepEqual(extractGcashCpms({ checkout_session: { custom_payment_methods: [{ id: "cpmt_gcash" }, { id: "card" }] } }), ["cpmt_gcash"]);
});

test("GCash 建单返回 cpmt 时判定为符合", async () => {
  let calls = 0;
  const token = `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ "https://api.openai.com/profile": { email: "a@example.com" } })).toString("base64url")}.sig`;
  const result = await checkGcashEligibility(token, { proxyUrl: "http://127.0.0.1:8080", timeoutMs: 1_000, fetchImpl: async (url) => {
    calls += 1;
    if (url.endsWith("/")) return new Response("ok", { status: 200 });
    return new Response(JSON.stringify({ checkout_session_id: "oaics_demo", custom_payment_methods: [{ id: "cpmt_gcash" }] }), { status: 200 });
  } });
  assert.equal(calls, 2);
  assert.equal(result.has_gcash, true);
  assert.deepEqual(result.cpmt, ["cpmt_gcash"]);
});

test("无 cpmt 时流程成功但判定不符合", async () => {
  const result = await checkGcashEligibility("a.b.c", { proxyUrl: "http://127.0.0.1:8080", fetchImpl: async (url) => url.endsWith("/") ? new Response("ok") : new Response(JSON.stringify({ checkout_session_id: "oaics_demo", custom_payment_methods: [] })) });
  assert.equal(result.ok, true);
  assert.equal(result.reason, "pm-unavailable");
  assert.equal(result.has_gcash, false);
});
