/** Creation anchors the history; all later events are newest first. */
export function comparePropertyHistory(
  a: { action: string; occurred_at: string | null },
  b: { action: string; occurred_at: string | null },
): number {
  const creation = Number(a.action === "Listing created") - Number(b.action === "Listing created");
  if (creation) return creation;
  const timestamp = (value: string | null) => {
    const time = Date.parse(value ?? "");
    return Number.isNaN(time) ? 0 : time;
  };
  const time = timestamp(b.occurred_at) - timestamp(a.occurred_at);
  if (time) return time;
  return Number(a.action === "Queued for Publishing") - Number(b.action === "Queued for Publishing");
}
