"use client";

import { Camera, ClipboardCheck, Clock, User } from "lucide-react";
import "./bottom-nav.css";

const TABS = [
  { label: "Clock", icon: Clock },
  { label: "Photos", icon: Camera },
  { label: "End of Day", icon: ClipboardCheck },
  { label: "Profile", icon: User },
];

export function BottomNav({ page, onPage }: { page: number; onPage: (page: number) => void }) {
  return (
    <nav className="bn-wrap" aria-label="Sections">
      <div className="bn-bar">
        {TABS.map((t, i) => (
          <button
            key={t.label}
            type="button"
            className={i === page ? "bn-tab is-active" : "bn-tab"}
            aria-current={i === page ? "page" : undefined}
            onClick={() => onPage(i)}
          >
            <t.icon size={21} strokeWidth={i === page ? 2.4 : 2} aria-hidden="true" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
