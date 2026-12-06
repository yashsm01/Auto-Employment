import type { ReactNode } from "react";

export type Channel = "envelope" | "chat" | "search" | "check";

const SHAPES: Record<Channel, ReactNode> = {
  envelope: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
};

/** An inline icon for a channel or step. Decorative: the text beside it says what it is. */
export function ChannelIcon({ channel }: { channel: Channel }) {
  return (
    <svg
      data-icon={channel}
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {SHAPES[channel]}
    </svg>
  );
}
