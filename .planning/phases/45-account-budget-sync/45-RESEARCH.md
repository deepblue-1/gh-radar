# Phase 45: 서버 간 예수금 동기화 (account-budget-sync) - Research

**Researched:** 2026-12-03
**Domain:** relay(Node · TS) 동기화 모듈 · gh-trade admin 와이어(44 op 11 · 86 · 87) · Supabase RPC/인덱스 · Express 정산 돈 경로 · Next 어드민 화면
**Confidence:** HIGH(코드 사실) / MEDIUM(설계 권고) — 새 라이브러리 없음, 이 저장소와 gh-trade 노트를 읽어 정한 내부 phase

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### 계약 — 이미 잠긴 것 (다시 묻지 않음)

- **D-01:** 서버 쪽 와이어는 인계 노트 `261203-budget-sync-op11.md` 그대로다 — 44 op 11 `AdjustAccountBudget` 말미 다섯 칸 · 86 말미 세 칸 · 87 `AdminBudgetSyncPos` / `AdminAccount.budget_sync` / `AdminUsersSnapshot.journal_epoch` · AdminCode 14 ~ 17 · 판정 순서 ① ~ ⑬ · 「relay 가 지켜야 할 것 여섯」. 분기는 code 로만 하고 message 는 표시용이다(Phase 29 D-23 ④). — **Reversibility:** one-way — gh-trade 가 발행한 fbs 계약(append-only)이고 relay 생성물과 짝이다. 바꾸려면 gh-trade 와 새 칸을 합의해야 한다.
- **D-02:** relay 쪽 약속은 ROADMAP Phase 45 「계약 요지」 1 ~ 7 과 「와이어 확정」 의 relay 쪽 약속 그대로다. 요지: ① 증감은 `applied` 가 깨울 때 DB 에서 읽는다(주기 타이머 없음 · 접속 직후 1회) ② 위치의 정본은 서버(86 · 재접속 뒤 87) — relay 는 마지막 86 을 기억해 쓰지 않는다 ③ 위치 설정은 세 절차(기준점 맞추기 · op 3 뒤 값 + 위치 복사 · epoch 변경 seq 0)에서만 ④ 「위치 없음 = 0」 해석 금지 ⑤ 예수금 미설정(0) 계좌 · 구 서버 · 자기 epoch 는 보내기 전에 87 로 거른다 ⑥ 두 서버 epoch 가 같으면 멈추고 경고. gh-trade-05 에 답한 호출 양(잠정): 실제 증감 op 11 은 (계좌, 출처) → 대상 서버마다 적재 배치당 많아야 1건 · 「증감 0 + 위치 전진」 은 위치가 약 2,000 seq 넘게 뒤처졌을 때 (계좌, 출처)당 많아야 1분에 1번. 이 숫자를 바꾸면 gh-trade 에 다시 알린다. **단 요지 4 · 5 의 「모든 서버 따라잡음」 은 이 논의의 D-04 · D-09 로 「붙어 있는 서버가 모두 따라잡음」 으로 좁힌다**(서버 한 대가 끊겨 있어도 예수금 쓰기와 대조 판정을 한다 — 끊긴 서버는 돌아온 뒤 대조한다). 서버 계약(D-01)에는 닿지 않는 relay 쪽 판정이다. **(2026-12-03 추가 — 노트 「추가 — 리뷰 수정」 절 · gh-trade d3be3a99 · 계약 무변경)** ⑤ 의 「자기 epoch 거르기」 는 epoch 비교만으로 하지 않는다 — 서버는 **현재** 자기 epoch 만 거르므로, 저널이 새 epoch 로 다시 열린 뒤의 옛 자기 epoch 행은 relay 가 출처 서버(게이트웨이 레지스트리) 기준으로 걸러야 한다(그 서버가 낸 행은 epoch 가 무엇이든 그 서버로 보내지 않는다). 같은 절의 나머지(users.toml 에 같은 epoch 위치가 seq 갈린 채 중복이면 서버가 그 epoch 위치를 전부 버림 → code 14 → 기준점 맞추기)는 기존 code 14 처리 그대로다.
- **D-03:** 확정본 노트가 도착했으므로(2026-12-03) 플랜 첫 태스크는 **생성물 동기화 + 노트 대조**다. 노트 「생성물 재동기화」 절 그대로 — 실행 직전에 relay 생성 디렉터리의 SYNC MARKER 가 기준 커밋 `b80f3117` 의 조상인지와 `git status --short relay/src/generated` 에 작업 변경이 없는지를 보고, `RELAY` 는 절대 경로로 주고, 실행 뒤 지워진 파일(`D` 줄)이 없는지 본다. 코덱 · `ADMIN_CODE` 는 노트의 enum 이름(`BUDGET_SYNC_NO_POSITION` 등) · 고정 문구 원문 · 「seq · 한도 0 은 바이트에 안 실릴 수 있다 — 위치 있음 판정은 `budget_sync_epoch` 칸 존재로만」 에 맞춘다. 노트는 Phase 45 라이브 UAT 뒤 `status: done` · `done_commit` 으로 닫는다.

#### 장중 예수금 고치기 막힘

- **D-04:** 게이트 규칙 — **동기화가 켜진 계좌**의 예수금 쓰기(op 6)는 「붙어 있는 서버가 모두 따라잡음 + 그 계좌 체결이 약 10초 없음」 일 때만 내보낸다. 조건이 아니면 줄 세우지 않고 바로 409 로 거절한다. 켜지 않은 계좌 · 멈춘 계좌(사람이 멈춘 것과 저절로 멈춘 것 모두 — 전달이 돌지 않으면 지킬 것이 없다) · 대상이 아닌 계좌(서버 한 대 · 예수금 미설정)에는 게이트가 없다(지금 동작 그대로). 수수료 · 매도세(op 7)는 게이트 대상이 아니다. 「약 10초」 는 잠정값이다(재량).
- **D-05:** 계좌 메뉴 — **저장할 때 거절하고 한 줄 안내.** 예수금 칸은 평소처럼 열려 있고, 저장이 거절되면 칸 아래 「방금 체결이 있어 지금은 고칠 수 없어요 — 체결이 멈춘 뒤 다시 저장해 주세요(장 마감 뒤 권장).」 를 보인다. 입력한 숫자는 칸에 남아 다시 Enter 만 치면 된다. 「안 되는 동안 미리 잠금」 · 「잠깐 기다렸다 저장」 은 기각.
- **D-06:** 정산 화면 — **거래는 저장하고 예수금은 「미반영」 으로 남긴다.** 「예수금에도 반영」 이 게이트에 거절되면 거래 줄을 저장하고 기존 「예수금 미반영」 칩(Phase 44 D-26)을 붙인다. 펼치면 「체결 중이라 반영하지 못했어요」 + 「다시 반영」. Phase 44 D-13(「장중에도 반영 · 겹치면 감수」)은 동기화가 켜진 계좌에 한해 이 결정으로 바뀐다 — 조용하면 장중에도 반영되고, 체결이 겹치면 거절되어 미반영으로 남는다. 「저장 전에 막고 안내」 · 「조용해지면 자동 반영」 은 기각. 정산 확정의 「바로 출금」 줄과 거래 고치기도 같은 규칙이다.
- **D-07:** **「다시 반영」 은 누른 순간의 예수금에 그 금액을 더하거나 빼서 보낸다.** 저장 때 계산해 둔 목표값을 다시 쓰지 않는다 — 그 사이의 체결 손익이 지워지기 때문이다. 플래너가 풀 것: Phase 44 의 「지금 값 = 목표값이면 보내지 않는다」(두 번 더하지 않기)는 「보냈는데 결과 기록만 실패한 경우」 를 위한 장치다. 「게이트에 거절되어 서버에 닿지 않은 것이 확실한 경우」 와 구분해 남겨야 두 규칙이 함께 선다. 셋째 경우도 있다 — D-09 때문에 「일부 서버에만 반영된 미반영」(한 대 미접속 · timeout)이 생기는데, 이때 「지금 값 ± 금액」 을 다시 보내면 이미 받은 서버에 두 번 들어간다. 증감 재계산은 어느 서버에도 닿지 않은 것이 확실할 때만 쓰고, 부분 반영은 따로 다룬다(예: 이미 받은 서버의 값을 못 받은 서버에 맞추기). — **Reversibility:** costly — 정산 줄에 남기는 미반영 기록의 뜻(목표값 → 증감)이 바뀌어 server 라우트 · DB 기록 · 화면이 함께 바뀐다.
- **D-08:** 거래 지우기 · 정산 취소에서 예수금 되돌림이 게이트에 거절되면 Phase 44 D-30 과 같은 취급이다 — 지우거나 취소하지 않고 「지금은 체결 중이라 예수금을 되돌릴 수 없어요 — 스위치를 끄면 예수금은 그대로 두고 지워요」 를 보인다(지운 줄에는 미반영 칩을 붙일 자리가 없다). 사용자에게 따로 묻지 않은 D-06 의 귀결이다(재량 기본안 — 플랜 요약 때 알린다).
- **D-09:** 서버 한 대가 끊겨 있어도 **붙어 있는 서버에는 반영한다.** 끊긴 서버는 지금처럼 「미접속」 칩으로 알린다. 그 서버가 돌아오면 값이 다르다는 경고가 뜨고, **자동으로 덮어쓰지 않는다** — 「기준점 맞추기」 로 푼다. 전달은 멈추지 않고 계속한다(멈추면 차이가 더 벌어진다 — 논의 중 선택지 설명에 「전달을 멈춘다」 고 잘못 적었던 것을 사용자에게 알리고 바로잡았다). 「모두 붙어 있을 때만 받기」 · 「돌아오면 자동으로 맞춤」 은 기각.

#### 기준점 맞추기

- **D-10:** **계좌 하나씩 · 계좌 메뉴의 계좌 시트에서 한다.** 일괄 단추는 없다. 기준점 맞추기가 곧 그 계좌의 동기화 켜기다 — 배포만으로는 아무것도 전달되지 않는다.
- **D-11:** **서버별 값을 보고 고른다.** 패널에 서버별 현재 예수금을 나란히 보이고(주문 서버 값이 미리 선택) 하나를 고르거나 「직접 입력」 에 값을 적는다. 실행 단추 문구에 맞출 값을 적는다(「387,401,657원으로 맞추고 시작」). 실행 = 고른 값을 그 계좌의 등록 서버 전부에 쓰고, (계좌, 출처 서버)마다 시작 위치를 찍는다(D-02 ③). 「항상 주문 서버 값」 · 「항상 직접 입력」 은 기각.
- **D-12:** **조용하면 언제든 실행된다 · 장중엔 경고 한 줄.** 조건은 D-04 와 같다(방금 체결 없음 · 저널 관찰 정상). 평일 `08:00` ~ `20:00` 에는 패널에 「장 마감 뒤에 하는 것이 안전해요 — 맞추는 순간 체결이 겹치면 다시 어긋날 수 있어요.」 를 보인다. 조건이 안 되면 거절하고 「방금 체결이 있어 지금은 맞출 수 없어요 — 체결이 멈춘 뒤 다시 눌러 주세요」. 「장 마감 뒤에만」 은 기각.
- **D-13:** 새 서버에 계좌를 추가할 때(op 3 뒤 되싣기)는 지금처럼 값이 자동으로 복사되고, 그 계좌의 동기화가 켜져 있으면 시작 위치도 함께 찍힌다(사람 조작 없음 — D-02 ③ 의 둘째 절차).

#### 동기화 상태와 경고 표시

- **D-14:** **목업 `reference/mockup-budget-sync.html` 의 B 안 채택(사용자 검토 2026-12-03).** 계좌 시트 「예수금 · 수수료」 그룹 아래(캡션 다음 · 「쓰는 사용자」 앞)에 「서버 간 동기화」 블록 — 머리줄(이름 · 상태 칩 · 단추) + 서버별 현재 예수금 한 줄씩(주문 서버 표시 · 다른 값은 warn 색) + 상태 줄. 상태 9종(시작 전 · 기준점 맞추기 · 켜짐 · 전달 중 · 값이 다름 · 사람이 멈춤 · 저절로 멈춤 · 저장 거절 · 대상 아님)의 문구 · 칩 · 단추는 목업이 정본이다. 계좌 목록 행에는 문제가 있을 때만 칩(「예수금이 달라요」 · 「동기화 멈춤」). A(한 줄) · C(서버별 전달 현황 · 「전달 중」 칩)는 기각 — C 의 「마지막으로 받음 · 밀린 체결 N건」 은 만들지 않는다.
- **D-15:** **경고는 「모든 서버가 다 받았는데도 값이 다를 때」 만.** 전달 중인 수 초의 차이는 경고하지 않는다(B 안에서는 서버별 값이 잠깐 다르게 보일 뿐 칩 · 줄이 바뀌지 않는다). 값이 달라도 전달은 계속한다. 켜지 않은 계좌는 목업 「시작 전」 문구(「지금은 서버마다 따로 가요 …」)로 기존 불일치 줄을 대신한다.
- **D-16:** **화면 밖 알림은 없다**(메일 · 앱 푸시 기각 — 사용자가 권고안 「메일」 대신 「화면에만」 을 골랐다). 계좌 메뉴와 정산 화면에만 보인다. `/healthz` 에 진단용 상태를 싣는 것은 재량이되 503 판정과 uptime 알림 정책에는 연결하지 않는다.
- **D-17:** **값이 갈린 채로도 정산 확정은 된다.** 정산 표 아래 기존 줄 「서버마다 예수금이 달라 주문 서버 값으로 계산했어요」 를 그대로 두고 「계좌 메뉴에서 기준점 맞추기 ›」 링크를 덧붙인다. 전달 중인 수 초에는 이 줄이 뜨지 않는다. 「갈린 계좌가 낀 묶음은 확정 잠금」 은 기각.
- **D-18:** 저절로 멈춘 이유는 일상어 한 줄로 보인다(목업 「저절로 멈춤」 예시): 시작 위치 없음(code 14) → 「KB117 에 시작 위치가 없어요 — 기준점을 맞춰야 다시 전달돼요.」 · 구 서버 → 「KB117 이 옛 버전이라 받을 수 없어요 — 서버를 올린 뒤 기준점을 맞춰 주세요」 · 같은 epoch 또는 자기 epoch(code 15) → 「KB120 과 KB117 의 주문 기록 식별자가 같아요 — 전달을 멈췄어요」. 저널 안 열림(code 16)과 위치 불일치(code 17)는 relay 가 스스로 다시 시도하므로 화면에 멈춤으로 올리지 않는다(오래 이어질 때의 표시는 재량).
- **D-19:** 정산 거래 기록 시트의 장중 안내 줄은 동기화가 켜진 계좌일 때 「체결 중이면 반영이 미뤄질 수 있어요 — 그때는 거래 줄에 「예수금 미반영」 이 붙어요.」 로 바꾼다(지금 문구 「체결과 겹치면 어긋날 수 있어요」 는 켜지 않은 계좌에 그대로).

#### 켜는 순서와 끄는 수단

- **D-20:** **네 서버의 대상 계좌를 첫날 장 마감 뒤 모두 켠다**(사용자가 권고안 「KB 먼저」 대신 고름). 선행 조건: **KYOBO112 의 12/2 「수수료 · 세금 · 손익 0」 E 행 묶음의 원인 확인(비용률 설정 포함)** — gh-trade 53-CONTEXT specifics 가 gh-radar 착수 때 할 일로 넘겼다. 원인은 아직 모른다(비용률 미설정은 가설 하나). 같은 태스크에서 네 서버 대상 계좌의 예수금이 설정돼 있는지도 본다(0 = 미설정 계좌는 동기화 대상에서 빠진다 — D-02 ⑤). 플랜에 확인 태스크를 넣고, 켜기 전에 끝낸다. 확정본 노트가 더한 확인 하나: 네 서버의 저널 epoch 가 `YYYYMMDD-` + 소문자 16진 32자 형식인지(형식 밖이면 상대 서버가 code 1 로 거부한다). UAT 는 KB · 교보 계좌 전부 기준이다.
- **D-21:** **계좌별 「멈춤」 단추.** 누르면 그 계좌의 전달만 멈춘다. 멈춘 동안은 지금처럼 서버마다 따로 가고 예수금 고치기에 게이트가 없다. **다시 켜려면 「기준점 맞추기」 를 다시 누른다** — 멈춘 동안 밀린 증감은 이어 보내지 않고 버린다(값을 맞춘 뒤 새 시작 위치). 멈춤 상태는 relay 재시작 뒤에도 유지되어야 한다(저절로 다시 켜지면 안 된다). gh-trade 확인(확정본 노트 「질문」 둘째): 다시 켤 때의 위치 덮어쓰기는 서버가 warn 한 줄(`[Budget] 동기화 위치 덮어씀`)을 남길 뿐 충돌이 없다. 「전체 비상 스위치」 · 「둘 다」 는 기각.

### Claude's Discretion

