#!/usr/bin/env bash
# Purpose: PUT one screenshot to the signed upload URL returned by Linear prepare_attachment_upload, immediately and with
#          the returned headers verbatim (the URL expires in 60 seconds, so do this right after the prepare call).
# Usage:   upload-attachment.sh size <file>                      print the exact byte size (input of prepare_attachment_upload)
#          upload-attachment.sh put <file> <prepare.json> [--apply]   prepare.json = the prepare_attachment_upload result saved as
#          JSON ({"assetUrl":..,"uploadRequest":{"url":..,"headers":{..} or [{"name"|"key":..,"value":..}]}}). DRY-RUN unless --apply.
# Output:  size, URL host, header NAMES; with --apply the HTTP status. Exit 0 = 2xx, 1 = rejected (403 = stale URL or bad header:
#          call prepare_attachment_upload again for a fresh URL, never retry the old one), 2 = missing file/tool, 64 = usage.
# Never: prints the signed URL, query string or header values; transforms the file (no base64); retries; touches anything else.
set -euo pipefail
case "${1:-}" in -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;; esac
usage() { echo "usage: upload-attachment.sh size <file> | put <file> <prepare.json> [--apply]" >&2; exit 64; }
CMD="${1:-}"; [ -n "$CMD" ] || usage; shift
case "$CMD" in
  size) [ $# -eq 1 ] || usage; [ -f "$1" ] || { echo "no such file: $1" >&2; exit 2; }; wc -c < "$1" | tr -d ' '; exit 0 ;;
  put) ;;
  *) usage ;;
esac
[ $# -ge 2 ] || usage
FILE="$1"; JSON="$2"; shift 2; APPLY=0
while [ $# -gt 0 ]; do case "$1" in --apply) APPLY=1; shift ;; *) echo "unknown arg: $1" >&2; exit 64 ;; esac; done
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 2; }
[ -f "$JSON" ] || { echo "no such file: $JSON" >&2; exit 2; }
command -v node >/dev/null && command -v curl >/dev/null || { echo "node and curl are required" >&2; exit 2; }
WORK="$(mktemp -d "${TMPDIR:-$HOME}/linup-XXXXXX")"; trap 'rm -rf "$WORK"' EXIT
CFG="$WORK/curl.cfg"
# node reads the JSON and writes a curl config (values stay out of argv and out of the output); stdout = host + header names.
INFO="$(node -e '
const fs=require("fs");const [jsonPath,cfgPath]=process.argv.slice(1);
const j=JSON.parse(fs.readFileSync(jsonPath,"utf8"));const r=j.uploadRequest||j;
if(!r||!r.url){console.error("no uploadRequest.url in the JSON");process.exit(3)}
let h=r.headers||{};if(Array.isArray(h))h=Object.fromEntries(h.map(x=>[x.name||x.key,x.value]));
const q=s=>JSON.stringify(String(s));
let cfg="url = "+q(r.url)+"\nrequest = \"PUT\"\n";
for(const [k,v] of Object.entries(h))cfg+="header = "+q(k+": "+v)+"\n";
fs.writeFileSync(cfgPath,cfg,{mode:0o600});
console.log("host="+new URL(r.url).host+" headers="+Object.keys(h).join(","));
' "$JSON" "$CFG")" || { echo "cannot read upload request from $JSON" >&2; exit 2; }
SIZE="$(wc -c < "$FILE" | tr -d ' ')"
echo "file=$(basename "$FILE") size=$SIZE $INFO"
if [ "$APPLY" -eq 0 ]; then echo "DRY-RUN: nothing sent. Re-run with --apply right after prepare_attachment_upload (60 s window)."; exit 0; fi
CODE="$(curl -sS -o /dev/null -w '%{http_code}' --config "$CFG" --upload-file "$FILE" --max-time 60)" || { echo "curl failed" >&2; exit 1; }
echo "http_status=$CODE"
case "$CODE" in 2??) echo "uploaded. Next: create_attachment_from_upload with the assetUrl."; exit 0 ;;
  403) echo "403: stale URL or wrong header. Call prepare_attachment_upload again for a fresh URL." >&2; exit 1 ;;
  *) echo "upload rejected (http $CODE). Call prepare_attachment_upload again." >&2; exit 1 ;; esac
