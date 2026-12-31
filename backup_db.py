"""Online SQLite backup for TerraHerd (round 13).

Uses SQLite's online backup API (``Connection.backup``) so a consistent
snapshot is taken even while the API is writing (WAL mode included). Backups
land in ``backups/`` (git-ignored) and are verified with ``PRAGMA
integrity_check`` before being kept. Old snapshots beyond ``--keep`` are pruned.

Usage:
    python backup_db.py [--db PATH] [--out-dir backups] [--keep 14]

Schedule it with cron / Task Scheduler, e.g. hourly:
    0 * * * * cd /srv/terraherd && .venv/bin/python backup_db.py
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT / "src") not in sys.path:
    sys.path.insert(0, str(ROOT / "src"))

from cropwise.config import BACKUP_DIR  # noqa: E402
from cropwise.database import database_path  # noqa: E402

DEFAULT_KEEP = 14


def _candidate_name(db_path: Path, out_dir: Path) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    target = out_dir / f"{db_path.stem}-{stamp}.db"
    counter = 1
    while target.exists():
        target = out_dir / f"{db_path.stem}-{stamp}-{counter}.db"
        counter += 1
    return target


def prune_backups(out_dir: Path, stem: str, keep: int) -> list[Path]:
    """Delete the oldest ``<stem>-*.db`` snapshots beyond ``keep`` (0 = keep all)."""
    if keep <= 0:
        return []
    snapshots = sorted(out_dir.glob(f"{stem}-*.db"), key=lambda p: (p.stat().st_mtime, p.name))
    removed: list[Path] = []
    while len(snapshots) > keep:
        old = snapshots.pop(0)
        try:
            old.unlink()
            removed.append(old)
        except OSError:
            pass
    return removed


def backup_database(
    db_path: str | os.PathLike[str] | None = None,
    out_dir: str | os.PathLike[str] | None = None,
    keep: int = DEFAULT_KEEP,
) -> Path:
    """Take a verified online backup and return the snapshot path.

    Raises ``FileNotFoundError`` when the source database does not exist and
    ``RuntimeError`` when the snapshot fails SQLite's integrity check.
    """
    source_path = Path(db_path) if db_path else database_path()
    if not source_path.exists():
        raise FileNotFoundError(f"Database not found: {source_path}")
    target_dir = Path(out_dir) if out_dir else BACKUP_DIR
    target_dir.mkdir(parents=True, exist_ok=True)
    target = _candidate_name(source_path, target_dir)

    src = sqlite3.connect(str(source_path), timeout=10.0)
    dest = sqlite3.connect(str(target))
    try:
        src.backup(dest)
        dest.commit()
        check = dest.execute("PRAGMA integrity_check").fetchone()
        integrity = check[0] if check else "unknown"
    finally:
        dest.close()
        src.close()

    if integrity != "ok":
        try:
            target.unlink()
        except OSError:
            pass
        raise RuntimeError(f"Backup integrity check failed: {integrity}")

    prune_backups(target_dir, source_path.stem, keep)
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Take a verified online SQLite backup of the TerraHerd database.")
    parser.add_argument("--db", dest="db_path", default=None, help="Source database (default: cropwise.db or CROPWISE_DB_PATH)")
    parser.add_argument("--out-dir", dest="out_dir", default=None, help=f"Destination directory (default: {BACKUP_DIR})")
    parser.add_argument("--keep", type=int, default=DEFAULT_KEEP, help="Number of recent snapshots to keep (0 = keep all)")
    args = parser.parse_args(argv)

    try:
        target = backup_database(args.db_path, args.out_dir, keep=args.keep)
    except (FileNotFoundError, RuntimeError, sqlite3.Error, OSError) as exc:
        print(f"Backup failed: {exc}", file=sys.stderr)
        return 1
    size_kb = target.stat().st_size / 1024.0
    print(f"Backup written: {target} ({size_kb:.1f} KB, integrity ok)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
