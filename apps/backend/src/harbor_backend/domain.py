"""Project records stored for the welcome screen."""

from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class Project:
    id: str
    name: str
    root_path: str
    created_at: datetime
    last_opened_at: datetime