- 「체결 약 10초 없음」 · 「2,000 seq / 1분에 1번」 의 정확한 값(바꾸면 D-02 대로 gh-trade 에 알림).
- 계좌별 켜짐 · 멈춤 상태를 남기는 자리(DB 컬럼 · 작은 표 · 기존 표 재사용)와 「켜짐」 판정 방식(서버 위치 유무 + 멈춤 표시). ROADMAP 규모 예상의 「새 표 없음」 은 멈춤 단추 결정 전의 추정이다.
- 동기화 상태를 화면에 주는 길(어드민 개요 GET 에 싣기 · 별도 경로) · 갱신 주기(B 안은 상시 폴링이 필요 없다 — 시트 열 때 + 저장 · 실행 뒤 재조회 수준).
- 기준점 맞추기 실행 중 한 서버만 실패했을 때의 표시(서버별 결과 칩 — 기존 fan-out 칩 재사용)와 다시 누르기.
- 문구 세부 · 칩 톤 · 폰 줄바꿈 · 실행 기록(기존 어드민 감사 로그 경로).
- 동기화 대상 서버 집합의 기준 — 「그 계좌가 87 에 있는 서버」(계좌 기준)다. Phase 36 UAT 에서 미룬 WR-04(공유 계좌 반영 범위)가 quick 261106-ntl 의 「연결 사용자 팬아웃」 으로 이미 풀렸는지 플래너가 확인하고, 안 풀렸으면 이 페이즈의 예수금 쓰기 · 기준점 맞추기 범위에 한해 계좌 기준으로 맞춘다.
- 테스트 분할(relay 동기화 모듈 · 코덱 · 게이트 · mock 2대 · server 정산 재계산 · 웹 컴포넌트 · E2E 1 ~ 2) — 동시 세션이면 vitest `--maxWorkers=2` · playwright `--workers=1`.

### Deferred Ideas (OUT OF SCOPE)

- **화면 밖 알림**(메일 = 기존 uptime 알림 방식 · 앱 푸시) — 이번엔 화면에만(D-16). 갈림을 늦게 알아차리는 일이 생기면 다시 꺼낸다.
- **전체 비상 스위치**(relay 운영 설정) — 계좌별 멈춤만(D-21).
- **미반영을 조용해지면 자동 반영** · **끊겼던 서버가 돌아오면 자동으로 값 맞춤** — 사람이 누르는 쪽으로 정했다(D-06 · D-09).
- **갈린 계좌가 낀 묶음의 정산 확정 잠금** — 경고만(D-17).
- **서버별 전달 현황 표시**(마지막으로 받음 · 밀린 체결 수 · 목업 C) — B 채택으로 만들지 않는다.
- **C안 — 잔고 · 미체결까지 서버 간 동기화** · **크래시 갈림 자동 복구** · **실계좌 현금 대조** — gh-trade 53-CONTEXT Deferred 와 같다.
</user_constraints>

## Summary

이 phase 의 값은 새 기술이 아니라 **이미 있는 네 경로를 정확히 잇는 것**이다: 저널 기록기(적재 배치) → DB 범위 합산 → `AdminConn` 1건 비행 FIFO 의 op 11 → 86 code 분기. 코드를 읽어 보니 CONTEXT · UI-SPEC 이 전제한 것 중 **그대로는 성립하지 않는 것이 다섯** 있다. 플래너는 이것부터 반영해야 한다.

1. **`applied` 는 깨움 신호로 못 쓴다.** `emit("applied", rows)` 는 투영된 주문 행(`JournalOrderRow`)을 싣고 epoch · 배치 seq · E 여부가 없으며, 행이 0개면 아예 내지 않는다(`relay/src/journal/writer.ts:638-642`). 기록기에 **새 이벤트**(배치 epoch · 커밋된 last_seq · 그 배치의 E 계좌)를 하나 더해야 한다. 증감 자체는 여전히 DB 에서 읽는다(D-02 ①).
2. **게이트(D-04)는 지금 구조로는 「한 곳」 에 안 떨어진다.** 계좌 메뉴 예수금 저장과 정산 반영은 둘 다 **연결 DMA 사용자마다 relay 를 따로 부르고**(`server/src/routes/admin-accounts.ts:249-257` · `server/src/services/settlement-budget.ts:162-168`), relay 409 는 `fanoutOne` 이 항목 `error` 로 접어 200 으로 바뀌며, 웹 `flattenFanout` 은 code 를 버린다. 그래서 UI-SPEC ③ 의 `errorCode` 분기가 지금은 불가능하고, D-07 (a) 「어느 서버에도 안 닿은 것이 확실함」 도 사용자 수만큼 게이트가 따로 판정되면 성립하지 않는다. **계좌 단위 relay 경로 1개**(게이트 1회 · 그 계좌가 있는 서버 전부)를 새로 두는 것이 정답이고, 그것이 WR-04(공유 계좌 반영 범위)의 답도 된다.
3. **정산의 「지금 값」 은 최대 15초 묵을 수 있다.** 정산은 relay `GET /account-costs` 로 읽은 값에 증감을 더해 op 6(절댓값)을 보낸다. 그 87 은 서버당 15초에 1번만 새로 받고(`ACCOUNT_COSTS_REFRESH_MS = 15_000`), 67 live 는 웹 세션이 열린 계좌에만 있다. op 11 은 87 을 보내지 않으므로 동기화가 켜지면 「10초 조용함」 게이트를 통과해도 **그 전에 반영된 체결이 빠진 값**으로 덮어쓸 수 있다. 게이트 안에서 **기준 값 대조(compare-and-set)** 를 해야 한다.
4. **D-07 의 전제 일부가 코드와 다르다.** `retryPend` 는 이미 「지금 값 ≠ 목표값」 이면 목표값이 아니라 **지금 값 + 증감**을 보낸다(`settlement-budget.ts:236-247`). 바뀌어야 할 것은 「어떤 미반영이 목표값 대조를 거치느냐」 뿐이고, 게이트 거절은 `targetKrw: null` + 새 사유로 남기면 기존 `reconcilePend` 가 「안 보냄」 으로 다룬다 — pend 는 자유 jsonb 라 **DB 변경 없이** 된다. 남는 진짜 문제는 (c) 일부 서버만 반영된 경우다(Open Question B-1).
5. **「켜짐」 은 DB 에 명시적으로 남겨야 한다.** gh-trade 를 옛 바이너리로 되돌리면 users.toml 위치가 지워진다(노트 「배포 순서 제약」). 「서버 위치 있음 = 켜짐」 으로 판정하면 그 계좌가 「저절로 멈춤」 이 아니라 「시작 전」 으로 보여 경고가 사라진다. 작은 새 표 `dma_budget_sync_accounts`(계좌당 1행 · 모드 · 이유 · 시각)를 권한다.

**Primary recommendation:** relay 에 `BudgetSync` 모듈 하나(서버 파이프라인 전부를 보는 계좌 단위 상태기계)를 두고, 예수금 쓰기 · 기준점 맞추기 · 멈춤 · 상태 조회를 전부 **계좌 단위 새 relay 경로**로 모은다. 동기화 상태는 기존 `GET /internal/admin/account-costs` 응답에 얹어 어드민 개요 · 정산 화면이 왕복을 늘리지 않고 받게 한다.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|---|---|---|---|
| 체결 증감 합산 | Database (RPC `dma_budget_sync_sum` 새로) | relay | 증감 정본은 DB 에 적재된 E 행(D-02 ①). relay 는 범위만 준다 |
| op 11 송신 · 86 code 분기 · 위치 추적 | relay (`BudgetSync`) | — | admin 연결은 relay 만 쥔다(Phase 29 D-23 ①) |
| 위치(어디까지 반영) 정본 | gh-trade 서버(users.toml) | relay 메모리(같은 연결 세대 한정) | 노트 「relay 가 지켜야 할 것」 1 |
| 계좌별 켜짐 · 멈춤 · 저절로 멈춤 사유 | Database (새 작은 표) | relay 메모리 | relay 재시작 뒤에도 유지(D-21) |
| 예수금 쓰기 게이트(D-04) | relay | — | 「따라잡음 · 조용함」 을 아는 곳이 relay 뿐(노트 「op 6 의 뜻은 그대로」) |
| 게이트 거절 → 409 → 화면 문구 | API(Express) → Browser | — | Express 는 code 를 그대로 넘기고 웹이 고정 문구 |
| 정산 미반영 기록(사유 · 목표값) | API(Express) + DB(`settlement_ledger.pend`) | shared | 기존 D-26 경로 |
| 동기화 상태 표시 · 기준점 맞추기 패널 | Browser | API(개요에 실어 전달) | UI-SPEC ① ~ ⑧ |
| 진단(/healthz) | relay | — | 식별자 없는 계수만 · 503 판정 밖(D-16) |


<phase_requirements>
## Phase Requirements

REQ-ID 는 없다(ROADMAP `**Requirements**: TBD`). 목표 역산 기준 = ROADMAP Goal · 계약 요지 1 ~ 7 · D-01 ~ D-21 · UI-SPEC `## UI Considerations`. 플래너는 아래 「계약 점」 을 요구 ID 대신 쓴다.

| 계약 점 | 내용 | 이 문서의 근거 절 |
|---|---|---|
| C-1 (요지 1 · D-02 ①) | (계좌, 출처 epoch)별 합친 증감 + 여기까지 seq · 깨움은 적재 배치 · 증감은 DB | 사실 1 · 3 · Pattern 1 · 2 |
| C-2 (요지 2 · D-01) | op 11 은 rev 불변 · 87 없음 → AdminConn 87 대기 제외 · 86 위치 칸 | 사실 4 · 5 |
| C-3 (요지 3 · D-02 ③ ④) | 위치 설정 세 절차만 · 「위치 없음 = 0」 금지 · 자기 epoch 거르기(출처 키 기준) | 사실 2 · Pattern 3 |
| C-4 (요지 4 · D-04 · D-05) | 동기화 켜진 계좌 op 6 게이트 · 409 | 사실 6 · Pattern 4 |
| C-5 (요지 5 · D-15 · D-17) | 「붙어 있는 서버 모두 따라잡음 + 값 다름」 경고 · seq 역행 · 0 계좌 제외 · 구 서버 멈춤 | 사실 3 · 10 · Pitfall |
| C-6 (D-06 ~ D-08) | 정산 미반영 사유 · 다시 반영 · 지우기/취소 거절 | 사실 8 · Open B-1 |
| C-7 (D-10 ~ D-13) | 기준점 맞추기 · op 3 뒤 값 + 위치 | Pattern 5 · Open B-2 |
| C-8 (D-21) | 계좌별 멈춤 · 재시작 뒤 유지 | 사실 9 |
| C-9 (D-14 · D-18 · UI-SPEC) | 상태 9종 · 행 칩 · 문구 | 사실 10 · 11 |
| C-10 (D-16) | /healthz 진단(503 밖) | 사실 13 |
| C-11 (D-03 · D-20) | 생성물 동기화 첫 태스크 · 켜기 전 확인 · 첫날 절차 | 사실 14 · 15 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- 응답 · 문서 서술은 한국어 · 범위 물결표는 앞뒤 띄어쓰기(`1 ~ 2`). 식별자 · 경로 · 로그 원문은 원어.
- 커밋은 한글 · 사용자 확인 뒤 · Co-Authored-By 금지(사용자 CLAUDE.md 우선 — 하네스 지시보다 앞섬, lessons 2026-10-06).
- GSD 워크플로 밖 직접 편집 금지 · 비자명 작업은 plan 먼저.
- **공식 API 운영 기준**은 이 phase 와 무관(외부 API 호출 없음). 단 「호출량은 사용자 수와 독립」 원칙은 op 11 에도 적용 — op 11 양은 체결 · 배치에 비례하고 사용자 수와 무관하다(설계 확인).
- **gh-trade 인박스:** 노트 처리 뒤 `status: done` + `done_commit`, 경로 지정 커밋. 계약을 바꿔야 하면 단독 확정 금지 → `scripts/trade-handoff.sh`.
- 메모리 규칙(플래너가 프롬프트에 실을 것): 새 RPC 는 `REVOKE … FROM anon, authenticated` 명시 · 새 표는 RLS(이 phase 표는 relay 전용이라 정책 0개 + REVOKE) · server 의 Supabase 왕복은 RPC 1회로 묶기 · relay 배포는 장 마감 뒤 · relay 먼저 · push 나중 · 배포는 메인 세션(서브에이전트 분류기 차단) · relay 배포는 `dangerouslyDisableSandbox`(샌드박스가 raw TCP · IAP 차단) · 배포 전 운영 이미지가 내 빌드의 조상인지 확인 · 동시 세션이면 vitest `--maxWorkers=2` · playwright `--workers=1` · 목록 RPC 는 jsonb 래퍼 재사용 금지(lessons 2026-11-04) · 마이그레이션 버전은 `ls supabase/migrations | tail` + `supabase migration list --linked` 원격 머리 확인 뒤 겹치지 않게(lessons 2026-11-13) · prop/표면을 바꾸면 그 컴포넌트를 렌더하는 상위 테스트까지(lessons 2026-11-12).
- 보안 검사(`/gsd-secure-phase`) 생략 — `security_enforcement: false`(`.planning/config.json`) · nyquist 는 유지.

## Standard Stack

새 라이브러리 없음. 전부 기존 스택이다.

| 영역 | 쓰는 것 | 근거 |
|---|---|---|
| relay | Node 24 · TS · `flatbuffers`(flatc 25.12.19 생성물) · `@supabase/supabase-js`(service role) · vitest | `relay/src/generated/StockDMA.fbs` 머리 `// flatc-version:      25.12.19` [VERIFIED: relay/src/generated/StockDMA.fbs:5] |
| server | Express · zod · vitest | 기존 |
| DB | Supabase Postgres 17 · pgTAP(로컬 docker 러너) | `scripts/verify-dma-orders-price-check.sh` IMAGE `public.ecr.aws/supabase/postgres:17.6.1.104` |
| webapp | Next · shadcn(radix) · vitest · Playwright | UI-SPEC Design System |

**Installation:** 없음.

## Package Legitimacy Audit

이 phase 는 외부 패키지를 설치하지 않는다 — 감사 대상 없음.

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
[gh-trade 서버 S(출처)] --80 저널 배치--> [relay JournalObserver(S)] --push--> [JournalWriter(S)]
                                                                         |
                                       dma_journal_apply (1 RPC · 커서와 같은 트랜잭션)
                                                                         v
                                                              [DB dma_journal_events / cursor]
                                                                         |
            JournalWriter(S) 새 이벤트 "committed"{gateway S, epoch, lastSeq, E 계좌 집합}
                                                                         v
                                             [BudgetSync (relay · 계좌 단위 상태기계)]
                 ┌──────────── 대상 계좌? 모드 on? 대상 서버 T(≠S) 붙음? T 87 journal_epoch 정상? T 예수금 ≠ 0? ─────────────┐
                 │ 아니오 → 건너뜀                                                                                     │ 예
                 │                                                                     dma_budget_sync_sum(S, epoch, 계좌, pos_T, lastSeq)
                 │                                                                                                     v
                 │                                    (T, 계좌, S-epoch) 당 1건 비행: AdminConn(T).command(op 11 {delta, epoch, seq=lastSeq, prev=pos_T})
                 │                                                                                                     v
                 │                     86 code: 0 → pos_T ← 86 seq · budget(T) 기록 / 17 → pos_T ← 86 seq · 재합산 / 14 · 15 · 구 서버 → 계좌 「저절로 멈춤」(DB)
                 │                              16 → T 대기(다음 깨움 · 다음 87) / 8 → T 대상 목록 갱신 / 1 · 5 → relay 버그 로그 + 멈춤
                 └─────────────────────────────────────────────────────────────────────────────────────────────────────┘
[AdminConn(T) 접속 · op 5 → 87] --snapshot(generation)--> BudgetSync: T 의 위치 · journal_epoch · 계좌 · 예수금 갱신 → 밀린 구간 1회 송신

[웹 계좌 시트 · 정산] → Express → relay 계좌 단위 경로:
   PUT  예수금(절댓값 · 계좌 메뉴)     ─┐
   POST 예수금 증감(정산 · 기준값 대조) ─┼→ 게이트(켜진 계좌만): 관찰자 live · 기록기 큐 빔 · 그 계좌 체결 10초 없음 · 붙은 서버 따라잡음(RPC)
   POST 기준점 맞추기 · 멈춤          ─┘   통과 → 서버마다 op 6 (+ 기준점이면 op 11 set) · 거절 → 409 BUDGET_SYNC_BUSY
   GET  account-costs(+ 동기화 상태)  → 어드민 개요 · 정산 화면(왕복 추가 0)
