#!/usr/bin/env node
import { cpus } from "node:os";
import { loadItems } from "./importer.js";
import { checkConcurrently } from "./pool.js";
import { toCsv, toTable } from "./output.js";

function usage() {
  console.log(`用法: node src/cli.js [文件...] [选项]

文件格式: TXT、CSV、JSON、JSONL；省略文件或使用 - 时读取 stdin

选项:
  -j, --workers N       Worker 并发数（默认 CPU 核数，最大 64）
  --format FORMAT       table | json | csv（默认 table）
  --leeway SECONDS      exp/nbf 时钟偏差宽限秒数（默认 0）
  --fail-on-invalid     发现 expired/invalid/not_yet_valid 时退出码为 1
  -h, --help            显示帮助`);
}

function parseArgs(argv) {
  const options = { files: [], workers: cpus().length, format: "table", leeway: 0, failOnInvalid: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--fail-on-invalid") options.failOnInvalid = true;
    else if (arg === "-j" || arg === "--workers") options.workers = Number(argv[++index]);
    else if (arg === "--format") options.format = argv[++index];
    else if (arg === "--leeway") options.leeway = Number(argv[++index]);
    else options.files.push(arg);
  }
  if (!Number.isInteger(options.workers) || options.workers < 1 || options.workers > 64) throw new Error("workers 必须是 1-64 的整数");
  if (!Number.isFinite(options.leeway) || options.leeway < 0) throw new Error("leeway 必须是非负数字");
  if (!["table", "json", "csv"].includes(options.format)) throw new Error("format 只能是 table、json 或 csv");
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return usage();
  const items = await loadItems(options.files);
  if (!items.length) {
    console.error("没有找到完整的三段式 JWT");
    process.exitCode = 2;
    return;
  }

  const results = await checkConcurrently(items, options.workers, options.leeway);
  if (options.format === "json") console.log(JSON.stringify(results, null, 2));
  else if (options.format === "csv") console.log(toCsv(results));
  else toTable(results);

  if (options.failOnInvalid && results.some(({ status }) => ["expired", "invalid", "not_yet_valid"].includes(status))) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`错误: ${error.message}`);
  process.exitCode = 2;
});
