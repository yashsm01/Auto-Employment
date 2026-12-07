import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";

import { useOutbox } from "../hooks/useOutbox";
import { useReviewList } from "../hooks/useResumes";
import { useShortlist } from "../hooks/useShortlist";


const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-sm font-medium no-underline ${
    isActive ? "bg-brand text-white" : "text-nav hover:bg-navy-light hover:text-white"
  }`;

const groupHeadingClass =
  "px-3 pt-2 text-[11px] font-semibold uppercase tracking-wider text-nav";

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const shortlist = useShortlist();
  const count = shortlist.data?.total;
  const review = useReviewList();
  const readyCount = review.data?.items.filter((item) => item.status === "ready").length;
  const outbox = useOutbox();
  // Things waiting for you: applications to send, failed emails, follow-up drafts and follow-ups due.
  const outboxCount = outbox.data
    ? outbox.data.to_send.length +
      outbox.data.failed.length +
      outbox.data.drafts.length +
      outbox.data.waiting.filter((item) => item.follow_up_due).length
    : undefined;

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-page md:flex-row">
      <nav
        aria-label="Main"
        className="flex shrink-0 flex-col gap-1 bg-navy px-3.5 py-3 text-white md:sticky md:top-0 md:h-screen md:w-60 md:overflow-y-auto md:py-5"
      >
        <div className="flex w-full items-center justify-between gap-2.5 px-2 pb-2 font-display text-[17px] font-extrabold md:pb-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-[9px] bg-brand text-[13px]">
              JA
            </span>
            Job Autopilot
          </div>
          <button
            type="button"
            className="min-h-11 rounded-lg px-3 text-sm font-medium text-nav hover:bg-navy-light hover:text-white md:hidden"
            aria-controls="main-menu-links"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            Menu
          </button>
        </div>
        <div
          id="main-menu-links"
          className={`${menuOpen ? "flex" : "hidden"} w-full flex-col gap-4 md:flex`}
          onClick={() => setMenuOpen(false)}
        >
          <div className="flex flex-col gap-1">
            <h2 className={groupHeadingClass}>Today</h2>
            <NavLink to="/" end className={linkClass}>
              Pipeline
            </NavLink>
            <NavLink to="/agents" className={linkClass}>
              Agents
            </NavLink>
            <NavLink to="/activity" className={linkClass}>
              Activity
            </NavLink>
          </div>
          <div className="flex flex-col gap-1">
            <h2 className={groupHeadingClass}>Find jobs</h2>
            <NavLink to="/shortlist" className={linkClass}>
              Shortlist
              {count !== undefined && (
                <span className="rounded-full bg-navy-light px-2 text-xs text-white">{count}</span>
              )}
            </NavLink>
            <NavLink to="/jobs" className={linkClass}>
              Jobs
            </NavLink>
            <NavLink to="/employers" className={linkClass}>
              Nearby employers
            </NavLink>
          </div>
          <div className="flex flex-col gap-1">
            <h2 className={groupHeadingClass}>Apply</h2>
            <NavLink to="/builder" className={linkClass}>
              Resume builder
            </NavLink>
            <NavLink to="/resumes" className={linkClass}>
              Resume review
              {readyCount !== undefined && readyCount > 0 && (
                <span className="rounded-full bg-navy-light px-2 text-xs text-white">{readyCount}</span>
              )}
            </NavLink>
            <NavLink to="/outbox" className={linkClass}>
              Outbox and follow-ups
              {outboxCount !== undefined && outboxCount > 0 && (
                <span className="rounded-full bg-navy-light px-2 text-xs text-white">{outboxCount}</span>
              )}
            </NavLink>
          </div>
          <div className="flex flex-col gap-1">
            <h2 className={groupHeadingClass}>You</h2>
            <NavLink to="/profile" className={linkClass}>
              My resume profile
            </NavLink>
            <NavLink to="/settings" className={linkClass}>
              Settings
            </NavLink>
          </div>
        </div>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-4 py-7 md:px-8">
        <Outlet />
      </main>
    </div>
  );
}
