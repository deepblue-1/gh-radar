---
status: done
from: gh-trade
from_commit: aaca8e4d
from_branch: master
date: 2026-12-03
fbs_sync_marker: dcf612e0
done_commit: 2c4b9644  # Phase 45 마지막 배포 코드 커밋(DB · relay · server · webapp 2026-12-04 배포) · 12-04 02:40 KST 계좌 4개 켬(KB …7101 · …2101 · 교보 …8101 · …3302) · 회신 노트 ../gh-trade/docs/inbox/from-gh-radar/261204-budget-sync-relay-cadence.md
---
<!-- radar-handoff.sh 가 이 파일을 복사해 이중 중괄호 토큰을 치환한다. 처리한 gh-radar 세션은 status 를 done 으로 바꾸고 done_commit 을 채워 커밋한다(경로 지정 add). -->

# gh-trade → gh-radar 인계 — 2026-12-03

## 바뀐 것

**상태: 확정본(gh-trade Phase 53 구현 완료, 2026-12-03).** 같은 slug 의 예고본(구현 전, vtable 예상값)을 이 노트가 통째로 대체한다. 칸 이름 · 타입 · code 번호 · 판정 순서는 예고본(gh-radar-17 합의본)과 같고, **vtable 슬롯은 `server/scripts/expected-vtable.txt` 로 확정됐다 — 예고본의 예상값과 모두 같다.** MsgType · Envelope 슬롯 · 기존 필드 · 기존 code 는 무변경이고 전부 말미 append 다.

- **와이어 커밋(= 생성물 재동기화 기준 커밋):** `b80f3117dc4c28c34f6352d09c3e32813879843f`(짧은 해시 `b80f3117` — gh-trade 53-01 Task 2). 이 뒤로 `.fbs` 는 바뀌지 않았다(`git log -1 --format=%H -- server/src/protocol/StockDMA.fbs` 가 이 해시)
- 동작 정본 `docs/features/account-budget.md` ⑧ · 와이어 정본 `server/docs/protocol.md` 44 · 86 · 87 행(이 두 문서 갱신 커밋 `aaca8e4d` — 53-04 Task 1)

**요청 44 `AdminCommandReq` — op 11 `AdjustAccountBudget`** (키는 `account.account_no` 정규화 값, `user_id` · `password` 는 읽지 않는다)

| 칸 | 타입 | vtable(확정) | 뜻 |
|----|------|--------------|-----|
| `budget_delta_krw` | long | 32 | 부호 있는 증감(원) — 출처 서버 저널 E 레코드 `realized_pnl_krw` 합 |
| `budget_sync_epoch` | string | 34 | 출처 서버 저널 epoch — `YYYYMMDD-` + 소문자 16진 32자(41바이트) 엄격 |
| `budget_sync_seq` | ulong | 36 | 「여기까지」 seq(그 epoch 의 seq 공간) — 0 ~ INT64_MAX |
| `budget_sync_prev_seq` | ulong | 38 | relay 가 아는 서버 위치(「여기부터」 대조) — 위치 설정에서는 읽지 않는다 |
| `budget_sync_set` | bool | 40 | 참 = 위치 설정 전용(위치 = `budget_sync_seq`, 증감 0 필수) |

**응답 86 `AdminCommandResp` 말미**

| 칸 | 타입 | vtable(확정) | 뜻 |
|----|------|--------------|-----|
| `budget_sync_epoch` | string | 14 | op 11 응답에만, 요청의 출처 epoch 에코. **칸이 있으면 「위치 있음」** — 위치 없음 · 형식 거부에는 싣지 않는다 |
| `budget_sync_seq` | ulong | 16 | 반영 뒤 또는 현재 위치(relay 는 이 다음 seq 부터 읽는다) |
| `budget_krw` | ulong | 18 | 반영 뒤 또는 현재 한도(원) |

