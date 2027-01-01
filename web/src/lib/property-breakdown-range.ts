export type PropertyBreakdownRange = { from: string; to: string };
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

export function propertyBreakdownRangeLabel(range: PropertyBreakdownRange): string {
  const format = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit", month: "long", year: "numeric", timeZone: "UTC",
  }).replace(/ /g, "/");
  if (range.from && range.to) return `${format(range.from)} to ${format(range.to)}`;
  if (range.from) return `From ${format(range.from)}`;
  if (range.to) return `Up to ${format(range.to)}`;
  return "All dates";
}