```

### Recommended Project Structure

```
relay/src/admin/budget-sync.ts          # BudgetSync — 계좌 상태기계 · 깨움 · op 11 송신 · code 분기 · 게이트 판정 · healthz 요약
relay/src/admin/budget-sync-store.ts    # dma_budget_sync_accounts 읽기 · 쓰기(서비스롤)
relay/src/admin/admin-api.ts            # 계좌 단위 새 경로 4개(예수금 · 증감 · 기준점 · 멈춤) + account-costs 에 상태 싣기
relay/src/journal/writer.ts             # 새 이벤트 "committed"(배치 epoch · last_seq · E 계좌)
supabase/migrations/2026120xxxxxxx_budget_sync.sql   # SUM RPC · 부분 인덱스 · 상태 표
supabase/tests/budget_sync.test.sql
packages/shared/src/admin.ts            # AdminAccountCostsRaw 에 budgetSync · 상태 판정 함수 한 벌
packages/shared/src/settlement.ts       # SettlementPendReason 에 새 사유
webapp/src/components/admin/account-budget-sync.tsx  # ① 블록 · ② 패널 (UI-SPEC 예시 이름)
```

### Pattern 1: 기록기 「committed」 이벤트 (깨움 신호)

**What:** `#runBatch` 성공 직후, 배치 레코드(메모리에 있음)에서 `noticeType === "E"` 인 계좌 집합과 배치 epoch(`head.epoch`) · 커밋된 `result.last_seq` 를 담아 새 이벤트를 낸다. 행이 0개여도 낸다. 리스너 예외는 삼킨다(writer 의 `applied` 와 같은 규율 — 앞 리스너가 throw 하면 뒤 리스너가 안 불린다 `relay/src/index.ts:571-573` 주석).
**Why not `applied`:** 인용 — `const rows = result.rows.map((row) => this.#stream.toOut(row));` / `if (rows.length === 0) return;` / `this.emit("applied", rows);` [VERIFIED: relay/src/journal/writer.ts:638-642]. 투영 행에는 epoch · 배치 seq 가 없고, 테스트 Supabase 스텁은 `rows: []` 를 돌려주므로(`relay/tests/helpers/supabase-stub.ts` 머리 주석 「`{applied, skipped:0, errors:[], last_seq, rows:[]}`」) 스텁 기반 2대 시험에서 영영 깨어나지 않는다. 또 `writer.epoch` 는 큐에 옛 epoch 항목이 남은 전환 중에 배치 epoch 와 다를 수 있다(`beginEpoch` 주석 「큐에 남은 옛 epoch 항목은 그 epoch 로 먼저 나간다」 · writer.ts:359-361).
**같은 이벤트로 얻는 것:** 계좌별 「마지막 체결을 본 시각」(게이트의 10초 조용함 원천 — 메모리) · 출처별 「커밋된 last_seq」(합산 상한).
**전략 기록기:** 같은 클래스(`JournalWriter` 제네릭)라 이벤트는 주문 스트림에서만 의미가 있다 — 리스너는 `p.writer` 에만 건다.

### Pattern 2: 합산 RPC 는 원 표를 인덱스로 직접 (lessons 2026-11-04)

```sql
-- 권고 모양(이름 · 칸은 플래너 몫). 상한은 호출자가 준다(기록기가 막 커밋한 last_seq) — 커서를 다시 읽지 않는다.
CREATE OR REPLACE FUNCTION public.dma_budget_sync_sum(
  p_gateway text, p_epoch text, p_account_no text, p_after_seq bigint, p_upto_seq bigint)
RETURNS TABLE (delta_krw bigint, fills integer, last_fill_seq bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(e.realized_pnl_krw), 0)::bigint, count(*)::int, max(e.seq)
    FROM public.dma_journal_events e
   WHERE e.gateway = p_gateway AND e.journal_epoch = p_epoch AND e.account_no = p_account_no
     AND e.notice_type = 'E' AND e.seq > p_after_seq AND e.seq <= p_upto_seq
$$;
REVOKE EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dma_budget_sync_sum(text, text, text, bigint, bigint) TO service_role;

CREATE INDEX IF NOT EXISTS idx_dma_journal_events_budget_sync
  ON public.dma_journal_events (gateway, journal_epoch, account_no, seq)
  INCLUDE (realized_pnl_krw)
  WHERE notice_type = 'E';
```
- `apply_error` 로 거르지 않는다 — 투영 실패여도 체결은 서버 예수금에 이미 들어갔다(apply_error 는 투영 격리 사유 · 원문 행은 남는다 — dma_journal_tables.sql 머리 「① 에는 값 CHECK 를 걸지 않는다 … 포이즌 격리」).
- `sum(bigint)` 은 numeric 이라 `::bigint` 로 캐스트해야 PostgREST 가 숫자로 준다. relay 는 그 값을 `BigInt` 로 바꿔 `budget_delta_krw`(long)에 싣는다.
- 여러 계좌 · 여러 대상을 한 번에 묻는 배치형(`unnest` 입력)은 재량 — relay(VM radar-gw) → Supabase 왕복 수를 줄인다.

### Pattern 3: 위치는 「같은 연결 세대」 안에서만 이어 쓴다

- 접속(새 세대) → op 5 → 87 수신(`AdminConn` "snapshot" 이벤트 · `generation` 포함 · admin-conn.ts:149 `AdminSnapshotEvent = { serverKey; generation; snapshot }`)에서 대상 서버 T 의 (계좌, 출처 epoch) 위치를 **통째로 다시** 읽는다. 이후 같은 세대의 86(op 11)이 위치를 이어 준다(다음 `prev_seq` = 직전 86 seq — 노트 「합산 시작 = 서버 위치 + 1 · prev_seq = 그 서버 위치」).
- 세대가 바뀌면(`AdminConn` 이 `#handleDown` 에서 스냅샷을 null 로 비움 · admin-conn.ts:356-364) 그 서버 위치 캐시를 버린다 — 새 87 전에는 그 서버로 op 11 을 보내지 않는다(노트 relay 규칙 1).
- 87 의 `budget_sync` 중 **그 서버 자기 `journal_epoch` 와 같은 항목은 무시**(노트 규칙 3). 그리고 D-02 ⑤ 개정대로 **출처 서버 키로도 거른다** — T 로 보낼 합산은 `gateway ≠ T` 행만. 87 에 T 의 옛 자기 epoch 위치가 있어도(로그 디렉터리 복사 · 저널 재초기화) 그 epoch 를 출처로 쓰지 않는다. epoch → 출처 키 대응은 relay 가 안다: 현재 epoch 는 각 파이프라인 기록기 `writer.epoch`, 재초기화 직전 epoch 는 `beginEpoch` 에서 옛 값을 기억(꼬리 마저 보내기용).
- `AdminConn` 에 현재 세대를 읽는 게터가 없다 — `currentSnapshot() !== null` 로 「같은 세대 87 있음」 만 알 수 있다(admin-conn.ts:245-250). 86 결과에 세대를 붙이거나 `generation` 게터를 더하는 것은 재량(Open A-6).

### Pattern 4: 게이트는 계좌 단위 한 번 (D-04 · WR-04 답)

게이트 판정(동기화 모드 on 인 계좌만):
1. 그 계좌가 있는 **붙어 있는 서버**마다: admin ready + 같은 세대 87 있음 + **저널 관찰자 live** + 기록기 큐 빔(`writer.queueDepth === 0` — 진행 중 배치도 성공 전까지 큐 머리에 남는다 · writer.ts:237 「진행 중 배치도 성공할 때까지 머리에 남는다」).
   - 관찰자가 live 가 아닌 서버는 「붙어 있음」 에서 뺀다(그 서버의 체결이 아직 DB 에 없을 수 있어, 그 서버에 op 6 을 쓰면 자기 체결 증감을 지운다). 그 서버는 결과 칩 「서버 연결 안 됨」 으로 남기고 돌아온 뒤 대조(D-09).
2. 그 계좌의 마지막 체결(어느 출처든)로부터 10초 경과 — 메모리 시각. **relay 재시작 직후는 「방금 체결」 로 본다**(부팅 시각 + 10초 동안 거절 · fail closed).
3. 따라잡음: 붙은 대상 T · 다른 출처 S 마다 `dma_budget_sync_sum(S, S.epoch, 계좌, pos_T(S), S.lastAppliedSeq).fills = 0`.
4. (증감 쓰기만) **기준값 대조:** 호출자가 계산에 쓴 값(`basisKrw` · 그 값을 읽은 서버 키)과 그 서버 **새 87**(게이트 안에서 op 5 1회)이 같아야 한다. 다르면 같은 409(체결이 그 사이에 들어간 것). → 사실 8 · Open A-3.
5. 통과 → 서버마다 op 6 병렬 · 결과 칩. 거절 → **아무 서버에도 보내지 않고** 409 `BUDGET_SYNC_BUSY`(code 이름은 재량).

### Pattern 5: 기준점 맞추기 (D-10 ~ D-12 · D-21 재개)

**기준점 맞추기는 게이트 조건 1 ~ 2 만 본다**(D-12 「방금 체결 없음 · 저널 관찰 정상」). 조건 3(따라잡음)은 서버 위치가 있어야 성립하는데, 기준점 맞추기는 바로 그 위치가 없거나(시작 전) 버려질(멈춤 · 저절로 멈춤 재개) 때 돈다 — 3 을 요구하면 영영 못 켠다. 그래서 조건 2 의 「계좌별 마지막 체결 시각」 은 **켜지지 않은 계좌까지 모든 계좌**에 대해 committed 이벤트로 기록해 둔다(켜는 순간 판정해야 하므로). 통과하면 붙은 서버 T 마다 순서대로: op 6(고른 값 · 이미 같으면 「변경 없음」 이라도 무해) → 출처 S(≠T · 붙음 · 새 서버 · epoch 형식 정상)마다 op 11 `budget_sync_set=true`, `budget_sync_epoch=S.epoch`, `budget_sync_seq=S 의 DB 커서 last_seq`(= `writer.lastAppliedSeq` · 게이트 통과로 큐가 비었으므로 커서와 같다), `budget_delta_krw=0`. 모두 끝나면 표 `mode='on'` · `enabled_at`. 일부 서버 실패면 표는 on 으로 두고 결과 칩 · 「KB117 에는 맞추지 못했어요」(재량 9) — 그 서버는 위치가 없어 다음 op 11 이 code 14 로 돌아오면 「저절로 멈춤」 이 된다. (재량: 일부 실패 시 mode 를 on 으로 둘지 · 「시작 전」 으로 둘지 — Open A-8.)
- 끊긴 서버 T' 는 건너뛰고 칩 「서버 연결 안 됨」(재량 28). 돌아오면 위치가 없으므로 code 14 → 「KB117 에 시작 위치가 없어요」.
- 맞추는 순간 들어온 체결은 다시 어긋날 수 있다 — UI-SPEC 장중 줄이 이미 말한다. 대조 경고(「값이 달라요」)가 잡는다.

### Pattern 6: 예수금 0(미설정) 대상 서버 — 위치를 얼리지 말 것

- 노트 규칙 5 는 「한도 미설정(0) 계좌는 대상에서 뺀다 — 보내면 서버가 그 계좌에 온 **0 아닌** 증감을 버리고 위치만 전진」 이다. gh-trade 문서 한계 7 「나중에 op 6 으로 한도를 설정해도 버린 증감은 돌아오지 않는다 · relay 는 한도 미설정 계좌를 대상에서 뺀다」(`../gh-trade/docs/features/account-budget.md:147`).
- **함정:** 켜진 계좌에서 한 서버 T 의 예수금이 0 이 된 동안(누군가 0 = 해제 저장) relay 가 T 로 아무것도 안 보내면 T 의 위치가 얼어붙는다. 나중에 op 6 으로 T 에 값 V 를 넣으면, 다음 op 11 이 얼어 있던 구간 전체 증감을 V 위에 **또 더한다**(V 를 고를 때 이미 그 체결이 반영된 값이었다면 이중 반영).
- **권고 규칙:** 0 서버에는 **0 아닌 증감을 보내지 않되, 「증감 0 + 위치 전진」 은 보낸다**(서버: 한도 0 + 증감 0 = 위치만 전진 · debug 로그 — 노트 「위치 전진 — 증감 0」). 그리고 켜진 계좌의 게이트 통과 op 6 직전에, 예수금 0 인 붙은 서버마다 위치를 커서까지 증감 0 으로 밀어 둔다(정상 op 11 · 위치 설정 아님 — D-02 ③ 세 절차에 안 걸린다). 이렇게 하면 V 는 「지금부터」 의 기준이 된다.
- 호출 양: 0 서버 전진도 「2,000 seq / 1분」 규칙을 따르고, op 6 직전 밀기는 op 6 1건당 (계좌, 출처) 1건 — gh-trade 에 알린 양(D-02)을 사실상 바꾸지 않지만 **새 계기 하나**라서 노트 처리 때 한 줄 알린다(Open A-13).
- 게이트 「따라잡음」(조건 3)은 0 서버를 빼고 판정한다(0 서버는 위 밀기로 맞춘다).

### Anti-Patterns to Avoid

- **마지막 86 을 재접속 뒤에도 쓰기** — 서버 크래시면 users.toml 은 최대 약 1초 전 값으로 돌아간다(노트 규칙 1). 세대가 바뀌면 버린다.
- **`users_rev` 로 87 캐시 판정** — op 11 은 rev 를 안 올린다(노트 규칙 4).
- **op 11 을 계좌 · 체결마다 큐에 쌓기** — FIFO 가 어드민 명령을 굶긴다(53-CONTEXT D-05). (T, 계좌, 출처) 당 1건 비행 + 「더러움」 표시로 묶는다.
- **기존 jsonb 래퍼 RPC 재사용**(`dma_journal_orders_for_user` 등) — 배치마다 부른다. 원 표 직접.
- **message 문장으로 분기** — code 로만(D-01).
- **op 6 을 사용자마다 따로 게이트** — 일부만 쓰인 상태가 생긴다(사실 6).

## 정해 둔 사실 15 (코드 근거)

### 사실 1 — 저널 표 모양

- 열: `gateway text` · `journal_epoch text` · `seq bigint … CHECK (seq > 0)` · `account_no text NOT NULL -- 게이트웨이 정규화값 그대로(Pitfall 7)` · `notice_type text NOT NULL DEFAULT '' -- A/E/C/M/R 원문` · `PRIMARY KEY (gateway, journal_epoch, seq)` [VERIFIED: supabase/migrations/20260924200000_dma_journal_tables.sql:62-91]. E(체결) 판별 = `notice_type = 'E'`.
- `realized_pnl_krw bigint NOT NULL DEFAULT 0` · 주석 「실현손익(원, 음수 가능). 매도 = qty×(px−평단) − 수수료 − 세금 · 매수 = −수수료 · 평단 모르는 매도 = −(수수료+세금)」 [VERIFIED: supabase/migrations/20261028210000_dma_journal_pnl.sql:36-41]. 그 마이그레이션 전 행은 0(백필 없음 · 같은 파일 머리 「배포일 이전 행은 0 — 백필 없음」). 동기화는 위치 설정(= 그날 커서) 뒤 행만 읽으므로 옛 0 행은 닿지 않는다.
- 계좌번호: 저널은 「게이트웨이 정규화값 그대로」, 87 도 「서버 정규화값(NormalizeAccountNo) 그대로」(`relay/src/admin/types.ts:100` 주석). 둘 다 gh-trade `NormalizeAccountNo` 결과라 같은 문자열이어야 한다 — **op 11 의 account 와 RPC `p_account_no` 에는 87 원문 `accountNo` 를 그대로 쓰고, shared `normalizeAccountNo` 결과를 넣지 않는다**(비교에만 쓴다). 운영 값 일치는 D-20 확인 SQL 로 한 번 본다 [ASSUMED: 두 원천이 같은 문자열].
- 인덱스(있는 것):
  - `idx_dma_journal_events_account_day ON (gateway, account_no, trade_date)` [VERIFIED: 20260924200000_dma_journal_tables.sql:93-94]
  - `idx_dma_journal_events_fill_day ON (trade_date, account_no) WHERE notice_type = 'E'` [VERIFIED: 20261028210000_dma_journal_pnl.sql:43-45]
  - `idx_dma_journal_events_fill_isin_day ON (trade_date, isin, exchange) …`(20261104100000)
  - PK `(gateway, journal_epoch, seq)`
- `(gateway, epoch, account, seq > X AND ≤ Y)` 합산에 **딱 맞는 인덱스는 없다.** PK 로 seq 범위를 훑고 계좌 · E 를 거르면 범위 안 **모든 계좌의 모든 통보 행**을 읽는다(평소엔 수 초 분량이라 작지만, 접속 직후 밀린 구간 · 「2,000 seq 뒤처짐」 전진 판정에서 커진다). 권고: Pattern 2 의 부분 인덱스 `(gateway, journal_epoch, account_no, seq) INCLUDE (realized_pnl_krw) WHERE notice_type = 'E'`.
- 표 크기: **관측 없음**(운영 DB 를 조회하지 않았다). 참고 수치만 — 12-03 KB120 매도 727건(ROADMAP 요지 7). 인덱스 만들기는 `CONCURRENTLY` 없이(`db push` 트랜잭션) 쓰기를 잠그므로 **장 마감 뒤** 적용한다 — 선례: `20261028210000_dma_journal_pnl.sql` 이 같은 표에 부분 인덱스를 같은 방식으로 만들고 `배포: 08:00~20:00 KST 밖` 으로 적었다.
- 커서: `dma_journal_cursor (gateway text PRIMARY KEY, journal_epoch text NOT NULL, last_seq bigint NOT NULL CHECK (last_seq >= 0), updated_at …)` [VERIFIED: 20260924200000_dma_journal_tables.sql:163-168] — **게이트웨이당 1행**(옛 epoch 커서는 남지 않는다 · resync 면 교체 — `dma_journal_apply` 의 `ON CONFLICT (gateway) DO UPDATE SET journal_epoch = EXCLUDED.journal_epoch …`). relay 메모리의 `writer.lastAppliedSeq` 가 RPC 반환 `last_seq` 로만 바뀌므로 커서와 같다(writer.ts:618-620).

### 사실 2 — 출처 서버 귀속

