"""Tiny notes API used as a Harbor sample project."""

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="Notes")


class Note(BaseModel):
    id: int
    body: str


# Reminders in NOTES disappear when this process stops.
NOTES = [
    Note(id=1, body="Ship Harbor locally."),
    Note(id=2, body="Keep models on this machine."),
]


@app.get("/notes")
def list_notes() -> list[Note]:
    return NOTES
