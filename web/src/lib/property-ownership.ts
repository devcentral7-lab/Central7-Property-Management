/** IDs own records. A name is a fallback only for an unlinked historical record. */
export function creatorFilter(id: string | null, name: string): string {
  const legacy = `and(created_by.is.null,created_by_name.eq.${JSON.stringify(name)})`;
  if (!id) return legacy;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid staff identity");
  return `created_by.eq.${id},${legacy}`;
}
