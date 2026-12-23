"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  CalendarRange,
  Camera,
  ChevronRight,
  ClipboardCheck,
  Clock,
  History,
  ShieldCheck,
  Timer,
  User,
  Users,
} from "lucide-react";
import "./profile-page.css";

type Entry = {
  id: string;
  employee: string;
  site: string | null;
  clockIn: string;
  clockOut: string | null;
  hours: number | null;
  status: string;
};

type Props = {
  employee: { name: string } | null;
  active: Entry[];
  history: Entry[];
  periods: { label: string; hours: number }[];
  signInSlot: ReactNode;
  onNavigate: (target: "clock" | "photos" | "eod") => void;
  onSwitchEmployee: () => void;
  onManager: () => void;
};

// Scroll distance over which the header collapses into the sticky bar.
const COLLAPSE = 130;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const time = (v: string) =>
  new Date(v).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const day = (v: string) =>
  new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function elapsed(from: string, now: number) {
  const mins = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}

function Row({
  icon,
  label,
  meta,
  onClick,
  expanded,
}: {
  icon: ReactNode;
  label: string;
  meta?: string;
  onClick?: () => void;
  expanded?: boolean;
}) {
  const body = (
    <>
      <span className="pf-tile">{icon}</span>
      <span className="pf-label">{label}</span>
      {meta && <span className="pf-meta">{meta}</span>}
      {onClick && (
        <ChevronRight size={16} aria-hidden="true" className={expanded ? "pf-chev is-open" : "pf-chev"} />
      )}
    </>
  );
  return onClick ? (
    <button type="button" className="pf-row" onClick={onClick} aria-expanded={expanded}>
      {body}
    </button>
  ) : (
    <div className="pf-row">{body}</div>
  );
}