seq · 한도가 0 이면 FlatBuffers 기본값이라 바이트에 안 실릴 수 있다 — 「위치 있음」 판정은 `budget_sync_epoch` 칸 존재로만 한다. 86 의 `users_rev` 는 현재 값 그대로다(op 11 은 올리지 않는다).

**87 말미**

| 테이블 · 칸 | 타입 | vtable(확정) | 뜻 |
|-------------|------|--------------|-----|
| 새 테이블 `AdminBudgetSyncPos.epoch` | string | 4 | 출처 서버 저널 epoch |
| 새 테이블 `AdminBudgetSyncPos.seq` | ulong | 6 | 그 epoch 에서 마지막으로 반영한 seq |
| `AdminAccount.budget_sync` | [AdminBudgetSyncPos] | 24 | 계좌 행의 위치 목록. 같은 account_no 전 행 같은 값(첫 행을 읽으면 된다). **길이 0 = 위치 없음** — 새 서버는 위치 없는 행도 길이 0 벡터를 싣는다. 44 의 `account` 입력에서는 읽지 않는다 |
| `AdminUsersSnapshot.journal_epoch` | string | 8 | **칸 없음(null) = 구 서버 · 빈 문자열 = 새 서버인데 저널 안 열림 · 값 = 그 서버 자기 epoch** — 새 서버는 빈 문자열도 반드시 칸을 만든다 |

**AdminCode 말미 append** (분기는 code 로 — message 는 표시용, 문구는 `net/AdminProto.cpp` `AdminCodeMessage` 원문)

| code | 이름 | 86 message | relay 동작 |
|------|------|------------|-----------|
| 14 | BUDGET_SYNC_NO_POSITION | 「예수금 동기화 위치 없음 — 위치 설정이 먼저 필요합니다」 | 「기준점 맞추기 필요」 로 멈춤 |
| 15 | BUDGET_SYNC_SELF_EPOCH | 「자기 서버 저널의 증감은 반영하지 않습니다」 | 레지스트리 오설정 — 묶음 멈춤 + 경고 |
| 16 | BUDGET_SYNC_NO_JOURNAL | 「이 서버 저널이 열리지 않아 예수금 동기화를 받을 수 없습니다」 | 그 서버만 대기 후 재시도 |
| 17 | BUDGET_SYNC_POS_MISMATCH | 「예수금 동기화 위치 불일치 — 응답의 위치부터 다시 합산하세요」 | 돌려준 위치부터 다시 합산 |

기존 code 그대로: 1 은 relay 입력 오류(아래 고정 문구 셋 — relay 버그) · 5 계좌번호 오류 · 8 그 서버에 없는 계좌 · 11 사용자 세션 연결 · 10 은 도달 불가 방어선(편집 락 증거 불일치 — code 10 기본 문구).

**고정 문구 원문(`net/AdminProto.h` `kAdminBudgetSync…Message` 여덟 — 바이트 그대로)**

- code 1: 「예수금 동기화 epoch 형식 오류(YYYYMMDD-32hex)」 — epoch 칸 없음 · 빈 값 · 형식 밖
- code 1: `예수금 동기화 seq 범위 밖(0~9223372036854775807)` — seq 가 INT64_MAX 초과(붙여 쓴 물결표가 원문)
- code 1: 「예수금 동기화 위치 설정에는 증감을 실을 수 없습니다」 — 위치 설정인데 증감 ≠ 0
- code 8: 「이 서버에 없는 계좌」(op 6 과 같은 원문)
- code 0: 「예수금 동기화 반영」(한도가 바뀜) · 「예수금 동기화 위치 전진」(위치만 — 증감 0 · 한도 미설정 계좌 증감 버림 · 이미 1원) · 「예수금 동기화 이미 반영」 · 「예수금 동기화 위치 설정」
- 구 서버는 op 11 에 code 1 「알 수 없는 명령입니다」 로 답한다 — 위 셋과 문구가 다르다

