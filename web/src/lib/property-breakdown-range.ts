import { MONTH_NAMES, monthRangeFor } from "@/lib/finance-shared";

export type PropertyBreakdownRange = { from: string; to: string };
export type PropertyBreakdownCalendar = { month: string; year: string };
export const PROPERTY_BREAKDOWN_STATUSES = ["Active", "Closed", "Drop", "Hold"] as const;
export type PropertyBreakdownStatus = "" | (typeof PROPERTY_BREAKDOWN_STATUSES)[number];

export function propertyBreakdownStatus(value?: string): PropertyBreakdownStatus {
  if (!value) return "";
  if (!PROPERTY_BREAKDOWN_STATUSES.some(status => status === value)) throw new Error("Select a valid property breakdown status.");
  return value as PropertyBreakdownStatus;
}

function date(value: string | undefined): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value || value < "1900-01-01" || value > "9999-12-31") {
    throw new Error("Enter a valid property added date.");
  }
  return value;
}

export function propertyBreakdownRange(from?: string, to?: string): PropertyBreakdownRange {
  const range = { from: date(from), to: date(to) };
  if (range.from && range.to && range.from > range.to) throw new Error("From date must be on or before To date.");
  return range;
}

export function propertyBreakdownCalendar(range: PropertyBreakdownRange): PropertyBreakdownCalendar {
  const year = (range.from || range.to).slice(0, 4);
  const sameMonth = range.from && range.to && range.from.slice(0, 7) === range.to.slice(0, 7);
  return { year, month: sameMonth ? String(Number(range.from.slice(5, 7))) : "" };
}

export function propertyBreakdownCalendarRange({ year, month }: PropertyBreakdownCalendar): PropertyBreakdownRange {
  if (!year && !month) return { from: "", to: "" };
  if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 9999 ||
    (month !== "" && (!/^\d{1,2}$/.test(month) || Number(month) < 1 || Number(month) > 12))) {
    throw new Error("Select a valid month and year.");
  }
  return monthRangeFor(Number(year), month);
}

export function propertyBreakdownRangeLabel(range: PropertyBreakdownRange): string {
  if (range.from && range.to) {
    const calendar = propertyBreakdownCalendar(range);
    const complete = propertyBreakdownCalendarRange(calendar);
    if (range.from === complete.from && range.to === complete.to) {
      return calendar.month ? `${MONTH_NAMES[Number(calendar.month) - 1]} ${calendar.year}` : `All of ${calendar.year}`;
    }
  }
  const format = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
  }).replace(/ /g, "/");
  if (range.from && range.to) return `${format(range.from)} to ${format(range.to)}`;
  if (range.from) return `From ${format(range.from)}`;
  if (range.to) return `Up to ${format(range.to)}`;
  return "All dates";
}
