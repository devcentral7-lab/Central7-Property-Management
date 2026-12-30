import { IKMAN_ITEM_STATUSES, ikmanStatusLabel } from "@/lib/ikman-republish";
import { REQUEST_TASK_LABELS, REQUEST_TASK_STATUSES, REQUEST_TASK_STYLES, type RequestTask } from "@/lib/request-task-shared";
import type { MyIkmanRequest } from "@/app/app/ikman-republish/actions";

export const MY_REQUEST_TABS = [
  { id: "all", label: "All" },
  { id: "change", label: "Change Requests" },
  { id: "ikman", label: "Ikman Republish Requests" },
  { id: "history", label: "History" },
] as const;
export type MyRequestsTab = (typeof MY_REQUEST_TABS)[number]["id"];
export type MyRequestEntry = { category: "change"; task: RequestTask } | { category: "ikman"; task: MyIkmanRequest };
export function myRequestsTab(value: string): MyRequestsTab {
  if (value === "general") return "change";
  return MY_REQUEST_TABS.some(tab => tab.id === value) ? value as MyRequestsTab : "all";
}
export function myRequestStatuses(tab: MyRequestsTab) {
  const changes = (tab === "history" ? REQUEST_TASK_STATUSES : ["pending", "in_progress"] as const)
    .map(status => ({ value: status, label: REQUEST_TASK_LABELS[status], style: REQUEST_TASK_STYLES[status] }));
  const ikman = (tab === "history" ? IKMAN_ITEM_STATUSES : ["pending_owner"] as const)
    .map(status => ({ value: status, label: ikmanStatusLabel(status), style: status === "republished" ? REQUEST_TASK_STYLES.completed : status.startsWith("declined") ? REQUEST_TASK_STYLES.declined : status === "cancelled" ? REQUEST_TASK_STYLES.superseded : REQUEST_TASK_STYLES.in_progress }));
  return tab === "change" ? changes : tab === "ikman" ? ikman : [...changes, ...ikman];
}
