"""
SQLite helpers for Bolbahi using the standard-library `sqlite3` module (no ORM).

Tables:
  customers(id, name UNIQUE COLLATE NOCASE)
  transactions(id, customer_id, item, quantity, amount, type, raw_text, created_at)

Balance for a customer = sum(credit) - sum(payment).

The database path can be overridden with the BOLBAHI_DB environment variable so
tests can use a throwaway file while Docker uses a persistent volume.
"""

from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timedelta, timezone

from app import translit

# Default DB file lives next to the app; Docker mounts a volume over this path.
DB_PATH = os.environ.get("BOLBAHI_DB", "bolbahi.db")


def get_connection() -> sqlite3.Connection:
    """Open a connection with row access by name."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create tables if they do not exist. Safe to call on every startup."""
    conn = get_connection()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS customers (
                id   INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE COLLATE NOCASE NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                customer_id INTEGER NOT NULL,
                item        TEXT,
                quantity    TEXT,
                amount      INTEGER NOT NULL,
                type        TEXT NOT NULL CHECK (type IN ('credit', 'payment')),
                raw_text    TEXT,
                created_at  TEXT NOT NULL,
                deleted     INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (customer_id) REFERENCES customers (id)
            );
            """
        )
        # Migration for older databases that predate the soft-delete column.
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(transactions)").fetchall()]
        if "deleted" not in cols:
            conn.execute("ALTER TABLE transactions ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")
        conn.commit()
    finally:
        conn.close()
    # Canonicalize legacy non-Latin / mixed-case customer names (merges dupes).
    canonicalize_all()


def canonicalize_all() -> int:
    """Merge customers whose names canonicalize to the same Latin form.

    Re-points transactions to the canonical customer and deletes the duplicate
    rows. Returns the number of duplicate customer rows merged away. Safe to
    call on every startup (idempotent once names are canonical).
    """
    conn = get_connection()
    try:
        rows = conn.execute("SELECT id, name FROM customers").fetchall()
        # Map canonical -> surviving customer id (keep the lowest id).
        canon_to_id: dict[str, int] = {}
        # First pass: pick a survivor per canonical name.
        ordered = sorted(rows, key=lambda r: r["id"])
        for r in ordered:
            c = translit.canonical(r["name"])
            if c not in canon_to_id:
                canon_to_id[c] = r["id"]
        merged = 0
        # Phase 1: re-point transactions from duplicates to the survivor, drop.
        for r in ordered:
            c = translit.canonical(r["name"])
            keep_id = canon_to_id[c]
            if r["id"] == keep_id:
                continue
            conn.execute(
                "UPDATE transactions SET customer_id = ? WHERE customer_id = ?",
                (keep_id, r["id"]),
            )
            conn.execute("DELETE FROM customers WHERE id = ?", (r["id"],))
            merged += 1
        # Phase 2: rename each survivor to its canonical Latin spelling.
        for c, keep_id in canon_to_id.items():
            row = conn.execute("SELECT name FROM customers WHERE id = ?", (keep_id,)).fetchone()
            if row and row["name"] != c:
                conn.execute("UPDATE customers SET name = ? WHERE id = ?", (c, keep_id))
        conn.commit()
        return merged
    finally:
        conn.close()


def _get_or_create_customer(conn: sqlite3.Connection, name: str) -> int:
    """Return the customer id for `name`, creating the row if needed."""
    existing = conn.execute(
        "SELECT id FROM customers WHERE name = ? COLLATE NOCASE", (name,)
    ).fetchone()
    if existing:
        return existing["id"]
    cur = conn.execute("INSERT INTO customers (name) VALUES (?)", (name,))
    return cur.lastrowid


def add_entry(
    customer: str,
    amount: int,
    type: str,
    item: str | None = None,
    quantity: str | None = None,
    raw_text: str | None = None,
) -> dict:
    """Insert a transaction and return the stored entry plus the new balance."""
    customer = translit.canonical(customer)
    conn = get_connection()
    try:
        customer_id = _get_or_create_customer(conn, customer)
        created_at = datetime.now(timezone.utc).isoformat()
        cur = conn.execute(
            """
            INSERT INTO transactions
                (customer_id, item, quantity, amount, type, raw_text, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (customer_id, item, quantity, amount, type, raw_text, created_at),
        )
        conn.commit()
        entry = {
            "id": cur.lastrowid,
            "customer": customer,
            "item": item,
            "quantity": quantity,
            "amount": amount,
            "type": type,
            "raw_text": raw_text,
            "created_at": created_at,
        }
        entry["balance"] = get_balance(conn, customer)
        return entry
    finally:
        conn.close()


