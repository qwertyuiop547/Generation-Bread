"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { authFetch } from "@/lib/authHeaders";
import { captureChartPng, triggerFileDownload } from "@/lib/chartExport";
import { DownloadIcon } from "@/components/MiniIcons";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

interface ForecastDay {
  date: string;
  weekday: string;
  expected_orders: number;
  based_on_days: number;
  top_items: { name: string; expected_qty: number }[];
}

interface ForecastPayload {
  method: string;
  history_days: number;
  seasonal_note: string;
  daily: ForecastDay;
  weekly: { expected_orders: number; days: ForecastDay[] };
  staffing: { summary: string; tomorrow: { baristas: number; cashiers: number } };
  inventory: { name: string; on_hand: number; expected_tomorrow: number; note: string }[];
}

export default function DemandForecastPanel({ email }: { email?: string }) {
  const [data, setData] = useState<ForecastPayload | null>(null);
  const [error, setError] = useState("");
  const [chartReady, setChartReady] = useState(false);
  const forecastChartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setChartReady(true);
  }, []);

  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await authFetch(
          `${API_BASE_URL}/api/auth/admin/forecast/?admin_email=${encodeURIComponent(email)}`
        );
        if (!res.ok) throw new Error("Forecast is not available yet.");
        const body = (await res.json()) as ForecastPayload;
        if (!cancelled) setData(body);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Forecast failed.");
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [email]);

  const chartData = useMemo(() => {
    if (!data) return [];
    return data.weekly.days.map((day, index) => {
      const dt = new Date(`${day.date}T00:00:00`);
      const shortDate = Number.isNaN(dt.getTime())
        ? day.date
        : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      return {
        label: index === 0 ? `Today (${shortDate})` : `${day.weekday.slice(0, 3)} (${shortDate})`,
        shortLabel: index === 0 ? "Today" : day.weekday.slice(0, 3),
        subLabel: shortDate,
        weekday: day.weekday,
        expected: day.expected_orders,
        isToday: index === 0,
        topItem: day.top_items?.[0]?.name || "",
      };
    });
  }, [data]);

  if (error) {
    return (
      <section className="mb-8 rounded-3xl border border-[#EBE3D7] bg-[#FFFDF9] p-5 text-sm text-[#2A1810]/60">
        {error}
      </section>
    );
  }
  if (!data) {
    return (
      <section className="mb-8 rounded-3xl border border-[#EBE3D7] bg-[#FFFDF9] p-5 text-sm text-[#2A1810]/50">
        Preparing the demand forecast...
      </section>
    );
  }

  const downloadForecastPng = async () => {
    const png = await captureChartPng(
      forecastChartRef.current,
      "7-Day Demand Forecast",
      `Generation Bread · ${data.weekly.expected_orders} expected orders`
    );
    if (!png) return;
    triggerFileDownload(png, "generation-bread-demand-forecast-7d.png");
  };

  const exportForecastCsv = () => {
    const lines = [
      "Generation Bread - Demand & Inventory Forecast Report",
      `Method,"${data.method}"`,
      `History Days,${data.history_days}`,
      `Tomorrow (${data.daily.weekday}),${data.daily.expected_orders} expected orders`,
      `7-Day Expected Total,${data.weekly.expected_orders} expected orders`,
      `Recommended Staffing,"${data.staffing.tomorrow.baristas} barista(s), ${data.staffing.tomorrow.cashiers} cashier(s)"`,
      "",
      "Date,Weekday,Expected Orders",
      ...data.weekly.days.map((d) => `${d.date},${d.weekday},${d.expected_orders}`),
      "",
      "Inventory Alert Item,On Hand,Expected Tomorrow,Note",
      ...data.inventory.map((i) => `"${i.name}",${i.on_hand},${i.expected_tomorrow},"${i.note}"`),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    triggerFileDownload(url, "generation-bread-demand-forecast.csv");
    URL.revokeObjectURL(url);
  };

  return (
    <section className="mb-8 rounded-3xl border border-[#EBE3D7] bg-[#FFFDF9] p-5 sm:p-6 shadow-[0_4px_24px_rgba(42,24,16,0.06)]">
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#A26833]">Demand forecast</p>
          <h2 className="text-2xl font-black uppercase tracking-tight text-[#2A1810]">Tomorrow and this week</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#2A1810]/60">{data.method}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <p className="text-xs text-[#2A1810]/45">{data.history_days} days of completed orders</p>
          <button
            type="button"
            onClick={exportForecastCsv}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#EBE3D7] bg-[#FAF6F0] hover:bg-[#2A1810] hover:text-[#FAEADE] px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#2A1810]/80 transition-colors"
          >
            <DownloadIcon size={12} />
            <span>Export Forecast CSV</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl bg-[#2A1810] p-5 text-[#FAEADE]">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#E3A458]">Daily</p>
          <p className="mt-2 text-4xl font-black">{data.daily.expected_orders}</p>
          <p className="mt-1 text-sm">expected orders on {data.daily.weekday}</p>
          <p className="mt-3 text-xs text-[#FAEADE]/70">
            Based on {data.daily.based_on_days || "overall"} past {data.daily.weekday}
            {data.daily.based_on_days === 1 ? "" : "s"}.
          </p>
        </div>
        <div className="rounded-2xl border border-[#EBE3D7] bg-[#FAF6F0] p-5">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2A1810]/50">Weekly</p>
          <p className="mt-2 text-4xl font-black text-[#2A1810]">{data.weekly.expected_orders}</p>
          <p className="mt-1 text-sm text-[#2A1810]/70">expected orders over the next 7 days</p>
        </div>
        <div className="rounded-2xl border border-[#EBE3D7] p-5">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2A1810]/50">Staffing recommendation</p>
          <p className="mt-3 text-sm leading-relaxed text-[#2A1810]">{data.staffing.summary}</p>
          <p className="mt-3 text-sm font-bold text-[#A26833]">
            {data.staffing.tomorrow.baristas} barista{data.staffing.tomorrow.baristas === 1 ? "" : "s"} · {data.staffing.tomorrow.cashiers} cashier
          </p>
        </div>
      </div>

      {/* Redesigned 7-Day Forecast Bar Chart */}
      <div className="mt-5 rounded-2xl border border-[#EBE3D7] bg-[#FAF6F0]/80 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#2A1810]/75">
              7-Day Expected Order Volume
            </h3>
            <div className="hidden sm:flex items-center gap-3 text-[10px] font-bold uppercase tracking-wider text-[#2A1810]/60">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#2A1810]" />
                Today
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#C97D2E]" />
                Next 6 Days
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={downloadForecastPng}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#EBE3D7] bg-[#FFFDF9] hover:bg-[#2A1810] hover:text-[#FAEADE] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[#2A1810]/80 transition-colors"
            title="Download 7-Day Forecast chart as PNG"
          >
            <DownloadIcon size={11} />
            <span>Download PNG</span>
          </button>
        </div>

        <div ref={forecastChartRef} className="h-52 w-full min-w-0">
          {chartReady ? (
            <ResponsiveContainer width="100%" height={208} minWidth={0}>
              <BarChart data={chartData} margin={{ top: 20, right: 12, left: -12, bottom: 4 }}>
                <defs>
                  <linearGradient id="forecastBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#E3A458" />
                    <stop offset="100%" stopColor="#9B5827" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="4 4" stroke="rgba(42,24,16,0.08)" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fontSize: 11, fill: "#2A1810", fontWeight: 700 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "rgba(42,24,16,0.55)" }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ fill: "rgba(227, 164, 88, 0.14)" }}
                  contentStyle={{
                    borderRadius: 16,
                    border: "1px solid #EBE3D7",
                    background: "#FFFDF9",
                    color: "#2A1810",
                    boxShadow: "0 10px 25px rgba(42,24,16,0.1)",
                    fontSize: 12,
                  }}
                  formatter={(v: any, _: any, p: any) => [
                    `${v} expected ${Number(v) === 1 ? "order" : "orders"}${p?.payload?.topItem ? ` · Top: ${p.payload.topItem}` : ""}`,
                    p?.payload?.label ?? "",
                  ]}
                />
                <Bar
                  dataKey="expected"
                  radius={[10, 10, 2, 2]}
                  maxBarSize={48}
                  background={{ fill: "#EFE7DB", radius: 10 }}
                >
                  {chartData.map((entry, idx) => (
                    <Cell
                      key={`fc-bar-${idx}`}
                      fill={entry.isToday ? "#2A1810" : "url(#forecastBarGrad)"}
                    />
                  ))}
                  <LabelList
                    dataKey="expected"
                    position="top"
                    offset={8}
                    formatter={(v: any) => `${v} orders`}
                    style={{ fontSize: 11, fontWeight: 800, fill: "#2A1810" }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : null}
        </div>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-[#2A1810]/55">{data.seasonal_note}</p>

      {data.daily.top_items.length > 0 && (
        <div className="mt-4">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2A1810]/45">Likely items tomorrow</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {data.daily.top_items.map((item) => (
              <span key={item.name} className="rounded-full bg-[#F5EFE6] px-3 py-1 text-xs font-bold text-[#2A1810]">
                {item.name} · {item.expected_qty}
              </span>
            ))}
          </div>
        </div>
      )}

      {data.inventory.length > 0 && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">Inventory from this forecast</p>
          <ul className="mt-2 space-y-1 text-sm text-amber-950">
            {data.inventory.map((item) => (
              <li key={item.name}>
                {item.name}: {item.on_hand} on hand, about {item.expected_tomorrow} expected. {item.note}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
