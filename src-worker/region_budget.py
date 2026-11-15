"""Per-request limits enforced alongside durable job state."""

import time
from contextlib import contextmanager
from contextvars import ContextVar

from psycopg.types.json import Jsonb

budget = ContextVar("region_budget", default=None)
SOURCE_LIMIT = 1_000
INPUT_LIMIT = 8 * 1024**3
OUTPUT_LIMIT = 2 * 1024**3
TIME_LIMIT = 1_800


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

    def check(self):
        if time.monotonic() >= self.deadline:
            raise WorkLimit("time")
        row = self.connection.execute(
            f"""SELECT id FROM {self.table} WHERE id=%s AND lease_token=%s
            AND lease_expires_at > now()""",
            (self.request_id, self.token),
        ).fetchone()
        if not row:
            raise LeaseLost("Request lease expired")

    def charge(self, key, amount):
        if amount <= 0:
            return
        self.check()
        limit = INPUT_LIMIT if key == "input_bytes" else OUTPUT_LIMIT
        row = self.connection.execute(
            f"""UPDATE {self.table}
            SET counts=jsonb_set(counts,ARRAY[%s],to_jsonb(coalesce((counts->>%s)::bigint,0)+%s),true),
                updated_at=now()
            WHERE id=%s AND lease_token=%s AND lease_expires_at>now()
              AND coalesce((counts->>%s)::bigint,0)+%s<=%s RETURNING id""",
            (key, key, amount, self.request_id, self.token, key, amount, limit),
        ).fetchone()
        if not row:
            self.check()
            raise WorkLimit(key)

    def stage(self, state, counts=None, inventory=None, error=None):
        self.check()
        row = self.connection.execute(
            f"""UPDATE {self.table} SET state=%s,counts=counts || %s::jsonb,
                inventory=coalesce(%s::jsonb,inventory),error=%s,updated_at=now()
            WHERE id=%s AND lease_token=%s AND lease_expires_at>now() RETURNING id""",
            (
                state,
                Jsonb(counts or {}),
                Jsonb(inventory) if inventory is not None else None,
                error,
                self.request_id,
                self.token,
            ),
        ).fetchone()
        if not row:
            raise LeaseLost("Request lease expired")

    def fence(self, connection):
        self.check()
        row = connection.execute(
            f"""SELECT id FROM {self.table} WHERE id=%s AND lease_token=%s
            AND lease_expires_at>now() FOR UPDATE""",
            (self.request_id, self.token),
        ).fetchone()
        if not row:
            raise LeaseLost("Request lease expired")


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
