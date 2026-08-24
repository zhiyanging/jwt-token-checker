# JWT Token Checker

独立的 Node.js 工具，用于从 TXT、CSV、JSON、JSONL 批量导入 JWT。网页模式通过 ChatGPT `/backend-api/me` 请求检查 Token 当前是否可用，并可选通过 PH 建单结果查询 GCash 支付资格；命令行模式仍可在本地检查 `exp` 和 `nbf`。

## 环境

- Node.js 18 或更高版本
- Node 依赖 `undici` 用于 GCash 查询的 HTTP/HTTPS 代理请求，安装依赖：`npm install`

## 使用

### 可视化界面

```bash
cd "/Users/cong/Desktop/AI相关/jwt-token-checker"
npm start
```

然后打开 `http://127.0.0.1:8787`。页面支持直接粘贴 JWT、账号状态并发检测、状态筛选、搜索以及 CSV/JSON 导出。勾选“GCash 资格”并填写 HTTP/HTTPS 代理后，会用 `billing_details.country=PH` 建单，检查响应中的 `cpmt_*`：存在即符合，不存在即不符合。

网页模式会把 Token 发送到 `https://chatgpt.com/backend-api/me`，并根据是否能读取用户信息判断当前是否可用。默认还会检查 `plus-1-month-free` 试用资格。结果会展示接口返回的邮箱、姓名、国家/地区、用户 ID、HTTP 状态和 Token 指纹，不会在结果中返回完整 Token。

### 命令行

```bash
cd "/Users/cong/Desktop/AI相关/jwt-token-checker"
node src/cli.js tokens.txt
node src/cli.js accounts.csv -j 16 --format csv > result.csv
node src/cli.js sessions.json --format json
pbpaste | node src/cli.js -
```

输入可包含：

- 每行一个 JWT
- `邮箱----JWT` 或 `邮箱|JWT`
- CSV 中的 `access_token`、`accessToken`、`token`、`jwt`、`id_token` 列
- JSON/JSONL 任意层级中的上述字段

结果邮箱优先从 Session JSON 的 `user.email`、CSV 邮箱列读取，其次从 JWT 的 `email`、`preferred_username` 和 `https://api.openai.com/profile.email` 声明读取。

状态：

- `time_valid`：`exp` 尚未到期（仅表示时间未过期）
- `expired`：已经超过 `exp`
- `not_yet_valid`：尚未到 `nbf`
- `no_exp`：没有有效 `exp`
- `invalid`：无法解析

## 安全边界

- 网页模式会调用 ChatGPT 的 `/backend-api/me` 接口。返回 `2xx` 且响应对象为 `user` 表示当前请求可用；`401` 只能证明认证已失效，无法严格区分过期、撤销或格式错误。
- 命令行模式只读取 JWT 时间声明，不发送 Token，也不验证签名或撤销状态。
- ChatGPT 网页 Token 与 `/backend-api/me` 并非受支持的 OpenAI Platform API 集成方式，接口行为可能变化。

## 测试

```bash
npm test
```
