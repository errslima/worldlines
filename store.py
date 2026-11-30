"""SQLite storage for submitted worldlines and their moderation state."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

STATUSES = ('pending', 'approved', 'rejected')
SCHEMA = """
CREATE TABLE IF NOT EXISTS worldlines (
    id TEXT PRIMARY KEY,
    claim_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    birth TEXT NOT NULL,
    chapters TEXT NOT NULL,
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    updated_at TEXT
);
CREATE INDEX IF NOT EXISTS worldlines_status ON worldlines (status, created_at);
"""


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


class Store:
    def __init__(self, path):
        if path != ':memory:':
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript(SCHEMA)
        columns = {row['name'] for row in self.db.execute('PRAGMA table_info(worldlines)')}
        if 'updated_at' not in columns:  # databases from before editing existed
            self.db.execute('ALTER TABLE worldlines ADD COLUMN updated_at TEXT')

    def add(self, worldline_id, claim_hash, birth, chapters):
        """Insert a pending worldline; raises sqlite3.IntegrityError if the id is taken."""
        self.db.execute(
            'INSERT INTO worldlines (id, claim_hash, birth, chapters, created_at) VALUES (?, ?, ?, ?, ?)',
            (worldline_id, claim_hash, json.dumps(birth), json.dumps(chapters), utc_now()))

    def list(self, status, limit=500):
        rows = self.db.execute(
            'SELECT * FROM worldlines WHERE status = ? ORDER BY created_at DESC LIMIT ?', (status, limit))
        return [self._row(row) for row in rows]

    def counts(self):
        counts = dict.fromkeys(STATUSES, 0)
        counts.update(self.db.execute('SELECT status, COUNT(*) FROM worldlines GROUP BY status').fetchall())
        return counts

    def find_by_claim(self, claim_hash):
        row = self.db.execute('SELECT * FROM worldlines WHERE claim_hash = ?', (claim_hash,)).fetchone()
        return self._row(row) if row else None

    def replace(self, worldline_id, birth, chapters):
        """Save an edit; it goes back to the moderation queue."""
        self.db.execute(
            "UPDATE worldlines SET birth = ?, chapters = ?, status = 'pending', reviewed_at = NULL, updated_at = ? "
            'WHERE id = ?', (json.dumps(birth), json.dumps(chapters), utc_now(), worldline_id))

    def delete(self, worldline_id):
        self.db.execute('DELETE FROM worldlines WHERE id = ?', (worldline_id,))

    def set_status(self, worldline_id, status):
        cursor = self.db.execute(
            'UPDATE worldlines SET status = ?, reviewed_at = ? WHERE id = ?', (status, utc_now(), worldline_id))
        return cursor.rowcount == 1

    @staticmethod
    def _row(row):
        # Never return claim_hash.
        return {
            'id': row['id'],
            'status': row['status'],
            'birth': json.loads(row['birth']),
            'chapters': json.loads(row['chapters']),
            'created_at': row['created_at'],
            'reviewed_at': row['reviewed_at'],
            'updated_at': row['updated_at'],
        }
