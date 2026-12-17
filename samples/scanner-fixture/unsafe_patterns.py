"""Inactive patterns for the local SAST rules. Nothing here is invoked."""

import subprocess


def parse_example(raw: str) -> object:
    return eval(raw)  # noqa: S307


def echo_example(text: str) -> None:
    subprocess.run(text, shell=True, check=False)