**판정 순서(서버 `Gateway::AdminAdjustAccountBudget`)** — 「86 위치 칸」 = `budget_sync_epoch` · `budget_sync_seq` · `budget_krw`

| # | 조건 | code | 86 위치 칸 | 바뀌는 것 |
|---|------|------|-----------|-----------|
| ① | admin 연결 아님 | 11 | 없음 | 없음 |
| ② | account 없음 · 빈 값 · 12자 초과 | 5 | 없음 | 없음 |
| ③ | epoch 칸 없음 · 빈 값 · 형식 밖 | 1 | 없음 | 없음 |
| ④ | seq 가 INT64_MAX 초과 | 1 | 없음 | 없음 |
| ⑤ | 위치 설정인데 증감 ≠ 0 | 1 | 없음 | 없음 |
| ⑥ | 서버가 자기 epoch 를 모른다(저널 없음) | 16 | 없음 | 없음 |
| ⑦ | 출처 epoch == 서버 자기 epoch | 15 | 없음 | 없음 |
| ⑧ | 그 서버에 그 계좌 행 없음 | 8 | 없음 | 없음 |
| ⑨ | 위치 설정 — 없던 위치 · 덮어쓰기(앞으로든 뒤로든) 모두 대입, `budget_sync_prev_seq` 안 읽음 | 0 | epoch · 새 위치 · 현재 한도 | 위치 |
| ⑩ | 위치 없음 | 14 | 없음 | 없음 |
| ⑪ | 「여기까지」 seq ≤ 현재 위치 | 0(이미 반영) | epoch · 현재 위치 · 현재 한도 | 없음 |
| ⑫ | `budget_sync_prev_seq` ≠ 현재 위치 | 17 | epoch · 현재 위치 · 현재 한도 | 없음 |
| ⑬ | 반영 | 0 | epoch · 새 위치 · 반영 뒤 한도 | 한도(바뀌면) + 위치, 그 계좌 전 행 |

**그 밖의 규칙**

- 묶음 단위는 (계좌, 출처 epoch)별 합친 증감 + 「여기까지」 seq 다. **증감 0 + seq 전진도 정상 요청**이다(위치만 전진).
- op 11 은 `users_rev` 를 올리지 않고 87 을 보내지 않는다(모든 갈래). 한도가 실제로 바뀌면 그 계좌를 선언한 사용자 세션에 한도 전용 67 이 간다(1 ~ 2초 뒤 재전송 포함).
- 위치 설정(`budget_sync_set = true`)은 이미 있는 위치도 덮어쓴다. 있던 위치를 다른 값으로 바꾸면 앞으로든 뒤로든 서버 로그에 warn 한 줄이 남는다.
- 자기 epoch(15) · 저널 없음(16) 거부는 위치 설정에도 같다.
- **한도 미설정(0) 계좌에 온 0 아닌 증감은 서버가 버리고 위치만 전진한다**(code 0 「예수금 동기화 위치 전진」, 서버 로그 info 한 줄). 나중에 한도를 설정해도 버린 증감은 돌아오지 않는다 — 복구는 어드민 저장이다.
- 1원 하한: 합친 증감으로 한도가 0 이하가 되면 1원으로 고정하고 위치는 전진한다(warn 한 줄 덧붙음). 낸 서버는 체결마다 하한을 적용하므로 하한에 닿는 날은 두 서버 값이 다를 수 있다.
- 서버 저장: 위치는 users.toml 계좌 행에 한도와 같은 스냅샷 · 같은 쓰기로 남는다. 건마다 쓰지 않고 약 1초 묶음 저장이다(`.bak` 안 돌림).
- 같은 서버 안 위치 수명은 한도와 같다: op 3 계좌 추가 · op 1 신규 유저 첫 계좌는 그 서버의 같은 계좌 기존 행에서 위치를 복사하고, op 4 · op 2 로 그 계좌 마지막 행이 사라지면 위치도 사라진다(다시 넣으면 한도 0 · 위치 길이 0 → op 11 증감은 code 14). op 6 은 위치를 건드리지 않는다. 서버 사이의 「op 3 뒤 값 · 위치 복사」 는 relay 몫이다.
- 서버는 op 11 의 감사 줄과 `[Budget]` 줄을 **86 송신 전에** 남긴다 — 86 을 받은 뒤 로그를 봐도 그 요청 줄이 이미 있다. 감사 줄 수준은 그 요청 본 줄과 같다.

