export const DATA_CHANGE_EDIT_REQUIRED =
  "Edit and save this property after the Data Change request before marking it as done.";

/** Only the database-maintained content timestamp counts, never updated_at. */
export function hasPropertyEditAfterRequest(
  changedAt: string | null | undefined,
  requestedAt: string,
): boolean {
  return !!changedAt && Date.parse(changedAt) > Date.parse(requestedAt);
}
