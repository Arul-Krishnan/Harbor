"""Process configuration. Secrets are never logged via the model repr."""

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="HARBOR_", extra="ignore")

    host: str = "127.0.0.1"
    port: int = 8765
    data_dir: Path = Field(default_factory=lambda: Path.home() / ".harbor")
    log_level: str = "INFO"
    token: str | None = Field(default=None, repr=False)
    allow_remote: bool = False
    heartbeat_seconds: float = 15.0
    auth_timeout_seconds: float = 5.0
    max_projects: int = 50
    model_policy: str = "osi-permissive"
    scanner_policy: str = "osi-including-copyleft"
    hardware_profile: str = "low"
    provider: str = "none"
    engine_url: str = "http://127.0.0.1:11434"
    embedder: str = "fake"
    scanner_dir: str = ""
    # Agent harness
    agent_max_steps: int = 20
    agent_max_tool_calls_per_turn: int = 10
    agent_tool_timeout_seconds: float = 300.0
    agent_install_timeout_seconds: float = 600.0
    agent_max_tool_output_bytes: int = 32768
    # Context window
    context_num_ctx: int = 0  # 0 = auto-detect per model
    # Security
    local_only: bool = False  # Block all cloud/network calls when True
    # Shell
    agent_shell: str = "cmd"  # cmd | powershell


def assert_bind_host(host: str, allow_remote: bool) -> None:
    if allow_remote:
        return
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise SystemExit(
            "Refusing to bind a non-loopback host. "
            "Set HARBOR_ALLOW_REMOTE=1 only on a trusted network."
        )
