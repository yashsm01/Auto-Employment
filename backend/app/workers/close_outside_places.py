"""One-time clean-up: list open jobs outside New Zealand or your places, or close them with --apply.

Run from backend/: python -m app.workers.close_outside_places [--apply]

The run is all-or-nothing: one transaction covers every profile, so if it fails part-way
nothing is closed, and the lines printed before the failure must be ignored.
"""

import argparse

from app.core.config import Settings
from app.db.client import connect
from app.repositories import profiles_repo
from app.services import resume_service


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="close the jobs listed")
    args = parser.parse_args(argv)

    total = 0
    with connect(Settings().database_url) as conn:
        for profile_id in profiles_repo.all_profile_ids(conn):
            for job in resume_service.close_outside_places(conn, profile_id, apply=args.apply):
                print(
                    f"{job['note']} | {job['title']} | {job['company']} | "
                    f"{job['location']} | {job['source']}"
                )
                total += 1
        conn.commit()

    noun = "job" if total == 1 else "jobs"
    if args.apply:
        print(f"Closed {total} open {noun}")
    else:
        print(f"{total} open {noun} would be closed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
