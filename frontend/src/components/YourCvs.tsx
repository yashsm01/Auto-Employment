import { cvName, type ProfileView, type ResumeChoice } from "../api/profile";
import { useResumes } from "../hooks/useProfile";
import type { useChooseResume } from "../hooks/useProfile";
import { ErrorNotice } from "./Notice";

const uploadedFormat = new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium" });

type Props = {
  busy: boolean;
  // The page owns the switch so it can disable its own Save while one is pending.
  chooseMutation: ReturnType<typeof useChooseResume>;
  onChosen: (profile: ProfileView) => void;
};

export default function YourCvs({ busy, chooseMutation, onChosen }: Props) {
  const { data, error, isPending } = useResumes();
  const choosing = busy || chooseMutation.isPending;

  const choose = (cv: ResumeChoice) =>
    chooseMutation.mutate(cv.id, { onSuccess: (profile) => onChosen(profile) });

  return (
    <section className="card flex flex-col gap-3">
      <h2 className="m-0 font-display text-[17px] font-bold">Your CVs</h2>
      {isPending && <p className="m-0 text-sm text-muted">Loading your CVs…</p>}
      {error && <ErrorNotice message={error.message} />}
      {chooseMutation.error && <ErrorNotice message={chooseMutation.error.message} />}
      {data && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {data.map((cv) => (
            <li
              key={cv.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <b>{cvName(cv)}</b>
                  <span className="text-muted">{uploadedFormat.format(new Date(cv.uploaded_at))}</span>
                  {cv.current && (
                    <span className="rounded-md bg-ok-soft px-2 py-1 text-[11px] font-semibold text-ok">
                      Current
                    </span>
                  )}
                </span>
                <span className="text-[13px] text-muted">
                  {cv.titles.length > 0
                    ? cv.titles.join(", ")
                    : "No job titles were read from this CV"}
                </span>
              </div>
              {!cv.current && (
                <button
                  type="button"
                  className="btn"
                  aria-label={`Use this CV: ${cvName(cv)}`}
                  disabled={choosing}
                  onClick={() => choose(cv)}
                >
                  Use this CV
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
