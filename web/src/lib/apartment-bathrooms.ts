/** Store a breakdown without guessing how legacy bathroom totals were divided. */
export function parseApartmentBathrooms(common: unknown, attached: unknown, legacyTotal: unknown) {
  const count = (value: unknown, label: string): number | null => {
    if (value == null || value === "") return null;
    if ((typeof value !== "string" && typeof value !== "number") || !/^\d+$/.test(String(value).trim())) {
      throw new Error(`${label} must be a whole number of zero or more.`);
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number > 2_147_483_647) throw new Error(`${label} is too large.`);
    return number;
  };
  const commonCount = count(common, "Common bathrooms");
  const attachedCount = count(attached, "Attached bathrooms");
  const hasBreakdown = commonCount !== null || attachedCount !== null;
  const fallback = legacyTotal == null || legacyTotal === "" ? null : Number(legacyTotal);
  const total = hasBreakdown ? (commonCount ?? 0) + (attachedCount ?? 0) : Number.isFinite(fallback) ? fallback : null;
  if (total !== null && total > 2_147_483_647) throw new Error("Total bathrooms is too large.");
  return { common: commonCount, attached: attachedCount, total };
}
