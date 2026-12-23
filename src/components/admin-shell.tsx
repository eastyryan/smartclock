"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  ChevronRight,
  ClipboardCheck,
  LayoutDashboard,
  MapPin,
  Menu,
  Search,
  Smartphone,
  Users,
  X,
} from "lucide-react";
import "./admin-shell.css";

// Indexes match the manager tab order used by the page component.
const GROUPS = [
  {
    title: "Operations",
    items: [
      { page: 0, label: "Dashboard", icon: LayoutDashboard },
      { page: 1, label: "Active Board", icon: Activity },
      { page: 5, label: "End of Day", icon: ClipboardCheck },
    ],
  },
  {
    title: "Crew & Sites",
    items: [
      { page: 3, label: "Crew", icon: Users },
      { page: 4, label: "Job Sites", icon: MapPin },
    ],
  },
  {
    title: "Payroll",
    items: [{ page: 2, label: "Pay Period", icon: CalendarRange }],
  },
];

const SEARCH_PAGES: Record<number, string> = {
  0: "Search",
  3: "Search crew",
  4: "Search job sites",
};

export function AdminShell({
  page,
  onPage,
  onExit,
  search,
  onSearch,
  children,
}: {
  page: number;
  onPage: (page: number) => void;
  onExit: () => void;
  search: string;
  onSearch: (value: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const group = GROUPS.find((g) => g.items.some((i) => i.page === page)) ?? GROUPS[0];
  const item = group.items.find((i) => i.page === page) ?? group.items[0];

  const go = (next: number) => {
    onPage(next);
    setOpen(false);
    window.scrollTo(0, 0);
  };

  return (
    <div className="as-root">
      <div className={open ? "as-scrim is-open" : "as-scrim"} onClick={() => setOpen(false)} />
      <aside className={open ? "as-side is-open" : "as-side"}>
        <div className="as-brand">
          <img src="/logo.png" alt="" />
          <div>
            <strong>Dean Ryans</strong>
            <span>Crew Time Clock</span>
          </div>
          <button type="button" className="as-icon-btn as-close" aria-label="Close menu" onClick={() => setOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Manager sections" className="as-nav">
          {GROUPS.map((g) => (
            <div key={g.title} className="as-group">
              <p>{g.title}</p>
              {g.items.map((i) => (
                <button
                  key={i.page}
                  type="button"
                  className={i.page === page ? "as-link is-active" : "as-link"}
                  aria-current={i.page === page ? "page" : undefined}
                  onClick={() => go(i.page)}
                >
                  <i.icon size={17} aria-hidden="true" />
                  {i.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button type="button" className="as-link as-utility" onClick={onExit}>
          <Smartphone size={17} aria-hidden="true" />
          Employee View
        </button>
      </aside>

      <div className="as-main">
        <div className="as-top">
          <button type="button" className="as-icon-btn as-menu" aria-label="Open menu" onClick={() => setOpen(true)}>
            <Menu size={18} aria-hidden="true" />
          </button>
          <div className="as-crumbs">
            <span className="as-crumb-root">Dean Ryans</span>
            <ChevronRight size={13} aria-hidden="true" className="as-crumb-root" />
            <span className="as-crumb-mid">{group.title}</span>
            <ChevronRight size={13} aria-hidden="true" className="as-crumb-mid" />
            <b>{item.label}</b>
          </div>
          {SEARCH_PAGES[page] && (
            <label className="as-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={search}
                placeholder={SEARCH_PAGES[page]}
                aria-label={SEARCH_PAGES[page]}
                onChange={(e) => onSearch(e.target.value)}
              />
            </label>
          )}
        </div>
        <div className="as-panel">
          {page === 0 && (
            <div className="as-head">
              <div>
                <h1>Dashboard</h1>
                <p>Attendance, hours and job sites across your crew.</p>
              </div>
              <div className="as-actions">
                <button type="button" className="as-pill" onClick={() => go(2)}>
                  Payroll Export
                </button>
                <button type="button" className="as-pill is-dark" onClick={onExit}>
                  Exit Manager
                </button>
              </div>
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
