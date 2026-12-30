import { formatDate } from "@/lib/finance-shared";
import { formatVoucherAmount, type PaymentVoucher } from "@/lib/payment-voucher-shared";

// Measurements taken from the supplied 838 × 1185 A4 reference. The browser
// and PDF consume this same drawing, so tables cannot drift between exports.
export const VOUCHER_PAPER = { width: 838, height: 1185 } as const;
type Text = { kind: "text"; x: number; y: number; value: string; size: number; serif?: boolean; bold?: boolean; color?: string; opacity?: number; align?: "start" | "middle"; textWidth?: number };
type Rect = { kind: "rect"; x: number; y: number; width: number; height: number; fill?: string; stroke?: string; radius?: number };
type Line = { kind: "line"; x1: number; y1: number; x2: number; y2: number; color?: string; dashed?: boolean };
type Image = { kind: "image"; asset: "signature"; x: number; y: number; width: number; height: number; opacity?: number };
type Path = { kind: "path"; d: string; x: number; y: number; fill: string; opacity: number };
export type VoucherDrawing = (Text | Rect | Line | Image | Path)[];
export type VoucherDrawingPages = { commands: VoucherDrawing; continuation: boolean }[];
const INK = "#222222", LINE = "#dddddd", GRAY = "#f2f2f2", RED = "#ed1c24";
const LEFT = 66, RIGHT = 774, WIDTH = RIGHT - LEFT;

function text(value: string, x: number, y: number, size = 16, options: Partial<Text> = {}): Text {
  // Standard PDF Times-Bold advances keep browser serif fallback headings at
  // exactly the same width as the exported headings.
  const advances: Record<string, number> = { "Central7 (Pvt) Ltd": 7.943, "PAYMENT VOUCHER": 10.152, "Payee and payment details": 11.341, Particulars: 4.767, Approvals: 4.382 };
  const textWidth = options.serif && options.bold && advances[value] ? advances[value] * size : undefined;
  return { kind: "text", value, x, y, size, color: INK, textWidth, ...options };
}
function line(x1: number, y1: number, x2: number, y2: number): Line {
  return { kind: "line", x1, y1, x2, y2, color: LINE };
}
function box(x: number, y: number, width: number, height: number, fill?: string, stroke?: string): Rect {
  return { kind: "rect", x, y, width, height, fill, stroke, radius: 2 };
}
function check(x: number, baseline: number, checked: boolean): VoucherDrawing {
  return [{ ...box(x, baseline - 12, 11, 11, "none", "#444444"), radius: 0 }, ...(checked ? [
    { ...line(x + 2, baseline - 6, x + 4.5, baseline - 3), color: INK },
    { ...line(x + 4.5, baseline - 3, x + 9, baseline - 10), color: INK },
  ] : [])];
}