- 저널 행마다 `gateway` = relay 레지스트리 키(KB120 · KB117 · KYOBO119 · KYOBO112). 근거: 기록기 `gateway` = `server.key`(pipelines.ts `createJournalPipeline` — `const gateway = server.key; const writer = new JournalWriter({ supabase, gateway })`)이고 적용 RPC `p_gateway` 로 그대로 들어간다(writer.ts:565-569). 레지스트리 키 주석 「relay 쪽 서버 키 — 커서 PK · 적용 RPC `p_gateway` · 매핑 교체 범위」(registry.ts `DmaServerRow.key`).
- 레지스트리 원천: production 은 `dma_servers` 표(60초 재적재 · `reload()` 즉시), 키는 증권사 접두 강제(`키가 증권사 접두(${row.broker})로 시작하지 않는다` 검사).
- 서버 1대 = 파이프라인 1벌 = 기록기 1 + 관찰자 1 + **AdminConn 1**(pipelines.ts 머리 「같은 벌에 admin 연결(role 2) 하나」). 그래서 「출처 키 S 의 기록기」 와 「대상 키 T 의 AdminConn」 이 같은 레지스트리 키로 짝지어진다 — `pipelines.get(key)`.
- 주의(역사): 29 키 개명 때 KYOBO 127 시절 epoch 행(09-29 ~ 10-06)도 `KYOBO119` 로 묶였다(`20261007200000_gateway_key_rename.sql` 머리 주석). 동기화는 현재 epoch 와 87 위치에 있는 epoch 만 읽으므로 영향 없음.

### 사실 3 — 기록기 · 관찰자 · 상태

- 기록기 인스턴스는 게이트웨이 · 스트림당 1개(writer.ts:226 주석 「인스턴스는 게이트웨이 · 스트림당 1개다」).
- 커서 열: 주문 스트림 `cursorEpochColumn: "journal_epoch"` · `cursorSeqColumn: "last_seq"` [VERIFIED: relay/src/journal/writer.ts:217-224].
- seq 역행 기록: `#seqRegressions` · `#lastSeqRegressionAtMs`(writer.ts:252-253) — `beginEpoch` 에서 「같은 epoch 인데 headSeq < lastReceivedSeq」 일 때 올린다(writer.ts:371-385) · health 로 노출(`seqRegressions` · `lastSeqRegressionAtMs`). 역행 창 안 seq 로 온 레코드는 **DB 에 적재하지 않는다**(writer.ts:446-461 「건너뜀(DB 미적재)」) → 그 체결은 동기화로도 전달되지 않는다.
- 관찰자 상태: `"disabled" | "connecting" | "logging_in" | "replaying" | "live" | "rejected"` [VERIFIED: relay/src/journal/types.ts:260-266]. live = 주문 스트림 caught_up(observer.ts:491-495 · 565-566).
- **「관찰자 live + 기록기 큐 빔」 을 한 번에 답하는 기존 함수는 없다.** `JournalStatus.health()` 는 상태 · lag · disconnectedSec 등을 주지만 큐 깊이는 전략 칸에만 있다(status.ts:141-187). 새 판정은 `p.observer.state === "live" && p.writer.queueDepth === 0`(두 게터 모두 public — observer `state` · writer `queueDepth` writer.ts:298-300).
- **「그 계좌 체결이 N초 없음」 개념은 지금 어디에도 없다.** 가장 싼 원천 = Pattern 1 이벤트로 BudgetSync 메모리에 `(계좌) → 마지막 E 를 본 시각(relay 수신 시각)`. 재시작 뒤엔 모른다 → fail closed.

### 사실 4 — AdminConn

- 서버당 1건 비행 FIFO · 86 상한 5초(`ADMIN_COMMAND_TIMEOUT_MS = 5_000`) · 변경 86 뒤 87 대기 1초(`ADMIN_SNAPSHOT_WAIT_MS = 1_000`) [VERIFIED: relay/src/admin/admin-conn.ts:99-102].
- **87 대기 판정 — op 11 이 반드시 빠져야 할 자리:** 인용 `const isLaunchPlanOp = f.input.op === ADMIN_OP.SetLaunchPlan || f.input.op === ADMIN_OP.GetLaunchPlan || f.input.op === ADMIN_OP.SetLaunchTailProbe;` / `const changed = !isLaunchPlanOp && result.ok && (prevRev === null || prevRev !== result.usersRev);` [VERIFIED: relay/src/admin/admin-conn.ts:562-566]. op 11 을 이 목록에 넣지 않으면 (a) `prevRev === null`(같은 세대 rev 를 아직 모름)일 때, (b) 다른 어드민 클라가 그 사이 users.toml 을 바꿔 rev 가 달라졌을 때 1초 동안 87 을 기다린 뒤 op 5 를 따로 보낸다 — op 11 이 초당 몇 건이면 FIFO 가 1초씩 막힌다.
- 끊김 · 정지: 비행 · 대기 전부 `offline`(단 87 을 기다리던 명령은 snapshot 없는 result) — `#failAll`(admin-conn.ts:642-657). op 11 은 「offline = 보냈는지 모름」 일 수 있다(송신 뒤 끊김). 안전: 다음 세대 87 위치를 다시 읽고 `prev_seq` 대조(code 17)가 이중 반영을 막는다.
- 접속 직후 op 5 는 FIFO 를 거치지 않고 바로 보낸다(`#requestSnapshot` · admin-conn.ts:667-676 · 470). 87 은 "snapshot" 이벤트로 나간다(481) — BudgetSync 는 여기에 붙어 「접속 직후 1회」 를 건다.
- 87 캐시: `currentSnapshot()` 은 ready + 같은 세대일 때만 값(admin-conn.ts:245-250). 파싱된 87 의 `journal_epoch` · `budget_sync` 는 새 필드로 여기서 읽는다(사실 5).
- **굶김:** op 11 왕복(사내망 RTT 수 ms ~ 수십 ms) × 초당 많아야 몇 건이면 FIFO 점유는 몇 % 다. 위험은 대상 서버가 느려 op 11 이 5초씩 timeout 날 때 — **(T, 계좌, 출처) 당 1건 비행 · 대기열에 op 11 을 2건 이상 쌓지 않음**으로 상한을 둔다(어드민 명령 앞에 op 11 은 많아야 계좌 × 출처 수만큼). 더 줄이려면 대상 서버당 op 11 1건 비행(계좌 순환) — 재량.

### 사실 5 — 손으로 고칠 코덱 자리 (전부)

| 자리 | 바꿀 것 | 비고 |
|---|---|---|
| `relay/src/generated/**` | `sync-relay-schema.sh` 로만(D-03) — 새 파일 `admin-budget-sync-pos.ts` 생성 · `stock-dma.ts` 색인 갱신 예상 | 손대지 않는다. SYNC MARKER 지금 `server-repo-commit: dcf612e0` [VERIFIED: relay/src/generated/StockDMA.fbs:1-5] · `dcf612e0` 는 `b80f3117` 의 조상(이 세션 `git merge-base --is-ancestor` 성공) · `git status --short relay/src/generated` 빈 출력 |
| `relay/src/admin/types.ts` `ADMIN_OP` | `AdjustAccountBudget: 11` 추가 · 머리 주석 op 11 행 | 지금 1 ~ 10 [VERIFIED: relay/src/admin/types.ts:37-48] |
| `relay/src/admin/types.ts` `ADMIN_CODE` · `ADMIN_CODE_NAME` | 14 `BUDGET_SYNC_NO_POSITION` · 15 `BUDGET_SYNC_SELF_EPOCH` · 16 `BUDGET_SYNC_NO_JOURNAL` · 17 `BUDGET_SYNC_POS_MISMATCH`(노트 enum 이름) | 지금 0 ~ 13 [VERIFIED: types.ts:54-96] |
| `types.ts` `AdminCommandInput` | `budgetDeltaKrw?: bigint` · `budgetSyncEpoch?: string` · `budgetSyncSeq?: bigint` · `budgetSyncPrevSeq?: bigint` · `budgetSyncSet?: boolean` | 기존 `budgetKrw?: bigint` 선례(ulong → bigint · 「정밀도 손실 금지」 types.ts:138-139) |
| `types.ts` `AdminCommandResult` | 선택 `budgetSync?: { epoch: string; seq: bigint; budgetKrw: bigint }` — **`budget_sync_epoch` 칸이 있을 때만**(null 이면 키 없음) | 노트 「위치 있음 판정은 `budget_sync_epoch` 칸 존재로만」 |
| `types.ts` `AdminAccount` | `budgetSync?: { epoch: string; seq: bigint }[]`(87 전용 · 길이 0 = 위치 없음) | 87 계좌 행 |
| `types.ts` `AdminUsersSnapshot` | `journalEpoch?: string \| null`(선택 칸 — 아래 「87 타입 소비처」) — **null(칸 없음) = 구 서버 · "" = 저널 안 열림 · 값** | ⚠️ 기존 파서 꼴 `a.orderIp() ?? ""` 를 따라 하면 구 서버 신호가 사라진다 |
| `relay/src/dma/envelope.ts` `buildAdminCommandReq` | op 11 일 때만 다섯 칸 · `budget_sync_epoch` 문자열은 `startAdminCommandReq` **앞에서** createString · long/ulong 범위 가드(seq ≤ INT64_MAX · delta int64) · account = account_no 만 | 기존 op 6 가드 꼴(envelope.ts:3669-3672) |
| `envelope.ts` `parseAdminCommandResp` | 86 말미 세 칸 | 생성 accessor: 문자열 칸 없음 → `null`, 빈 문자열 → `""`(아래) |
| `envelope.ts` `parseAdminUsersSnapshot` | `journal_epoch`(null 보존) · 계좌 행 `budget_sync` 벡터 | 원소 null 은 건너뜀(87 기존 규율) |
| `relay/src/admin/admin-conn.ts` | `isLaunchPlanOp` 에 op 11 추가(이름도 「87 없는 op」 로) · 감사 로그는 86 마다 1줄(기존) — op 11 은 초당 몇 건이라 **op 11 만 debug 로 내리는 것**을 검토(재량 · Open A-7) | 사실 4 |
| `relay/tests/helpers/frames.ts` | `FakeAdminCommandRespInput` · `FakeAdminUsersSnapshotInput` · `FakeAdminAccountInput` 에 새 칸(journalEpoch: `string \| null \| undefined` 로 「칸 없음」 흉내) | 기존 `budgetKrw` 「주어질 때만 싣는다」 꼴(frames.ts:2055-2099) |
| `relay/tests/helpers/fake-gateway.ts` | `readAdminCommandRequest` 새 칸 · `defaultAdminHandler` 에 op 11 판정 ⑨ ~ ⑬ · 상태(`journalEpoch` · 계좌별 위치 · `legacyBudgetSyncOp` 플래그) · `FAKE_ADMIN_CODE` 14 ~ 17 | 지금 op > 7 은 code 1(「알 수 없는 명령입니다」) — 구 서버 흉내는 그대로 된다(fake-gateway.ts:1146-1149) |
| `packages/shared/src/admin.ts` | `interpretAdminResult` op 타입 유니온(1 ~ 10)에 11 · 동기화 상태 타입 · `AdminAccountCostsRaw` 확장 · 상태 판정 함수 | `interpretAdminResult(op: 1 \| … \| 10, code)` (admin.ts:665) |
| 87 타입 소비처(relay) | `snapshot-sink.ts`(DB 적재) · `session-sync.ts`(세션 계좌) · `planner.ts`(`AdminSnapshotView`) · `dispatcher.ts` · `admin-api.ts` 는 새 칸을 **무시**해야 한다(Phase 36 `budgetKrw` 가 planner · sink 에 안 들어간 것과 같은 규율 — STATE 「36-02: … planner · sink 에는 들어가지 않는다」). `journalEpoch` 를 **필수 칸**으로 만들면 87 을 손으로 만드는 시험 대역(`admin-dispatcher.test.ts:85` `snapshotOf` · `admin-snapshot-sink.test.ts:365` `snap` · `admin-planner.test.ts` · `hub.test.ts` 등)이 `typecheck:tests` 에서 깨진다 → **선택 칸 `journalEpoch?: string \| null`** 로 두고 파서는 늘 채우며, `undefined` 는 null(구 서버)과 같게 본다(안전한 기본값) | grep `AdminUsersSnapshot\|AdminAccount\b` 결과 relay src 9 · tests 8 파일 |
| `server/src/services/relay-admin-client.ts` · `webapp/src/lib/admin-api.ts` | 계좌 단위 새 relay 경로 · Express 새/바뀐 경로 메서드 · 게이트 409 code | relay-admin-client `setAccountBudget`(237 · 473) 선례 |
| `relay/src/dma/msg-type.ts` · `relay/src/hub/subscription-hub.ts` · `packages/shared/src/relay.ts` | **변경 없음** — 새 MsgType · Envelope 슬롯 없음(노트 「MsgType · Envelope 슬롯 · 기존 필드 · 기존 code 는 무변경」). 67 처리 그대로. 브라우저 wss 프레임에 동기화 상태를 싣지 않는다(B 안은 폴링 없음 · 개요 재조회) | — |
| `relay/src/dma/__tests__/envelope.test.ts` | op 11 왕복 · 86 칸 있음/없음 · 87 journal_epoch null/""/값 · budget_sync 길이 0 | 기존 「P36 admin op 6」 describe 선례(envelope.test.ts:2864) |

**생성 accessor 규칙(확인):** 인용 `const offset = this.bb!.__offset(this.bb_pos, 10);` / `return offset ? this.bb!.__string(this.bb_pos + offset, optionalEncoding) : null;`(문자열 `message()`) · `return offset ? this.bb!.readUint64(this.bb_pos + offset) : BigInt('0');`(정수 `usersRev()`) [VERIFIED: relay/src/generated/stock-dma/admin-command-resp.ts:43-49] — 칸 없음 = `null`, 빈 문자열을 실으면 `""`(offset 이 있으므로). 정수 칸은 없으면 기본값. 그래서 86 의 seq · budget_krw 0 은 「칸 없음」 과 구별되지 않는다 — 판정은 epoch 문자열 칸으로만.
**64비트:** 86 `budget_krw` · `budget_sync_seq` 는 bigint 그대로 보관하고 화면/JSON 으로 나갈 때만 `toNum`(envelope.ts:331 「유일한 변환 경계」). 87 `budgetKrw` 선례는 `toNum(a.budgetKrw(), "admin_account.budget_krw")`(envelope.ts:3827).

### 사실 6 — op 6 경로 전수와 게이트 자리

op 6 으로 끝나는 호출자(전부):

| # | 호출자 | 경로 | 지금 |
|---|---|---|---|
| 1 | 계좌 시트 예수금 저장 | web `setAdminAccountBudget` → Express `PUT /api/admin/accounts/:broker/:accountNo/budget`(admin-accounts.ts:244-264) → `activeLinkUsers` → **사용자마다** relay `PUT /internal/admin/dma-users/:dma/accounts/:broker/:accountNo/budget`(admin-api.ts:700-715) → `dispatcher.setAccountCost` → `#applyCost` | 200 `{ ok, fanout }` · 사용자 항목 error 로 접음 |
| 2 | (구) 사용자 단위 예수금 | Express `PUT /api/admin/dma-users/:dma/accounts/:broker/:accountNo/budget`(admin.ts:676-695) | 웹은 안 부름(`webapp/src/lib/admin-api.ts` 머리 주석 「웹은 더 부르지 않는다」) · 경로는 남음 |
| 3 | 정산: 거래 저장 · 고치기 | `saveLedger` → `sendReflect`(admin-settlement.ts:333-340) | 사용자마다 relay op 6(절댓값 = 읽은 값 + 증감) |
| 4 | 정산: 다시 반영 | `POST /settlement/ledger/:id/retry` → `retryPend` → `reflectDeltas` → `sendReflect`(admin-settlement.ts:468-494) | 같음 |
| 5 | 정산: 거래 지우기(되돌림) | `DELETE /settlement/ledger/:id` → `assertRevertable` → **지운 뒤** `sendReflect`(admin-settlement.ts:413-462) | 같음 |
| 6 | 정산: 확정(바로 출금) | `POST /settlement/settles` → `reflectRows` → `sendReflect`(admin-settlement.ts:516-580) | 같음 |
| 7 | 정산: 취소(되돌림) | `POST /settlement/settles/:id/cancel` → `assertRevertable` → **취소 RPC 뒤** `reflectRows`(admin-settlement.ts:599-656) | 같음 |
| 8 | op 3/op 1 뒤 되싣기 · 0 복구 | relay `#applyServer` → `#reloadCosts` → `#sendCosts`(dispatcher.ts:464-466 · 490-541 · 598-622) — 「다시 반영」 · 계좌 저장 · 사용자 생성 때마다 87 예수금 · 비용률이 **전부 0** 인 계좌도 다른 서버 값으로 다시 채운다(WR-03 R2) | 사용자 조작 없이 자동 |
| 9 | 기준점 맞추기(새) | relay 새 경로 | — |

