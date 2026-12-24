import type { MetricFormat, QueryColumn, QueryRow } from "../domain/types";

export type CurrencyRates = Record<string, Record<string, number>>;
export type CurrencyFormatOptions = { displayCurrency?: string; rates?: CurrencyRates };

export function convertMetricValue(
  value: number,
  format?: MetricFormat,
  unit?: string,
  options?: CurrencyFormatOptions,
) {
  if (format !== "currency") return { value, unit };
  const source = (unit || "USD").toUpperCase();
  const from = ["USDC", "USDT"].includes(source) ? "USD" : source;
  const to = options?.displayCurrency ?? from;
  const rate = options?.rates?.[from]?.[to];
  if (from !== to && Number.isFinite(rate) && Number(rate) > 0) return { value: value * Number(rate), unit: to };
  return { value, unit: from };
}

export function formatMetricValue(
  value: number,
  format?: MetricFormat,
  unit?: string,
  locale = "en-US",
  options?: CurrencyFormatOptions,
) {
  if (!Number.isFinite(value)) return "—";
  if (format === "currency") {
    const money = convertMetricValue(value, format, unit, options);
    return rawCurrency(money.value, money.unit ?? "USD", locale);
  }
  if (format === "percent") return value.toLocaleString(locale, { style: "percent", maximumFractionDigits: 2 });
  if (format === "bytes") {
    const scale = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024))));
    return (
      (value / 1024 ** scale).toLocaleString(locale, { maximumFractionDigits: 1 }) +
      " " +
      ["B", "KB", "MB", "GB", "TB"][scale]
    );
  }
  return (
    value.toLocaleString(locale, { maximumFractionDigits: 2 }) + (format === "duration" ? " " + (unit || "ms") : "")
  );
}

export function rawCurrency(value: number, currency: string, locale: string, exact = false) {
  const code = currency.toUpperCase();
  if (!Number.isFinite(value)) return "—";
  if (code === "USD" || code === "CNY") {
    return (
      (value < 0 ? "−" : "") +
      (code === "USD" ? "$" : "¥") +
      Math.abs(value).toLocaleString(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: exact ? 8 : 2,
      })
    );
  }
  return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + " " + code;
}

export function dateLabel(value: string | number | null | undefined, locale: string, dateOnly = false) {
  if (value == null || value === "") return "—";
  const date = new Date(typeof value === "number" && value < 1e12 ? value * 1000 : value);
  if (!Number.isFinite(date.getTime())) return "—";
  if (dateOnly) return date.toISOString().slice(0, 10);
  return date.toLocaleString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

export function interval(ms: number, zh: boolean) {
  if (ms <= 0) return zh ? "手动" : "Manual";
  const [amount, unit] =
    ms % 3600000 === 0
      ? [ms / 3600000, zh ? "小时" : "h"]
      : ms % 60000 === 0
        ? [ms / 60000, zh ? "分钟" : "min"]
        : [ms / 1000, zh ? "秒" : "s"];
  return amount + " " + unit;
}

export function rowMatches(row: QueryRow, term: string) {
  const key = term.trim().toLowerCase();
  return !key || Object.values(row).some((value) => String(value).toLowerCase().includes(key));
}

export function exportRecords(columns: QueryColumn[], rows: QueryRow[], options: CurrencyFormatOptions) {
  // Match the table's decimal rounding, including half-cent FX amounts.
  const decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 2 });
  const convert = (c: QueryColumn) =>
    c.format === "currency" && !(c.key === "value" && columns.some((col) => col.key === "currency"));
  const labels = columns.map((c) => {
    if (c.type === "time") return c.label + " (UTC)";
    if (!convert(c)) return c.label;
    const unit = convertMetricValue(1, "currency", c.unit, options).unit;
    return c.key === "normalized_value" ? unit : c.label + " (" + unit + ")";
  });
  return [
    labels,
    ...rows.map((r) =>
      columns.map((col) => {
        const raw = r[col.key];
        if (raw == null || raw === "") return "";
        if (col.type === "time") {
          const date = new Date(Number(raw) * 1000);
          return Number.isFinite(date.getTime())
            ? date.toISOString().slice(0, r.received_at_date_only ? 10 : undefined)
            : "";
        }
        if (convert(col))
          return Number(decimal.format(convertMetricValue(Number(raw), "currency", col.unit, options).value));
        return raw;
      }),
    ),
  ];
}

export function downloadCsv(name: string, rows: unknown[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          const raw = String(value ?? "");
          const safe = typeof value === "string" && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name.replaceAll("/", "-") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