// Conservative Helvetica-like widths for wrapping values, including hard breaks
// in long references. Full overflow values are retained on continuation pages.
function width(value: string, size = 16) {
  return [...value].reduce((sum, char) => sum + (/\s/.test(char) ? 0.28 : /[ilI.,:;'!|]/.test(char) ? 0.25 : /[mwMW@%]/.test(char) ? 0.89 : /[A-Z0-9]/.test(char) ? 0.65 : 0.54) * size, 0);
}
export function voucherLines(value: string | null | undefined, maxWidth: number, size = 16) {
  if (!value) return [];
  const lines: string[] = [];
  for (const paragraph of value.replaceAll("\r", "").split("\n")) {
    if (!paragraph) { lines.push(""); continue; }
    let current = "";
    for (const word of paragraph.split(/\s+/)) {
      if (current && width(`${current} ${word}`, size) > maxWidth) { lines.push(current); current = ""; }
      let remainder = word;
      while (width(remainder, size) > maxWidth) {
        let cut = 1;
        while (cut < remainder.length && width(remainder.slice(0, cut + 1), size) <= maxWidth) cut++;
        if (current) { lines.push(current); current = ""; }
        lines.push(remainder.slice(0, cut)); remainder = remainder.slice(cut);
      }
      current = current ? `${current} ${remainder}` : remainder;
    }
    lines.push(current);
  }
  return lines;
}

function pageBase(continuation = false): VoucherDrawing {
  return [{ ...box(0, 0, VOUCHER_PAPER.width, VOUCHER_PAPER.height, "#ffffff"), radius: 0 },
    text("Central7 (Pvt) Ltd", LEFT, 150, 37.2, { serif: true, bold: true, color: "#ff1824" }),
    text("No.21,2nd Floor, Aloe Avenue, Colombo-03", LEFT, 185, 17.2),
    text(continuation ? "PAYMENT VOUCHER — CONTINUED" : "PAYMENT VOUCHER", 419, 266, continuation ? 27 : 36, { serif: true, bold: true, align: "middle" }),
    { ...box(57, 1133, 726, 31, RED), radius: 0 },
    text("info@central7.lk  |  www.central7.lk  |  0777-115161", 420, 1154, 14, { bold: true, color: "#ffffff", align: "middle" }),
  ];
}

export function paymentVoucherDrawing(voucher: PaymentVoucher): VoucherDrawingPages {
  const commands = pageBase();
  const overflow: { label: string; value: string }[] = [];
  // Shaded header fills go below the translucent brand watermark. Rules/text
  // are drawn above it, matching the supplied stationery.
  commands.push(box(LEFT, 300, WIDTH, 37, GRAY), box(LEFT, 462, WIDTH, 37, GRAY), box(LEFT, 920, WIDTH, 36, GRAY));
  // Code-native stationery watermark: the rounded Central7 mark and a light
  // wordmark, rather than the heavier black wordmark on the invoice PNG.
  commands.push({ kind: "path", x: 315, y: 385, fill: "#ff1724", opacity: 0.1,
    d: "M68.1 0H177.9C206.1 0 219.6 26 206.1 54.2L90.1 279C105.9 225.4 128.3 145.1 122.7 103.3C117.6 51.9 84.5 41.2 63.1 60.4C40.5 77.4 37.2 102.8 54.7 119.7C70 135.5 90.1 137.8 104.2 127.6C85 145.1 60.8 143.9 42.2 137.8C14.1 127 0.56 99.9 0 72.9C-1.1 31.1 31.5 0 68.1 0Z" },
    text("Central 7", 420, 781, 70, { align: "middle", color: "#000000", opacity: 0.1 }));

  commands.push(box(LEFT, 300, WIDTH, 74, "none", LINE), line(LEFT, 337, RIGHT, 337), line(420, 337, 420, 374),
    text("Voucher No", 77, 324, 16, { bold: true }), text("Date", 431, 324, 16, { bold: true }),
    text(voucher.voucher_no, 77, 361), text(voucher.voucher_date ? formatDate(voucher.voucher_date) : "", 431, 361),
    text("Payee and payment details", LEFT, 432, 21.5, { serif: true, bold: true }),
    box(LEFT, 462, WIDTH, 256, "none", LINE), line(360, 462, 360, 718),
    text("Field", 77, 486, 16, { bold: true }), text("Details", 371, 486, 16, { bold: true }));

  function cell(label: string, value: string | null | undefined, x: number, top: number, available: number) {
    const normal = voucherLines(value, available);
    if (normal.length <= 1) { if (normal[0]) commands.push(text(normal[0], x, top + 24)); return; }
    const smaller = voucherLines(value, available, 14);
    if (smaller.length <= 2) {
      smaller.forEach((value, index) => commands.push(text(value, x, top + 14 + index * 16, 14)));
    } else {
      commands.push(text(smaller[0], x, top + 14, 14), text("See continuation for full details", x, top + 30, 12, { color: "#666666" }));
      overflow.push({ label, value: value || "" });
    }
  }
  const values: [string, string | null | undefined][] = [
    ["Pay to (name)", voucher.payee_name], ["Contact number", voucher.contact_number],
    ["Invoice / bill no", voucher.invoice_bill_no], ["Payment method", null],
    ["Cheque no / transfer ref", voucher.payment_reference], ["Amount", voucher.amount ? formatVoucherAmount(voucher.amount) : ""],
  ];
  values.forEach(([label, value], index) => {
    const top = 499 + index * 36.5;
    commands.push(line(LEFT, top, RIGHT, top), text(label, 77, top + 24));
    if (label === "Payment method") {
      for (const [method, x, labelX] of [["Cash", 373, 390], ["Cheque", 433, 450], ["Bank transfer", 510, 527]] as const) {
        commands.push(...check(x, top + 24, voucher.payment_method === method), text(method, labelX, top + 24));
      }
    } else cell(label, value, 371, top, 391);
  });

  commands.push(text("Particulars", LEFT, 775, 21.5, { serif: true, bold: true }));
  const particulars = voucherLines(voucher.particulars, WIDTH, 16);
  let notes = particulars;
  if (particulars.length > 2) {
    overflow.push({ label: "Particulars", value: voucher.particulars || "" });
    notes = [particulars[0], "Continued on the following page."];
  }
  notes.forEach((value, index) => commands.push(text(value, LEFT, 800 + index * 18)));
  const docsY = notes.length ? 826 + (notes.length - 1) * 18 : 811;
  commands.push(text("Supporting documents attached:", LEFT, docsY, 17));
  for (const [label, x, labelX] of [["Invoice / bill", 324, 341], ["Receipt", 438, 455], ["Agreement", 520, 537], ["Approval email", 630, 647]] as const) {
    commands.push(...check(x, docsY, voucher.supporting_documents.includes(label)), text(label, labelX, docsY, 17));
  }
  commands.push(...check(67, docsY + 25, voucher.supporting_documents.includes("Other")), text("Other:", 84, docsY + 25, 17));
  if (voucher.other_documents) {
    const lines = voucherLines(voucher.other_documents, 620, 15);
    commands.push(text(lines.length > 1 ? "See continuation for other documents" : lines[0], 140, docsY + 25, 15));
    if (lines.length > 1) overflow.push({ label: "Other supporting documents", value: voucher.other_documents });
  } else commands.push({ ...line(140, docsY + 25, 320, docsY + 25), color: INK, dashed: true });

  commands.push(text("Approvals", LEFT, 889, 21.5, { serif: true, bold: true }),
    box(LEFT, 920, WIDTH, 146, "none", LINE),
    text("Prepared by", 431, 944, 16, { color: "#666666", align: "middle" }),
    line(LEFT, 956, RIGHT, 956), line(LEFT, 993, RIGHT, 993), line(LEFT, 1030, RIGHT, 1030), line(290, 956, 290, 1066),
    text("Name", 77, 980), text("Signature", 77, 1017), text("Date", 77, 1054));
  cell("Prepared by", voucher.prepared_by_name, 301, 956, 460);
  if (voucher.signature_data) commands.push({ kind: "image", asset: "signature", x: 301, y: 996, width: 115, height: 31 });
  commands.push(text(voucher.prepared_on ? formatDate(voucher.prepared_on) : "", 301, 1054));

  const pages: VoucherDrawingPages = [{ commands, continuation: false }];
  let current: VoucherDrawing | null = null, y = 0;
  function continuation() {
    current = pageBase(true);
    current.push(text(voucher.voucher_no, LEFT, 314, 17, { bold: true }));
    pages.push({ commands: current, continuation: true }); y = 355;
    return current;
  }
  for (const section of overflow) {
    if (!current || y > 1000) continuation();
    current!.push(text(section.label, LEFT, y, 21, { bold: true, serif: true })); y += 30;
    for (const value of voucherLines(section.value, WIDTH, 16)) {
      if (y > 1070) { continuation().push(text(`${section.label} (continued)`, LEFT, y, 21, { serif: true, bold: true })); y += 30; }
      current!.push(text(value, LEFT, y)); y += 21;
    }
    y += 22;
  }
  return pages;
}
