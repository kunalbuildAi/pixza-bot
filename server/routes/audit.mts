import type { AuditEntry, ThreebotDb } from "../db.mts";
import { createRouter, type SendFn } from "./router.mts";

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatAuditCsv(rows: AuditEntry[]): string {
  const header = ["id", "at", "botSlug", "action", "target", "status", "runId", "threadId", "details"].join(",");
  const lines = rows.map((row) =>
    [row.id, row.at, row.botSlug, row.action, row.target, row.status, row.runId, row.threadId, row.details]
      .map(csvCell)
      .join(","),
  );
  return [header, ...lines].join("\r\n");
}

/** Audit log listing & JSON/CSV export route (F8). */
export function createAuditRoutes({ db, send }: { db: ThreebotDb; send: SendFn }) {
  const router = createRouter();

  router.get("/api/audit", ({ res, url }) => {
    const botSlug = url.searchParams.get("bot") || undefined;
    const limit = Number(url.searchParams.get("limit")) || 200;
    const entries = db.listAudit({ botSlug, limit });
    send(res, 200, { entries }, { "cache-control": "no-store" });
  });

  router.get("/api/audit/export", ({ res, url }) => {
    const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
    const botSlug = url.searchParams.get("bot") || undefined;
    const limit = Number(url.searchParams.get("limit")) || 1000;
    const entries = db.listAudit({ botSlug, limit });
    if (format === "csv") {
      return send(res, 200, formatAuditCsv(entries), {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="pixza-audit-log.csv"',
        "cache-control": "no-store",
      });
    }
    return send(res, 200, JSON.stringify({ exportedAt: new Date().toISOString(), count: entries.length, entries }, null, 2), {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="pixza-audit-log.json"',
      "cache-control": "no-store",
    });
  });

  return { handle: router.handle };
}
