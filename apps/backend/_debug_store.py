import asyncio
import json
import tempfile
from pathlib import Path

from harbor_backend.db import Database
from harbor_backend.chat.checkpoints import CheckpointStore


async def test() -> None:
    tmp = Path(tempfile.mkdtemp())
    db = Database(tmp / "harbor.db")
    await db.connect()
    store = CheckpointStore(db)
    files = [{"path": "d.py", "op": "modified", "original": "x=1\n",
              "updated": "x=2\n", "diff": "", "added": 1, "removed": 1, "status": "pending"}]
    await store.save("t5", str(tmp), files, "2024-01-01T00:00:00Z")
    doc = await store.load("t5")
    print("Loaded doc:", json.dumps(doc, indent=2))
    # Simulate accept_hunk
    now = "2024-01-01T00:01:00Z"
    root = Path(doc.get("root", ""))
    for f in doc.get("files", []):
        if f.get("path") == "d.py":
            hunks = f.setdefault("hunks", [])
            while len(hunks) <= 0:
                hunks.append({"status": "pending"})
            hunks[0]["status"] = "accepted"
            hunks[0]["updatedAt"] = now
    await store.save("t5", str(root), doc.get("files", []), doc.get("createdAt", now))
    doc2 = await store.load("t5")
    print("After accept_hunk:", json.dumps(doc2, indent=2))
    await db.close()


asyncio.run(test())
