/** Selectable listing opportunities; historical database values remain readable. */
export const LISTING_OPPORTUNITY_TYPES = ["Sell", "Rent Out"] as const;

export function opportunityChoiceLabel(value: string): string {
  return value === "Rent Out" ? "Rent" : value;
}

export function allowedListingOpportunity(value: string, original?: string): boolean {
  return (LISTING_OPPORTUNITY_TYPES as readonly string[]).includes(value)
    || (value === original && ["Buy", "Rent Wanted"].includes(value));
}

export function opportunityLabel(value: string | null | undefined): string {
  return ({ Sell: "For sale", "Rent Out": "For rent", Buy: "Wanted to buy", "Rent Wanted": "Wanted to rent" } as Record<string,string>)[value ?? ""] ?? value ?? "";
}
