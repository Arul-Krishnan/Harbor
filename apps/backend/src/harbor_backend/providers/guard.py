"""Loopback check for local model engines."""

from urllib.parse import urlparse


class ProviderError(Exception):
    pass


def assert_loopback(base_url: str, allow_remote: bool) -> str:
    parsed = urlparse(base_url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ProviderError("The engine URL is not valid.")
    if allow_remote:
        return base_url.rstrip("/")
    if parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise ProviderError("The engine must stay on this computer.")
    return base_url.rstrip("/")
