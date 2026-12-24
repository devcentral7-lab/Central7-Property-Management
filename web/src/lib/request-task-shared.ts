export const REQUEST_TASK_STATUSES = ["pending", "in_progress", "completed", "declined", "superseded"] as const;
export type RequestTaskStatus = (typeof REQUEST_TASK_STATUSES)[number];
export const REQUEST_TASK_LABELS: Record<RequestTaskStatus, string> = {
  pending: "Pending", in_progress: "In progress", completed: "Completed", declined: "Declined", superseded: "Replaced",
};
export const REQUEST_TASK_STYLES: Record<RequestTaskStatus, string> = {
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  in_progress: "border-sky-200 bg-sky-50 text-sky-800",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  declined: "border-rose-200 bg-rose-50 text-rose-800",
  superseded: "border-stone-200 bg-stone-50 text-stone-600",
};
export type RequestTask = {
  id: string;
  ref_no: string;
  request_action: string;
  request_notes: string | null;
  status: RequestTaskStatus;
  status_note: string | null;
  platforms: string[];
  platforms_done: string[];
  started_at: string | null;
  started_by_name: string | null;
  updated_by_name: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};
