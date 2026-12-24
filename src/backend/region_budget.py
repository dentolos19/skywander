"""Per-request limits enforced alongside durable job state."""

import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar

from database import NOW, merge

budget = ContextVar("region_budget", default=None)
SOURCE_LIMIT = 1_000
INPUT_LIMIT = 8 * 1024**3
OUTPUT_LIMIT = 2 * 1024**3
TIME_LIMIT = 1_800
CHARGE_FLUSH_BYTES = 16 * 1024**2
CHARGE_FLUSH_SECONDS = 5.0


class WorkLimit(Exception):
    """Public explanations for bounded processing limits."""

    def __init__(self, reason):
        self.reason = reason
        messages = {
            "observations": f"More than {SOURCE_LIMIT:,} matching observations were found. Try a shorter date range, starting with one day.",
            "input_bytes": f"Reading this region reached the {INPUT_LIMIT // 1024**3} GiB data limit. Choose a smaller region or shorter date range.",
            "output_bytes": f"The processed imagery reached the {OUTPUT_LIMIT // 1024**3} GiB cache limit. Choose a smaller region or shorter date range.",
            "time": f"Processing reached the {TIME_LIMIT // 60}-minute time limit. Try a smaller region or shorter date range.",
        }
        super().__init__(messages[reason])


class LeaseLost(Exception):
    """Another worker now owns the request."""


class Budget:
    def __init__(self, connection, request_id, token, *, product=False):
        self.connection = connection
        self.request_id = request_id
        self.token = token
        self.table = "atlas_product_requests" if product else "atlas_region_requests"
        self.deadline = time.monotonic() + TIME_LIMIT
        self._lock = threading.Lock()
        self._buffer_depth = 0
        self._pending = {"input_bytes": 0, "output_bytes": 0}
        self._last_flush = time.monotonic()

    def _check_deadline(self):
        if time.monotonic() >= self.deadline:
            raise WorkLimit("time")

    def _check_locked(self):
        self._check_deadline()
        self._check_lease()

    @property
    def held(self):
        """SQL that holds while this worker owns the request; binds the request ID and lease token."""
        return f"id=? AND lease_token=? AND lease_expires_at>{NOW}"

    def _charge_locked(self, key, amount):
        if amount <= 0:
            return
        self._check_deadline()
        limit = INPUT_LIMIT if key == "input_bytes" else OUTPUT_LIMIT
        path = f"$.{key}"
        row = self.connection.execute(
            f"""UPDATE {self.table}
            SET counts=json_set(counts,?,coalesce(json_extract(counts,?),0)+?),updated_at={NOW}
            WHERE {self.held} AND coalesce(json_extract(counts,?),0)+?<=? RETURNING id""",
            (path, path, amount, self.request_id, self.token, path, amount, limit),
        ).fetchone()
        if not row:
            self._check_locked()
            raise WorkLimit(key)

    def _flush_locked(self):
        for key in ("input_bytes", "output_bytes"):
            pending = self._pending[key]
            if pending > 0:
                self._pending[key] = 0
                self._charge_locked(key, pending)
        self._last_flush = time.monotonic()

    def flush(self):
        with self._lock:
            self._flush_locked()

    @contextmanager
    def buffered(self):
        with self._lock:
            self._buffer_depth += 1
        try:
            yield
        finally:
            with self._lock:
                self._buffer_depth -= 1
                if self._buffer_depth == 0:
                    self._flush_locked()

    def check(self):
        with self._lock:
            self._flush_locked()
            self._check_locked()

    def charge(self, key, amount):
        if amount <= 0:
            return
        with self._lock:
            self._check_deadline()
            if self._buffer_depth > 0:
                self._pending[key] += amount
                limit = INPUT_LIMIT if key == "input_bytes" else OUTPUT_LIMIT
                if (
                    self._pending[key] >= CHARGE_FLUSH_BYTES
                    or self._pending[key] > limit
                    or time.monotonic() - self._last_flush >= CHARGE_FLUSH_SECONDS
                ):
                    self._flush_locked()
                return
            self._charge_locked(key, amount)

    def stage(self, state, counts=None, inventory=None):
        with self._lock:
            self._flush_locked()
            self._check_deadline()
            merged, values = merge("counts", counts or {})
            row = self.connection.execute(
                f"""UPDATE {self.table} SET state=?,counts={merged},
                    inventory=coalesce(?,inventory),error=NULL,updated_at={NOW}
                WHERE {self.held} RETURNING id""",
                (state, *values, inventory, self.request_id, self.token),
            ).fetchone()
            if not row:
                raise LeaseLost("Request lease expired")

    def _check_lease(self):
        row = self.connection.execute(
            f"SELECT id FROM {self.table} WHERE {self.held}",
            (self.request_id, self.token),
        ).fetchone()
        if not row:
            raise LeaseLost("Request lease expired")

    def fence(self, batch):
        """Make `batch` apply only while this worker still owns the request, replacing `FOR UPDATE`."""
        with self._lock:
            self._flush_locked()
            self._check_deadline()
        batch.guard(
            f"EXISTS (SELECT 1 FROM {self.table} WHERE {self.held})",
            (self.request_id, self.token),
        )
        batch.explain.append(self._check_lease)


def finish(connection, request_id, token, state, error, *, product=False):
    """End a request without a result, unless another worker owns it by now."""
    table = "atlas_product_requests" if product else "atlas_region_requests"
    connection.execute(
        f"""UPDATE {table} SET state=?,error=?,lease_token=NULL,lease_expires_at=NULL,updated_at={NOW}
        WHERE id=? AND lease_token=? AND lease_expires_at>{NOW}""",
        (state, error, request_id, token),
    )


@contextmanager
def limit_work(value):
    token = budget.set(value)
    try:
        yield
    finally:
        budget.reset(token)


def charge(key, amount):
    current = budget.get()
    if current is not None:
        current.charge(key, amount)
