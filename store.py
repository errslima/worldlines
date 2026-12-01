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
    updated_at TEXT,
    name TEXT
);
CREATE INDEX IF NOT EXISTS worldlines_status ON worldlines (status, created_at);
CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    worldline_id TEXT NOT NULL REFERENCES worldlines(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, worldline_id)
);
CREATE INDEX IF NOT EXISTS group_members_worldline ON group_members (worldline_id);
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
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.executescript(SCHEMA)
        columns = {row['name'] for row in self.db.execute('PRAGMA table_info(worldlines)')}
        if 'updated_at' not in columns:  # databases from before editing existed
            self.db.execute('ALTER TABLE worldlines ADD COLUMN updated_at TEXT')
        if 'name' not in columns:  # databases from before public names existed
            self.db.execute('ALTER TABLE worldlines ADD COLUMN name TEXT')

    def add(self, worldline_id, claim_hash, name, birth, chapters):
        """Insert an approved worldline (the owner can reject it later); raises sqlite3.IntegrityError if the id is taken."""
        self.db.execute(
            "INSERT INTO worldlines (id, claim_hash, status, name, birth, chapters, created_at) "
            "VALUES (?, ?, 'approved', ?, ?, ?, ?)",
            (worldline_id, claim_hash, name, json.dumps(birth), json.dumps(chapters), utc_now()))

    def list(self, status, limit=500):
        rows = self.db.execute(
            'SELECT * FROM worldlines WHERE status = ? ORDER BY rowid DESC LIMIT ?', (status, limit))
        return [self._row(row) for row in rows]

    def counts(self):
        counts = dict.fromkeys(STATUSES, 0)
        counts.update(self.db.execute('SELECT status, COUNT(*) FROM worldlines GROUP BY status').fetchall())
        return counts

    def get(self, worldline_id, status='approved'):
        row = self.db.execute('SELECT * FROM worldlines WHERE id = ? AND status = ?', (worldline_id, status)).fetchone()
        return self._row(row) if row else None

    def rank(self, worldline_id):
        """How many approved worldlines were added before this one (its colour on the map)."""
        return self.db.execute(
            "SELECT COUNT(*) FROM worldlines WHERE status = 'approved' "
            'AND rowid < (SELECT rowid FROM worldlines WHERE id = ?)', (worldline_id,)).fetchone()[0]

    def find_by_claim(self, claim_hash):
        row = self.db.execute('SELECT * FROM worldlines WHERE claim_hash = ?', (claim_hash,)).fetchone()
        return self._row(row) if row else None

    def replace(self, worldline_id, name, birth, chapters):
        """Save an edit and return its status: approved, unless the owner had rejected it."""
        row = self.db.execute(
            "UPDATE worldlines SET name = ?, birth = ?, chapters = ?, updated_at = ?, "
            "status = CASE status WHEN 'rejected' THEN 'rejected' ELSE 'approved' END, "
            "reviewed_at = CASE status WHEN 'rejected' THEN reviewed_at END "
            'WHERE id = ? RETURNING status',
            (name, json.dumps(birth), json.dumps(chapters), utc_now(), worldline_id)).fetchone()
        return row['status']

    def delete(self, worldline_id):
        self.db.execute('DELETE FROM worldlines WHERE id = ?', (worldline_id,))

    def remove_name(self, worldline_id):
        """The owner's moderation of a public name: the worldline stays, without its name."""
        return self.db.execute('UPDATE worldlines SET name = NULL WHERE id = ?', (worldline_id,)).rowcount == 1

    def set_status(self, worldline_id, status):
        cursor = self.db.execute(
            'UPDATE worldlines SET status = ?, reviewed_at = ? WHERE id = ?', (status, utc_now(), worldline_id))
        return cursor.rowcount == 1

    def create_group(self, base_slug, name):
        """Create a named group with a unique slug; raises ValueError if the name is already taken."""
        if self.db.execute('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE', (name,)).fetchone():
            raise ValueError('A group with this name already exists.')
        suffix = 1
        while True:
            slug = base_slug if suffix == 1 else f'{base_slug}-{suffix}'
            try:
                self.db.execute('INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)', (slug, name, utc_now()))
                return {'id': slug, 'name': name, 'worldlines': []}
            except sqlite3.IntegrityError:
                if self.db.execute('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE', (name,)).fetchone():
                    raise ValueError('A group with this name already exists.') from None
                suffix += 1

    def delete_group(self, group_id):
        return self.db.execute('DELETE FROM groups WHERE id = ?', (group_id,)).rowcount == 1

    def set_group_member(self, group_id, worldline_id, member):
        if not self.db.execute('SELECT 1 FROM groups WHERE id = ?', (group_id,)).fetchone():
            return False
        if not self.db.execute('SELECT 1 FROM worldlines WHERE id = ?', (worldline_id,)).fetchone():
            return False
        if member:
            self.db.execute('INSERT OR IGNORE INTO group_members (group_id, worldline_id) VALUES (?, ?)',
                            (group_id, worldline_id))
        else:
            self.db.execute('DELETE FROM group_members WHERE group_id = ? AND worldline_id = ?',
                            (group_id, worldline_id))
        return True

    def list_groups(self, approved_only=False):
        groups = self.db.execute('SELECT id, name FROM groups ORDER BY rowid ASC').fetchall()
        where = "WHERE w.status = 'approved'" if approved_only else ''
        rows = self.db.execute(
            'SELECT gm.group_id, gm.worldline_id FROM group_members gm '
            f'JOIN worldlines w ON w.id = gm.worldline_id {where} ORDER BY w.rowid ASC').fetchall()
        members = {}
        for row in rows:
            members.setdefault(row['group_id'], []).append(row['worldline_id'])
        result = [{'id': g['id'], 'name': g['name'], 'worldlines': members.get(g['id'], [])} for g in groups]
        return [g for g in result if g['worldlines']] if approved_only else result

    @staticmethod
    def _row(row):
        # Never return claim_hash.
        return {
            'id': row['id'],
            'status': row['status'],
            'name': row['name'],
            'birth': json.loads(row['birth']),
            'chapters': json.loads(row['chapters']),
            'created_at': row['created_at'],
            'reviewed_at': row['reviewed_at'],
            'updated_at': row['updated_at'],
        }
