#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# budget-sync-precheck.sh — Phase 45 「서버 간 예수금 동기화」 켜기 전 확인(D-20) · 읽기 전용
#
# 무엇을 보나(45-RESEARCH 사실 14 의 SQL ① ② ③ 을 Supabase REST 로 옮긴 것 + 옛 빌드 서버 확인):
#   ① KYOBO112 체결 행(기본 2026-11-30 ~ 2026-12-03)을 날짜 · 매수/매도 · 평단 유무로 나눠 「수수료 · 세금 · 손익 모두 0」 행 수
#      — 매수 = −수수료 · 평단 모르는 매도 = −(수수료 + 세금) 이라 비용률이 0 이면 셋 다 0 이 된다(가설 A3). 평단을 아는 매도인데
#        셋 다 0 이면 가설 밖이다.
#   ② dma_journal_cursor — 대상 서버 넷(KB120 · KB117 · KYOBO119 · KYOBO112) 모두 행이 있고 epoch 가 비어 있지 않은지 ·
#      형식(`YYYYMMDD-` + 소문자 16진 32자 · relay `BUDGET_SYNC_EPOCH_RE`) · 서로 다른지.
#      행이 없거나 epoch 가 빈 서버가 낀 계좌는 그 서버 저널에 첫 기록이 적재될 때까지 「기준점 맞추기」 가
#      「체결 기록 확인 전」(BUDGET_SYNC_NOT_READY)으로 거절된다.
#   ③ 대상 계좌(대상 서버를 포함해 켜진 등록 서버 2대 이상)마다, 등록된 대상 서버의 저널 체결 행 계좌번호 문자열이
#      계좌 마스터(dma_accounts) 문자열과 같은지(가정 A1 — 다르면 합산이 0 행이라 동기화가 조용히 아무것도 안 보낸다).
#   ④ 대상 계좌가 옛 빌드 서버(KB121 · KYOBO127)에도 켜진 등록인지 — 그 서버가 relay 에 붙어 있으면 그 계좌는 「기준점 맞추기」
#      를 눌러도 켜지지 않고 「옛 버전이라 받을 수 없어요」 멈춤으로 기록된다(45-04 구 서버 규칙).
#
# 지키는 것:
#   - 읽기 전용 — PostgREST GET 만 쓴다(쓰기 메서드 · RPC 호출 없음).
#   - 비밀 값을 찍지 않는다 — 서비스롤 키는 env 또는 workers/master-sync/.env 에서 읽고, curl 에는 명령줄이 아니라 표준 입력
#     설정(-K -)으로 넘긴다(프로세스 목록에도 남지 않는다). `set -x` 를 쓰지 않는다.
#   - 계좌번호는 끝 4자리만 찍는다(「…1234」). URL 필터에 계좌번호를 넣지 않는다.
#   - 1,000행 넘는 조회는 안정된 정렬(order) + limit/offset 으로 빈 페이지가 나올 때까지 읽는다(교훈 2026-06-10 —
#     PostgREST 기본 상한 1,000행에서 조용히 잘리는 함정).
#   - macOS 기본 bash 3.2 에서 돈다(연관 배열 · mapfile 없음 — 집계는 jq).
#
# 실행: 메인 세션이 운영 DB 를 상대로(45-14 · 사용자 승인 뒤)
#   bash scripts/budget-sync-precheck.sh
# 기간 바꾸기(선택): PRECHECK_ZERO_FROM · PRECHECK_ZERO_TO(① 기간) · PRECHECK_FILL_FROM(③ 체결 행 시작일)
# 필요: curl · jq · column. 결과는 표준 출력 표 · 마지막 줄 PRECHECK-DONE.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

TARGET_SERVERS="KB120 KB117 KYOBO119 KYOBO112"
LEGACY_SERVERS="KB121 KYOBO127"
ZERO_GATEWAY="KYOBO112"
ZERO_FROM="${PRECHECK_ZERO_FROM:-2026-11-30}"
ZERO_TO="${PRECHECK_ZERO_TO:-2026-12-03}"
FILL_FROM="${PRECHECK_FILL_FROM:-2026-11-30}"
PAGE_SIZE=1000
MAX_ROWS=2000000

case "${1:-}" in
  -h|--help)
    sed -n '2,33p' "${BASH_SOURCE[0]}"
    exit 0
    ;;
  "") ;;
  *)
    echo "ERROR: 인자를 받지 않습니다 — 기간은 PRECHECK_* 환경변수로 바꿉니다 (--help)." >&2
    exit 2
    ;;
