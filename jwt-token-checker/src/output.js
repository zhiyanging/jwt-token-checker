function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(results) {
  if (!results.length) return "";
  const headers = Object.keys(results[0]);
  return [headers.join(","), ...results.map((row) => headers.map((key) => csvCell(row[key])).join(","))].join("\n");
}

export function toTable(results) {
  const fields = ["status", "label", "fingerprint", "expiresAt", "remainingSeconds", "algorithm", "detail"];
  const rows = results.map((result) => Object.fromEntries(fields.map((field) => [field, result[field] ?? ""])));
  console.table(rows);
}