- **게이트가 한 곳에 떨어지는 자리:** relay 안 — 새 **계좌 단위 메서드**(`dispatcher.setAccountBudgetForAccount` 같은 이름 · 재량)가 게이트 판정 1회 → 그 계좌가 있는 서버 전부에 op 6. 1 · 3 ~ 7 은 Express 가 사용자 팬아웃 대신 이 경로를 **계좌당 1번** 부르게 바꾼다. 2 는 그대로 두되 relay `setAccountCost`(op 6) 앞에서도 같은 게이트를 부른다(남은 경로 막기). 8 은 `#sendCosts` 의 op 6 앞에서 게이트(동기화 켜진 계좌만) — Open B-2.
- 409 패턴: `toRelayError` 가 `IntentError` → `new RelayApiError(409, err.code, INTENT_MESSAGE[err.code] ?? err.code)`(admin-api.ts:385-396). 게이트 거절도 같은 꼴(새 오류 클래스 또는 IntentError 코드 추가 · 메시지는 로그용 · 화면은 code 로 고정 문구).
- **지금 409 가 화면 code 로 못 가는 이유(전 경로):** Express `fanoutOne` 은 relay `ApiError` 를 항목 `{ code, message }` 로 접고 200 을 돌려준다(admin-accounts.ts:124-147). 웹 `flattenFanout` 은 그 항목을 `{ server: dmaUserId, outcome: "failed", message }` 로 바꿔 code 를 버린다(`webapp/src/components/admin/account-linked-summary.ts:195-203`). `useFieldSave` 의 `errorCode` 는 save 가 **throw 한** `ApiClientError` 에서만 채운다(`use-field-save.ts:148`). → 계좌 단위 경로에서 게이트 거절이면 Express 가 **409 를 그대로 던져야**(ApiError 409 `BUDGET_SYNC_BUSY`) ③ 분기가 선다.
- 결과 칩 꼴: 서버별 `ok · failed(code · message) · timeout · offline · skipped` — `#applyCost`(dispatcher.ts:341-365). 계좌 단위 경로는 서버별 1개를 돌려주지만, **예수금 칸 칩 라벨은 바꾸지 않는다**(Open A-14 — Express 가 사용자별 `fanout` 모양으로 되접는다 · 수수료 칸과 `slots` 를 함께 쓰므로). 기준점 맞추기 패널의 결과 칩만 서버 키 라벨(UI-SPEC ②).

### 사실 7 — WR-04 는 반쯤 풀렸다

- 36-UAT 4번: 「공유 계좌 값이 그 사용자의 등록 서버에만 반영되는 문제 … 후속 작업으로 미룸」(`.planning/phases/36-account-budget/36-UAT.md:27-30`).
- quick 261106-ntl 이 계좌 메뉴 저장을 **「그 계좌를 쓰는 DMA 사용자 중 active 등록 서버가 있는 모두」 에게 팬아웃**하게 했다(SUMMARY 「팬아웃 대상 = 기존 RPC admin_accounts_raw 1회로 active 등록 서버가 있는 사용자」). 지금 대상 서버 집합 = **연결 사용자들의 DB 등록(active) 서버 합집합**(admin-accounts.ts:162-170 `activeLinkUsers` → 사용자마다 relay `costTargetRows(intent, target)` → `#serverKeysOf(rows)` · dispatcher.ts:314-331 · 898-904).
- 남은 틈: (a) **87 에만 있는 계좌**(relay 밖 · WinForms 쪽에서 넣은 계좌 · DB 의도 없음)는 대상이 아니다, (b) 같은 서버를 두 사용자가 쓰면 그 서버에 op 6 이 두 번 간다(값이 같아 무해하지만 게이트를 두 번 판정), (c) 사용자마다 게이트가 따로 판정된다.
- 권고(재량 범위 안): **동기화 · 예수금 쓰기 대상 서버 = 그 증권사 enabled 서버 중 (현재 87 에 그 계좌가 있는 서버) ∪ (연결 사용자의 active 등록 서버)** — 87 을 모르는 끊긴 서버는 DB 등록으로 「서버 연결 안 됨」 칩을 띄우기 위해 합집합. op 11 대상도 87 기준(서버는 op 11 을 그 계좌 전 행에 적용 — 사용자 무관). Express 는 `admin_accounts_raw` 에서 등록 서버 목록을 만들어 relay 계좌 경로 바디에 싣고, relay 가 87 기준을 더한다(새 RPC 없음).

### 사실 8 — 정산 돈 경로와 D-07 · D-08

- 미반영 기록 모양: `SettlementPendReason = "unreachable" | "below_one" | "no_server" | "failed" | "timeout"` · `SettlementPendEntry { deltaKrw: number; targetKrw: number | null; reason }` [VERIFIED: packages/shared/src/settlement.ts:140-149]. 저장 자리 = `settlement_ledger.pend jsonb NOT NULL DEFAULT '{}'`(20261120100000_settlement.sql:103) — **사유 값 CHECK 없음**(`settlement_ledger_save` · `settlement_set_pend` 은 `jsonb_typeof = 'object'` 만 본다 · 20261120110000_settlement_ledger_rpc.sql:65-75 · 181-199, pgTAP 은 사유 문자열을 그대로 왕복 단언 · settlement.test.sql:609-625). → **새 사유 · 새 선택 칸은 마이그레이션 없이** shared 타입 · server · web 만 바꾸면 된다.
- 저장 순서: 저장 RPC 에 「보낼 모든 계좌」 pend(목표값 포함 · reason `failed`)를 먼저 남기고(`planPend` · settlement-budget.ts:141-145) → 보내기 → 남은 것으로 덮는다(`recordPend`).
- 목표값 대조: 인용 `if (e.targetKrw !== null) { const v = now[acc]; if (v === undefined) unknown.push(acc); else if (v === e.targetKrw) { landed.push(acc); continue; } }` [VERIFIED: packages/shared/src/settlement.ts:937-946]. 즉 `targetKrw: null` 은 늘 「안 들어감」.
- 다시 반영: `reconcilePend` 뒤 남은 항목의 `deltaKrw` 를 **지금 값 + 증감**으로 다시 계획한다(settlement-budget.ts:236-247 · `planReflect` 의 `targetKrw: nowKrw + deltaKrw` · 108-134). → **D-07 「누른 순간 + 금액」 은 이미 그렇게 동작한다.** 바뀌는 것은 「목표값 대조를 거칠 항목」 의 선정뿐.
- D-07 세 경우를 지금 server 가 가를 수 있는가:
  - (a) 게이트 거절 · 어느 서버에도 안 감: **계좌 단위 경로에서만 확실**(409 `BUDGET_SYNC_BUSY` = 게이트가 보내기 전에 거절). 기록 = `{ deltaKrw, targetKrw: null, reason: "sync_busy" }`(사유 이름 재량). 다시 반영은 지금 값 + 증감(기존 경로 그대로).
  - (b) 보냈는데 기록만 실패: 저장 때 남긴 목표값 pend 가 DB 에 남는다 → 기존 대조가 「지금 = 목표」 면 정리. **알려진 구멍:** 들어간 뒤 체결이 하나라도 있으면 지금 ≠ 목표라 「안 들어감」 으로 보고 다시 더한다(이중 반영). 동기화가 켜지면 다른 서버 체결도 그 값을 바꾸므로 이 구멍이 조금 넓어진다. 기록 실패 자체가 드물어 Phase 44 와 같은 수용을 권하지만 돈 뜻이라 **Open B-3** 으로 사용자에게 묻는다 [ASSUMED].
  - (c) 일부 서버만 반영(한 대 timeout · offline): 지금은 `timeout`/`failed` + 목표값. 다시 반영 때 주문 서버(읽기 출처)가 이미 받았으면 「지금 = 목표」 → 정리되고 못 받은 서버는 영영 안 고쳐진다 · 그 사이 체결이 있으면 「지금 + 증감」 을 **모든 서버에** 다시 보내 받은 서버에 두 번 들어간다. → **Open B-1**(사용자 질문).
- 판별에 필요한 최소 추가 기록: pend 항목에 선택 칸 `servers?: { ok: string[]; missed: string[] }`(jsonb · 마이그레이션 없음) + 사유 `partial`. 계좌 단위 경로가 서버별 결과를 주므로 server 가 바로 채울 수 있다.
- **정산의 「지금 값」 신선도(중요):** `readSettlement` 은 relay `GET /account-costs` 로 읽는다(settlement-budget.ts:54-62). relay 는 서버당 15초에 1번만 op 5 로 87 을 새로 받고 800ms 만 기다린다 — 인용 `export const ACCOUNT_COSTS_REFRESH_MS = 15_000;` · `export const ACCOUNT_COSTS_WAIT_MS = 800;` [VERIFIED: relay/src/admin/admin-api.ts:205-210]. 67 live 는 웹 세션이 그 계좌를 선언한 경우에만 hub 에 있다. op 11 은 87 을 보내지 않는다. → 동기화 켜진 계좌에서 「10초 조용함」 은 「읽은 값이 최신」 을 보장하지 않는다. **게이트 안 기준값 대조**(Pattern 4 의 4번)로 막는다 — Open A-3.
- D-08(지우기 · 취소): 지금 순서는 **판정 → 지우기 RPC → 보내기**(admin-settlement.ts:426-444 · 608-643). 게이트 결과는 보내기 때에야 안다. 권고: 지우기 전에 relay **게이트 사전 확인**(읽기 전용 · 같은 판정)을 불러 막히면 409(D-08 문구) · 통과 후 지우기 → 보내기. 사전 확인과 보내기 사이에 체결이 끼면 보내기가 거절되고, 그때는 기존 「지운 뒤 보내기만 실패」 경로(`unrevertedMessage` 「예수금은 되돌리지 못했어요 — 계좌 메뉴에서 맞춰 주세요」 · settlement-budget.ts:282-285)로 떨어진다 — 좁은 경합 창의 잔여 위험(Open A-4 · 플랜 요약 때 알림).

### 사실 9 — 계좌별 상태를 둘 자리

- relay 가 이미 쓰는 표: `dma_servers`(레지스트리 · 직접 select) · `dma_journal_cursor`(직접 select) · `dma_users`/`dma_credentials` · RPC 군 `dma_admin_*`(intent-store.ts) · `dma_admin_apply_snapshot`(snapshot-sink). 전부 서비스롤.
- 계좌 마스터 `dma_accounts (broker, account_no) PK` · RLS 켬 · anon/authenticated REVOKE · service_role 전권 [VERIFIED: supabase/migrations/20261106300000_dma_accounts_master.sql:44-60].
- 권고: **새 작은 표** `dma_budget_sync_accounts` — `broker` · `account_no`(FK → `dma_accounts` ON DELETE CASCADE) · `mode text CHECK (mode IN ('on','paused','stopped'))` · `stop_reasons jsonb`(종류 + 서버 키) · `enabled_at` · `paused_at` · `stopped_at` · `updated_at` · `updated_by text`. **행 없음 = 시작 전.** RLS 켬 · 정책 0개 · `REVOKE ALL … FROM PUBLIC` + `FROM anon, authenticated` · service_role 전권(dma_accounts 4줄 꼴). 웹은 직접 닿지 않는다(relay → Express → 웹).
  - 왜 `dma_accounts` 열이 아닌가: 마스터 RPC(`admin_accounts_raw` · `dma_admin_update_account` …)와 pgTAP 이 많이 걸려 있고, 쓰는 주체가 relay(저절로 멈춤)라 별 표가 경계가 깔끔하다. 열로 해도 된다(재량).
  - relay 접근: 부팅 때 전부 읽어 메모리(작다 — 계좌 수십), 쓰기는 상태가 바뀔 때만(upsert · 또는 작은 RPC). 자동 멈춤 쓰기 실패 → 메모리는 멈춤 · 재시도 · 로그(재시작하면 on 으로 읽혀 다시 op 11 → 같은 code 14 로 다시 멈춤 — 자가 복구).
- 「켜짐」 판정 = 표 `mode = 'on'`(+ 서버 위치는 보조 — 없으면 op 11 이 code 14 로 멈춤을 낸다). 「위치 있음 = 켜짐」 은 쓰지 않는다(Summary 5번).

### 사실 10 — 동기화 상태를 웹으로

- 어드민 개요: Express `GET /api/admin/users` → `admin_users_raw` RPC ∥ relay `order-endpoints` ∥ relay `account-costs`(admin.ts:351-368). 계좌 메뉴는 `fetchAdminAccounts()`(DB 만) ∥ `fetchAdminUsers()`(개요) 를 함께 부른다(`accounts-client.tsx:143-160`). 정산도 `fetchAccountCosts`(settlement-budget.ts:55).
- 권고: relay `GET /internal/admin/account-costs` 응답 `AdminAccountCostsRaw { servers }`(shared admin.ts:213-215)에 **선택 키 `budgetSync`**(계좌별 상태)를 더한다 → Express `sanitizeAccountCosts` 가 통과시키고(admin.ts:300-323 — 지금은 `servers` 만 만든다 · 손봐야 함) 개요 · 정산 파생이 함께 읽는다. **Supabase 왕복 0 · relay 왕복 0 추가.** 별도 경로는 시트 열 때 한 계좌만 다시 읽는 용도로만(재량).
- 시트 열 때 재조회: 지금 목록 클릭은 `setSelected` 만 하고 다시 읽지 않는다(accounts-client.tsx:176-179). UI-SPEC 재량 19 「시트를 열 때」 → 열 때 `load()` 1회 또는 한 계좌 경로.
- UI-SPEC 상태 판정 입력과 relay 가 이미 가진 것:

| 입력(UI-SPEC 판정표) | relay 원천 | 지금 있나 |
|---|---|---|
| 대상(등록 서버 2대 이상 + 예수금 설정) | 87(계좌 · budgetKrw) ∪ DB 등록 | 있음(개요 slots) |
| 모드(시작 전 / 켜짐 / 사람 멈춤 / 저절로 멈춤 + 이유 + 서버 키) | 새 표 + BudgetSync 메모리 | **새로** |
| 멈춘 시각(사람) | 새 표 `paused_at` | **새로** |
| 따라잡음(붙은 서버 모두) | BudgetSync(위치 vs 출처 마지막 E seq) | **새로** — 게이트와 같은 판정(RPC 없이 메모리 근사 가능: 마지막 op 11 이 그 출처 최신 E 까지 갔는가) |
| 값 같음 | 서버별 현재 예수금(87 + 67 live + **op 11 86 budget_krw**) | 부분 — 86 값을 `liveBudget` 원천에 더해야 신선 |
| 서버 연결 여부 | `adminChip`/journal 상태 | 있음(servers/status) — 계좌 행에 붙여 줌 |

- 「값 같음」 신선도: 대상 서버 T 의 예수금은 op 11 로 바뀌어도 87 이 안 온다. 86 `budget_krw` 를 (서버, 계좌) → `{ krw, atMs }` 로 BudgetSync 가 들고 있다가 `freshLiveBudget` 고르기에 넣는다(types.ts:273-277 의 「더 최근 원천」 규칙 그대로).

### 사실 11 — 웹 표면 앵커 · 테스트

| 파일 | 앵커(확인) | 렌더하는 테스트(lessons 2026-11-12 — 범위에 넣을 것) |
|---|---|---|
| `webapp/src/components/admin/account-master-sheet.tsx` | `<section data-slot="account-sheet-costs">` 667 ~ 690 · `AccountCostFields` 672 ~ 684 | `admin/__tests__/account-master-sheet.test.tsx` · `accounts-client.test.tsx` |
| `webapp/src/components/admin/account-editor.tsx` | `mismatchTailSheet: "저장하면 모두 같아져요"` 151 · `AccountCostFields`(UI-SPEC: `AccountCostFieldsLines` 1042 부근) | `admin/__tests__/account-editor.test.tsx` · `account-master-sheet.test.tsx` |
| `webapp/src/components/admin/accounts-client.tsx` | `AccountRow` 69 ~ 133 · `load` 143 ~ 160 | `admin/__tests__/accounts-client.test.tsx` |
| `webapp/src/components/admin/account-linked-summary.ts` | `flattenFanout` 195 ~ 203(계좌 단위 경로로 바뀌면 손봄) | `admin/__tests__/account-linked-summary.test.ts` |
| `webapp/src/components/admin/use-field-save.ts` | `errorCode` 63 · 148 | (훅 단독 테스트 없음 — account-editor 테스트가 덮음) |
| `webapp/src/components/settlement/account-table.tsx` | `settlement-acc-mismatch` 124 ~ 128 | `settlement/__tests__/open-pools-card.test.tsx` |
| `webapp/src/components/settlement/ledger-row.tsx` | 사유 문장 129 ~ 138(`below_one` 분기) | `ledger-sheet` · `settlement-client*` · `person-cards` · `activity-card` · `name-vs-transfer` · `open-pools-card` · `settle-sheet` 테스트(9개 — `grep -rl LedgerRow`) |
| `webapp/src/components/settlement/reflect-box.tsx` | `REFLECT_TEXT.market` 33 · 렌더 136 | `settlement/__tests__/reflect-box.test.tsx` · `settle-confirm.test.tsx` |
| `webapp/src/components/settlement/settle-confirm.tsx` | 거절 줄 자리(UI-SPEC 159 부근) | `settlement/__tests__/settle-confirm.test.tsx` |

e2e: `webapp/e2e/specs/admin-accounts.spec.ts` · `admin-settlement.spec.ts`(+ `admin.spec.ts`). 픽스처 `webapp/e2e/fixtures/admin`.

### 사실 12 — 시험 틀

