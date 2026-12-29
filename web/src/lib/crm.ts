import { SEARCH_FILTER_KEYS, searchFiltersFromParams, type SearchFilterValues } from "@/lib/property-search-filters";

export const CRM_STAGES = {
  call: "New call", inquiry: "Inquiry", options: "Options offered", appointments: "Appointments",
  offer: "Offer", legal: "Legal", closed_won: "Won", closed_lost: "Lost",
} as const;
export type CrmStage = keyof typeof CRM_STAGES;
export const CRM_TABS = ["all", "calls", "inquiries", "appointments", "offers", "legal", "closed"] as const;
export type CrmTab = typeof CRM_TABS[number];
export const CRM_TAB_STAGES: Record<CrmTab, CrmStage[]> = {
  all: [], calls: [], inquiries: ["inquiry", "options", "appointments"], appointments: ["appointments"], offers: ["offer"], legal: ["legal"], closed: ["closed_won", "closed_lost"],
};
export const CRM_CALL_TYPES = ["direct", "agent"] as const;
export type CrmCallType = typeof CRM_CALL_TYPES[number];
export type CrmMember = { id: string; display_name: string };
export const APPOINTMENT_STATUSES = ["scheduled", "completed", "cancelled", "no_show"] as const;
export const CRM_CONTACT_SOURCES = ["Facebook", "Ikman.lk", "Lanka Property", "Website"] as const;
export const CRM_INQUIRY_STATUSES = ["Active", "On Hold", "Closed", "Lost"] as const;
export const CRM_PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;
export type CrmPriority = typeof CRM_PRIORITIES[number];
export type CrmInquiryStatus = typeof CRM_INQUIRY_STATUSES[number];
export type CrmContactSource = typeof CRM_CONTACT_SOURCES[number];
export type AppointmentStatus = typeof APPOINTMENT_STATUSES[number];
export type CrmCase = {
  call_type?: CrmCallType; origin?: "inquiry" | "direct_appointment";
  id: string; client_id: string; title: string; customer_name: string; phone: string; initial_property_id: string | null;
  contact_source: CrmContactSource | null;
  inquiry_status: CrmInquiryStatus;
  priority: CrmPriority;
  stage: CrmStage; inquiry_description: string; inquiry_filters: Partial<SearchFilterValues>;
  outside_count: number; outside_notes: string; remarks: string; feedback: string;
  next_follow_up_at: string | null; closure_reason: string; closed_at: string | null;
  created_by_name: string; created_at: string; updated_at: string;
};
export type CrmOption = {
  id: string; case_id: string; kind: "internal" | "outside"; property_id: string | null;
  label: string; notes: string; match_percent: number | null; match_hits: string[]; offered_at: string | null;
};
export type CrmAppointment = {
  member_id?: string | null; member_name?: string | null;
  id: string; case_id: string; option_id: string; scheduled_at: string; status: AppointmentStatus;
  notes: string; feedback: string; completed_at: string | null; actor_name: string;
};
export type CrmCall = { id: string; call_type?: CrmCallType; direction: "incoming" | "outgoing"; called_at: string; notes: string; actor_name: string; status: CrmCallStatus; completed_at: string | null; updated_at: string; property_ref?: string | null; contact_source?: CrmContactSource | null };
export const CRM_CALL_STATUSES = ["scheduled", "completed", "cancelled"] as const;
export type CrmCallStatus = typeof CRM_CALL_STATUSES[number];
export type CrmClient = {
  call_type?: CrmCallType;
  company_name?: string; phone_2?: string; agent_phone_needs_review?: boolean;
  id: string; customer_name: string; phone: string; contact_source: CrmContactSource | null;
  remarks: string; feedback: string; created_by_name: string; created_at: string; updated_at: string;
};
export type CrmContactSuggestion = Pick<CrmClient, "id" | "customer_name" | "phone" | "updated_at" | "call_type" | "contact_source" | "company_name" | "phone_2" | "agent_phone_needs_review">;
export type CrmClientDetail = { record: CrmClient; callCount: number; inquiryCount: number };
export type CrmCallRecord = CrmCall & {
  client_id: string; case_id: string | null; property_ref: string | null; contact_source: CrmContactSource | null;
  customer_name: string; phone: string;
};
export type CrmContactCommand = "record_call" | "client_details" | "convert_call" | "update_call" | "link_call" | "book_appointment";
export type CrmContactSaved = { id: string; client_id: string; case_id: string | null };
export type CrmContactSelection = { kind: "client" | "call"; id: string };
export type CrmCalendarEvent = {
  id: string; case_id: string | null; client_id: string; customer_name: string; phone: string; at: string;
  kind: "call" | "follow_up" | "appointment"; label: string; status: string; priority: CrmPriority;
};
export type CrmCalendarData = { events: CrmCalendarEvent[]; truncated: boolean };
export type CrmCalendarView = "day" | "week" | "month";
export const CRM_STEPS = ["overview", "inquiry", "options", "appointments", "offer", "legal", "closure", "history"] as const;
export type CrmStep = typeof CRM_STEPS[number];
export type CrmEvent = { id: string; action: string; note: string; actor_name: string; occurred_at: string; details?: Record<string, unknown> };
export type CrmDetail = {
  deal?: CrmDeal | null;
  record: CrmCase; options: CrmOption[]; appointments: CrmAppointment[]; calls: CrmCall[]; events: CrmEvent[];
};
export type CrmDeal = { case_id: string; appointment_id: string; currency: "LKR" | "USD"; buyer_offer: number; seller_expected: number; settled_amount: number | null; advance_amount: number | null; advance_paid_at: string | null; accepted_at: string | null; updated_at: string };
export type CrmLegalNote = { id: string; note: string; actor_name: string; created_at: string };
export type CrmMatch = {
  property_id: string; ref_no: string; property_type: string; city: string | null;
  currency: string; price_total: number | null; match_percent: number; match_hits: string[];
};
export type CrmCommand = "create" | "details" | "promote" | "inquiry" | "inquiry_status" | "inquiry_priority" | "call" | "call_update" | "outside" | "option" | "remove_option" | "appointment" | "close" | "reopen" | "offer" | "accept_offer" | "legal_note" | "mark_won";
export type CrmResult<T> = { ok: true; data: T } | { ok: false; error: string };
const NUMERIC_FILTERS = SEARCH_FILTER_KEYS.filter((key) => key.endsWith("_min") || key.endsWith("_max"));

