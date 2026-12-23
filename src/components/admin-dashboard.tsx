"use client";

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Clock,
  MapPin,
  UserCheck,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import "./admin-dashboard.css";

type Entry = {
  id: string;
  employee: string;
  site: string | null;
  clockIn: string;
  clockOut: string | null;
  hours: number | null;
  status: string;
  clockOutSite?: string | null;
};

type Site = { id: number; name: string; active: boolean };

type CrewMember = {
  name: string;
  is_active: boolean;
  created_at: string;
};

type CrewResponse = { crew: CrewMember[] };

type ActivityStatus = "On site" | "Completed" | "Pending" | "Rejected";

type Activity = {
  key: string;
  kind: "in" | "out";
  employee: string;
  site: string;
  at: number;
  status: ActivityStatus;
  hours: number | null;
  live: boolean;
};

type ActivityFilter = "all" | "in" | "out" | "pending";

type ChartSegment = {
  site: string;
  hours: number;
  color: string;
};

type Tone = { bg: string; fg: string };
type BarTone = { fill: string; cap: string };

const HOUR_MS = 3.6e6;
const TICK_COUNT = 36;
const SITE_COLORS = ["#B91C1C", "#F59E0B", "#3B82F6"];
const OTHER_COLOR = "#9CA3AF";
const OVER_COLOR: BarTone = { fill: "#F59E0B", cap: "#B45309" };
const WEEK_COLORS: BarTone[] = [
  { fill: "#B91C1C", cap: "#7F1212" },
  { fill: "#3B82F6", cap: "#1D4ED8" },
  { fill: "#15803D", cap: "#0F5C2C" },
  { fill: "#9CA3AF", cap: "#6B7280" },
];
const AVATAR_TONES: Tone[] = [
  { bg: "#FEE2E2", fg: "#991B1B" },
  { bg: "#FEF3C7", fg: "#92400E" },
  { bg: "#DBEAFE", fg: "#1D4ED8" },
  { bg: "#DCFCE7", fg: "#166534" },
  { bg: "#CCFBF1", fg: "#115E59" },
  { bg: "#FCE7F3", fg: "#9D174D" },
];
const ACTIVITY_FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "in", label: "Clock In" },
  { value: "out", label: "Clock Out" },
  { value: "pending", label: "Pending" },
];

function toTime(value: string): number {
  return new Date(value).getTime();
}

function startOfDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfWeek(date: Date): Date {
  const next = startOfDay(date);
  const offset = (next.getDay() + 6) % 7;
  next.setDate(next.getDate() - offset);
  return next;
}

function completedHours(entry: Entry): number {
  if (typeof entry.hours === "number" && Number.isFinite(entry.hours)) {
    return entry.hours;
  }
  if (!entry.clockOut) return 0;
  const start = toTime(entry.clockIn);
  const end = toTime(entry.clockOut);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, (end - start) / HOUR_MS);
}

function elapsedHours(entry: Entry, now: number): number {
  const start = toTime(entry.clockIn);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, (now - start) / HOUR_MS);
}

function isWithin(value: string, start: number, end: number): boolean {
  const time = toTime(value);
  return Number.isFinite(time) && time >= start && time < end;
}

function formatHours(value: number): string {
  return value.toFixed(1);
}

function formatElapsed(milliseconds: number): string {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function formatTimestamp(at: number): string {
  if (!Number.isFinite(at)) return "--";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(at));
}

function formatAxisValue(value: number): string {
  if (Number.isInteger(value)) return `${value}h`;
  if (Math.abs(value) < 1) return `${Number(value.toFixed(2))}h`;
  return `${Number(value.toFixed(1))}h`;
}

function dayLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date);
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dateLabel(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function statusForEntry(status: string): ActivityStatus {
  if (status === "pending") return "Pending";
  if (status === "rejected") return "Rejected";
  return "Completed";
}

function statusClass(status: ActivityStatus): string {
  if (status === "On site") return "ad-status-ok";
  if (status === "Pending") return "ad-status-warn";
  if (status === "Rejected") return "ad-status-danger";
  return "ad-status-neutral";
}

function avatarTone(name: string): Tone {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function niceScale(maxValue: number): { max: number; ticks: number[] } {
  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    return { max: 8, ticks: [0, 2, 4, 6, 8] };
  }
  const rawStep = maxValue / 4;
  const exponent = Math.floor(Math.log10(rawStep));
  const magnitude = Math.pow(10, exponent);
  const fraction = rawStep / magnitude;
  const niceFraction =
    fraction <= 1
      ? 1
      : fraction <= 2
        ? 2
        : fraction <= 2.5
          ? 2.5
          : fraction <= 5
            ? 5
            : 10;
  const step = niceFraction * magnitude;
  const tickCount = Math.max(1, Math.ceil(maxValue / step));
  const ticks = Array.from({ length: tickCount + 1 }, (_, index) =>
    Math.round(step * index * 10000) / 10000
  );
  return { max: ticks[ticks.length - 1], ticks };
}

function activityDuration(row: Activity, now: number): string {
  if (row.live) {
    const start = row.at;
    const milliseconds = Number.isFinite(start)
      ? Math.max(0, now - start)
      : 0;
    return formatElapsed(milliseconds);
  }
  if (typeof row.hours === "number" && Number.isFinite(row.hours)) {
    return `${formatHours(row.hours)}h`;
  }
  return "--";
}

function KpiCard({
  label,
  value,
  icon,
  ratio,
  tickColor,
  context,
}: {
  label: string;
  value: string | number;
  icon: ReactNode;
  ratio: number;
  tickColor: string;
  context: ReactNode;
}) {
  const normalized = clamp01(ratio);
  const filled =
    normalized > 0
      ? Math.max(1, Math.round(normalized * TICK_COUNT))
      : 0;
  return (
    <section className="ad-kpi">
      <div className="ad-kpi-head">
        <span className="ad-kpi-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="ad-kpi-label">{label}</span>
      </div>
      <div className="ad-kpi-inner">
        <p className="ad-kpi-value ad-num">{value}</p>
        <div className="ad-ticks" aria-hidden="true">
          {Array.from({ length: TICK_COUNT }, (_, index) => (
            <span
              key={index}
              className="ad-tick"
              style={
                index < filled ? { backgroundColor: tickColor } : undefined
              }
            />
          ))}
        </div>
        <p className="ad-kpi-context">{context}</p>
      </div>
    </section>
  );
}

export default function AdminDashboard({
  activeClocks,
  history,
  sites,
  search = "",
  onViewAll,
}: {
  activeClocks: Entry[];
  history: Entry[];
  sites: Site[];
  search?: string;
  onViewAll?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [crew, setCrew] = useState<CrewMember[] | null>(null);
  const [crewError, setCrewError] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [activeDay, setActiveDay] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    api<CrewResponse>("/api/crew").then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setCrew(result.data.crew ?? []);
      } else {
        setCrewError(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const crewNames = useMemo(() => {
    if (!crew) return null;
    const active: string[] = [];
    const inactive: string[] = [];
    for (const member of crew) {
      if (member.is_active) active.push(member.name);
      else inactive.push(member.name);
    }
    return { active, inactive };
  }, [crew]);

  const metrics = useMemo(() => {
    const nowDate = new Date(now);
    const todayStartDate = startOfDay(nowDate);
    const todayStart = todayStartDate.getTime();
    const todayEnd = addDays(todayStartDate, 1).getTime();
    const weekStartDate = startOfWeek(nowDate);
    const weekStart = weekStartDate.getTime();
    const weekEnd = addDays(weekStartDate, 7).getTime();
    const last14Start = addDays(todayStartDate, -13).getTime();
    const prevWeekStart = addDays(weekStartDate, -7).getTime();
    const prevWeekEnd = addDays(nowDate, -7).getTime();

    let todayHours = 0;
    let weekHours = 0;
    let pendingApprovals = 0;
    let totalEntriesLast14 = 0;
    let lastWeekSameDaysHours = 0;
    const byEmployee = new Map<string, number>();
    const bySite = new Map<string, { hours: number; shifts: number }>();

    for (const entry of history) {
      const time = toTime(entry.clockIn);
      if (Number.isFinite(time)) {
        if (time >= last14Start && time < todayEnd) totalEntriesLast14 += 1;
        if (
          entry.status !== "rejected" &&
          time >= prevWeekStart &&
          time < prevWeekEnd
        ) {
          lastWeekSameDaysHours += completedHours(entry);
        }
      }

      if (entry.status === "rejected") continue;
      if (entry.status === "pending") pendingApprovals += 1;

      const hours = completedHours(entry);
      if (!Number.isFinite(time)) continue;

      if (time >= todayStart && time < todayEnd) todayHours += hours;

      if (time >= weekStart && time < weekEnd) {
        weekHours += hours;

        byEmployee.set(
          entry.employee,
          (byEmployee.get(entry.employee) ?? 0) + hours
        );

        const site = entry.site || "Unassigned";
        const current = bySite.get(site) ?? { hours: 0, shifts: 0 };
        current.hours += hours;
        current.shifts += 1;
        bySite.set(site, current);
      }
    }

    for (const entry of activeClocks) {
      const time = toTime(entry.clockIn);
      if (!Number.isFinite(time)) continue;

      const hours = elapsedHours(entry, now);
      if (time >= todayStart && time < todayEnd) todayHours += hours;

      if (time >= weekStart && time < weekEnd) {
        weekHours += hours;

        byEmployee.set(
          entry.employee,
          (byEmployee.get(entry.employee) ?? 0) + hours
        );

        const site = entry.site || "Unassigned";
        const current = bySite.get(site) ?? { hours: 0, shifts: 0 };
        current.hours += hours;
        current.shifts += 1;
        bySite.set(site, current);
      }
    }

    const weeklyByEmployee = Array.from(byEmployee, ([name, hours]) => ({
      name,
      hours,
    }))
      .filter((row) => row.hours > 0)
      .sort((a, b) => b.hours - a.hours);

    const onSite = new Map<string, number>();
    for (const entry of activeClocks) {
      const site = entry.site || "Unassigned";
      onSite.set(site, (onSite.get(site) ?? 0) + 1);
    }

    const siteBreakdown = Array.from(bySite, ([site, value]) => ({
      site,
      hours: value.hours,
      shifts: value.shifts,
      onSite: onSite.get(site) ?? 0,
    })).sort((a, b) => b.hours - a.hours);

    const last7 = Array.from({ length: 7 }, (_, index) => {
      const date = addDays(todayStartDate, index - 6);
      const start = date.getTime();
      const end = addDays(date, 1).getTime();
      let hours = 0;
      const siteHours = new Map<string, number>();

      for (const entry of history) {
        if (entry.status === "rejected") continue;
        if (isWithin(entry.clockIn, start, end)) {
          const value = completedHours(entry);
          hours += value;
          if (value > 0) {
            const site = entry.site || "Unassigned";
            siteHours.set(site, (siteHours.get(site) ?? 0) + value);
          }
        }
      }

      for (const entry of activeClocks) {
        if (isWithin(entry.clockIn, start, end)) {
          const value = elapsedHours(entry, now);
          hours += value;
          if (value > 0) {
            const site = entry.site || "Unassigned";
            siteHours.set(site, (siteHours.get(site) ?? 0) + value);
          }
        }
      }

      return {
        key: dayKey(date),
        label: dayLabel(date),
        dateLabel: dateLabel(date),
        hours,
        bySite: Array.from(siteHours, ([site, value]) => ({
          site,
          hours: value,
        })),
        isToday: index === 6,
      };
    });

    const last7SiteTotals = new Map<string, number>();
    for (const day of last7) {
      for (const item of day.bySite) {
        last7SiteTotals.set(
          item.site,
          (last7SiteTotals.get(item.site) ?? 0) + item.hours
        );
      }
    }

    const last7TopSites = Array.from(
      last7SiteTotals,
      ([site, hours]) => ({ site, hours })
    )
      .filter((row) => row.hours > 0)
      .sort((a, b) => b.hours - a.hours)
      .slice(0, 3);

    const onSiteSites = Array.from(onSite, ([site, count]) => ({
      site,
      count,
    })).sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));

    const yesterdayHours =
      last7.length > 1 ? last7[last7.length - 2].hours : 0;

    const activity: Activity[] = [];
    const seenClockIns = new Set<string>();

    for (const entry of activeClocks) {
      if (seenClockIns.has(entry.id)) continue;
      seenClockIns.add(entry.id);
      const at = toTime(entry.clockIn);
      if (!Number.isFinite(at)) continue;
      activity.push({
        key: `in-${entry.id}`,
        kind: "in",
        employee: entry.employee,
        site: entry.site || "Unassigned",
        at,
        status: "On site",
        hours: null,
        live: true,
      });
    }

    for (const entry of history) {
      const at = toTime(entry.clockIn);
      if (!seenClockIns.has(entry.id) && Number.isFinite(at)) {
        seenClockIns.add(entry.id);
        activity.push({
          key: `in-${entry.id}`,
          kind: "in",
          employee: entry.employee,
          site: entry.site || "Unassigned",
          at,
          status: statusForEntry(entry.status),
          hours: completedHours(entry),
          live: false,
        });
      }

      if (entry.clockOut) {
        const end = toTime(entry.clockOut);
        if (Number.isFinite(end)) {
          activity.push({
            key: `out-${entry.id}`,
            kind: "out",
            employee: entry.employee,
            site: entry.clockOutSite || entry.site || "Unassigned",
            at: end,
            status: statusForEntry(entry.status),
            hours: completedHours(entry),
            live: false,
          });
        }
      }
    }

    activity.sort((a, b) => b.at - a.at);

    return {
      todayHours,
      weekHours,
      pendingApprovals,
      totalEntriesLast14,
      yesterdayHours,
      lastWeekSameDaysHours,
      weeklyByEmployee,
      siteBreakdown,
      last7,
      last7TopSites,
      onSiteSites,
      activity: activity.slice(0, 12),
      activityAll: activity,
    };
  }, [activeClocks, history, now]);

  const weeklyMax = useMemo(
    () =>
      metrics.weeklyByEmployee.reduce(
        (max, row) => Math.max(max, row.hours),
        0
      ),
    [metrics.weeklyByEmployee]
  );

  const activeSiteCount = useMemo(
    () => sites.filter((site) => site.active).length,
    [sites]
  );

  const activeCrewCount = crewNames ? crewNames.active.length : 0;
  const signedInRatio =
    activeCrewCount > 0 ? activeClocks.length / activeCrewCount : 0;
  const todayRatio =
    activeCrewCount > 0 ? metrics.todayHours / (activeCrewCount * 8) : 0;
  const weekRatio =
    activeCrewCount > 0 ? metrics.weekHours / (activeCrewCount * 40) : 0;
  const pendingRatio =
    metrics.totalEntriesLast14 > 0
      ? metrics.pendingApprovals / metrics.totalEntriesLast14
      : 0;

  const signedInContext = crewError
    ? "Crew list unavailable"
    : crewNames
      ? `${activeClocks.length} of ${crewNames.active.length} active crew`
      : `${activeClocks.length} signed in`;

  const todayUp = metrics.todayHours >= metrics.yesterdayHours;
  const weekUp = metrics.weekHours >= metrics.lastWeekSameDaysHours;

  const chart = useMemo(() => {
    const topSites = metrics.last7TopSites;
    const siteColor = new Map<string, string>();
    topSites.forEach((site, index) => {
      siteColor.set(site.site, SITE_COLORS[index] ?? OTHER_COLOR);
    });

    let otherTotal = 0;
    const days = metrics.last7.map((day) => {
      const topItems = topSites
        .map((site) => day.bySite.find((item) => item.site === site.site))
        .filter(
          (item): item is { site: string; hours: number } => Boolean(item)
        );
      const otherHours = day.bySite
        .filter((item) => !siteColor.has(item.site))
        .reduce((sum, item) => sum + item.hours, 0);

      const segments: ChartSegment[] = topItems.map((item) => ({
        site: item.site,
        hours: item.hours,
        color: siteColor.get(item.site) ?? OTHER_COLOR,
      }));
      if (otherHours > 0) {
        otherTotal += otherHours;
        segments.push({
          site: "Other",
          hours: otherHours,
          color: OTHER_COLOR,
        });
      }

      return {
        key: day.key,
        label: day.label,
        dateLabel: day.dateLabel,
        isToday: day.isToday,
        total: day.hours,
        segments,
      };
    });

    const legend = topSites.map((site, index) => ({
      site: site.site,
      hours: site.hours,
      color: SITE_COLORS[index] ?? OTHER_COLOR,
    }));
    if (otherTotal > 0) {
      legend.push({ site: "Other", hours: otherTotal, color: OTHER_COLOR });
    }

    const maxDay = days.reduce((max, day) => Math.max(max, day.total), 0);
    return { days, legend, scale: niceScale(maxDay) };
  }, [metrics.last7, metrics.last7TopSites]);

  const term = search.trim().toLowerCase();
  const matches = (value: string) =>
    term.length === 0 || value.toLowerCase().includes(term);

  const legendRows = chart.legend.filter((row) => matches(row.site));

  const filteredWeekly = metrics.weeklyByEmployee.filter((row) =>
    matches(row.name)
  );
  const visibleWeekly = filteredWeekly.slice(0, 6);
  const hiddenWeeklyCount = Math.max(0, filteredWeekly.length - 6);

  const filteredActivity = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return metrics.activityAll.filter((row) => {
      if (
        needle.length > 0 &&
        !row.employee.toLowerCase().includes(needle) &&
        !row.site.toLowerCase().includes(needle)
      ) {
        return false;
      }
      if (activityFilter === "all") return true;
      if (activityFilter === "pending") return row.status === "Pending";
      return row.kind === activityFilter;
    });
  }, [metrics.activityAll, activityFilter, search]);

  const visibleActivity = filteredActivity.slice(0, 8);
  const onSiteCount = activeClocks.length;
  const scalePositions = chart.scale.ticks.length - 1;

  return (
    <div className="ad-root">
      <div className="ad-kpi-grid">
        <KpiCard
          label="Signed In Now"
          value={activeClocks.length}
          icon={<UserCheck />}
          ratio={signedInRatio}
          tickColor="var(--status-ok)"
          context={signedInContext}
        />
        <KpiCard
          label="Hours Today"
          value={`${formatHours(metrics.todayHours)}h`}
          icon={<Clock />}
          ratio={todayRatio}
          tickColor="var(--brand-primary)"
          context={
            <>
              {todayUp ? (
                <ArrowUpRight className="ad-context-icon" aria-hidden="true" />
              ) : (
                <ArrowDownRight
                  className="ad-context-icon"
                  aria-hidden="true"
                />
              )}
              <span>
                vs.{" "}
                <span className="ad-num">
                  {formatHours(metrics.yesterdayHours)}h
                </span>{" "}
                yesterday
              </span>
            </>
          }
        />
        <KpiCard
          label="Hours This Week"
          value={`${formatHours(metrics.weekHours)}h`}
          icon={<CalendarDays />}
          ratio={weekRatio}
          tickColor="#3B82F6"
          context={
            <>
              {weekUp ? (
                <ArrowUpRight className="ad-context-icon" aria-hidden="true" />
              ) : (
                <ArrowDownRight
                  className="ad-context-icon"
                  aria-hidden="true"
                />
              )}
              <span>
                vs.{" "}
                <span className="ad-num">
                  {formatHours(metrics.lastWeekSameDaysHours)}h
                </span>{" "}
                same days last week
              </span>
            </>
          }
        />
        <KpiCard
          label="Pending Approvals"
          value={metrics.pendingApprovals}
          icon={<AlertCircle />}
          ratio={pendingRatio}
          tickColor="var(--status-warn)"
          context={
            metrics.pendingApprovals > 0 ? "Awaiting review" : "All caught up"
          }
        />
      </div>

      <div className="ad-split">
        <section className="ad-card">
          <div className="ad-card-head">
            <div className="ad-card-heading">
              <h2 className="ad-card-title">Last 7 days</h2>
              <p className="ad-card-subtitle">Crew hours by job site</p>
            </div>
            <span className="ad-card-meta ad-num">
              {activeSiteCount} active sites
            </span>
          </div>

          <div className="ad-legend" aria-label="Job site legend">
            {chart.legend.length === 0 ? (
              <span className="ad-legend-empty">
                No hours logged in the last 7 days.
              </span>
            ) : legendRows.length === 0 ? (
              <span className="ad-legend-empty">
                No sites match your search.
              </span>
            ) : (
              legendRows.map((row) => (
                <span key={row.site} className="ad-legend-item">
                  <span
                    className="ad-legend-swatch"
                    style={{ backgroundColor: row.color }}
                    aria-hidden="true"
                  />
                  <span className="ad-legend-name">{row.site}</span>
                  <span className="ad-legend-hours ad-num">
                    {formatHours(row.hours)}h
                  </span>
                </span>
              ))
            )}
          </div>

          <div className="ad-chart">
            <div className="ad-chart-y" aria-hidden="true">
              <div className="ad-chart-y-track">
                {chart.scale.ticks.map((tick, index) => (
                  <span
                    key={tick}
                    className="ad-chart-y-label ad-num"
                    style={{
                      bottom: `${(index / scalePositions) * 100}%`,
                    }}
                  >
                    {formatAxisValue(tick)}
                  </span>
                ))}
              </div>
            </div>
            <div className="ad-chart-body">
              <div className="ad-chart-grid" aria-hidden="true">
                {chart.scale.ticks.map((tick, index) => (
                  <span
                    key={tick}
                    className="ad-grid-line"
                    style={{
                      bottom: `${(index / scalePositions) * 100}%`,
                    }}
                  />
                ))}
              </div>
              <div className="ad-chart-days">
                {chart.days.map((day, index) => {
                  const segmentCount = day.segments.length;
                  const minStack =
                    segmentCount > 0
                      ? segmentCount * 3 +
                        Math.max(0, segmentCount - 1) * 2
                      : 0;
                  const stackPixels = Math.min(
                    280,
                    Math.max(
                      minStack,
                      (day.total / chart.scale.max) * 280
                    )
                  );
                  return (
                    <div key={day.key} className="ad-day">
                      <div className="ad-day-top">
                        {day.isToday && (
                          <span className="ad-today-chip">Today</span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ad-day-plot"
                        aria-label={`${day.label} ${day.dateLabel}: ${formatHours(day.total)} hours`}
                        onMouseEnter={() => setActiveDay(index)}
                        onMouseLeave={() =>
                          setActiveDay((current) =>
                            current === index ? null : current
                          )
                        }
                        onFocus={() => setActiveDay(index)}
                        onBlur={() =>
                          setActiveDay((current) =>
                            current === index ? null : current
                          )
                        }
                        onClick={() => setActiveDay(index)}
                      >
                        {day.total > 0 && segmentCount > 0 && (
                          <span
                            className="ad-day-stack"
                            style={{ height: `${stackPixels}px` }}
                          >
                            {day.segments.map((segment) => (
                              <span
                                key={segment.site}
                                className={`ad-stack-seg${
                                  day.isToday ? " ad-stack-seg-today" : ""
                                }`}
                                style={{
                                  backgroundColor: segment.color,
                                  flexGrow: segment.hours,
                                }}
                              />
                            ))}
                          </span>
                        )}
                        {activeDay === index && (
                          <span className="ad-tooltip" role="tooltip">
                            <span className="ad-tooltip-head">
                              <span>
                                {day.label} {day.dateLabel}
                              </span>
                              <span className="ad-tooltip-total ad-num">
                                {formatHours(day.total)}h
                              </span>
                            </span>
                            {day.segments.length > 0 ? (
                              <span className="ad-tooltip-list">
                                {day.segments.map((segment) => (
                                  <span
                                    key={segment.site}
                                    className="ad-tooltip-item"
                                  >
                                    <span
                                      className="ad-tooltip-dot"
                                      style={{
                                        backgroundColor: segment.color,
                                      }}
                                      aria-hidden="true"
                                    />
                                    <span className="ad-tooltip-name">
                                      {segment.site}
                                    </span>
                                    <span className="ad-tooltip-hours ad-num">
                                      {formatHours(segment.hours)}h
                                    </span>
                                  </span>
                                ))}
                              </span>
                            ) : (
                              <span className="ad-tooltip-empty">
                                No hours logged.
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                      <span
                        className={`ad-day-label${
                          day.isToday ? " ad-day-label-today" : ""
                        }`}
                      >
                        {day.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="ad-card">
          <div className="ad-card-head">
            <div className="ad-card-heading">
              <h2 className="ad-card-title">Weekly hours</h2>
              <p className="ad-card-subtitle">
                Monday through today, active time included
              </p>
            </div>
          </div>

          <div className="ad-week-headline">
            <span className="ad-week-total ad-num">
              {formatHours(metrics.weekHours)}h
            </span>
            <span className="ad-week-sub">
              this week, {metrics.weeklyByEmployee.length} crew
            </span>
          </div>

          {metrics.weeklyByEmployee.length === 0 ? (
            <p className="ad-week-empty">No hours logged this week.</p>
          ) : filteredWeekly.length === 0 ? (
            <p className="ad-week-empty">No crew match your search.</p>
          ) : (
            <div className="ad-week-list">
              {visibleWeekly.map((row, index) => {
                const over = row.hours > 40;
                const palette = over
                  ? OVER_COLOR
                  : WEEK_COLORS[index % WEEK_COLORS.length];
                const width =
                  weeklyMax > 0 ? (row.hours / weeklyMax) * 100 : 0;
                const fillStyle = {
                  width: `${Math.max(4, width)}%`,
                  "--ad-bar-color": palette.fill,
                  "--ad-bar-cap": palette.cap,
                } as CSSProperties;
                return (
                  <div key={row.name} className="ad-week-row">
                    <div className="ad-week-top">
                      <span className="ad-week-name">{row.name}</span>
                      {over && (
                        <span className="ad-over-note">Over 40h</span>
                      )}
                      <span className="ad-week-hours ad-num">
                        {formatHours(row.hours)}h
                      </span>
                    </div>
                    <div className="ad-week-track" aria-hidden="true">
                      <div className="ad-week-fill" style={fillStyle}>
                        <span className="ad-week-cap" />
                      </div>
                    </div>
                  </div>
                );
              })}
              {hiddenWeeklyCount > 0 && (
                <p className="ad-week-more">+{hiddenWeeklyCount} more</p>
              )}
            </div>
          )}

          <div
            className={`ad-callout${
              onSiteCount > 0 ? " ad-callout-active" : " ad-callout-idle"
            }`}
          >
            <span className="ad-callout-icon" aria-hidden="true">
              {onSiteCount > 0 ? <MapPin /> : <Users />}
            </span>
            <div className="ad-callout-body">
              {onSiteCount > 0 ? (
                <>
                  <p className="ad-callout-title">
                    {onSiteCount} crew on site now
                  </p>
                  <p className="ad-callout-sub">
                    {metrics.onSiteSites
                      .map((item) => `${item.site} (${item.count})`)
                      .join(", ")}
                  </p>
                </>
              ) : (
                <p className="ad-callout-title">
                  No one on site right now
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      <section className="ad-card">
        <div className="ad-card-head ad-activity-head">
          <div className="ad-card-heading">
            <h2 className="ad-card-title">Recent activity</h2>
            <p className="ad-card-subtitle">
              Latest punches across all job sites
            </p>
          </div>
          <div className="ad-activity-actions">
            <div className="ad-seg" role="group" aria-label="Filter activity">
              {ACTIVITY_FILTERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`ad-seg-btn${
                    activityFilter === option.value
                      ? " ad-seg-btn-active"
                      : ""
                  }`}
                  aria-pressed={activityFilter === option.value}
                  onClick={() => setActivityFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="ad-btn"
              onClick={() => onViewAll?.()}
            >
              View all
            </button>
          </div>
        </div>

        {visibleActivity.length === 0 ? (
          <div className="ad-empty">
            <span className="ad-empty-icon" aria-hidden="true">
              <Clock />
            </span>
            <p className="ad-empty-title">
              {metrics.activityAll.length === 0
                ? "No recent activity yet"
                : "No matching activity"}
            </p>
            <p className="ad-empty-sub">
              {metrics.activityAll.length === 0
                ? "Clock ins and outs will show up here."
                : "Try another filter or clear the search."}
            </p>
          </div>
        ) : (
          <div
            className="ad-activity-table"
            role="table"
            aria-label="Recent activity"
          >
            <div className="ad-activity-head-row" role="row">
              <span role="columnheader">Employee</span>
              <span role="columnheader">Duration</span>
              <span role="columnheader">Job site</span>
              <span role="columnheader">Status</span>
              <span role="columnheader" className="ad-align-right">
                When
              </span>
            </div>
            <div role="rowgroup">
              {visibleActivity.map((row) => {
                const tone = avatarTone(row.employee);
                return (
                  <div key={row.key} className="ad-activity-row" role="row">
                    <div className="ad-act-employee" role="cell">
                      <span
                        className="ad-avatar"
                        style={{
                          backgroundColor: tone.bg,
                          color: tone.fg,
                        }}
                        aria-hidden="true"
                      >
                        {initials(row.employee)}
                      </span>
                      <span className="ad-act-name">{row.employee}</span>
                    </div>
                    <div className="ad-act-duration ad-num" role="cell">
                      {activityDuration(row, now)}
                    </div>
                    <div className="ad-act-site" role="cell">
                      <MapPin aria-hidden="true" />
                      <span className="ad-act-site-name">{row.site}</span>
                    </div>
                    <div className="ad-act-status" role="cell">
                      <span
                        className={`ad-status-pill ${statusClass(
                          row.status
                        )}`}
                      >
                        <span
                          className="ad-status-dot"
                          aria-hidden="true"
                        />
                        {row.status}
                      </span>
                    </div>
                    <div className="ad-act-time ad-num" role="cell">
                      {formatTimestamp(row.at)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
