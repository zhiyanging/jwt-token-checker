import { parentPort } from "node:worker_threads";
import { checkToken } from "./checker.js";

parentPort.on("message", ({ id, item, now, leeway }) => {
  parentPort.postMessage({ id, result: checkToken(item, now, leeway) });
});