/** Match Sri Lankan local/international numbers consistently, retaining other country codes. */
export function crmPhoneKey(value: string): string {
  const digits = value.replace(/\D/g, "");
  return /^0\d{9}$/.test(digits) ? "94" + digits.slice(1) : digits.startsWith("00") ? digits.slice(2) : digits;
}

/** Allowlist and validate the shared search editor's values before saving / matching. */
export function normalizeCrmFilters(input: unknown): SearchFilterValues {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid inquiry requirements");
  const values = Object.fromEntries(SEARCH_FILTER_KEYS.map((key) => {
    const value = (input as Record<string, unknown>)[key];
    if (value !== undefined && typeof value !== "string") throw new Error("Invalid inquiry filter");
    if (typeof value === "string" && value.length > 4000) throw new Error("Inquiry filter is too long");
    return [key, value as string | undefined];
  }));
  const filters = searchFiltersFromParams(values);
  for (const key of NUMERIC_FILTERS) {
    if (filters[key] && (!Number.isFinite(Number(filters[key])) || Number(filters[key]) < 0)) throw new Error("Inquiry amounts must be valid positive numbers");
    if (key.endsWith("_min")) {
      const max = key.replace(/_min$/, "_max") as keyof SearchFilterValues;
      if (filters[key] && filters[max] && Number(filters[key]) > Number(filters[max])) throw new Error("Inquiry minimum cannot exceed maximum");
    }
  }
  return filters;
}

export function hasCrmRequirements(filters: Partial<SearchFilterValues>): boolean {
  return SEARCH_FILTER_KEYS.some((key) => !["status", "advanced"].includes(key) && Boolean(filters[key]));
}

export function crmDate(value: string | null): string {
  return value ? new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" }) : "—";
}
/** datetime-local fields consistently represent Sri Lanka time, including on overseas devices. */
export function crmDateInput(value: string | null): string {
  if (!value) return "";
  return new Date(new Date(value).getTime() + 330 * 60_000).toISOString().slice(0, 16);
}
export function crmDateIso(value: string): string {
  if (!value) return "";
  const date = new Date(`${value}+05:30`);
  if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid date and time");
  return date.toISOString();
}

export function crmDay(value = new Date().toISOString()): string {
  return crmDateInput(value).slice(0, 10);
}
export function validCrmDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00+05:30`)) && crmDay(`${value}T00:00:00+05:30`) === value;
}
export function shiftCrmDay(value: string, days: number): string {
  return new Date(Date.parse(`${value}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function crmWeek(value: string): string[] {
  const day = new Date(`${value}T12:00:00Z`).getUTCDay();
  const monday = shiftCrmDay(value, -((day + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => shiftCrmDay(monday, i));
}
/** Complete Monday-to-Sunday rows, including the month's adjacent visible days. */
export function crmMonth(value: string): string[] {
  const first = `${value.slice(0, 7)}-01`;
  const last = new Date(`${first}T12:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const start = crmWeek(first)[0];
  const end = crmWeek(last.toISOString().slice(0, 10))[6];
  const length = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  return Array.from({ length }, (_, i) => shiftCrmDay(start, i));
}
