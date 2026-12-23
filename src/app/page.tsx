"use client";
import ExcelJS from 'exceljs';
import { useState, useEffect, useCallback, useRef, createContext, useContext } from "react";
import { api, getFix } from '@/lib/api';
import { AlertTriangle, Camera, Check, Clock, Coffee, Delete, Image as ImageIcon, Lock, MapPin, Pencil, Truck, User, Wrench, X } from 'lucide-react';
import AdminDashboard from '@/components/admin-dashboard';
import { AdminShell } from '@/components/admin-shell';
import { BottomNav } from '@/components/bottom-nav';
import { ProfilePage } from '@/components/profile-page';

/**
 * The employee roster and PINs used to live here as module constants - in a
 * "use client" file, so all 23 names, all 23 PINs, and the manager PIN shipped
 * to every browser and were readable via View Source.
 *
 * Names now come from /api/roster at runtime; PINs never leave the server.
 * Adding or removing someone is a database row rather than a code deploy.
 */
const RosterContext = createContext<{ employees: string[]; managers: string[] }>({
  employees: [],
  managers: [],
});
const useRoster = () => useContext(RosterContext);

// Job sites live in the database. The seed for a fresh environment is in
// supabase/seed_job_sites.sql - the client used to insert these itself whenever
// it observed an empty table, which double-seeded if two phones opened at once.

const FENCE_RADIUS = 359;

// Separates the manager's typed reason from the auto-generated change summary in `notes`.
const EDIT_SUMMARY_MARK = "\n↳ ";

const VEHICLES = [
  "GMC Truck (with Dump)",
  "Ramptruck",
  "2019 Cubevan (Orleans Crew)",
  "2020 Cubevan (Craig Henry Crew)",
];

const GAS_LEVELS = ["Empty", "¼", "½", "¾", "Full"];

// End-of-day checklist items. `key` maps to the eod_checklists DB column.
const EOD_TRUCK_ITEMS = [
  { key: "no_trash", label: "No trash in trucks (including work apparel)" },
  { key: "interior_wipe", label: "Truck interiors wiped down (seats, doors, dashboard)" },
  { key: "bed_blown", label: "Truck bed blown out (debris removed inside/bed)" },
];
const EOD_EQUIP_ITEMS = [
  { key: "clean_mower", label: "Clean mower (no grass in bag / blow underneath deck)" },
  { key: "clean_weedwacker", label: "Clean weedwacker" },
  { key: "clean_blower", label: "Clean blower" },
];

function mapRow(row: any) {
  return {
    id: row.id,
    employee: row.employee_name,
    site: row.site_name,
    siteId: row.site_id,
    manager: row.manager_name,
    clockIn: row.clock_in,
    clockOut: row.clock_out,
    hours: row.hours,
    status: row.status,
    lat: row.lat,
    lng: row.lng,
    notes: row.notes,
    clockOutSite: row.clock_out_site_name ?? null,
    clockOutDistanceM: row.clock_out_distance_m ?? null,
    clockOutWithinFence: row.clock_out_within_fence ?? null,
  };
}

/** Job-site label for history cards: clock-in site, and clock-out site + distance when known. */
function siteLabel(h: { site?: string | null; clockOutSite?: string | null; clockOutDistanceM?: number | null; clockOutWithinFence?: boolean | null; clockOut?: string | null }) {
  const clockIn = h.site || "Unknown site";
  if (!h.clockOut) return clockIn;
  if (!h.clockOutSite) return clockIn;

  const dist =
    h.clockOutDistanceM == null
      ? null
      : h.clockOutDistanceM < 1000
        ? `${Math.round(h.clockOutDistanceM)} m`
        : `${(h.clockOutDistanceM / 1000).toFixed(1)} km`;

  if (h.clockOutSite === clockIn) {
    return dist ? `${clockIn} (out ${dist})` : clockIn;
  }
  if (h.clockOutWithinFence === false) {
    return dist ? `In ${clockIn} → out ${dist} from ${h.clockOutSite}` : `In ${clockIn} → away from sites`;
  }
  return dist ? `In ${clockIn} → out ${h.clockOutSite} (${dist})` : `In ${clockIn} → out ${h.clockOutSite}`;
}

function getDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000, p = Math.PI / 180;
  const a = 0.5 - Math.cos((lat2 - lat1) * p) / 2 + Math.cos(lat1 * p) * Math.cos(lat2 * p) * (1 - Math.cos((lon2 - lon1) * p)) / 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function formatTime(d: string) { return new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }); }
function formatDate(d: string) { return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); }
function formatDateFile(d: Date) { return d.toLocaleDateString("en-CA"); }

function calcHours(ci: string, co: string) {
  const diff = (new Date(co).getTime() - new Date(ci).getTime()) / 3600000;
  return Math.round(Math.max(0, diff - 0.5) * 100) / 100;
}

function getPayPeriod(date: Date) {
  const d = new Date(date), day = d.getDate(), m = d.getMonth(), y = d.getFullYear();
  const mName = d.toLocaleString("en-US", { month: "short" });
  if (day <= 15) return { label: mName + " 1-15, " + y, start: new Date(y, m, 1), end: new Date(y, m, 15, 23, 59, 59) };
  const last = new Date(y, m + 1, 0).getDate();
  return { label: mName + " 16-" + last + ", " + y, start: new Date(y, m, 16), end: new Date(y, m, last, 23, 59, 59) };
}
function getCurrentPayPeriod() { return getPayPeriod(new Date()); }

function getRecentPayPeriods(count = 12) {
  const result: Array<{ label: string; start: Date; end: Date }> = [];
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth(), isSecond = now.getDate() > 15;
  for (let i = 0; i < count; i++) {
    const lastDay = new Date(y, m + 1, 0).getDate();
    const mName = new Date(y, m, 1).toLocaleString("en-US", { month: "short" });
    if (isSecond) {
      result.push({ label: mName + " 16-" + lastDay + ", " + y, start: new Date(y, m, 16), end: new Date(y, m, lastDay, 23, 59, 59) });
      isSecond = false;
    } else {
      result.push({ label: mName + " 1-15, " + y, start: new Date(y, m, 1), end: new Date(y, m, 15, 23, 59, 59) });
      if (m === 0) { m = 11; y -= 1; } else { m -= 1; }
      isSecond = true;
    }
  }
  return result;
}

async function compressImage(file: File, maxDim = 1920, quality = 0.85): Promise<File> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(file); return; }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob((blob) => {
        if (!blob) { resolve(file); return; }
        resolve(new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }));
      }, 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

async function uploadToGoogleDrive(files: any[], siteName: string, employeeName: string, opts?: { folderName?: string; filenameBase?: string }) {
  const formData = new FormData();
  formData.append('siteName', siteName);
  formData.append('employeeName', employeeName);
  if (opts?.folderName) formData.append('folderName', opts.folderName);
  if (opts?.filenameBase) formData.append('filenameBase', opts.filenameBase);
  files.forEach((f: any, i: number) => {
    formData.append('files', f.file);
    formData.append('note_' + i, f.note || '');
  });
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    if (!res.ok) {
      let detail = '';
      try { const j = await res.json(); detail = j.error || ''; } catch { detail = await res.text().catch(() => ''); }
      return { error: 'Upload failed (' + res.status + ')' + (detail ? ': ' + detail.slice(0, 200) : '') };
    }
    return await res.json();
  } catch (e: any) {
    return { error: 'Network error: ' + (e?.message || 'unknown') };
  }
}

const S = {
  card: { background: "var(--surface-panel)", borderRadius: 14, border: "1px solid var(--border-subtle)", padding: 20, boxShadow: "0 1px 2px rgba(20,21,24,0.05), 0 1px 1px rgba(20,21,24,0.03)" } as React.CSSProperties,
  input: { width: "100%", minHeight: 48, padding: "12px 14px", background: "var(--surface-panel)", border: "1px solid var(--border-strong)", borderRadius: 10, color: "var(--ink-primary)", fontSize: 16, outline: "none", boxSizing: "border-box" as const, fontFamily: "inherit" },
  label: { display: "block", fontSize: 13, color: "var(--ink-secondary)", marginBottom: 6, fontWeight: 600 } as React.CSSProperties,
};

function Modal({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="dr-modal-backdrop is-open" style={{ zIndex: 999 }} onClick={onClose}>
      <div className="dr-modal-panel is-open" style={{ padding: 24 }} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

function Input({ label, className = "", ...props }: any) {
  return (
    <div style={{ marginBottom: 14 }}>
      {label && <label style={S.label}>{label}</label>}
      <input {...props} className={`dr-input ${className}`.trim()} style={{ ...(props.style || {}) }} />
    </div>
  );
}

function Select({ label, options, placeholder, className = "", ...props }: any) {
  return (
    <div style={{ marginBottom: 14 }}>
      {label && <label style={S.label}>{label}</label>}
      <select {...props} className={`dr-select ${className}`.trim()} style={{ minHeight: 48, fontSize: 16, ...(props.style || {}) }}>
        <option value="">{placeholder || "Select..."}</option>
        {options.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

function Btn({ children, variant = "primary", className = "", ...props }: any) {
  const variantClass: Record<string, string> = {
    primary: "dr-btn-primary",
    success: "dr-btn-success",
    outline: "dr-btn-outline",
    ghost: "dr-btn-ghost",
  };
  return (
    <button {...props} className={`dr-btn ${variantClass[variant] || variantClass.primary} ${className}`.trim()} style={{ opacity: props.disabled ? 0.5 : 1, ...(props.style || {}) }}>
      {children}
    </button>
  );
}

function badgeTone(color?: string) {
  switch (color) {
    case "var(--status-warn)":
      return { bg: "var(--status-warn-bg)", fg: "var(--status-warn)", border: "var(--status-warn-border)" };
    case "var(--status-ok)":
      return { bg: "var(--status-ok-bg)", fg: "var(--status-ok)", border: "var(--status-ok-border)" };
    case "var(--brand-primary)":
      return { bg: "var(--brand-tint)", fg: "var(--brand-primary)", border: "var(--brand-border)" };
    case "#7c3aed":
      return { bg: "#F5F3FF", fg: "#6D28D9", border: "#DDD6FE" };
    case "var(--ink-muted)":
    default:
      return { bg: "var(--surface-subtle)", fg: "var(--ink-muted)", border: "var(--border-subtle)" };
  }
}

function Badge({ children, color = "var(--brand-primary)" }: { children: React.ReactNode; color?: string }) {
  const tone = badgeTone(color);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", padding: "3px 10px", borderRadius: 20, background: tone.bg, color: tone.fg, border: "1px solid " + tone.border, fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" as const, flexShrink: 0 }}>{children}</span>
  );
}

function PinPad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const keys = ["1","2","3","4","5","6","7","8","9","","0","del"];
  const press = (k: string) => {
    if (k === "del") onChange(value.slice(0, -1));
    else if (k && value.length < 4) onChange(value + k);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "center", gap: 10, marginBottom: 18 }}>
        {[0,1,2,3].map(i => (
          <div key={i} className="dr-pin-slot" data-filled={!!value[i]} style={{ fontVariantNumeric: "tabular-nums" }}>
            {value[i] ? "•" : ""}
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, maxWidth: 300, margin: "0 auto" }}>
        {keys.map((k, i) => (
          <button key={i} type="button" className={k === "del" ? "dr-key dr-key-del" : "dr-key"} onClick={() => press(k)} disabled={!k} aria-label={k === "del" ? "Delete last digit" : k || undefined}
            style={{ visibility: k ? "visible" : "hidden" }}>
            {k === "del" ? <Delete size={24} strokeWidth={2} aria-hidden="true" style={{ display: "block" }} /> : k}
          </button>
        ))}
      </div>
    </div>
  );
}

