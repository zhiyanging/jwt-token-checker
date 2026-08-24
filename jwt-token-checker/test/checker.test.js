import assert from "node:assert/strict";
import test from "node:test";
import { checkToken, tokenIsFreeAccount, tokenPlanType } from "../src/checker.js";
import { parseContent } from "../src/importer.js";

function jwt(payload, header = { alg: "RS256" }) {
  return `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
}

test("识别未过期和已过期 JWT", () => {
  assert.equal(checkToken({ token: jwt({ exp: 200 }) }, 100).status, "time_valid");
  assert.equal(checkToken({ token: jwt({ exp: 50 }) }, 100).status, "expired");
});

test("识别 nbf 和缺少 exp", () => {
  assert.equal(checkToken({ token: jwt({ nbf: 200, exp: 300 }) }, 100).status, "not_yet_valid");
  assert.equal(checkToken({ token: jwt({ iss: "example" }) }, 100).status, "no_exp");
});

test("从 JSON、CSV 和文本提取 token", () => {
  const token = jwt({ exp: 200 });
  assert.equal(parseContent(JSON.stringify({ email: "a@example.com", accessToken: token }), "x.json", ".json").length, 1);
  assert.equal(parseContent(`email,token\na@example.com,${token}`, "x.csv", ".csv").length, 1);
  assert.equal(parseContent(`a@example.com----${token}`, "x.txt", ".txt").length, 1);
});

test("邮箱中的点号不会吞掉后面的 JWT", () => {
  const token = jwt({ exp: 200 });
  const [item] = parseContent(`demo.user@example.com----${token}`, "x.txt", ".txt");
  assert.equal(item.token, token);
  assert.equal(item.label, "demo.user@example.com");
  assert.equal(item.email, "demo.user@example.com");
});

test("从 JWT profile claim 和 Session user 中提取邮箱", () => {
  const profileToken = jwt({ exp: 200, "https://api.openai.com/profile": { email: "profile@example.com" } });
  const [profileItem] = parseContent(profileToken, "token.txt", ".txt");
  assert.equal(profileItem.email, "profile@example.com");

  const sessionToken = jwt({ exp: 200 });
  const session = { user: { email: "session@example.com" }, accessToken: sessionToken };
  const [sessionItem] = parseContent(JSON.stringify(session), "session.json", ".json");
  assert.equal(sessionItem.email, "session@example.com");
});

test("tokenPlanType / tokenIsFreeAccount 解析", () => {
  const freeJwt = jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "free" } });
  assert.equal(tokenPlanType(freeJwt), "free");
  assert(tokenIsFreeAccount(freeJwt));

  const plusJwt = jwt({ "https://api.openai.com/auth": { chatgpt_plan_type: "plus" } });
  assert.equal(tokenPlanType(plusJwt), "plus");
  assert(!tokenIsFreeAccount(plusJwt));
});
