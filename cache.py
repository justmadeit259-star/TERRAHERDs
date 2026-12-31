"""Small in-memory TTL cache for deterministic, read-only compute endpoints.

The API stays stateless with respect to sessions and user data (SQLite +
cookies only); this cache only memoises pure calculation results such as crop
recommendations and the economics summary for a short time. Keys are derived
from the validated request payload (and the owner id when custom livestock is
involved), values are returned as deep copies so callers can never mutate the
cached entry.
"""

from __future__ import annotations

import copy
import threading
import time
from collections import OrderedDict
from typing import Any, Hashable


class TTLCache:
    def __init__(self, maxsize: int = 256, ttl_seconds: float = 60.0) -> None:
        self.maxsize = max(1, int(maxsize))
        self.ttl_seconds = float(ttl_seconds)
        self._data: "OrderedDict[Hashable, tuple[float, Any]]" = OrderedDict()
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    def get(self, key: Hashable) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                self.misses += 1
                return None
            expires_at, value = entry
            if expires_at <= now:
                self._data.pop(key, None)
                self.misses += 1
                return None
            self._data.move_to_end(key)
            self.hits += 1
            return copy.deepcopy(value)

    def set(self, key: Hashable, value: Any) -> None:
        expires_at = time.monotonic() + self.ttl_seconds
        with self._lock:
            self._data[key] = (expires_at, copy.deepcopy(value))
            self._data.move_to_end(key)
            while len(self._data) > self.maxsize:
                self._data.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self.hits = 0
            self.misses = 0


# Recommendation depends only on the soil/context values.
recommend_cache = TTLCache(maxsize=512, ttl_seconds=300.0)
# Economics includes plot/currency/animal choices; keep TTL short.
economics_cache = TTLCache(maxsize=256, ttl_seconds=60.0)
