#!/usr/bin/env bash
set -euo pipefail

: "${BRAGBOX_D1_ID:?Set BRAGBOX_D1_ID to the Cloudflare D1 database ID.}"
: "${BRAGBOX_SITE_URL:?Set BRAGBOX_SITE_URL to the HTTPS origin of the Worker.}"

# Provision the named bucket separately. Deploy with the account's existing binding.
pnpm build:workers
pnpm exec cf d1 migrations apply "$BRAGBOX_D1_ID" --dir deploy/cloudflare/migrations
pnpm exec cf deploy --prebuilt --no-provision "$@"
