export type CrmDashboardData = {
  clients: number;
  inquiries: number;
  active: number;
  onHold: number;
  closed: number;
  lost: number;
  won: number;
  callsToday: number;
  upcomingCount: number;
  recentInquiries: {
    id: string; title: string; customer_name: string; inquiry_status: string;
    priority: string; updated_at: string;
  }[];
  appointments: {
    id: string; case_id: string; customer_name: string; label: string; scheduled_at: string; status: string;
  }[];
  visits: {
    id: string; case_id: string; customer_name: string; label: string; completed_at: string | null; scheduled_at: string;
  }[];
};
