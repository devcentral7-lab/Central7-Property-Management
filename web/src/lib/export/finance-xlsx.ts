import ExcelJS from "exceljs";
import type { FinanceFilters, FinanceInvoice } from "@/lib/finance-shared";

type ReportMeta = {
  filters: FinanceFilters;
  range: { from: string; to: string };
  agentName: string | null;
  exportedBy: string;
  exportedAt: Date;
};

const MONEY = '"LKR "#,##0.00;[Red]("LKR "#,##0.00)';
const cents = (value: number) => Math.round(Number(value) * 100);
const sum = (rows: FinanceInvoice[], key: "amount" | "paid" | "outstanding") =>
  rows.reduce((total, row) => total + cents(row[key]), 0) / 100;
const date = (value: string | null) => value ? new Date(`${value}T00:00:00Z`) : null;

function paymentStatus(row: FinanceInvoice) {
  if (row.voided_at) return "Void";
  if (Number(row.amount) === 0) return "No charge";
  if (Number(row.outstanding) <= 0) return "Paid";
  return Number(row.paid) > 0 ? "Part paid" : "Unpaid";
}

/** All summaries are derived from the same filtered snapshot as the invoice sheet. */
export async function buildFinanceWorkbook(invoices: FinanceInvoice[], meta: ReportMeta) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = meta.exportedBy;
  workbook.created = meta.exportedAt;
  workbook.title = "Central7 Finance Report";
  const scope = meta.agentName ? `${meta.agentName} — credited share` : "All users — full invoice amounts";
  const period = `${meta.range.from} to ${meta.range.to}`;
  const active = invoices.filter(row => !row.voided_at);

  function sheet(name: string, headers: string[], widths: number[]) {
    const ws = workbook.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: 5 }],
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    ws.columns = widths.map(width => ({ width }));
    const last = headers.length;
    ws.mergeCells(1, 1, 1, last);
    ws.getCell("A1").value = "Central7 | Finance Report";
    ws.getCell("A1").font = { name: "Calibri", size: 18, bold: true, color: { argb: "FFC8102E" } };
    ws.getRow(1).height = 32;
    ws.mergeCells(2, 1, 2, last);
    ws.getCell("A2").value = `${scope} | ${period}`;
    ws.mergeCells(3, 1, 3, last);
    ws.getCell("A3").value = `Exported by ${meta.exportedBy} | ${meta.exportedAt.toLocaleString("en-GB", { timeZone: "Asia/Colombo" })} (Sri Lanka)`;
    ws.getRow(5).values = headers;
    ws.getRow(5).height = 26;
    ws.getRow(5).eachCell(cell => {
      cell.font = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF202020" } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
    return ws;
  }

  const summary = sheet("Summary", ["Item", "Value"], [38, 105]);
  for (const row of [
    ["Agent", scope], ["Invoice date from", date(meta.range.from)], ["Invoice date to", date(meta.range.to)],
    ["Revenue type", meta.filters.type || "All types"], ["Payment filter", meta.filters.status || "All (excluding void)"],
    ["Search", meta.filters.q || "None"], ["Matching invoices", invoices.length],
    ["Non-void invoices", active.length], ["Total invoiced", sum(active, "amount")],
    ["Total received", sum(active, "paid")], ["Total outstanding", sum(active, "outstanding")],
    ["Amounts", meta.agentName ? "Only the selected agent's credited amount is included." : "Invoice amounts are counted once, including invoices without agent credits."],
    ["Received allocation", meta.agentName ? "Invoice payments × selected agent credit ÷ invoice amount, rounded to two decimals per invoice. Outstanding is the remaining share, minimum zero." : "Actual invoice payments and outstanding balances."],
    ["Scope", "Every matching invoice is included, across all pages. All summaries apply these same filters. Voided invoices appear for reference only and are excluded from summaries."],
    ["Agent totals", "By Agent uses recorded credit splits. Unassigned or partially credited invoices can cause agent totals to differ from full company invoice totals."],
  ]) summary.addRow(row);
  for (const index of [14, 15, 16]) summary.getCell(index, 2).numFmt = MONEY;

  const details = sheet("Invoices", ["Date", "Invoice", "Customer", "Details", "Property ref", "Category", "Revenue type", "Agents / credited amounts (LKR)", "Amount", "Received", "Outstanding", "Payment status", "Last payment", "Sent date"], [15, 19, 28, 60, 18, 22, 20, 42, 21, 21, 21, 18, 15, 15]);
  for (const invoice of invoices) {
    const row = details.addRow([
      date(invoice.invoice_date), invoice.invoice_no, invoice.customer_name, invoice.details,
      invoice.property_ref, invoice.category, invoice.revenue_type,
      invoice.agents.map(agent => `${agent.name}: ${Number(agent.amount).toFixed(2)}`).join("\n"),
      Number(invoice.amount), Number(invoice.paid), Number(invoice.outstanding), paymentStatus(invoice),
      date(invoice.last_paid_on), date(invoice.sent_date),
    ]);
    for (const col of [9, 10, 11]) row.getCell(col).numFmt = MONEY;
  }

  const byAgent = new Map<string, { count: number; sale: number; rental: number; other: number }>();
  const byQuarter = new Map<string, FinanceInvoice[]>();
  const byCategory = new Map<string, FinanceInvoice[]>();
  for (const invoice of active) {
    for (const agent of invoice.agents) {
      const value = byAgent.get(agent.name) ?? { count: 0, sale: 0, rental: 0, other: 0 };
      value.count++;
      value[invoice.revenue_type === "Sale" ? "sale" : invoice.revenue_type === "Rental" ? "rental" : "other"] += cents(agent.amount);
      byAgent.set(agent.name, value);
    }
    const quarter = `${invoice.invoice_date.slice(0, 4)} Q${Math.ceil(Number(invoice.invoice_date.slice(5, 7)) / 3)}`;
    if (!byQuarter.has(quarter)) byQuarter.set(quarter, []);
    byQuarter.get(quarter)!.push(invoice);
    if (!byCategory.has(invoice.category)) byCategory.set(invoice.category, []);
    byCategory.get(invoice.category)!.push(invoice);
  }
  const agents = sheet("By Agent", ["Agent", "Invoices", "Sale", "Rental", "Other revenue", "Total credited"], [28, 15, 23, 23, 23, 23]);
  for (const [name, value] of [...byAgent].sort(([a], [b]) => a.localeCompare(b))) {
    const row = agents.addRow([name, value.count, value.sale / 100, value.rental / 100, value.other / 100, (value.sale + value.rental + value.other) / 100]);
    for (const col of [3, 4, 5, 6]) row.getCell(col).numFmt = MONEY;
  }
  for (const [name, groups] of [["Quarterly", byQuarter], ["By Category", byCategory]] as const) {
    const ws = sheet(name, [name === "Quarterly" ? "Quarter" : "Category", "Invoices", "Invoiced", "Received", "Outstanding"], [28, 15, 25, 25, 25]);
    for (const [label, rows] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const row = ws.addRow([label, rows.length, sum(rows, "amount"), sum(rows, "paid"), sum(rows, "outstanding")]);
      for (const col of [3, 4, 5]) row.getCell(col).numFmt = MONEY;
    }
  }
  for (const ws of workbook.worksheets) {
    ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: Math.max(5, ws.rowCount), column: ws.columnCount } };
    ws.pageSetup.printTitlesRow = "1:5";
    ws.eachRow((row, index) => {
      if (index <= 5) return;
      row.eachCell(cell => {
        cell.font = { name: "Calibri", size: 11, color: { argb: "FF202020" } };
        cell.alignment = { vertical: "top", wrapText: true };
        if (cell.value instanceof Date) cell.numFmt = "dd mmm yyyy";
        if (index % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF6F6F7" } };
      });
    });
  }
  for (const row of [17, 18, 19, 20]) summary.getRow(row).height = 45;
  return workbook.xlsx.writeBuffer();
}