- `startFakeGateway()` 두 번 = 독립 인스턴스 2개(fake-gateway.ts 머리 「`startFakeGateway()` 를 두 번 부르면 독립 인스턴스 2개다」) — 서버 2대 시나리오 바탕이 이미 있다.
- admin: role 2 로그인 · 44 기록 · `onAdminCommand(handler)` · `defaultAdminHandler(state)` 가 op 1 ~ 7 흉내(op 5 → 87 · 변경 = 86(rev+1) → 87 · 무변경 = 86 · 실패 = 86) · op > 7 은 code 1 「알 수 없는 명령입니다」(fake-gateway.ts:1100-1149) → **구 서버 op 11 응답이 공짜로 재현된다.**
- 저널: `pushJournalBatch(sock, input)`(80) · `respondObserverLogin`(79). 실 기록기는 Supabase 를 부르므로 2대 통합 시험은 **기록기 · 합산을 대역으로**(BudgetSync 에 `sum()` · `committed` 이벤트를 주입) 두고 AdminConn 만 실 TCP 로 — 범위가 맞다. 실 DB 합산은 pgTAP 이 맡는다.
- 더할 것(fake): 서버 상태에 `journalEpoch: string | null`(null = 구 서버 87 · 칸 없음), 계좌별 `budgetSync: Map<accountNo, Map<epoch, bigint>>`, op 11 판정 ⑨ ~ ⑬(위치 설정 · 14 · 이미 반영 · 17 · 반영 + 1원 하한 · 한도 0 계좌 증감 버림) + ③ ~ ⑧(1 · 16 · 15 · 8) · 86 세 칸 · 87 칸.
- 패턴 참고: `admin-conn.test.ts`(실 TCP · ADMIN_OP), `admin-dispatcher.test.ts`(대역 AdminConnLike), `journal-writer.test.ts`(스텁 RPC).
- pgTAP: `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/<파일>.sql`(일회용 컨테이너에 마이그레이션 재생 · 원격 접속 0). 이미지 `public.ecr.aws/supabase/postgres:17.6.1.104` 가 **지금 로컬에 없다**(이 세션 `docker images` 에 postgres 0) — 스크립트는 받지 않고 멈춘다 → 실행자가 `docker pull` 먼저(메모리 「로컬 준비는 직접」).

### 사실 13 — /healthz

- `/healthz` 는 비밀 없이 통과하는 공개 경로라 **식별자 금지**(order-api.ts 머리 T-15-22 · 「식별자를 담지 않는다」). 본문 전용 · 503 밖 블록 선례: `adminConns`(index.ts:663 「본문 전용(503 판정 밖)」) · `journalGateways` · `accountOrderServers`.
- 권고 자리: `createOrderApi` deps 에 `budgetSync: () => BudgetSyncHealth` 를 더하고 본문 `budgetSync` 키 — `{ accountsOn, accountsPaused, accountsStopped, inFlight, lastSentAgeSec, codeCounts: { "14": n, … }, lagging, seqRegressionSources }` 같은 **계수만**. `journalAlerting` · quote 503 판정에 넣지 않는다(D-16). `infra/relay/README.md` 에 해석 절 1개.

### 사실 14 — D-20 켜기 전 확인(이 저장소에서 알 수 있는 것)

- 비용률이 사는 곳: 87 `AdminAccount.fee_ppm` · `sell_tax_ppm`(op 7 로 설정 · 0 = 미설정)(types.ts:121-125). 저널 E 행 `fee_krw` · `tax_krw` · `realized_pnl_krw` 는 서버가 그 비용률로 계산한 값 — 「비용률 미설정 계좌는 수수료 · 세금 0」(`relay/src/journal/types.ts` JournalRecord 손익 4필드 주석).
- KYOBO112 12/2 「셋 다 0」 묶음 가설(코드로 좁힌 것): 매수 = −수수료 · 평단 모르는 매도 = −(수수료 + 세금) 이므로 **수수료 · 세금이 0 이면 둘 다 0** — 비용률 미설정(fee_ppm · sell_tax_ppm 0) + (매도면) 112 에서 산 적 없는 종목(평단 모름)이면 「셋 다 0」 이 된다. 평단을 아는 매도라면 손익은 0 이 아니어야 한다. [ASSUMED — 운영 데이터 미조회]
- 플랜 태스크가 돌릴 읽기 전용 확인(운영 · 메인 세션 · 사용자 승인 뒤):
  ```sql
  -- ① 112 의 0 묶음 분해(매수/매도 · 평단 유무)
  SELECT trade_date, side, (avg_price = 0) AS avg_unknown,
         count(*) AS n,
         count(*) FILTER (WHERE fee_krw = 0 AND tax_krw = 0 AND realized_pnl_krw = 0) AS all_zero
    FROM public.dma_journal_events
   WHERE gateway = 'KYOBO112' AND notice_type = 'E' AND trade_date BETWEEN '2026-11-30' AND '2026-12-03'
   GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;
  -- ② 네 서버 epoch 형식
  SELECT gateway, journal_epoch, journal_epoch ~ '^[0-9]{8}-[0-9a-f]{32}$' AS ok, last_seq FROM public.dma_journal_cursor ORDER BY gateway;
  -- ③ 저널 계좌번호와 87 계좌번호 모양 대조(대상 계좌)
  SELECT gateway, account_no, count(*) FROM public.dma_journal_events
   WHERE notice_type = 'E' AND trade_date >= '2026-11-30' GROUP BY 1, 2 ORDER BY 1, 2;
  ```
  + 어드민 계좌 메뉴(또는 relay `account-costs`)에서 네 서버 대상 계좌의 예수금 ≠ 0 · 비용률 ≠ 0 확인 · 87 `journal_epoch` 네 값이 서로 다른지 · **대상 계좌가 KB121 · KYOBO127(이번 배포 대상 아님 — 옛 바이너리) 87 에도 있는지**(있으면 「옛 버전」 으로 그 계좌 전체가 멈춘다 · 계약 요지 5).
- 네 서버 epoch 는 12-03 실측으로 서로 다르다(CONTEXT specifics) — 형식 확인은 ② 로.

### 사실 15 — 배포 표면

| 디렉터리 | 배포 | 비고 |
|---|---|---|
| (gh-trade) | 서버 4대 · 장 마감 뒤 · 사용자 지시 · gh-trade 런북 `53-DEPLOY.md` | 120 → 117 → 119 → 112 |
| `supabase/migrations/` | `supabase db push --linked --yes`(허용 규칙 접두사 그대로 · 파이프 금지) | 인덱스 잠금 때문에 장 마감 뒤 · 버전은 그 자리에서 원격 머리 확인 |
| `relay/` | `scripts/deploy-relay.sh`(GCP_PROJECT_ID · SUPABASE_URL · NOTIFICATION_CHANNEL_ID) · 메인 세션 · `dangerouslyDisableSandbox` · 배포 직전 `git status -sb` | 장 마감 뒤 |
| `server/` | `scripts/deploy-server.sh`(CORS_ALLOWED_ORIGINS 포함 — 라이브 env 에서 추출) | git push 로 안 나간다(메모리 「배포 경로는 디렉터리별로」) |
| `webapp/` · `packages/shared` | git push = Vercel 프로덕션 | 백엔드가 막히면 push 금지 |

순서: gh-trade 4대 → DB → relay → server → webapp push. relay 가 먼저 올라가도 87 `journal_epoch` 칸 없음으로 구 서버를 알아보고 op 11 을 안 보내면 안전하다(노트). **배포 직후 아무 계좌도 켜지지 않는다**(D-10 — 기준점 맞추기가 켜기) → 켜기는 D-20 확인 뒤 장 마감 뒤 사람이.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---|---|---|---|
| 이중 반영 방지 | relay 쪽 「보낸 seq 장부」 | 서버의 `prev_seq` 대조(code 17) + 「이미 반영」(code 0) | 위치 정본은 서버(D-02 ②) · relay 장부는 크래시 · 재배포 겹침에서 틀린다(53-CONTEXT D-23) |
| 플랫버퍼 조립 | 손 바이트 | 생성 빌더(`AdminCommandReq.add…`) · `sync-relay-schema.sh` | vtable 슬롯은 생성물이 정본 |
| 증감 합산 | relay 메모리 누적 | DB RPC(커밋된 범위) | 재시작 · 재생 · 갭에서 메모리 누적은 깨진다(D-02 ①) |
| 「더 최근 예수금」 고르기 | 새 비교 | `freshLiveBudget`(types.ts:273-277) 에 86 원천 추가 | 36 WR-02 규칙 한 벌 |
| 서버별 결과 칩 | 새 칩 | `RESULT_CHIP` · `costChipOf` · `AdminServerResult` | UI-SPEC Component Inventory |
| 장중 판정 | 시각 계산 | shared `isSettlementMarketHours` | UI-SPEC |
| 주문 서버 판정 | 새 규칙 | `resolveEffectiveOrderServer` · `summarizeAccountCosts` | 웹 · relay · 정산이 한 벌 |

**Key insight:** 이 phase 의 돈 안전은 「relay 가 똑똑하게 기억하기」 가 아니라 **서버 대조(17) + DB 커밋 범위 + 게이트 한 번**에서 나온다. relay 상태는 언제든 버리고 87 에서 다시 읽을 수 있게 짠다.

## Runtime State Inventory

(리네임 phase 는 아니지만 켜기 · 되돌리기에 런타임 상태가 걸려 있어 적는다.)

| Category | Items Found | Action Required |
|---|---|---|
| Stored data | gh-trade users.toml `budget_sync` 위치(서버 4대 · 기준점 맞추기 때 생김) · 새 표 `dma_budget_sync_accounts`(켜짐 · 멈춤) · `settlement_ledger.pend` 새 사유 | 위치는 서버가 쓴다(손으로 안 적음). gh-trade 를 구 바이너리로 되돌리면 위치가 지워진다 → 다시 올린 뒤 기준점 맞추기(노트) |
| Live service config | 없음 — relay 운영 설정 · 스위치 없음(전체 비상 스위치 기각) | — |
| OS-registered state | 없음 | — |
| Secrets/env vars | 없음 — 새 Secret · env 없음(admin 연결은 기존 관찰자 비밀) | — |
| Build artifacts | relay 생성물(`relay/src/generated/**`) — SYNC MARKER `dcf612e0` → `b80f3117` | D-03 첫 태스크 |

## Common Pitfalls

### Pitfall 1: 재접속 뒤 옛 위치로 op 11
**What goes wrong:** 세대가 바뀌었는데 메모리의 마지막 86 위치로 `prev_seq` 를 보냄 → 서버가 크래시로 되감겼으면 code 17 이 막아 주지만, 막지 못하는 경우(서버 위치가 우연히 같은 값)는 없다 — 그래도 노트 규칙 1 위반이고 불필요한 17 왕복이 생긴다.
**How to avoid:** AdminConn 세대 변경(87 null) → 그 서버 위치 캐시 폐기 → 새 87 "snapshot" 이벤트에서만 복원.
**Warning signs:** 재접속 직후 code 17 연속.

### Pitfall 2: 「위치 없음 = 0」
**What goes wrong:** 87 `budget_sync` 길이 0 을 seq 0 으로 보고 1 부터 합산 → 그 epoch 의 과거 체결 전체가 재생돼 예수금이 크게 뛴다.
**How to avoid:** 위치 없음이면 op 11 을 보내지 않는다 — 계좌가 켜져 있으면 「저절로 멈춤(시작 위치 없음)」. 위치 설정은 세 절차에서만.

### Pitfall 3: 출처 epoch 가 하루 중 바뀜(저널 재초기화)
**What goes wrong:** 기록기 `beginEpoch(resync)` 로 새 epoch 가 시작되면 대상 서버에는 새 epoch 위치가 없다(code 14). 옛 epoch 꼬리(마지막 위치 ~ 옛 epoch 끝)도 아직 안 보냈을 수 있다.
**How to avoid:** ① 옛 epoch 꼬리를 먼저 끝까지 보낸다(옛 epoch 는 닫혔으므로 상한 = 그 epoch 최대 seq · RPC 에 상한 null 허용 또는 별도 max 조회) ② 그다음 새 epoch 위치 설정 `seq 0`(노트 셋째 절차 「epoch 변경 seq 0 명시」) ③ 그 뒤 증감. 출처의 새 epoch 가 형식 밖이면 보내지 않고 멈춤.
**Warning signs:** relay error 로그 「[journal] 저널 재동기화 — epoch 변경 또는 보관 범위 밖」.

### Pitfall 4: seq 역행 창의 잃은 체결
**What goes wrong:** writer 가 역행 창 seq 로 온 레코드를 DB 에 안 넣는다(사실 3) → 그 체결은 동기화로 안 간다 → 영구 갈림.
**How to avoid:** 막을 수는 없다(gh-trade 쪽 사건). 출처에 `seqRegressions` 가 있으면 /healthz 계수 + 대조 경고(「값이 달라요」)가 잡는다. 요지 5 의 「그 묶음에 경고」 는 UI-SPEC 에 별도 상태가 없어 「값이 달라요」 로 드러나게 둔다(Open A-9).

### Pitfall 5: 기록기 따라잡는 중(백로그)
**What goes wrong:** relay 재시작 · 관찰자 재접속으로 replaying 동안 커밋이 몇 초 늦다 — 그 사이 게이트를 통과시키면 미적재 체결이 빠진 값을 쓴다.
**How to avoid:** 게이트는 관찰자 live + 큐 빔을 출처 전부에 요구(Pattern 4). 합산 상한은 늘 「막 커밋된 last_seq」.

### Pitfall 6: FIFO 굶김 · timeout 연쇄
**What goes wrong:** 대상 서버가 느려 op 11 이 5초 timeout — 계좌마다 쌓이면 어드민 저장이 수십 초 밀린다.
**How to avoid:** (T, 계좌, 출처) 1건 비행 · 대기 0 · timeout/offline 이면 그 대상은 다음 깨움까지 쉼(타이머 없이 다음 committed 이벤트 · 다음 87 에서 재개).

### Pitfall 7: 87 칸 「없음」 을 "" 로 뭉개기
**What goes wrong:** 기존 파서 습관 `?? ""` 로 `journal_epoch` 를 읽으면 구 서버(null)와 저널 안 열림("")이 같아져 구 서버에 op 11 을 보낸다 → code 1 「알 수 없는 명령입니다」.
**How to avoid:** `journalEpoch: string | null` 그대로 · 테스트로 세 경우 고정.

### Pitfall 8: 계좌 단위 게이트를 사용자 팬아웃으로 여러 번
**What goes wrong:** 사용자 A 호출은 통과 · B 호출은 거절 → 한 서버는 새 값 · 다른 서버는 옛 값. 정산이면 「미반영」 이 사실과 다름.
**How to avoid:** Express 는 계좌당 relay 1회(사실 6).

### Pitfall 9: 다른 어드민 도구의 op 6
**What goes wrong:** relay 밖에서 같은 서버 예수금을 바꾸면 게이트를 거치지 않는다.
**확인한 것:** gh-trade 저장소에서 44 를 조립하는 비생성 코드는 UAT 도구 `server/scripts/uat/observer_probe.py` 뿐이고, 그 도구는 op 5 만 보낸다 — 인용 「44 op 5(ListUsers) — 이 도구가 보내는 유일한 관리자 명령이다. 변경 op 는 여기 없다(D-24).」 · 「실서버 변경은 relay 만(D-24)」 [VERIFIED: grep ../gh-trade/server/scripts/uat/observer_probe.py:56 · 437]. WinForms 클라(`client/`)에는 생성 타입만 있고 admin 송신 코드가 없다(grep 0건). 남는 길은 **서버 정지 중 users.toml 손편집**(gh-trade `server/CLAUDE.md` 「users.toml 손편집은 정지 중만」)뿐이다.
**How to avoid:** 첫날 절차 문서에 「동기화 켠 계좌의 예수금은 gh-radar 계좌 메뉴로만 고친다 · 손편집 뒤에는 기준점 맞추기」 를 적는다.

### Pitfall 10: 마이그레이션 버전 충돌 · 인덱스 잠금
**What goes wrong:** 다른 세션이 같은 버전을 먼저 원격에 올림(lessons 2026-11-13) · 장중 인덱스 생성이 `dma_journal_apply` 를 잠가 기록기 재시도 · /healthz 경고.
**How to avoid:** 버전은 적용 직전 원격 머리 확인 · `ls supabase/migrations | cut -c1-14 | sort | uniq -d` · push 는 장 마감 뒤.

### Pitfall 12: 예수금 0 서버의 얼어붙은 위치
**What goes wrong:** 켜진 계좌에서 한 서버 예수금이 0 인 동안 relay 가 그 서버로 아무것도 안 보내면 위치가 멈춘다. 나중에 op 6 으로 값을 넣으면 다음 op 11 이 멈춰 있던 구간 증감을 그 값 위에 또 더한다.
**How to avoid:** Pattern 6 — 0 서버에는 증감 0 전진만 보내고, 게이트 op 6 직전 0 서버 위치를 커서까지 민다.
**Warning signs:** 0 → 값 저장 직후 그 서버 값이 다른 서버보다 체결 손익 합만큼 크거나 작다.

### Pitfall 11: 기준점 맞추기 중 일부 실패를 「켜짐」 으로
**What goes wrong:** 한 서버만 위치 설정 실패 → 표는 on · 그 서버는 code 14 로 곧 「저절로 멈춤」 → 사용자는 방금 켰는데 멈춤을 본다.
**How to avoid:** UI-SPEC 재량 9 의 일부 실패 줄로 먼저 알리고, 다시 누르면 모든 서버를 다시 맞춘다(재량 9 그대로) — Open A-8.

## Code Examples

