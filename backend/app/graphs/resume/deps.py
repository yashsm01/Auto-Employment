from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from uuid import UUID

import psycopg

from app.chains.resume_sections_chain import ResumeSectionsChain
from app.chains.tailor_chain import FactCheckChain, TailorChain


@dataclass
class ResumeDeps:
    conn: psycopg.Connection
    sections_chain: ResumeSectionsChain | None
    tailor_chain: TailorChain | None
    check_chain: FactCheckChain | None
    upload_dir: Path
    now: datetime
    run_id: UUID | None = None  # set by run_agent; None when a node runs outside a logged run
