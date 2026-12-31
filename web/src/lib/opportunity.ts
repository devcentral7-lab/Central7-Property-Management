export function opportunityLabel(value: string | null | undefined): string {
  return ({ Sell: "For sale", "Rent Out": "For rent", Buy: "Wanted to buy", "Rent Wanted": "Wanted to rent" } as Record<string,string>)[value ?? ""] ?? value ?? "";
}
