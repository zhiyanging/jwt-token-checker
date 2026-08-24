(() => {
  const DEFAULT_COUPON = "plus-1-month-free";
  const state = { results: [], filter: "all", search: "", coupons: [DEFAULT_COUPON] };

  const $ = (id) => document.getElementById(id);
  const statusLabels = {
    available: "当前可用", expired_or_invalid: "已过期 / 失效", forbidden: "权限异常",
    rate_limited: "被限流", business_error: "业务失败", unknown: "状态未知",
  };

  function toast(m) { const n = $("toast"); n.textContent = m; n.classList.add("show"); clearTimeout(toast.timer); toast.timer = setTimeout(() => n.classList.remove("show"), 2400); }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function activeCoupons() {
    return state.coupons.length ? state.coupons : [DEFAULT_COUPON];
  }

  // --- 优惠码选择器 ---
  function addCoupon(code) { 
    const t = code.trim(); 
    if (!t) return; 
    if (!state.coupons.includes(t)) state.coupons.push(t);
    renderCouponTags();
    $("couponInput").value = ""; 
  }
  function removeCoupon(code) {
    state.coupons = state.coupons.filter((c) => c !== code);
    if (!state.coupons.length) state.coupons = [DEFAULT_COUPON];
    renderCouponTags();
  }
  function renderCouponTags() {
    const c = $("couponTags"); c.innerHTML = "";
    state.coupons.forEach((code) => {
      const tag = document.createElement("span"); tag.className = "coupon-tag";
      const text = document.createTextNode(code);
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", "移除");
      button.textContent = "×";
      button.addEventListener("click", () => removeCoupon(code));
      tag.append(text, button);
      c.appendChild(tag);
    });
  }
  $("couponInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCoupon($("couponInput").value); } });

  function hasIneligiblePromo(item) {
    return Object.values(item.promos || {}).some((promo) => {
      if (promo.eligible === false) return true;
      return ["not_eligible", "ineligible", "expired", "unavailable"].includes(promo.state);
    });
  }

  function isExpiredOrIneligible(item) {
    return item.status === "expired_or_invalid" || hasIneligiblePromo(item);
  }

  function matchesFilter(item) {
    if (state.filter === "all") return true;
    if (state.filter === "expired_or_ineligible") return isExpiredOrIneligible(item);
    if (state.filter === "other") return !["available", "expired_or_invalid"].includes(item.status);
    return item.status === state.filter;
  }

  function filteredResults() {
    const q = state.search.toLowerCase();
    return state.results.filter((item) => {
      const promoText = item.promos ? Object.entries(item.promos).map(([c, p]) => `${c} ${p.state}`).join(" ") : "";
      const searchMatch = !q || `${item.email} ${item.name} ${item.country} ${item.userId} ${item.plan_type} ${item.label} ${item.fingerprint} ${item.detail} ${item.source} ${promoText}`.toLowerCase().includes(q);
      return matchesFilter(item) && searchMatch;
    });
  }

  function cell(row, text, cls) {
    const td = document.createElement("td");
    if (cls === "status-chip") {
      const chip = document.createElement("span"); chip.className = `status-chip status-${text}`;
      chip.textContent = statusLabels[text] || text; td.appendChild(chip);
    } else { td.className = cls || ""; td.textContent = text || "—"; }
    row.appendChild(td);
  }
  function htmlCell(row, html, cls) { const td = document.createElement("td"); td.className = cls || ""; td.innerHTML = html; row.appendChild(td); }

  function promoStateHtml(p) {
    if (p.eligible === true) return `<span class="trial-pill trial-eligible"><i></i>符合</span>`;
    if (p.eligible === false) return `<span class="trial-pill trial-ineligible"><i></i>不符合</span>`;
    return `<span class="trial-pill trial-unknown"><i></i>${escapeHtml(p.state || "未知")}</span>`;
  }
  function promoRedeemedHtml(p) {
    return p.redeemed_by_user ? `<span class="promo-redeemed">${escapeHtml(p.detail)}</span>` : `<span class="muted">${escapeHtml(p.detail || "—")}</span>`;
  }

  function promoListHtml(item, render) {
    const entries = Object.entries(item.promos || {}).sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length) return `<span class="muted">未检查</span>`;
    return entries.map(([, promo]) => `<div class="promo-line">${render(promo)}</div>`).join("");
  }

  function gcashHtml(item) {
    const g = item.gcash;
    if (!g) return `<span class="muted">未检查</span>`;
    const detail = escapeHtml(g.message || g.error || g.reason || "未知原因");
    if (g.has_gcash === true) return `<span class="trial-pill trial-eligible" title="${detail}"><i></i>有资格</span>`;
    if (g.has_gcash === false && g.reason === "pm-unavailable") return `<span class="trial-pill trial-ineligible" title="${detail}"><i></i>无资格</span>`;
    const labels = {
      "checkout-failed": "查询失败",
      "proxy-required": "缺少代理",
      "proxy-invalid": "代理无效",
      "proxy-socks-unsupported": "代理不支持",
      "risk-blocked": "风控拦截",
      "token-invalid": "Token 失效",
      timeout: "查询超时",
    };
    const label = labels[g.reason] || "待复查";
    return `<div class="gcash-error"><span class="trial-pill trial-unknown" title="${detail}"><i></i>${escapeHtml(label)}</span><small title="${detail}">${detail}</small></div>`;
  }

  function renderTable() {
    const body = $("resultBody"); body.innerHTML = "";
    const rows = filteredResults();
    const hasCoupons = activeCoupons().length > 0;
    document.querySelectorAll(".promo-col").forEach((th) => { th.style.display = hasCoupons ? "" : "none"; });

    for (const item of rows) {
      const r = document.createElement("tr");

      cell(r, item.status, "status-chip");
      cell(r, item.email || item.label || "未识别");
      cell(r, item.name || "—");
      cell(r, item.country || "—", "mono");
      cell(r, item.plan_type || "unknown", "mono");

      if (hasCoupons) {
        htmlCell(r, promoListHtml(item, promoStateHtml), "promo-list");
        htmlCell(r, promoListHtml(item, promoRedeemedHtml), "promo-list");
      }
      htmlCell(r, gcashHtml(item), "gcash-list");
      cell(r, item.httpStatus ?? "—", "mono");
      cell(r, item.detail || "—");
      body.appendChild(r);
    }
    $("emptyState").classList.toggle("hidden", state.results.length > 0);
    if (state.results.length && !rows.length) toast("当前筛选条件下没有结果");
  }

  function renderMetrics() {
    const v = state.results.filter((r) => r.status === "available").length;
    const e = state.results.filter((r) => r.status === "expired_or_invalid").length;
    $("metricTotal").textContent = state.results.length;
    $("metricValid").textContent = v; $("metricExpired").textContent = e;
    $("metricOther").textContent = state.results.length - v - e;
  }

  function applyProgress({ completed, total, counts }) {
    if (counts) {
      $("metricValid").textContent = counts.available || 0;
      $("metricExpired").textContent = counts.expired_or_invalid || 0;
      $("metricOther").textContent = Math.max(0, (completed || 0) - (counts.available || 0) - (counts.expired_or_invalid || 0));
    }
    $("metricTotal").textContent = total ? `${completed || 0}/${total}` : state.results.length;
  }

  function pastedInputs() {
    const inputs = [];
    const pasted = $("pasteInput").value.trim();
    if (pasted) inputs.push({ name: "粘贴内容.txt", content: pasted });
    return inputs;
  }

  async function runCheck() {
    const inputs = pastedInputs();
    if (!inputs.length) return toast("请先粘贴 JWT");
    const coupons = activeCoupons();
    const hasC = coupons.length > 0;
    const gcashEnabled = $("gcashEnabled").checked;
    state.gcashEnabled = gcashEnabled;
    const proxyUrl = $("proxyUrl").value.trim();
    if (gcashEnabled && !proxyUrl) return toast("GCash 查询需要填写 HTTP/HTTPS 代理");
    const btn = $("runButton"); btn.disabled = true;
    btn.querySelector("span").textContent = hasC ? "正在并发检查..." : "正在并发检查…";
    $("emptyState").classList.remove("hidden");
    $("emptyState").querySelector(".empty-ring").classList.add("loading");
    $("emptyState").querySelector("strong").textContent = "正在解析与检查";
    const parts = [];
    if (hasC) parts.push(`${coupons.length} 个试用资格`);
    if (gcashEnabled) parts.push("GCash 资格");
    $("emptyState").querySelector("p").textContent = parts.length ? `正在向 ChatGPT 发送请求，查询账号状态和${parts.join("、")}。` : "正在读取 ChatGPT 用户信息接口。";
    try {
      const res = await fetch("/api/check", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ inputs, workers: Number($("workers").value), timeoutSeconds: Number($("timeoutSeconds").value), coupons, gcash: gcashEnabled, proxyUrl, stream: true }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (!res.body) throw new Error("浏览器不支持流式响应");

      state.results = [];
      state.filter = "all";
      $("filters").querySelectorAll("button").forEach((n) => n.classList.toggle("active", n.dataset.filter === "all"));
      $("searchInput").disabled = false; $("exportCsv").disabled = false; $("exportJson").disabled = false;
      renderMetrics(); renderTable();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let total = 0;
      let doneEvent = null;

      async function processLine(line) {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (event.type === "meta") {
          total = event.total || 0;
          $("resultCaption").textContent = `0/${total} 条唯一凭证 · 正在检查资格 · 完整 Token 已隐藏`;
          applyProgress({ completed: 0, total, counts: {} });
        } else if (event.type === "result") {
          state.results.push(event.result);
          $("resultCaption").textContent = `${event.completed}/${event.total} 条唯一凭证 · 查询中 · 完整 Token 已隐藏`;
          applyProgress(event);
          renderTable();
        } else if (event.type === "done") {
          doneEvent = event;
        } else if (event.type === "error") {
          throw new Error(event.error || "检查流中断");
        }
      }

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) await processLine(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) await processLine(buffer);

      const finalTotal = doneEvent?.total || total || state.results.length;
      $("resultCaption").textContent = `${state.results.length}/${finalTotal} 条唯一凭证 · 检查完成 · 完整 Token 已隐藏`;
      if (doneEvent) applyProgress({ completed: doneEvent.total, total: doneEvent.total, counts: doneEvent.counts });
      toast(`检查完成：${state.results.length} 条`);
    } catch (err) {
      state.results = []; renderMetrics();
      $("emptyState").classList.remove("hidden");
      $("emptyState").querySelector("strong").textContent = "检查未完成";
      $("emptyState").querySelector("p").textContent = err.message;
      toast(err.message);
    } finally {
      btn.disabled = false; btn.querySelector("span").textContent = "开始并发检查";
      $("emptyState").querySelector(".empty-ring").classList.remove("loading");
    }
  }

  function csvCell(v) { const t = v ?? ""; return /[",\r\n]/.test(String(t)) ? `"${String(t).replaceAll('"', '""')}"` : String(t); }
  function download(name, type, content) { const u = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement("a"); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
  function exportData(format) {
    if (!state.results.length) return;
    if (format === "json") return download("jwt-check-results.json", "application/json", JSON.stringify(state.results, null, 2));
    const fields = ["status", "email", "name", "country", "plan_type", "eligibility", "redeemed", "gcash", "gcash_reason", "userId", "fingerprint", "httpStatus", "detail"];
    const rows = [];
    for (const item of state.results) {
      const promoEntries = Object.entries(item.promos || {});
      const entries = promoEntries.length ? promoEntries : [["", {}]];
      for (const [, p] of entries) {
        rows.push([
          item.status,
          item.email || item.label || "",
          item.name || "",
          item.country || "",
          item.plan_type || "",
          p.eligible === true ? "符合资格" : p.eligible === false ? "不符合" : p.state || "",
          p.redeemed_by_user ? "是" : p.detail || "否",
          item.gcash?.has_gcash === true ? "有资格" : item.gcash?.reason === "pm-unavailable" ? "无资格" : item.gcash ? "查询失败" : "",
          item.gcash?.reason || "",
          item.userId || "",
          item.fingerprint,
          item.httpStatus ?? "",
          item.detail || "",
        ]);
      }
    }
    download("jwt-check-results.csv", "text/csv;charset=utf-8", `\uFEFF${[fields.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n")}`);
  }

  renderCouponTags();
  state.gcashEnabled = $("gcashEnabled").checked;
  $("gcashEnabled").addEventListener("change", (e) => { state.gcashEnabled = e.target.checked; renderTable(); });
  $("pasteInput").addEventListener("input", () => { $("pasteMeta").textContent = `${$("pasteInput").value.length.toLocaleString()} 个字符`; });
  $("runButton").addEventListener("click", runCheck);
  $("filters").addEventListener("click", (e) => { const b = e.target.closest("button[data-filter]"); if (!b) return; state.filter = b.dataset.filter; $("filters").querySelectorAll("button").forEach((n) => n.classList.toggle("active", n === b)); renderTable(); });
  $("searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderTable(); });
  $("exportCsv").addEventListener("click", () => exportData("csv"));
  $("exportJson").addEventListener("click", () => exportData("json"));
})();
