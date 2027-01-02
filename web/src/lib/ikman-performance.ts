export type IkmanAdPerformance = {
  ref_no: string;
  description: string;
  agent: string | null;
  views: number | null;
  leads: number | null;
  completed_count: number;
  published_count: number;
  publication_total_known: boolean;
  revision: number;
  updated_at: string | null;
  updated_by_name: string | null;
};

export type IkmanPerformanceInput = {
  views: number | null;
  leads: number | null;
  published: number | null;
  revision: number;
  completed: number;
};

export function validateIkmanPerformance(input: IkmanPerformanceInput) {
  for (const value of [input.views, input.leads, input.published]) {
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 2147483647)) {
      throw new Error("Figures must be whole numbers between 0 and 2147483647.");
    }
  }
  for (const value of [input.revision, input.completed]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("Refresh the ad figures before saving.");
  }
  if (input.published !== null && input.published < input.completed) {
    throw new Error(`Times published cannot be less than the ${input.completed} confirmed system republishes.`);
  }
  return {
    p_views: input.views, p_leads: input.leads, p_published: input.published,
    p_revision: input.revision, p_completed: input.completed,
  };
}
