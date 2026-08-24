import assert from "node:assert/strict";
import test from "node:test";
import { classifyMeResponse, checkMeToken, ME_URL } from "../src/me-checker.js";
import { tokenPlanType } from "../src/checker.js";

function jwt(payload, header = { alg: "RS256" }) {
  return `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
}

test("/me 成功归类为当前可用", () => {
  assert.equal(classifyMeResponse(200, { object: "user", email: "a@example.com" }).status, "available");
});

test("401 归类为过期或失效", () => {
  assert.equal(classifyMeResponse(401, { error: "Unauthorized" }).status, "expired_or_invalid");
});

test("不会把权限、限流和业务错误误判为过期", () => {
  assert.equal(classifyMeResponse(403).status, "forbidden");
  assert.equal(classifyMeResponse(429).status, "rate_limited");
  assert.equal(classifyMeResponse(400).status, "business_error");
  assert.equal(classifyMeResponse(502).status, "unknown");
});

test("/me 检查会回填用户信息", async () => {
  const token = jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "free" } });
  const result = await checkMeToken({ token, email: "jwt@example.com" }, 1000, async (url, init) => {
    assert.equal(url, ME_URL);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return new Response(JSON.stringify({
      object: "user",
      id: "user-123",
      email: "me@example.com",
      name: "Demo",
      country: "JP",
    }), { status: 200 });
  });

  assert.equal(result.status, "available");
  assert.equal(result.email, "me@example.com");
  assert.equal(result.name, "Demo");
  assert.equal(result.userId, "user-123");
  assert.equal(result.country, "JP");
  assert.equal(result.plan_type, "free");
});

test("JWT plan type 解析", () => {
  const freeJwt = jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "free" } });
  assert.equal(tokenPlanType(freeJwt), "free");

  const plusJwt = jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "plus" } });
  assert.equal(tokenPlanType(plusJwt), "plus");
});
