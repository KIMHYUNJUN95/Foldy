#!/usr/bin/env bash
set -euo pipefail

# Usage (회사 지정 필수 — 2026-12-01):
#   BEDS24_WEBHOOK_SECRET=... bash scripts/dev/beds24-backfill-room-master.sh <organization-uuid> [propertyId,propertyId]

SECRET="${BEDS24_WEBHOOK_SECRET:-}"
if [ -z "$SECRET" ]; then
  echo "BEDS24_WEBHOOK_SECRET is required"
  exit 1
fi

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
ORG_ID="${1:-}"
if [ -z "$ORG_ID" ]; then
  echo "organization uuid is required: bash scripts/dev/beds24-backfill-room-master.sh <organization-uuid> [propertyId,...]"
  exit 1
fi
PROPERTY_IDS="${2:-}"

# 쿼리 값은 퍼센트 인코딩해서 붙인다(쉼표 · 공백 · & 등이 섞여도 다른 매개변수로 새지 않게).
urlencode() {
  local raw="$1" out="" ch i
  for (( i = 0; i < ${#raw}; i++ )); do
    ch="${raw:i:1}"
    case "$ch" in
      [a-zA-Z0-9.~_-]) out+="$ch" ;;
      *) out+=$(printf '%%%02X' "'$ch") ;;
    esac
  done
  printf '%s' "$out"
}

QUERY="?organizationId=$(urlencode "$ORG_ID")"
if [ -n "$PROPERTY_IDS" ]; then
  QUERY="${QUERY}&propertyId=$(urlencode "$PROPERTY_IDS")"
fi

curl -sS \
  -X POST \
  -H "x-beds24-webhook-secret: $SECRET" \
  "${BASE_URL}/api/dev/beds24/backfill-room-master${QUERY}"
