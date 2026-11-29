"""DB canonicalization + merge migration tests (app/db.canonicalize_all)."""

import importlib
import os
import tempfile


def _fresh_db(monkeypatch):
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    monkeypatch.setenv("BOLBAHI_DB", path)
    from app import db
    importlib.reload(db)
    db.init_db()
    return db, path


def test_merge_devanagari_telugu_latin(monkeypatch):
    db, path = _fresh_db(monkeypatch)
    try:
        conn = db.get_connection()
        # Simulate a legacy DB with the same customer in three scripts.
        ids = {}
        for name in ["रामू", "Ramu", "రాము"]:
            cur = conn.execute("INSERT INTO customers (name) VALUES (?)", (name,))
            ids[name] = cur.lastrowid
        # Give each a transaction.
        for name, cid in ids.items():
            conn.execute(
                "INSERT INTO transactions (customer_id, amount, type, created_at) "
                "VALUES (?, ?, 'credit', '2026-01-01T00:00:00+00:00')",
                (cid, 100),
            )
        conn.commit()
        conn.close()

        merged = db.canonicalize_all()
        assert merged == 2  # three rows -> one, two merged away

        customers = db.list_customers()
        assert len(customers) == 1
        assert customers[0]["customer"] == "Ramu"
        # All three transactions now belong to the single Ramu (300 total).
        assert customers[0]["balance"] == 300
    finally:
        os.unlink(path)


def test_canonicalize_idempotent(monkeypatch):
    db, path = _fresh_db(monkeypatch)
    try:
        db.add_entry("रामू", 100, "credit")
        db.add_entry("Ramu", 50, "credit")
        # add_entry already canonicalizes, so they share one customer.
        assert len(db.list_customers()) == 1
        # A second migration pass merges nothing new.
        assert db.canonicalize_all() == 0
        assert db.list_customers()[0]["balance"] == 150
    finally:
        os.unlink(path)