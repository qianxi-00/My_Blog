"""Real-time Incremental SAG2 Inverted Index Sync Hooks.

Provides:
- `sync_sag2_document_now(doc_type, doc_id)`: best-effort synchronous wrapper around
  `upsert_sag2_document` (which automatically deletes unpublished/hidden/removed items),
  catching and logging all errors so callers never fail.
- `schedule_sag2_sync(doc_type, doc_id)`: non-blocking, deduplicated background scheduler
  using `asyncio.get_running_loop().create_task(...)` + `asyncio.to_thread(...)` with
  per-`(doc_type, doc_id)` in-flight coalescing so rapid edits collapse cleanly.
  Can be disabled in tests via `DISABLE_SAG2_AUTO_SYNC=1` (or `SAG2_DISABLE_AUTO_SYNC=1`).
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

from .sag2_indexer import resolve_source_db_path, upsert_sag2_document
from .sag2_retriever import get_sag2_data_dir, normalize_doc_type

logger = logging.getLogger(__name__)

_STATE_LOCK = threading.Lock()
_IN_FLIGHT: Set[Tuple[str, int]] = set()
_PENDING_RERUN: Dict[Tuple[str, int], Tuple[Optional[str | Path], Optional[str | Path]]] = {}
_BACKGROUND_TASKS: Set[asyncio.Task[Any]] = set()


def _is_auto_sync_disabled() -> bool:
    for env_key in ("DISABLE_SAG2_AUTO_SYNC", "SAG2_DISABLE_AUTO_SYNC"):
        val = os.getenv(env_key, "").strip().lower()
        if val in ("1", "true", "yes", "on"):
            return True
    return False


def sync_sag2_document_now(
    doc_type: str,
    doc_id: int,
    *,
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Best-effort synchronous incremental SAG2 sync for a single document.

    Never raises; returns a result dict (`{"ok": ...}`).
    """
    try:
        dtype = normalize_doc_type(doc_type)
        if not dtype:
            return {"ok": False, "error": f"Unsupported doc_type: {doc_type}"}
        did = int(doc_id)
        if did <= 0:
            return {"ok": False, "error": f"Invalid doc_id: {doc_id}"}

        src_path = resolve_source_db_path(source_db_path)
        if not src_path.is_file():
            return {
                "ok": False,
                "skipped": True,
                "reason": "source_db_missing",
                "doc_type": dtype,
                "doc_id": did,
            }

        sag2_dir = get_sag2_data_dir(data_dir)
        if not sag2_dir.exists() and not (
            sag2_dir.parent.exists() and os.access(sag2_dir.parent, os.W_OK)
        ):
            return {
                "ok": False,
                "skipped": True,
                "reason": "sag2_dir_not_writable",
                "doc_type": dtype,
                "doc_id": did,
            }

        return upsert_sag2_document(
            dtype,
            did,
            source_db_path=src_path,
            data_dir=sag2_dir,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("sync_sag2_document_now(%s, %s) failed: %s", doc_type, doc_id, exc)
        return {
            "ok": False,
            "error": str(exc),
            "doc_type": str(doc_type),
            "doc_id": doc_id,
        }


def schedule_sag2_sync(
    doc_type: str,
    doc_id: int,
    *,
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
) -> None:
    """Schedule a non-blocking, coalesced background SAG2 sync for `(doc_type, doc_id)`.

    If a sync for the same `(doc_type, doc_id)` is already in-flight, records a single
    pending catch-up pass so rapid consecutive edits coalesce cleanly without dropping
    the latest state or spawning redundant tasks.
    """
    if _is_auto_sync_disabled():
        return

    try:
        dtype = normalize_doc_type(doc_type)
        did = int(doc_id)
    except Exception:
        return
    if not dtype or did <= 0:
        return

    key = (dtype, did)
    with _STATE_LOCK:
        if key in _IN_FLIGHT:
            _PENDING_RERUN[key] = (source_db_path, data_dir)
            return
        _IN_FLIGHT.add(key)

    def _run_coalesced_sync(
        init_src: Optional[str | Path],
        init_dir: Optional[str | Path],
    ) -> None:
        cur_src, cur_dir = init_src, init_dir
        try:
            while True:
                sync_sag2_document_now(
                    dtype,
                    did,
                    source_db_path=cur_src,
                    data_dir=cur_dir,
                )
                with _STATE_LOCK:
                    nxt = _PENDING_RERUN.pop(key, None)
                    if nxt is None:
                        _IN_FLIGHT.discard(key)
                        break
                    cur_src, cur_dir = nxt
        except Exception as exc:  # noqa: BLE001
            logger.warning("Background SAG2 sync loop failed for %s:%s: %s", dtype, did, exc)
            with _STATE_LOCK:
                _PENDING_RERUN.pop(key, None)
                _IN_FLIGHT.discard(key)

    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop is not None:
        async def _async_runner() -> None:
            cur_src, cur_dir = source_db_path, data_dir
            try:
                while True:
                    await asyncio.to_thread(
                        sync_sag2_document_now,
                        dtype,
                        did,
                        source_db_path=cur_src,
                        data_dir=cur_dir,
                    )
                    with _STATE_LOCK:
                        nxt = _PENDING_RERUN.pop(key, None)
                        if nxt is None:
                            _IN_FLIGHT.discard(key)
                            break
                        cur_src, cur_dir = nxt
            except Exception as exc:  # noqa: BLE001
                logger.warning("Async SAG2 sync task failed for %s:%s: %s", dtype, did, exc)
                with _STATE_LOCK:
                    _PENDING_RERUN.pop(key, None)
                    _IN_FLIGHT.discard(key)

        try:
            task = loop.create_task(_async_runner(), name=f"sag2-sync-{dtype}-{did}")
            _BACKGROUND_TASKS.add(task)
            task.add_done_callback(_BACKGROUND_TASKS.discard)
            return
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed scheduling asyncio SAG2 sync for %s:%s: %s", dtype, did, exc)
            with _STATE_LOCK:
                _PENDING_RERUN.pop(key, None)
                _IN_FLIGHT.discard(key)
            return

    try:
        t = threading.Thread(
            target=_run_coalesced_sync,
            args=(source_db_path, data_dir),
            name=f"sag2-sync-{dtype}-{did}",
            daemon=True,
        )
        t.start()
    except Exception as exc:  # noqa: BLE001
        logger.warning("Failed spawning SAG2 sync thread for %s:%s: %s", dtype, did, exc)
        with _STATE_LOCK:
            _PENDING_RERUN.pop(key, None)
            _IN_FLIGHT.discard(key)