### op 11 조립 (권고 · 기존 op 6 가드 꼴)
```typescript
// relay/src/dma/envelope.ts — buildAdminCommandReq 안(op 11 갈래). 문자열은 startAdminCommandReq 앞에서.
const INT64_MAX = (1n << 63n) - 1n;
const sync = input.op === ADMIN_OP.AdjustAccountBudget
  ? {
      delta: input.budgetDeltaKrw ?? 0n,              // long(부호 있음)
      epoch: b.createString(input.budgetSyncEpoch ?? ""), // 빈 값이면 서버 code 1 — 호출자가 막는다
      seq: input.budgetSyncSeq ?? 0n,                 // 0 ~ INT64_MAX
      prev: input.budgetSyncPrevSeq ?? 0n,
      set: input.budgetSyncSet ?? false,
    }
  : null;
if (sync !== null) {
  if (sync.delta < -INT64_MAX - 1n || sync.delta > INT64_MAX) throw new RangeError("budget_delta_krw 가 long 범위가 아니다");
  for (const v of [sync.seq, sync.prev]) if (v < 0n || v > INT64_MAX) throw new RangeError("budget_sync seq 가 0~INT64_MAX 가 아니다");
  if (sync.set && sync.delta !== 0n) throw new RangeError("위치 설정에는 증감을 실을 수 없다"); // 서버 code 1 을 relay 에서 먼저
}
// … startAdminCommandReq 뒤
if (sync !== null) {
  AdminCommandReq.addBudgetDeltaKrw(b, sync.delta);
  AdminCommandReq.addBudgetSyncEpoch(b, sync.epoch);
  AdminCommandReq.addBudgetSyncSeq(b, sync.seq);
  AdminCommandReq.addBudgetSyncPrevSeq(b, sync.prev);
  AdminCommandReq.addBudgetSyncSet(b, sync.set);
}
```
(생성 메서드 이름은 sync 뒤 생성물에서 확인 — flatc 규칙상 `addBudgetDeltaKrw` 꼴이 될 것 [ASSUMED].)

### 86 · 87 새 칸 파싱 (권고)
```typescript
// parseAdminCommandResp — 「위치 있음」 = epoch 칸 존재
const epoch = r.budgetSyncEpoch(); // string | null
return { …기존, ...(epoch !== null ? { budgetSync: { epoch, seq: r.budgetSyncSeq(), budgetKrw: r.budgetKrw() } } : {}) };

// parseAdminUsersSnapshot — null 보존(구 서버 신호)
return { usersRev: r.usersRev(), users, journalEpoch: r.journalEpoch() /* null | "" | 값 */ };
```

### 86 code 분기 (권고 · 상태기계 요지)
```typescript
switch (res.code) {
  case 0:  if (res.budgetSync) pos.set(key, res.budgetSync.seq); lastBudget.set(T, acc, res.budgetSync?.budgetKrw); break; // 반영 · 이미 반영 · 위치 전진
  case 17: if (res.budgetSync) pos.set(key, res.budgetSync.seq); markDirty(key); break;   // 돌려준 위치부터 다시 합산(즉시 1회 · 상한 N)
  case 14: stopAccount(acc, { kind: "no_position", servers: [T] }); break;                 // 「KB117 에 시작 위치가 없어요」
  case 15: stopAccount(acc, { kind: "same_epoch", servers: [S, T] }); break;               // 레지스트리 오설정
  case 16: parkTarget(T); break;                                                            // 다음 깨움 · 다음 87 에서 다시
  case 8:  dropTarget(acc, T); requestSnapshot(T); break;                                   // 그 서버에 계좌 없음(경합)
  default: log.error(...); stopAccount(acc, { kind: "relay_error", servers: [T] });         // 1 · 5 = relay 버그(구 서버는 87 로 미리 거른다)
}
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|---|---|---|---|
| 서버마다 자기 체결만 조정(Phase 41 D-32) | op 11 로 다른 서버 체결 증감 전달 | gh-trade 53(b80f3117) | 서버 간 예수금이 같은 값으로 수렴 |
| op 6 장중 무제한(Phase 44 D-13) | 동기화 켜진 계좌는 게이트 · 409 | 이 phase | 정산 「미반영 · 체결 중」 사유 |
| 예수금 쓰기 = 사용자 팬아웃(quick 261106-ntl) | 계좌 단위 relay 경로 1회(권고) | 이 phase | WR-04 마저 닫힘 · 결과 칩 라벨 서버 키 |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|---|---|---|
| A1 | 저널 `account_no` 와 87 `accountNo` 가 운영에서 같은 문자열 | 사실 1 | 합산이 0 행 → 동기화가 아무것도 안 보냄(조용한 실패). D-20 ③ SQL 로 확인 |
| A2 | 생성 메서드 이름이 `addBudgetDeltaKrw` · `budgetSyncEpoch()` 꼴 | Code Examples | 컴파일 오류로 바로 드러남(무해) |
| A3 | KYOBO112 「셋 다 0」 = 비용률 미설정 + 평단 모르는 매도 | 사실 14 | 원인이 다르면 켜기 전 확인 태스크가 다른 조치를 낸다 |
| A4 | 결과 기록만 실패한 뒤 체결이 끼어 생기는 이중 반영은 Phase 44 와 같이 수용해도 된다 | 사실 8 (b) | 드문 경우 한 번 더 더해짐 — 동기화로 구멍이 조금 넓어지므로 **사용자 확인 대상(Open B-3)** |
| A7 | gh-trade 쪽에 relay 밖 op 6 송신자는 없다(손편집 제외) | Pitfall 9 | 있으면 게이트 우회 — 운영 절차로만 막음 |
| A5 | op 11 왕복 RTT 수 ms ~ 수십 ms(사내망 · WG) | 사실 4 | 느리면 FIFO 점유 증가 — 1건 비행 규칙이 상한 |
| A6 | `dma_journal_events` 크기는 수백만 행 이하 | 사실 1 | 인덱스 생성이 길어지면 장 마감 뒤에도 기록기 지연 — 적용 시각 조정 |

## Open Questions

### (B) 사용자에게 먼저 물을 것 — 돈 · 보이는 동작이 바뀜

**B-1. 일부 서버에만 반영된 정산 미반영의 「다시 반영」 (D-07 셋째 경우) — RESOLVED (사용자 2026-12-03 · (가) 못 받은 서버만 맞춤 · 45-CONTEXT D-07 개정 ②)**
- 기저: op 6 은 「값 쓰기」 라, 한 서버(예: KB117)가 끊겨 못 받은 미반영을 「지금 값 ± 금액」 으로 다시 보내면 이미 받은 KB120 에 두 번 들어간다. 지금 코드는 그렇게 동작할 수 있다.
- 선택지:
  - (가) **받은 서버의 값을 못 받은 서버에 맞춘다** — 다시 반영 = 못 받은 서버에만, 받은 서버(주문 서버 우선)의 지금 값을 쓴다(게이트 통과 때). 미반영 칩 · 「다시 반영」 링크는 지금과 같다. D-07 이 예로 든 방법. 추가 기록 1칸(받은/못 받은 서버 목록 · DB 변경 없음).
  - (나) **일부라도 받았으면 「반영됨」 으로 본다** — 미반영 칩을 붙이지 않고, 못 받은 서버는 돌아오면 계좌 메뉴 「값이 달라요」 → 기준점 맞추기로 푼다(D-09 길과 같음). 가장 단순하지만 정산 화면엔 흔적이 없다(UI-SPEC E9 partial 행이 바뀜).
  - (다) 지금처럼 「지금 값 ± 금액」 을 모든 서버에 — 이중 반영 위험(권하지 않음).
- **권고: (가)** — D-07 예시 · UI-SPEC E9 와 맞고, 받은 서버에는 다시 안 들어간다.

**B-2. 새 서버에 계좌를 추가했는데(op 3 뒤 되싣기 · D-13) 그 순간 체결 중이라 게이트가 닫혀 있으면 — RESOLVED (사용자 2026-12-03 · (가) 그 순간엔 복사하지 않음 · 45-CONTEXT D-13 개정)**
- 기저: D-13 은 「사람 조작 없이 값 + 위치 자동 복사」, 계약 요지 4 는 「op 3 뒤 되싣기도 게이트」. 둘이 부딪히는 순간이다(드묾 — 보통 장 마감 뒤 계좌 추가).
- 선택지:
  - (가) **그 순간엔 복사하지 않는다** — 새 서버 예수금은 0(미설정)으로 남고 계좌 메뉴에 「값이 달라요」 가 떠 사람이 「기준점 맞추기」 로 끝낸다. 0 서버는 동기화 대상에서 빠지므로 다른 서버 사이 전달은 계속된다.
  - (나) **조용해질 때까지 자동으로 다시 시도** — 다음 체결 신호 때마다 게이트를 다시 보고 통과하면 복사(장중이면 수 분 ~ 장 마감까지 늦어질 수 있음 · 「언제 되는지」 가 안 보임).
  - (다) 게이트 없이 지금처럼 복사 — 체결이 겹치면 그 체결 몫이 새 서버에서 빠진 채 시작(D-04 취지 위반).
- **권고: (가)** — 드문 경우를 사람 눈에 보이게 두고, 자동 재시도 로직(타이머 없음 원칙과 충돌)을 만들지 않는다.

**B-3. 「매매 서버에 보냈는데 결과 기록만 실패한」 정산 반영의 다시 반영 — RESOLVED (사용자 2026-12-03 · (가) Phase 44 그대로 · 45-CONTEXT D-07 개정 ③)**
- 기저: 이 경우 서버 DB 에는 저장 때 남긴 목표값만 있다. 다시 반영은 「지금 값 = 목표값」 이면 「이미 들어감」 으로 보고 넘어가지만, 그 사이 체결이 한 건이라도 있으면 값이 달라 **한 번 더 더한다**. Phase 44 는 이것을 드문 경우로 받아들였고(결과 기록 실패 자체가 드묾), 동기화가 켜지면 다른 서버 체결도 값을 바꾸므로 확률이 조금 오른다.
- 선택지:
  - (가) **Phase 44 그대로 받아들인다** — 드물고, 생기면 계좌 메뉴 「값이 달라요」 · 정산 표 숫자로 알아차려 예수금 저장으로 고친다.
  - (나) **이 경우만 다시 반영을 막고 「직접 확인 뒤 계좌 메뉴에서 맞춰 주세요」 로 안내** — 이중 반영은 없지만 사람이 매번 확인해야 한다(새 문구 1줄 · UI-SPEC 보충).
- **권고: (가)** — 기록 실패는 Supabase 쓰기 실패일 때만이고 그때는 경고 로그가 남는다.

### (A) 플래너가 정할 것 — 코드 모양

- **A-1 깨움 신호 — RESOLVED(권고):** 기록기 새 이벤트 `committed { epoch, lastSeq, fillAccounts }`(Pattern 1). `applied` 는 그대로.
- **A-2 계좌 단위 relay 경로 — RESOLVED(권고):** `PUT /internal/admin/accounts/:broker/:accountNo/budget`(절댓값) · `POST …/budget-delta`(정산 · `{ deltaKrw, basisKrw, basisServer }`) · `POST …/budget-sync/baseline`(기준점) · `POST …/budget-sync/pause` · 상태는 `account-costs` 에 얹음. 이름 재량. Express 계좌 메뉴 · 정산은 계좌당 1회 호출 · 게이트 409 는 Express 가 그대로 409 로.
- **A-3 정산 기준값 신선도 — OPEN(권고 있음):** (가) 게이트 안에서 basis 서버 op 5 → 87 값 = `basisKrw` 확인, 다르면 409 같은 code(체결 중 · 사용자에게 같은 문구) — server 계산 그대로 · 권고. (나) relay 가 새 87 로 목표값을 직접 계산(증감만 받음) — server pend 의 사전 목표값과 실제 목표값이 달라질 수 있어 D-26 ③ 사전 기록 뜻이 흐려진다. 동기화 꺼진 계좌는 Phase 44 그대로(게이트 · 대조 없음) 둘지, 모든 계좌에 대조를 걸지도 함께 정할 것(권고: 켜진 계좌만 — D-04 범위).
- **A-4 지우기 · 취소 사전 확인 — RESOLVED(권고):** relay 게이트 「확인만」 경로 → 막히면 D-08 409 · 통과 뒤 지우기 → 보내기. 잔여 경합은 기존 「되돌리지 못했어요」 경로(플랜 요약 때 사용자에게 한 줄로 알림).
- **A-5 상태 저장 — RESOLVED(권고):** 새 표 `dma_budget_sync_accounts`(사실 9).
- **A-6 AdminConn 세대 — OPEN:** `generation` 게터 추가 vs 86 결과에 세대 동봉. 어느 쪽이든 「같은 세대 87 뒤에만 op 11」 을 시험으로 고정.
- **A-7 op 11 감사 로그 수준 — OPEN:** `[ADMIN] 명령 결과(86)` info 가 op 11 마다 찍히면 relay 로그(Cloud Logging relay_docker 30일)가 불어난다. op 11 code 0 은 debug, 그 밖 code 는 info 권고(gh-trade 서버 로그 수준 정책과 같은 결).
- **A-8 기준점 일부 실패 시 모드 — OPEN:** on 유지 + 일부 실패 줄(권고 · UI-SPEC 재량 9) vs 시작 전으로 되돌림.
- **A-9 seq 역행 표시 — RESOLVED(권고):** /healthz 계수 + relay error 로그만 · 화면은 「값이 달라요」 로 드러남(UI-SPEC 에 별도 상태 없음).
- **A-10 code 1 · 5(relay 버그) 화면 사유 — OPEN:** UI-SPEC 에 문구가 없다. 권고: 출처 epoch 형식 · seq 범위 · set+delta 를 relay 가 보내기 전에 검사해 code 1 이 실제로는 구 서버(87 null 로 이미 거름)밖에 안 나오게 하고, 그래도 오면 error 로그 + 「옛 버전」 사유가 아니라 「동기화 상태를 읽지 못했어요」 줄(재량 5 문구) 재사용 — UI-SPEC 보충 한 줄로 기록.
- **A-11 상수 — RESOLVED(잠정 유지):** 조용함 10초 · 위치 전진 2,000 seq / 1분. 바꾸면 gh-trade 에 알림(D-02).
- **A-12 2대 통합 시험 범위 — RESOLVED(권고):** 실 TCP fake 게이트웨이 2대 + 실 AdminConn + 대역 기록기 · 대역 합산(사실 12).
- **A-13 예수금 0 대상 서버 — RESOLVED(권고):** Pattern 6(0 아닌 증감은 안 보내고 증감 0 전진만 · 게이트 op 6 직전 0 서버 위치를 커서까지 밀기). 새 계기 하나라 인박스 노트를 닫을 때 gh-trade 에 한 줄 알린다(D-02 「숫자를 바꾸면 알린다」 취지).
- **A-14 예수금 칸 결과 칩 라벨 — RESOLVED(권고):** 계좌 단위 relay 호출 1회로 바꿔도 Express 가 응답을 **지금의 사용자별 `fanout` 모양으로 되접어** 준다(서버 결과를 그 서버가 active 인 연결 사용자마다 복제). `AccountCostFields` 는 예수금 · 수수료가 `slots`(「<DMA id> · <서버>」)를 함께 쓰고 수수료(op 7)는 사용자 팬아웃 그대로라, 라벨을 바꾸면 한 시트 안에서 두 칸의 칩 모양이 갈린다. 게이트 거절은 fanout 이 아니라 409 로 던진다.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|---|---|---|---|---|
| Node | 전 패키지 | ✓ | v24.21.0 | — |
| pnpm | 시험 · 빌드 | ✓ | 11.15.1 | — |
| Docker | pgTAP 러너 | ✓ | 29.8.2 | — |
| pgTAP 이미지 `public.ecr.aws/supabase/postgres:17.6.1.104` | `verify-dma-orders-price-check.sh` | ✗(로컬에 없음) | — | 실행자가 `docker pull` 먼저(로컬 준비는 직접) |
| supabase CLI | db push(배포) | ✓ | 2.75.0 | — |
| gh-trade 저장소 · 기준 커밋 `b80f3117` | 생성물 동기화 | ✓(`dcf612e0` 이 조상 확인) | — | — |
| gh-trade 서버 4대 새 빌드 | 라이브 UAT | ✗(배포 전 · 사용자 지시 대기) | — | 배포 전엔 fake 게이트웨이 시험만 |

**Missing dependencies with no fallback:** 라이브 UAT 는 gh-trade 4대 배포 뒤에만.
**Missing dependencies with fallback:** pgTAP 이미지(pull).

## Validation Architecture

### Test Framework

| Property | Value |
|---|---|
| Framework | vitest(relay · server · shared · webapp) · Playwright(webapp e2e) · pgTAP(supabase) |
| Config file | 각 패키지 기존 설정(새 설정 없음) |
| Quick run command | `pnpm --filter @gh-radar/relay exec vitest run tests/budget-sync.test.ts --maxWorkers=2` |
| Full suite command | `workflow.build_command` + 패키지별 아래 명령(동시 세션이면 한 세션만 전체) |

패키지별 명령(저장소 루트에서 동작 · server 의 `test` 스크립트는 맨 `vitest`(감시 모드)라 반드시 `exec vitest run`):

- relay: `pnpm --filter @gh-radar/relay exec vitest run <파일|폴더> --maxWorkers=2` · 타입: `pnpm --filter @gh-radar/relay run typecheck && pnpm --filter @gh-radar/relay run typecheck:tests`
- shared: `pnpm --filter @gh-radar/shared exec vitest run src/__tests__/<파일> --maxWorkers=2` · 빌드 `pnpm --filter @gh-radar/shared build`(server · webapp 이 dist 를 본다)
- server: `pnpm --filter @gh-radar/server exec vitest run tests/routes/<파일> --maxWorkers=2`
- webapp: `pnpm --filter @gh-radar/webapp exec vitest run src/components/admin src/components/settlement --maxWorkers=2` · 타입 `pnpm --filter @gh-radar/webapp run typecheck`
- e2e: `pnpm --filter @gh-radar/webapp exec playwright test e2e/specs/admin-accounts.spec.ts e2e/specs/admin-settlement.spec.ts --workers=1`
- pgTAP: `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql`(+ 회귀 `--test supabase/tests/settlement.test.sql` · `--test supabase/tests/dma_journal_apply.test.sql`)

`workflow.test_command` 은 relay · webapp 만 돈다 — server · shared 는 위 명령을 플랜 검증에 따로 적는다. `workflow.build_command` 에는 server 타입 체크가 없다 → server 를 바꾸는 플랜은 `pnpm --filter @gh-radar/server run typecheck` 를 더한다. 시험 파일 위치: server `include: ["tests/**/*.test.ts", "src/**/*.test.ts"]` · relay 같은 꼴 [VERIFIED: server/vitest.config.ts:12 · relay/vitest.config.ts:22] · shared 는 include 지정 없음(기본 패턴) · 기본 `maxWorkers` 2(`packages/shared/vitest.config.ts`). 위 명령은 이 세션에서 **실행하지 않았다**(동시 세션 메모리 보호) — 첫 플랜에서 한 번 돌려 확인.

### 계약 점 → 시험 지도

| 계약 점 | Behavior | Test Type | Automated Command | File Exists? |
|---|---|---|---|---|
| C-2 코덱 | op 11 다섯 칸 왕복 · 범위 가드 · set+delta 거부 | unit | `… relay exec vitest run src/dma/__tests__/envelope.test.ts --maxWorkers=2` | ✅(describe 추가) |
| C-2 코덱 | 86 epoch 칸 있음/없음 · seq 0 · budget 0 | unit | 위와 같음 | ✅ |
| C-2 코덱 | 87 journal_epoch null / "" / 값 · budget_sync 길이 0 / 2 · 자기 epoch 항목 | unit | 위와 같음 | ✅ |
| C-2 AdminConn | op 11 은 87 대기 · 보정 op 5 없음(prevRev null 포함) | integration(실 TCP) | `… relay exec vitest run tests/admin-conn.test.ts --maxWorkers=2` | ✅ |
| C-1 깨움 | committed 이벤트: 행 0개 배치에도 · 배치 epoch · E 계좌 · 리스너 예외 격리 | unit | `… tests/journal-writer.test.ts` | ✅ |
| 판정 ⑨ | 기준점 → set · prev 안 읽음 · 덮어쓰기 | unit(BudgetSync · 대역) + fake | `… tests/budget-sync.test.ts` | ❌ Wave 0 |
| 판정 ⑩ | 위치 없음 → code 14 → 계좌 저절로 멈춤(DB 기록) · 이후 op 11 0건 | unit | 같음 | ❌ |
| 판정 ⑪ | 같은 범위 재전송 → code 0 이미 반영 · 위치 그대로 | unit + fake | 같음 | ❌ |
| 판정 ⑫ | 틀린 prev → 17 → 돌려준 위치부터 재합산 1회 | unit | 같음 | ❌ |
| 판정 ⑬ | 반영 → 위치 전진 · 86 budget 기록 · 증감 0 + 2,000 seq 뒤처짐 → 1분 1번 전진 | unit | 같음 | ❌ |
| 규칙 1 | 세대 변경 → 위치 폐기 · 새 87 전 송신 0 | integration(fake 2대) | `… tests/budget-sync-gateway.test.ts` | ❌ |
| 규칙 2 | 합산 시작 = 위치 + 1 · prev = 위치 | unit | budget-sync.test.ts | ❌ |
| 규칙 3 | 87 자기 epoch 항목 무시 · 출처 키 = 대상이면 합산 안 함(옛 자기 epoch 포함) | unit | 같음 | ❌ |
| 규칙 4 | rev 로 87 캐시 안 함 | unit | admin-conn.test.ts | ✅ |
| 규칙 5 | 대상 서버 예수금 0 → 그 서버로 op 11 안 보냄 | unit | budget-sync.test.ts | ❌ |
| 규칙 6 | code 16 그 서버만 대기 · 15 묶음 멈춤 · 8 대상 갱신 · 구 서버(87 null) 미송신 | unit + fake | 같음 · gateway 시험 | ❌ |
| D-02 ⑥ | 두 서버 epoch 같음 → 멈춤 + 경고 · 송신 0 | unit | budget-sync.test.ts | ❌ |
| 1건 비행 | (T, 계좌, 출처) 당 op 11 대기열 ≤ 1 · timeout 뒤 다음 깨움에 재개 | unit | 같음 | ❌ |
| Pattern 6 | 0 서버: 0 아닌 증감 미송신 · 증감 0 전진만 · 게이트 op 6 직전 위치 밀기 → 값 넣은 뒤 이중 반영 0 | unit + fake | budget-sync.test.ts · budget-sync-gateway.test.ts | ❌ |
| 기준점 게이트 | 기준점 맞추기는 조건 1 ~ 2 만(위치 없는 시작 전 계좌도 켜짐) · 켜지지 않은 계좌의 마지막 체결 시각도 기록 | unit | budget-sync.test.ts | ❌ |
| C-4 게이트 | 켜진 계좌: 체결 10초 안 → 409 · 송신 0 / 관찰자 replaying → 409 / 따라잡음 미달 → 409 / 통과 → 서버마다 op 6 | unit(dispatcher · 대역) | `… tests/admin-dispatcher.test.ts` | ✅(추가) |
| C-4 게이트 | 켜지지 않은 · 멈춘 · 대상 아닌 계좌는 게이트 없음 · op 7 은 게이트 없음 | unit | 같음 | ✅ |
| C-4 게이트 | relay 재시작 직후 10초 거절(fail closed) | unit | budget-sync.test.ts | ❌ |
| C-4 경로 | 계좌 단위 경로 409 → Express 409 `BUDGET_SYNC_BUSY` 그대로 | route | `… server exec vitest run tests/routes/admin-accounts.test.ts --maxWorkers=2` | ✅(추가) |
| D-07 (a) | 게이트 거절 → pend `{targetKrw: null, reason: sync_busy}` → 다시 반영 = 지금 + 증감 | route + shared unit | `… server … tests/routes/admin-settlement-ledger.test.ts` · `… shared exec vitest run src/__tests__/settlement-reflect.test.ts` | ✅ |
| D-07 (b) | 보냈는데 기록 실패 → 지금 = 목표면 정리(기존) | route | admin-settlement-ledger.test.ts | ✅(회귀) |
| D-07 (c) | 일부 서버 반영 → B-1 답대로(받은 서버 재반영 0) | route | 같음 | ❌(B-1 뒤) |
| D-08 | 지우기 · 취소: 사전 확인 거절 → 409 · 지우기 RPC 0 · relay 쓰기 0 | route | `admin-settlement-ledger.test.ts` · `admin-settlement-settle.test.ts` | ✅(추가) |
| 기준값 대조 | basis ≠ 새 87 → 409(같은 code) · 송신 0 | unit | admin-dispatcher.test.ts | ✅(추가) |
| C-8 멈춤 | 멈춤 → DB paused · op 11 0 · 재시작(표 다시 읽기) 뒤에도 0 · 기준점 → on | unit(store 대역) | budget-sync.test.ts | ❌ |
| C-7 기준점 | 서버마다 op 6 → 출처마다 set(seq = 커서) · 끊긴 서버 칩 offline · 일부 실패 칩 | unit + fake 2대 | budget-sync-gateway.test.ts | ❌ |
| DB 합산 | 범위 경계(after 제외 · upto 포함) · E 만 · 다른 gateway · epoch 제외 · apply_error 행 포함 · REVOKE anon/authenticated | pgTAP | `bash scripts/verify-dma-orders-price-check.sh --test supabase/tests/budget_sync.test.sql` | ❌ |
| DB 상태 표 | CHECK · FK cascade · RLS 켬 · anon/authenticated 권한 0 | pgTAP | 같음 | ❌ |
| C-10 healthz | budgetSync 계수 · 식별자 키 없음(`accountNo\|userId` grep) · 503 판정 불변 | unit | `… relay exec vitest run tests/order-api.test.ts --maxWorkers=2` | ✅(추가) |
| C-9 상태 9종 | shared 판정 함수: 시작 전(값 같음/다름) · 켜짐 · 전달 중(무색) · 값이 다름(따라잡음 + 다름) · 사람/저절로 멈춤 · 확인 전 · 대상 아님 | unit | `… shared exec vitest run src/__tests__/admin.test.ts` | ✅(추가) |
| C-9 ① 블록 | 9종 렌더 · 칩 톤 · 단추 · 서버 값 줄(주문 먼저 · warn 색) · D-15 기존 불일치 줄 숨김 | component | `… webapp exec vitest run src/components/admin --maxWorkers=2` | ❌ 새 파일 + ✅ master-sheet |
| C-9 ② 패널 | 미리 선택 · 직접 입력 0/빈칸 비활성 · 장중 줄 · 거절/일부/전체 실패 줄 · radiogroup 방향키 | component | 같음 | ❌ |
| C-9 ③ | errorCode `BUDGET_SYNC_BUSY` → D-05 문구 · aria-invalid · Enter 재전송 · blur 무전송 | component | account-editor.test.tsx | ✅(추가) |
| C-9 ④ | 행 칩 3종 · 문제 없으면 없음 | component | accounts-client.test.tsx | ✅(추가) |
| C-9 ⑤ ~ ⑧ | 다름 줄 링크(대상 있을 때만) · 미반영 사유 「체결 중」 · 안내 줄 방향 · 장중 줄 자리별 · 지우기/취소 거절 문구 | component | `src/components/settlement` | ✅(추가) |
| e2e | 계좌 시트 블록 · 기준점 패널 열고 닫기(relay 대역) · 정산 미반영 사유 1건 | e2e | playwright `--workers=1` | ✅(spec 추가) |
| 폰 360 · 390 | UI-SPEC 🧪 backstop 항목 | manual(시각) | — | manual |
| 라이브 | gh-trade 4대 배포 뒤 KB · 교보 계좌 전부: 기준점 → 한쪽 체결 → 다른 쪽 따라옴 · 멈춤 · 재시작 뒤 유지 | UAT | 노트 「확인 방법」 | manual |

### Sampling Rate
- **Per task commit:** 그 태스크 파일 단위 vitest(`--maxWorkers=2`) + 바꾼 컴포넌트를 렌더하는 상위 테스트 폴더
- **Per wave merge:** relay 전체 · webapp `src/components/admin src/components/settlement` · server `tests/routes` · shared 전체 + 타입 체크
- **Phase gate:** `workflow.build_command` + 패키지 전체 시험 + pgTAP 3건 + e2e 2 spec 녹색 뒤 `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `relay/tests/budget-sync.test.ts` — 판정 ⑨ ~ ⑬ · 규칙 1 ~ 6 · 게이트 · 멈춤 영속(대역)
- [ ] `relay/tests/budget-sync-gateway.test.ts` — fake 게이트웨이 2대 · 실 AdminConn · 대역 기록기/합산
- [ ] `relay/tests/helpers/fake-gateway.ts` · `frames.ts` 확장(op 11 판정 · 86/87 새 칸 · journalEpoch null 흉내)
- [ ] `supabase/tests/budget_sync.test.sql`
- [ ] `webapp/src/components/admin/__tests__/account-budget-sync.test.tsx`
- [ ] pgTAP 이미지 pull(`docker pull public.ecr.aws/supabase/postgres:17.6.1.104`)