**users.toml `budget_sync` 한 줄 모양(가짜 값)**

```toml
budget_sync = [ { epoch = "20261203-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", seq = 30 } ]
```

위치가 둘 이상이면 같은 줄에 `, { epoch = …, seq = … }` 로 잇는다. 위치 없는 계좌는 키를 쓰지 않는다. 서버가 쓴다 — 손으로 적지 않는다(지우면 「위치 없음」).

**서버 로그 `[Budget] 동기화 …` 원문과 수준**

| 갈래(판정표) | 수준 | 서식 문자열 원문 |
|---|---|---|
| ⑬ 반영 — 한도 설정 계좌 + 증감 ≠ 0 | info | `[Budget] 동기화 반영 account={} src={} seq {}→{} delta={} budget {}→{} rows={}` |
| ⑬ 증감 버림 — 한도 미설정(0) 계좌 + 증감 ≠ 0 | info | `[Budget] 동기화 증감 버림 — 한도 미설정 account={} src={} seq {}→{} delta={} rows={}` |
| ⑬ 위치 전진 — 증감 0 | debug | `[Budget] 동기화 위치 전진 account={} src={} seq {}→{} budget={} rows={}` |
| ⑬ 1원 고정(반영 줄에 덧붙음) | warn | `[Budget] 동기화 손실로 한도가 0 이하 — 1원 고정 account={} src={} budget {}→1 delta={}` |
| ⑪ 이미 반영 | debug | `[Budget] 동기화 이미 반영 account={} src={} seq={} pos={} budget={}` |
| ⑨ 위치 설정(처음 · 같은 값 · 덮어쓰기 모두) | info | `[Budget] 동기화 위치 설정 account={} src={} seq {}→{} rows={}` — 없던 위치면 앞 값 자리 `-` |
| ⑨ 있던 위치를 다른 값으로(덧붙음) | warn | `[Budget] 동기화 위치 덮어씀 account={} src={} seq {}→{} — {사유}` — 앞으로 「건너뛴 구간의 증감은 반영되지 않는다」 · 뒤로 「되감은 구간은 다시 올 수 있다」 |
| ② ~ ⑧ · ⑩ · ⑫ 거부(도달 불가 code 10 도 같은 꼴) | warn | `[Budget] 동기화 거부 account={} src={} code={} — {86 문구}` — 17 이면 꼬리 ` seq={} prev={} pos={}` |

감사 줄 `[Gateway] admin op=11 user=- account=… client='…' req=… code=… rev=…` 의 수준 = 본 줄 수준(덧붙는 warn 줄은 감사 줄 수준을 바꾸지 않는다). 사용자 세션의 op 11(code 11)은 `[Budget]` 줄 없이 기존 info 감사 줄뿐이다. 54 INFO 없음.

판정기(`radar-contract-check.sh --list`)가 걸린 파일:

- `server/src/protocol/StockDMA.fbs` — 53-01 커밋 `b80f3117`
- `server/docs/protocol.md` — 53-04 커밋 `aaca8e4d`
- `docs/features/order-journal.md` — 53-04 커밋 `aaca8e4d`

## gh-radar 가 할 일

필요한 것: relay(op 11 송신 · 86 code 분기 · 87 로 위치 회복) · DB(저널 E 행을 (gateway, epoch, account)별로 합치는 조회) · 웹(기준점 맞추기 절차 · 서버 간 값 대조 경고) — gh-radar Phase 45 범위다.