export function ProfilePage({
  employee,
  active,
  history,
  periods,
  signInSlot,
  onNavigate,
  onSwitchEmployee,
  onManager,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const avatar = useRef<HTMLButtonElement>(null);
  const name = useRef<HTMLHeadingElement>(null);
  const nameText = useRef<HTMLSpanElement>(null);
  const sub = useRef<HTMLParagraphElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const shift = useRef<HTMLDivElement>(null);
  const expandedRef = useRef(false);
  const animTimer = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState<"periods" | "recent" | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  // All scroll driven values are written straight to the DOM, never to state.
  const applyScroll = useCallback(() => {
    const y = Math.max(0, window.scrollY);
    const n = name.current;
    const a = avatar.current;
    const s = sub.current;
    const b = bar.current;
    if (!n || !a || !s || !b || !nameText.current) return;
    if (expandedRef.current) return;
    if (y === 0) {
      for (const el of [n, a, s, b]) el.removeAttribute("style");
      return;
    }
    const p = clamp(y / COLLAPSE);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const target = b.offsetHeight - 32;
    // The name sits inside the shift wrapper, so add the wrapper offset.
    const distance = (shift.current?.offsetTop ?? 0) + n.offsetTop + n.offsetHeight / 2 - target;
    const shiftY = y - distance * p;
    const room = b.offsetWidth - 220;
    const end = Math.min(0.64, room / Math.max(1, nameText.current.offsetWidth));
    n.style.transform = `translate3d(0, ${shiftY}px, 0) scale(${1 - (1 - end) * p})`;
    a.style.opacity = String(1 - clamp(p / 0.9));
    a.style.pointerEvents = p > 0.6 ? "none" : "";
    if (!reduced) {
      const travel = a.offsetTop + a.offsetHeight / 2 - 20;
      a.style.transform = `translate3d(0, ${Math.min(y, COLLAPSE) - travel * p}px, 0) scale(${1 - 0.7 * p})`;
      a.style.filter = `blur(${10 * p}px)`;
    }
    s.style.opacity = String(1 - clamp(p / 0.45));
    b.style.opacity = String(clamp((p - 0.55) / 0.4));
  }, []);

  const setExpanded = useCallback(
    (next: boolean) => {
      const el = root.current;
      if (!el) return;
      for (const node of [hero.current, shift.current, avatar.current, name.current, sub.current, bar.current]) {
        node?.removeAttribute("style");
      }
      expandedRef.current = next;
      el.classList.add("is-anim");
      el.classList.toggle("is-expanded", next);
      window.clearTimeout(animTimer.current);
      animTimer.current = window.setTimeout(() => el.classList.remove("is-anim"), 360);
      if (!next) applyScroll();
    },
    [applyScroll]
  );

  useEffect(() => {
    let frame = 0;
    let lastScroll = 0;
    let wheel = 0;
    let wheelTimer = 0;
    let startY: number | null = null;
    let delta = 0;

    const onScroll = () => {
      lastScroll = performance.now();
      if (expandedRef.current && window.scrollY > 6) setExpanded(false);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(applyScroll);
    };
    const onWheel = (e: WheelEvent) => {
      if (expandedRef.current) {
        if (e.deltaY > 12) setExpanded(false);
        return;
      }
      if (window.scrollY > 0 || e.deltaY >= 0 || performance.now() - lastScroll < 250) {
        wheel = 0;
        return;
      }
      wheel -= e.deltaY;
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => (wheel = 0), 250);
      if (wheel > 80) {
        wheel = 0;
        setExpanded(true);
      }
    };
    const onStart = (e: TouchEvent) => {
      startY = window.scrollY <= 0 ? e.touches[0].clientY : null;
      delta = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      delta = e.touches[0].clientY - startY;
      if (expandedRef.current || delta <= 0 || !shift.current || !hero.current) return;
      shift.current.style.transform = `translate3d(0, ${Math.min(delta * 0.45, 90)}px, 0)`;
      hero.current.style.opacity = String(clamp(delta / 140));
    };
    const onEnd = () => {
      if (startY === null) return;
      startY = null;
      if (expandedRef.current) {
        if (delta < -30) setExpanded(false);
      } else if (delta > 0) {
        setExpanded(delta > 70);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    applyScroll();
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(wheelTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [applyScroll, setExpanded]);

  const shiftNow = employee ? active.find((e) => e.employee === employee.name) : undefined;
  const recent = employee
    ? [...active, ...history]
        .filter((e) => e.employee === employee.name)
        .sort((a, b) => new Date(b.clockIn).getTime() - new Date(a.clockIn).getTime())
        .slice(0, 5)
    : [];
  const last = periods[0];
  const subtitle = !employee
    ? "Sign in to see your shifts"
    : shiftNow
      ? `On site at ${shiftNow.site || "Unassigned"}, ${elapsed(shiftNow.clockIn, now)}`
      : last
        ? `Off shift, last pay period ${last.hours.toFixed(1)}h`
        : "Off shift";

  const onAvatar = () => {
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
    setExpanded(!expandedRef.current);
  };

  return (
    <div className="pf-root" ref={root}>
      <div className="pf-bar" ref={bar} aria-hidden="true" />
      <div className="pf-top">
        <button
          type="button"
          className="pf-glass pf-round"
          aria-label={employee ? "Switch employee" : "Back to clock"}
          onClick={employee ? onSwitchEmployee : () => onNavigate("clock")}
        >
          <ArrowLeftRight size={18} aria-hidden="true" />
        </button>
        <button type="button" className="pf-glass pf-pill" onClick={onManager}>
          Manager
        </button>
      </div>

      <div className="pf-hero" ref={hero} aria-hidden="true">
        <div className="pf-hero-art">
          {employee ? <span>{initials(employee.name)}</span> : <User size={150} strokeWidth={1.4} />}
        </div>
      </div>

      <div className="pf-column">
        <button type="button" className="pf-avatar" ref={avatar} onClick={onAvatar} aria-label="Expand profile picture">
          {employee ? initials(employee.name) : <User size={42} aria-hidden="true" />}
        </button>

        <div className="pf-shift" ref={shift}>
          <h1 className="pf-name" ref={name}>
            <span ref={nameText}>{employee ? employee.name : "Your Profile"}</span>
          </h1>
          <p className="pf-sub" ref={sub}>{subtitle}</p>

          {!employee && <div className="pf-signin">{signInSlot}</div>}

          {employee && (
            <>
              <section className="pf-group" aria-label="Shift and hours">
                <Row
                  icon={<Timer size={18} aria-hidden="true" />}
                  label="Current Shift"
                  meta={shiftNow ? elapsed(shiftNow.clockIn, now) : "Off shift"}
                />
                <Row
                  icon={<CalendarRange size={18} aria-hidden="true" />}
                  label="Pay Periods"
                  meta={last ? `${last.hours.toFixed(1)}h` : "None closed"}
                  expanded={open === "periods"}
                  onClick={() => setOpen(open === "periods" ? null : "periods")}
                />
                {open === "periods" && (
                  <ul className="pf-sublist">
                    {periods.length === 0 && <li>No completed pay periods yet.</li>}
                    {periods.slice(0, 5).map((p) => (
                      <li key={p.label}>
                        <span>{p.label}</span>
                        <b>{p.hours.toFixed(2)}h</b>
                      </li>
                    ))}
                  </ul>
                )}
                <Row
                  icon={<History size={18} aria-hidden="true" />}
                  label="Recent Activity"
                  meta={recent[0] ? day(recent[0].clockIn) : "No punches"}
                  expanded={open === "recent"}
                  onClick={() => setOpen(open === "recent" ? null : "recent")}
                />
                {open === "recent" && (
                  <ul className="pf-sublist">
                    {recent.length === 0 && <li>No punches yet.</li>}
                    {recent.map((e) => (
                      <li key={e.id}>
                        <span>
                          {day(e.clockIn)}, {e.site || "Unassigned"}
                          <small>
                            {time(e.clockIn)} to {e.clockOut ? time(e.clockOut) : "now"}
                          </small>
                        </span>
                        <b>{e.clockOut ? `${Number(e.hours || 0).toFixed(2)}h` : "On site"}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="pf-group" aria-label="Quick actions">
                <Row icon={<Clock size={18} aria-hidden="true" />} label="Clock In / Out" onClick={() => onNavigate("clock")} />
                <Row icon={<Camera size={18} aria-hidden="true" />} label="Job Site Photos" onClick={() => onNavigate("photos")} />
                <Row icon={<ClipboardCheck size={18} aria-hidden="true" />} label="End of Day" onClick={() => onNavigate("eod")} />
              </section>
            </>
          )}

          <section className="pf-group" aria-label="Workspace">
            {employee && <Row icon={<Users size={18} aria-hidden="true" />} label="Switch Employee" onClick={onSwitchEmployee} />}
            <Row icon={<ShieldCheck size={18} aria-hidden="true" />} label="Manager Mode" onClick={onManager} />
          </section>
        </div>
      </div>
    </div>
  );
}
