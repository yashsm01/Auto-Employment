import { useEffect, useState, type FormEvent, type JSX } from "react";

type Props = { min: string; max: string; onApply: (min: string, max: string) => void };

const SCORE_ERROR = "Use a score from 0 to 100";

function validScore(value: string): boolean {
  if (value === "") return true;
  const score = Number(value);
  return Number.isInteger(score) && score >= 0 && score <= 100;
}

// The chip text for an applied score range, or null when there is no range.
export function scoreChipLabel(min: string, max: string): string | null {
  if (min && max) return `Score: ${min}–${max}`;
  if (min) return `Score: ${min} and up`;
  if (max) return `Score: up to ${max}`;
  return null;
}

export default function ScoreRange({ min, max, onApply }: Props): JSX.Element {
  const [from, setFrom] = useState(min);
  const [to, setTo] = useState(max);
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    setFrom(min);
  }, [min]);

  useEffect(() => {
    setTo(max);
  }, [max]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const invalid =
      !validScore(from) ||
      !validScore(to) ||
      (from !== "" && to !== "" && Number(from) > Number(to));
    setShowError(invalid);
    if (!invalid) onApply(from, to);
  };

  return (
    <details className="relative">
      <summary className="btn cursor-pointer list-none">Score</summary>
      <form noValidate onSubmit={submit} className="card absolute z-10 mt-2 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[13px] text-muted">
          <span>From</span>
          <input
            type="number"
            min={0}
            max={100}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className="input max-w-28"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-muted">
          <span>To</span>
          <input
            type="number"
            min={0}
            max={100}
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className="input max-w-28"
          />
        </label>
        <button type="submit" className="btn btn-primary">
          Apply
        </button>
        {showError && (
          <p role="alert" className="w-full text-sm text-bad">
            {SCORE_ERROR}
          </p>
        )}
      </form>
    </details>
  );
}
