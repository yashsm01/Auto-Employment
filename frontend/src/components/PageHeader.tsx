import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  action,
  tag,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  tag?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col items-start gap-1.5">
        {tag}
        <h1 className="m-0 font-display text-[28px] font-extrabold tracking-tight">{title}</h1>
        <p className="m-0 max-w-3xl text-muted">{description}</p>
      </div>
      {action}
    </header>
  );
}
