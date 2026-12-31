import { NextResponse, type NextRequest } from "next/server";
import { getOptionalProfile } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { financeFiltersFromParams, loadFinanceInvoiceReport, todayIso } from "@/lib/finance";
import { buildFinanceWorkbook } from "@/lib/export/finance-xlsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const profile = await getOptionalProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  if (profile.role !== "Admin") return NextResponse.json({ error: "Admin only" }, { status: 403, headers });
  try {
    const filters = financeFiltersFromParams(Object.fromEntries(req.nextUrl.searchParams));
    const report = await loadFinanceInvoiceReport(filters);
    const xlsx = await buildFinanceWorkbook(report.invoices, {
      filters, range: report.range, agentName: report.agent_name,
      exportedBy: profile.display_name, exportedAt: new Date(),
    });
    // Keep downloads within the hosting response limit; never return a partial workbook.
    if (xlsx.byteLength > 4 * 1024 * 1024) {
      return NextResponse.json({ error: "Report is too large. Narrow the date range or filters." }, { status: 400, headers });
    }
    await logAudit({
      category: "finance", action: "export", actorName: profile.display_name, actorKind: "staff",
      subjectType: "finance_report", subjectLabel: report.agent_name || "All users",
      summary: `Exported ${report.invoices.length} filtered invoices to Excel`,
      details: { filters, range: report.range, count: report.invoices.length, agent: report.agent_name },
    });
    const slug = (report.agent_name || "all-users").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
    return new NextResponse(new Uint8Array(xlsx), { headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="central7-finance-${slug}-${todayIso()}.xlsx"`,
    } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not export finance report";
    return NextResponse.json({ error: message }, { status: message.startsWith("Report exceeds") ? 400 : 500, headers });
  }
}