**생성물 재동기화 — 기준 커밋 `b80f3117dc4c28c34f6352d09c3e32813879843f`(`b80f3117`).** gh-trade 는 `sync-relay-schema.sh` 를 돌리지 않았다 — 실행 시점은 gh-radar 가 자기 미병합 생성물(Phase 45)을 보고 정한다. 지금 relay 생성물 SYNC MARKER 는 `dcf612e0` 이고 `b80f3117` 의 조상이다(gh-trade 쪽에서 읽기만 해 확인). 실행 직전에 볼 것 두 가지:

- relay 생성 디렉터리의 SYNC MARKER 해시(`grep -m1 'server-repo-commit' <gh-radar>/relay/src/generated/StockDMA.fbs`)가 그 기준 커밋의 조상인지, 그리고 생성 디렉터리에 작업 변경이 없는지(`git status --short relay/src/generated`). 스크립트는 생성 디렉터리를 미러링하며 고아를 지운다 — gh-trade master 에 아직 없는 fbs 로 만든 생성물이 먼저 커밋돼 있으면 그 타입이 지워진다(2026-09-29 실제 발생). 조상이 아니면 그 fbs 에 이번 변경을 합친 파일로 `FBS=<경로>` 실행, 실행 뒤 `D` 줄이 없는지 본다.
- `RELAY` 는 절대 경로로 준다(`RELAY=/Users/alex/repos/gh-radar/relay` — 기본값은 worktree 에서 없는 경로를 가리킨다).

**relay 가 지켜야 할 것 여섯**

1. 위치의 정본은 86 이고, 재접속 뒤에는 op 5 의 87 에서 다시 읽는다 — 마지막 86 을 기억해 쓰지 않는다(파일은 최대 약 1초 뒤에 쓰이므로 서버가 크래시하면 한도와 위치가 함께 옛 값으로 돌아간다).
2. 합산 시작 = 서버 위치 + 1 이고, 요청의 `budget_sync_prev_seq` = 그 서버 위치다.
3. 87 의 `budget_sync` 중 그 서버 자기 `journal_epoch` 와 같은 항목은 무시한다(서버 간 users.toml 복사로 딸려 올 수 있다).
4. `users_rev` 로 87 을 캐시하지 않는다(op 11 은 rev 를 올리지 않는다).
5. 한도 미설정(0) 계좌는 대상에서 뺀다 — 보내면 서버가 그 계좌에 온 0 아닌 증감을 버리고 위치만 전진하며 버린 증감은 돌아오지 않는다(서버 로그 info 한 줄).
6. code 별 동작: 14 「기준점 맞추기 필요」 로 멈춤 · 15 레지스트리 오설정(묶음 멈춤 + 경고) · 16 그 서버만 대기 후 재시도 · 17 돌려준 위치부터 다시 합산 · 1 은 relay 버그 · 8 은 그 서버에 없는 계좌.

**op 11 을 보내기 전에 87 로 거를 것**: `journal_epoch` 칸 없음 = 구 서버(보내지 않는다 — 보내면 code 1 「알 수 없는 명령입니다」) · 빈 문자열 = 저널 안 열림(대기) · 출처 epoch 와 같은 값 = 자기 서버(보내지 않는다).

**위치 설정을 보내는 때**: 기준점 맞추기 · op 3 뒤 값과 위치 복사 · 출처 epoch 변경(seq 0 명시) 세 절차뿐이다. 싣는 값은 그 출처의 DB 커서 last_seq 다. 「위치 없음 = 0」 으로 해석하지 않는다(과거 전체가 재생된다).

**op 6(어드민 저장)의 뜻은 그대로다** — 「따라잡음 + 10초 조용할 때만 내보낸다(아니면 409)」 는 게이트와 op 3 뒤 값 · 위치 복사는 relay 몫이다. 서버는 판정하지 않는다.

