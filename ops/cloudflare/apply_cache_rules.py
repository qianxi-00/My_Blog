#!/usr/bin/env python3
"""Apply declarative Cloudflare Cache Rules (`ops/cloudflare/cache-rules.json`).

Reads credentials strictly from environment variables (NEVER hardcoded):
  - CF_ZONE_ID
  - CF_API_TOKEN  (needs Zone -> Cache Rules -> Edit permission)

Usage:
  python3 ops/cloudflare/apply_cache_rules.py --dry-run
  CF_ZONE_ID=... CF_API_TOKEN=... python3 ops/cloudflare/apply_cache_rules.py --apply
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_RULES_FILE = Path(__file__).resolve().parent / "cache-rules.json"
CF_API_BASE = "https://api.cloudflare.com/client/v4"


def main() -> int:
    parser = argparse.ArgumentParser(description="Apply Cloudflare Cache Ruleset for blog.qianxi7988.me")
    parser.add_argument("--rules", type=Path, default=DEFAULT_RULES_FILE, help="Path to cache-rules.json")
    parser.add_argument("--apply", action="store_true", help="Actually PUT ruleset to Cloudflare API")
    parser.add_argument("--dry-run", action="store_true", help="Validate and print payload without API call")
    args = parser.parse_args()

    if not args.rules.is_file():
        print(f"ERROR: rules file not found: {args.rules}", file=sys.stderr)
        return 1

    payload = json.loads(args.rules.read_text(encoding="utf-8"))
    rules = payload.get("rules") or []
    if not isinstance(rules, list) or not rules:
        print("ERROR: cache-rules.json must contain a non-empty 'rules' list", file=sys.stderr)
        return 1

    zone_id = os.environ.get("CF_ZONE_ID", "").strip()
    api_token = os.environ.get("CF_API_TOKEN", "").strip()
    endpoint = f"{CF_API_BASE}/zones/{zone_id or '<CF_ZONE_ID>'}/rulesets/phases/http_request_cache_settings/entrypoint"

    if args.dry_run or not args.apply:
        print(f"[dry-run] PUT {endpoint}")
        print(f"[dry-run] {len(rules)} rules validated:")
        for idx, r in enumerate(rules, 1):
            print(f"  {idx}. {r.get('description')} (enabled={r.get('enabled')})")
        if not args.apply:
            print("Pass --apply with CF_ZONE_ID and CF_API_TOKEN set to push live.")
        return 0

    if not zone_id or not api_token:
        print("ERROR: CF_ZONE_ID and CF_API_TOKEN env vars are required with --apply", file=sys.stderr)
        return 1

    body = json.dumps(
        {
            "name": payload.get("name", "blog-cache-rules"),
            "description": payload.get("description", ""),
            "rules": rules,
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        endpoint,
        data=body,
        method="PUT",
        headers={
            "Authorization": f"Bearer {api_token}",
            "Content-Type": "application/json",
            "User-Agent": "my-blog-ops/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            resp_data = json.loads(resp.read().decode("utf-8"))
            if resp_data.get("success"):
                rid = (resp_data.get("result") or {}).get("id")
                print(f"CLOUDFLARE_CACHE_RULES_OK ruleset_id={rid} count={len(rules)}")
                return 0
            print(f"ERROR: Cloudflare API returned failure: {resp_data.get('errors')}", file=sys.stderr)
            return 1
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"ERROR: Cloudflare HTTP {exc.code}: {err_body}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"ERROR: request failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
