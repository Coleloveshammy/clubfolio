"""A tiny JSON-on-disk cache with a time-to-live (default one day).

Market data is cached per item (e.g. one file per ticker's history) so that
asking for a different set of tickers re-uses what is already downloaded and
repeated runs don't hit Yahoo's rate limits.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Callable

DAY = 24 * 60 * 60


class DiskCache:
    def __init__(self, root: str | Path, ttl: float = DAY, clock: Callable[[], float] = time.time):
        self.root = Path(root)
        self.ttl = ttl
        self.clock = clock

    def _path(self, namespace: str, key: str) -> Path:
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", key)[:80]
        digest = hashlib.sha1(key.encode()).hexdigest()[:8]
        return self.root / namespace / f"{safe}-{digest}.json"

    def get(self, namespace: str, key: str) -> Any | None:
        p = self._path(namespace, key)
        try:
            with p.open() as f:
                blob = json.load(f)
        except (OSError, ValueError):
            return None
        if self.clock() - blob.get("saved", 0) > self.ttl:
            return None
        return blob.get("value")

    def set(self, namespace: str, key: str, value: Any) -> None:
        p = self._path(namespace, key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        with tmp.open("w") as f:
            json.dump({"saved": self.clock(), "value": value}, f)
        os.replace(tmp, p)


def default_cache() -> DiskCache:
    root = os.environ.get("CLUBFOLIO_CACHE_DIR") or Path(__file__).resolve().parent.parent / "cache"
    return DiskCache(root)
