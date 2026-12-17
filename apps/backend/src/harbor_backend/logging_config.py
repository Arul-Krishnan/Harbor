"""File and stderr logging. Paths may appear. Tokens must not."""

import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path


def configure_logging(level: str, data_dir: Path) -> None:
    log_dir = data_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger()
    root.handlers.clear()
    root.setLevel(level.upper())
    formatter = logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    stream = logging.StreamHandler()
    stream.setFormatter(formatter)
    file_handler = RotatingFileHandler(
        log_dir / "backend.log",
        maxBytes=2_000_000,
        backupCount=1,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    root.addHandler(stream)
    root.addHandler(file_handler)

    # Dedicated agent log: every outbound model call (no prompts or code)
    agent_logger = logging.getLogger("harbor.agent")
    agent_logger.propagate = False
    agent_handler = RotatingFileHandler(
        log_dir / "agent.log",
        maxBytes=2_000_000,
        backupCount=2,
        encoding="utf-8",
    )
    agent_handler.setFormatter(formatter)
    agent_logger.addHandler(agent_handler)
    agent_logger.setLevel(logging.DEBUG)