def get_balance(conn: sqlite3.Connection, customer: str) -> int:
    """Balance = total credit - total payment for a customer (excludes deleted)."""
    row = conn.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN type = 'credit'  THEN amount END), 0) AS credit,
            COALESCE(SUM(CASE WHEN type = 'payment' THEN amount END), 0) AS paid
        FROM transactions
        JOIN customers ON customers.id = transactions.customer_id
        WHERE customers.name = ? COLLATE NOCASE AND transactions.deleted = 0
        """,
        (customer,),
    ).fetchone()
    return int(row["credit"]) - int(row["paid"])


def list_customers() -> list[dict]:
    """All customers with their current balance and last-activity timestamp."""
    conn = get_connection()
    try:
        rows = conn.execute("SELECT name FROM customers ORDER BY name").fetchall()
        result = []
        for row in rows:
            name = row["name"]
            last = conn.execute(
                """
                SELECT MAX(created_at) AS last_at FROM transactions
                JOIN customers ON customers.id = transactions.customer_id
                WHERE customers.name = ? COLLATE NOCASE AND deleted = 0
                """,
                (name,),
            ).fetchone()
            result.append({
                "customer": name,
                "balance": get_balance(conn, name),
                "last_at": last["last_at"],
            })
        return result
    finally:
        conn.close()


def get_customer_history(customer: str) -> dict | None:
    """Balance + transaction history for one customer, or None if unknown."""
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id FROM customers WHERE name = ? COLLATE NOCASE", (customer,)
        ).fetchone()
        if not row:
            return None
        history = conn.execute(
            """
            SELECT id, item, quantity, amount, type, raw_text, created_at
            FROM transactions
            WHERE customer_id = ? AND deleted = 0
            ORDER BY id DESC
            """,
            (row["id"],),
        ).fetchall()
        return {
            "customer": customer,
            "balance": get_balance(conn, customer),
            "transactions": [dict(h) for h in history],
        }
    finally:
        conn.close()


def list_ledger() -> list[dict]:
    """All (non-deleted) transactions across all customers, newest first."""
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT t.id, c.name AS customer, t.item, t.quantity, t.amount,
                   t.type, t.raw_text, t.created_at
            FROM transactions t
            JOIN customers c ON c.id = t.customer_id
            WHERE t.deleted = 0
            ORDER BY t.id DESC
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def soft_delete_entry(entry_id: int) -> bool:
    """Mark a transaction deleted (soft delete). Returns True if one changed."""
    conn = get_connection()
    try:
        cur = conn.execute(
            "UPDATE transactions SET deleted = 1 WHERE id = ? AND deleted = 0",
            (entry_id,),
        )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def get_passport() -> dict:
    """Credit Passport stats computed from real (non-deleted) data."""
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN type = 'credit'  THEN amount END), 0) AS credit,
                COALESCE(SUM(CASE WHEN type = 'payment' THEN amount END), 0) AS paid,
                COUNT(*) AS entries,
                (SELECT COUNT(DISTINCT substr(created_at, 1, 10))
                   FROM transactions WHERE deleted = 0) AS days,
                (SELECT COUNT(DISTINCT customer_id)
                   FROM transactions WHERE deleted = 0) AS active
            FROM transactions
            WHERE deleted = 0
            """
        ).fetchone()
        credit = int(row["credit"])
        paid = int(row["paid"])
        entries = int(row["entries"])
        rate = 0 if credit == 0 else min(100, round(paid / credit * 100))
        if entries >= 30:
            status = "Lender-ready"
        elif entries >= 10:
            status = "Almost ready"
        else:
            status = "Building history"
        return {
            "repayment_rate": rate,
            "active_customers": int(row["active"]),
            "total_entries": entries,
            "days_active": int(row["days"]),
            "status": status,
        }
    finally:
        conn.close()