function PinEntry({ title, subtitle, onVerify, employees, type = "employee" }: any) {
  const [sel, setSel] = useState("");
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [shake, setShake] = useState(false);
  const [checking, setChecking] = useState(false);

  const fail = useCallback((message: string) => {
    setErr(message);
    setPin("");
    setShake(true);
    setTimeout(() => setShake(false), 500);
  }, []);

  // Guards against a double submit. Deliberately a ref, not state: as state it
  // would be an effect dependency, and see the note below for why that deadlocks.
  const inFlight = useRef(false);

  // Latest props/state read inside the effect without becoming dependencies.
  const latest = useRef({ sel, type, onVerify });
  latest.current = { sel, type, onVerify };

  /**
   * The PIN is verified by the server now, not by comparing against a constant
   * in this bundle. The route also throttles attempts - the old pad allowed
   * unlimited guesses against a 4-digit space.
   *
   * This effect depends on `pin` ONLY, which matters more than it looks.
   *
   * It previously also depended on `checking` and `onVerify`, and deadlocked on
   * the first attempt: setChecking(true) changed `checking`, which re-ran the
   * effect, whose cleanup set cancelled = true on the original run - so the
   * in-flight request returned early and never cleared the flag. The re-run then
   * bailed on `checking` being true, leaving the pad stuck on "Checking..."
   * forever. `onVerify` did the same thing on the manager screens, where it is
   * an inline arrow with a fresh identity every render.
   *
   * There is no cancellation now. It was cancelling the very request it needed,
   * and a PIN check that survives an unmount is harmless - the worst case is a
   * setState on an unmounted component, which React 18+ ignores.
   */
  useEffect(() => {
    if (pin.length !== 4 || inFlight.current) return;

    inFlight.current = true;
    setChecking(true);

    (async () => {
      const { sel, type, onVerify } = latest.current;
      const res =
        type === "manager"
          ? await api<{ name: string }>('/api/auth/manager', { body: { pin } })
          : await api<{ name: string }>('/api/auth/employee', { body: { name: sel, pin } });

      inFlight.current = false;
      setChecking(false);

      if (!res.ok) { fail(res.error); return; }
      setErr("");
      onVerify(type === "manager" ? true : { name: res.data.name });
    })();
  }, [pin, fail]);

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <div className="dr-card" style={{ maxWidth: 400, width: "100%", padding: "24px 24px 22px" }}>
        <div style={{ textAlign: "left", marginBottom: 18 }}>
          <h2 style={{ color: "var(--ink-primary)", margin: 0, fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>{title}</h2>
          <p style={{ color: "var(--ink-muted)", fontSize: 13, margin: "4px 0 0", lineHeight: 1.4 }}>{subtitle || (type === "manager" ? "Enter manager PIN" : "Select your name, then enter your PIN")}</p>
        </div>
        {type !== "manager" && (
          <Select placeholder="Select Employee" value={sel} onChange={(e: any) => { setSel(e.target.value); setErr(""); setPin(""); }}
            options={(employees as string[]).map((name: string) => ({ value: name, label: name }))} />
        )}
        <div className={shake ? "dr-shake" : undefined}>
          <PinPad value={pin} onChange={(v: string) => {
            if (type !== "manager" && !sel) { setErr("Select your name first"); return; }
            setPin(v); setErr("");
          }} />
        </div>
        {checking && <p style={{ color: "var(--ink-muted)", fontSize: 13, margin: "12px 0 0", fontWeight: 500 }}>Checking...</p>}
        {err && !checking && <p style={{ color: "var(--brand-primary)", fontSize: 13, margin: "12px 0 0", fontWeight: 600 }}>{err}</p>}
      </div>
    </div>
  );
}

function ClockPage({ sites, activeClocks, onClockIn, onClockOut, history, onAuth, initialEmp, onSessionEnd }: any) {
  const { employees: rosterNames, managers: managerNames } = useRoster();
  const [emp, setEmp] = useState<any>(initialEmp ?? null);
  const [site, setSite] = useState("");
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [msg, setMsg] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const activeSites = sites.filter((s: any) => s.active);
  const isClockedIn = emp && activeClocks.find((c: any) => c.employee === emp.name);
  const myHistory = emp ? history.filter((h: any) => h.employee === emp.name).slice().sort((a: any, b: any) => new Date(b.clockIn).getTime() - new Date(a.clockIn).getTime()) : [];

  // Group time cards into pay periods (myHistory is newest-first, so groups come out newest-first too)
  const myPeriods: Array<{ label: string; entries: any[]; hours: number; pending: number }> = [];
  const periodByLabel: Record<string, (typeof myPeriods)[number]> = {};
  myHistory.forEach((h: any) => {
    const label = getPayPeriod(new Date(h.clockIn)).label;
    let g = periodByLabel[label];
    if (!g) { g = { label, entries: [], hours: 0, pending: 0 }; periodByLabel[label] = g; myPeriods.push(g); }
    g.entries.push(h);
    if (h.status !== "rejected") g.hours += Number(h.hours) || 0;
    if (h.status === "pending" || h.status === "edited") g.pending += Number(h.hours) || 0;
  });

  // Totals for the period in progress stay hidden from employees until it closes
  const currentPeriodLabel = getCurrentPayPeriod().label;
  const periodRows = myPeriods.filter((g) => g.label !== currentPeriodLabel);

  const checkGeo = useCallback((siteId: string) => {
    if (!siteId) return;
    const s = sites.find((x: any) => x.id === Number(siteId));
    if (!s) return;
    setGeoStatus("checking");
    if (!navigator.geolocation) { setGeoStatus("unavailable"); return; }
    navigator.geolocation.getCurrentPosition(
      (pos: GeolocationPosition) => { setGeoStatus(getDistance(pos.coords.latitude, pos.coords.longitude, s.lat, s.lng) <= (s.radius || FENCE_RADIUS) ? "verified" : "too_far"); },
      () => setGeoStatus("denied")
    );
  }, [sites]);

  /**
   * Success is only reported when the write actually landed.
   *
   * Previously the confirmation was shown unconditionally after an awaited call
   * that swallowed its own error, so an employee in a low-signal truck saw
   * "clocked in at Navaho", walked away, and no row existed.
   */
  const clockIn = async () => {
    setLoading(true);
    const s = sites.find((x: any) => x.id === Number(site));
    const res = await onClockIn(emp.name, s);

    if (res?.error) {
      setLoading(false);
      setMsg({ type: "error", text: res.error });
      return;
    }
    setMsg({ type: "success", text: emp.name + " clocked in at " + s.name });
    setTimeout(() => { setLoading(false); setEmp(null); onSessionEnd?.(); setSite(""); setGeoStatus(null); setMsg(null); }, 2500);
  };

  const clockOut = async () => {
    setLoading(true);
    // Hours come back from the server, which owns the clock now.
    const res = await onClockOut(emp.name);

    if (res?.error) {
      setLoading(false);
      setMsg({ type: "error", text: res.error });
      return;
    }
    const outSite = res.clockOutSiteName
      ? res.clockOutDistanceM != null
        ? ` at ${res.clockOutSiteName} (${res.clockOutDistanceM < 1000 ? Math.round(res.clockOutDistanceM) + " m" : (res.clockOutDistanceM / 1000).toFixed(1) + " km"})`
        : ` at ${res.clockOutSiteName}`
      : "";
    setMsg({ type: "success", text: emp.name + " clocked out" + outSite + " - " + res.hours + "h (30min lunch deducted)" });
    setTimeout(() => { setLoading(false); setEmp(null); onSessionEnd?.(); setMsg(null); }, 2500);
  };

  // On PIN verification, refetch immediately. The app's first loadData() ran
  // before any session existed (401 -> empty activeClocks/history), and the
  // only other refresh is the 20s poll. Without this an employee who just
  // signed in sees the stale empty snapshot - "Not currently clocked in", no
  // hours, no time cards - until the next poll tick, which reads as lag and
  // hides the Clock Out button they came to use. Mirrors the manager refetch.
  if (!emp) return <PinEntry title="Clock In / Out" subtitle="Verify your identity to start" onVerify={(e: any) => { setEmp(e); onAuth?.(); }} employees={rosterNames} />;

  if (showHistory) {
    const statusColor: any = { pending: "var(--status-warn)", approved: "var(--status-ok)", rejected: "var(--brand-primary)", edited: "#7c3aed" };
    return (
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "center", minHeight: "60vh" }}>
        <div style={{ maxWidth: 540, width: "100%" }}>
          <div style={{ ...S.card, marginBottom: 16, display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 48, height: 48, borderRadius: "50%", background: "var(--brand-primary)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, fontWeight: 700, color: "#fff", flexShrink: 0 }}>{emp.name[0]}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 700, fontSize: 17, overflowWrap: "anywhere" as const }}>{emp.name}</p>
              <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{myHistory.length} time card(s)</p>
            </div>
          </div>
          {myHistory.length === 0 ? (
            <div style={{ ...S.card, textAlign: "center" as const, padding: 40 }}>
              <p style={{ color: "var(--ink-muted)", margin: 0 }}>You don&apos;t have any time cards yet.</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 22 }}>
              {myPeriods.map((g) => {
                const isCurrent = g.label === currentPeriodLabel;
                return (
                <div key={g.label}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, padding: "0 4px 8px", borderBottom: "1px solid var(--border-subtle)", marginBottom: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 800, fontSize: 15 }}>{g.label}</p>
                      <p style={{ color: "var(--ink-muted)", margin: "2px 0 0", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                        {g.entries.length} card(s){!isCurrent && g.pending > 0 ? " · " + g.pending.toFixed(2) + "h awaiting approval" : ""}
                      </p>
                    </div>
                    {isCurrent ? (
                      <p style={{ color: "var(--ink-muted)", margin: 0, fontWeight: 600, fontSize: 12, whiteSpace: "nowrap" as const }}>Total at period close</p>
                    ) : (
                      <p style={{ color: "var(--status-ok)", margin: 0, fontWeight: 800, fontSize: 20, whiteSpace: "nowrap" as const, fontVariantNumeric: "tabular-nums" }}>{g.hours.toFixed(2)}h</p>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column" as const, gap: 10 }}>
              {g.entries.map((h: any) => {
                const sc = statusColor[h.status] || "var(--ink-muted)";
                return (
                  <div key={h.id} style={{ ...S.card, padding: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 700, fontSize: 15 }}>{formatDate(h.clockIn)}</p>
                        <p style={{ color: "var(--ink-muted)", margin: "2px 0 0", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>{formatTime(h.clockIn)} – {h.clockOut ? formatTime(h.clockOut) : "-"}</p>
                      </div>
                      <div style={{ textAlign: "right" as const, flexShrink: 0 }}>
                        <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 800, fontSize: 18, fontVariantNumeric: "tabular-nums" }}>{h.hours}h</p>
                        <Badge color={sc}>{(h.status || "").charAt(0).toUpperCase() + (h.status || "").slice(1)}</Badge>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 14, flexWrap: "wrap" as const }}>
                      <span style={{ fontSize: 12, color: "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0, overflowWrap: "anywhere" as const }}><MapPin size={16} strokeWidth={2} aria-hidden="true" /> {siteLabel(h)}</span>
                      <span style={{ fontSize: 12, color: "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 4, minWidth: 0, overflowWrap: "anywhere" as const }}><User size={16} strokeWidth={2} aria-hidden="true" /> {h.manager || "Unassigned"}</span>
                    </div>
                    {h.notes && (
                      <div style={{ background: "var(--status-warn-bg)", border: "1px solid var(--status-warn-border)", borderRadius: 8, padding: "8px 12px", marginTop: 10, display: "flex", gap: 8, alignItems: "flex-start" }}>
                        <span style={{ fontSize: 14, flexShrink: 0 }}><Pencil size={16} strokeWidth={2} aria-hidden="true" /></span>
                        <p style={{ color: "var(--status-warn)", margin: 0, fontSize: 12, lineHeight: 1.4, whiteSpace: "pre-wrap" as const, minWidth: 0, overflowWrap: "anywhere" as const }}>
                          <strong>Manager note:</strong> {h.notes}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
                  </div>
                </div>
                );
              })}
            </div>
          )}
          <Btn variant="ghost" onClick={() => setShowHistory(false)} style={{ width: "100%", marginTop: 14 }}>Back</Btn>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <div style={{ maxWidth: 480, width: "100%" }}>
        {msg && (
          <div role="status" aria-live="polite" style={{ ...S.card, textAlign: "center" as const, marginBottom: 20, padding: "32px 24px", borderColor: msg.type === "success" ? "var(--status-ok-border)" : "var(--brand-border)", background: msg.type === "success" ? "var(--status-ok-bg)" : "var(--brand-tint)" }}>
            <div style={{ width: 64, height: 64, borderRadius: "50%", margin: "0 auto 16px", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", background: msg.type === "success" ? "var(--status-ok)" : "var(--brand-primary)" }}>
              {msg.type === "success" ? <Check size={32} strokeWidth={2.5} aria-hidden="true" /> : <AlertTriangle size={30} strokeWidth={2.25} aria-hidden="true" />}
            </div>
            <p style={{ color: "var(--ink-primary)", margin: 0, fontSize: 18, fontWeight: 600, lineHeight: 1.4 }}>{msg.text}</p>
            {msg.type === "error" && (
              // Errors do not auto-dismiss: the punch did not save, and the
              // employee needs to see that and deliberately retry.
              <Btn variant="ghost" onClick={() => setMsg(null)} style={{ width: "100%", marginTop: 14 }}>Try again</Btn>
            )}
          </div>
        )}
        {!msg && (
          <>
            <div style={{ ...S.card, marginBottom: 16, display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ width: 48, height: 48, borderRadius: "50%", background: "var(--brand-primary)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, fontWeight: 700, color: "#fff", flexShrink: 0 }}>{emp.name[0]}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 700, fontSize: 17, overflowWrap: "anywhere" as const }}>{emp.name}</p>
                <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 13, overflowWrap: "anywhere" as const }}>{isClockedIn ? "Clocked in at " + isClockedIn.site : "Not currently clocked in"}</p>
              </div>
              <Badge color={isClockedIn ? "var(--status-ok)" : "var(--ink-muted)"}>{isClockedIn ? "ACTIVE" : "IDLE"}</Badge>
            </div>
            <div style={S.card}>
              {isClockedIn ? (
                <div style={{ textAlign: "center" as const, padding: "20px 0" }}>
                  <p style={{ color: "var(--ink-muted)", fontSize: 14, marginBottom: 4 }}>Clocked in since</p>
                  <p style={{ color: "var(--ink-primary)", fontSize: 28, fontWeight: 800, margin: "0 0 4px", fontVariantNumeric: "tabular-nums" }}>{formatTime(isClockedIn.clockIn)}</p>
                  <p style={{ color: "var(--ink-muted)", fontSize: 13, marginBottom: 20, overflowWrap: "anywhere" as const }}>at {isClockedIn.site}</p>
                  <Btn onClick={clockOut} disabled={loading} style={{ width: "100%", minHeight: 60, fontSize: 18 }}>{loading ? "Saving..." : "Clock Out"}</Btn>
                  <p style={{ color: "var(--ink-muted)", fontSize: 12, marginTop: 10 }}>30 minutes will be automatically deducted for lunch</p>
                </div>
              ) : (
                <>
                  <Select label="Job Site" placeholder="Select job site" value={site}
                    onChange={(e: any) => { setSite(e.target.value); checkGeo(e.target.value); }}
                    options={activeSites.map((s: any) => ({ value: s.id, label: s.name }))} />
                  {geoStatus && (
                    <div style={{ padding: 12, borderRadius: 10, marginBottom: 14, background: geoStatus === "verified" ? "var(--status-ok-bg)" : geoStatus === "checking" ? "var(--surface-subtle)" : "var(--brand-tint)", border: "1px solid " + (geoStatus === "verified" ? "var(--status-ok-border)" : geoStatus === "checking" ? "var(--border-subtle)" : "var(--brand-border)") }}>
                      <p style={{ color: geoStatus === "verified" ? "var(--status-ok)" : geoStatus === "checking" ? "var(--ink-muted)" : "var(--brand-primary)", margin: 0, fontSize: 13, fontWeight: 500 }}>
                        {geoStatus === "checking" && "Verifying your location..."}
                        {geoStatus === "verified" && "Location verified - you are within range of the job site"}
                        {geoStatus === "too_far" && "You are too far from this job site"}
                        {geoStatus === "denied" && "Location access denied - please enable GPS"}
                        {geoStatus === "unavailable" && "Geolocation not available"}
                      </p>
                    </div>
                  )}
                  <Btn variant="success" onClick={clockIn} disabled={!site || geoStatus !== "verified" || loading} style={{ width: "100%", minHeight: 60, fontSize: 18 }}>{loading ? "Saving..." : "Clock In"}</Btn>
                </>
              )}
            </div>
            <div style={{ ...S.card, marginTop: 10 }}>
              <p style={{ color: "var(--ink-muted)", margin: "0 0 10px", fontSize: 12, fontWeight: 700, letterSpacing: 1 }}>MY HOURS BY PAY PERIOD</p>
              {periodRows.length === 0 ? (
                <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 13 }}>No completed pay periods yet.</p>
              ) : (
                periodRows.map((g, i) => (
                  <div key={g.label} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, padding: "9px 0", borderTop: i === 0 ? "none" : "1px solid var(--surface-subtle)" }}>
                    <p style={{ color: "var(--ink-primary)", margin: 0, fontSize: 14, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" as const }}>{g.label}</p>
                    <p style={{ color: "var(--ink-secondary)", margin: 0, fontWeight: 800, fontSize: 16, whiteSpace: "nowrap" as const, fontVariantNumeric: "tabular-nums" }}>{g.hours.toFixed(2)}h</p>
                  </div>
                ))
              )}
              <p style={{ color: "var(--ink-muted)", margin: "10px 0 0", fontSize: 12, borderTop: "1px solid var(--surface-subtle)", paddingTop: 10 }}>
                Totals for {currentPeriodLabel} are available once the pay period closes.
              </p>
            </div>
            <Btn variant="outline" onClick={() => setShowHistory(true)} style={{ width: "100%", marginTop: 10 }}>View My Time Cards ({myHistory.length})</Btn>
            <Btn variant="ghost" onClick={() => { setEmp(null); onSessionEnd?.(); setMsg(null); }} style={{ width: "100%", marginTop: 8 }}>Back</Btn>
          </>
        )}
      </div>
    </div>
  );
}

function PhotoPage({ sites }: any) {
  const { employees: rosterNames, managers: managerNames } = useRoster();
  const [emp, setEmp] = useState<any>(null);
  const [site, setSite] = useState("");
  const [photos, setPhotos] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const activeSites = sites.filter((s: any) => s.active);

  const handleFiles = (files: FileList) => {
    const arr = Array.from(files).map((f: File) => ({ name: f.name, url: URL.createObjectURL(f), file: f, note: "" }));
    setPhotos((p: any[]) => [...p, ...arr]);
  };

  const updateNote = (i: number, note: string) => {
    setPhotos((p: any[]) => p.map((x: any, j: number) => j === i ? { ...x, note } : x));
  };

  const upload = async () => {
    const s = sites.find((x: any) => x.id === Number(site));
    setUploading(true);
    try {
      const compressed = await Promise.all(photos.map(async (p: any) => ({ ...p, file: await compressImage(p.file) })));
      const res = await uploadToGoogleDrive(compressed, s.name, emp.name);
      setResult(res);
    } catch (e: any) {
      setResult({ error: e?.message || "Could not process photos" });
    } finally {
      setUploading(false);
    }
  };

  if (!emp) return <PinEntry title="Photo Upload" subtitle="Verify to upload job site photos" onVerify={setEmp} employees={rosterNames} />;

  if (result) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <div style={{ ...S.card, textAlign: "center" as const, maxWidth: 420, width: "100%", padding: 32 }}>
        {result.error ? (
          <>
            <h3 style={{ color: "var(--brand-primary)", margin: "0 0 8px" }}>Upload failed</h3>
            <p style={{ color: "var(--ink-muted)", fontSize: 13, margin: "0 0 20px", wordBreak: "break-word" as const }}>{result.error}</p>
            <Btn onClick={() => setResult(null)}>Try Again</Btn>
          </>
        ) : (
          <>
            <h3 style={{ color: "var(--ink-primary)", margin: "0 0 8px" }}>{result.count} photo(s) uploaded</h3>
            <p style={{ color: "var(--ink-muted)", fontSize: 14, margin: "0 0 4px" }}>Saved to Google Drive:</p>
            <p style={{ color: "var(--ink-secondary)", fontSize: 13, fontFamily: "monospace", background: "var(--surface-subtle)", padding: "8px 12px", borderRadius: 8, margin: "8px 0 20px", overflowWrap: "anywhere" as const }}>{result.folder}/</p>
            <Btn onClick={() => { setEmp(null); setPhotos([]); setResult(null); setSite(""); }}>Done</Btn>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <div style={{ maxWidth: 480, width: "100%" }}>
        <div style={{ ...S.card, marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--brand-primary)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, flexShrink: 0 }}>{emp.name[0]}</div>
          <div style={{ minWidth: 0 }}><p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 600, overflowWrap: "anywhere" as const }}>{emp.name}</p><p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 12 }}>Photo Upload</p></div>
        </div>
        <div style={S.card}>
          <Select label="Job Site" placeholder="Select job site" value={site} onChange={(e: any) => setSite(e.target.value)}
            options={activeSites.map((s: any) => ({ value: s.id, label: s.name }))} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 16 }}>
            <button type="button" onClick={() => cameraRef.current?.click()}
              style={{ padding: "16px 12px", borderRadius: 12, border: "2px dashed var(--border-strong)", background: "var(--surface-subtle)", cursor: "pointer", display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 24 }}><Camera size={16} strokeWidth={2} aria-hidden="true" /></span>
              <span style={{ color: "var(--ink-primary)", fontSize: 13, fontWeight: 600 }}>Take Photo</span>
            </button>
            <button type="button" onClick={() => fileRef.current?.click()}
              style={{ padding: "16px 12px", borderRadius: 12, border: "2px dashed var(--border-strong)", background: "var(--surface-subtle)", cursor: "pointer", display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 24 }}><ImageIcon size={16} strokeWidth={2} aria-hidden="true" /></span>
              <span style={{ color: "var(--ink-primary)", fontSize: 13, fontWeight: 600 }}>Choose from Gallery</span>
            </button>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e: any) => handleFiles(e.target.files)} />
            <input ref={fileRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={(e: any) => handleFiles(e.target.files)} />
          </div>
          <p style={{ color: "var(--ink-muted)", margin: "0 0 12px", fontSize: 12, textAlign: "center" as const }}>All formats accepted (HEIC, JPG, PNG, WebP)</p>
          {photos.length > 0 && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 10, marginBottom: 16 }}>
                {photos.map((p: any, i: number) => (
                  <div key={i} style={{ borderRadius: 10, overflow: "hidden", border: "1px solid var(--border-subtle)", background: "#fff", display: "flex", flexDirection: "column" as const }}>
                    <div style={{ position: "relative", aspectRatio: "1" }}>
                      <img src={p.url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                      <button onClick={() => setPhotos((x: any[]) => x.filter((_: any, j: number) => j !== i))} style={{ position: "absolute", top: 4, right: 4, width: 24, height: 24, borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff", border: "none", cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>X</button>
                    </div>
                    <textarea
                      value={p.note || ""}
                      onChange={(e) => updateNote(i, e.target.value)}
                      placeholder="Add a caption (optional)..."
                      rows={2}
                      style={{ width: "100%", border: "none", borderTop: "1px solid var(--surface-subtle)", padding: "8px 10px", fontSize: 12, color: "var(--ink-primary)", outline: "none", background: "#fff", boxSizing: "border-box" as const, resize: "none" as const, fontFamily: "inherit", minHeight: 44 }}
                    />
                  </div>
                ))}
              </div>
              {site && (
                <div style={{ background: "var(--surface-subtle)", borderRadius: 8, padding: 10, marginBottom: 14, fontSize: 12, color: "var(--ink-muted)", minWidth: 0, overflowWrap: "anywhere" as const }}>
                  Will save to: <strong style={{ color: "var(--ink-secondary)" }}>Dean Ryan App Photos / {sites.find((x: any) => x.id === Number(site))?.name} /</strong><br />
                  Named: <strong style={{ color: "var(--ink-secondary)" }}>{formatDateFile(new Date())}_{emp.name}_photo.jpg</strong>
                </div>
              )}
            </>
          )}
          <Btn onClick={upload} disabled={!site || photos.length === 0 || uploading} style={{ width: "100%" }}>
            {uploading ? "Uploading to Google Drive..." : "Upload " + photos.length + " Photo(s)"}
          </Btn>
        </div>
        <Btn variant="ghost" onClick={() => setEmp(null)} style={{ width: "100%", marginTop: 10 }}>Back</Btn>
      </div>
    </div>
  );
}

function ActiveBoard({ activeClocks, history, managerAuth, setManagerAuth }: any) {
  const { employees: rosterNames, managers: managerNames } = useRoster();
  const [selPeriodIdx, setSelPeriodIdx] = useState(0);

  if (!managerAuth) return <PinEntry title="Active Board" subtitle="Manager access required" type="manager" onVerify={() => setManagerAuth(true)} employees={[]} />;

  const periods = (() => {
    const result: Array<{ label: string; start: Date; end: Date }> = [];
    const now = new Date();
    let y = now.getFullYear(), m = now.getMonth(), isSecond = now.getDate() > 15;
    for (let i = 0; i < 6; i++) {
      const lastDay = new Date(y, m + 1, 0).getDate();
      const mName = new Date(y, m, 1).toLocaleString("en-US", { month: "short" });
      if (isSecond) {
        result.push({ label: mName + " 16–" + lastDay + ", " + y, start: new Date(y, m, 16), end: new Date(y, m, lastDay, 23, 59, 59) });
        isSecond = false;
      } else {
        result.push({ label: mName + " 1–15, " + y, start: new Date(y, m, 1), end: new Date(y, m, 15, 23, 59, 59) });
        if (m === 0) { m = 11; y -= 1; } else { m -= 1; }
        isSecond = true;
      }
    }
    return result;
  })();

  const period = periods[selPeriodIdx] || periods[0];
  const today = new Date().toISOString().split("T")[0];

  const periodEntries = history.filter((h: any) => { const d = new Date(h.clockIn); return d >= period.start && d <= period.end; });
  const shiftsToday = history.filter((h: any) => h.clockIn.startsWith(today)).length + activeClocks.filter((c: any) => c.clockIn.startsWith(today)).length;
  const periodHrs = periodEntries.filter((h: any) => h.status !== "rejected").reduce((s: number, h: any) => s + h.hours, 0);
  const pendingCount = periodEntries.filter((h: any) => h.status === "pending").length;

  const activeMap: Record<string, any> = {};
  activeClocks.forEach((c: any) => { activeMap[c.employee] = c; });

  const recentCards = history.slice(0, 10);
  const DARK_GREEN = "var(--status-ok)";
  const ACCENT = "var(--status-ok)";

  return (
    <div style={{ width: "100%" }}>
      {/* Pay period bar */}
      <div style={{ ...S.card, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" as const, gap: 12, marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-muted)", letterSpacing: 1 }}>PAY PERIOD</span>
          <select className="dr-select" value={selPeriodIdx} onChange={(e) => setSelPeriodIdx(Number(e.target.value))}
            style={{ width: "auto", minWidth: 160 }}>
            {periods.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
          </select>
        </div>
        <div style={{ display: "flex", gap: 20 }}>
          {[
            { val: periodEntries.length, label: "CARDS", color: "var(--ink-primary)" },
            { val: periodHrs.toFixed(1) + "h", label: "HOURS", color: ACCENT },
            { val: pendingCount, label: "PENDING", color: "var(--ink-primary)" },
          ].map((s, i) => (
            <div key={i} style={{ textAlign: "center" as const }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: s.color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{s.val}</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-muted)", letterSpacing: 1 }}>{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Title */}
      <h2 style={{ color: "var(--ink-primary)", margin: "0 0 16px", fontSize: 24, fontWeight: 800 }}>Active Board</h2>

      {/* Stat cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12, marginBottom: 20 }}>
        {[
          { val: activeClocks.length, label: "ON SITE NOW", color: "var(--ink-primary)" },
          { val: shiftsToday, label: "SHIFTS TODAY", color: "var(--ink-primary)" },
          { val: periodHrs.toFixed(1) + "h", label: "PERIOD HRS", color: ACCENT },
        ].map((s, i) => (
          <div key={i} style={{ ...S.card, textAlign: "center" as const, padding: "18px 12px" }}>
            <div style={{ fontSize: 30, fontWeight: 800, color: s.color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{s.val}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-muted)", letterSpacing: 0.8, marginTop: 5, textTransform: "uppercase" as const }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Employee grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10, marginBottom: 28 }}>
        {rosterNames.map((name: string) => {
          const emp = { name };
          const active = activeMap[emp.name];
          return (
            <div key={emp.name} style={{
              background: active ? DARK_GREEN : "#fff",
              borderRadius: 12,
              border: active ? "none" : "1px solid var(--border-subtle)",
              padding: "14px 14px 12px",
              position: "relative" as const,
              boxShadow: active ? "0 2px 8px rgba(26,54,32,0.2)" : "0 1px 3px rgba(0,0,0,0.04)",
              minHeight: 80,
              display: "flex", flexDirection: "column" as const, justifyContent: "space-between",
            }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ color: active ? "#fff" : "var(--ink-primary)", margin: "0 0 2px", fontWeight: 700, fontSize: 13, overflowWrap: "anywhere" as const }}>{emp.name}</p>
                <p style={{ color: active ? "var(--status-ok-border)" : "var(--ink-muted)", margin: 0, fontSize: 12, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {active ? "SINCE " + formatTime(active.clockIn) : "NOT CLOCKED IN"}
                </p>
              </div>
              {active && <p style={{ color: "var(--status-ok-border)", margin: "8px 0 0", fontSize: 12, overflowWrap: "anywhere" as const }}><MapPin size={16} strokeWidth={2} aria-hidden="true" /> {active.site}</p>}
            </div>
          );
        })}
      </div>

      {/* Recent Cards */}
      {recentCards.length > 0 && (
        <>
          <h3 style={{ color: "var(--ink-primary)", margin: "0 0 12px", fontSize: 18, fontWeight: 700 }}>Recent Cards</h3>
          <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
            {recentCards.map((h: any, i: number) => {
              const sc = ({ pending: "var(--status-warn)", approved: "var(--status-ok)", rejected: "var(--brand-primary)", edited: "#7c3aed" } as any)[h.status] || "var(--ink-muted)";
              return (
                <div key={i} style={{ ...S.card, padding: "14px 16px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ color: "var(--ink-primary)", margin: "0 0 3px", fontWeight: 700, fontSize: 15, overflowWrap: "anywhere" as const }}>{h.employee}</p>
                      <p style={{ color: "var(--ink-muted)", margin: "0 0 8px", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>{formatDate(h.clockIn)} · {formatTime(h.clockIn)}–{formatTime(h.clockOut)}</p>
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" as const }}>
                        <span style={{ fontSize: 12, color: "var(--ink-muted)" }}><Clock size={16} strokeWidth={2} aria-hidden="true" /> 30min</span>
                        <span style={{ fontSize: 12, color: h.clockOutWithinFence === false ? "var(--brand-primary)" : "var(--ink-muted)", minWidth: 0, overflowWrap: "anywhere" as const }}><MapPin size={16} strokeWidth={2} aria-hidden="true" /> {siteLabel(h)}</span>
                        <span style={{ fontSize: 12, color: "var(--ink-muted)", minWidth: 0, overflowWrap: "anywhere" as const }}><User size={16} strokeWidth={2} aria-hidden="true" /> {h.manager || "Unassigned"}</span>
                        {h.status === "pending" && <span style={{ fontSize: 12 }}><AlertTriangle size={16} strokeWidth={2} aria-hidden="true" /></span>}
                      </div>
                    </div>
                    <div style={{ textAlign: "right" as const, flexShrink: 0 }}>
                      <p style={{ color: "var(--ink-primary)", margin: "0 0 6px", fontWeight: 800, fontSize: 18, fontVariantNumeric: "tabular-nums" }}>{h.hours}h</p>
                      <Badge color={sc}>{h.status.charAt(0).toUpperCase() + h.status.slice(1)}</Badge>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function PayPeriod({ history, sites, onApprove, onReject, onEditEntry, onCreateEntry, managerAuth, setManagerAuth }: any) {
  const { employees: rosterNames, managers: managerNames } = useRoster();
  // periodIdx: 0..N-1 indexes into `periods` (0 = current pay period). -1 = All Time.
  const [periodIdx, setPeriodIdx] = useState(0);
  const [selEmployee, setSelEmployee] = useState("all");
  const [editing, setEditing] = useState<any>(null);
  const [editErr, setEditErr] = useState("");
  const [creating, setCreating] = useState<any>(null);
  const [overrideMgr, setOverrideMgr] = useState<Record<string, string>>({});

  if (!managerAuth) return <PinEntry title="Pay Period History" subtitle="Manager access required" type="manager" onVerify={() => setManagerAuth(true)} employees={[]} />;

  const currentPP = getCurrentPayPeriod();
  const periods = getRecentPayPeriods(12);
  const selPP = periodIdx === -1 ? null : periods[periodIdx];
  const periodLabel = selPP ? selPP.label : "All Time";
  // Employee list is derived from all history so the dropdown stays stable when the period changes.
  const employeeOptions = Array.from(new Set(history.map((h: any) => h.employee).filter(Boolean))).sort() as string[];
  const filtered = history.filter((h: any) => {
    if (selPP) { const d = new Date(h.clockIn); if (d < selPP.start || d > selPP.end) return false; }
    if (selEmployee !== "all" && h.employee !== selEmployee) return false;
    return true;
  });

  const getManager = (h: any) => overrideMgr[h.id] ?? h.manager;
  const doApprove = async (h: any) => {
    const mgr = getManager(h);
    if (mgr !== h.manager) await onEditEntry(h.id, { manager: mgr });
    await onApprove(h.id);
  };

  const exportExcel = async () => {
    const HEADER_BLUE = "FF5B9BD5";
    const DARK = "FF3A506B";
    const SUBTOTAL_BG = "FFE5E7EB";
    const ALT_BG = "FFF9FAFB";
    const APPROVED_GREEN = "FF15803D";
    const PENDING_AMBER = "FFB45309";
    const REJECTED_RED = "FFB91C1C";
    const BORDER = "FFE5E7EB";

    const grouped: Record<string, any[]> = {};
    filtered.forEach((h: any) => { (grouped[h.employee] ||= []).push(h); });
    const employees = Object.keys(grouped).sort();

    const wb = new ExcelJS.Workbook();
    wb.creator = "Dean Ryans SmartClock";
    wb.created = new Date();

    // ===== Summary sheet =====
    const summary = wb.addWorksheet("Summary");
    summary.columns = [
      { header: "Employee", key: "employee", width: 30 },
      { header: "Shifts", key: "shifts", width: 10 },
      { header: "Total Hours", key: "total", width: 14 },
      { header: "Approved", key: "approved", width: 12 },
      { header: "Pending", key: "pending", width: 12 },
      { header: "Rejected", key: "rejected", width: 12 },
    ];

    // Title row
    summary.spliceRows(1, 0, [
      "Dean Ryans Pay Period - " + periodLabel + (selEmployee !== "all" ? " - " + selEmployee : ""),
    ]);
    summary.mergeCells("A1:F1");
    const title = summary.getCell("A1");
    title.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
    title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK } };
    title.alignment = { horizontal: "center", vertical: "middle" };
    summary.getRow(1).height = 30;

    // Style header row (row 2 after splice)
    const summaryHeader = summary.getRow(2);
    summaryHeader.values = ["Employee", "Shifts", "Total Hours", "Approved", "Pending", "Rejected"];
    summaryHeader.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_BLUE } };
      c.alignment = { horizontal: "center", vertical: "middle" };
    });
    summaryHeader.height = 24;

    let gApproved = 0, gPending = 0, gRejected = 0, gTotal = 0, gShifts = 0;
    employees.forEach((emp, idx) => {
      const entries = grouped[emp];
      const approved = entries.filter((e) => e.status === "approved").reduce((s, e) => s + (Number(e.hours) || 0), 0);
      const pending = entries.filter((e) => e.status === "pending" || e.status === "edited").reduce((s, e) => s + (Number(e.hours) || 0), 0);
      const rejected = entries.filter((e) => e.status === "rejected").reduce((s, e) => s + (Number(e.hours) || 0), 0);
      const total = approved + pending;

      const row = summary.addRow({ employee: emp, shifts: entries.length, total, approved, pending, rejected });
      if (idx % 2 === 1) row.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ALT_BG } }; });
      row.getCell("total").font = { bold: true, color: { argb: APPROVED_GREEN } };
      row.getCell("approved").font = { color: { argb: APPROVED_GREEN } };
      row.getCell("pending").font = { color: { argb: PENDING_AMBER } };
      row.getCell("rejected").font = { color: { argb: REJECTED_RED } };
      row.alignment = { horizontal: "center" };
      row.getCell("employee").alignment = { horizontal: "left" };
      [row.getCell("total"), row.getCell("approved"), row.getCell("pending"), row.getCell("rejected")].forEach((c) => { c.numFmt = "0.00"; });

      gApproved += approved; gPending += pending; gRejected += rejected; gTotal += total; gShifts += entries.length;
    });

    const totalRow = summary.addRow({ employee: "TOTAL", shifts: gShifts, total: gTotal, approved: gApproved, pending: gPending, rejected: gRejected });
    totalRow.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK } };
      c.alignment = { horizontal: "center" };
    });
    totalRow.getCell("employee").alignment = { horizontal: "left" };
    [totalRow.getCell("total"), totalRow.getCell("approved"), totalRow.getCell("pending"), totalRow.getCell("rejected")].forEach((c) => { c.numFmt = "0.00"; });
    totalRow.height = 26;

    summary.eachRow((row) => {
      row.eachCell((c) => {
        c.border = {
          top: { style: "thin", color: { argb: BORDER } },
          left: { style: "thin", color: { argb: BORDER } },
          bottom: { style: "thin", color: { argb: BORDER } },
          right: { style: "thin", color: { argb: BORDER } },
        };
      });
    });

    // ===== Detail sheet =====
    const detail = wb.addWorksheet("Detail");
    detail.columns = [
      { header: "Employee", key: "employee", width: 25 },
      { header: "Date", key: "date", width: 14 },
      { header: "Day", key: "day", width: 10 },
      { header: "Clock In Site", key: "site", width: 18 },
      { header: "Clock Out Site", key: "clockOutSite", width: 18 },
      { header: "Out Distance", key: "clockOutDistance", width: 14 },
      { header: "Manager", key: "manager", width: 18 },
      { header: "Clock In", key: "clockIn", width: 12 },
      { header: "Clock Out", key: "clockOut", width: 12 },
      { header: "Hours", key: "hours", width: 10 },
      { header: "Status", key: "status", width: 12 },
      { header: "Notes", key: "notes", width: 30 },
    ];

    const detailHeader = detail.getRow(1);
    detailHeader.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_BLUE } };
      c.alignment = { horizontal: "center", vertical: "middle" };
    });
    detailHeader.height = 24;

    let detailGrand = 0;
    employees.forEach((emp) => {
      const entries = grouped[emp].slice().sort((a, b) => new Date(a.clockIn).getTime() - new Date(b.clockIn).getTime());
      let empTotal = 0;
      entries.forEach((h, i) => {
        const row = detail.addRow({
          employee: h.employee,
          date: formatDate(h.clockIn),
          day: new Date(h.clockIn).toLocaleDateString("en-US", { weekday: "short" }),
          site: h.site,
          clockOutSite: h.clockOutSite || "",
          clockOutDistance:
            h.clockOutDistanceM == null
              ? ""
              : h.clockOutDistanceM < 1000
                ? `${Math.round(h.clockOutDistanceM)} m`
                : `${(h.clockOutDistanceM / 1000).toFixed(1)} km`,
          manager: h.manager,
          clockIn: formatTime(h.clockIn),
          clockOut: h.clockOut ? formatTime(h.clockOut) : "",
          hours: Number(h.hours) || 0,
          status: (h.status || "").charAt(0).toUpperCase() + (h.status || "").slice(1),
          notes: h.notes || "",
        });
        if (i % 2 === 1) row.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ALT_BG } }; });
        row.getCell("hours").numFmt = "0.00";
        const sc = h.status === "approved" ? APPROVED_GREEN : h.status === "rejected" ? REJECTED_RED : h.status === "edited" ? "FF7C3AED" : PENDING_AMBER;
        row.getCell("status").font = { bold: true, color: { argb: sc } };
        if (h.status !== "rejected") empTotal += Number(h.hours) || 0;
      });

      const subtotal = detail.addRow({
        employee: "", date: "", day: "", site: "", manager: "", clockIn: "",
        clockOut: emp + " Subtotal",
        hours: empTotal,
        status: "", notes: "",
      });
      subtotal.eachCell((c) => {
        c.font = { bold: true, color: { argb: DARK } };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SUBTOTAL_BG } };
      });
      subtotal.getCell("clockOut").alignment = { horizontal: "right" };
      subtotal.getCell("hours").numFmt = "0.00";
      detailGrand += empTotal;

      detail.addRow({}); // spacer
    });

    const detailTotal = detail.addRow({
      clockOut: "GRAND TOTAL",
      hours: detailGrand,
    });
    detailTotal.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK } };
    });
    detailTotal.getCell("clockOut").alignment = { horizontal: "right" };
    detailTotal.getCell("hours").numFmt = "0.00";
    detailTotal.height = 26;

    detail.eachRow((row) => {
      row.eachCell((c) => {
        c.border = {
          top: { style: "thin", color: { argb: BORDER } },
          left: { style: "thin", color: { argb: BORDER } },
          bottom: { style: "thin", color: { argb: BORDER } },
          right: { style: "thin", color: { argb: BORDER } },
        };
      });
    });

    const empSuffix = selEmployee !== "all" ? "_" + selEmployee.replace(/[^\w]+/g, "_") : "";
    const filename = "payperiod_" + (selPP ? selPP.label.replace(/[^\w]+/g, "_") : "all") + empSuffix + ".xlsx";
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  };

  const openEdit = (h: any) => {
    const ci = new Date(h.clockIn);
    const co = new Date(h.clockOut);
    const pad = (n: number) => String(n).padStart(2, '0');
    setEditErr("");
    setEditing({
      id: h.id,
      date: ci.getFullYear() + '-' + pad(ci.getMonth() + 1) + '-' + pad(ci.getDate()),
      ci: pad(ci.getHours()) + ':' + pad(ci.getMinutes()),
      co: pad(co.getHours()) + ':' + pad(co.getMinutes()),
      siteId: h.siteId,
      siteName: h.site,
      manager: h.manager,
      // Show only the manager's reason in the box; the auto change-summary is regenerated on save.
      notes: (h.notes || '').split(EDIT_SUMMARY_MARK)[0],
      employee: h.employee,
      // Originals captured so we can describe exactly what changed.
      origClockIn: h.clockIn,
      origClockOut: h.clockOut,
      origHours: h.hours,
      origSite: h.site,
      origManager: h.manager,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    const reason = (editing.notes || '').trim();
    if (!reason) { setEditErr("Please enter a reason for this edit so the employee knows why."); return; }

    const newCi = new Date(editing.date + 'T' + editing.ci + ':00').toISOString();
    const newCo = new Date(editing.date + 'T' + editing.co + ':00').toISOString();
    const newHours = calcHours(newCi, newCo);
    const site = sites.find((s: any) => s.id === Number(editing.siteId));
    const newSiteName = site ? site.name : editing.siteName;

    // Describe exactly what changed vs. the values before the edit.
    const changes: string[] = [];
    if (Number(editing.origHours) !== newHours) changes.push(`${Number(editing.origHours).toFixed(2)}h → ${newHours.toFixed(2)}h`);
    if (editing.origClockIn !== newCi) changes.push(`in ${formatTime(editing.origClockIn)} → ${formatTime(newCi)}`);
    if (editing.origClockOut !== newCo) changes.push(`out ${formatTime(editing.origClockOut)} → ${formatTime(newCo)}`);
    if (editing.origSite !== newSiteName) changes.push(`site ${editing.origSite} → ${newSiteName}`);
    if (editing.origManager !== editing.manager) changes.push(`mgr ${editing.origManager} → ${editing.manager}`);

    const summary = changes.length ? `Edited by ${editing.manager} on ${formatDate(newCi)}: ${changes.join(', ')}` : '';
    const composedNotes = summary ? `${reason}${EDIT_SUMMARY_MARK}${summary}` : reason;

    await onEditEntry(editing.id, {
      clockIn: newCi,
      clockOut: newCo,
      hours: newHours,
      site: newSiteName,
      siteId: Number(editing.siteId),
      manager: editing.manager,
      notes: composedNotes,
    });
    setEditing(null);
    setEditErr("");
  };

  const openCreate = () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    setCreating({
      employee: '',
      date: now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()),
      ci: '08:00',
      co: '16:00',
      siteId: '',
      manager: '',
      notes: '',
    });
  };

  const saveCreate = async () => {
    if (!creating) return;
    if (!creating.employee || !creating.siteId || !creating.manager) return;
    const newCi = new Date(creating.date + 'T' + creating.ci + ':00').toISOString();
    const newCo = new Date(creating.date + 'T' + creating.co + ':00').toISOString();
    if (new Date(newCo).getTime() <= new Date(newCi).getTime()) return;
    const hours = calcHours(newCi, newCo);
    const site = sites.find((s: any) => s.id === Number(creating.siteId));
    await onCreateEntry({
      employee: creating.employee,
      clockIn: newCi,
      clockOut: newCo,
      hours,
      site: site ? site.name : '',
      siteId: Number(creating.siteId),
      manager: creating.manager,
      notes: creating.notes,
    });
    setCreating(null);
  };

  const liveCreateHours = creating ? (() => {
    try {
      const ci = new Date(creating.date + 'T' + creating.ci + ':00');
      const co = new Date(creating.date + 'T' + creating.co + ':00');
      return calcHours(ci.toISOString(), co.toISOString());
    } catch { return 0; }
  })() : 0;

  const liveHours = editing ? (() => {
    try {
      const ci = new Date(editing.date + 'T' + editing.ci + ':00');
      const co = new Date(editing.date + 'T' + editing.co + ':00');
      return calcHours(ci.toISOString(), co.toISOString());
    } catch { return 0; }
  })() : 0;

  const totalHrs = filtered.filter((h: any) => h.status !== "rejected").reduce((s: number, h: any) => s + h.hours, 0);
  const statusColor: any = { pending: "var(--status-warn)", approved: "var(--status-ok)", rejected: "var(--brand-primary)", edited: "#7c3aed" };

  const siteOptions = (currentSiteId: number, currentSiteName: string) => {
    const opts = sites.filter((s: any) => s.active || s.id === currentSiteId).map((s: any) => ({ value: s.id, label: s.name }));
    if (currentSiteId && !opts.find((o: any) => o.value === currentSiteId)) {
      opts.unshift({ value: currentSiteId, label: currentSiteName });
    }
    return opts;
  };

  return (
    <div style={{ width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24, flexWrap: "wrap" as const, gap: 12 }}>
        <div>
          <h2 style={{ color: "var(--ink-primary)", margin: 0, fontSize: 24, fontWeight: 800 }}>Pay Period History</h2>
          <p style={{ color: "var(--ink-muted)", margin: "4px 0 0", fontSize: 14 }}>Current: <strong style={{ color: "var(--ink-secondary)" }}>{currentPP.label}</strong></p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" as const }}>
          <select className="dr-select" value={periodIdx} onChange={(e) => setPeriodIdx(Number(e.target.value))} style={{ width: "auto", paddingRight: 40 }}>
            {periods.map((p, i) => <option key={i} value={i}>{p.label}{i === 0 ? " (current)" : ""}</option>)}
            <option value={-1}>All Time</option>
          </select>
          <select className="dr-select" value={selEmployee} onChange={(e) => setSelEmployee(e.target.value)} style={{ width: "auto", paddingRight: 40 }}>
            <option value="all">All Employees</option>
            {employeeOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <Btn onClick={openCreate} style={{ padding: "8px 16px", fontSize: 13 }}>+ Create Time Card</Btn>
          <Btn variant="outline" onClick={exportExcel} disabled={filtered.length === 0} style={{ padding: "8px 16px", fontSize: 13 }}>Export Excel</Btn>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginBottom: 20 }}>
        {[
          { label: "Entries", value: filtered.length, color: "var(--ink-secondary)" },
          { label: "Total Hours", value: totalHrs.toFixed(1) + "h", color: "var(--ink-primary)" },
          { label: "Pending", value: filtered.filter((h: any) => h.status === "pending").length, color: "var(--status-warn)" },
          { label: "Approved", value: filtered.filter((h: any) => h.status === "approved").length, color: "var(--status-ok)" },
        ].map((c, i) => (
          <div key={i} style={{ ...S.card, textAlign: "center" as const, padding: 14 }}>
            <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 12, fontWeight: 600, textTransform: "uppercase" as const, letterSpacing: 0.5 }}>{c.label}</p>
            <p style={{ color: c.color, margin: "4px 0 0", fontSize: 24, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{c.value}</p>
          </div>
        ))}
      </div>
      {filtered.length === 0 ? (
        <div style={{ ...S.card, textAlign: "center" as const, padding: 60 }}>
          <h3 style={{ color: "var(--ink-muted)", fontWeight: 500 }}>No entries for this period</h3>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column" as const, gap: 12 }}>
          {filtered.map((h: any, i: number) => {
            const sc = statusColor[h.status] || "var(--ink-muted)";
            const showApprove = h.status !== "approved";
            const showReject = h.status === "pending" || h.status === "edited";
            const fullDate = new Date(h.clockIn).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
            return (
              <div key={h.id || i} style={{ ...S.card, padding: 18 }}>
                {/* Header row: name + hours */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 4 }}>
                  <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 800, fontSize: 18, minWidth: 0, overflowWrap: "anywhere" as const }}>{h.employee}</p>
                  <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 800, fontSize: 20, whiteSpace: "nowrap" as const, fontVariantNumeric: "tabular-nums" }}>{h.hours}h</p>
                </div>
                {/* Date + status */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
                  <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 13 }}>{fullDate}</p>
                  <Badge color={sc}>{h.status.charAt(0).toUpperCase() + h.status.slice(1)}</Badge>
                </div>
                {/* Detail row */}
                <div style={{ display: "flex", gap: 18, flexWrap: "wrap" as const, marginBottom: 16, paddingBottom: 14, borderBottom: "1px solid var(--surface-subtle)" }}>
                  <span style={{ fontSize: 13, color: "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 6, fontVariantNumeric: "tabular-nums" }}>
                    <span style={{ fontSize: 14 }}><Clock size={16} strokeWidth={2} aria-hidden="true" /></span>
                    {formatTime(h.clockIn)} – {formatTime(h.clockOut)}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 14 }}><Coffee size={16} strokeWidth={2} aria-hidden="true" /></span>
                    30min
                  </span>
                  <span style={{ fontSize: 13, color: h.clockOutWithinFence === false ? "var(--brand-primary)" : "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, overflowWrap: "anywhere" as const }}>
                    <span style={{ fontSize: 14 }}><MapPin size={16} strokeWidth={2} aria-hidden="true" /></span>
                    {siteLabel(h)}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--ink-secondary)", display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, overflowWrap: "anywhere" as const }}>
                    <span style={{ fontSize: 14 }}><User size={16} strokeWidth={2} aria-hidden="true" /></span>
                    {h.manager || "Unassigned"}
                  </span>
                </div>
                {h.notes && (
                  <div style={{ background: "var(--status-warn-bg)", border: "1px solid var(--status-warn-border)", borderRadius: 8, padding: "8px 12px", marginBottom: 14, display: "flex", gap: 8, alignItems: "flex-start" }}>
                    <span style={{ fontSize: 14, flexShrink: 0 }}><Pencil size={16} strokeWidth={2} aria-hidden="true" /></span>
                    <p style={{ color: "var(--status-warn)", margin: 0, fontSize: 13, fontWeight: 500, lineHeight: 1.4, whiteSpace: "pre-wrap" as const, minWidth: 0, overflowWrap: "anywhere" as const }}>
                      <strong>Manager note:</strong> {h.notes}
                    </p>
                  </div>
                )}
                {h.status === "edited" && (
                  <p style={{ margin: "0 0 10px", fontSize: 12, fontWeight: 600, color: "#7c3aed" }}>
                    This shift was edited - approve or reject to finalize it.
                  </p>
                )}
                <div style={{ display: "flex", gap: 8, alignItems: "stretch", flexWrap: "wrap" as const }}>
                  {showApprove && (
                    <select
                      className="dr-select"
                      value={getManager(h)}
                      onChange={(e) => setOverrideMgr((p) => ({ ...p, [h.id]: e.target.value }))}
                      style={{ width: "auto", minWidth: 130 }}
                    >
                      <option value="">Select manager…</option>
                      {managerNames.map((m: string) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  )}
                  {showApprove && (
                    <button
                      onClick={() => doApprove(h)}
                      className="dr-btn dr-btn-success"
                      style={{ flex: 1, minWidth: 160 }}
                    >
                      <span style={{ fontSize: 15 }}><Check size={16} strokeWidth={2} aria-hidden="true" /></span> Approve
                    </button>
                  )}
                  {showReject && (
                    <button
                      onClick={() => onReject(h.id)}
                      className="dr-btn dr-btn-outline"
                      style={{ flex: showApprove ? "0 1 auto" : 1, minWidth: 160, color: "var(--brand-primary)", background: "var(--brand-tint)", borderColor: "var(--brand-border)" }}
                    >
                      <span style={{ fontSize: 15 }}><X size={16} strokeWidth={2} aria-hidden="true" /></span> Reject
                    </button>
                  )}
                  <button
                    onClick={() => openEdit(h)}
                    className="dr-btn dr-btn-outline"
                    style={{ flex: !showApprove && !showReject ? 1 : "0 1 auto", minWidth: 120 }}
                  >
                    <span style={{ fontSize: 14 }}><Pencil size={16} strokeWidth={2} aria-hidden="true" /></span> Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Modal */}
      <Modal open={!!editing} onClose={() => { setEditing(null); setEditErr(""); }}>
        {editing && (
          <>
            <h3 style={{ color: "var(--ink-primary)", margin: "0 0 4px", fontSize: 20, fontWeight: 800 }}>Edit Shift</h3>
            <p style={{ color: "var(--ink-muted)", margin: "0 0 20px", fontSize: 13 }}>{editing.employee}</p>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Date</label>
              <input
                type="date"
                value={editing.date}
                onChange={(e) => setEditing((p: any) => ({ ...p, date: e.target.value }))}
                style={S.input}
              />
            </div>

            <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
              <div style={{ flex: 1 }}>
                <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Clock In</label>
                <input
                  type="time"
                  value={editing.ci}
                  onChange={(e) => setEditing((p: any) => ({ ...p, ci: e.target.value }))}
                  style={S.input}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Clock Out</label>
                <input
                  type="time"
                  value={editing.co}
                  onChange={(e) => setEditing((p: any) => ({ ...p, co: e.target.value }))}
                  style={S.input}
                />
              </div>
            </div>

            <div style={{ background: "var(--status-ok-bg)", border: "1px solid var(--status-ok-border)", borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
              <p style={{ margin: 0, color: "var(--status-ok)", fontSize: 13, fontWeight: 700 }}>
                {liveHours}h net <span style={{ fontWeight: 500, color: "var(--status-ok)" }}>/ after 30-min lunch deduction</span>
              </p>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Job Site</label>
              <select
                className="dr-select"
                value={editing.siteId || ""}
                onChange={(e) => setEditing((p: any) => ({ ...p, siteId: Number(e.target.value) }))}
              >
                {siteOptions(editing.siteId, editing.siteName).map((o: any) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Manager</label>
              <select
                className="dr-select"
                value={editing.manager || ""}
                onChange={(e) => setEditing((p: any) => ({ ...p, manager: e.target.value }))}
              >
                <option value="">Select manager…</option>
                {managerNames.map((m: string) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Reason for Edit <span style={{ color: "var(--brand-primary)" }}>*</span></label>
              <textarea
                value={editing.notes}
                onChange={(e) => { setEditing((p: any) => ({ ...p, notes: e.target.value })); if (editErr) setEditErr(""); }}
                placeholder="Why are you editing this shift? The employee will see this."
                rows={3}
                style={{ ...S.input, resize: "vertical" as const, fontFamily: "inherit", borderColor: editErr ? "var(--brand-border)" : (S.input.border as string) }}
              />
              {editErr && <p style={{ color: "var(--brand-primary)", fontSize: 12, margin: "6px 0 0", fontWeight: 500 }}>{editErr}</p>}
            </div>

            <div style={{ background: "var(--status-warn-bg)", border: "1px solid var(--status-warn-border)", borderRadius: 10, padding: "10px 14px", marginBottom: 18 }}>
              <p style={{ margin: 0, color: "var(--status-warn)", fontSize: 12, fontWeight: 600 }}>
                <Pencil size={16} strokeWidth={2} aria-hidden="true" /> Saving marks this shift <strong>Edited</strong> - approve or reject it afterward to finalize. The reason and what changed are shown to the employee.
              </p>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <Btn variant="success" onClick={saveEdit} style={{ flex: 1 }}>Save Changes</Btn>
              <Btn variant="ghost" onClick={() => setEditing(null)} style={{ flex: 1 }}>Cancel</Btn>
            </div>
          </>
        )}
      </Modal>

      {/* Create Time Card Modal */}
      <Modal open={!!creating} onClose={() => setCreating(null)}>
        {creating && (
          <>
            <h3 style={{ color: "var(--ink-primary)", margin: "0 0 4px", fontSize: 20, fontWeight: 800 }}>Create Time Card</h3>
            <p style={{ color: "var(--ink-muted)", margin: "0 0 20px", fontSize: 13 }}>Manually add a shift for an employee - no location check required.</p>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Employee</label>
              <select
                className="dr-select"
                value={creating.employee}
                onChange={(e) => setCreating((p: any) => ({ ...p, employee: e.target.value }))}
              >
                <option value="">Select employee...</option>
                {rosterNames.map((name: string) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Date</label>
              <input
                type="date"
                value={creating.date}
                onChange={(e) => setCreating((p: any) => ({ ...p, date: e.target.value }))}
                style={S.input}
              />
            </div>

            <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
              <div style={{ flex: 1 }}>
                <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Clock In</label>
                <input
                  type="time"
                  value={creating.ci}
                  onChange={(e) => setCreating((p: any) => ({ ...p, ci: e.target.value }))}
                  style={S.input}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Clock Out</label>
                <input
                  type="time"
                  value={creating.co}
                  onChange={(e) => setCreating((p: any) => ({ ...p, co: e.target.value }))}
                  style={S.input}
                />
              </div>
            </div>

            <div style={{ background: "var(--status-ok-bg)", border: "1px solid var(--status-ok-border)", borderRadius: 10, padding: "10px 14px", marginBottom: 14 }}>
              <p style={{ margin: 0, color: "var(--status-ok)", fontSize: 13, fontWeight: 700 }}>
                {liveCreateHours}h net <span style={{ fontWeight: 500, color: "var(--status-ok)" }}>/ after 30-min lunch deduction</span>
              </p>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Job Site</label>
              <select
                className="dr-select"
                value={creating.siteId || ""}
                onChange={(e) => setCreating((p: any) => ({ ...p, siteId: Number(e.target.value) }))}
              >
                <option value="">Select site...</option>
                {sites.filter((s: any) => s.active).map((s: any) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Manager</label>
              <select
                className="dr-select"
                value={creating.manager || ""}
                onChange={(e) => setCreating((p: any) => ({ ...p, manager: e.target.value }))}
              >
                <option value="">Select manager...</option>
                {managerNames.map((m: string) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ ...S.label, textTransform: "uppercase" as const, letterSpacing: 0.5, fontSize: 12 }}>Notes</label>
              <textarea
                value={creating.notes}
                onChange={(e) => setCreating((p: any) => ({ ...p, notes: e.target.value }))}
                placeholder="e.g. Forgot to clock in (optional)..."
                rows={3}
                style={{ ...S.input, resize: "vertical" as const, fontFamily: "inherit" }}
              />
            </div>

            <div style={{ background: "var(--status-warn-bg)", border: "1px solid var(--status-warn-border)", borderRadius: 10, padding: "10px 14px", marginBottom: 18 }}>
              <p style={{ margin: 0, color: "var(--status-warn)", fontSize: 12, fontWeight: 600 }}>
                <Pencil size={16} strokeWidth={2} aria-hidden="true" /> This card will be added as Pending for your review.
              </p>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <Btn
                variant="success"
                onClick={saveCreate}
                disabled={!creating.employee || !creating.siteId || !creating.manager || liveCreateHours <= 0}
                style={{ flex: 1 }}
              >
                Create Card
              </Btn>
              <Btn variant="ghost" onClick={() => setCreating(null)} style={{ flex: 1 }}>Cancel</Btn>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

function JobSites({ sites, onAddSite, onToggleSite, onRemoveSite, managerAuth, setManagerAuth, search = "" }: any) {
  const [showAdd, setShowAdd] = useState(false);
  const [nf, setNf] = useState({ name: "", address: "", lat: "", lng: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [locNote, setLocNote] = useState<{ ok: boolean; text: string } | null>(null);

  if (!managerAuth) return <PinEntry title="Job Sites" subtitle="Manager access required" type="manager" onVerify={() => setManagerAuth(true)} employees={[]} />;

  // Fills the coordinate fields from the phone's GPS - stand mid-site and tap.
  // Same getFix the clock-in flow uses, so permissions behave identically.
  const useMyLocation = async () => {
    setLocBusy(true);
    setLocNote(null);
    const fix = await getFix();
    setLocBusy(false);
    if (!fix) {
      setLocNote({ ok: false, text: "Could not read your location. Allow location access for this site and try again." });
      return;
    }
    setNf((p: any) => ({ ...p, lat: fix.lat.toFixed(6), lng: fix.lng.toFixed(6) }));
    setLocNote({ ok: true, text: `Filled from where you're standing (±${Math.max(1, Math.round(fix.accuracy))} m). Best taken from the middle of the site.` });
  };

  /**
   * These three used to fire and forget, so the modal closed and the card list
   * re-rendered as though the write had landed. A duplicate site name, or a
   * removal the server refuses because time cards reference the site, then
   * looked like a success until the next 20s poll silently undid it.
   */
  const addSite = async () => {
    if (!nf.name || !nf.address || !nf.lat || !nf.lng) return;
    setBusy(true);
    setErr("");
    const res = await onAddSite({
      name: nf.name, address: nf.address,
      lat: parseFloat(nf.lat), lng: parseFloat(nf.lng), active: true,
    });
    setBusy(false);
    if (res?.error) { setErr(res.error); return; }
    setNf({ name: "", address: "", lat: "", lng: "" });
    setLocNote(null);
    setShowAdd(false);
  };

  const toggle = async (id: number) => {
    setErr("");
    const res = await onToggleSite(id);
    if (res?.error) setErr(res.error);
  };

  const remove = async (id: number) => {
    setErr("");
    const res = await onRemoveSite(id);
    // The refusal explains that pausing keeps the history - worth reading, so it
    // does not auto-dismiss.
    if (res?.error) setErr(res.error);
  };

  return (
    <div style={{ width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
        <div>
          <h2 style={{ color: "var(--ink-primary)", margin: 0, fontSize: 24, fontWeight: 800 }}>Job Sites</h2>
          <p style={{ color: "var(--ink-muted)", margin: "4px 0 0", fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{sites.filter((s: any) => s.active).length} active / {sites.length} total</p>
        </div>
        <Btn onClick={() => { setErr(""); setLocNote(null); setShowAdd(true); }}>+ Add Site</Btn>
      </div>
      {err && !showAdd && (
        <div style={{ ...S.card, border: "1px solid var(--brand-border)", background: "var(--brand-tint)", marginBottom: 16, padding: "12px 16px", display: "flex", alignItems: "flex-start", gap: 12 }}>
          <p style={{ color: "var(--brand-primary)", margin: 0, fontSize: 13, fontWeight: 600, flex: 1 }}>{err}</p>
          <button onClick={() => setErr("")} style={{ background: "transparent", border: "none", color: "var(--ink-muted)", cursor: "pointer", fontSize: 16, lineHeight: 1, padding: 0 }}>×</button>
        </div>
      )}
      <Modal open={showAdd} onClose={() => setShowAdd(false)}>
        <h3 style={{ color: "var(--ink-primary)", marginTop: 0, fontSize: 20, fontWeight: 700 }}>Add New Job Site</h3>
        <Input label="Site Name" value={nf.name} onChange={(e: any) => setNf((p: any) => ({ ...p, name: e.target.value }))} placeholder="e.g. Riverside" />
        <Input label="Address" value={nf.address} onChange={(e: any) => setNf((p: any) => ({ ...p, address: e.target.value }))} placeholder="e.g. 123 Main St, Ottawa, ON" />
        <button type="button" onClick={useMyLocation} disabled={locBusy}
          style={{ width: "100%", padding: "11px 14px", marginBottom: 12, borderRadius: 10, border: "2px dashed var(--brand-primary)", background: "var(--brand-tint)", color: "var(--brand-primary)", cursor: "pointer", fontSize: 14, fontWeight: 700, opacity: locBusy ? 0.6 : 1 }}>
          {locBusy ? "Reading GPS..." : "Use My Current Location"}
        </button>
        {locNote && (
          <p style={{ color: locNote.ok ? "var(--status-ok)" : "var(--brand-primary)", fontSize: 12, margin: "-4px 0 12px", fontWeight: 500 }}>{locNote.text}</p>
        )}
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><Input label="Latitude" type="number" step="any" value={nf.lat} onChange={(e: any) => setNf((p: any) => ({ ...p, lat: e.target.value }))} placeholder="45.3500" /></div>
          <div style={{ flex: 1 }}><Input label="Longitude" type="number" step="any" value={nf.lng} onChange={(e: any) => setNf((p: any) => ({ ...p, lng: e.target.value }))} placeholder="-75.7000" /></div>
        </div>
        {err && (
          <p style={{ color: "var(--brand-primary)", fontSize: 13, margin: "0 0 12px", fontWeight: 500 }}>{err}</p>
        )}
        <Btn onClick={addSite} disabled={busy} style={{ width: "100%" }}>
          {busy ? "Saving..." : "Add Job Site"}
        </Btn>
      </Modal>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 10 }}>
        {sites.filter((s: any) => (s.name || "").toLowerCase().includes(search.trim().toLowerCase())).map((s: any) => (
          <div key={s.id} style={{ ...S.card, opacity: s.active ? 1 : 0.55, transition: "opacity 180ms var(--ease-out)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start", flex: 1, minWidth: 0 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: s.active ? "var(--brand-tint)" : "var(--surface-subtle)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}><MapPin size={16} strokeWidth={2} aria-hidden="true" /></div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 700, overflowWrap: "anywhere" as const }}>{s.name}</p>
                  <p style={{ color: "var(--ink-muted)", margin: "2px 0", fontSize: 13, overflowWrap: "anywhere" as const }}>{s.address}</p>
                  <p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 12, fontFamily: "monospace", fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" as const }}>{s.lat}, {s.lng}</p>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <button onClick={() => toggle(s.id)} style={{ background: s.active ? "var(--status-warn-bg)" : "var(--status-ok-bg)", border: "1px solid " + (s.active ? "var(--status-warn-border)" : "var(--status-ok-border)"), borderRadius: 8, padding: "6px 12px", color: s.active ? "var(--status-warn)" : "var(--status-ok)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{s.active ? "Pause" : "Resume"}</button>
                <button onClick={() => remove(s.id)} style={{ background: "var(--brand-tint)", border: "1px solid var(--brand-border)", borderRadius: 8, padding: "6px 12px", color: "var(--brand-primary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Remove</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CrewPage({ managerAuth, setManagerAuth, activeClocks, onCrewChanged, search = "" }: any) {
  const [crew, setCrew] = useState<any[]>([]);
  const [err, setErr] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [nf, setNf] = useState({ name: "", pin: "" });
  const [busy, setBusy] = useState(false);
  // Reset-PIN modal target; null = closed.
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPin, setResetPin] = useState("");

  const load = useCallback(async () => {
    const res = await api<{ crew: any[] }>('/api/crew');
    if (res.ok) setCrew(res.data.crew);
    else setErr(res.error);
  }, []);
  useEffect(() => { if (managerAuth) load(); }, [managerAuth, load]);

  if (!managerAuth) return <PinEntry title="Crew" subtitle="Manager access required" type="manager" onVerify={() => setManagerAuth(true)} employees={[]} />;

  const onClock = new Set((activeClocks || []).map((c: any) => c.employee));
  const modalOpen = showAdd || resetFor !== null;

  // Adding a person and resetting a PIN are the same server call:
  // set_employee_pin upserts by name and reactivates.
  const savePin = async (name: string, pin: string) => {
    if (!name) { setErr("A name is required."); return false; }
    if (!/^\d{4}$/.test(pin)) { setErr("The PIN must be exactly 4 digits."); return false; }
    setBusy(true);
    setErr("");
    const res = await api('/api/crew', { body: { name, pin } });
    setBusy(false);
    if (!res.ok) { setErr(res.error); return false; }
    await load();
    onCrewChanged?.();
    return true;
  };

  const add = async () => {
    if (await savePin(nf.name.trim(), nf.pin)) { setNf({ name: "", pin: "" }); setShowAdd(false); }
  };

  const resetSubmit = async () => {
    if (resetFor && await savePin(resetFor, resetPin)) { setResetFor(null); setResetPin(""); }
  };

  const toggle = async (name: string, active: boolean) => {
    setErr("");
    const res = await api('/api/crew', { method: 'PATCH', body: { name, active } });
    if (!res.ok) { setErr(res.error); return; }
    await load();
    onCrewChanged?.();
  };

  const pinInput = (value: string, onChange: (v: string) => void) => (
    <div style={{ marginBottom: 14 }}>
      <label style={S.label}>4-digit PIN</label>
      <input className="dr-input" value={value} inputMode="numeric" maxLength={4} placeholder="e.g. 7181"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        style={{ letterSpacing: 6, fontFamily: "var(--font-jetbrains-mono), monospace", fontSize: 18 }} />
    </div>
  );

  return (
    <div style={{ width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
        <div>
          <h2 style={{ color: "var(--ink-primary)", margin: 0, fontSize: 24, fontWeight: 800 }}>Crew</h2>
          <p style={{ color: "var(--ink-muted)", margin: "4px 0 0", fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{crew.filter((e: any) => e.is_active).length} active / {crew.length} total</p>
        </div>
        <Btn onClick={() => { setErr(""); setShowAdd(true); }}>+ Add Crew Member</Btn>
      </div>
      {err && !modalOpen && (
        <div style={{ ...S.card, border: "1px solid var(--brand-border)", background: "var(--brand-tint)", marginBottom: 16, padding: "12px 16px", display: "flex", alignItems: "flex-start", gap: 12 }}>
          <p style={{ color: "var(--brand-primary)", margin: 0, fontSize: 13, fontWeight: 600, flex: 1 }}>{err}</p>
          <button onClick={() => setErr("")} style={{ background: "transparent", border: "none", color: "var(--ink-muted)", cursor: "pointer", fontSize: 16, lineHeight: 1, padding: 0 }}>×</button>
        </div>
      )}

      <Modal open={showAdd} onClose={() => setShowAdd(false)}>
        <h3 style={{ color: "var(--ink-primary)", marginTop: 0, fontSize: 20, fontWeight: 700 }}>Add Crew Member</h3>
        <div style={{ marginBottom: 14 }}>
          <label style={S.label}>Full Name</label>
          <input className="dr-input" value={nf.name} placeholder="e.g. Tim Larkin" onChange={(e) => setNf((p) => ({ ...p, name: e.target.value }))} />
        </div>
        {pinInput(nf.pin, (v) => setNf((p) => ({ ...p, pin: v })))}
        <p style={{ color: "var(--ink-muted)", fontSize: 12, margin: "0 0 14px" }}>
          The last four digits of their phone number keeps it easy to remember. Adding a name that already exists resets that person&apos;s PIN and reactivates them.
        </p>
        {err && <p style={{ color: "var(--brand-primary)", fontSize: 13, margin: "0 0 12px", fontWeight: 500 }}>{err}</p>}
        <Btn onClick={add} disabled={busy} style={{ width: "100%" }}>{busy ? "Saving..." : "Add Crew Member"}</Btn>
      </Modal>

      <Modal open={resetFor !== null} onClose={() => { setResetFor(null); setResetPin(""); }}>
        <h3 style={{ color: "var(--ink-primary)", marginTop: 0, fontSize: 20, fontWeight: 700 }}>Reset PIN</h3>
        <p style={{ color: "var(--ink-muted)", fontSize: 14, margin: "0 0 14px", overflowWrap: "anywhere" as const }}>New PIN for <strong>{resetFor}</strong>. Their old PIN stops working immediately.</p>
        {pinInput(resetPin, setResetPin)}
        {err && <p style={{ color: "var(--brand-primary)", fontSize: 13, margin: "0 0 12px", fontWeight: 500 }}>{err}</p>}
        <Btn onClick={resetSubmit} disabled={busy} style={{ width: "100%" }}>{busy ? "Saving..." : "Save New PIN"}</Btn>
      </Modal>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 400px), 1fr))", gap: 10 }}>
        {crew.filter((e: any) => (e.name || "").toLowerCase().includes(search.trim().toLowerCase())).map((e: any) => (
          <div key={e.name} style={{ ...S.card, opacity: e.is_active ? 1 : 0.55, transition: "opacity 180ms var(--ease-out)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center", flex: 1, minWidth: 0 }}>
                <div style={{ width: 40, height: 40, borderRadius: "50%", background: e.is_active ? "var(--brand-primary)" : "var(--surface-subtle)", display: "flex", alignItems: "center", justifyContent: "center", color: e.is_active ? "#fff" : "var(--ink-muted)", fontWeight: 700, flexShrink: 0 }}>{e.name[0]}</div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 700, overflowWrap: "anywhere" as const }}>{e.name}</p>
                  <p style={{ color: "var(--ink-muted)", margin: "2px 0 0", fontSize: 12, overflowWrap: "anywhere" as const }}>
                    Added {formatDate(e.created_at)}
                    {onClock.has(e.name) && <span style={{ color: "var(--status-ok)", fontWeight: 700 }}> · On the clock</span>}
                    {!e.is_active && <span style={{ color: "var(--status-warn)", fontWeight: 700 }}> · Inactive</span>}
                  </p>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                {e.is_active && (
                  <button onClick={() => { setErr(""); setResetPin(""); setResetFor(e.name); }} style={{ background: "var(--surface-subtle)", border: "1px solid var(--border-subtle)", borderRadius: 8, padding: "6px 12px", color: "var(--ink-secondary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Reset PIN</button>
                )}
                <button onClick={() => toggle(e.name, !e.is_active)} style={{ background: e.is_active ? "var(--brand-tint)" : "var(--status-ok-bg)", border: "1px solid " + (e.is_active ? "var(--brand-border)" : "var(--status-ok-border)"), borderRadius: 8, padding: "6px 12px", color: e.is_active ? "var(--brand-primary)" : "var(--status-ok)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{e.is_active ? "Deactivate" : "Reactivate"}</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function EODChecklist({ checklists, onSubmitChecklist, onExportAuthed, showExport = false }: any) {
  const { employees: rosterNames, managers: managerNames } = useRoster();
  const [emp, setEmp] = useState<any>(null);
  const [vehicle, setVehicle] = useState("");
  const [items, setItems] = useState<Record<string, boolean>>({});
  const [gas, setGas] = useState("");
  const [broken, setBroken] = useState("");
  const [brokenPhotos, setBrokenPhotos] = useState<any[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const [photoStatus, setPhotoStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    const arr = Array.from(files).map((f: File) => ({ name: f.name, url: URL.createObjectURL(f), file: f }));
    setBrokenPhotos((p) => [...p, ...arr]);
  };
  const removePhoto = (i: number) => setBrokenPhotos((p) => {
    const removed = p[i];
    if (removed?.url) URL.revokeObjectURL(removed.url);
    return p.filter((_, j) => j !== i);
  });

  // Export is gated behind the manager PIN, independent of the employee sign-in.
  const [exportOpen, setExportOpen] = useState(false);
  const [exportAuthed, setExportAuthed] = useState(false);
  const [mgrPin, setMgrPin] = useState("");
  const [mgrErr, setMgrErr] = useState("");
  const [periodIdx, setPeriodIdx] = useState(0);
  const periods = getRecentPayPeriods(12);

  const toggle = (key: string) => setItems((p) => ({ ...p, [key]: !p[key] }));
  const resetForm = () => {
    brokenPhotos.forEach((p) => p?.url && URL.revokeObjectURL(p.url));
    setVehicle(""); setItems({}); setGas(""); setBroken(""); setBrokenPhotos([]); setDone(false); setErr(""); setPhotoStatus(null);
  };

  const submit = async () => {
    if (!vehicle) { setErr("Please select a vehicle."); return; }
    if (!gas) { setErr("Please record how much gas is in the truck."); return; }
    setSubmitting(true);
    setPhotoStatus(null);
    const res = await onSubmitChecklist({
      employee_name: emp.name,
      vehicle,
      no_trash: !!items.no_trash,
      interior_wipe: !!items.interior_wipe,
      bed_blown: !!items.bed_blown,
      gas_level: gas,
      clean_mower: !!items.clean_mower,
      clean_weedwacker: !!items.clean_weedwacker,
      clean_blower: !!items.clean_blower,
      broken_notes: broken.trim() || null,
    });
    if (res?.error) { setSubmitting(false); setErr("Couldn't save - ask your manager to finish setup. (" + res.error + ")"); return; }

    // Checklist saved. Now upload any broken/damaged photos to Drive - failures don't block the saved checklist.
    if (brokenPhotos.length > 0) {
      try {
        const compressed = await Promise.all(brokenPhotos.map(async (p) => ({ ...p, file: await compressImage(p.file) })));
        const today = formatDateFile(new Date());
        const safe = (s: string) => s.replace(/\//g, '-');
        const filenameBase = safe(vehicle) + '_' + safe(emp.name) + '_' + today;
        const result = await uploadToGoogleDrive(compressed, vehicle, emp.name, {
          folderName: 'Broken/Damaged Equipment',
          filenameBase,
        });
        if (result.error) setPhotoStatus({ type: 'err', text: result.error });
        else setPhotoStatus({ type: 'ok', text: result.count + ' photo(s) uploaded to Broken/Damaged Equipment' });
      } catch (e: any) {
        setPhotoStatus({ type: 'err', text: e?.message || 'Photo upload failed' });
      }
    }
    setSubmitting(false);
    setDone(true);
  };

  /**
   * This screen had its own manager gate, comparing against the same bundled
   * MANAGER_PIN constant but writing to a local `exportAuthed` flag - a second
   * implementation of manager authority, on an employee-facing tab. It now goes
   * through the same server route as every other manager check.
   */
  const onMgrPin = async (v: string) => {
    setMgrErr("");
    setMgrPin(v);
    if (v.length !== 4) return;

    const res = await api('/api/auth/manager', { body: { pin: v } });
    setMgrPin("");
    if (!res.ok) { setMgrErr(res.error); return; }
    setExportAuthed(true);
    // Submitted checklists are fetched here rather than on mount: /api/eod is
    // manager-only, so before this PIN there is no session allowed to read them.
    // Without this the export ran against an empty list and produced a workbook
    // with headers and no rows.
    await onExportAuthed?.();
  };

  const closeExport = () => { setExportOpen(false); setExportAuthed(false); setMgrPin(""); setMgrErr(""); };

  const exportRows = () => {
    const sel = periodIdx === -1 ? null : periods[periodIdx];
    return (checklists || [])
      .filter((c: any) => { if (!sel) return true; const d = new Date(c.created_at); return d >= sel.start && d <= sel.end; })
      .slice()
      .sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  };

  const exportExcel = async () => {
    const rows = exportRows();
    const HEADER_BLUE = "FF5B9BD5";
    const DARK = "FF3A506B";
    const ALT_BG = "FFF9FAFB";
    const YES_GREEN = "FF15803D";
    const NO_RED = "FFB91C1C";
    const BORDER = "FFE5E7EB";
    const yn = (b: any) => (b ? "Yes" : "No");

    const wb = new ExcelJS.Workbook();
    wb.creator = "Dean Ryans SmartClock";
    wb.created = new Date();
    const ws = wb.addWorksheet("EOD Checklist");
    ws.columns = [
      { header: "Date", key: "date", width: 14 },
      { header: "Time", key: "time", width: 10 },
      { header: "Employee", key: "employee", width: 22 },
      { header: "Vehicle", key: "vehicle", width: 28 },
      { header: "No Trash", key: "no_trash", width: 10 },
      { header: "Interior Wiped", key: "interior_wipe", width: 14 },
      { header: "Bed Blown", key: "bed_blown", width: 11 },
      { header: "Gas Level", key: "gas_level", width: 11 },
      { header: "Clean Mower", key: "clean_mower", width: 12 },
      { header: "Clean Weedwacker", key: "clean_weedwacker", width: 16 },
      { header: "Clean Blower", key: "clean_blower", width: 12 },
      { header: "Broken / Damaged Notes", key: "broken_notes", width: 34 },
    ];

    const periodLabel = periodIdx === -1 ? "All Time" : periods[periodIdx].label;
    ws.spliceRows(1, 0, ["Dean Ryans - End of Day Checklist - " + periodLabel]);
    ws.mergeCells("A1:L1");
    const title = ws.getCell("A1");
    title.font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
    title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: DARK } };
    title.alignment = { horizontal: "center", vertical: "middle" };
    ws.getRow(1).height = 28;

    const header = ws.getRow(2);
    header.values = ["Date", "Time", "Employee", "Vehicle", "No Trash", "Interior Wiped", "Bed Blown", "Gas Level", "Clean Mower", "Clean Weedwacker", "Clean Blower", "Broken / Damaged Notes"];
    header.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_BLUE } };
      c.alignment = { horizontal: "center", vertical: "middle" };
    });
    header.height = 22;

    const boolKeys = ["no_trash", "interior_wipe", "bed_blown", "clean_mower", "clean_weedwacker", "clean_blower"];
    rows.forEach((c: any, idx: number) => {
      const row = ws.addRow({
        date: formatDate(c.created_at),
        time: formatTime(c.created_at),
        employee: c.employee_name,
        vehicle: c.vehicle,
        no_trash: yn(c.no_trash),
        interior_wipe: yn(c.interior_wipe),
        bed_blown: yn(c.bed_blown),
        gas_level: c.gas_level || "",
        clean_mower: yn(c.clean_mower),
        clean_weedwacker: yn(c.clean_weedwacker),
        clean_blower: yn(c.clean_blower),
        broken_notes: c.broken_notes || "",
      });
      if (idx % 2 === 1) row.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ALT_BG } }; });
      boolKeys.forEach((k) => {
        const cell = row.getCell(k);
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true, color: { argb: cell.value === "Yes" ? YES_GREEN : NO_RED } };
      });
      row.getCell("gas_level").alignment = { horizontal: "center" };
    });

    ws.eachRow((row) => {
      row.eachCell((c) => {
        c.border = {
          top: { style: "thin", color: { argb: BORDER } },
          left: { style: "thin", color: { argb: BORDER } },
          bottom: { style: "thin", color: { argb: BORDER } },
          right: { style: "thin", color: { argb: BORDER } },
        };
      });
    });

    const filename = "eod_checklist_" + periodLabel.replace(/[^\w]+/g, "_") + ".xlsx";
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  };

  const checkRow = (it: { key: string; label: string }) => {
    const on = !!items[it.key];
    return (
      <button key={it.key} type="button" onClick={() => toggle(it.key)}
        style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", marginBottom: 8, borderRadius: 10, cursor: "pointer", textAlign: "left" as const,
          background: on ? "var(--status-ok-bg)" : "var(--surface-subtle)", border: "1px solid " + (on ? "var(--status-ok-border)" : "var(--border-subtle)") }}>
        <span style={{ width: 24, height: 24, borderRadius: 7, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 800,
          background: on ? "var(--status-ok)" : "#fff", border: "2px solid " + (on ? "var(--status-ok)" : "var(--border-strong)"), color: "#fff" }}>{on ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}</span>
        <span style={{ fontSize: 14, color: "var(--ink-primary)", fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" as const }}>{it.label}</span>
      </button>
    );
  };

  const header = (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 18 }}>
      <div>
        <h2 style={{ color: "var(--ink-primary)", margin: 0, fontSize: 24, fontWeight: 800 }}>End of Day Checklist</h2>
        <p style={{ color: "var(--ink-muted)", margin: "4px 0 0", fontSize: 14 }}>Sign in and confirm each vehicle is cleaned and inspected.</p>
      </div>
      {showExport && <Btn variant="outline" onClick={() => setExportOpen(true)} style={{ padding: "8px 16px", fontSize: 13, flexShrink: 0 }}>Export to Excel</Btn>}
    </div>
  );

  const exportModal = (
    <Modal open={exportOpen} onClose={closeExport}>
      {!exportAuthed ? (
        <div style={{ textAlign: "left" as const }}>
          <h3 style={{ color: "var(--ink-primary)", margin: "0 0 4px", fontSize: 20, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}><Lock size={18} strokeWidth={2} aria-hidden="true" /> Manager Export</h3>
          <p style={{ color: "var(--ink-muted)", fontSize: 13, marginBottom: 18 }}>Enter manager PIN to download checklist history</p>
          <PinPad value={mgrPin} onChange={onMgrPin} />
          {mgrErr && <p style={{ color: "var(--brand-primary)", fontSize: 13, margin: "12px 0 0", fontWeight: 500 }}>{mgrErr}</p>}
        </div>
      ) : (
        <>
          <h3 style={{ color: "var(--ink-primary)", margin: "0 0 4px", fontSize: 20, fontWeight: 800 }}>Export Checklist History</h3>
          <p style={{ color: "var(--ink-muted)", fontSize: 13, marginBottom: 18 }}>Choose a pay period to download.</p>
          <div style={{ marginBottom: 14 }}>
            <label style={S.label}>Pay Period</label>
            <select className="dr-select" value={periodIdx} onChange={(e) => setPeriodIdx(Number(e.target.value))}>
              {periods.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
              <option value={-1}>All Time</option>
            </select>
          </div>
          <p style={{ color: "var(--ink-muted)", fontSize: 13, margin: "0 0 16px" }}>{exportRows().length} checklist(s) in this period.</p>
          <div style={{ display: "flex", gap: 10 }}>
            <Btn variant="success" onClick={exportExcel} disabled={exportRows().length === 0} style={{ flex: 1 }}>Download Excel</Btn>
            <Btn variant="ghost" onClick={closeExport} style={{ flex: 1 }}>Close</Btn>
          </div>
        </>
      )}
    </Modal>
  );

  if (!emp) {
    return (
      <div style={{ maxWidth: 640, margin: "0 auto", width: "100%" }}>
        {header}
        <PinEntry title="End of Day Checklist" subtitle="Verify your identity to complete the checklist" onVerify={setEmp} employees={rosterNames} />
        {exportModal}
      </div>
    );
  }

  if (done) {
    return (
      <div style={{ maxWidth: 640, margin: "0 auto", width: "100%" }}>
        {header}
        <div style={{ ...S.card, textAlign: "center" as const, padding: 36 }}>
          <h3 style={{ color: "var(--ink-primary)", margin: "0 0 6px", fontSize: 20, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}><Check size={20} strokeWidth={2} aria-hidden="true" /> Checklist submitted</h3>
          <p style={{ color: "var(--ink-muted)", fontSize: 14, margin: "0 0 14px", overflowWrap: "anywhere" as const }}>{emp.name} · {vehicle}</p>
          {photoStatus && (
            <div style={{ background: photoStatus.type === 'ok' ? 'var(--status-ok-bg)' : 'var(--brand-tint)', border: '1px solid ' + (photoStatus.type === 'ok' ? 'var(--status-ok-border)' : 'var(--brand-border)'), borderRadius: 10, padding: '10px 14px', margin: '0 auto 18px', display: 'inline-block', maxWidth: 480 }}>
              <p style={{ margin: 0, color: photoStatus.type === 'ok' ? 'var(--status-ok)' : 'var(--brand-primary)', fontSize: 13, fontWeight: 600, overflowWrap: "anywhere" as const }}>
                {photoStatus.text}
              </p>
            </div>
          )}
          {!photoStatus && <div style={{ height: 8 }} />}
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" as const }}>
            <Btn variant="success" onClick={resetForm}>Submit Another Vehicle</Btn>
            <Btn variant="ghost" onClick={() => { resetForm(); setEmp(null); }}>Done</Btn>
          </div>
      </div>
    </div>
  );
}

  return (
    <div style={{ maxWidth: 640, margin: "0 auto", width: "100%" }}>
      {header}
      <div style={{ ...S.card, marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--brand-primary)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700, flexShrink: 0 }}>{emp.name[0]}</div>
        <div style={{ flex: 1, minWidth: 0 }}><p style={{ color: "var(--ink-primary)", margin: 0, fontWeight: 600, overflowWrap: "anywhere" as const }}>{emp.name}</p><p style={{ color: "var(--ink-muted)", margin: 0, fontSize: 12 }}>Completing end of day checklist</p></div>
        <button onClick={() => { resetForm(); setEmp(null); }} style={{ background: "var(--surface-subtle)", border: "1px solid var(--border-subtle)", borderRadius: 8, padding: "6px 12px", color: "var(--ink-secondary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Switch user</button>
      </div>

      <div style={{ ...S.card, marginBottom: 12 }}>
        <Select label="Vehicle" placeholder="Select vehicle" value={vehicle} onChange={(e: any) => setVehicle(e.target.value)}
          options={VEHICLES.map((v) => ({ value: v, label: v }))} />
      </div>

      <div style={{ ...S.card, marginBottom: 12 }}>
        <h3 style={{ color: "var(--ink-primary)", margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}><Truck size={16} strokeWidth={2} aria-hidden="true" /> Truck Inspection</h3>
        <Select label="Check if truck needs gas - how much is in the truck?" placeholder="Select gas level" value={gas} onChange={(e: any) => setGas(e.target.value)}
          options={GAS_LEVELS.map((g) => ({ value: g, label: g }))} />
        {EOD_TRUCK_ITEMS.map(checkRow)}
      </div>

      <div style={{ ...S.card, marginBottom: 12 }}>
        <h3 style={{ color: "var(--ink-primary)", margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}><Wrench size={16} strokeWidth={2} aria-hidden="true" /> Equipment Inspection</h3>
        {EOD_EQUIP_ITEMS.map(checkRow)}
        <div style={{ marginTop: 6 }}>
          <label style={S.label}>Make note of broken / damaged equipment</label>
          <textarea className="dr-input" value={broken} onChange={(e) => setBroken(e.target.value)} rows={3}
            placeholder="Anything broken or damaged? Leave blank if all good."
            style={{ resize: "vertical" as const, fontFamily: "inherit", overflowWrap: "anywhere" as const }} />
        </div>
        <div style={{ marginTop: 12 }}>
          <label style={S.label}>Photos of broken / damaged equipment (optional)</label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <button type="button" onClick={() => cameraRef.current?.click()}
              style={{ padding: "14px 10px", borderRadius: 12, border: "2px dashed var(--border-strong)", background: "var(--surface-subtle)", cursor: "pointer", display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 22 }}><Camera size={16} strokeWidth={2} aria-hidden="true" /></span>
              <span style={{ color: "var(--ink-primary)", fontSize: 13, fontWeight: 600 }}>Take Photo</span>
            </button>
            <button type="button" onClick={() => galleryRef.current?.click()}
              style={{ padding: "14px 10px", borderRadius: 12, border: "2px dashed var(--border-strong)", background: "var(--surface-subtle)", cursor: "pointer", display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 5 }}>
              <span style={{ fontSize: 22 }}><ImageIcon size={16} strokeWidth={2} aria-hidden="true" /></span>
              <span style={{ color: "var(--ink-primary)", fontSize: 13, fontWeight: 600 }}>Choose from Gallery</span>
            </button>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addPhotos(e.target.files); if (cameraRef.current) cameraRef.current.value = ""; }} />
            <input ref={galleryRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={(e) => { addPhotos(e.target.files); if (galleryRef.current) galleryRef.current.value = ""; }} />
          </div>
          {brokenPhotos.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 8 }}>
              {brokenPhotos.map((p: any, i: number) => (
                <div key={i} style={{ position: "relative" as const, borderRadius: 8, overflow: "hidden", border: "1px solid var(--border-subtle)", aspectRatio: "1" }}>
                  <img src={p.url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  <button type="button" onClick={() => removePhoto(i)}
                    style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff", border: "none", cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
                </div>
              ))}
            </div>
          )}
          {brokenPhotos.length > 0 && vehicle && (
            <p style={{ color: "var(--ink-muted)", margin: "8px 0 0", fontSize: 12, overflowWrap: "anywhere" as const }}>
              Will save to <strong style={{ color: "var(--ink-secondary)" }}>Broken/Damaged Equipment/</strong> as <strong style={{ color: "var(--ink-secondary)" }}>{vehicle.replace(/\//g, "-")}_{emp.name.replace(/\//g, "-")}_{formatDateFile(new Date())}.jpg</strong>
            </p>
          )}
        </div>
      </div>

      {err && (
        <div style={{ ...S.card, border: "1px solid var(--brand-border)", background: "var(--brand-tint)", marginBottom: 12, padding: "12px 16px" }}>
          <p style={{ color: "var(--brand-primary)", margin: 0, fontSize: 13, fontWeight: 600 }}>{err}</p>
        </div>
      )}

      <Btn variant="success" onClick={submit} disabled={submitting} style={{ width: "100%" }}>
        {submitting ? "Submitting..." : "Submit Checklist"}
      </Btn>
      {exportModal}
    </div>
  );
}

// Totals for the period in progress stay hidden from employees until it closes.
function closedPeriods(history: any[], name: string) {
  const current = getCurrentPayPeriod().label;
  const rows: { label: string; hours: number }[] = [];
  history
    .filter((h: any) => h.employee === name)
    .slice()
    .sort((a: any, b: any) => new Date(b.clockIn).getTime() - new Date(a.clockIn).getTime())
    .forEach((h: any) => {
      const label = getPayPeriod(new Date(h.clockIn)).label;
      if (label === current) return;
      let row = rows.find((r) => r.label === label);
      if (!row) { row = { label, hours: 0 }; rows.push(row); }
      if (h.status !== "rejected") row.hours += Number(h.hours) || 0;
    });
  return rows;
}

export default function App() {
  const [page, setPage] = useState(0);
  // The crew view (Clock In/Out, Photos, End of Day) and the manager view
  // (Active Board, Pay Period, Crew, Job Sites) are separate surfaces: the crew
  // never sees manager tabs at all. The Manager button in the header enters
  // manager mode, Back leaves it and drops the manager session state with it.
  const [managerMode, setManagerMode] = useState(false);
  const [sites, setSites] = useState<any[]>([]);
  const [activeClocks, setActiveClocks] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [eodChecklists, setEodChecklists] = useState<any[]>([]);
  const [managerAuth, setManagerAuth] = useState(false);
  const [dbLoading, setDbLoading] = useState(true);
  const [search, setSearch] = useState("");
  // Set only after a server verified PIN on the Profile tab. It expires with the
  // 15 minute employee session and ends after a clock punch.
  const [profileEmp, setProfileEmp] = useState<{ name: string } | null>(null);
  useEffect(() => {
    if (!profileEmp) return;
    const id = setTimeout(() => setProfileEmp(null), 15 * 60 * 1000);
    return () => clearTimeout(id);
  }, [profileEmp]);
  const [loadError, setLoadError] = useState("");
  const [roster, setRoster] = useState<{ employees: string[]; managers: string[] }>({
    employees: [],
    // Kept client-side: these only populate "assign a manager" dropdowns and
    // carry no authority. Manager *access* is decided by the server.
    managers: ["Nick Dean", "Jake Ryan"],
  });

  /**
   * Data now comes from authorized server routes rather than straight from
   * PostgREST with the public anon key.
   *
   * Two consequences worth knowing:
   *
   * 1. Nothing loads until someone has entered a PIN. Previously every clock
   *    event for every employee was fetched on mount, before any PIN screen,
   *    so all 572 rows sat in the Network tab of anyone who opened the site.
   * 2. /api/timecards scopes by session - employees receive only their own
   *    cards; managers receive everything.
   */
  const loadData = useCallback(async () => {
    const [cards, siteRes] = await Promise.all([
      api<{ active: any[]; history: any[] }>('/api/timecards'),
      api<{ sites: any[] }>('/api/sites'),
    ]);

    // 401 simply means "no session yet" - the PIN screen is showing. Not an error.
    if (cards.ok) {
      setActiveClocks(cards.data.active.map(mapRow));
      setHistory(cards.data.history.map(mapRow));
      setLoadError("");
    } else if (!/PIN/i.test(cards.error)) {
      setLoadError(cards.error);
    }

    if (siteRes.ok) setSites(siteRes.data.sites);

    setDbLoading(false);
  }, []);

  const loadEod = useCallback(async () => {
    const res = await api<{ checklists: any[] }>('/api/eod');
    if (res.ok) setEodChecklists(res.data.checklists);
  }, []);

  // Exposed to the Crew tab: adding, reactivating or deactivating someone has
  // to move them in and out of the sign-in dropdown without a page reload.
  const refreshRoster = useCallback(async () => {
    const r = await api<{ employees: string[] }>('/api/roster');
    if (r.ok) setRoster((p) => ({ ...p, employees: r.data.employees }));
  }, []);
  useEffect(() => { refreshRoster(); }, [refreshRoster]);

  /**
   * Polling replaces the realtime subscription.
   *
   * The old channel subscribed to postgres_changes with the anon key; once RLS
   * denies anon everything (migration 0003) no rows can be delivered, so
   * realtime stops working by construction. At this crew size a 20s refresh on
   * the manager board is indistinguishable in practice, and it costs one
   * request instead of a full four-table refetch on every single change.
   */
  useEffect(() => {
    loadData();
    const id = setInterval(loadData, 20000);
    return () => clearInterval(id);
  }, [loadData]);

  // Signing in as a manager widens what /api/timecards returns (own cards ->
  // everyone's), so refetch immediately rather than waiting for the next poll.
  useEffect(() => {
    if (managerAuth) { loadData(); loadEod(); }
  }, [managerAuth, loadData, loadEod]);

  // Leaving manager mode drops manager state; the cookie still expires on its
  // own, but this keeps the behaviour of re-prompting on the way back in.
  const enterManagerMode = () => { setManagerMode(true); setPage(0); setProfileEmp(null); setSearch(""); window.scrollTo(0, 0); };
  const exitManagerMode = () => { setManagerMode(false); setManagerAuth(false); setPage(0); setSearch(""); window.scrollTo(0, 0); };
  const goToPage = (next: number) => { setPage(next); window.scrollTo(0, 0); };

  const onSubmitChecklist = async (payload: any) => {
    const res = await api<{ checklist: any }>('/api/eod', { body: payload });
    if (!res.ok) return { error: res.error };
    setEodChecklists((p) => [res.data.checklist, ...p]);
    return {};
  };

  /**
   * Every handler below now returns { error } instead of swallowing failures.
   *
   * The old shape was `if (!error) { ...update local state... }` with no else
   * branch, so a failed write left the UI showing the change as if it had
   * saved. onEditEntry never inspected `error` at all - a failed payroll edit
   * looked applied until the next refresh.
   */

  const onClockIn = async (_empName: string, site: any) => {
    // Real GPS, captured here and validated server-side. The old code recorded
    // the job site's own coordinates, so every shift "proved" the same thing.
    const fix = await getFix();
    if (!fix) return { error: 'Could not read your location. Enable GPS and try again.' };

    const res = await api<{ event: any }>('/api/clock/in', {
      body: { siteId: site.id, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy },
    });
    if (!res.ok) return { error: res.error };

    setActiveClocks((p) => [...p, mapRow(res.data.event)]);
    return {};
  };

  const onClockOut = async (_employeeName: string) => {
    // Clock-out never blocks on location - an out-of-fence punch is recorded
    // and flagged for the manager, not refused. See api/clock/out/route.ts.
    const fix = await getFix();

    const res = await api<{
      hours: number;
      clockOutSiteName?: string | null;
      clockOutDistanceM?: number | null;
      clockOutWithinFence?: boolean | null;
    }>('/api/clock/out', {
      body: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : {},
    });
    if (!res.ok) return { error: res.error };

    await loadData();
    return {
      hours: res.data.hours,
      clockOutSiteName: res.data.clockOutSiteName ?? null,
      clockOutDistanceM: res.data.clockOutDistanceM ?? null,
      clockOutWithinFence: res.data.clockOutWithinFence ?? null,
    };
  };

  const onApprove = async (id: string) => {
    const res = await api('/api/timecards/' + id, { method: 'PATCH', body: { action: 'approve' } });
    if (!res.ok) return { error: res.error };
    setHistory((p) => p.map((h) => h.id === id ? { ...h, status: 'approved' } : h));
    return {};
  };

  const onReject = async (id: string) => {
    const res = await api('/api/timecards/' + id, { method: 'PATCH', body: { action: 'reject' } });
    if (!res.ok) return { error: res.error };
    setHistory((p) => p.map((h) => h.id === id ? { ...h, status: 'rejected' } : h));
    return {};
  };

  const onEditEntry = useCallback(async (id: string, updates: any) => {
    const res = await api('/api/timecards/' + id, {
      method: 'PATCH',
      body: { action: 'edit', ...updates },
    });
    if (!res.ok) return { error: res.error };
    setHistory((p: any[]) => p.map((h: any) => h.id === id ? { ...h, ...updates, status: 'edited' } : h));
    return {};
  }, []);

  const onCreateEntry = useCallback(async (entry: any) => {
    const res = await api<{ event: any }>('/api/timecards', { body: entry });
    if (!res.ok) return { error: res.error };
    setHistory((p) => [mapRow(res.data.event), ...p]);
    return {};
  }, []);

  const onAddSite = async (siteData: any) => {
    const res = await api<{ site: any }>('/api/sites', { body: siteData });
    if (!res.ok) return { error: res.error };
    setSites((p) => [...p, res.data.site]);
    return {};
  };

  const onToggleSite = async (id: number) => {
    const site = sites.find((s) => s.id === id);
    if (!site) return { error: 'That job site no longer exists.' };
    const res = await api('/api/sites/' + id, { method: 'PATCH', body: { active: !site.active } });
    if (!res.ok) return { error: res.error };
    setSites((p) => p.map((s) => s.id === id ? { ...s, active: !s.active } : s));
    return {};
  };

  const onRemoveSite = async (id: number) => {
    const res = await api('/api/sites/' + id, { method: 'DELETE' });
    if (!res.ok) return { error: res.error };
    setSites((p) => p.filter((s) => s.id !== id));
    return {};
  };


  if (dbLoading) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-canvas)" }}>
        <p style={{ color: "var(--ink-muted)", fontSize: 16 }}>Loading...</p>
      </div>
    );
  }

  return (
    <RosterContext.Provider value={roster}>
    <div style={{ minHeight: "100dvh", background: "var(--surface-canvas)", color: "var(--ink-primary)", fontFamily: "var(--font-barlow), system-ui, sans-serif" }}>
      {loadError && (
        <div style={{ background: "var(--brand-tint)", borderBottom: "1px solid var(--brand-border)", padding: "10px 16px", color: "var(--brand-primary)", fontSize: 13, fontWeight: 600 }}>
          {loadError}
        </div>
      )}
      {managerMode && managerAuth ? (
        <AdminShell page={page} onPage={(n) => { setPage(n); setSearch(""); }} onExit={exitManagerMode} search={search} onSearch={setSearch}>
          {page === 0 && <AdminDashboard activeClocks={activeClocks} history={history} sites={sites} search={search} onViewAll={() => goToPage(2)} />}
          {page === 1 && <ActiveBoard activeClocks={activeClocks} history={history} managerAuth={managerAuth} setManagerAuth={setManagerAuth} />}
          {page === 2 && <PayPeriod history={history} sites={sites} onApprove={onApprove} onReject={onReject} onEditEntry={onEditEntry} onCreateEntry={onCreateEntry} managerAuth={managerAuth} setManagerAuth={setManagerAuth} />}
          {page === 3 && <CrewPage managerAuth={managerAuth} setManagerAuth={setManagerAuth} activeClocks={activeClocks} onCrewChanged={refreshRoster} search={search} />}
          {page === 4 && <JobSites sites={sites} onAddSite={onAddSite} onToggleSite={onToggleSite} onRemoveSite={onRemoveSite} managerAuth={managerAuth} setManagerAuth={setManagerAuth} search={search} />}
          {page === 5 && <EODChecklist checklists={eodChecklists} onSubmitChecklist={onSubmitChecklist} onExportAuthed={loadEod} showExport />}
        </AdminShell>
      ) : !managerMode && page === 3 ? (
        <ProfilePage
          employee={profileEmp}
          active={activeClocks}
          history={history}
          periods={profileEmp ? closedPeriods(history, profileEmp.name) : []}
          signInSlot={<PinEntry title="Sign in" subtitle="Select your name and enter your PIN to see your shifts" employees={roster.employees} onVerify={(e: any) => { setProfileEmp(e); loadData(); }} />}
          onNavigate={(target) => goToPage(target === "clock" ? 0 : target === "photos" ? 1 : 2)}
          onSwitchEmployee={() => { setProfileEmp(null); window.scrollTo(0, 0); }}
          onManager={enterManagerMode}
        />
      ) : (
        <>
          <header style={{ position: "sticky", top: 0, zIndex: 50, background: "var(--surface-panel)", borderBottom: "1px solid var(--border-subtle)", paddingTop: "env(safe-area-inset-top)" }}>
            <div style={{ maxWidth: 640, margin: "0 auto", width: "100%", padding: "10px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, boxSizing: "border-box" as const }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <img src="/logo.png" alt="Dean Ryans Landscape / Property Maintenance" style={{ height: 36, width: "auto", display: "block", flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <h1 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--ink-primary)", lineHeight: 1.2, whiteSpace: "nowrap" as const }}>Dean Ryans</h1>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--ink-muted)", lineHeight: 1.2, whiteSpace: "nowrap" as const }}>Crew Time Clock</p>
                </div>
              </div>
              {managerMode ? (
                <button onClick={exitManagerMode} className="dr-header-btn" style={{ border: "1px solid var(--border-strong)", flexShrink: 0 }}>
                  Exit Manager
                </button>
              ) : (
                <button onClick={enterManagerMode} className="dr-header-btn" style={{ background: "var(--ink-primary)", border: "1px solid var(--ink-primary)", color: "#FFFFFF", flexShrink: 0 }}>
                  Manager
                </button>
              )}
            </div>
          </header>
          <main style={{ padding: "20px 16px calc(112px + env(safe-area-inset-bottom))", width: "100%", maxWidth: 1200, margin: "0 auto", boxSizing: "border-box" as const }}>
            {!managerMode && page === 0 && <ClockPage sites={sites} activeClocks={activeClocks} onClockIn={onClockIn} onClockOut={onClockOut} history={history} onAuth={loadData} initialEmp={profileEmp} onSessionEnd={() => setProfileEmp(null)} />}
            {!managerMode && page === 1 && <PhotoPage sites={sites} />}
            {!managerMode && page === 2 && <EODChecklist checklists={eodChecklists} onSubmitChecklist={onSubmitChecklist} onExportAuthed={loadEod} />}
            {managerMode && !managerAuth && (
              <PinEntry title="Manager" subtitle="Enter the manager PIN to continue" type="manager" onVerify={() => setManagerAuth(true)} employees={[]} />
            )}
          </main>
        </>
      )}
      {!managerMode && <BottomNav page={page} onPage={goToPage} />}
    </div>
    </RosterContext.Provider>
  );
}