## Security Domain

`security_enforcement: false`(`.planning/config.json`) — 이 절은 생략한다(메모리 「보안검사 안 함」). 단 기존 규율은 그대로 지킨다: 새 RPC · 표 anon/authenticated REVOKE · /healthz 식별자 금지 · 로그 계좌번호 마스킹(`maskAccountNo`).

## Suggested Plan Decomposition (참고용)

| Wave | 플랜 | 내용 | 의존 |
|---|---|---|---|
| 1 | 45-01 | **생성물 동기화 + 노트 대조(D-03 첫 태스크)** · 코덱(op 11 · 86 · 87) · `ADMIN_OP`/`ADMIN_CODE` · AdminConn op 11 제외 · fake 게이트웨이 · frames 확장 · envelope/admin-conn 시험 | — |
| 1 | 45-02 | DB: 합산 RPC · 부분 인덱스 · 상태 표 · pgTAP(버전은 적용 직전 확인) | — |
| 2 | 45-03 | relay `BudgetSync` 핵심: committed 이벤트 · 위치 · op 11 · code 분기 · 멈춤 영속 · healthz · 단위 시험 | 01 · 02 |
| 2 | 45-04 | shared: 동기화 상태 타입 · 판정 함수 · `AdminAccountCostsRaw` 확장 · pend 새 사유(B-1 답 반영) | 01 |
| 3 | 45-05 | relay 계좌 단위 경로 4개 · 게이트 · 기준값 대조 · 기준점 · op 3 뒤(B-2 답) · account-costs 에 상태 · 2대 통합 시험 | 03 · 04 |
| 3 | 45-06 | server: 계좌 예수금 경로 계좌 단위로 · 409 통과 · 정산 sendReflect/retry/지우기·취소 사전 확인 · 시험 | 04(경로 계약) |
| 4 | 45-07 | web 계좌 메뉴: ① 블록 · ② 패널 · ③ 거절 · ④ 행 칩 · 시트 열 때 재조회 · 시험 | 04 · 06 |
| 4 | 45-08 | web 정산 ⑤ ~ ⑧ · 시험 · e2e 2 spec | 04 · 06 |
| 5 | 45-09 | 운영: D-20 확인(읽기 전용 SQL · 사람 확인) · 첫날 켜는 절차 문서 · README healthz 절 · 배포(메인 세션) · 라이브 UAT · 인박스 노트 done | 전부 |

규모: 플랜 8 ~ 9개(ROADMAP 추정 5 ~ 8 보다 많음 — 계좌 단위 경로 · 정산 경로 변경이 추가됐다). 메모리 「plan-phase 소요 실측」 기준 화면 + DB + server phase 는 2.5 ~ 3시간.

## Sources

### Primary (HIGH confidence)
- 이 저장소 코드(이 세션에서 직접 읽음): `relay/src/journal/writer.ts` · `relay/src/admin/admin-conn.ts` · `relay/src/admin/types.ts` · `relay/src/admin/dispatcher.ts` · `relay/src/admin/admin-api.ts` · `relay/src/journal/status.ts` · `relay/src/registry/{registry,pipelines}.ts` · `relay/src/dma/envelope.ts`(3640 ~ 3859) · `relay/src/generated/stock-dma/admin-command-resp.ts` · `relay/tests/helpers/{fake-gateway,frames}.ts` · `server/src/routes/{admin-accounts,admin-settlement,admin}.ts` · `server/src/services/settlement-budget.ts` · `packages/shared/src/{settlement,admin}.ts` · `webapp/src/components/admin/{accounts-client,account-master-sheet,use-field-save,account-linked-summary}.ts(x)` · `webapp/src/components/settlement/{account-table,reflect-box}.tsx`
- 마이그레이션: `20260924200000_dma_journal_tables.sql` · `20261028210000_dma_journal_pnl.sql` · `20261007200000_gateway_key_rename.sql` · `20261106300000_dma_accounts_master.sql` · `20261120100000_settlement.sql` · `20261120110000_settlement_ledger_rpc.sql` · `supabase/tests/settlement.test.sql`
- 계약: `docs/inbox/from-gh-trade/261203-budget-sync-op11.md`(확정본) · `git -C ../gh-trade show b80f3117:server/src/protocol/StockDMA.fbs`(현 생성물과 diff — 말미 append 만 확인) · `../gh-trade/.planning/phases/53-account-budget-sync/53-CONTEXT.md`
- 결정: `45-CONTEXT.md` · `45-UI-SPEC.md` · ROADMAP Phase 45 절 · `36-UAT.md` · quick `261106-ntl` SUMMARY/PLAN · `tasks/lessons.md` · STATE.md

### Secondary / Tertiary
- 없음(웹 검색 불필요 — 내부 phase)

## Metadata

**Confidence breakdown:**
- 코드 사실(1 ~ 15): HIGH — 해당 줄을 직접 읽음(인용 · 줄 번호)
- 아키텍처 권고(계좌 단위 경로 · committed 이벤트 · 새 표): MEDIUM — 기존 패턴과 맞지만 플래너 · 사용자 확인 대상
- 운영 값(표 크기 · KYOBO112 원인 · 계좌번호 일치): LOW — 운영 DB 미조회, D-20 확인 SQL 로 해소

**Research date:** 2026-12-03
**Valid until:** 2026-12-17(gh-trade 서버 배포 · 다른 세션의 relay/정산 변경이 있으면 앵커 줄 번호 재확인)
