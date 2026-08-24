import { cpus } from "node:os";
import { Worker } from "node:worker_threads";

export async function checkConcurrently(items, requestedWorkers, leeway = 0) {
  if (!items.length) return [];
  const workerCount = Math.max(1, Math.min(requestedWorkers || cpus().length, 64, items.length));
  const workers = Array.from({ length: workerCount }, () => new Worker(new URL("./worker.js", import.meta.url)));
  const results = new Array(items.length);
  const now = Date.now() / 1000;
  let nextIndex = 0;
  let completed = 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = async (error) => {
      if (settled) return;
      settled = true;
      await Promise.allSettled(workers.map((worker) => worker.terminate()));
      if (error) reject(error);
      else resolve(results);
    };
    const dispatch = (worker) => {
      if (nextIndex >= items.length) return;
      const id = nextIndex++;
      worker.postMessage({ id, item: items[id], now, leeway });
    };
    for (const worker of workers) {
      worker.on("message", ({ id, result }) => {
        results[id] = result;
        completed += 1;
        if (completed === items.length) finish();
        else dispatch(worker);
      });
      worker.once("error", finish);
      dispatch(worker);
    }
  });
}
