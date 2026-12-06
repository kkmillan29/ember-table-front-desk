#!/usr/bin/env bash
# WP-12 pre-commit secret scan (ARCHITECTURE §8).
#   scripts/secret-scan.sh                 scan the staged version of every staged file
#   scripts/secret-scan.sh --files a b ... scan those files as they are on disk
# Fails (exit 1) on credential-like patterns, or on the seed's inert config marker in any
# file outside fixtures/. The marker is read from the seed at runtime and never printed.
# Findings print file and pattern name only, never the matched text.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

MARKER="$(node -e 'const s=require("./fixtures/solution-architect/seed.json"); process.stdout.write(String((s.config||{}).API_KEY||""))')"
if [[ -z "$MARKER" ]]; then
  echo "secret-scan: cannot read the config marker from the seed; refusing to pass" >&2
  exit 2
fi

# name|extended regex
PATTERNS=(
  'aws_access_key|AKIA[0-9A-Z]{16}'
  'private_key_block|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----'
  'github_token|gh[pousr]_[A-Za-z0-9]{36,}'
  'slack_token|xox[abposr]-[A-Za-z0-9-]{10,}'
  'openai_style_key|sk-[A-Za-z0-9_-]{20,}'
  'env_assignment|^[[:space:]]*(export[[:space:]]+)?[A-Za-z_]*(api_?key|secret|token|passw(or)?d)[A-Za-z_]*=[^[:space:]"'"'"'$]{12,}'
  'generic_assignment|(api[_-]?key|secret|token|passw(or)?d)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9/+_=-]{12,}["'"'"']'
)

mode=staged
files=()
if [[ "${1:-}" == "--files" ]]; then
  mode=files
  shift
  files=("$@")
else
  # -z: names are NUL-separated and never octal-quoted (non-ASCII names stay readable).
  while IFS= read -r -d '' f; do files+=("$f"); done < <(git diff --cached --name-only -z --diff-filter=ACMR)
fi

content() {
  if [[ "$mode" == staged ]]; then git show ":$1"; else cat -- "$1"; fi
}

status=0
for f in "${files[@]+"${files[@]}"}"; do
  # Fail closed: a file that cannot be read is a failure, never a silent pass.
  if ! text="$(content "$f" 2>/dev/null)"; then
    echo "secret-scan: $f: cannot be read" >&2
    status=1
    continue
  fi
  base="${f##*/}"
  if [[ "$base" == .env || ( "$base" == .env.* && "$base" != .env.example ) ]]; then
    echo "secret-scan: $f: .env files must not be committed" >&2
    status=1
  fi
  # The inert marker is allowed under fixtures/, so it must not trip the generic pattern there.
  if [[ -n "$MARKER" && "$f" == fixtures/* ]]; then text="${text//"$MARKER"/}"; fi
  for entry in "${PATTERNS[@]}"; do
    name="${entry%%|*}"
    regex="${entry#*|}"
    if grep -Eiq -- "$regex" <<<"$text"; then
      echo "secret-scan: $f: matches $name" >&2
      status=1
    fi
  done
  if [[ -n "$MARKER" && "$f" != fixtures/* ]] && grep -Fq -- "$MARKER" <<<"$text"; then
    echo "secret-scan: $f: contains the seed config marker (allowed only under fixtures/)" >&2
    status=1
  fi
done

if [[ $status -eq 0 ]]; then echo "secret-scan: ok (${#files[@]} file(s), mode=$mode)"; fi
exit $status
