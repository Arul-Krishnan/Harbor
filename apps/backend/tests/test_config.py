import pytest

from harbor_backend.config import assert_bind_host


def test_loopback_hosts_are_allowed() -> None:
    assert_bind_host("127.0.0.1", False)
    assert_bind_host("localhost", False)


def test_public_bind_is_refused() -> None:
    with pytest.raises(SystemExit):
        assert_bind_host("0.0.0.0", False)
    assert_bind_host("0.0.0.0", True)