**epoch 형식**: 서버의 epoch 검사는 `YYYYMMDD-` + 소문자 16진 32자 엄격이다. 형식 밖 epoch 를 가진 서버가 출처면 상대 서버가 code 1 로 거부한다 — 켜기 전에 네 서버의 87 `journal_epoch`(또는 DB 저널 커서의 epoch)가 이 형식인지 본다.

## 배포 순서 제약

gh-trade 서버 먼저 배포가 안전한가: 예

gh-radar 쪽 순서는 항상 DB → relay → webapp 이고, push 가 곧 webapp 프로덕션 배포다.

- 순서: gh-trade 서버 네 대(KB 120 · 117, 교보 119 · 112 — 같은 빌드, 장 마감 뒤) → gh-radar DB → relay → webapp. 121 은 대상이 아니다. gh-trade 쪽 런북은 `.planning/phases/53-account-budget-sync/53-DEPLOY.md`(gh-trade 저장소).
- 서버만 먼저 올라가도 op 11 이 오지 않을 뿐 동작은 지금과 같다. 구 relay 는 86 · 87 의 새 칸을 무시한다.
- relay 가 먼저 올라가도 87 의 `journal_epoch` 칸 없음으로 구 서버를 알아보고 op 11 을 보내지 않으면 안전하다.
- 켜는 날의 시작 기준점(장 마감 뒤 같은 계좌 서버 간 값 맞춤 + 서버마다 (계좌, 출처 epoch) 위치 설정)은 gh-radar 어드민 절차다.
- **구 바이너리로 되돌리면 위치가 다음 users.toml 저장 때 지워진다**(구 바이너리는 `budget_sync` 키를 읽을 때는 무시하고 쓸 때 빠뜨린다 — 한도 설정 계좌에 체결이 있으면 1초 안). **다시 올린 뒤에는 값 맞춤 + 위치 설정을 다시 한다.** gh-trade 는 되돌리기 전에 gh-radar 에 알린다 — 되돌린 서버는 87 `journal_epoch` 칸이 없어 relay 가 op 11 을 보내지 않는다.

## 확인 방법

- op 5 의 87 에 `journal_epoch` 값이 온다(새 서버) — 네 서버 값이 서로 다르고 `YYYYMMDD-` + 소문자 16진 32자 형식이다.
- 위치 설정 뒤 86 이 code 0 「예수금 동기화 위치 설정」 + `budget_sync_epoch` · `budget_sync_seq` 를 싣고, 이어지는 op 5 의 87 계좌 행 `budget_sync` 에 같은 위치가 보인다.
- 같은 범위 재전송이 code 0 「예수금 동기화 이미 반영」 + 같은 위치 · 같은 한도로 돌아온다(이중 반영 없음).
- 틀린 `budget_sync_prev_seq` 가 code 17 + 서버의 현재 위치 · 현재 한도로 돌아온다.
- 한쪽 서버 체결 뒤 상대 서버의 `budget_krw` 가 따라온다(어드민 화면 · 87 · 86 `budget_krw`).
- 서버 로그: 위치 설정 때 `[Budget] 동기화 위치 설정` info 줄, 반영 때 `[Budget] 동기화 반영` info 줄(위 표 원문). 위치만 전진 · 이미 반영은 debug 라 기본 로그에 안 남는다.
- 서버 users.toml 계좌 행에 `budget_sync` 키가 생긴다(약 1초 뒤 묶음 저장 — gh-trade 메인 세션이 서버에서 확인).

## 질문

