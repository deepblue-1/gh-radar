# relay 운영 지식 (Phase 17)

출처: `.planning/STATE.md` §「Phase 17 이 남긴 재사용 가능한 사실 (2026-09-20)」에서 2026-09-24 이관(quick-260924-blo) — 본문은 원문 그대로다.

- **생성물 재동기화는 `RELAY=` 가 필수다.** `cd /Users/alex/repos/gh-trade/server && RELAY=/Users/alex/repos/gh-radar/relay ./scripts/sync-relay-schema.sh [--check]`. 기본값이 메인 체크아웃이라 worktree 에서 빼먹으면 엉뚱한 트리를 고친다. 스크립트 소유자는 **gh-trade** 이고 flatc 는 **25.12.19** 고정. `relay/src/generated/**` 손편집 금지 — `--check` 차이 0 이 그 증거다.
- **`INBOUND_MSG_TYPES` 한 줄과 hub 명시 `case` 는 언제나 같은 커밋에서 자란다.** 번호만 먼저 넣으면 그 사이 빌드에서 프레임이 `default:` 로 조용히 떨어진다(PC-12). 더 나아가 **의도적으로 무시하는 번호에도 명시 `case`** 를 준다 — `default:` 에 맡기면 `unhandledFrameCount()` 계수기가 의도된 무시를 함께 세어 진짜 위반을 가린다(17-03).
- **21 `GetVITriggerReq` 는 요청 거래소 FIFO 로 귀속한다.** 빈 61 응답은 거래소를 담지 않으므로 KRX·NXT 2회 요청의 **순서**로만 귀속하고, 귀속할 근거가 없으면 **캐시를 고치지 않는다**(지어낸 귀속은 틀린 칸의 사용자 입력을 지운다). 본문 있는 61 은 본문이 정본이고 FIFO 는 head 와 일치할 때만 소비한다. 구현 `relay/src/hub/subscription-hub.ts` `#pendingViGets`, 상수 `VI_PREFETCH_EXCHANGES` (17-05).
- **LED 판정 순수함수: `webapp/src/components/trading/latch-led.tsx` 의 `latchLedStateOf(kind, server)`.** 색·클릭 가능·라벨·툴팁을 **한 식**으로 정한다. 입력은 마지막 서버 에코 스냅샷 1건뿐 — 폼 더티값도 LED 색도 읽지 않는다. 취소 무장은 `cancelQtyEnabled || cancelTradeEnabled` 이고 **`cancelQtyTrackEnabled` 는 본문에서 주석으로도 언급하지 않는다**(봉인 게이트가 본문 grep 0). 매수는 `buyWatchSide !== "1"` 이면 초록 2단계·클릭 불가 (17-07 / 17-11).
- **통보 묶기 순수함수: `webapp/src/lib/order-notices.ts` 의 `mergeOrderNotices(rows, windowMs = 3000)` · `mergeKeyOf(row)`.** 3초 창 기준은 **그 묶음의 첫 통보 시각** 고정(슬라이딩이면 한 행이 무한히 큰다). 자동주문 체결 + 자동주문 **매도 접수만** 묶고 매수 접수·거부·취소·정정·수동·주체 미상은 묶지 않는다. 묶인 행의 가격은 합계가 아니라 **범위(min~max)** 다. 같은 파일의 `orderActionWord`/`orderActionSide`/`orderNoticeLabel` 은 **인자에 문구 키가 아예 없어** 문구 파싱이 구조적으로 불가능하다 (17-10).
- **표시 문자열의 주인은 shared 순수함수 하나다.** `packages/shared/src/strategy-display.ts` 의 `sideDisplayText(side, orderNo, pendingStatus, board)` — 접미는 **배타가 아니라 누적**이다(Q-ID ∧ 접수대기 ∧ 시간외종가 = `매수QP/종가`, C# `NotificationHub.cs:172` 정본, 사용자 확정). 같은 파일의 `serverMsgBadge(src)` 는 **동등 비교만** — `includes`/정규식은 서버 어휘가 늘면 조용히 깨진다 (17-01 / 17-09).
- **취소 제외의 유일 근거는 `pendingCancelSent` bool 하나다.** `pendingStatus` 문구 비교 금지(두 소비처 `account-panel.tsx`·`vi-client.tsx` 에 조건식 0건이 게이트). 서버가 브로커 앞에서 R 로 답하므로 relay `order.cancel` 은 그 행을 **거부하지 않는다** — 화면이 버튼을 감추는 것으로 충분 (17-02 / 17-09).
- **`0` 은 권위값이지 「모른다」가 아니다.** `RelayQuote.kc`(KRX 정규장 종가)가 `0` 이면 종전 표기, `> 0` 이면 `종가`. **벽시계로 판정하지 않는다** — `stock-orderbook-section.tsx` 의 `new Date(` grep 0 이 그 게이트다. 스냅샷 props 폴백도 금지(서버의 「아니다」가 「모른다」로 퇴행한다) (17-08 / 17-11).
- **★ 낡은 `packages/shared/dist` 가 typecheck 를 통과시킨다.** 계약을 바꿨으면 `pnpm --filter @gh-radar/shared build` **먼저** — 안 그러면 소비처 타입 체크가 옛 dist 를 보고 초록이 된다(Phase 16 에서 실제로 데였고 Phase 17 에서도 같은 순서를 지켰다).
- **★ gh-trade mock 게이트웨이를 띄우려면 macOS 툴체인이 살아 있어야 한다.** `server/scripts/build.sh --server-only` 는 Homebrew `g++-15` 를 쓰지만 macOS SDK 를 거치므로 **Xcode 라이선스 미동의면 전부 막힌다**(`clang`·`xcrun`·`strings` 까지). Xcode 를 올린 뒤에는 `sudo xcodebuild -license` 를 먼저 하라. **그리고 `server/build/` 의 낡은 바이너리를 「HEAD」로 착각하지 마라** — 2026-09-20 에 거기 있던 빌드는 2026-09-13 자였고 78·36·37·38·`krx_close_price`·`request_kind` 가 전부 없었다. 바이너리 실사는 `python3` 바이트 카운트로 한다(`strings` 는 Xcode 게이트에 걸려 **0 을 거짓으로 돌려준다**).

## 관찰자 기록 연결 (Phase 19)

주문 기록(주문 내역 · 체결 · 자동주문 기록)의 **유일한 기록 경로**다. relay 가 부팅 즉시 게이트웨이에 관찰자 연결 1개를 열고
(사용자 접속·장 시간과 무관 — D-13), 게이트웨이 저널을 받아 Supabase `dma_journal_apply` 로 적용한다. 사용자 세션 경로는
DB 에 쓰지 않는다(D-01). 결선은 `relay/src/index.ts`, 모듈은 `relay/src/journal/*`.

- **커서와 epoch.** 커서 `dma_journal_cursor(gateway, journal_epoch, last_seq, updated_at)` 는 게이트웨이(`KB`)당 1행이다.
  relay 는 로그인 **전에** 커서를 읽어 `since_seq = last_seq` · `epoch` 로 로그인한다(그래서 게이트웨이 키는 로그인 응답이 아니라
  relay 설정 `DMA_BROKER`, 기본 `KB` 다). epoch 는 게이트웨이 저널 저장소의 세대 — 저장소가 초기화되면 바뀐다. seq 는 epoch
  안에서 1씩 증가한다. 커서 조회: `select * from dma_journal_cursor;`
- **유실 0 · 이중 적용 0 의 근거.** 커서는 적용 RPC **트랜잭션 안에서만** 전진한다. relay 가 죽거나 종료 drain(2초)을 못 끝내도
  다음 부팅이 커서부터 재생하고, 겹친 재생은 이벤트 PK `(gateway, journal_epoch, seq)` 가 흡수한다. 적용 RPC 가 실패하는 동안에는
  같은 배치를 재시도하고 커서도 멈춘다(연속 3회면 healthz `journal.state = db_error`). 투영 실패 이벤트는
  `dma_journal_events.apply_error` 에 사유가 남고 커서는 계속 간다(포이즌 격리).
- **resync 로그.** `[journal] 저널 재동기화 — epoch 변경 또는 보관 범위 밖`(error)은 게이트웨이가 「since 로 이어받을 수 없다」고
  답했다는 뜻이다 — epoch 가 바뀌었거나 since 가 보관분(당일+전일)보다 오래됐다. relay 는 새 epoch 첫 레코드부터 받는다.
  같은 날 여러 번 보이면 게이트웨이 저널 저장소가 흔들리는 것이니 gh-trade 쪽 로그를 본다.
- **seq 역행 신호.** `[JOURNAL] 저널 seq 역행 — 같은 epoch 인데 게이트웨이 head 가 받은 seq 보다 작다`(error) + healthz
  `journal.seqRegressions`(부팅 뒤 횟수) · `journal.lastSeqRegressionAgeSec`. 게이트웨이가 같은 epoch 를 되살렸지만 최신 날짜 파일을
  잃은 경우다. relay 는 `resync` 값과 무관하게 **마지막 수신 seq 를 유지**하고 곧바로 live 가 된다 — gh-trade 는 이때 다음 seq 를
  `since+1` 로 올리기로 했다(Phase 23 합의). 비우면 1..head 재생 → since+1 → 갭 → 재접속이 끝없이 반복된다. **503 은 아니다**
  (스트림은 정상). 보이면 게이트웨이의 잃은 구간(head+1..since)이 DB 에는 있고 게이트웨이에는 없는 상태이니 gh-trade 에 알리고,
  게이트웨이가 그 구간 seq 를 **다시 쓰지 않는지**(since+1 부터 이어지는지) 확인한다 — 다시 쓰면 relay 는 중복으로 보고 건너뛴다.
  그 경우는 healthz `journal.duplicatesAfterRegression`(> 0) · `journal.lastDuplicateAfterRegressionAgeSec` 와 error 로그
  `[journal] seq 역행 뒤 잃은 구간의 seq 로 레코드가 왔다 — 게이트웨이 seq 재사용 의심`(firstReusedSeq · lostAfterSeq ·
  lostThroughSeq)으로 드러난다 — 그 레코드(새 주문·체결)는 DB 에 **없다**. 503 은 아니다. gh-trade 에 알리고 그 구간을 대조한다.
- **로그인 거부 = 재시작 전 복구 없음.** 게이트웨이가 관찰자 로그인을 거부하면(`[JOURNAL] 관찰자 로그인 거부 — 재접속 중단`)
  relay 는 재접속을 멈추고 `rejected` 로 굳는다(계정 잠금·로그 폭주 방지 — D-13 · T-19-28). 원인은 거의 항상 비밀 불일치다.
  두 값을 맞춘 뒤 **relay 를 재배포(또는 컨테이너 재시작)** 해야 풀린다. 게이트웨이만 재시작해서는 안 풀린다.
  비밀 주입·순환 절차는 `infra/relay/README.md` §Secret 4종 값 주입(순서: 게이트웨이 재시작 → relay 재배포).
- **알림.** 장중(평일 08:00~20:00 KST · 휴장일 제외)에 `rejected` 는 즉시, 그 밖의 비-live 는 180초 뒤 `/healthz` 503 → 기존 uptime
  `gh-radar-relay-healthz` · 정책 `gh-radar-relay-down`(≈ 3분 + 5분 창). 장 밖에서는 200 이고 본문 `journal` 에만 드러난다 — 밤사이
  끊김은 알림이 아니라 아침 확인 대상이다. 끊겨도 호가·주문 자체는 영향이 없고, 주문 기록만 DB 에 들어오지 않는다.
  relay 로그는 Cloud Logging `relay_docker` 에 30일 남는다(재배포에도 유지) —
  `gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND jsonPayload.message:"[JOURNAL]"' --project=gh-radar --freshness=1h --format='value(timestamp,jsonPayload.message)'`
  (`:` 는 대소문자 무시라 `[journal]` 도 함께 잡힌다). VM 에서 실시간은 `sudo docker logs gh-radar-relay 2>&1 | grep -E '\[JOURNAL\]|\[journal\]' | tail -50`.
  `[JOURNAL]` 은 관찰자(연결·로그인·상태 전이), `[journal]` 은 기록기(적용 RPC·커서·재동기화)다.
- **알림 문서는 요약만 둔다.** `ops/alert-relay-down.yaml` 의 documentation 은 GCP 상한이 **10,240 바이트**다. 넘으면
  `deploy-relay.sh` 가 컨테이너를 새로 띄운 뒤 정책 갱신 단계에서 exit 1 로 끝난다(19-12 에서 10,834 바이트로 실제 발생).
  그래서 8번은 4줄 요약 + 이 절 링크만 두고 상세는 아래 「상태별 대응」에 쓴다. 문서를 늘릴 땐 9,500 바이트 이하를 지킨다
  (측정: `ruby -ryaml -e 'print YAML.load_file("ops/alert-relay-down.yaml")["documentation"]["content"].bytesize'`).
  문서만 고쳤으면 relay 재배포 없이 `GCP_PROJECT_ID=gh-radar NOTIFICATION_CHANNEL_ID=<채널 ID> bash scripts/deploy-relay.sh --alert-only`
  로 정책만 갱신한다(빌드·VM 배포·KB uptime check 를 건너뛴다 — KYOBO 감시는 healthz 실측에 맞춰 동기화).
- **상태별 대응 (알림 8번 상세).** healthz 본문 `journal.state` 기준. `vpn:false` 가 같이 보이면 알림 문서 2번(VPN)이 먼저다.
  - `rejected` — 게이트웨이가 관찰자 로그인을 거부했다. relay 재시작 전에는 다시 시도하지 않는다(위 「로그인 거부」). 두 비밀
    (Secret Manager `gh-radar-dma-observer-secret` · 게이트웨이 `config/observer.toml`)이 같은지 **해시로** 대조하고(값을 화면에
    찍지 말 것 — `infra/relay/README.md` §Secret 4종 값 주입), 맞춘 뒤 relay 를 재배포(또는 컨테이너 재시작)한다.
  - `connecting` · `logging_in` · `replaying` 이 오래간다 — 게이트웨이가 관찰자 로그인(5)을 모르는 구버전이면 로그인 응답
    타임아웃이 반복된다. 게이트웨이 재시작 중이면 스스로 붙는다(재접속 상한 없음 · 30초 간격). `replaying` 이 길면 `lagSeq` 가
    줄고 있는지 본다.
  - `db_error` — 관찰자는 붙었지만 적용 RPC(`dma_journal_apply`)가 연속 실패한다. Supabase SQL 편집기에서
    `select * from dma_journal_cursor;` 로 커서(`last_seq` · `updated_at`)가 멈췄는지,
    `select seq, apply_error from dma_journal_events where apply_error is not null order by seq desc limit 20;` 로 투영 실패가
    쌓였는지 본다. 적용 RPC 가 실패하는 동안 커서는 전진하지 않으므로 **유실은 없다** — 복구되면 같은 배치부터 다시 적용된다.
  - `journal.seqRegressions` > 0 — **503 이 아니다**(표시 신호). 위 「seq 역행 신호」.
  - `journal.projectionErrors` > 0 · `journal.lastProjectionErrorAgeSec` — 부팅 뒤 누적 투영 실패(19-REVIEW WR-05). **503 이 아니다**
    (포이즌 격리 — 원문은 적재되고 커서는 전진하므로 `state` 는 live). 그만큼의 통보가 주문 행에 반영되지 않았다는 뜻이다 —
    게이트웨이 업데이트로 새 `notice_type`/`request_kind` 가 생겼거나 CHECK 위반이 체계적으로 난다. 위 `db_error` 의
    `apply_error` 조회로 사유를 보고, 값이 짧은 간격으로 계속 늘면 투영 RPC 수정이 필요하다. (전략 스트림은
    `journal.strategy.projectionErrors`.) relay 재시작 시 0 으로 돌아간다 — DB 정본은 `apply_error is not null` 행 수다.
  - `journal.mapping` — `{ rows, skipped, emptySnapshotsRejected }`(계수만 · 503 판정 밖 · 19-REVIEW WR-04). 관찰자 로그인 응답의
    계좌 매핑 스냅샷 관측값이다. `emptySnapshotsRejected` > 0 이면 게이트웨이가 성공 응답에 **유효 매핑 0행**을 보냈다(users.toml
    로드 실패 · 계좌번호 형식 변경) — relay 는 교체를 거부하고 직전 매핑(메모리 · `dma_account_access`)을 유지한다. 로그
    `[journal] 빈 매핑 스냅샷 — 교체 거부`. 게이트웨이 users.toml 을 확인한다. `skipped` > 0 은 마지막 스냅샷에서 형식 이상으로
    버린 항목 수다 — 그 계좌의 주문은 아무에게도 안 보인다(로그 `skipAccount`). 게이트웨이 매핑을 **의도적으로 전부 비우려면**
    relay 가 거부하므로 운영 SQL(`delete from dma_account_access where gateway = '<키>';`)로 한다.
  - `journal.strategy` (Phase 25 — 전략 이벤트 스트림) — `{ lastSeq, headSeq, lagSeq, dbError, queueDepth, paused, projectionErrors }`. **503 판정 밖**(표시
    신호 — `journal.state` 는 주문 스트림 기준 그대로). `dbError:true` 는 `dma_strategy_apply` 연속 실패다 — 원격 마이그레이션
    (`dma_strategy_events` · `dma_strategy_apply`)이 적용됐는지 먼저 본다. 관찰자는 전략 쪽 장애로 소켓을 끊지 않고 **전략 수신만
    멈춘다**(주문 기록은 계속 — WR-01). `paused` 가 그 사유다:
    - `"overflow"` — 전략 큐 상한(적용 RPC 지속 실패 · DB 지연). 전략 큐가 비면(적용 복구) 관찰자가 재로그인 1회로 전략 since 를
      이어받는다 — 유실 없음(since 는 멈춘 동안 전진하지 않는다).
    - `"contract"` — 게이트웨이가 필수 키(`seq > 0` · `trade_date` YYYY-MM-DD)를 어긴 전략 이벤트를 보냈다. relay 로그
      「전략 이벤트 필수 키 계약 위반」 에 seq · 칸 이름이 있다. **자동 재개하지 않는다**(재로그인해도 같은 이벤트가 재생된다) —
      gh-trade 쪽 수정 뒤 relay 재시작(또는 다음 재접속)으로 그 seq 부터 다시 받는다.
    - `"cursor"` — 부팅 시 전략 커서(`dma_journal_cursor` 전략 칸) 읽기 실패(19-REVIEW WR-01). 주문 저널은 주문 커서만으로
      붙어 계속 기록한다. relay 가 전략 커서를 백오프(1→30초)로 다시 읽고, 읽히면 재로그인 1회로 전략 since 를 이어받는다.
      오래가면 전략 칸 마이그레이션(Phase 25) · 권한을 본다. 로그 「전략 커서 읽기 실패」.
    - `null` — 받는 중. 기록기 로그는 `stream:"strategy"` 로 갈린다.
- **전환 순서 (D-14, 20:00 이후 · 사용자 승인).** ① DB 마이그레이션(추가 전용) → ② 관찰자 비밀 두 곳 → ③ gh-trade 게이트웨이 배포 ·
  재시작(관찰자 지원판) → ④ relay 배포(`git status -sb` 재확인 — 메인 체크아웃 HEAD/작업 트리를 빌드한다) → 검증(`journal.state` live ·
  `dma_account_access` 행 수 · 커서 행) → ⑤ server 배포 → ⑥ webapp push(= Vercel 프로덕션). 게이트웨이가 relay 보다 먼저여야 한다 —
  관찰자를 모르는 옛 게이트웨이에 새 relay 가 붙으면 로그인 응답 타임아웃이 반복된다(장 밖이라 503 은 아니지만 기록은 0).
- **롤백.** relay 는 `bash scripts/deploy-relay.sh --rollback <이전 태그>` — 이전 relay 는 사용자 세션 경로로 `dma_orders` 를 다시 쓴다
  (동결 해제 = 수용 가능한 롤백 상태). 배포 스크립트의 비밀 사전 검사는 롤백에도 4종을 요구하므로 관찰자 비밀은 지우지 않는다(옛
  이미지는 그 env 를 무시한다). server 는 이전 revision, webapp 은 Vercel 이전 배포 승격. DB 는 추가 전용이라 롤백하지 않는다.

## radar-gw 호스트 공유 — gh-trade 시세 원본 운반기 (2026-10-05)

출처: gh-trade 인박스 `docs/inbox/from-gh-trade/261005-tick-raw-archive-gcs.md`(gh-trade quick-261005-fxh, 정본 문서는 gh-trade `server/tools/archive/README.md`). 와이어·DB·relay 무변경 — radar-gw **호스트**에만 얹힌 것이라 relay 운영자가 알아야 할 제약만 적는다.

- **radar-gw 에 gh-trade 소유물이 있다.** 시스템 사용자 `tickarc`(홈 `/var/lib/tickarc`, nologin, ed25519 키 `radar-gw-tickarc` + 119 호스트키 고정 known_hosts) · `/usr/local/lib/tick-archive/tick-archive.sh` · `/etc/tick-archive.env` · `tick-archive.service`(oneshot, Nice 19 · IO idle · MemoryMax 600M · OOMScoreAdjust 500 — 메모리가 모자라면 relay 보다 먼저 죽는다, rsync `--bwlimit` 10MiB/s) · `tick-archive.timer`(매일 22:00 KST, 장 밖) · apt `rsync`(딸린 `rsync.service` 는 disabled 그대로). 타이머는 사용자가 119 에 키를 등록한 뒤 켠다(설치 직후는 disabled).
- **지우지 말 것:** `tickarc` 사용자 · `/var/lib/tickarc` · `tick-archive.*` 유닛 · `rsync` 패키지. 키를 다시 만들면 119(실거래 호스트) `authorized_keys` 등록을 사용자가 다시 해야 한다.
- **radar-gw 재생성 · 이전 · 디스크 정리 · relay SA(`gh-radar-relay-sa`) 교체는 gh-trade 에 먼저 알린다.** 운반이 멈추면 119 의 90일 회전으로 원본(pcap.zst)이 유실된다.
- **GCS 버킷 `gs://gh-trade-tick-archive`**(프로젝트 gh-radar · asia-northeast3 · ARCHIVE · 균일 버킷 액세스 · 공개 접근 방지). relay SA 는 이 버킷에만 `roles/storage.objectCreator` + `objectViewer`(프로젝트 IAM 무변경, SA 키 파일 없음 — VM 메타데이터 자격). 덮어쓰기·삭제는 `storage.objects.delete` 403 으로 거부됨(2026-10-05 시험). 객체 경로 `raw/<krx|nxt>/<YYYYMMDD>/<YYYYMMDD-HHMM[-N]>.pcap.zst`. Archive 클래스라 꺼낼 때 GB당 요금이 붙는다.
- **확인:** radar-gw 에서 `systemctl list-timers tick-archive.timer --all`(켜진 뒤 NEXT = 13:00 UTC) · `journalctl -u tick-archive` 요약 줄 `[tick-archive] uploaded=… anomalies=0 failed=0` · `gcloud storage ls gs://gh-trade-tick-archive/raw/`. relay 영향은 평소 relay 로그·메모리로 본다(운반은 22:00).
- **gh-radar 적재 경로와의 관계:** 상한가 밤 export(`261005-limitup-feature-85.md` 계약)는 radar-gw → 119 rsync pull → gh-radar 소유 버킷 `gs://gh-radar-limitup-export` → Cloud Run Job → Supabase/Storage 로 들어오며(아래 「gh-radar 상한가 export 운반기」) 이 버킷을 거치지 않는다. export·DuckDB 를 같은 버킷에 복사하는 것은 백업 용도일 뿐 gh-radar 적재에는 필요 없다(gh-trade 재량).

### gh-radar 상한가 export 운반기 (Phase 28)

정본: `infra/relay/limitup-pull/`(스크립트 · 유닛 · 설치기 — 설정 env 와 옵션은 `limitup-pull.sh` 머리 주석). gh-trade `tick-archive` 와 같은 문법(전용 사용자 · 지문 대조 · 키는 없을 때만 · 자원 상한 · `Asia/Seoul` 타이머)이며 같은 호스트에 나란히 산다.

- **무엇.** 평일 20:50 KST 에 119 `~/ticks/export`(rrsync 읽기 전용, 원격 `/`)를 radar-gw 로컬 미러로 `rsync -az --delete --exclude='*.tmp'` 받고, `gcloud storage rsync` 2단(① `manifest.json` 을 뺀 데이터 ② manifest 까지)으로 `gs://gh-radar-limitup-export/export` 에 올린다. 운반만 한다 — 판단 · 적재 · 알림은 Cloud Run Job `gh-radar-limitup-sync`(21:00, manifest sha256 대조 · 날짜 단위 교체)가 한다. radar-gw 에 Node 런타임 · Supabase 키를 두지 않는다(D-13). GCS 객체를 지우는 명령은 부르지 않는다 — 버킷 사본이 남아 재적재가 된다(D-16).
- **radar-gw 소유물.** 시스템 사용자 `limitpull`(홈 `/var/lib/limitpull`, nologin) · ed25519 키 `/var/lib/limitpull/.ssh/id_ed25519`(주석 `radar-gw-pull` — 119 등록 줄 · gh-trade `server/tools/analysis/README.md` 의 `grep -c 'radar-gw-pull'` 과 같은 문자열, D-21) + 119 호스트키 고정 known_hosts · 미러 `/var/lib/limitpull/export/`(119 가 export 를 지우지 않으므로 하루 약 4MB 씩 늘어난다 — 디스크 여유를 가끔 본다) · 잠금 `/var/lib/limitpull/export.lock` · `/usr/local/lib/limitup-pull/limitup-pull.sh` · `/etc/limitup-pull.env`(`BUCKET` · `REMOTE`) · `limitup-pull.service`(oneshot, Nice 19 · IO idle · MemoryMax 300M · OOMScoreAdjust 500 — relay 보다 먼저 죽는다, gcloud 1 프로세스 · 2 스레드 · 합성 업로드 끔, `[Install]` 없음) · `limitup-pull.timer`(`Mon..Fri 20:50:00 Asia/Seoul`, Persistent 없음 — 2026-10-16 21:00→20:20, 2026-10-26 20:20→20:50: 119 밤 배치의 D+1 재기록 · 재실행이 20:20 을 넘긴다 · 적재 Job 도 20:30→21:00). 평일 06:30~20:20 KST 수동 실행은 「장중 — 건너뜀」(시험은 `--allow-daytime`).
- **지우지 말 것:** `limitpull` 사용자 · `/var/lib/limitpull` · `limitup-pull.*` 유닛. 키를 다시 만들면 119 `authorized_keys` 등록을 gh-trade 사용자가 다시 해야 한다(설치기는 키가 없을 때만 만든다).
- **GCS 버킷 `gs://gh-radar-limitup-export`**(프로젝트 gh-radar · asia-northeast3 · STANDARD · 균일 버킷 액세스 · 공개 접근 방지). relay SA(`gh-radar-relay-sa`)는 이 버킷에만 `roles/storage.objectUser` — D+1 보충으로 119 가 어제 날짜를 다시 써서 같은 경로 덮어쓰기가 생기고, 덮어쓰기에는 `storage.objects.delete` 가 필요하다(gh-trade 2026-10-05 실측: `objectCreator`+`objectViewer` 로는 403). 적재 워커 SA 는 `roles/storage.objectViewer`. 설정 스크립트 `scripts/setup-limitup-sync-iam.sh`(28-08). 프로젝트 IAM 무변경 · SA JSON 키 없음(VM 메타데이터 자격).
- **설치 · 재설치(멱등).** VM 재생성 시 relay 메타데이터 밖이라 다시 실행한다. 119 지문은 radar-gw 에서 `sudo ssh-keygen -lf /var/lib/tickarc/.ssh/known_hosts`(gh-trade 가 이미 고정 — 2026-10-05 `SHA256:7s4iOpsEMcJkjLHD9KpGv7TIDXxJj2ip5Na+hU4aiJY`)로 얻는다.

  ```bash
  # (맥, repo root) 4파일 복사 → 설치. 지문이 다르면 아무것도 쓰지 않고 종료 2
  gcloud compute scp --tunnel-through-iap --zone asia-northeast3-a \
    infra/relay/limitup-pull/{limitup-pull.sh,limitup-pull.service,limitup-pull.timer,install.sh} radar-gw:~/limitup-pull-src/
  gcloud compute ssh radar-gw --zone asia-northeast3-a --tunnel-through-iap --command \
    'sudo bash ~/limitup-pull-src/install.sh --bucket gs://gh-radar-limitup-export --host-fp SHA256:<119 지문>'
  # (radar-gw) 자가 시험 · 시간대 해석 확인
  /usr/local/lib/limitup-pull/limitup-pull.sh --self-test
  systemd-analyze calendar 'Mon..Fri 20:50:00 Asia/Seoul'
  ```

- **키 등록(119 — gh-trade 사용자).** 설치기는 키 **지문**만 출력한다. 공개키 본문(`sudo cat /var/lib/limitpull/.ssh/id_ed25519.pub`)은 gh-trade 인박스 노트 추기로 1회 전달하고 저장소 파일 · 로그에는 남기지 않는다. 119 등록 줄은 `restrict,command="/usr/local/bin/rrsync -ro /home/smok95/ticks/export" ssh-ed25519 AAAA… radar-gw-pull`(정본: gh-trade `server/tools/analysis/README.md` 「rrsync 읽기 전용 키」). **등록 전까지 타이머는 disabled** — 등록 뒤 `sudo -H -u limitpull env $(cat /etc/limitup-pull.env) /usr/local/lib/limitup-pull/limitup-pull.sh --check` 로 확인하고 `install.sh … --enable-timer`(또는 `systemctl enable --now limitup-pull.timer`)로 켠다.
- **확인:** `systemctl list-timers limitup-pull.timer --all`(켜진 뒤 NEXT = 12:00 UTC) · `journalctl -u limitup-pull` 요약 줄 `[limitup-pull] dates=… latest=… rsync=ok upload=ok` · `gcloud storage ls gs://gh-radar-limitup-export/export/`. `--dry-run` 은 받을 날짜와 올릴 객체 개수만 보인다(전송 없음, 장중에도 됨). 종료코드 0 정상(건너뜀 포함) · 1 rsync/업로드 실패 · 2 사용법/설정.
- **변경 시 gh-trade 에 알린다.** 이 운반기의 설치 · 재설치 · 키 교체 · 제거는 같은 호스트를 쓰는 gh-trade 에 인박스 노트 추기로 알린다(이 절 위 규칙과 같다). 되돌리기는 radar-gw 정리(타이머 disable · 유닛 · `limitpull` 제거) + 119 `authorized_keys` 의 `radar-gw-pull` 줄 삭제(gh-trade 사용자)를 함께 맞춘다.

### gh-radar 당일 틱 경로 tickgw (Phase 37)

정본: `tickgw/`(컨테이너 · 계약은 `src/server.ts` · `src/indexer.ts` · 호출 규율은 `src/poller.ts` 머리 주석) · `infra/relay/tickpull/install.sh` · `scripts/setup-tickgw-iam.sh` · `scripts/deploy-tickgw.sh`. 119 에 닿는 곳은 radar-gw 뿐이라(VPN) 당일 틱 조회를 이 호스트에 두되, 주문 경로 relay 와는 **다른 컨테이너 · 다른 사용자 · 다른 포트**로 분리한다(relay 는 384MB 상한 · 주문 경로).

- **무엇.** server(Cloud Run, Direct VPC egress) → radar-gw `:8092` 내부 HTTP(`X-Tickgw-Secret`) → tickgw → ssh 강제 명령으로 119 인덱서. (종목, 거래소, KST 오늘) **키당 폴러 하나** — 브라우저 · server 인스턴스가 몇 개든 119 호출은 키당 같다(CLAUDE.md 「호출량은 사용자 수와 독립」). 첫 요청에 08:00 부터 하루치(has_more 면 이어받기) · 그 뒤 5초(±0.5초) 증분 · 30초 리스(요청이 끊기면 폴링 정지) · 119 호출 전역 동시 1 · 활성 키 8 초과는 「대기 k건」. 실패 5→60초 백오프 · 종료코드 75(바쁨 · 색인 준비 안 됨) 2초 재시도(키 가리지 않고 연속 5회를 넘으면 전역 대기 5→15→30→60초 · 정상 응답 한 번이면 되돌림 · 실패로 세지 않음 — 로그 `indexer busy streak` · `indexer busy cleared` · R2-IN-05) · 119 도달 불가(연결 실패 3연속)는 전역 60초 차단 — 재시도로 두드리지 않는다.
- **캐시.** 119 가 준 **zstd 프레임 원본 그대로**(풀지 않고 다시 압축하지 않는다 — radar-gw CPU 0) · 전체 192MB LRU(WR-31 · 11-04 16종목 90MB 관측 뒤 96→192MB · 리스 살아 있는 키는 보호 — WR-33 · 19:55 따라잡기 시작부터는 오늘 complete 키도 보호: closed 아님은 마감 마무리가 끝날 때까지, closed 는 21:00 까지 — R2-WR-01 · 지우는 순서는 complete 아님 · 다른 날짜 키가 먼저 · 지울 때마다 `cache evict` warn · 「캐시 가득」 으로 버린 응답 크기만큼 자리가 날 때까지 그 키는 119 를 부르지 않음 — R2-IN-03) · 유휴 15분 삭제 · 응답은 epoch + 바이트 offset 커서(재기동하면 epoch 가 바뀌어 클라이언트가 처음부터 받는다). 극단 종목 하루치 ≈ 7MB · 보통 ≈ 1MB.
- **20:01 마감 마무리 · 21:00 까지 보존.** KST 20:00 + 60초 뒤 하루 한 번, 08:00 부터 끊김 없이 받은 오늘 키마다 리스와 무관하게 마무리 폴링을 해 `closed` 로 만든다. 승격 Job(`gh-radar-tick-convert promote` · 37-12)은 `GET /internal/ticks/export?date=` 로 **closed 키만** 가져간다(승격본 = 장 마감 하루치 전체 또는 없음). 오늘 complete 키는 21:00 KST(`TICKGW_KEEP_UNTIL`)까지 유휴 삭제에서 빠진다(LRU 상한은 그대로).
- **19:55 따라잡기(CR-31 후속 · 승격률 보전).** 119 기록기는 07:00~20:00 시간 파일을 `.pcap` 으로 두다가 20:00 회전부터 오래된 시간부터 하나씩 `zstd --rm` 으로 압축하고, 압축된 파일은 인덱서가 건너뛰어(`compressed_files_skipped`) 그 키가 승격에서 빠진다. 그래서 KST 19:55(`TICKGW_CATCHUP_AT` · `off` 면 끔)부터 19:59:00 전까지 하루 한 번, **보통 루프가 폴링하지 않는** 오늘 complete 키 — 리스가 끝난 키(브라우저를 닫아 폴링이 멈춤)와, 화면은 열려 있지만 활성 8키 밖에서 기다리는 키(대기 k건 · R3-IN-03) — 를 lastRecvNs+1 부터 has_more 가 끝날 때까지 받아 둔다 — 20:01 마무리는 아직 압축 전인 마지막 몇 분(19시 파일은 가장 늦게 압축)만 읽는다. 같은 동시 1 슬롯 · 같은 규율(75 = 2초 재시도 · 실패 백오프 · 연결 실패 3연속 전역 60초 차단 · 캐시 보호)을 쓰고, 열려 있는 키와 둘 다 할 일이 있으면 한 호출씩 번갈아 간다(열린 키는 따라잡기 호출 하나 이상 기다리지 않는다). 19:59 까지 못 끝낸 키는 20:01 마무리 몫(추가 재시도 없음 · 19:59 뒤엔 이어받기 페이지도 새로 시작하지 않는다 — 20:00 기록기 회전·압축 · stock-dma 마감과 겹치지 않게 · gh-trade 회신 261104-tickgw-catchup-1955-reply). 대상은 창 안에서 매 step 다시 본다 — 19:55 뒤 리스가 끝난 키(대기 k건이라 한 번도 못 받은 키 · 백오프 중이던 키 포함)도 한 번 넣는다(R2-IN-04 · 창 안에서 대기 k건이 된 키도 · 로그 `catchup add`). 붙일 자리가 없으면 다른 오늘 complete 키를 지우지 않고 그 키 따라잡기만 멈춘다(`catchup stopped (cache full)` · R2-WR-01). 확인 로그는 `catchup start` · `catchup add` · `catchup done`(19:59 창 끝 · keys · caught · lost · left · calls · bytes · ms) — caught 는 그 시점에 캐시에 complete 로 남은 키만 센다. `lost` > 0(warn)이면 끝까지 받은 키가 사라졌거나 complete 가 깨졌다는 뜻이다. **119 호출 모양이 바뀐다:** 매일 19:55 에(그날 열었다 닫힌 키나 대기 중인 키가 있을 때만) 연속 호출이 한 번 몰린다 — 상한은 「그날 연 키 수 × 키당 빈 구간의 이어받기 페이지 수」(받은 적 없는 키는 08:00 부터 하루치).
- **자원 상한 — relay 보다 먼저 죽는다.** `docker run --memory=512m --memory-swap=512m --oom-score-adj=500` — gh-trade 소유 유닛 `tick-archive` · 우리 `limitup-pull` 의 `OOMScoreAdjust=500` 과 같은 방향. 메모리가 모자라면 OOM killer 가 주문 경로 relay 보다 tickgw 를 먼저 고른다. `--restart=always` 가 되살리고, 캐시는 비어(epoch 변경) 다음 요청이 하루치를 다시 받는다. 로그는 json-file 10MB × 3(`docker logs tickgw` · Ops Agent tail).
- **radar-gw 소유물.** 시스템 사용자 `tickpull`(홈 `/var/lib/tickpull`, nologin) · ed25519 키 `/var/lib/tickpull/.ssh/id_ed25519`(주석 `radar-gw-tickpull`) + 119 호스트키 고정 `known_hosts` · 컨테이너 `tickgw`(이미지 `asia-northeast3-docker.pkg.dev/<p>/gh-radar/tickgw:<sha>` · `--network=host` · `--user <tickpull uid>:<gid>` · `-v /var/lib/tickpull/.ssh:/ssh:ro`). 이미지는 빌드 인자 `TICKPULL_UID` · `TICKPULL_GID`(배포 스크립트가 radar-gw `id -u/-g tickpull` 로 읽는다)로 이미지 안에 같은 uid 의 tickpull 을 만든다 — OpenSSH 는 passwd 항목이 없으면 「No user exists for uid」 로 255 종료한다. GCP 쪽: 방화벽 `relay-allow-internal-tickgw`(tcp:8092 ← 10.10.0.0/26 · 태그 radar-gw) · Secret `gh-radar-tickgw-secret`(server 실행 SA · relay SA accessor).
- **지우지 말 것:** `tickpull` 사용자 · `/var/lib/tickpull` · `tickgw` 컨테이너 · 방화벽 `relay-allow-internal-tickgw` · Secret `gh-radar-tickgw-secret`. 키를 다시 만들면 119 `authorized_keys` 등록을 gh-trade 사용자가 다시 해야 한다(설치기는 키가 없을 때만 만든다). 비밀을 순환하면 tickgw → server 순으로 다시 배포한다(그 사이 몇십 초 401).
- **설치 · 재설치 · 배포(멱등 · 평일 20:00 KST 이후 · 메인 세션).** 119 지문은 radar-gw 에서 `sudo ssh-keygen -lf /var/lib/tickarc/.ssh/known_hosts`(2026-10-05 `SHA256:7s4iOpsEMcJkjLHD9KpGv7TIDXxJj2ip5Na+hU4aiJY`).

  ```bash
  # ① (사용자 `!`) 방화벽 · 비밀 · accessor — 값은 화면에 찍히지 않는다
  GCP_PROJECT_ID=gh-radar bash scripts/setup-tickgw-iam.sh
  # ② (맥, repo root) 설치기 복사 → 설치. 지문이 다르면 아무것도 쓰지 않고 종료 2
  gcloud compute scp --tunnel-through-iap --zone asia-northeast3-a \
    infra/relay/tickpull/install.sh radar-gw:~/tickpull-src/
  gcloud compute ssh radar-gw --zone asia-northeast3-a --tunnel-through-iap --command \
    'sudo bash ~/tickpull-src/install.sh --host-fp SHA256:<119 지문>'
  # ③ 119 등록(gh-trade 사용자) 뒤 배포 — 장중이면 종료 2 · 기동 뒤 healthz · ssh 자기 시험(id -un · ssh -G)
  GCP_PROJECT_ID=gh-radar bash scripts/deploy-tickgw.sh
  # ④ server 결선 — TICKGW_URL=http://<radar-gw 내부 IP>:8092 + TICKGW_SECRET (deploy-server.sh · 37-15)
  ```

- **키 등록(119 — gh-trade 사용자).** 설치기는 키 **지문**과 `TICKPULL_UID/GID` 만 출력한다. 공개키 본문(radar-gw 의 `/var/lib/tickpull/.ssh/id_ed25519.pub`)은 gh-trade 인박스 노트 추기로 1회 전달하고 저장소 · 로그에 남기지 않는다. 119 등록 줄 꼴(37-01 인계 노트 ② 제안 · 질의 명령 경로는 gh-trade 회신이 정본): `restrict,command="/usr/bin/taskset -c 0 /usr/bin/nice -n 19 /usr/bin/ionice -c 3 <질의 명령>" ssh-ed25519 AAAA… radar-gw-tickpull` — 인자 `<isin> <KRX|NXT> <YYYYMMDD> <from_ns> <to_ns>` 는 `SSH_ORIGINAL_COMMAND` 로 받는다.
- **확인:** radar-gw 에서 `docker logs tickgw`(JSON 한 줄 — `indexer` 줄의 code · records · bytes · ms · `closed` · `close sweep done`) · `curl -s http://127.0.0.1:8092/healthz`(`{ok, keys, bytes}` · 무인증) · `docker stats --no-stream tickgw`. 상태 카드(웹)는 `X-Tick-State` loading · ready · queued · delayed · blocked 로 그린다.
- **변경 시 gh-trade 에 알린다.** tickgw · tickpull 의 설치 · 재설치 · 키 교체 · 제거 · 폴링 간격 변경은 같은 호스트와 119(실거래 호스트)를 쓰는 gh-trade 에 인박스 노트(`scripts/trade-handoff.sh`)로 알린다. 되돌리기는 `docker rm -f tickgw` · `tickpull` 제거 + 119 `authorized_keys` 의 `radar-gw-tickpull` 줄 삭제(gh-trade 사용자) + server 의 `TICKGW_URL` 제거(→ 503 「당일 자료 준비 중」)를 함께 맞춘다.

## 예수금 서버 간 동기화 (Phase 45)

같은 계좌를 가진 매매 서버들(KB120 · KB117 · KYOBO119 · KYOBO112)의 예수금을, 한 서버 체결의 증감을 relay 가 다른 서버로 보내
(op 11 · 계좌 × 출처 서버마다 시작 위치부터) 따라가게 한다. 켜고 끄는 것은 계좌 메뉴(`/admin/accounts`) 시트의 「서버 간 동기화」
블록이고, 배포만으로는 아무 계좌도 켜지지 않는다(D-10). 첫날 켜는 절차 · 켜기 전 확인 · UAT 대본은
`.planning/phases/45-account-budget-sync/45-ENABLE-RUNBOOK.md`, `/healthz` 의 `budgetSync` 읽는 법은 `infra/relay/README.md` 절
「`/healthz` `budgetSync` 해석」, gh-trade 쪽 계약은 `docs/inbox/from-gh-trade/261203-budget-sync-op11.md` 가 정본이다.

평소 지킬 규칙 다섯:

- **동기화를 켠 계좌의 예수금은 계좌 메뉴로만 고친다(Pitfall 9).** 계좌 메뉴 저장은 「방금 체결 · 전달 중」 이면 거절되는 문(게이트)을
  거친다 — 다른 길로 바꾸면 그 문을 거치지 않아 서버마다 값이 갈린다. gh-trade 쪽 남는 다른 길은 서버 정지 중 `users.toml` 손편집
  뿐이다. 손편집했으면 그 계좌는 다시 띄운 뒤 계좌 메뉴에서 「기준점 맞추기」 를 한다(같은 epoch 위치가 둘이면 서버가 위치를 버려
  「시작 위치가 없어요」 로 멈춘다 — 노트 「추가 — 리뷰 수정」).
- **gh-trade 서버를 옛 빌드로 되돌리면 다시 올린 뒤 기준점을 맞춘다(45-04 구 서버 규칙 ② (나) · 노트 「배포 순서 제약」).** 옛 빌드는
  시작 위치를 모르고, 그 서버의 위치는 다음 계좌 설정(`users.toml`) 저장 때 지워진다(옛 빌드가 읽을 때 무시하고 쓸 때 빠뜨린다).
  relay 는 그 서버를 옛 버전으로 알아보고(87 `journal_epoch` 칸 없음) 그 서버에 증감을 보내지 않으며, 그 서버를 가진 켜진 계좌를
  「옛 버전이라 받을 수 없어요」 로 저절로 멈춘다. 새 빌드를 다시 올린 뒤 계좌마다 「기준점 맞추고 다시 켜기」(위치를 다시 찍는다).
  gh-trade 는 되돌리기 전에 인박스로 알린다. 지금 KB121 · KYOBO127 은 옛 빌드라 그 서버에도 등록된 계좌는 「기준점 맞추기」 를 눌러도
  켜지지 않는다(그 서버 등록을 빼거나 서버를 올린다 — 45-04 구 서버 규칙 ② (가)).
- **저널 관찰이 오래 끊기면 그 계좌 예수금 저장이 거절된다 — 「멈춤」 으로 풀 수 있다.** 켜진 계좌는 참여 서버의 체결 기록을 다
  확인해야 저장 · 정산 반영을 받는다(아니면 「체결 기록을 아직 확인하지 못해 …」 · BUDGET_SYNC_NOT_READY). 그 서버 저널 관찰이
  돌아오지 않는데 예수금을 고쳐야 하면 그 계좌를 「멈춤」(전달 중단 · 서버마다 따로) → 고친 뒤 「기준점 맞추고 다시 켜기」. 멈춘 동안의
  증감은 버린다(D-21 — 다시 켤 때 고른 값으로 맞춘다).
- **「값이 달라요」 는 「기준점 맞추기」 로 푼다.** 켜진 계좌에서 모든 서버가 다 받았는데도 값이 다르면(전달 중 수 초의 차이는 경고하지
  않는다 · D-15) 블록 · 목록 행에 「값이 달라요」 / 「예수금이 달라요」 가 뜬다. 원인(손편집 · 옛 빌드 · 놓친 구간)을 짐작해 손으로 맞추지
  말고 시트에서 「기준점 맞추기」 로 맞출 값을 골라 다시 맞춘다. 정산 화면의 다름 줄 「계좌 메뉴에서 기준점 맞추기 ›」 도 같은 곳으로 간다.
- **화면 밖 알림은 없다(D-16).** 저절로 멈춤 · 값이 달라요 · 전달 실패는 계좌 메뉴 블록 · 목록 행 칩 · 정산 화면에만 보인다. 텔레그램 ·
  uptime 알림 · `/healthz` 503 판정에 들어가지 않는다 — `/healthz` 본문 `budgetSync`(계수 · `legacyServerKeys` · `storeReady`)는 사람이
  읽는 진단이다. 체결이 많은 날은 장 마감 뒤 계좌 메뉴 목록에서 칩을 한 번 훑는다.
