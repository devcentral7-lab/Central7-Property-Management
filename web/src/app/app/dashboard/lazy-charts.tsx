"use client";

import dynamic from "next/dynamic";

const loading = () => <div aria-label="Loading chart" className="h-48 animate-pulse rounded-xl bg-[var(--bg-accent)]" />;
export const ColumnChart = dynamic(() => import("./charts").then(module => module.ColumnChart), { loading });
export const DonutChart = dynamic(() => import("./charts").then(module => module.DonutChart), { loading });
export const HBarChart = dynamic(() => import("./charts").then(module => module.HBarChart), { loading });
export const StackedBarChart = dynamic(() => import("./charts").then(module => module.StackedBarChart), { loading });
export const TrendChart = dynamic(() => import("./charts").then(module => module.TrendChart), { loading });