- (답 받음) relay 의 op 11 호출 주기 — gh-radar-17 이 2026-12-03 답했다(잠정, gh-radar Phase 45 플랜에서 확정): 주기 타이머 없음. 계기는 ① relay 저널 기록기가 DB 적재 배치를 끝냈을 때(그 배치에 대상 계좌 E 행이 있으면) ② 대상 서버 admin 접속 직후(87 로 위치 회복 뒤 밀린 구간 1회). 증감이 실린 op 11 은 (계좌, 출처 epoch) → 대상 서버마다 적재 배치당 많아야 1건(체결 여러 건은 합쳐 1건), 서버당 admin 명령 1건 비행 FIFO — 상한 ≈ 출처 서버 적재 배치 수 × 그 배치에 체결 있던 계좌 수(배치 약 1초 → 계좌 2 · 출처 1대면 초당 2건 이하). 증감 0 + 위치 전진은 그 계좌 체결 없이 위치가 약 2,000 seq 넘게 뒤처졌을 때만, (계좌, 출처)당 많아야 1분에 1번. 위치 설정은 기준점 맞추기 · op 3 뒤 복사 · epoch 변경 때만. gh-trade 는 이 값으로 서버 로그 양을 문서화했다(`docs/features/account-budget.md` ⑧ — info 줄은 증감 실린 op 11 수만큼, 위치 전진 · 이미 반영은 debug).
- (참고로 받음 — 계약 무변경) gh-radar 쪽 운영 결정: 계좌별 「기준점 맞추기」 를 누른 때부터 동기화 시작 · 계좌별 「멈춤」 단추(relay 가 그 계좌 op 11 을 안 보냄, 재개 = 위치 설정 덮어쓰기) · 네 서버 계좌 첫날 모두 켬(그 전에 KYOBO112 비용률 확인). 서버 쪽 동작과 충돌 없음 — 재개 때 위치 설정이 있던 위치를 다른 값으로 덮어쓰면 서버가 warn 한 줄(`[Budget] 동기화 위치 덮어씀`)을 남긴다는 점만 알면 된다 — 멈춘 동안의 증감은 앞으로 덮어쓰면 반영되지 않는다.
- 남은 질문: 없음.

## 추가 — 리뷰 수정(2026-12-03, gh-trade d3be3a99 · 계약 무변경)

와이어 · code 표 · 판정 순서는 그대로다. relay 쪽에서 알면 되는 것만 적는다.

- users.toml 에 같은 epoch 위치가 둘 이상 있고 seq 가 다르면(손편집 · 손상에서만 생긴다) 서버가 그 epoch 위치를 **전부 버린다**(기동 warn 한 줄). 그 계좌는 「위치 없음」 이라 op 11 이 code 14 로 돌아오고, relay 는 기존 절차대로 기준점 맞추기(위치 설정)부터 다시 하면 된다. 예전엔 앞 원소를 남겼다.
- 같은 계좌의 행끼리 `budget_krw` 가 다르면(손편집) 첫 행 값 기준으로 판정한다. 첫 행이 0 이면 op 11 은 한도를 건드리지 않고 위치만 전진한다. 0 이 아니면 전 행을 같은 값으로 맞춘다. 기동 때 warn 한 줄이 남는다.
- 같은 값 위치 재설정 info 줄의 `rows=` 가 이제 실제 행 수다(전엔 0).
- 서버 자기 저널 epoch 이 동기화 형식 밖이면 프로세스당 warn 한 줄(`[Gateway] 자기 저널 epoch … 형식 밖`) — 그 서버를 출처로 한 op 11 은 다른 서버에서 code 1 이 된다. 지금 네 서버 epoch 은 형식 안이다.
- 서버는 **현재** 자기 epoch 만 거른다. 저널이 새 epoch 로 다시 열린 뒤의 옛 자기 epoch 레코드는 relay 레지스트리가 걸러야 한다(문서 `docs/features/account-budget.md` ⑧ 한계).
- `docs/features/order-journal.md` op 11 로그 수준 문장만 고침 — 증감 0 위치 전진 · 이미 반영은 debug, 한도 미설정 계좌의 증감 버림 · 이미 1원인 계좌의 손실 반영은 info.
