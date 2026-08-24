#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cp "$ROOT/ORIGINAL_COPY" "$ROOT/MODIFIED_FILE"
printf '%s\n' 'ROLLBACK_OK: MODIFIED_FILE restored from ORIGINAL_COPY'
