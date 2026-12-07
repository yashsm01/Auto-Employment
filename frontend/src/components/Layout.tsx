import { NavLink, Outlet } from "react-router-dom";

import { useOutbox } from "../hooks/useOutbox";
import { useReviewList } from "../hooks/useResumes";
import { useShortlist } from "../hooks/useShortlist";


const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 flex-1 items-center justify-between gap-2 rounded-lg px-3 text-sm font-medium no-underline md:flex-none ${
    isActive ? "bg-brand text-white" : "text-nav hover:bg-navy-light hover:text-white"
  }`;

export default function Layout() {
  const shortlist = useShortlist();
  const count = shortlist.data?.items.length;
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

  return (
    <div className="flex min-h-screen flex-col bg-page md:flex-row">
      <nav
        aria-label="Main"
        className="flex shrink-0 flex-wrap gap-1 bg-navy px-3.5 py-3 text-white md:w-60 md:flex-col md:flex-nowrap md:py-5"
      >
        <div className="flex w-full items-center gap-2.5 px-2 pb-2 font-display text-[17px] font-extrabold md:pb-4">
          <span className="grid size-8 place-items-center rounded-[9px] bg-brand text-[13px]">
            JA
          </span>
          Job Autopilot
        </div>
        <NavLink to="/" end className={linkClass}>
          Pipeline
        </NavLink>
        <NavLink to="/agents" className={linkClass}>
          Agents
        </NavLink>
        <NavLink to="/shortlist" className={linkClass}>
          Shortlist
          {count !== undefined && (
            <span className="rounded-full bg-navy-light px-2 text-xs text-white">{count}</span>
          )}
        </NavLink>
        <NavLink to="/jobs" className={linkClass}>
          Jobs
        </NavLink>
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
        <NavLink to="/activity" className={linkClass}>
          Activity
        </NavLink>
        <NavLink to="/employers" className={linkClass}>
          Nearby employers
        </NavLink>
        <NavLink to="/profile" className={linkClass}>
          My resume profile
        </NavLink>
        <NavLink to="/settings" className={linkClass}>
          Settings
        </NavLink>
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-5 px-4 py-7 md:px-8">
        <Outlet />
      </main>
    </div>
  );
}
