"""Agentic-SAG2 Zero-Vector Multi-Hop Indexing & Retrieval Engine."""

from .sag2_indexer import (
    chunk_markdown_passages,
    delete_sag2_document,
    rebuild_sag2_corpus,
    reconcile_and_optimize_sag2_corpus,
    sync_sag2_item_background,
    upsert_sag2_document,
)
from .sag2_retriever import (
    JEV_API_URL,
    JEV_MODEL,
    asag2_search,
    build_doc_url,
    get_sag2_data_dir,
    get_sag2_db_path,
    get_sag2_status,
    sag2_corpus_map,
    sag2_read_document,
    sag2_search,
    sag2_site_analytics,
    tokenize_for_fts,
    tokenize_text,
)
from .sync_hook import (
    schedule_sag2_sync,
    sync_sag2_document_now,
)

__all__ = [
    "JEV_API_URL",
    "JEV_MODEL",
    "asag2_search",
    "build_doc_url",
    "chunk_markdown_passages",
    "delete_sag2_document",
    "get_sag2_data_dir",
    "get_sag2_db_path",
    "get_sag2_status",
    "rebuild_sag2_corpus",
    "reconcile_and_optimize_sag2_corpus",
    "sag2_corpus_map",
    "sag2_read_document",
    "sag2_search",
    "sag2_site_analytics",
    "schedule_sag2_sync",
    "sync_sag2_document_now",
    "sync_sag2_item_background",
    "tokenize_for_fts",
    "tokenize_text",
    "upsert_sag2_document",
]