def get_summary() -> dict:
    """
    Small stats strip for the top of the app:
      - total_outstanding: sum of all credit minus all payment (shop-wide)
      - customer_count:    number of known customers
      - entries_today:     transactions created today (UTC date)

    Plus Home-screen extras (all computed from real, non-deleted data):
      - week_credit / week_received: credit given / payments received in the
        last 7 days (UTC).
      - oldest_unpaid_customer / oldest_unpaid_days: the customer with a
        positive balance whose last payment was longest ago (days since that
        payment, floored at 0). None / 0 when nobody owes.
      - top_debtors: up to 3 customers with the highest positive balance,
        each {customer, balance, last_paid_days}.
    """
    conn = get_connection()
    try:
        today = datetime.now(timezone.utc).date().isoformat()
        week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).date().isoformat()
        row = conn.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN type = 'credit'  THEN amount END), 0) AS credit,
                COALESCE(SUM(CASE WHEN type = 'payment' THEN amount END), 0) AS paid,
                (SELECT COUNT(*) FROM customers) AS customer_count,
                (SELECT COUNT(*) FROM transactions
                 WHERE substr(created_at, 1, 10) = ? AND deleted = 0) AS entries_today,
                (SELECT COALESCE(SUM(amount), 0) FROM transactions
                 WHERE type = 'credit' AND substr(created_at, 1, 10) >= ?
                   AND deleted = 0) AS week_credit,
                (SELECT COALESCE(SUM(amount), 0) FROM transactions
                 WHERE type = 'payment' AND substr(created_at, 1, 10) >= ?
                   AND deleted = 0) AS week_received
            FROM transactions
            WHERE deleted = 0
            """,
            (today, week_ago, week_ago),
        ).fetchone()

        # Per-customer balances + last payment date, for debtors + oldest-unpaid.
        cust_rows = conn.execute(
            """
            SELECT c.name AS customer,
                   COALESCE(SUM(CASE WHEN t.type = 'credit'  THEN t.amount END), 0)
                 - COALESCE(SUM(CASE WHEN t.type = 'payment' THEN t.amount END), 0)
                   AS balance,
                   MAX(CASE WHEN t.type = 'payment' THEN t.created_at END) AS last_paid
            FROM customers c
            LEFT JOIN transactions t
              ON t.customer_id = c.id AND t.deleted = 0
            GROUP BY c.id
            """
        ).fetchall()

        today_d = datetime.now(timezone.utc).date()
        top_debtors = []
        oldest_name = None
        oldest_days = 0
        for r in cust_rows:
            bal = int(r["balance"])
            if bal <= 0:
                continue
            last_paid = r["last_paid"]
            if last_paid:
                paid_d = datetime.fromisoformat(last_paid).date()
                days = max(0, (today_d - paid_d).days)
            else:
                # never paid -> treat as oldest
                days = 10 ** 6
            top_debtors.append({
                "customer": r["customer"],
                "balance": bal,
                "last_paid_days": None if days == 10 ** 6 else days,
            })
            if days > oldest_days:
                oldest_days = days
                oldest_name = r["customer"]

        top_debtors.sort(key=lambda d: d["balance"], reverse=True)
        top_debtors = top_debtors[:3]
        # "never paid" is reported as a large sentinel; clamp for display.
        if oldest_days >= 10 ** 6:
            oldest_days = 0

        return {
            "total_outstanding": int(row["credit"]) - int(row["paid"]),
            "customer_count": int(row["customer_count"]),
            "entries_today": int(row["entries_today"]),
            "week_credit": int(row["week_credit"]),
            "week_received": int(row["week_received"]),
            "oldest_unpaid_customer": oldest_name,
            "oldest_unpaid_days": oldest_days,
            "top_debtors": top_debtors,
        }
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Demo data + reset (used by the "Load demo data" / "Reset" menu)
# ---------------------------------------------------------------------------

# (days_ago, customer, type, amount, item, quantity)
_DEMO_ENTRIES = [
    (14, "Ajay", "credit", 2500, "rice", "10 kilo"),
    (13, "Ramu", "credit", 150, "chawal", "1 kilo"),
    (13, "Mohan", "credit", 200, "atta", "2 kilo"),
    (12, "Lata", "credit", 300, "oil", "2 litre"),
    (11, "Sita", "credit", 200, "sugar", "1 kilo"),
    (11, "Ajay", "credit", 300, "tea", "2 packet"),
    (10, "Ravi", "credit", 1000, "rice", "5 kilo"),
    (9, "Mohan", "credit", 75, "salt", "1 packet"),
    (9, "Sita", "credit", 120, "soap", "3 bar"),
    (8, "Ramu", "credit", 500, "atta", "5 kilo"),
    (7, "Ajay", "payment", 1000, None, None),
    (6, "Mohan", "payment", 50, None, None),
    (6, "Ramu", "credit", 100, "biscuit", "2 packet"),
    (5, "Ravi", "payment", 400, None, None),
    (5, "Lata", "credit", 150, "dal", "1 kilo"),
    (4, "Ravi", "credit", 250, "oil", "1 litre"),
    (3, "Lata", "payment", 150, None, None),
    (3, "Ravi", "payment", 200, None, None),
    (2, "Ramu", "payment", 200, None, None),
    (2, "Lata", "payment", 300, None, None),
    (1, "Sita", "payment", 150, None, None),
    (1, "Ajay", "payment", 500, None, None),
    (1, "Mohan", "credit", 120, "ghee", "1 jar"),
    (0, "Ramu", "credit", 200, "sugar", "2 kilo"),
    (0, "Ravi", "payment", 150, None, None),
]


def reset_all() -> None:
    """Delete every customer and transaction (hard reset)."""
    conn = get_connection()
    try:
        conn.execute("DELETE FROM transactions")
        conn.execute("DELETE FROM customers")
        conn.commit()
    finally:
        conn.close()


def seed_demo() -> dict:
    """Reset then insert ~25 realistic entries across 6 customers / 14 days.

    One customer (Lata) ends fully cleared; others have varied repayment.
    Returns the fresh summary.
    """
    reset_all()
    conn = get_connection()
    try:
        now = datetime.now(timezone.utc)
        for days_ago, customer, type_, amount, item, qty in _DEMO_ENTRIES:
            cid = _get_or_create_customer(conn, customer)
            created = (now - timedelta(days=days_ago)).isoformat()
            conn.execute(
                """
                INSERT INTO transactions
                    (customer_id, item, quantity, amount, type, raw_text, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (cid, item, qty, amount, type_, None, created),
            )
        conn.commit()
    finally:
        conn.close()
    return get_summary()