esac

for bin in curl jq column; do
  command -v "$bin" >/dev/null 2>&1 || { echo "ERROR: ${bin} 이 필요합니다." >&2; exit 1; }
done

# ── 자격증명(smoke-relay.sh 꼴 · 값은 찍지 않는다) ───────────────────────────────

# .env 파일에서 KEY=value 한 줄의 값만 뽑는다(CR · 감싸는 큰따옴표 제거).
env_from_file() {
  local key="$1" file="$2" v
  [[ -f "$file" ]] || return 1
  v="$(grep -E "^${key}=" "$file" | head -1 | cut -d= -f2- | tr -d '\r')"
  v="${v%\"}"; v="${v#\"}"
  [[ -n "$v" ]] || return 1
  printf '%s' "$v"
}

# 자격증명 해석 순서: 환경변수 → workers/master-sync/.env(마스터 동기화의 정본).
load_supabase_env() {
  local envf="${REPO_ROOT}/workers/master-sync/.env"
  if [[ -z "${SUPABASE_URL:-}" ]]; then
    SUPABASE_URL="$(env_from_file SUPABASE_URL "$envf" || true)"
  fi
  if [[ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
    SUPABASE_SERVICE_ROLE_KEY="$(env_from_file SUPABASE_SERVICE_ROLE_KEY "$envf" || true)"
  fi
  if [[ -z "${SUPABASE_URL:-}" ]] || [[ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
    echo "ERROR: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 를 찾지 못했습니다." >&2
    echo "  해결 ①: export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=..." >&2
    echo "  해결 ②: ${envf} 에 두 값을 둡니다(master-sync 워커가 쓰는 파일)." >&2
    return 1
  fi
}

# PostgREST GET 하나. 필터는 --data-urlencode 로 붙인다. 키는 표준 입력 설정으로 넘긴다(명령줄 · 출력 어디에도 없음).
supa_get() {
  local path="$1"; shift
  printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' \
    "$SUPABASE_SERVICE_ROLE_KEY" "$SUPABASE_SERVICE_ROLE_KEY" \
    | curl -fsS -G -K - "${SUPABASE_URL}/rest/v1/${path}" "$@"
}

# 끝까지 페이지로 읽는다 — fetch_all <표> <출력 파일> <필터 …>. 필터에 order= 가 반드시 있어야 한다(안정된 페이지).
fetch_all() {
  local path="$1" out="$2"; shift 2
  local offset=0 page n
  : > "${out}.pages"
  while :; do
    page="$(supa_get "$path" "$@" --data-urlencode "limit=${PAGE_SIZE}" --data-urlencode "offset=${offset}")" || {
      echo "ERROR: ${path} 읽기 실패(offset ${offset})." >&2
      return 1
    }
    n="$(printf '%s' "$page" | jq 'length')"
    [[ "$n" -eq 0 ]] && break
    printf '%s\n' "$page" >> "${out}.pages"
    offset=$((offset + n))
    if [[ "$offset" -gt "$MAX_ROWS" ]]; then
      echo "ERROR: ${path} 가 ${MAX_ROWS} 행을 넘었습니다 — 기간을 줄여 다시 돌리세요." >&2
      return 1
    fi
  done
  jq -s 'add // []' "${out}.pages" > "$out"
  rm -f "${out}.pages"
}

# 표준 입력의 TSV 를 표로(머리줄 포함).
table() { column -t -s "$(printf '\t')"; }

load_supabase_env

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/budget-sync-precheck.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

TARGETS_JSON="$(printf '%s\n' $TARGET_SERVERS | jq -R . | jq -s .)"
LEGACY_JSON="$(printf '%s\n' $LEGACY_SERVERS | jq -R . | jq -s .)"
TARGET_IN="in.($(printf '%s' "$TARGET_SERVERS" | tr ' ' ','))"
WARN_FILE="${TMP_DIR}/warnings"
: > "$WARN_FILE"

# jq 공통 정의 — 계좌번호 끝 4자리 · 비교용 정규화(구분 기호 · 앞 0 제거 — shared budgetSyncKey 와 같은 뜻).
JQ_DEFS='def mask: "…" + (.[-4:]); def norm: (gsub("[-[:space:]]"; "") | sub("^0+"; "")) as $s | if $s == "" then "0" else $s end;'

echo "== 서버 간 예수금 동기화 켜기 전 확인 (읽기 전용 · $(date '+%Y-%m-%d %H:%M %Z')) =="
echo "대상 서버: ${TARGET_SERVERS} · 옛 빌드 서버: ${LEGACY_SERVERS}"
echo

# ── ① KYOBO112 「수수료 · 세금 · 손익 모두 0」 체결 묶음 ───────────────────────────
echo "① ${ZERO_GATEWAY} 체결 행 ${ZERO_FROM} ~ ${ZERO_TO} — 날짜 · 매수/매도 · 평단 유무별 「셋 다 0」"
fetch_all dma_journal_events "${TMP_DIR}/zero.json" \
  --data-urlencode "select=trade_date,side,avg_price,fee_krw,tax_krw,realized_pnl_krw" \
  --data-urlencode "gateway=eq.${ZERO_GATEWAY}" \
  --data-urlencode "notice_type=eq.E" \
  --data-urlencode "trade_date=gte.${ZERO_FROM}" \
  --data-urlencode "trade_date=lte.${ZERO_TO}" \
  --data-urlencode "order=journal_epoch.asc,seq.asc"
{
  printf '날짜\t구분\t평단\t체결 행\t셋 다 0\n'
  jq -r '
    group_by([.trade_date, .side, (.avg_price == 0)])[]
    | [ .[0].trade_date,
        (if .[0].side == "B" then "매수" elif .[0].side == "S" then "매도" else "(빈 값)" end),
        (if .[0].avg_price == 0 then "모름" else "앎" end),
        (length | tostring),
        (map(select(.fee_krw == 0 and .tax_krw == 0 and .realized_pnl_krw == 0)) | length | tostring) ]
    | @tsv' "${TMP_DIR}/zero.json"
} | table
jq -r '
  (length) as $n
  | (map(select(.fee_krw == 0 and .tax_krw == 0 and .realized_pnl_krw == 0)) | length) as $z
  | (map(select(.side == "S" and .avg_price != 0 and .fee_krw == 0 and .tax_krw == 0 and .realized_pnl_krw == 0)) | length) as $known
  | "합계: 체결 \($n)행 · 셋 다 0 \($z)행 · 그중 평단을 아는 매도 \($known)행"' "${TMP_DIR}/zero.json"
KNOWN_SELL_ZERO="$(jq '[.[] | select(.side == "S" and .avg_price != 0 and .fee_krw == 0 and .tax_krw == 0 and .realized_pnl_krw == 0)] | length' "${TMP_DIR}/zero.json")"
ALL_ZERO="$(jq '[.[] | select(.fee_krw == 0 and .tax_krw == 0 and .realized_pnl_krw == 0)] | length' "${TMP_DIR}/zero.json")"
if [[ "$ALL_ZERO" -gt 0 ]]; then
  echo "판단: 셋 다 0 행이 있다 — 매수 · 평단 모르는 매도뿐이면 비용률 미설정 가설(A3)과 맞는다. ${ZERO_GATEWAY} 대상 계좌의 수수료 · 매도세를 계좌 메뉴에서 확인한다(이 스크립트는 서버 계좌 설정을 읽지 않는다)."
  echo "①: ${ZERO_GATEWAY} 셋 다 0 체결 ${ALL_ZERO}행 — 비용률 확인 필요" >> "$WARN_FILE"
fi
if [[ "$KNOWN_SELL_ZERO" -gt 0 ]]; then
  echo "판단: 평단을 아는 매도인데 셋 다 0 인 행이 있다 — 비용률 미설정만으로는 설명되지 않는다(가설 A3 밖 · gh-trade 에 묻는다)."
  echo "①: 평단을 아는 매도 셋 다 0 ${KNOWN_SELL_ZERO}행 — 가설 밖" >> "$WARN_FILE"
fi
echo

# ── ② 저널 커서 epoch ──────────────────────────────────────────────────────────
echo "② 저널 커서(dma_journal_cursor) — 행 · epoch 형식 · 서로 다름"
fetch_all dma_journal_cursor "${TMP_DIR}/cursor.json" \
  --data-urlencode "select=gateway,journal_epoch,last_seq,updated_at" \
  --data-urlencode "order=gateway.asc"
{
  printf '서버\t행\tepoch(앞 13자)\t형식\t같은 epoch 서버\tlast_seq\n'
  jq -r --argjson targets "$TARGETS_JSON" '
    . as $rows
    | $targets[] as $g
    | ($rows | map(select(.gateway == $g)) | .[0]) as $r
    | if $r == null then [$g, "없음", "-", "-", "-", "-"]
      else
        ($r.journal_epoch // "") as $e
        | [ $g, "있음",
            (if $e == "" then "(빈 값)" else ($e[0:13] + "…") end),
            (if ($e | test("^[0-9]{8}-[0-9a-f]{32}$")) then "ok" else "형식 밖" end),
            ([ $rows[] | select(.gateway != $g and (.gateway as $x | $targets | index($x)) != null and .journal_epoch == $e and $e != "") | .gateway ] | if length == 0 then "-" else join(",") end),
            ($r.last_seq | tostring) ]
      end
    | @tsv' "${TMP_DIR}/cursor.json"
} | table
jq -r --argjson targets "$TARGETS_JSON" '
  . as $rows
  | $targets[] as $g
  | ($rows | map(select(.gateway == $g)) | .[0]) as $r
  | if $r == null or (($r.journal_epoch // "") == "") then
      "②: \($g) 커서 행 없음 또는 epoch 빈 값 — 그 서버 저널에 첫 기록이 적재될 때까지 그 서버가 낀 계좌의 기준점 맞추기는 「체결 기록 확인 전」 으로 거절된다"
    elif ($r.journal_epoch | test("^[0-9]{8}-[0-9a-f]{32}$")) | not then
      "②: \($g) epoch 형식 밖 — 그 서버를 출처로 한 증감은 다른 서버가 거부한다(gh-trade 에 알린다)"
    elif ([ $rows[] | select(.gateway != $g and (.gateway as $x | $targets | index($x)) != null and .journal_epoch == $r.journal_epoch) ] | length) > 0 then
      "②: \($g) epoch 가 다른 대상 서버와 같다 — 그 두 서버 계좌는 「주문 기록 식별자가 같아요」 로 멈춘다"
    else empty end' "${TMP_DIR}/cursor.json" | tee -a "$WARN_FILE"
echo

# ── ③ 대상 계좌의 저널 계좌번호 문자열 = 계좌 마스터 ───────────────────────────────
echo "③ 대상 계좌 — 저널 체결 계좌번호 문자열이 계좌 마스터와 같은가(${FILL_FROM} 이후 체결 행)"
fetch_all dma_account_servers "${TMP_DIR}/links.json" \
  --data-urlencode "select=broker,account_no,server_key" \
  --data-urlencode "state=eq.active" \
  --data-urlencode "order=dma_user_id.asc,broker.asc,account_no.asc,server_key.asc"
fetch_all dma_accounts "${TMP_DIR}/master.json" \
  --data-urlencode "select=broker,account_no" \
  --data-urlencode "order=broker.asc,account_no.asc"
fetch_all dma_journal_events "${TMP_DIR}/fills.json" \
  --data-urlencode "select=gateway,account_no" \
  --data-urlencode "notice_type=eq.E" \
  --data-urlencode "gateway=${TARGET_IN}" \
  --data-urlencode "trade_date=gte.${FILL_FROM}" \
  --data-urlencode "order=gateway.asc,journal_epoch.asc,seq.asc"

# 대상 계좌 = (증권사, 계좌번호) 의 켜진 등록 서버가 2대 이상이고 그중 대상 서버가 있다. 행 = 계좌 × 등록된 대상 서버.
jq --argjson targets "$TARGETS_JSON" --argjson legacy "$LEGACY_JSON" \
   --slurpfile master "${TMP_DIR}/master.json" --slurpfile fills "${TMP_DIR}/fills.json" "${JQ_DEFS}"'
  ($master[0]) as $m
  | ($fills[0] | group_by([.gateway, .account_no]) | map({ gateway: .[0].gateway, account_no: .[0].account_no, n: length })) as $f
  | group_by([.broker, .account_no])
  | map({ broker: .[0].broker, account_no: .[0].account_no, servers: (map(.server_key) | unique) })
  | map(select((.servers | length) >= 2 and ([.servers[] | select(. as $s | $targets | index($s))] | length) > 0))
  | map(. as $a
      | { broker: $a.broker, account_no: $a.account_no,
          masterExact: ([ $m[] | select(.broker == $a.broker and .account_no == $a.account_no) ] | length > 0),
          legacy: [ $a.servers[] | select(. as $s | $legacy | index($s)) ],
          rows: [ $a.servers[] | select(. as $s | $targets | index($s)) | . as $g
                  | { server: $g,
                      exact: ([ $f[] | select(.gateway == $g and .account_no == $a.account_no) | .n ] | add // 0),
                      normOnly: ([ $f[] | select(.gateway == $g and .account_no != $a.account_no and (.account_no | norm) == ($a.account_no | norm)) | .n ] | add // 0) } ] })' \
  "${TMP_DIR}/links.json" > "${TMP_DIR}/targets.json"

TARGET_COUNT="$(jq 'length' "${TMP_DIR}/targets.json")"
echo "대상 계좌 ${TARGET_COUNT}개"
{
  printf '증권사\t계좌\t마스터 문자열\t서버\t같은 문자열 체결\t모양만 다른 체결\t판단\n'
  jq -r "${JQ_DEFS}"'
    .[] | . as $a | .rows[]
    | [ $a.broker, ($a.account_no | mask),
        (if $a.masterExact then "같음" else "없음" end),
        .server, (.exact | tostring), (.normOnly | tostring),
        (if .normOnly > 0 then "다름 — 합산 0 행 위험"
         elif $a.masterExact | not then "마스터에 같은 문자열 없음"
         elif .exact > 0 then "ok"
         else "체결 없음 — 다음 장 첫 체결에서 확인" end) ]
    | @tsv' "${TMP_DIR}/targets.json"
} | table
jq -r "${JQ_DEFS}"'
  .[] | . as $a | .rows[]
  | if .normOnly > 0 then "③: \($a.broker) \($a.account_no | mask) · \(.server) 저널 계좌번호가 마스터와 모양만 다르다(\(.normOnly)행) — 그대로 켜면 그 서버 체결이 전달되지 않는다"
    elif ($a.masterExact | not) then "③: \($a.broker) \($a.account_no | mask) 계좌 마스터에 같은 문자열이 없다"
    else empty end' "${TMP_DIR}/targets.json" | tee -a "$WARN_FILE"
NOFILL="$(jq '[.[] | .rows[] | select(.exact == 0 and .normOnly == 0)] | length' "${TMP_DIR}/targets.json")"
if [[ "$NOFILL" -gt 0 ]]; then
  echo "참고: 체결이 없는 (계좌, 서버) ${NOFILL}건은 문자열 일치를 여기서 증명하지 못한다 — UAT (가) 첫 항목(한 서버 체결 뒤 다른 서버 예수금이 따라옴)이 실증이다."
fi
echo

# ── ④ 옛 빌드 서버에도 등록된 대상 계좌 ─────────────────────────────────────────────
echo "④ 옛 빌드 서버(${LEGACY_SERVERS})에도 켜진 등록인 대상 계좌"
LEGACY_COUNT="$(jq '[.[] | select((.legacy | length) > 0)] | length' "${TMP_DIR}/targets.json")"
if [[ "$LEGACY_COUNT" -eq 0 ]]; then
  echo "없음"
else
  {
    printf '증권사\t계좌\t옛 빌드 서버\n'
    jq -r "${JQ_DEFS}"'.[] | select((.legacy | length) > 0) | [ .broker, (.account_no | mask), (.legacy | join(",")) ] | @tsv' \
      "${TMP_DIR}/targets.json"
  } | table
  echo "판단: 그 서버가 relay 에 붙어 있으면 이 계좌는 「기준점 맞추기」 를 눌러도 켜지지 않고 「… 옛 버전이라 받을 수 없어요」 멈춤으로 기록된다 — 켜려면 그 서버에서 계좌를 빼거나 서버를 올린다."
  echo "④: 옛 빌드 서버에도 등록된 대상 계좌 ${LEGACY_COUNT}개" >> "$WARN_FILE"
fi
echo

# ── 요약 ──────────────────────────────────────────────────────────────────────
WARN_COUNT="$(grep -c . "$WARN_FILE" || true)"
echo "== 요약: 주의 ${WARN_COUNT}건 =="
if [[ "$WARN_COUNT" -gt 0 ]]; then
  cat "$WARN_FILE"
fi
echo "계좌 메뉴에서 따로 확인: 대상 계좌 서버별 예수금 ≠ 0(0 = 미설정 서버는 동기화 대상에서 빠진다) · 수수료 · 매도세 ≠ 0."
echo "PRECHECK-DONE"
