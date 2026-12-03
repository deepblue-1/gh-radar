# radar-gw — DMA relay VM 운영 문서

Phase 15 (RELAY-03) 의 IaaS 자산. gh-radar 최초의 GCE VM 이다.

> **비밀 값은 이 문서에 절대 적지 않는다.** 계정 ID·접속 비밀 값·인증서 핀·공유 비밀은
> 전부 Secret Manager 또는 VM 의 `/etc/kbvpn.env`(0600) 에만 존재한다.

---

## 구성 개요

| 항목 | 값 |
|------|-----|
| VM 이름 | `radar-gw` |
| 존 / 리전 | `asia-northeast3-a` / `asia-northeast3` |
| 머신 타입 | `e2-small` (2 vCPU 공유 / 2048 MB · 보장 0.5코어) — 2026-09-26 전환 (이전 `e2-micro` 1024 MB · 근거 §메모리 예산) |
| 이미지 | `debian-12` (debian-cloud) |
| 부팅 디스크 | 20GB `pd-balanced` |
| 네트워크 | `gh-radar-vpc` / `gh-radar-subnet-an3` |
| 내부 고정 IP | `10.10.0.5` (`gh-radar-relay-internal`) |
| 외부 고정 IP | `gh-radar-relay-ip` (Cloud NAT 용 `gh-radar-static-ip` 와 **별개**) |
| 네트워크 태그 | `radar-gw` |
| 서비스 계정 | `gh-radar-relay-sa@gh-radar.iam.gserviceaccount.com` |
| 호스트명 | `dma.jx1.io` (443) |

### 방화벽 4규칙 (`gh-radar-vpc` 최초 규칙)

| 규칙 | 포트 | 출발지 | 목적 |
|------|------|--------|------|
| `relay-allow-https` | tcp:443 | `0.0.0.0/0` | Caddy TLS 종단 |
| `relay-allow-iap-ssh` | tcp:22 | `35.235.240.0/20` | IAP 터널 SSH 전용 |
| `relay-allow-internal-order` | tcp:8091 | 서브넷 대역 | Cloud Run → 주문 경로 |
| `relay-allow-wireguard` | udp:51820 | `0.0.0.0/0` | 개발기 WireGuard 직결 (인증은 피어 공개키) |

포트 80 은 열지 않는다 — Caddy 는 TLS-ALPN-01(443)로 인증서를 발급받는다.

> `relay-allow-wireguard` 의 출발지를 좁히지 않은 이유: 개발기의 공인 IP 가 유동이라
> 대역을 고정할 수 없고, **실제 인증은 피어 공개키**이기 때문이다 — WireGuard 는 유효한
> 키로 서명되지 않은 UDP 에 아무 응답도 하지 않고 버리므로(silent drop) 포트 스캔에
> 노출 표면이 생기지 않는다. 통과한 트래픽이 어디까지 가는지는 VM 의 nft 규칙이 따로
> 좁힌다(게이트웨이 120 의 9100·22 만, 예외로 alex-mac 피어만 121 의 9100·22 도 — §DMA 터널).

> `relay-allow-internal-order` 는 네트워크 태그가 아니라 출발지 대역으로만 좁혀져 있다.
> **Cloud Run 워크로드에는 네트워크 태그를 붙일 수 없기 때문**이다.
> 서브넷 전체가 허용되므로 방화벽만으로는 부족하고,
> relay OrderApi 의 공유 비밀 헤더(`gh-radar-relay-order-secret`)가 두 번째 방어선이다.

---

## 현재 운영 상태 (2026-09-08 실측)

> **이 절이 현재값 정본이다.** 아래의 날짜 붙은 절들(`현재 배포 상태` · `Phase 15 종결 상태` 등)은
> 그 시점의 스냅샷이며 증거로 보존한다 — 값이 다르면 이 절이 이긴다.

| 항목 | 값 | 확인 방법 |
|------|-----|-----------|
| relay 이미지 | `asia-northeast3-docker.pkg.dev/gh-radar/gh-radar/relay:11072e4` (2026-09-16 실측) | `docker inspect … .Config.Image` |
| `/healthz` | `200` · `{"status":"ok","vpn":true,"dma":true,"version":"11072e4","sessionCount":1,"everReadyCount":1,"stalledCount":0}` (2026-09-16 재부팅 후 실측) | `curl -s https://dma.jx1.io/healthz` |
| **`DMA_HOST` 실측 분류** | **실 게이트웨이 (`10.41.1.120`)** — mock 아님. **주문이 실계좌로 나간다** | `docker inspect … \| sed -n 's/^DMA_HOST=//p'` (키 하나만 추출) |
| `openconnect@kb` | `active` + **`enabled`** — 상시 유지가 정책이다 | `systemctl is-active` / `is-enabled` |
| `kbvpn-*` 타이머 | **2개** — `kbvpn-watchdog.timer`(10분 주기 회수) · `kbvpn-renew.timer`(일 06:00 KST 예약 재접속) | `systemctl list-timers 'kbvpn-*' --all` |
| 세션 인증 만료 예정 | `2026-09-30 13:34:57 UTC` (= 마지막 접속 `2026-09-16 13:34:57 UTC` 재부팅 + 14일 · 2026-09-16 실측) | `journalctl -u openconnect@kb \| grep -i 'Session authentication will expire'` 마지막 줄 |
| 기본 경로 | `default via 10.10.0.1 dev ens4` — 터널이 기본 경로를 탈취하지 않았다 | `ip route show default` |
| `caddy` | `active` | `systemctl is-active caddy` |
| `wg-probe` | `active` + `enabled` — wg0 터널 1초 주기 읽기 전용 측정기 (2026-09-16 신설, §터널 정지 판정 절차) | `systemctl is-active wg-probe` / `journalctl -t wg-probe -n 5` |
| `netcut-daily.timer` | **`disabled`** (2026-09-22 15:41 KST~) — 4일 무재발로 중지, 재발 감지는 wg-probe 가 맡는다. 재가동은 `sudo systemctl enable --now netcut-daily.timer` (§외부 경로 단절 판정 — netcut). **메타데이터 미등록이라 VM 재생성 시 소멸** | `systemctl is-enabled netcut-daily.timer` / `systemctl list-timers 'netcut-*' --all` |
| `securwayssl.service` | `active` + **`enabled`** — 교보 SecuwaySSL VPN 상시 DMA 터널 (2026-09-21 신설, §교보 SecuwaySSL VPN). `MainPID` 은 `secuway-connect` 래퍼(sslvpn 추적). **메타데이터 미등록이라 VM 재생성 시 소멸** | `systemctl is-active securwayssl.service` |
| `securwayssl-watchdog.timer` | `active` + `enabled` — 3분 주기 교보 터널 keepalive + 도달성 복구 | `systemctl is-active securwayssl-watchdog.timer` |
| relay → KB 게이트웨이 연결 | 사용자 세션 N · 저널 관찰자 1 · **quote 관찰자 1(시세 전용 · Phase 26)** — Phase 26 relay 배포 뒤부터. quote 연결은 폴백이 없어 `/healthz` 503 축이다(§quote 연결 축 — 시세 멈춤 판정) | `curl -s https://dma.jx1.io/healthz \| jq .quote` |

> 이 표의 값은 2026-09-08 19:0x KST 에 읽기 명령만으로 수집했다(quick-260908-py9).
> 라이브 전환 경위는 §실서버 라이브 상태, VPN 정책은 §VPN 조작 을 보라.

---

## 현재 배포 상태

> 15-07 Task 1 실측 (2026-09-05T13:45Z). `setup-relay-iam.sh` 최초 실제 실행 결과다.
> 인증서 행은 Task 3(D-06 DNS 게이트) 통과 후에 채운다.
> **이 절은 프로비저닝 시점 스냅샷이다.** 현재값은 위 §현재 운영 상태 가 정본.

| 항목 | 값 | 확인 시각 |
|------|-----|-----------|
| 외부 고정 IP (`gh-radar-relay-ip`) | `34.22.79.103` — status `IN_USE` | 2026-09-05T13:45Z |
| 내부 고정 IP (`gh-radar-relay-internal`) | `10.10.0.5` | 2026-09-05T13:45Z |
| VM 상태 | `radar-gw` **RUNNING** · `canIpForward=False` | 2026-09-05T13:45Z |
| 존 / 머신 타입 | `asia-northeast3-a` / `e2-micro` | 2026-09-05T13:45Z |
| 이미지 | `debian-12-bookworm-v20260902` | 2026-09-05T13:45Z |
| 부팅 디스크 | 20GB · `pd-balanced` | 2026-09-05T13:45Z |
| Shielded VM | secure-boot · vTPM · integrity-monitoring 모두 on | 2026-09-05T13:45Z |
| 방화벽 (`gh-radar-vpc`) | 정확히 3규칙 — 443 공인 / 22 IAP대역 / 8091 서브넷 *(당시 — 현재는 4규칙, §구성 개요)* | 2026-09-05T13:45Z |
| `free -m` 여유 | total 969 · used 417 · **available 552** · swap 1024M(사용 11M) | 2026-09-05T13:45Z |
| 툴체인 | docker 20.10.24 · openconnect **v9.01-3** · caddy **v2.11.4** | 2026-09-05T13:45Z |
| `caddy` | `enabled` + `active` — D-06 DNS 게이트 통과 후 기동 | 2026-09-05T14:16Z |
| `openconnect@kb` | `disabled` + `inactive` — D-03 선검증 대기 | 2026-09-05T14:16Z |
| startup-script | `google-startup-scripts` 정상 종료 · 오류 0건 · 자산 6종 배치 완료 | 2026-09-05T14:15Z |
| DNS `dma.jx1.io` | `34.22.79.103` 단일 A 레코드 (로컬·8.8.8.8·1.1.1.1 3개 리졸버 일치) | 2026-09-05T14:10Z |
| 인증서 issuer | `C=US, O=Let's Encrypt, CN=YE1` · 챌린지 `tls-alpn-01` | 2026-09-05T14:16Z |
| 인증서 subject | `CN=dma.jx1.io` | 2026-09-05T14:16Z |
| 인증서 notBefore / **notAfter** | `2026-09-05 13:17:21 GMT` / **`2026-12-04 13:17:20 GMT`** | 2026-09-05T14:16Z |
| 외부 TLS 검증 | `curl` 체인 검증 통과 (`ssl_verify_result=0`) · `/healthz` 는 502 (relay 컨테이너 미배포 — 정상) | 2026-09-05T14:16Z |
| 포트 80 방화벽 규칙 | **0건** — 임시 개방 없이 TLS-ALPN-01 로 1회에 발급 성공 | 2026-09-05T14:16Z |

### relay 컨테이너 (15-08 배포)

> 15-08 Task 3 실측 (2026-09-06). `deploy-relay.sh` 최초 실제 실행 결과다.
> 이 배포의 `DMA_HOST` 는 **로컬 mock(`127.0.0.1`)** 이다 — 실서버 접속은 D-27 상 15-20 소관.
>
> ⚠️ **superseded:** 이 문장은 2026-09-06 시점 기록이다. 현재 `DMA_HOST` 는 **실 게이트웨이**다 — §현재 운영 상태.

| 항목 | 값 | 확인 시각 |
|------|-----|-----------|
| 이미지 | `asia-northeast3-docker.pkg.dev/gh-radar/gh-radar/relay:e6f39e5` (+ `:latest`) | 2026-09-06 |
| 컨테이너 | `gh-radar-relay` — **Up** · `restart=always` · `network=host` | 2026-09-06 |
| 메모리 상한 | `--memory=384m` / `--memory-swap=768m` (`Memory=402653184`, `MemorySwap=805306368`) | 2026-09-06 |
| 로그 | `json-file` · `max-size=10m` · `max-file=3` (2026-10-06 부터 VM Ops Agent 가 같은 파일을 tail 해 Cloud Logging `relay_docker` 로 보낸다(30일) — §relay 로그 — Cloud Logging) | 2026-09-06 · 2026-10-06 |
| 주입 env | `NODE_ENV=production` · `APP_VERSION=e6f39e5` · `WS_PORT=8090` · `ORDER_API_PORT=8091` · **`DMA_HOST=127.0.0.1`** · `DMA_PORT=9100` · `DMA_BROKER=KB` | 2026-09-06 |
| 비밀 주입 경로 | VM 안에서 메타데이터 토큰 → Secret Manager REST → **tmpfs env-file(0600)** → `--env-file` → 즉시 삭제 (T-15-29) | 2026-09-06 |
| 공개 `/healthz` | **200** · `{"status":"ok","vpn":true,"dma":true,"version":"e6f39e5","sessionCount":0}` · `ssl_verify_result=0` · 계좌·사용자 식별자 **미포함** | 2026-09-06 |
| `free -m` (컨테이너 기동 후) | total 969 · used **491** · available 478 — 700MB 기준 **여유. e2-small 전환 불필요** | 2026-09-06 |
| `docker stats` | `48.85MiB / 384MiB` · cpu 0.03% (세션 0개 기준) | 2026-09-06 |
| uptime check | `gh-radar-relay-healthz` — https / 443 `/healthz` · period 1분 · `validate-ssl` · 2xx | 2026-09-06 |
| 알림 정책 | `gh-radar-relay-down` (`projects/gh-radar/alertPolicies/7995724305267722560`) · enabled · 채널 결선됨 | 2026-09-06 |
| `smoke-relay.sh` | **PASS 9 / FAIL 0 / SKIP 1** — INV-4 는 `openconnect@kb=inactive` 로 SKIP | 2026-09-06 |
| 내부 포트 공인 노출 | `8091` · `9100` 둘 다 **차단 확인** (INV-7, `nc` 실패해야 PASS) | 2026-09-06 |

**배포 / 롤백 (Phase 29 — 레지스트리 모드):** 정본은 아래 §레지스트리 배포 · 전환 잠금 · 롤백 이다.

```bash
GCP_PROJECT_ID=gh-radar SUPABASE_URL=https://<ref>.supabase.co \
NOTIFICATION_CHANNEL_ID=<채널 ID> bash scripts/deploy-relay.sh   # 레지스트리 전환 뒤에만 열린다(전환 잠금)

bash scripts/smoke-relay.sh                           # INV-1~10 (+ INV-5c brokers · adminConns)
bash scripts/smoke-relay.sh --check-tls               # 인증서만 (익일 재확인용)
bash scripts/deploy-relay.sh --self-test              # 판정 함수 오프라인 단언 (gcloud 불필요)
```

> ⚠️ **superseded (Phase 29):** 옛 「재배포 함정 — `DMA_HOST` 를 반드시 넘겨라」 경고는 레거시 env 모드 시절 것이다.
> 정상 배포는 이제 주소를 모른다(`DMA_REGISTRY_SOURCE=db` — 서버 목록 · 주소는 `dma_servers`). 주소를 넘기는 경로는
> `--rollback`(옛 이미지) 하나뿐이고, 거기서는 `DMA_HOST` · `DMA_KYOBO_HOST` 가 **필수**다(없으면 즉시 실패).

### 레지스트리 배포 · 전환 잠금 · 롤백 (Phase 29 D-09 · D-12)

**정상 배포.** `scripts/deploy-relay.sh` 는 env-file 에 `DMA_REGISTRY_SOURCE=db` 를 넣고 `DMA_HOST` · `DMA_PORT` · `DMA_BROKER` ·
`DMA_KYOBO_HOST` · `DMA_KYOBO_PORT` 는 넣지 않는다. 실행 중 값 보존(갭 5 의 `read_live_env` 주소 보존)도 없어졌다 — 호환 기간
없음(D-12). 서버 목록 · 주소 · 포트 · 주문 서버 · 시세 주 서버는 레지스트리 `dma_servers` 가 정하고 웹 Admin `/admin/servers` 가
고친다. relay 는 production 에서 `DMA_REGISTRY_SOURCE=db` 가 없으면 기동을 거부한다(29-03). 관찰자 비밀은 여전히 증권사별
env 다(§관찰자 비밀).

**전환 잠금 (fail closed).** 정상 배포는 실행 중 컨테이너의 `DMA_REGISTRY_SOURCE` 가 `db`(전환 끝남)이거나 배포자가
`--registry-cutover` 를 줬을 때만 진행한다. 그 밖 — 레거시 env 모드 · 값 없음 · VM/컨테이너 조회 실패 — 은 **빌드 · AR push ·
VM 변경 · 알림 동기화 전에** 사유와 함께 exit 1 이다(판정은 순수 함수 `registry_cutover_gate` · `--self-test` 가 4표본으로 증명).

- **레지스트리 전환 전에는 정상 배포가 거부된다.** 원격 DB 에 키 개명(`KB`→`KB120` · `KYOBO`→`KYOBO119`) · `dma_servers` 반영 ·
  비밀번호 이관이 아직 없는 상태에서 임시 재배포가 KB120 · KYOBO119 관찰자를 DB 레지스트리로 바꾸지 못하게 막는다.
- **전환은 29-25 배포 창 런북의 `bash scripts/deploy-relay.sh --registry-cutover` 1회뿐이다** — 옛 relay 정지 → 개명 ·
  가시성 v2 마이그레이션 push(현 `supabase/migrations/20261007200000_gateway_key_rename.sql` · `20261007200100_dma_visibility_v2.sql`) → 비밀번호 이관(`scripts/migrate-dma-users.ts`) 뒤. 그 1회 뒤로는
  실행 중 값이 `db` 라 플래그 없이 정상 배포가 열린다.
- **그 사이 재배포가 꼭 필요하면** 레거시 env-host 모드로 폴백하지 않는다 — 두 호스트를 명시한 롤백 경로뿐이다:
  `DMA_HOST=<KB 주소> DMA_KYOBO_HOST=<교보 주소|off> bash scripts/deploy-relay.sh --rollback <현재 태그>`
  (현재 태그 = `curl -s https://dma.jx1.io/healthz | jq -r .version`).
- `--alert-only` 는 relay 컨테이너를 건드리지 않아 잠금 대상이 아니다.

**롤백 (D-12 — 새 relay 를 옛 이미지로 되돌릴 때).** 순서가 중요하다 — 옛 relay 는 `KB` · `KYOBO` 커서를 읽으므로 역개명 없이
올리면 커서 없는 since 0 재생이 된다.

1. 새 relay 정지: `gcloud compute ssh radar-gw --zone=asia-northeast3-a --tunnel-through-iap --command "sudo docker stop gh-radar-relay"`
2. 역개명 + 옛 가시성 뷰 복원: `supabase/rollback/29-gateway-key-rename-revert.sql` 을 Supabase SQL 편집기(서비스롤)에서 실행
   (마이그레이션이 아니다 — `supabase/migrations/` 로 옮기지 않는다. 머리 주석의 PK 충돌 · `lock_timeout` 안내를 먼저 읽는다).
   짝 마이그레이션 `20261007200000_gateway_key_rename.sql` 머리 주석이 말하는 `supabase/deploy-window/29/` 는 29-26 이전 위치다 —
   원격 적용 파일이라 고치지 않고 롤백 파일 머리의 정정 노트에 적었다(29-40).
3. 옛 이미지 재배포 — 두 호스트 **명시 필수**(없으면 스크립트가 즉시 실패한다 · 관찰자 해제는 `DMA_KYOBO_HOST=off`):
   `DMA_HOST=<KB 주소> DMA_KYOBO_HOST=<교보 주소|off> bash scripts/deploy-relay.sh --rollback <전환 직전 태그>`
   주소는 이 문서의 기존 행이 정본이다 — KB = §현재 운영 상태 「`DMA_HOST` 실측 분류」 행, 교보 = §교보 SecuwaySSL VPN
   「도달 대상」 행의 운영 교보 주문 서버(2026-10-07 기준 KYOBO119 = `.119`). `DMA_REGISTRY_SOURCE` 는 넣지 않는다.
4. 확인: `curl -s https://dma.jx1.io/healthz | jq '{version, journal: .journal.state, kyobo: .journalGateways.KYOBO.state}'` —
   옛 버전 · `brokers` 없음. 같은 실행의 KYOBO 감시 동기화가 uptime JSONPath 를 옛 경로(`$.journalGateways.KYOBO.alerting`)로
   되돌린다(§KYOBO 끊김 알림). `bash scripts/smoke-relay.sh` — INV-5c 는 옛 이미지라 SKIP 이 정상.
5. server(Cloud Run) 이전 리비전 · webapp revert push 는 29-25 런북 순서를 따른다. 배포 뒤 Admin 이 서버 `users.toml` 에 쓴
   변경은 되돌리지 못한다(D-12 one-way).

`--rollback` 은 **레지스트리 이전(레거시 env 모드) 이미지 전용**이다. 레지스트리 시대 태그는 `DMA_REGISTRY_SOURCE=db` 없이
production 기동을 거부하므로 이 경로로 되돌릴 수 없다 — 그때는 그 커밋을 체크아웃해 정상 배포한다.

### 주문 경로 결선 (15-19 재배포)

> 15-19 Task 2 실측 (2026-09-06). relay·server 를 최신 코드로 재배포하고 주문 경로를
> 결선했다. 이 배포의 `DMA_HOST` 도 **로컬 mock(`127.0.0.1`)** 이다 — 실서버 접속은 D-27 상 15-20 소관.
>
> ⚠️ **superseded:** 이 문장도 2026-09-06 시점 기록이다. 현재는 실 게이트웨이 라이브 — §현재 운영 상태.

| 항목 | 값 | 확인 시각 |
|------|-----|-----------|
| relay 이미지 | `…/relay:4ba6f83` (+ `:latest`) — 이전 `e6f39e5` 에서 교체 | 2026-09-06 |
| relay `/healthz` | **200** · `{"status":"ok","vpn":true,"dma":true,"version":"4ba6f83","sessionCount":0}` | 2026-09-06 |
| relay 컨테이너 | `Up` · `restart=always` · `48.4MiB / 384MiB` · `free -m` available 482 | 2026-09-06 |
| server 이미지 | `…/server:2bf2c0a` | 2026-09-06 |
| server 리비전 | **`gh-radar-server-00038-kc6`** — 트래픽 100% | 2026-09-06 |
| server `/api/health` | **200** · `version:"2bf2c0a"` | 2026-09-06 |
| **env 항목 수** | **17 → 20** (감소 0). 신규 3종 = `RELAY_INTERNAL_URL` · `ORDER_TIMEOUT_MS` · `RELAY_ORDER_SECRET` | 2026-09-06 |
| 기존 env 잔존 | `SUPABASE_URL` · `ANTHROPIC_API_KEY` · `DISCUSSION_CLASSIFY_ENABLED(false)` 모두 유지 — 전량 치환 소실 0건 (T-15-55) | 2026-09-06 |
| `RELAY_INTERNAL_URL` | `http://10.10.0.5:8091` (VM 내부 고정 IP) | 2026-09-06 |
| `RELAY_ORDER_SECRET` | Secret Manager `gh-radar-relay-order-secret:latest` 참조 바인딩 (값 미기록) | 2026-09-06 |
| relay 클라이언트 부팅 | 기동 로그에 `RELAY_… not set` 경고 **0건** → `createRelayClient` 성공 = 사설 대역 가드(10.10.0.0/26) 통과 | 2026-09-06 |
| `POST /api/orders` 미인증 | **401 UNAUTHENTICATED** (라우트 결선 + 인증 관문 확인) | 2026-09-06 |
| `GET /api/orders` 미인증 | **401 UNAUTHENTICATED** | 2026-09-06 |
| `smoke-server.sh` | **PASS 14 / FAIL 0 / SKIP 0** | 2026-09-06 |
| `smoke-relay.sh` | **PASS 11 / FAIL 0 / SKIP 2** — INV-4(VPN 수동 유닛) · INV-9(아래) | 2026-09-06 |
| 내부 포트 공인 노출 | `8091` · `9100` 둘 다 **여전히 차단** — 이번 배포로 열리지 않았다 (INV-7 재확인) | 2026-09-06 |
| 방화벽 | 여전히 정확히 3규칙 (443 / 22 / 8091). **포트 80 규칙 0건** *(당시 — 현재는 4규칙, §구성 개요)* | 2026-09-06 |
| `dma_orders` 접근 경계 | service_role 조회 성공 · **anon 차단** (INV-10, RLS 회귀 없음) | 2026-09-06 |

#### ⚠️ 미측정: Cloud Run → VM 8091 도달성 (INV-9 = SKIP)

`POST /api/orders` 는 relay 를 부르기 **전에** allowlist 를 지난다 —
`dma_credentials` 행이 있어야 통과한다(D-12). 현재 이 테이블은 **0행**이라,
인증 토큰이 있어도 요청이 `403 DMA_NOT_ALLOWED` 로 끊겨 **relay 까지 가지 않는다.**
따라서 `409 SESSION_NOT_READY`(= 도달성의 증거)는 아직 관측되지 않았다.

- 이것은 **실패가 아니라 미측정**이다. `503 RELAY_UNAVAILABLE` 은 한 번도 나오지 않았고,
  설정 측 근거(부팅 시 relay 클라이언트 구성 성공 · env 결선 · 방화벽 8091 서브넷 허용)는 모두 확인됐다.
- 측정하려면 **`dma_credentials` 행 1개 + 그 사용자의 로그인 토큰**이 필요하다.
  자격증명 등록은 실계정 비밀번호를 다루므로 15-19 범위 밖이며 **15-20 소관**이다.
- 등록 후 재측정:
  ```bash
  SMOKE_AUTH_TOKEN=<로그인 access_token> bash scripts/smoke-relay.sh   # INV-9
  ```
  기대값은 **409 `SESSION_NOT_READY`** 다. `503 RELAY_UNAVAILABLE` 이면 env 미주입 또는 방화벽 문제다.

### Secret 4종 상태

값은 어디에도 기록하지 않는다. 버전 **개수**만 상태 지표로 남긴다.

| Secret | ENABLED 버전 | 주입 주체 |
|--------|-------------|-----------|
| `gh-radar-dma-cred-key` | 1 | 15-07 이 `openssl rand -base64 32` 로 로컬 생성해 주입 |
| `gh-radar-relay-order-secret` | 1 | 15-07 이 `openssl rand -base64 32` 로 로컬 생성해 주입 |
| `gh-radar-kb-vpn-password` | 1 | **사용자가 직접 주입** (15-07 완료) — D-03 선검증의 전제 |
| `gh-radar-dma-observer-secret` | 0 → 19-11 전환 창에서 1 | Phase 19 D-10 관찰자 기록 연결 비밀. 게이트웨이 `config/observer.toml` 과 **같은 값** — 아래 §Secret 4종 값 주입 |
| `gh-radar-dma-observer-secret-kyobo` | 0 → c8e 반영 창에서 1 | **선택** — KYOBO 관찰자(quick-260929-c8e). kyobo127 `config/observer.toml` 과 같은 값 · 없으면 deploy-relay.sh 가 KYOBO 만 생략 — 아래 §다중 게이트웨이 관찰자 |

relay 컨테이너가 읽는 비밀은 위 4종 중 `dma-cred-key` · `relay-order-secret` · `dma-observer-secret` 3종에 더해
**`gh-radar-supabase-service-role`** 까지 4종이다(`deploy-relay.sh` 가 넷 다 사전 검사한다 — 존재 · ENABLED 버전 ·
relay SA 접근권). `gh-radar-kb-vpn-password` 는 host systemd(openconnect) 소관이다.
관찰자 비밀이 빠지면 relay 는 production 기동을 거부한다(`DMA_OBSERVER_SECRET must be set`) — 배포 스크립트가
컨테이너를 내리기 전에 막는 이유다.
15-06/15-07 의 Secret 단위 바인딩 목록에 이 4번째가 빠져 있어 15-08 이 추가했다 —
`setup-relay-iam.sh` 는 이 Secret 을 **생성하지 않고 바인딩만** 한다(워커들이 공유하는 기존 자산).

> ⚠️ **컨테이너 env 를 넓은 패턴으로 grep 하지 말 것.**
> `docker inspect ... .Config.Env | grep -E 'DMA_'` 같은 조회는 `DMA_CRED_KEY` 값까지
> 화면·로그에 그대로 띄운다. 확인이 필요하면 **키 이름만** 뽑을 것:
>
> ```bash
> sudo docker inspect gh-radar-relay --format '{{range .Config.Env}}{{println .}}{{end}}' | cut -d= -f1
> ```
>
> 값 확인이 꼭 필요하면 대상 키 하나만 지정하고, 출력은 파일로 받아 즉시 지운다.

> ⚠️ `gcloud secrets list --filter='name~gh-radar-(a|b|c)'` 형태는 쓰지 말 것.
> gcloud 필터 문법이 선행 `(` 를 그룹 토큰으로 해석해 조용히 0건을 반환한다.
> 검증에는 `--filter='name~A OR name~B OR name~C'` 를 쓴다.

### D-03 선검증 전제 — **해소 완료 (2026-09-05, 15-07)**

> 아래 두 전제는 15-07 Task 2 착수 전에 채워졌고, 선검증은 **시도 1회 / 상한 3** 으로 통과했다.
> 결과는 `.planning/phases/15-…/15-VPN-PREFLIGHT.md` 에 있다. 이 절은 이력으로 남긴다.

1. ~~`/etc/kbvpn.env` 부재~~ → **배치 완료.** `KBVPN_SERVER` · `KBVPN_AUTHGROUP` · `KBVPN_SERVERCERT` · `KBVPN_USER` 4키가 VM 에 0600 으로 존재한다(값은 저장소에 없다).
2. ~~`gh-radar-kb-vpn-password` 값 부재~~ → **주입 완료.** 사용자가 직접 넣었고 ENABLED 버전 1개.

전제가 다시 깨지지 않는 한 `systemctl start openconnect@kb` 는 실행 가능하다. 다만
**무의미한 재시도는 금지**한다 — 실패가 `StartLimitBurst=5/1h` 예산과 KB 계정 시도 횟수를
함께 소모한다.

---

## Phase 15 종결 상태 (15-20, 2026-09-06)

> phase 를 닫는 시점의 운영 상태다. 성공 기준 SC-1~SC-8 의 집계와 미증명 항목은
> `.planning/phases/15-dma-relay-kb-gh-trade-server-10-wss/15-LIVE-VERIFICATION.md` 가 정본이다.
>
> ⚠️ **이 절은 2026-09-06 종결 시점의 스냅샷이다.** 이후 변경(VPN 상시 유지 전환 · 실서버 라이브 전환)은
> 반영돼 있지 않다 — 아래 표의 `VPN 기동 정책 = 수동 전용` · `kbvpn-* 타이머 0건` · `DMA_HOST = 127.0.0.1`
> 세 행은 **모두 현재 사실이 아니다.** 현재값은 §현재 운영 상태 가 정본이다.
> 날짜 붙은 행 자체는 그 시점의 증거이므로 지우지 않는다.

| 항목 | 값 | 확인 방법 |
|------|-----|-----------|
| relay 이미지 | `asia-northeast3-docker.pkg.dev/gh-radar/gh-radar/relay:4ba6f83` | `/healthz` 의 `version` |
| **`DMA_HOST` 현재 값** | **`127.0.0.1` (로컬 mock)** — 실서버 주소 아님 | `docker inspect` 에서 `DMA_HOST` 키 하나만 추출 |
| 컨테이너 env 안의 `10.41.1.120` | **0건** | `docker inspect … \| grep -c '10\.41\.1\.120'` |
| relay `/healthz` | `200` · `{"status":"ok","vpn":true,"dma":true,"version":"4ba6f83","sessionCount":0}` · `ssl_verify_result=0` | `curl https://dma.jx1.io/healthz` |
| server 리비전 | `gh-radar-server-00038-kc6` (트래픽 100%) | `gcloud run services describe gh-radar-server` |
| **VPN 기동 정책** | **수동 전용.** `openconnect@kb` = `disabled` + `inactive`. 자동 기동 미등록 — 장중 외 내려가 있는 것이 정상이며 `smoke-relay.sh` 는 이를 FAIL 이 아니라 **SKIP(INV-4)** 으로 센다 | `systemctl is-active` / `is-enabled` |
| 기본 경로 | `default via 10.10.0.1 dev ens4` · `tun0` 없음 · `kbvpn-*` 타이머 0건 | `ip route show default` |
| 알림 정책 | **`gh-radar-relay-down`** — `projects/gh-radar/alertPolicies/7995724305267722560` · `enabled=True` · uptime check `gh-radar-relay-healthz` 결선 · 조건 2개 **AND**(6지점 평균 <0.9 ∧ `apac-singapore` <0.9, 2026-09-17 — 해외 경로 오탐 제거, 근거는 `ops/alert-relay-down.yaml` 문서) | `gcloud alpha monitoring policies describe …` |
| 방화벽 | 정확히 **3규칙** (`443 ← 0.0.0.0/0` · `22 ← 35.235.240.0/20` · `8091 ← 10.10.0.0/26`). **포트 80 규칙 0건** *(당시 — 현재는 4규칙, §구성 개요)* | `gcloud compute firewall-rules list` |
| 고정 IP | `gh-radar-relay-ip 34.22.79.103` · `gh-radar-relay-internal 10.10.0.5` — 둘 다 `IN_USE` | `gcloud compute addresses list` |
| `smoke-relay.sh` | **11 PASS / 0 FAIL / 2 SKIP** (INV-4 VPN 수동 유닛 · INV-9 로그인 토큰 필요) | — |
| `smoke-server.sh` | **14 PASS / 0 FAIL / 0 SKIP** | — |
| `smoke-relay.sh --check-isin` | 3 PASS / **1 FAIL** — 활성 주식 2,749 중 isin NULL **42종목**(커버리지 98.5%). 근본 원인은 `master-sync` 의 `basDd` 선재 결함 | — |

### 인증서 **익일 재확인** (`--check-tls`)

발급 2026-09-05 → 재확인 **2026-09-06**. 15-VALIDATION 의 "배포 직후 1회 + 다음 날 1회" 규약 이행.

```
subject = CN=dma.jx1.io
issuer  = C=US, O=Let's Encrypt, CN=YE1
notBefore = Sep  5 13:17:21 2026 GMT
notAfter  = Dec  4 13:17:20 2026 GMT     ← 갱신 여유 89일
```

```bash
bash scripts/smoke-relay.sh --check-tls   # 인증서만 재확인
```

### 🔴 실서버 라이브 상태 (D-27 해제됨)

**relay 는 현재 실 DMA 게이트웨이(`10.41.1.120:9100`)에 붙어 라이브로 돌고 있다.**

- 15-20 종결 시점에는 A안(`skip-live`)이라 mock 이었다. 그 뒤 커밋 `f13eb7d` 로 **D-17
  (gh-radar 전용 DMA `user_id`)이 철회**돼 웹이 WinForms 와 **동일 세션에 합류**했고,
  `DMA_HOST` 가 실 게이트웨이로 전환됐다. 게이트웨이가 세션(user_id+broker) 단위로 모든
  연결에 응답을 팬아웃하므로 웹과 WinForms 가 같은 전략·계좌 상태를 본다.
- 근거(2026-09-08 18:34 KST 실측): `curl https://dma.jx1.io/healthz`
  → `{"status":"ok","vpn":true,"dma":true,"version":"a2c5238","sessionCount":1}`

> 🚨 **실계좌 경고.** 주문 경로가 이제 **실계좌**에 닿는다. 장중 조작·스모크·디버깅에서
> `POST /api/orders` · relay `OrderApi` · DMA 로그인 호출을 **하지 않는다.**
> 읽기(`/healthz` · `systemctl` · `journalctl` · `docker inspect`)만으로 확인한다.
> 주문을 실제로 넣어야 하는 검증은 사용자의 명시 지시가 있을 때만, 그 자리에서 수행한다.

---

## VM 접근 — IAP 터널 SSH

공인망에 22 를 열지 않으므로 SSH 는 IAP 터널로만 가능하다.

```bash
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a
```

접속이 거부되면 실행 주체에 `roles/iap.tunnelResourceAccessor` 가 있는지 확인한다.

**라우팅이 탈취되어 IAP SSH 조차 막힌 경우의 복구 경로 = 직렬 콘솔.**
VPN 을 처음 켤 때는 반드시 별도 터미널에 직렬 콘솔을 미리 열어 둔다.

```bash
gcloud compute connect-to-serial-port radar-gw --zone=asia-northeast3-a
```

---

## DMA 터널 — 개발기에서 게이트웨이 직결

개발기(Mac / Windows)가 KB VPN 없이 **`10.41.1.120:9100` 에 주소 그대로** 붙게 한다.
radar-gw 가 이미 VPN 을 상시 물고 있으므로(§VPN 조작) 그 세션을 빌린다.

경로가 **두 갈래**다. 기본은 A(WireGuard)이고, UDP 51820 이 막힌 망에서만 B(IAP)로 간다.
**사용자 관점 절차(설치 → 등록 → 연결 → 확인, Mac / Windows 구분)는 [`docs/dma-tunnel-guide.md`](../../docs/dma-tunnel-guide.md) 에 있다.**

| 갈래 | 경로 | 언제 |
|------|------|------|
| **A. WireGuard (기본)** | 개발기 WireGuard (mac: `brew wireguard-tools` · win: 공식 앱) → UDP 51820 → radar-gw `wg0` → `tun0` → 게이트웨이 | 평소. gcloud·별칭·포워딩 프로세스가 필요 없다 |
| **B. IAP 터널 (폴백)** | `scripts/dma-tunnel.sh` / `.ps1` → IAP → radar-gw → `tun0` → 게이트웨이 | UDP 51820 이 막힌 망 (사내 방화벽·일부 호텔/공용 Wi-Fi) |

> 🔴 **이 터널 너머는 실계좌가 걸린 실 게이트웨이다** (§실서버 라이브 상태).
> **두 갈래 모두**, 도구는 **TCP connect 후 즉시 close** 하는 도달성 확인까지만 한다 —
> 로그인·주문 프레임을 보내지 않는다 (D-27). 터널을 연 다음 무엇을 보내는지는 사용자 책임이다.

---

### A. WireGuard 직결 (기본)

> 🔴 **터널 너머는 실계좌 실 게이트웨이다.** 도달성 확인(`nc -z`)까지만. 로그인·주문 금지 (D-27).

VM 쪽 자산은 `infra/relay/startup.sh` **섹션 8** 이 부팅마다 멱등하게 만든다
(`wg0` = `10.20.0.1/24` · UDP 51820 · nft `wgfwd` · `DOCKER-USER` 우회 · `wg-peer-add`).
피어가 닿을 수 있는 곳은 **KB `10.41.1.120`·`.121`·KB82 `10.41.2.82`·KB117 `10.41.1.117` 와 교보 SecuwaySSL `10.16.207.112`·`.119`·`.127` 의 `9100`·`22` 두 포트뿐**
이고, 그 외 `wg0` 출입은 명시적으로 drop 된다. 등록된 피어는 전원 같은 범위다 — 2026-10-11 에 121(quick-260915-doz)·교보
(quick-260921-or9)의 alex-mac 전용 출발지 제한을 nft·`DOCKER-USER` 두 층에서 걷었다(인증은 이미 피어 공개키 등록이 한다).
클라이언트 `AllowedIPs` 는 이 게이트웨이 일곱 `/32` 만 담아 기본 경로를 뺏지 않는다.

> `scripts/install-vpn-menubar.sh` 는 `$(brew --prefix)/etc/wireguard/KB-DMA.conf` 의 `AllowedIPs` 를 위 일곱 `/32` 로 쓴다.
> 기존 값이 `10.41.x.x/32`·`10.16.207.x/32` 항목만으로 이뤄지고 게이트웨이 `/32` 를 포함하면 그 밖의 항목도 덧붙여 보존하고,
> 그 밖의 형식(넓은 대역·게이트웨이 누락)이면 일곱 `/32` 기본값으로 되돌린다. 기존 사용자는 스크립트를 다시 돌리거나
> conf 의 `AllowedIPs` 를 손으로 고친 뒤 재연결한다. 게이트웨이를 새로 열 때는 VM 규칙(섹션 8)·이 기본값·`client.conf.template` 을 함께 늘린다.

발급 절차는 **OS 별로 갈린다.** mac 은 GUI 앱을 쓰지 않고 `brew wireguard-tools` 를
메뉴바 앱이 직접 몬다. Windows 는 공식 앱 + 템플릿 방식을 그대로 쓴다.

#### Mac (권장 — 앱 설치 불필요, 최초 1회)

1. 도구를 설치한다. `wireguard-go` 와 brew `bash` 를 함께 끌고 온다:

   ```bash
   brew install wireguard-tools
   ```

2. 관리자에게 **서버 공개키**와 **배정 주소 `10.20.0.<N>`** 을 받는다.
   관리자 쪽 확인 명령:

   ```bash
   sudo wg show wg0 public-key
   ```

3. 설치 스크립트를 실행하고, 진행 중 물어보는 두 값을 입력한다:

   ```bash
   bash scripts/install-vpn-menubar.sh
   ```

   스크립트가 키쌍을 만든다. **개인키는 `$(brew --prefix)/etc/wireguard/KB-DMA.conf`
   (root:wheel 0600) 안에만** 들어가고 화면·로그·클립보드에 나오지 않는다.
   화면에 뜨는 것은 **공개키 하나뿐**이다.
4. 그 공개키를 관리자에게 전달한다. 관리자가 VM 에서 등록한다:

   ```bash
   sudo /usr/local/sbin/wg-peer-add <이름> <공개키> 10.20.0.<N>
   ```

   `wg-peer-add` 는 공개키 형식·주소 범위를 검증하고, **같은 공개키나 같은 주소가 이미
   있으면 거부한다**(주소 중복은 오류 없이 라우팅만 조용히 망가지기 때문이다).
5. 등록이 끝나면 **스크립트를 다시 실행할 필요 없이** 메뉴바에서 터널을 토글한다.
6. 연결 후 도달성만 확인한다:

   ```bash
   nc -z 10.41.1.120 9100 && echo reachable
   ```

> 2번 값을 아직 못 받았다면 3번은 WARN 을 내고 **설정 파일을 만들지 않는다**
> (자리표시자를 쓰지 않는다). 그동안 터널 메뉴는 비활성이고 KB VPN 직결·교보는 그대로 동작한다.
> 값을 받은 뒤 **스크립트를 다시 실행**하면 채워진다. 재실행해도 **키는 재생성되지 않아**
> 이미 등록된 피어가 그대로 살아 있다.

#### Windows (공식 앱, 최초 1회)

1. WireGuard 공식 앱 설치 (<https://www.wireguard.com/install/>).
2. 앱에서 **「빈 터널 만들기 (Add empty tunnel)」** 로 키쌍을 생성한다.
   → 개인키가 개발기 밖으로 나가지 않는 유일한 방법이다.
3. 화면에 뜬 **공개키만** 관리자에게 전달한다.
4. 관리자가 VM 에서 피어를 등록한다 (`wg-peer-add`, 위 Mac 4번과 같은 명령).
5. 관리자가 `sudo wg show wg0 public-key` 로 서버 공개키를 확인해 회신한다.
6. `infra/relay/wireguard/client.conf.template` 을 받은 값으로 채워 앱에 import 한다.
   <!-- 템플릿 상단의 "Mac / Windows 공용" · 메뉴바 관련 문구는 v3.5 시절 표현이다.
        mac 은 v3.6 부터 템플릿을 쓰지 않는다 (설치 스크립트가 conf 를 만든다).
        파일 자체는 Windows 용으로 계속 유지한다. -->
7. 연결 후 도달성만 확인한다:

   ```powershell
   Test-NetConnection 10.41.1.120 -Port 9100
   ```

   (WSL·git-bash 라면 `nc -z 10.41.1.120 9100`)

> ⚠️ **개인키·공개키의 실값을 이 문서나 저장소 어디에도 적지 않는다.**
> 서버 개인키는 VM 의 `/etc/wireguard/wg0.key`(0600) 안에만 존재한다. 클라이언트 개인키는
> **mac** 은 `$(brew --prefix)/etc/wireguard/KB-DMA.conf`(root:wheel 0600),
> **win** 은 WireGuard 앱의 로컬 저장소 안에만 존재한다. 템플릿에는 플레이스홀더만 둔다.

**메뉴바 앱 (macOS, v3.6)** — 개인 설치 스크립트 `scripts/install-vpn-menubar.sh`
(**git 미추적 개인 파일** — KB VPN 접속 파라미터가 들어 있어 저장소에 넣지 않는다)
가 만드는 `VPN.app` 이 터널을 직접 올리고 내린다:

```
VPN.app → sudo -n /usr/local/sbin/kbdma-connect
        → wg-quick up $(brew --prefix)/etc/wireguard/KB-DMA.conf
```

- **상태 판정 축은 하나** — utun 인터페이스에 `10.20.0.x` 가 붙어 있으면 연결됨이다.
- **선행 점검 5항목** — ① `wg-quick` 설치 ② `KB-DMA.conf` 존재 ③ `sudo -n` 면제 등록
  ④ VM 쪽 VPN 활성(`/healthz` 의 `"vpn":true`) ⑤ 로컬 KB VPN 충돌 없음.
  점검은 아무것도 바꾸지 않는다.
- **재연결을 대신해 줄 GUI 앱이 없다.** `PersistentKeepalive = 25` 로 NAT 만료를 늦추지만,
  세션이 죽으면 사용자가 메뉴에서 다시 토글해야 한다.
- KB VPN 직결과 터널을 동시에 켜면 라우팅이 겹친다. 메뉴바 앱 v3.8 부터는 서로 잠그지 않는다(동시 사용은 사용자 책임).

**mac 클라이언트 자산** (설치 스크립트가 만든다)

| 경로 | 소유 · 권한 | 역할 |
|------|-------------|------|
| `/usr/local/sbin/kbdma-connect` | root:wheel 0755 | 인자 없음. PATH 를 고정하고 `wg-quick up` |
| `/usr/local/sbin/kbdma-disconnect` | root:wheel 0755 | 인자 없음. `wg-quick down` 후 항상 `exit 0` |
| `$(brew --prefix)/etc/wireguard/` | root:wheel **0755** | 사용자 프로세스(앱)가 conf **존재만** 확인할 수 있어야 한다 |
| `$(brew --prefix)/etc/wireguard/KB-DMA.conf` | root:wheel **0600** | 클라이언트 **개인키가 여기에만** 있다. 앱도 읽지 못한다 |
| `/etc/sudoers.d/kbvpn` | 0440 | NOPASSWD 4개 — VPN 직결 2 + DMA 터널 2 |
| `/var/log/kbdma.log` | 0644 | `wg-quick` 출력. 터널 실패 알림이 이 경로를 지목한다 |

> 디렉터리를 0700 으로 잠그지 않는 이유: 0700 root 디렉터리는 사용자 권한으로 도는 앱의
> traverse 자체를 막아 "conf 존재" 점검이 **항상 거짓**이 되고 터널 메뉴가 영구 비활성이 된다.
> 개인키의 비공개는 **파일 0600** 이 지키고, 디렉터리에서 드러나는 것은 이 문서에도 적혀 있는
> 파일명 하나뿐이다.

---

### B. IAP 터널 (폴백)

> 🔴 **터널 너머는 실계좌 실 게이트웨이다.** 도달성 확인까지만. 로그인·주문 금지 (D-27).

**UDP 51820 이 막힌 망**에서 쓴다. A 의 핸드셰이크가 아예 성립하지 않을 때가 그 신호다.

| 스크립트 | 대상 | IAP 경유 방식 |
|----------|------|---------------|
| `scripts/dma-tunnel.sh` | macOS | `gcloud compute ssh --tunnel-through-iap -- -N -L …` (1단) |
| `scripts/dma-tunnel.ps1` | Windows (PowerShell 5.1, 관리자) | `start-iap-tunnel` + 내장 `ssh.exe` (2단) |

#### 왜 `127.0.0.1` 이 아니라 주소 별칭인가

소비자(gh-trade WinForms `settings.ini` 의 `[DMA] Host=10.41.1.120`, relay 의 `DMA_HOST`)의
설정을 **하나도 바꾸지 않기 위해서**다. 로컬에 `10.41.1.120/32` 별칭을 붙이고 그 주소에
바인딩된 포워딩을 열면, 터널의 on/off 가 KB VPN 직결과 동치가 된다.
(A 는 별칭이 필요 없다 — 실제 라우팅이 그 주소로 가기 때문이다.)

- macOS: `sudo ifconfig lo0 alias 10.41.1.120 255.255.255.255` — 소유권 표식은 `lo0` + `netmask 0xffffffff`. VPN 은 절대 `lo0` 에 주소를 얹지 않는다.
- Windows: `New-NetIPAddress -PrefixLength 32 -SkipAsSource $true` (루프백 의사 인터페이스 우선, 실패 시 기본 경로 어댑터). `-SkipAsSource` 는 이 주소가 **나가는** 트래픽의 출발지로 뽑혀 로컬 통신이 깨지는 것을 막는다.

별칭은 종료 시(`Ctrl+C` 포함) 제거된다. 창을 강제 종료해 잔여물이 남으면 `--stop` / `-Stop` 이 복구 경로다.

#### 사용법

```bash
bash scripts/dma-tunnel.sh --check      # 아무것도 바꾸지 않고 선행 점검만
bash scripts/dma-tunnel.sh              # 터널 개설 후 Ctrl+C 까지 유지
bash scripts/dma-tunnel.sh --stop       # 잔여 별칭·프로세스 정리
```

```powershell
.\scripts\dma-tunnel.ps1 -Check        # 관리자 PowerShell 에서
.\scripts\dma-tunnel.ps1
.\scripts\dma-tunnel.ps1 -Stop
```

Windows 는 최초 1회 SSH 키가 필요하다. 없으면 스크립트가 아래를 안내하고 멈춘다
(**스크립트가 GCP 메타데이터를 직접 고치지 않는다** — 부수효과를 스크립트에 넣지 않는 원칙):

```powershell
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a --project=gh-radar --command="echo ok"
```

#### 선행 점검 (`--check` / `-Check` 가 출력하는 항목)

| ID | 항목 | 실패 시 |
|----|------|---------|
| P1 | `gcloud` 존재 | exit 2 |
| P2 | 활성 인증 계정 | exit 2 |
| P3 | ssh 클라이언트 (win: OpenSSH 클라이언트 선택적 기능) | exit 2 |
| P4 | `radar-gw` = RUNNING | exit 2 |
| P5 | `/healthz` 의 `"vpn":true` — VM 쪽 VPN 이 죽었으면 터널이 무의미 | exit 2 |
| P6 | 로컬 KB VPN 충돌 없음 | **exit 3** |
| P7 | 권한 (mac: 대화형 sudo 가능하므로 WARN / win: 관리자 필수) | win 만 exit 2 |
| P8 | (win) SSH 개인키 존재 | exit 2 |

`--check` 는 **아무것도 바꾸지 않는다**(별칭 미생성·프로세스 미기동). 그래서 첫 실패에서 멈추지 않고
전 항목을 평가한 뒤 `PASS: n  FAIL: n` 요약을 낸다 — P6 이 먼저 걸려도 나머지 항목을 관측할 수 있다.

**종료 코드:** 0 성공 / 1 인자 오류 / 2 선행 점검 실패 / 3 로컬 KB VPN 충돌 / 4 별칭 추가 실패 / 5 재연결 상한(5회) 도달.

> **실측 근거 (2026-09-09, quick-260909-el9):** VM sshd 는 `allowtcpforwarding yes` · `permitopen any`
> 라 `-L` 목적지로 `10.41.1.120:9100` 을 지정할 수 있다. Mac 에서
> `gcloud compute ssh radar-gw --tunnel-through-iap -- -N -L 19100:10.41.1.120:9100` 로
> 게이트웨이까지 TCP 연결이 성립하는 것을 확인했다(로그인·주문 없음).

---

### 검증 명령

**VM 에서 (읽기만):**

```bash
systemctl is-active wg-quick@wg0        # active 여야 한다
sudo wg show                            # 핸드셰이크 시각 · 피어 수 · 전송량
sudo nft list table inet wgfwd          # forward 4규칙 + postrouting masquerade
sudo iptables -S DOCKER-USER            # ACCEPT 열 줄이 있어야 한다 (120 · 121 · KB82 · tun0 응답 · 교보 112·119·127 · 교보 응답 3)
ip route show default                   # 반드시 `dev ens4` — tun0 면 즉시 중단

systemctl is-active wg-probe            # active 여야 한다 (터널 정지 측정기)
journalctl -t wg-probe -n 20 --no-pager # 이상 줄 + 60초 `ev=alive` 생존 줄
```

> 터널이 멈췄을 때의 **판정 절차는 §터널 정지 판정 절차 — wg-probe** 를 따른다.

> ⚠️ `wg show` 는 **서버 공개키와 피어 공개키를 화면에 출력한다.** 로그·이슈·문서에
> 붙여 넣지 말 것. 개인키는 출력되지 않지만, 공개키도 피어 식별자이므로 남기지 않는다.

**클라이언트에서:**

```bash
nc -z 10.41.1.120 9100 && echo reachable   # connect 후 즉시 close. 프레임 없음
```

---

### 막힐 때

| 증상 | 원인 · 조치 |
|------|-------------|
| (A) 핸드셰이크는 되는데 `9100` 이 안 열림 | **docker 재시작으로 `DOCKER-USER` 규칙이 날아갔다.** `sudo systemctl restart wg-quick@wg0` 로 PostUp 재삽입 |
| (A) VM 재부팅 후 `wg0` 자체가 없음 (`systemctl is-active wg-quick@wg0` → `failed`) | **PostUp 한 줄이라도 실패하면 wg-quick 이 wg0 를 지운다.** `journalctl -u wg-quick@wg0 -b --no-pager` 에서 실패한 PostUp 을 찾는다. 2026-09-26 사례는 선삭제 `iptables -D` 의 오류 무시 꼬리 누락이었다 (§교보 SecuwaySSL VPN → 사건 기록) → 저장소 수정 → startup-script 메타데이터 재적용 → 재부팅 |
| (A) 핸드셰이크 자체가 없음 (`wg show` 에 latest handshake 없음) | 방화벽 `relay-allow-wireguard` 미생성, 또는 이 망이 UDP 51820 을 막는다 → **B(IAP 폴백)** 로 간다 |
| (A) 연결은 되는데 대용량 응답에서 멈춤 | MSS 클램프가 빠졌다. `sudo nft list table inet wgfwd` 에 `maxseg` 두 줄이 있는지 확인 |
| (A) `tun0` 재생성 후 무반응 | nft 규칙은 인터페이스 **이름** 기준이라 재생성에 영향받지 않는다 → openconnect 상태부터 확인 (§VPN 조작) |
| (A) 메뉴바 앱 터널 버튼이 잠김 | **mac**: `wireguard-tools` 미설치이거나 `KB-DMA.conf` 미생성 → `brew install wireguard-tools` 후 설치 스크립트 재실행. **win**: 프로필 이름 확인 |
| (A·mac) 토글은 눌리는데 즉시 실패 | `sudo -n /usr/local/sbin/kbdma-connect` 면제가 없거나, `wg-quick` 이 PATH 에서 `wireguard-go` 를 못 찾는다 → `/var/log/kbdma.log` 확인 후 설치 스크립트 재실행 |
| `deploy-relay.sh` 가 방화벽 불일치로 `exit 1` | 기대값이 4규칙인데 GCP 에 3번째까지만 있다 → **방화벽 4번째 규칙을 먼저 만든다** (§적용 런북 ①) |
| (B) `exit 3` 로 거부 | 설계다. 이미 KB VPN 직결이라 터널이 불필요하고 `10.41.0.0/16` 라우팅이 겹친다. VPN 을 내리고 재실행 |
| (B) P5 FAIL | VM 쪽 VPN 이 죽었다 → §VPN 조작 의 회수·재접속 절차 |
| (B) IAP 접속 거부 | 실행 주체에 `roles/iap.tunnelResourceAccessor` 확인 (§VM 접근) |
| (B) 창 강제 종료 후 잔여 별칭 | `--stop` / `-Stop` |

---

## quote 연결 축 — 시세 멈춤 판정

> **Phase 26 (시세 전용 공유 연결).** 시세 업스트림은 사용자 세션이 아니라 relay 가 부팅 즉시 여는 **quote 관찰자
> 연결 하나**(관찰자 로그인 role 1 · client `gh-radar-relay/quote`)다. 전 사용자의 호가 · 체결이 이 연결 하나로 온다.
> **폴백이 없다**(D-03 — 사용자 세션으로 시세를 재구독하지 않는다). 그래서 이 연결은 단일 장애점이고, 끊기면
> `/healthz` 가 사용자 DMA 세션 stalled 와 **같은 등급**으로 503 을 낸다(D-02). 기존 uptime
> `gh-radar-relay-healthz` 와 정책 `gh-radar-relay-down` 이 **정책 변경 없이** 그대로 잡는다.
> (교보 `journalGateways` 는 본문 전용이라 503 밖이다 — 이 축과 다르다.)

### 503 조건 (D-16)

| quote `state` | 시각 | `/healthz` |
|---|---|---|
| `rejected` · `role_mismatch` | **무관**(장 밖 포함) | **503 즉시** — 사람이 봐야 한다(`rejected` 는 5분 간격 재시도 중에도 `rejected` 인 동안 503) |
| `connecting` · `logging_in` | 장중(KST 평일 · 비휴장 · 08:00~20:00) · `disconnectedSec` ≥ 60 | **503** |
| `connecting` · `logging_in` | 장중 60초 미만 · 또는 장 밖 | 200 (본문에만 드러난다) |
| `ready` — **수신 정체** | 장중 · `keyCount` > 0 · `lastFrameAgeSec` ≥ 120 | **503** (26-REVIEW WR-01 — half-open · 터널 정지) |
| `ready` (정체 아님) · `disabled` | — | 200 |

**수신 워치독 (26-REVIEW WR-01).** 게이트웨이는 서버 → 클라 핑이 없어서, 터널이 조용히 멈추면 TCP 재전송 타임아웃(수 분~15분)
까지 quote 는 `ready` 에 머문다. 그래서 relay 가 스스로 본다 — ready 동안 10초마다 「장중 · `keyCount` > 0 · 마지막 생존
신호(마지막 프레임 · ready 진입 중 늦은 쪽) 뒤 **90초** 무수신」 이면 전송을 끊고 재접속한다(로그
`[QUOTE] 시세 수신 정체 — 연결 재수립`). 진짜 정지면 재접속이 실패해 배지가 3초 뒤 down, `/healthz` 가 60초 유예 뒤 503 이다.
링크가 멀쩡하면(조용한 종목만 구독한 오탐) 재접속 · 재구독이 몇 초 안에 끝나 배지에 드러나지 않는다. 위 표의 120초 정체
503 은 워치독이 재접속해도 프레임이 끝내 안 오는 경우의 백스톱이다. 두 값(90 · 120)은 **실측 전 보수값**이다 — 장중
`lastFrameAgeSec` 분포와 `수신 정체` 로그 빈도를 보고 `relay/src/quote/status.ts` 상수에서 조정한다(근거 주석 정본).

60초 유예가 `deploy-relay.sh` 의 `curl -sf` 기동 확인을 지킨다 — 기동 직후 quote 는 `connecting` 이다. 배포는 20:00
이후라 애초에 장중 창 밖이다. 판정식 정본은 `relay/src/quote/status.ts` 의 `quoteAlerting` 한 벌이다.

### `/healthz` `.quote` 필드 해석

본문 `quote` 는 **24시간** 실린다. 키는 7개 고정이고 식별자 · 호스트 · 비밀이 없다(smoke `health_probe` 통과).

```bash
curl -s https://dma.jx1.io/healthz | jq .quote
# {"state":"ready","keyCount":37,"lingerCount":2,"lastFrameAgeSec":0,"reconnects":1,"subLimitRejects":0,"disconnectedSec":null}
```

| 키 | 읽는 법 |
|---|---|
| `state` | quote 연결 상태 기계 그대로 — `disabled · connecting · logging_in · ready · rejected · role_mismatch` |
| `keyCount` | 업스트림 live 구독 키 수(전 사용자 합집합) |
| `lingerCount` | 마지막 구독자가 떠난 뒤 해제를 미루는 중인 키 수(D-10) |
| `lastFrameAgeSec` | quote 연결로 마지막 프레임을 받은 뒤 경과초. **장중에 `keyCount > 0` 인데 수 초 이상이면 시세 멈춤 의심** — 90초면 워치독이 재접속하고, 120초+ 가 이어지면 503(위 표) |
| `reconnects` | ready 복귀 누적 수(첫 ready 제외). **짧은 간격으로 급증하면 끊김 루프**(RESEARCH Pitfall 3) — 서버 로그와 대조 |
| `subLimitRejects` | 구독 한도 거부 누적 수(D-11 전역 2000 · D-15 사용자당). 늘면 한도에 닿은 사용자가 있다 |
| `disconnectedSec` | ready 를 벗어난 뒤 경과초. `ready` · `disabled` 면 `null` |

### 로그

```bash
# relay — quote 연결 상태 전이 · 로그인 · 끊김 (VM 시계 UTC)
sudo docker logs --since <t> gh-radar-relay 2>&1 | grep -E '\[QUOTE\]|\[HUB\] (quote 연결 Ready — )?합집합 재구독'
```

- relay `[QUOTE] 시세 관찰자 로그인 성공 — ready` · `[QUOTE] 시세 연결 끊김` · `[QUOTE] 시세 연결 상태 전이` ·
  `[QUOTE] 시세 관찰자 로그인 거부 — 재접속 루프 중단 · 긴 간격 재시도 예약…` · `[QUOTE] 시세 관찰자 거부 뒤 재시도` ·
  `[QUOTE] 시세 관찰자 로그인 거부 — 재시도 상한 소진 …` · `[QUOTE] 시세 관찰자 role_mismatch …` · `[QUOTE] 시세 수신 정체 — 연결 재수립…`
- relay `[HUB] quote 연결 Ready — 합집합 재구독 시작` · `[HUB] 합집합 재구독 중단 — quote 연결 재접속으로 처음부터 다시`
- gh-trade 서버 로그(게이트웨이 쪽): `[Gateway] 관찰자 로그인(quote — 시세 전용) conn=… ip=… client='gh-radar-relay/quote'`
  — 이 줄이 relay 의 `ready` 와 같은 시각 창에 있어야 한다. relay 가 재접속을 반복하는데 이 줄이 없으면 로그인
  요청이 서버에 닿지 않은 것이다(터널 쪽 — 아래 not-live).

### 503 원인별 조치

| 원인 (`.quote.state`) | 뜻 | 조치 |
|---|---|---|
| `rejected` | 서버가 관찰자 로그인을 거부 — 관찰자 비밀 불일치(§관찰자 비밀) **또는 관찰자 정원 초과**(`kMaxObservers` 6 · journal+admin+quote 합산 — relay 는 서버당 journal 1 + admin 1, quote 는 시세 주 서버 1 · 옛 half-open 관찰자 · 배포 겹침 · 개발 PC relay). 거부 문구는 사유를 가르지 않는다 | relay 가 **5분 간격 · 최대 12회(1시간)** 스스로 다시 붙는다(26-REVIEW WR-03 · 로그 `거부 뒤 재시도`). 정원 초과면 그 안에 풀린다. 계속 거부면 게이트웨이 `observer.toml` 과 relay Secret 을 대조 → 맞춘 뒤 다음 재시도를 기다리거나 **relay 재시작**(12회를 다 쓰면 재시작 전 복구 없음) |
| `role_mismatch` | 게이트웨이가 quote 역할(role 1)을 모른다 — 구 서버 | gh-trade 서버 가동본이 **`ed2e0240` 을 포함**하는지 확인(gh-trade STATE.md 의 실서버 배포 커밋) → 포함본 가동 후 **relay 재시작** |
| `connecting` · `logging_in` 60초+ (장중) | 연결은 시도 중인데 ready 가 안 선다 | 터널 쪽이다 — §터널 정지 판정 절차 — wg-probe 와 §3자 대조 로 간다. relay 사용자 세션도 같이 끊겼으면 VM · openconnect 쪽 |

> 역할 불일치는 relay 가 **스스로 재시도하지 않는다** — 원인을 고친 뒤 재시작이 복구 절차다. 거부(`rejected`)는 quote 연결만
> 5분 간격 유한 재시도(최대 12회)다 — 폴백 없는 단일 장애점이라 일시적 정원 초과 한 번에 시세 전체가 멈추지 않게 한다
> (공유 비밀이라 계정 잠금 위험이 없다). 저널 관찰자의 「거부면 재시작 전 재시도 없음」(19 D-13)은 그대로다.
> 브라우저는 같은 원천(`QuoteStatus`)에서 `quote.state` 프레임을 받는다 — 배지는 3초 디바운스, 알림은 60초 유예라
> 짧은 재접속은 배지에도 알림에도 드러나지 않는다.

### `/healthz` `budgetSync` 해석

서버 간 예수금 동기화(Phase 45)의 진단 계수다. **본문 전용 — 503 판정에도 uptime 알림 정책에도 들어가지 않는다(D-16).**
동기화가 멈춰도 시세 · 주문 · 저널은 멀쩡하고, 멈춤은 계좌 메뉴가 사람에게 보인다. 그래서 이 블록 값이 나빠도 `/healthz` 는 200 그대로다.
키는 12개 고정 — 계수 · 경과초 · `storeReady` 와 서버 키 목록(`legacyServerKeys`) 하나뿐이고, 계좌번호 · 사용자 식별자는 없다
(서버 키는 `adminConns.<서버 키>` 와 같은 운영 이름). 원천은 `relay/src/admin/budget-sync.ts` 의 `health()` 다.

```bash
curl -s https://dma.jx1.io/healthz | jq .budgetSync
# {"accountsOn":2,"accountsPaused":0,"accountsStopped":0,"inFlight":0,"lastSentAgeSec":12,"codeCounts":{"0":40},
#  "laggingPairs":0,"seqRegressionSources":0,"epochInvalidSources":0,"legacyServers":2,"legacyServerKeys":["KB121","KYOBO127"],"storeReady":true}
```

| 키 | 뜻 · 정상 값 | 볼 때 |
|---|---|---|
| `accountsOn` | 동기화가 켜진 계좌 수(상태 표 `mode = on` · 저절로 멈춘 계좌 제외) | 기준점을 맞춘 계좌 수와 같아야 한다 |
| `accountsPaused` | 사람이 멈춘 계좌 수 | 멈춘 기억이 없는데 늘면 계좌 메뉴에서 누가 멈췄는지(감사 로그 `route` `…/budget-sync/pause`) 확인 |
| `accountsStopped` | 저절로 멈춘 계좌 수(relay 메모리 덮개 포함) · 정상 0 | **`> 0` 이면 계좌 메뉴에서 「저절로 멈춤」 이유를 확인**한다 — 원인을 고친 뒤 기준점 맞추기로만 다시 켜진다 |
| `inFlight` | 응답(86)을 기다리는 체결 증감 전달 수 · 평소 0 ~ 몇 건 | 장중에 수십 건으로 쌓인 채 줄지 않으면 대상 서버 admin 연결(`adminConns.<키>.state`)부터 본다 |
| `lastSentAgeSec` | 마지막 증감 전달 뒤 경과초 · 보낸 적 없으면 `null` | 장중 체결이 있는데 계속 커지기만 하면 전달이 멈춘 것 — `laggingPairs` · relay 로그 `[budget-sync]` 와 대조 |
| `codeCounts` | 전달 응답 code(문자열 키) → 누적 횟수 · 대부분 `"0"` | **`"17"` 이 늘면 위치 불일치 → 즉시 재합산 1회가 돈 것**(계약 재량값). 계속 늘면 그 계좌 값을 계좌 메뉴에서 대조. `"14"` 위치 없음 · `"15"` 같은 체결 기록 세대는 그 계좌를 멈춘다(`accountsStopped`). `"16"` 저널 안 열림은 멈춤 없이 그 대상만 다음 깨움까지 쉰다 — 계속 늘면 그 서버 주문 기록기를 본다. `"8"` 은 그 서버에 계좌가 없음(다음 87 까지 대상에서 뺀다) |
| `laggingPairs` | 켜진 계좌의 (대상, 출처) 쌍 중 알려진 마지막 체결이 대상 위치보다 앞선 쌍 수 · 평소 0(체결 직후 수 초만 잠깐 1 ~ 몇) | 수 분 넘게 0 이 아니면 전달이 밀린 것 — `inFlight` · 대상 서버 연결 확인 |
| `seqRegressionSources` | 켜진 서버 중 주문 기록 seq 가 뒤로 간 적이 있는 서버 수 · 정상 0 | **`> 0` 이면 그 서버 저널 seq 역행** — 같은 epoch 에서 게이트웨이가 기록을 잃은 것. 그 서버를 가진 계좌 값을 계좌 메뉴에서 대조 |
| `epochInvalidSources` | 켜진 서버 중 주문 기록 epoch 가 형식 밖인 서버 수 · 정상 0 | **`> 0` 이면 그 서버 저널 epoch 형식 확인**(gh-trade 저널 이름표) — 그 서버 체결을 전하려던 계좌는 「relay 오류」 로 멈추고, 그 서버가 참여한 켜진 계좌의 예수금 저장은 「체결 기록 확인 전」(409 `BUDGET_SYNC_NOT_READY`)으로 거절된다 |
| `legacyServers` · `legacyServerKeys` | 켜져 있고 87 을 받은 서버 중 옛 빌드(87 에 주문 기록 식별자 칸이 없음)인 서버 수 · 키(레지스트리 순) | **동기화할 서버(첫날 KB120 · KB117 · KYOBO119 · KYOBO112)가 키 목록에 있으면 안 된다.** 올리지 않는 서버(KB121 · KYOBO127)는 켜져 붙어 있으면 남는 것이 정상이다. 옛 빌드 서버가 가진 계좌는 기준점 맞추기를 눌러도 켜지지 않고 「옛 버전」 멈춤으로 기록된다(45-04 구 서버 규칙) |
| `storeReady` | 상태 표(`dma_budget_sync_accounts`)를 읽었는가 · 정상 `true`(부팅 직후 몇 초만 `false`) | **`false` 가 이어지면 상태 표를 못 읽는 중** — 기준점을 맞춘 적 있는 계좌의 예수금 저장이 「체결 기록 확인 전」(409 `BUDGET_SYNC_NOT_READY`)으로 거절된다. 60초 넘으면 relay 로그에 error 1줄(`상태 표를 60초 넘게 못 읽음`) — Supabase 도달성부터 본다 |

> 이 블록은 503 · uptime 알림과 무관하다(D-16). 경보로 만들고 싶어져도 uptime JSONPath 에 걸지 않는다 — 계좌 하나의
> 멈춤으로 relay 전체가 내려간 것처럼 보이게 된다. 장중에 볼 것은 `accountsStopped` · `storeReady` · `legacyServerKeys` 셋이다.

---

## 터널 정지 판정 절차 — wg-probe

> **적용 상태: 장중 직접 설치 완료 (2026-09-16 09:26:08 KST · quick-260916-c9y).**
> 설치 방식은 **A안 — 신규 2자산만** `gcloud compute scp` 로 올려 `install` 한 뒤
> `systemctl enable --now wg-probe`. `google_metadata_script_runner startup`(= `startup.sh` 전체
> 재실행)은 **돌리지 않았다**(장중 금지 — 아래 §장 마감 후 재부팅 생존 반영 런북).
> 저장소 원본과 VM 배치본의 `sha256` 이 두 파일 모두 일치한다.
>
> **기동 게이트** — `systemd-analyze verify` 경고 **0건**(rc=0) · VM 의 Python **3.11.2** 에서
> `--self-check` **PASS**(P1 P2 D1 D2 D3 D4 D5 R1 R2). D1 통과는 임계값이 10.5초 단방향 정지를
> **합성 시계열에서** 실제로 잡는다는 뜻이다.
>
> **가동 실측** — `active` + `enabled` · `NRestarts=0` · `MemoryCurrent` **8,261,632B(≈7.9MB)**
> (상한 `64M`). 첫 `ev=start` 09:26:08 KST · 첫 `ev=alive` **09:27:08 KST**
> (`peers=5 wg_txdrop=371 rtt_kt=1.8/2.1/2.2 rtt_lgu=3.4/4.4/9.5 miss_kt=0 miss_lgu=0`).
>
> **판정→출력 경로 실관측 (비침습).** 09:27:42~09:28:27 KST 에 임계값을 낮춘 1회성 전경 실행
> (`WG_PROBE_STALL_SEC=1 WG_PROBE_TX_MIN_BYTES=1`, stdout 전용이라 journald 무오염)에서
> `ev=open`/`cont`/`close` **8줄**이 실제로 찍혔다. 예:
> `ev=open kind=tx_stall peer=10.20.0.3 idle=10.0 rxd=32 epchg=0 rtt_kt=1.8/2.0/2.1 …` ·
> `ev=close kind=tx_stall peer=10.20.0.5 dur=41.0`.
>
> **관측된 것은 `rx_stall` 이 아니라 `tx_stall` 이었다.** 피어의 `PersistentKeepalive` 가 `off`
> 라 유휴 피어에게는 VM 이 보낼 것이 없고, 피어가 보낸 32B 가 들어온 순간 「송신 정지 + 수신
> 진행」으로 잡힌 것이다. **같은 시간대에 기본 임계값으로 돌던 상시 유닛은 `events=0` 이었다**
> — `rxd=32` 가 512B 하한에 막힌다. 이 두 관측이 짝을 이뤄 ① 판정→출력 경로가 살아 있고
> ② **512B 하한이 유휴 피어 오탐을 실제로 막는다**는 것을 실 터널에서 함께 보인다.
>
> **무개입 증명** — `gh-radar-relay` 의 `StartedAt` 이 설치 전후 **글자 그대로 동일**
> (`2026-09-10T05:53:44.867315198Z`). `wg-quick@wg0`·`openconnect@kb`·`caddy`·`docker` 전부
> `active` 유지 · 기본 경로 `dev ens4` · wg0 `tx_drop` **371 그대로**(증가 0) · ens4 오류 0 ·
> `/healthz` **200** · `available` 545→531MB.
>
> **아직 확인되지 않은 것 (정직 기록).**
> ⓐ ~~메타데이터 반영과 재부팅 생존은 미확인이다~~ → **같은 날 장 마감 후 실증 완료** (바로 아래 블록).
> ⓑ **실제 10.5초급 사건에서의 포착은 다음 재발 때 처음 검증된다.** 오늘 증명된 것은
> 「합성 시계열에서 잡는다」와 「임계값을 낮추면 실 터널에서 발화한다」 **둘뿐이다.**
> ⓒ 기본 임계값의 저널에는 아직 `peer=` 줄이 없다(이상 0건) — **그것이 정상 상태다.**
> 공개키·PSK 의 base64 44자 패턴 검사는 **0건**으로 통과했다.

> **장 마감 후 반영 + 재부팅 실증 (2026-09-16 21:36~22:40 KST).** 장중 12시간 동안 `NRestarts=0` ·
> 이상 줄 **0건**(`ev=alive` 730줄)을 확인한 뒤 진행했다. 사전 점검: KRX·NXT 모두 종료 ·
> `apt-get update` 후 startup.sh 설치 목록의 업그레이드 대상 **0** · `daemon.json` 기대값 일치(docker 재시작 없음) ·
> 메타데이터 startup-script 와 저장소의 차이는 §9 **한 덩어리뿐** · `setup-relay-iam.sh --dry-run` 변경은 IAM 재바인딩(멱등)과 메타데이터뿐.
>
> ① `setup-relay-iam.sh` — 메타데이터 3키 sha 저장소 일치(`startup-script 734772…` · `wg-probe cd050e…` · `wg-probe-service 4ccbbf…`).
> ② `google_metadata_script_runner startup` rc=0 — **서비스 재기동 0건**(모든 `ActiveEnterTimestamp`·relay `StartedAt` 불변) ·
> 생성물 sha 는 아래 2개를 빼고 전부 불변 · 180초 뒤 route-guard 「기본 경로 정상(ens4) — 조치 없음」 · `/healthz` 200.
> ③ **재부팅 22:34 KST** — 재시작 정책 `always`·자동 기동 유닛 7개 enabled·`/etc/kbvpn.env` 존재를 조건으로 걸고 예약했다.
> **61초 만에** 새 boot_id 로 `/healthz` `vpn:true·dma:true`. `wg-probe` 가 **부팅 중 systemd 로 자동 기동**(`NRestarts=0`,
> 첫 `ev=alive` 정상)했고 startup.sh §9 는 「이미 기동 중」으로 건드리지 않았다. `system: running` · 실패 유닛 0 ·
> openconnect 재접속(세션 창 **2026-09-30 13:34:57 UTC** 로 갱신) · relay 자동 재시작(`RestartCount=0`, 웹 세션 재접속) ·
> 재부팅 전 접속해 있던 WireGuard 피어 2개(`10.20.0.2`·`.4`) 재핸드셰이크 · 기본 경로 `dev ens4` · route-guard 「조치 없음」.
>
> **재부팅으로 `/proc/net/dev` 카운터가 리셋됐다 — wg0 `tx_drop` 기준선은 이제 371 이 아니라 0 이다.**
>
> **재적용이 잠복 결함을 하나 드러냈다 (quick-260915-doz).** 재작성된 `wg0.conf`·`wgfwd.nft` 의 sha 가 적용 전과 달랐다.
> 저장소 커밋별 생성물 해시를 재구성해 보니 적용 전 디스크 파일은 **9/9 muo·9/11 dps 생성물**이었고, 커널에는 9/15 doz 의
> alex-mac 전용 121 규칙이 이미 살아 있었다 — **규칙이 커널에만 들어가고 파일은 갱신되지 않았던 것**이다. 그 상태로 재부팅됐다면
> wg0 가 옛 파일로 올라와 **121 접근이 조용히 사라졌을 것**이다(startup.sh 는 이미 기동한 wg0 를 재기동하지 않는다).
> 새 파일은 `nft -c` 통과 · 규칙 줄이 커널과 일치(`{9100, 22}`↔`{22, 9100}` 표기 차이뿐) · PostUp 3규칙이 `DOCKER-USER` 와 일치함을
> 확인한 뒤 재부팅했고, **재부팅 후 nft·`DOCKER-USER` 양쪽에 121 규칙이 살아 있다.**

> **`hs_stale` 기준 보정 (2026-09-17 11:39 KST 장중 반영 · quick-260917-g45).** 재부팅 뒤 휴면 피어 `10.20.0.2` 에서
> 오탐 4건이 떴다 — `hs_age=180` 에 열려 60초 안에 닫힌 49·5·8초(만료 **전** 이동의 잔상)와 20분 휴면 뒤 깨어날 때의
> 1초짜리(`hs_age=1213`). 새 정의와 근거는 `wg-probe.py` 헤더 §임계값 표 hs_stale 행이 정본이다(요지: 앵커 = 만료 **뒤** 첫 이동,
> 3초 유예, `close dur` = 새 키를 기다린 시간, `open` 줄에 `wait=` 추가). self-check 에 **D6** 신설 — 옛 규칙과 유예 0초로
> 돌리면 D6 이 실패함을 확인했다(테스트가 실제로 문다). 반영은 startup.sh 재적용 없이 **파일 설치 + `systemctl restart wg-probe`**
> 뿐이고(읽기 전용 측정기라 데이터패스 무관), 메타데이터 `wg-probe` 키만 갱신해 재부팅 때도 새 버전이 배치된다.
> VM Python 3.11.2 `--self-check` PASS · 저장소·VM·메타데이터 sha `68a066…` 일치 · `ev=start … hs_grace_sec=3.0` · 첫 `ev=alive` 정상.
> **재기동으로 `MemoryCurrent` 추이 관찰이 리셋됐다** (13시간 가동분 기록 없음, 재기동 직후 ≈8.2MB).

**왜 있는가.** 2026-09-16 **08:02:01~08:02:12 KST**(= UTC 2026-09-15 23:02) 약 **10.5초** 동안
wg0 를 통해 게이트웨이에 붙어 있던 클라이언트 2대가 동시에 양방향으로 멈췄다. 한쪽은 게이트웨이가
송신 시간초과(500ms)로 절단했고, 다른 쪽은 TCP 는 살아남았지만 데이터가 11초 뒤 몰려서 도착했다.
그 사이 나간 신규 매도 주문과 취소 요청이 서버에 도달하지 않았다 — **실계좌다.**

**VM 은 결백이 입증됐다.** 같은 순간 relay 컨테이너가 tun0 로 계좌 델타 8건을
08:02:00.729~08:02:01.027 에 밀리초 단위로 정상 수신했다. **relay 는 wg0 를 타지 않는다** —
즉 VM 도 openconnect 세션도 살아 있었다. 라이브 마이그레이션 없음 · 서비스 이벤트 0건 ·
CPU 4%→10% · 방화벽 드롭 평탄 · conntrack 45/8192 · 시계 동기 정상 · 커널 메시지 없음.

**남은 후보는 VM↔클라이언트 인터넷 구간**(wg0 데이터패스 또는 GCP 서울↔국내 ISP 경로)인데,
**당시 그 구간의 연속 측정값이 없어 더 좁히지 못했다.** `wg-probe` 는 그 공백을 메우려고 있다 —
사건을 예방하지도 고치지도 않는다. 다음 발생 때 초 단위로 귀속하는 것이 전부다.

재발 이력(게이트웨이의 `송신 실패/상한(500ms) 초과` 기준): 9/8 1건 · 9/14 8건 · 9/15 4건 ·
9/16 1건. **전부 장중 시세 폭주 구간이다.**

### 임계값

> **임계값 표의 정본은 `infra/relay/wg-probe.py` 헤더 주석 §임계값 표 다.**
> 여기에 옮겨 적지 마라 — 표가 둘이 되면 갈라진다 (CLAUDE.md §Conventions).

```bash
sed -n '1,120p' infra/relay/wg-probe.py        # 저장소에서
sudo sed -n '1,120p' /usr/local/sbin/wg-probe  # VM 에서
```

기동 시 남는 `ev=start` 줄에 **그때 유효했던 임계값 전부**가 실려 있다 — 사후에 로그만 보고도
어떤 기준으로 판정됐는지 복원할 수 있다.

임계값을 고치는 사람은 `wg-probe.py --self-check` 를 함께 통과시켜야 한다. 그 안의 단언 **D1 이
「이번 10.5초 단방향 정지를 잡는가」**이고, 못 잡으면 self-check 가 실패한다 — 임계값이 이 절의
목적을 배반하지 못하게 막는 기계 게이트다.

### 조회

**VM 시계는 UTC 다. KST = UTC+9** — 08:02 KST 는 저널에서 **전날 23:02** 다.

```bash
journalctl -t wg-probe --since '2026-09-15 23:01' --until '2026-09-15 23:04' --no-pager
journalctl -t wg-probe --since '-24h' --no-pager | grep -v ' ev=alive '   # 이상 줄만
journalctl -t wg-probe -f                                                # 실시간
```

### 3자 대조 — 다음에 멈추면 셋을 같은 시각 창으로 나란히 놓는다

| # | 무엇 | 시계 | 명령 | 역할 |
|---|------|------|------|------|
| ① | relay 컨테이너 로그 | VM (**UTC**) | `sudo docker logs --since <t> --until <t> gh-radar-relay` | **대조군.** relay 는 tun0 만 탄다 — 여기가 정상이면 VM·openconnect 는 살아 있었다 |
| ② | wg-probe | VM (**UTC**) | `journalctl -t wg-probe --since <t> --until <t>` | 피어별·방향별 끊김 시각 + **같은 순간의** 국내 기준점 왕복시간 |
| ③ | KB 서버 기록 | KB 서버 | (KB 측 `송신 실패/상한(500ms) 초과`) | 게이트웨이가 본 절단 시각 |
| ④ | gh-trade 클라 로그 | 클라 PC — **서버보다 ≈2.3초 느림** | (클라이언트 측) | 창별 구독·재접속 시각. 사용자가 실제로 겪은 증상 |

> ⚠️ **시차를 먼저 맞추고 대조한다.** ①② 는 같은 VM 시계(UTC)라 서로는 정확하지만, ③④ 는 다른
> 시계다. 특히 **gh-trade 클라 시계는 서버보다 약 2.3초 느리다**(2026-09-16 gh-trade 세션 실측).
> **2.3초는 이번 10.5초 사건의 1/4 이라 보정하지 않으면 「누가 먼저 멈췄나」가 뒤집힌다.**
>
> 이 값은 **이 저장소가 검증한 것이 아니라 인계받은 관측이다.** 대조할 때마다 그 시점의 실제
> 시차를 다시 확인할 것 — 클라 PC 시계는 표류한다.
>
> 클라 쪽 서명 참고(같은 인계): 사건 당시 `SubscribeQuoteReq 송신 … NXT 해제` 는 있는데 뒤따를
> `NXT 구독` 줄이 없고, `08:02:08.896 연결 끊김(연결 유실)` → `08:02:10 재접속 구독 복원 N건`
> 순서였다. 그 창의 시세가 **영구 정지**한 것은 클라이언트 측 구독 복원 결함이었고 —
> wg-probe 가 재는 터널 정지와는 **별개의 2차 피해**다. 섞어서 판정하지 말 것.
> 이 결함은 **2026-09-16 10:22 KST 배포 완료**(gh-trade `dd6a9ce` · 발행본 `64a1240`)로 닫혔다.

### 판정

| ① relay | ② wg-probe | ② 왕복시간 | 귀속 |
|---|---|---|---|
| 정상 | 이상 0건 | 정상 | 클라이언트 라스트마일 또는 KB 서버측 — **VM 구간 무혐의** |
| 정상 | 전 피어 동시 `rx_stall` | 정상 | **VM 의 wg0 데이터패스** (드롭·큐). `wg_txdrop` 동반 여부를 본다 |
| 정상 | 전 피어 동시 `rx_stall` | 양 기준점 동시 열화 | **GCP 서울↔국내 ISP 경로** |
| 정상 | 한 피어만 `rx_stall` | 정상 | **그 클라이언트 회선** — `peer=` 의 `10.20.0.N` 으로 특정한다 |
| 끊김 | — | — | VM 또는 openconnect 전체 — **이번 사건은 여기가 아니었다** |
| — | `ev=alive` 줄 자체가 없음 | — | **수집기가 죽었다.** `systemctl status wg-probe` 부터 |

> **★ 2026-09-16 10:22 KST 부터 「제보」의 의미가 바뀌었다 (gh-trade 클라 수정 배포).**
> 클라 창이 더 이상 영구 정지로 굳지 않는다 — 조회 3종에 **3초 시한**이 붙어 1회 재요청하고,
> 그래도 응답이 없으면 상태바에 **주황 문구**를 띄운다. 그래서 판정 입력이 이렇게 달라진다:
>
> - **「사용자가 시세 멈췄다고 한다」는 더 이상 터널 정지의 신호가 아니다.** 창이 스스로
>   복구하므로 사용자 체감이 짧아진다. 그만큼 **wg-probe 로그가 사실상 유일한 증거**가 된다 —
>   제보가 없다고 해서 터널이 멀쩡했다고 결론내지 말 것.
> - 반대로 **주황 문구가 뜬 채 오래 남아 있으면** 재요청마저 실패했다는 뜻이라 **터널 쪽 강한
>   신호**다. 그 문구가 뜬 시각을 wg-probe 에피소드와 맞춰 본다(시차 보정은 위 ④ 행 참조).
>
> 배포 전(2026-09-16 10:22 이전) 사건을 되짚을 때는 이 문단을 적용하지 말 것 — 그때는 창이
> 실제로 굳었고, 「제보」가 여전히 유효한 신호였다.

> 로그에 공개키·PSK·피어 엔드포인트 주소/포트는 **없다.** 식별자는 AllowedIPs 에서 뽑은
> `10.20.0.N` 하나다(§검증 명령의 공개키 비기록 규율). 엔드포인트는 **바뀐 횟수**(`epchg=`)만 센다 —
> NAT 재바인딩은 진단 가치가 있지만 주소는 사생활이다. 왕복시간 기준점도 국내 ISP 공개 DNS 2곳이며
> **클라이언트 공인 IP 를 찌르지 않는다.**

> **국내 방향 단절은 netcut 이 따로 잰다.** 위 §판정 표에서 「**GCP 서울↔국내 ISP 경로**」
> 귀속이 의심되면 — 즉 전 피어 동시 `rx_stall` 에 양 기준점 왕복시간이 함께 열화됐다면 —
> 같은 시각 창의 netcut 로그를 나란히 놓고 본다. 무엇을 어떻게 읽는지는
> §외부 경로 단절 판정 — netcut 의 §조회·분석법 이다. netcut 은 WireGuard 를 타지 않는
> 경로(국내 ISP·`tun0`·Google 망·호스트 내부)를 재므로 이 절의 측정과 겹치지 않는다.
>
> 그 귀속이 **독립 측정으로 확인된 첫 사례**가 2026-09-17~18 「61분 주기 국내 방향 단절」이다.

### 장 마감 후 재부팅 생존 반영 런북

최초 설치(2026-09-16)는 **장중이라 신규 2자산만 VM 에 직접 얹었다.** 그 상태는 **재부팅에서
살아남지 못한다** — 메타데이터에 자산이 실려야 `startup.sh` §9 가 매 부팅 배치한다.
아래를 **장 마감(15:30 KST) 이후에** 한 번 돌려 완성한다.

> **2026-09-16 22:40 KST 완료** — 재부팅 실증까지 끝났다(§적용 상태 블록). 다음에 VM 자산을 바꿀 때도 같은 3단계를 따르되,
> **재부팅 전에 생성물 파일과 커널 규칙을 대조할 것** — 커널에만 손으로 넣은 규칙은 재부팅에 사라진다(doz 잠복 결함):
>
> ```bash
> sudo nft -c -f /etc/wireguard/wgfwd.nft                                   # 파일 문법 (적용하지 않는다)
> diff <(sudo grep -E '^\s*(iifname|oifname|type)' /etc/wireguard/wgfwd.nft | sed -E 's/^\s+//') \
>      <(sudo nft list table inet wgfwd | grep -E '^\s*(iifname|oifname|type)' | sed -E 's/^\s+//')
> ```
>
> 집합 원소 순서(`{ 9100, 22 }` ↔ `{ 22, 9100 }`)는 nft 가 정규화한 차이라 무시해도 된다.

```bash
# ① 메타데이터 갱신 (wg-probe 자산 2종 반영)
GCP_PROJECT_ID=gh-radar bash scripts/setup-relay-iam.sh

# ② startup.sh 전체 재적용 — 장 마감 후에만
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo google_metadata_script_runner startup'

# ③ 확인 (읽기만)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='systemctl is-enabled wg-probe; systemctl is-active wg-probe; journalctl -t wg-probe -n 5 --no-pager'
```

**② 가 장중 금지인 이유** — 재적용은 `startup.sh` 를 처음부터 끝까지 다시 돌린다:

1. §2 `apt-get update` + 패키지 8종 설치 — 공유코어 VM(현재 e2-small)에서 CPU·네트워크 I/O
2. §3 `/etc/docker/daemon.json` 이 다르면 `systemctl restart docker` → **relay 컨테이너 재시작 = 호가·주문 경로 끊김**
3. §4 `Caddyfile` 재배치
4. §7 180초 뒤 `kbvpn-route-guard` 1회 발화 — 기본 경로가 `tun*` 면 **openconnect 를 정지시킨다**
5. §8 `wgfwd.nft`·`wg0.conf` 재작성
6. §10 Ops Agent — 미설치면 apt 저장소 추가·설치(첫 회만), 설정이 바뀌었으면 에이전트 재기동(relay 컨테이너 무관)

①·③ 은 장중에도 안전하다(① 은 메타데이터만 바꾸고 VM 을 건드리지 않으며, ③ 은 읽기뿐이다).
**막는 것은 ② 하나다.**

> 직접 설치분과 메타데이터 배치분은 **같은 파일**이다 — 오늘 올린 것도 저장소 원본을 그대로
> `gcloud compute scp` 한 것이고, `startup.sh` §9 가 배치하는 것도 같은 `infra/relay/wg-probe.py` 다.

---

## 외부 경로 단절 판정 — netcut

> **왜 있는가.** VM 밖으로 나가는 경로가 끊겼을 때 **어느 층에서 끊겼는지**를 가르는 5축 동시
> 측정기다. §터널 정지 판정 절차 — wg-probe 와 짝을 이루되 서로 다른 것을 본다 — wg-probe 가
> **wg0 터널**을 재는 반면 netcut 은 **터널을 타지 않는 경로**(국내 ISP·`tun0`·Google 망·호스트
> 내부)를 잰다. 그래서 「wg0 가 문제인가, 그 바깥이 문제인가」를 두 측정기가 서로 독립으로 답한다.
> **읽기와 핑만 한다** — 데이터패스를 건드리지 않고, 아무것도 예방하거나 고치지 않는다.

> **현재 상태: 비활성 (2026-09-22 15:41 KST~).** `systemctl disable --now netcut-daily.timer` 로 타이머를 끄고
> 그날 진행 중이던 측정을 중지했다(`reset-failed` 후 실패 유닛 0). 스크립트·유닛 파일은 VM 에 그대로 있다.
>
> - **왜 껐나.** 9/18 17:11 이후 4일간 재발이 없었고, 재발 **감지**는 상시 가동 중인 wg-probe 가 한다
>   (9/17~18 사건도 다피어 동시 `rx_stall` + KT·LG U+ `rtt_loss` 로 전부 잡혔다). netcut 의 몫은 「어느 층인가」를
>   가르는 것인데 그 판정은 아래 §사건 기록 으로 끝났다.
> - **부하 실측 (9/22 08:00~15:40).** CPU 평균 ≈0.024코어 — e2-micro 보장 0.25코어의 ≈10%, wg-probe 의 ≈10배
>   (초마다 프로세스를 새로 띄우는 구조 탓). 메모리 11MB · 디스크 하루 ≈17MB.
> - **다시 켤 조건.** wg-probe 에 **여러 피어의 `rx_stall` 과 KT·LG U+ `rtt_loss` 가 같은 초에** 뜨면 켠다:
>   `sudo systemctl enable --now netcut-daily.timer` (다음 평일 08:00 부터 돈다 — 당장 필요하면 아래 §어떻게 도는가 의
>   스크립트를 직접 실행).
> - **증거 폴더는 남아 있다** — `/var/tmp/netcut-260917-*` · `-260918-am` · `-260921` · `-260922`.
>   **14일 자동 삭제는 타이머 기동 때(`ExecStartPre`)만 돌기 때문에 비활성 동안에는 지워지지 않는다.**

### 무엇을 재는가 — 5축

| # | 축 | 대상 | 로그 파일 |
|---|-----|------|-----------|
| ① | 호스트 내부 | GCP 메타데이터 서버 `169.254.169.254` — **ICMP 가 아니라 HTTP** | `http-metadata.log` |
| ② | Google 망 | `8.8.8.8` ICMP | `ping-google.log` |
| ③ | 국내 ISP | KT `168.126.63.1` · LG U+ `164.124.101.2` ICMP | `ping-kt.log` · `ping-lgu.log` |
| ④ | KB 게이트웨이 | openconnect `tun0` 경유 ICMP | `ping-kb.log` |
| ⑤ | VM 자신 | 초당 `ens4` rx/tx 패킷 카운터 · CPU steal | `counters.log` |

전부 **1초 주기**다. ① 이 HTTP 인 이유는 **메타데이터 서버가 긴 연속 ICMP 핑을 막기 때문**이고,
그래서 같은 주기를 `curl` 의 `%{http_code} %{time_total}` 로 대신 잰다.

**netcut 은 판정하지 않는다.** wg-probe 와 달리 **임계값도 에피소드 판정(`ev=open`/`close`)도 없고
raw 로그만 남긴다.** 판정은 사람이 아래 §조회·분석법 으로 사후에 한다. 그래서 아래 사건 기록에
나오는 「3초」는 스크립트에 박힌 임계값이 **아니라** 그 사후 분석에 쓴 기준이다.

### 어떻게 도는가

`netcut-daily.timer` → `netcut-daily.service` → `/usr/local/sbin/netcut-daily` → `/usr/local/sbin/netcut-probe-260917`

| 단계 | 설정 | 뜻 |
|------|------|-----|
| `netcut-daily.timer` | `OnCalendar=Mon-Fri 08:00 Asia/Seoul` · `AccuracySec=1s` · `Persistent=false` | 평일 아침 정시 1회 기동. **놓친 회차를 나중에 몰아 돌리지 않는다** |
| `netcut-daily.service` | `Type=oneshot` · `TimeoutStartSec=13h` · `Nice=10` | 12시간 측정이 타임아웃에 잘리지 않도록 13시간 상한. 우선순위는 낮춘다 |
| `ExecStartPre` | `find /var/tmp -maxdepth 1 -name "netcut-*" -type d -mtime +14 -exec rm -rf {} +` | **보존 14일.** 기동 때마다 오래된 측정 디렉터리를 지운다 |
| `netcut-daily` | `netcut-probe-260917 /var/tmp/netcut-<YYMMDD> 43200` | 43,200초 = 12시간 → 08:00~20:00 KST. 디렉터리 이름의 날짜는 **KST** 다 |

수동 1회 실행은 `sudo systemctl start netcut-daily.service` 다.
⚠️ **그날치가 이미 돌고 있으면 중복 측정이 된다** — 같은 디렉터리에 두 벌의 핑이 겹쳐 쓰여 로그가
섞이고, 그 로그로는 끊긴 구간을 가를 수 없다. 먼저 `systemctl is-active netcut-daily.service` 로 확인할 것.

### 조회·분석법

**로그 5종의 시각 표기가 서로 다르다. 이것을 먼저 알고 읽어야 한다.**

| 로그 | 시각 표기 | 비고 |
|------|-----------|------|
| `ping-*.log` 4종 | `[<epoch>.<밀리초>]` — `ping -D` 의 대괄호 epoch | 초 단위 실수. **날짜가 그 안에 있다** |
| `http-metadata.log` · `counters.log` | `HH:MM:SS.mmm` 뿐 | **날짜는 디렉터리 이름에 있다** (`netcut-<YYMMDD>`, KST) |

시계 규약(VM 은 UTC · KST = UTC+9)은 §터널 정지 판정 절차 — wg-probe 의 §조회 가 정본이다 —
여기 다시 적지 않는다.

```bash
D=/var/tmp/netcut-260918-am    # 볼 디렉터리. 목록은 ls -d /var/tmp/netcut-*

# ① 끊긴 구간 — 응답 줄 사이 간격이 3초를 넘는 지점 (4개 ping 로그 전부)
for f in ping-kt ping-lgu ping-google ping-kb; do
  echo "== $f"
  awk -F'[][]' '/bytes from/{t=$2+0; if(p>0 && t-p>3) printf "  %.3f  gap %.1fs\n", p, t-p; p=t}' "$D/$f.log"
done

# ② 대조군 무응답 — 이 둘이 0 이면 Google 망과 호스트 내부는 그 순간 정상이었다
grep -c 'no answer yet' "$D/ping-google.log"
awk '{print $2}' "$D/http-metadata.log" | grep -vc '^200$'

# ③ 회복 직후 밀린 응답 — time= 상위 10건 (ms)
grep -o 'time=[0-9.]*' "$D/ping-kt.log" | cut -d= -f2 | sort -gr | head -10

# ④ 해당 창 전후의 NIC·steal — 패킷이 NIC 를 나갔는지, VM 이 멈췄는지 (UTC 시:분으로 좁힌다)
grep -B3 -A3 '^05:09:' "$D/counters.log"

# ⑤ epoch → 사람 시각 (VM 은 Debian 이라 date -d 가 있다)
date -d @1758085743                       # UTC
TZ=Asia/Seoul date -d @1758085743         # KST
```

① 의 출력 `101.000  gap 9.0s` 는 「epoch 101.000 에 마지막 응답이 있었고 다음 응답까지 9.0초가
비었다」는 뜻이다. **② 가 0 인데 ① 에 구간이 잡히는 것** — 그것이 아래 사건의 서명이다.

### 2026-09-17~18 「61분 주기 국내 방향 단절」

> **판정: GCP 서울 리전 ↔ 국내 ISP(KT·LG U+) 피어링/전달 구간.**
>
> **근거: 매 회차 같은 순간 Google `8.8.8.8` 과 GCP 메타데이터 서버(HTTP)가 무응답 0 이었다.**
> Google 망 내부와 호스트 내부가 멀쩡한 채 **국내 방향만** 끊겼으므로 끊긴 곳은 그 둘 사이다.
> 9/18 측정분만 해도 `8.8.8.8` 은 **17,976회 중 무응답 0** 이다.

**회차.** 첫 회차 2026-09-17 14:08:03 KST · 이후 **61분 간격**(관측 오차 −1초~+4초)으로 반복했다.

| 날짜 | 회차 (KST) |
|------|------------|
| 9/17 | 14:08 · 15:09 · 16:10 · 17:11 · 18:12 · 19:13 |
| 9/18 | 10:04 · 11:05 · 12:06 · 14:08 · 15:09 · 17:11 |

9/17 20:14 · 9/18 13:07 · 9/18 16:10 회차는 **감지 기준(3초) 미달 또는 미발생**이다.

**증상.** 회차별 길이 **2~15초**. 끊기는 대상이 회차마다 바뀌었다 — KT 단독 / LG U+ 단독 / 둘 다.
회복 직후 밀린 응답이 한꺼번에 도착했고 최대값은 **7,146ms(KT)** · **6,147ms(KB)** 다.

**동반 현상.** relay↔KB(DMA) 세션이 **3회 `ECONNRESET`** 되고 1~2초 만에 재접속했다
(9/17 15:09 · 16:10 회차 · 9/18 은 0회). 나머지 회차는 세션이 유지됐다.
WireGuard 피어는 회차당 **2~3대가 동시에 `rx_stall`** 로 잡혔다(wg-probe 기록).

**wg0·WireGuard 무혐의.** WireGuard 를 **타지 않는** 경로 — KT·LG U+ 로의 ICMP, openconnect
`tun0` 경유 KB 핑, relay 의 DMA TCP 세션 — 도 **같은 초에 함께** 끊겼다. 피어의 `rx_stall` 은
원인이 아니라 같은 상위 구간 장애의 그림자다.

**VM 무혐의.** ens4 rx/tx err·drop **0** · wg0 drop **0** · CPU steal 변화 없음 · 커널 메시지 **0** ·
openconnect 재접속 **0회** · GCE 라이브 마이그레이션·호스트 이벤트 로그 **0건** · 메타데이터 서버 응답 정상.

**호스트 원인 배제 (실험).** 2026-09-17 21:57 KST 에 **stop → start** 를 했다 — 물리 호스트 이동을
노린 정지 후 시작이며 **재부팅이 아니다.** 외부 접속 불가 약 3분 · 부팅 ID 변경 ·
**MAC·내부 IP·외부 IP 모두 불변.** 그럼에도 9/18 에 같은 61분 주기로 재발했고 **분·초 위치까지
유지**됐다 → 호스트/VM 원인 배제.

**소멸.** 9/18 17:11 회차가 마지막이다. 9/19 는 개별 피어 1건(주기성 없음 · 국내 핑 정상) ·
9/20 **0건**. 왜 멎었는지는 재지 못했다 — 상위 구간은 이쪽에서 관측할 수 없다.

**증거 위치 (VM)**

| 경로 | 무엇 |
|------|------|
| `/var/tmp/netcut-260917-1711` · `-1812` · `-1913` · `-2014` | 9/17 회차별 12분 측정 |
| `/var/tmp/netcut-260918-am` | 9/18 08:00~13:00 연속 |
| `/var/tmp/netcut-<YYMMDD>` | 이후 평일 08:00~20:00 자동 (보존 14일) |

### 운영 한계

**ⓐ VM 재생성 시 사라진다.** `netcut-daily.timer` 는 `systemctl enable` 되어 **재부팅은 생존**하지만
인스턴스 메타데이터 startup-script(§9)에는 **미등록**이다 — `setup-relay-iam.sh` 에 이 자산의
메타데이터 키가 없다. **wg-probe 와 다른 점이 정확히 이것이다**: wg-probe 는 메타데이터에 실려 있어
VM 이 재생성돼도 `startup.sh` 가 다시 배치하지만, netcut 4종은 그렇지 않다. §파일 맵 의 **예외 4** 를 보라.

**ⓑ 되돌리는 배치 절차.** VM 이 재생성됐거나 자산이 사라졌으면 저장소 원본을 다시 올린다.

```bash
# ① 올린다 (저장소 루트에서)
gcloud compute scp \
  infra/relay/netcut-probe.sh infra/relay/netcut-daily.sh \
  infra/relay/netcut-daily.service infra/relay/netcut-daily.timer \
  radar-gw:/tmp/ --tunnel-through-iap --zone=asia-northeast3-a

# ② 설치하고 기동한다
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a --command='
  sudo install -m 0700 /tmp/netcut-probe.sh      /usr/local/sbin/netcut-probe-260917 &&
  sudo install -m 0700 /tmp/netcut-daily.sh      /usr/local/sbin/netcut-daily &&
  sudo install -m 0644 /tmp/netcut-daily.service /etc/systemd/system/netcut-daily.service &&
  sudo install -m 0644 /tmp/netcut-daily.timer   /etc/systemd/system/netcut-daily.timer &&
  sudo systemctl daemon-reload &&
  sudo systemctl enable --now netcut-daily.timer'

# ③ 확인 (읽기만)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a --command='
  systemctl is-enabled netcut-daily.timer; systemctl list-timers "netcut-*" --all --no-pager;
  sha256sum /usr/local/sbin/netcut-probe-260917 /usr/local/sbin/netcut-daily'
```

이 절차는 `startup.sh` 전체 재적용(**장중 금지** — §장 마감 후 재부팅 생존 반영 런북)을 **요구하지
않는다.** 측정기가 읽기·핑 전용이라 데이터패스를 건드리지 않기 때문이다. ③ 의 `sha256sum` 은
저장소 `shasum -a 256 infra/relay/netcut-*` 와 대조하는 용도다.

**ⓒ VM 실측 권한을 확인하지 않았다 — 위 배치 명령의 모드(0700/0700/0644/0644)가 정본이다.**
현재 VM 에 놓인 파일의 실제 권한을 읽어 대조한 적이 없다. 다음 VM 접속 때
`stat -c '%a %n' /usr/local/sbin/netcut-* /etc/systemd/system/netcut-daily.*` 로 확인할 것.

**ⓓ §메모리 예산 표에 netcut 행을 두지 않았다 — RSS 실측이 없기 때문이다.** 다음 VM 접속 때
`systemctl show netcut-daily.service -p MemoryCurrent` 로 재어 채울 것. (측정 중에만 존재하는
`oneshot` 이라 wg-probe 처럼 상시 RSS 로 잡히지 않는다는 점도 함께 기록할 것.)

**ⓔ 네트워크 등급은 비용 관점의 별건이다.** 현재 **Premium** 이고, 서울→한국 인터넷 송신은
**$0.19/GiB**(월 1TiB 까지) · Standard 는 월 **200GiB 무료 후 $0.085/GiB** 다.
**단절 회피 효과는 미검증이다** — 이 사건이 Standard 에서 일어나지 않았으리라는 근거는 없고,
등급 전환을 이 사건의 대책으로 제시하지 않는다. 전환하려면 **외부 IP 재발급**이 필요하며
(MAC·내부 IP 는 불변) 그것은 DNS·방화벽·허용 목록에 파급된다.

---

## 적용 런북 — WireGuard 최초 반영

> **실행 주체는 사용자 확인 후 오케스트레이터다.** 순서를 지킨다 — ① 을 건너뛰면 ② 이후의
> 배포·스모크가 방화벽 불일치로 막힌다.

```bash
# ① 방화벽 4번째 규칙 (deploy-relay.sh 게이트가 이 규칙을 기대하므로 반드시 먼저)
GCP_PROJECT_ID=gh-radar bash scripts/setup-relay-iam.sh

# ② 메타데이터 갱신은 ① 이 함께 수행한다. VM 재적용:
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo google_metadata_script_runner startup'

# ③ 확인 (읽기만)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='systemctl is-active wg-quick@wg0; sudo wg show wg0 public-key; sudo nft list table inet wgfwd; ip route show default'

# ④ 피어 등록 (사용자 공개키를 받은 뒤)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo /usr/local/sbin/wg-peer-add <이름> <공개키> 10.20.0.<N>'
```

- ③ 에서 `ip route show default` 가 **`dev ens4` 가 아니면 즉시 중단**하고 §VPN 조작 의
  복구 절차(라우팅 안전장치 · 직렬 콘솔)로 간다. 기본 경로를 잃으면 IAP SSH 도 막힌다.
- ③ 의 `sudo wg show wg0 public-key` 출력은 **클라이언트 프로필에 넣을 값**이다.
  사용자에게 직접 전달하고 문서·로그에는 남기지 않는다.
- ② 를 돌릴 때 `wg0` 이 **이미 떠 있었다면** `startup.sh` 는 재기동하지 않는다(끊김 방지).
  설정 재작성분을 반영하려면 `sudo systemctl restart wg-quick@wg0` 를 따로 실행한다.

---

## Secret 4종 값 주입

`setup-relay-iam.sh` 는 **빈 Secret 만 만든다.** 값은 사람이 넣는다.
값을 대화 로그·커밋·문서에 남기지 않는다.

```bash
# 애플리케이션이 쓰는 두 키는 로컬에서 생성해 바로 주입한다 (화면에 출력하지 않는다)
openssl rand -base64 32 | tr -d '\n' | gcloud secrets versions add gh-radar-dma-cred-key      --data-file=-
openssl rand -base64 32 | tr -d '\n' | gcloud secrets versions add gh-radar-relay-order-secret --data-file=-

# KB VPN 접속 비밀 값은 사용자가 직접 입력한다 (Claude 가 값을 묻지 않는다)
gcloud secrets versions add gh-radar-kb-vpn-password --data-file=-
```

### 관찰자 비밀 (`gh-radar-dma-observer-secret` ↔ 게이트웨이 `config/observer.toml`)

Phase 19 D-10. relay 관찰자 기록 연결이 게이트웨이에 로그인할 때 쓰는 공유 비밀이다. **두 곳에 같은 값**이 있어야
한다 — Secret Manager `gh-radar-dma-observer-secret`(relay env `DMA_OBSERVER_SECRET` 의 유일한 원천)과 gh-trade
게이트웨이 120 의 `config/observer.toml`(`[observer]` 표 `secret` 키 · chmod 600 · git 미추적 · users.toml 처럼
수동 배치 — `deploy-config.sh` 는 `server.toml` 만 옮긴다). 파일 경로·키 이름의 정본은 gh-trade Phase 23 이다.

절차는 「**한 번 생성 → 로컬 0600 임시 파일 하나에만 둔다 → 그 파일에서 두 목적지로 보낸다 → 해시로 대조 → 파일 삭제**」다.
값은 어느 단계에서도 터미널·셸 히스토리·명령줄 인자·대화에 나오지 않는다.

1. `umask 077` 로 로컬 임시 파일을 만들고 `openssl rand -hex 32` 출력을 **파이프로 그 파일에만** 쓴다(hex 라 TOML 따옴표와
   부딪히지 않는다).
2. Secret Manager 새 버전: `gcloud secrets versions add gh-radar-dma-observer-secret --data-file=<임시 파일>`.
3. 게이트웨이 파일: 임시 파일 내용을 `[observer]` / `secret = "…"` 두 줄로 감싸 **표준입력으로** 게이트웨이 SSH 에 흘리고,
   원격에서 `umask 077; cat > …/config/observer.toml && chmod 600 …` 로 받는다(gh-trade `deploy.sh` 가 쓰는 호스트
   별칭 그대로 — 주소를 문서에 적지 않는다). 값이 원격 명령줄에 들어가지 않게 반드시 stdin 으로 넘긴다.
4. 대조는 **값이 아니라 해시 앞 12자**로 한다 — 로컬 `shasum -a 256 <임시 파일>`, Secret Manager
   `gcloud secrets versions access latest --secret=gh-radar-dma-observer-secret | shasum -a 256`, 게이트웨이는 원격에서
   따옴표 안 값만 뽑아 `sha256sum`. 셋이 같아야 한다.
5. 임시 파일을 지운다.

```bash
# 골격 — <gw> 는 gh-trade 배포 호스트 별칭, <dir> 는 게이트웨이 설치 디렉터리(gh-trade 정본). 값은 출력되지 않는다.
umask 077; T="$(mktemp)"; openssl rand -hex 32 | tr -d '\n' > "$T"
gcloud secrets versions add gh-radar-dma-observer-secret --data-file="$T"
{ printf '[observer]\nsecret = "'; cat "$T"; printf '"\n'; } \
  | ssh <gw> 'umask 077; cat > <dir>/config/observer.toml && chmod 600 <dir>/config/observer.toml'
shasum -a 256 "$T" | cut -c1-12
gcloud secrets versions access latest --secret=gh-radar-dma-observer-secret | shasum -a 256 | cut -c1-12
ssh <gw> "sed -n 's/^secret *= *\"\(.*\)\"\$/\1/p' <dir>/config/observer.toml | tr -d '\n' | sha256sum | cut -c1-12"
rm -f "$T"
```

**Phase 29 — 비밀은 서버별이 아니라 증권사별이다.** 레지스트리(`dma_servers`)에는 비밀이 없다(RESEARCH Pitfall 11). relay 는
증권사 → env 고정 매핑으로 고른다 — KB 서버 전부(KB120 · KB121 …)의 관찰자(role 0) · 시세(role 1) · admin(role 2) 연결은
`DMA_OBSERVER_SECRET`(↔ `gh-radar-dma-observer-secret`), 교보 서버 전부(KYOBO119 · KYOBO127 …)는 `DMA_OBSERVER_SECRET_KYOBO`
(↔ `gh-radar-dma-observer-secret-kyobo`)다. 그래서 **KB121 · KYOBO127 을 켤 때는 같은 증권사 비밀을 재사용한다** — 그 서버의
`config/observer.toml` 에 같은 값을 배치하고 위 해시 대조를 한다(Claude's Discretion 권고).
⚠️ 한 증권사 안에서 서버마다 비밀이 **달라야 한다면** 지금 구조로는 안 된다 — 서버별 비밀 env/Secret 과 relay 매핑 확장이
먼저 필요하다. 다른 값으로 둔 채 켜면 그 서버는 로그인 거부(`rejected`)로 굳고 Admin 명령도 그 서버에 닿지 않는다.

**적용 순서 · 순환(로테이션).** 게이트웨이는 `observer.toml` 을 기동 때 읽고(핫리로드 없음), relay 는 컨테이너 기동 때
env 로 받는다. 그리고 relay **저널** 관찰자는 **로그인 거부를 받으면 relay 재시작 전까지 다시 시도하지 않는다**(D-13 · T-19-28).
(quote 관찰자는 5분 간격 · 최대 12회 다시 시도한다 — §quote 연결 축 · 26-REVIEW WR-03. 그래도 순서는 아래와 같다.)
그래서 두 값을 바꾼 뒤에는 **게이트웨이 재시작 → relay 재배포(마지막)** 순서여야 한다 — relay 를 먼저 새 값으로 올리면
옛 값을 든 게이트웨이가 거부해 relay 가 `rejected` 로 굳고, 그 뒤 게이트웨이를 재시작해도 풀리지 않는다(relay 를 한 번 더
재배포해야 한다). 게이트웨이 재시작이 전략 무인 복원을 동반하므로 **두 곳 모두 20:00 이후 같은 창**에서 바꾼다.
순환 중 잠깐의 거부·끊김은 커서 덕에 유실이 없다 — relay 가 다시 붙으면 커서부터 재생한다.

### 다중 게이트웨이 관찰자 — KB + 교보(KYOBO) (quick-260929-c8e)

> **Phase 29 갱신 (레지스트리 모드).** 아래 구조 · 롤아웃 · 끄기 절은 레거시 env 모드(quick-260929-c8e) 기록이며 **롤백 경로에서만**
> 그대로 유효하다. 레지스트리 모드에서는:
> - 서버 목록 · 주소 · 포트 · 켜기/끄기는 `dma_servers` 이고 웹 Admin **`/admin/servers`** 가 고친다(env `DMA_KYOBO_HOST` 는 없다).
>   게이트웨이 키는 서버 키다(`KB120` · `KYOBO119` — 29-25 배포 창의 키 개명). 서버마다 기록기 · 매핑 · 관찰자 · admin 연결이 한 벌씩.
> - 비밀은 증권사별 env 그대로다(§관찰자 비밀 「Phase 29」 단락).
> - `/healthz` 는 `journal`(KB 주문 서버 — 503 축) · `journalGateways.<서버 키>`(그 밖 — 503 밖) · **`brokers.<증권사>` = `{ server, alerting }`**
>   (증권사별 주문 서버 — 고정 이름) · **`adminConns.<서버 키>` = `{ state, usersRev }`** 다. 식별자 · 주소는 없다(smoke INV-5c).
> - KYOBO 끊김 알림의 JSONPath 는 `$.brokers.KYOBO.alerting` 이다(아래 §KYOBO 끊김 알림).
> - 서버 추가 · 활성화 절차는 §DMA 서버 추가 절차, 사용자 · 신원 연결은 아래 §신원 연결 추가 · 제거 의 Admin 경로.

relay 관찰자는 **게이트웨이당 1개**다(Phase 19 D-13 확장). KB 120 과 교보 kyobo127 에 동시에 붙고, 게이트웨이마다
기록기 · 매핑 · 관찰자 · 상태가 한 벌씩 따로 돈다. 추가 게이트웨이는 `relay/src/config.ts` 의 env 표에서만 온다(행 1개).
KYOBO env 가 없으면 relay 는 이전과 **똑같다**(관찰자 1개 · `/healthz` 필드 그대로).

#### 구조

| 항목 | KB (주 게이트웨이) | KYOBO (추가 게이트웨이) |
|------|-------------------|------------------------|
| 게이트웨이 키 | `KB` (`DMA_BROKER`) | `KYOBO` (env 표 고정) |
| 주소 env | `DMA_HOST` | `DMA_KYOBO_HOST` (주소는 §교보 SecuwaySSL 도달 대상 행 — 배포 때 주입) |
| 포트 env | `DMA_PORT` (9100) | `DMA_KYOBO_PORT` (기본 9100) |
| 비밀 env ↔ Secret | `DMA_OBSERVER_SECRET` ↔ `gh-radar-dma-observer-secret` | `DMA_OBSERVER_SECRET_KYOBO` ↔ `gh-radar-dma-observer-secret-kyobo` |
| 쓰임 | 사용자 세션 + 관찰자 | **관찰자 전용** (사용자 세션은 KB 단일) |
| 브라우저 `journal.state` | 이 게이트웨이 상태 하나만 | 보내지 않는다 |
| `/healthz` | `journal` (503 판정 포함) | `journalGateways.KYOBO` (503 판정 밖) |

#### 격리

- 커서(`dma_journal_cursor` PK) · epoch · 매핑(`dma_account_access` 교체 범위) · advisory lock(`p_gateway`)이 **키별로 따로**다.
  키 `KB` 를 재사용하면 안 된다 — 두 관찰자가 한 커서를 나눠 써서 서로의 매핑을 지운다. config 가 키 충돌 시 기동을 거부한다.
- KYOBO 의 거부(`rejected`) · 끊김은 KB 관찰자 · 사용자 세션 · `/healthz` 503 판정에 번지지 않는다.
- 두 기록기 로그는 같은 컨테이너 로그에 섞인다 — 모든 기록기 · 매핑 로그에 `"gateway"` 필드가 붙는다.

#### /healthz 필드

`journalGateways.KYOBO` 는 `journal` 과 같은 JournalHealth 키(`state · lastSeq · headSeq · lagSeq · disconnectedSec ·
lastAppliedAgeSec · seqRegressions · lastSeqRegressionAgeSec · duplicatesAfterRegression · lastDuplicateAfterRegressionAgeSec ·
projectionErrors · lastProjectionErrorAgeSec · mapping · strategy` — 뒤 다섯은 19-REVIEW WR-03/04/05 표시 신호, 503 판정 밖) +
`alerting` 이다. `alerting` 은 「KB 였다면 503 이었을 조건」
(장중 rejected 또는 live 아님 180초 이상)이다. **503 에서 제외한 이유 셋:**

1. 교보 터널은 약 4시간마다 재로그인하고(원인: inactive 바이트 하한 — keepalive 볼륨으로 대응 중, §교보 SecuwaySSL VPN → 워치독 · 재접속 동작) 데스크톱 SecuwaySSL 과 상호배제된다 — 그 끊김이 KB relay-down 알림
   (`gh-radar-relay-healthz`)을 울리면 알림의 의미가 흐려진다.
2. `deploy-relay.sh` 의 VM 기동 확인이 `curl -sf` 다 — 장중 KYOBO 때문에 503 이면 KB 배포가 실패한다.
3. 롤아웃 중 거부(게이트웨이 쪽 비밀 미배치)는 KB 가용성과 무관하다.

장중 KYOBO 끊김은 아래 §KYOBO 끊김 알림 의 uptime check · 정책이 메일로 알린다. 확인은 두 명령으로 한다.

```bash
curl -s https://dma.jx1.io/healthz | jq '.journalGateways.KYOBO'
gcloud compute ssh radar-gw --zone=asia-northeast3-a --tunnel-through-iap \
  --command "sudo docker logs --since 30m gh-radar-relay 2>&1 | grep '\"gateway\":\"KYOBO\"' | tail -20"
```

#### 신원 규칙

가시성은 **게이트웨이 인지**다(quick-260929-sas — 옛 「자격증명 문자열 → 모든 게이트웨이」 규칙을 대체). 사용자는 게이트웨이마다
신원 하나로 그 게이트웨이의 `dma_account_access` 행과 `(gateway, dma_user_id)` 둘 다 맞을 때만 잇는다.

- **주 게이트웨이(KB)** = 자격증명 신원 — `dma_credentials` 의 `dma_user_id`(자격증명의 `gateway` 칸 · 기본 `KB`).
- **추가 게이트웨이(KYOBO)** = 명시 연결 — `dma_gateway_identities` 의 `(user_id, 'KYOBO', dma_user_id)` 행.
- 정본은 뷰 `dma_visibility_identities` **하나**다(자격증명 신원 UNION ALL 연결 신원). REST 조회 3종
  (`dma_journal_orders_for_user` · `dma_strategy_events_for_user` · `dma_order_events_for_user` — 전부
  `dma_visible_accounts` 경유)과 relay 추가 게이트웨이 푸시(`journal.rows` · `journal.events`)가 같은 규칙이다.
- 연결은 **자격증명이 있을 때만** 유효하다(자격증명 행 = allowlist). 자격증명과 **같은 게이트웨이의 연결은 무시**된다.
- 같은 문자열이 KB 와 교보 `users.toml` 에 있어도 **연결 없이는 교보 계좌가 안 보인다** — 교보 user_id 문자열은 KB 와
  같든 다르든 상관없다. 연결 추가가 곧 승인이다.
- KYOBO 계좌 주문은 오늘 주문 카드에 계좌번호만 있는 묶음으로 뜬다.

#### 신원 연결 추가 · 제거 (quick-260929-sas · Phase 29 Admin)

**Phase 29 이후 정본은 웹 Admin `/admin/users` 다.** 사용자(허용 gmail) · 역할(admin · trader · viewer) · DMA 연결(DMA user_id ·
비밀번호 — DMA 유저당 암호문 1개, AAD = dma_user_id)을 한 화면에서 고치고, relay 가 서버마다 admin 연결(role 2)로 `users.toml` 에
반영한다. **모든 서버가 같은 DMA id 를 쓴다** — 증권사 · 서버별 신원 연결 행을 따로 넣지 않는다(서버 가시성은 허용 표 ×
레지스트리 — 가시성 v2). 옛 `dma_credentials` 행은 29-25 배포 창에서 `scripts/migrate-dma-users.ts` 가 `dma_users` 로 옮긴다.

- 추가: `/admin/users` → 「+ 사용자」(gmail · 역할 · DMA 연결) 또는 기존 사용자 시트의 「DMA 연결」.
- 제거 · 권한 회수: 사용자 시트에서 역할을 viewer 로 내리거나 DMA 연결을 해제한다. relay 가 접근 맵을 다시 읽으면(최대 60초 ·
  저장 직후는 즉시 reload) 그 사용자의 wss 를 끊는다.
- ⚠️ gh-trade op 2 「서버의 마지막 사용자 삭제」 패치(dc8fb50a)가 그 서버에 배포되기 전에는 **한 서버의 마지막 사용자를 지우지 않는다.**

아래 SQL 은 **레거시(레지스트리 이전) 경로 · 롤백 상태 전용**이다. 레지스트리 모드에서 `dma_gateway_identities` 는 가시성에 쓰이지
않는다. 롤백 상태에서는 Supabase 대시보드 SQL 편집기(또는 서비스롤)에서 실행한다. `dma_gateway_identities` 는 서비스롤 전용이다
(RLS · 정책 0개). `<이메일>` · `<교보 users.toml user_id>` 만 바꾼다.

```sql
-- 추가 — 자격증명이 있는 사용자에게만 들어간다. 자격증명이 없으면 0행이 정상이다(먼저 자격증명 등록).
-- 이미 연결이 있으면 바뀌지 않는다(0행) — 바꾸려면 제거 후 추가.
INSERT INTO public.dma_gateway_identities (user_id, gateway, dma_user_id)
SELECT u.id, 'KYOBO', '<교보 users.toml user_id>'
  FROM auth.users u
  JOIN public.dma_credentials c ON c.user_id = u.id
 WHERE u.email = '<이메일>'
ON CONFLICT (user_id, gateway) DO NOTHING;

-- 제거
DELETE FROM public.dma_gateway_identities l
 USING auth.users u
 WHERE l.user_id = u.id
   AND u.email = '<이메일>'
   AND l.gateway = 'KYOBO';

-- 현황 (user_id 는 앞 8자만)
SELECT l.gateway, left(l.user_id::text, 8) AS user8, l.dma_user_id, l.created_at
  FROM public.dma_gateway_identities l
 ORDER BY l.gateway, l.created_at;
```

- **반영 시점:** REST(새로고침 · 오늘 주문 · 주문로그 복원)는 즉시다. relay 푸시는 신원을 60초마다 다시 읽으므로 **최대
  60초** 뒤다(`IDENTITY_REFRESH_MS` · `relay/src/journal/identities.ts`). 첫 적재 전 · 조회 실패 첫 구간에는 추가 게이트웨이
  푸시를 아무에게도 보내지 않는다(fail closed — 새로고침이 복원한다).
- **공유 계정:** 같은 교보 user_id 를 쓰는 gh-radar 사용자가 여럿이면 **사용자마다** 한 행씩 넣는다.
- **권한 회수:** 자격증명(`dma_credentials`)을 지워 권한을 거둘 때 연결 행도 **함께 지운다**. 남겨 두면 자격증명을 다시
  등록하는 순간 교보 가시성이 되살아난다.
- **시드 이력:** 2026-09 적용 시 마이그레이션 `20260929190000` 이 그때의 KYOBO 가시성을 그대로 연결로 옮겼다(교보 매핑에
  있는 dma_user_id 를 가진 자격증명 행마다 1행). 그 뒤 새 교보 user_id 는 위 추가 SQL 로만 보인다.
- **과도기:** 배포된 relay 가 이 quick 커밋을 포함하기 전에는 relay 의 KYOBO 푸시가 옛 문자열 규칙이다(REST 는 마이그레이션
  적용 즉시 새 규칙). 그동안 kyobo127 `users.toml` 에 **새 user_id 를 추가하지 않는다.** 포함 여부:
  `git merge-base --is-ancestor 5cfacb83 "$(curl -s https://dma.jx1.io/healthz | jq -r .version)" && echo 포함`
  (`5cfacb83` = relay 신원 규칙의 마지막 커밋 — journal.rows · journal.events 둘 다 포함).

#### 롤아웃 순서 (5단계)

1. 사용자가 비밀을 만든다(비출력 · 해시 12자만 출력):
   `! bash .planning/quick/260929-c8e-relay-kyobo-observer/260929-c8e-kyobo-secret.sh`
2. gh-trade 가 kyobo127 `config/observer.toml`(600)을 배치하고 게이트웨이를 재시작한다. 값은
   `gcloud secrets versions access latest --secret=gh-radar-dma-observer-secret-kyobo` 를 ssh **stdin** 으로 파이프해 넘기고,
   해시 앞 12자로 대조한다(위 §관찰자 비밀과 같은 방식).
3. relay 배포: `DMA_KYOBO_HOST=<교보 DMA 주소 — §교보 SecuwaySSL 도달 대상 행> bash scripts/deploy-relay.sh`
   (다른 필수 env 는 평소대로). 다음 배포부터는 실행 중 값이 보존된다 — 다시 주입하지 않아도 된다.
4. 확인: `/healthz` 의 `journalGateways.KYOBO.state` live · docker logs 의 `"gateway":"KYOBO"` 로그인 성공 줄 ·
   `dma_account_access` 의 `gateway=KYOBO` 행 수 · 신원(새 KYOBO user_id 는 연결을 추가하기 전까지 누구에게도 보이지 않는다 —
   연결 추가가 곧 승인이다(§신원 연결)).
5. `bash scripts/smoke-relay.sh` — KB 회귀 없음.

**역순이면:** relay 가 먼저 뜨면 kyobo127 이 옛 비밀(또는 비밀 없음)로 거부해 KYOBO 가 `rejected` 로 굳는다(D-13 — relay
재시작 전 복구 없음). 또는 게이트웨이가 응답하지 않아 로그인 타임아웃 · 재접속 루프가 돈다. 복구는 배치와 재시작이 끝난 뒤
`sudo docker restart gh-radar-relay` 한 번이다(env 는 보존된다). 사용자 세션도 끊기므로 20:00 이후를 권장한다.
어느 경우든 KB 는 영향이 없다.

#### KYOBO 끊김 알림 (quick-260929-sar)

`alerting` 을 **별도 uptime check 의 JSONPath 콘텐츠 매처**로 보고 **별도 알림 정책**으로 메일을 보낸다. relay 소스 ·
503 판정식 · KB relay-down 의 의미는 그대로다.

| 자원 | 설정 |
|------|------|
| uptime check `gh-radar-kyobo-observer-healthz` | https 443 `/healthz` · 1분 주기 · timeout 10초 · validate-ssl · 상태 **2xx,5xx** 수용 · JSONPath **`$.brokers.KYOBO.alerting`** exact-match `false` (Phase 29 — 고정 이름 필드 · 옛 이미지 롤백 중에는 `$.journalGateways.KYOBO.alerting`) (6지점 — KB 체크와 같다) |
| 알림 정책 `gh-radar-kyobo-observer-down` | `ops/alert-kyobo-observer-down.yaml` · 두 조건 AND(6지점 평균 <0.9 · `apac-singapore` <0.9) · 120초 창 ALIGN_FRACTION_TRUE · 300초 지속 · KB 와 같은 ops 메일 채널 · autoClose 30분 · 두 조건 모두 KYOBO 체크의 `check_id` 로 한정 |

**타임라인.** 장중 끊김 → relay 180초 유예(`rejected` 는 즉시) → `alerting` true → 체크 실패가 5분 이어짐 → 메일.
합계 **약 8분 이상**이다.

- 4시간 주기 교보 재로그인(수십 초)(원인: inactive 바이트 하한 — keepalive 볼륨으로 대응 중, §교보 SecuwaySSL VPN → 워치독 · 재접속 동작)은 180초 유예 안이라 `alerting` 이 켜지지 않는다 — 울리지 않는다.
- 데스크톱 SecuwaySSL 로 VM 터널이 8분 넘게 끊기면 울린다. 그동안 교보 기록이 실제로 비어 있으므로 맞는 알림이다.
- 장 밖(평일 08:00~20:00 KST 밖 · 주말 · 휴장일)에는 `alerting` 이 항상 false 라 울리지 않는다.
- 한계: `KRX_HOLIDAYS` seed 는 2026-12-31 까지다. 그 뒤로는 휴장일을 평일로 봐서 과민해진다(놓치지는 않는다).

**상태 2xx,5xx 를 받는 이유.** KB 기록이 끊기면 장중 `/healthz` 는 503 이지만 본문은 JSON 이고 `journalGateways` 가
실린다. 2xx 만 받으면 KB 문제가 KYOBO 알림으로 번진다. 반대로 relay · Caddy 가 죽으면(무응답 · 502 빈 본문) 이 체크도
실패하므로 **relay-down 과 함께 울릴 수 있다 — 그때는 relay-down 이 먼저다.**

**KB 정책 `check_id` 한정.** `uptime_check/check_passed` 의 resource(`uptime_url`) 라벨은 `host · project_id` 뿐이다.
KB 정책(`ops/alert-relay-down.yaml`)이 `resource.label.host` 로만 거르면 같은 host 에 생긴 KYOBO 체크의 실패가 KB 6지점
평균 · 싱가포르 조건에 그대로 섞인다. 그래서 KB 두 조건에 `metric.label.check_id = "${UPTIME_CHECK_ID}"` 를 더했다 — 의미를
바꾸는 게 아니라 원래 의미(자기 체크만)를 지키는 것이다. `${UPTIME_CHECK_ID}` 는 배포 때 `deploy-relay.sh` 가 KB 체크 ID 로
치환한다(채널 ID 와 같은 방식). 체크 ID 를 못 구하거나 치환 토큰이 남으면 그 정책은 적용하지 않는다(필터가 아무것도 못 잡는
조용히 죽은 알림 방지). **한 실행 안에서 KB 한정 적용이 먼저, KYOBO 체크 생성이 나중이다** — KB 정책 적용이 확인되지 않은
실행은 KYOBO 체크를 만들지 않는다(「생성 보류」).

**생성 · 삭제 규칙.** 전체 배포(Section 6) · `--alert-only` · `--rollback` 이 같은 함수(`sync_kyobo_monitoring`)로 동기화한다.
정본은 **공개 healthz 본문**이고 판정은 순수 함수 `kyobo_presence` 다(env 추정 아님 — VM 쪽 비밀 fetch 가 실패하면 교보 서버가
있어도 KYOBO 없이 뜬다). **Phase 29 (RESEARCH Pitfall 3):** 레지스트리 모드의 `journalGateways` 키는 서버 키(`KYOBO119`)라
옛 판정(`journalGateways.KYOBO`)이면 개명 직후 「없음」 으로 읽혀 체크 · 정책이 조용히 지워진다. 그래서 고정 이름
`brokers.KYOBO` 를 먼저 본다. 체크 이름 · 개수(KB 1 + KYOBO 1)는 그대로다 — 서버마다 체크를 늘리면 무료 한도를 넘는다.

| healthz (`kyobo_presence`) | 동작 |
|---------|------|
| `brokers` — `brokers.KYOBO` 있음(새 이미지) | JSONPath `$.brokers.KYOBO.alerting` 로 체크 · 정책을 만들거나 갱신한다(생성은 KB 한정 적용 뒤에만 — `--rollback` 은 KB 정책을 적용하지 않으므로 갱신만) |
| `legacy` — `journalGateways.KYOBO` 있음(옛 이미지 · 롤백) | 같은 체크를 JSONPath `$.journalGateways.KYOBO.alerting` 로 갱신한다(생성 규칙 같음) |
| `absent` — 둘 다 없음 | 정책 → 체크 순서로 `--quiet` 삭제. 없으면 절대 만들지 않는다(영구 실패 체크 방지) |
| `unknown` — 판정 불가(무응답 · 502 · 비JSON) | 손대지 않고 ⚠ 한 줄만 남긴다 |

판정 4갈래와 전환 잠금 4표본은 `bash scripts/deploy-relay.sh --self-test` 가 오프라인으로 단언한다.

전체 배포에서는 비치명이다(실패해도 최종 요약까지 가고 「KYOBO 감시: <결과>」 한 줄이 찍힌다). `--alert-only` 에서는 KB 정책을
적용하지 못하거나 KYOBO 동기화가 실패하면 비0 으로 끝난다. **체크 · 정책을 콘솔이나 gcloud 로 수동으로 만들거나 지우지 않는다.**

컨테이너 무변경 반영(빌드 · VM 배포 · KB uptime check 를 건드리지 않는다):

```bash
GCP_PROJECT_ID=gh-radar NOTIFICATION_CHANNEL_ID=<채널 ID> bash scripts/deploy-relay.sh --alert-only
```

**비용.** 체크 2개 × 6지점 × 분당 1회 ≈ 월 52만 회로 프로젝트당 무료 100만 회 안이다. 알림 정책 과금(조건당 월 $0.35)은
2027-09-01 이후다.

**확인.**

```bash
gcloud monitoring uptime list-configs --filter="displayName=gh-radar-kyobo-observer-healthz"
gcloud alpha monitoring policies list --filter="displayName=gh-radar-kyobo-observer-down"
bash scripts/smoke-relay.sh   # 끝의 「참고 — KYOBO 관찰자 감시」 줄 — 판정: 일치
```

#### 교보 터널 주의

- 교보 터널은 약 **4시간**마다 재로그인하며 수십 초 끊긴다(원인: inactive 바이트 하한 — keepalive 볼륨으로 대응 중, §교보 SecuwaySSL VPN → 워치독 · 재접속 동작). 그동안 DmaClient 가 백오프 1→30초로 재접속하고, 커서(`since_seq`)로
  이어받아 유실이 없다. 180초 안에 돌아오면 `alerting` 도 켜지지 않는다.
- **데스크톱** SecuwaySSL 에 접속하면 VM 터널이 끊긴다(§교보 SecuwaySSL ⚠ 상호배제). 그동안 KYOBO 는 `connecting` 에
  머물고 KB 는 영향이 없다. 데스크톱을 끄고 VM 터널이 돌아오면 저절로 다시 붙는다.

#### 끄기 · 롤백

- **Phase 29 (레지스트리 모드):** 교보 서버 끄기 = `/admin/servers` 의 그 서버 카드 토글(사용 끔). 켜진 교보 주문 서버가 없으면
  healthz 에서 `brokers.KYOBO` 가 사라지고 다음 `deploy-relay.sh`(전체 · `--alert-only`)가 KYOBO 감시를 지운다. env 로 끄는 길은 없다.
- (레거시 · 롤백 상태) `DMA_KYOBO_HOST=off bash scripts/deploy-relay.sh --rollback <tag>` — 롤백에서 교보 관찰자를 뺀다. Phase 29 부터
  `--rollback` 은 `DMA_KYOBO_HOST` 를 **필수**로 받는다(실행 중 값 보존이 없어졌다 — 미주입이면 즉시 실패).
- 매핑 행은 로그인 스냅샷으로만 교체되므로 끈 뒤에도 `dma_account_access` 의 `gateway=KYOBO` 행이 남는다. 가시성까지
  거두려면 연결 행을 삭제한다(§신원 연결 추가 · 제거) — 매핑 행 삭제는 필요 없다.
- 비밀이 없거나 relay SA 접근권이 없으면 `deploy-relay.sh` 는 「⚠ KYOBO 관찰자 생략」 한 줄만 남기고 KB 단독으로 배포를 끝낸다.
- 교보를 끈 롤백(`DMA_KYOBO_HOST=off`)은 같은 실행에서 KYOBO 감시(정책 → 체크)도 지운다 · 교보를 둔 롤백은 체크 JSONPath 를 옛 경로로
  되돌린다(§KYOBO 끊김 알림).

#### 비밀 순환

`260929-c8e-kyobo-secret.sh --rotate` → gh-trade 가 kyobo127 파일 교체 · 게이트웨이 재시작 → relay 재배포(**마지막**).
위 §관찰자 비밀의 순환과 같은 순서다 — relay 를 먼저 올리면 `rejected` 로 굳는다.

### `/etc/kbvpn.env` (VM, 0600)

비밀 값이 아닌 접속 파라미터. 없으면 VPN 스크립트가 시작 전에 중단한다.

```sh
KBVPN_SERVER=https://<서버>:<포트>
KBVPN_AUTHGROUP=<authgroup>
KBVPN_SERVERCERT=pin-sha256:<인증서 핀>
KBVPN_USER=<접속 계정 ID>
```

---

## VPN 조작

**상시 유지가 정책이다.** `openconnect@kb` 는 `enabled`(부팅 자동 기동)이며, 워치독이
10분마다 점검해 `active` 가 아니면 1회 회수한다. 상시 접속이 아니면 사용자가 호가주문
탭을 열었을 때 relay 가 게이트웨이에 닿지 못한다.

정책 전환 근거: `1ef7cc7`(부팅 자동기동 + failed 회수 워치독) → `f9ca062`(재접속 상한 철회,
상시 유지 · 재부팅 후 조용히 죽던 구조 수정). **최초 연결만** 사람이 직렬 콘솔을 열고
관찰했고(15-07 D-03 선검증), 그 뒤로는 전부 자동이다.

```bash
systemctl is-active  openconnect@kb      # 상태
systemctl is-enabled openconnect@kb      # 부팅 자동 기동 여부 (enabled 가 정상)
sudo systemctl restart openconnect@kb    # 즉시 재접속 (세션 창을 지금 갱신)
sudo systemctl start openconnect@kb      # 시작
sudo systemctl stop  openconnect@kb      # 중지 — 워치독이 10분 안에 다시 켠다
journalctl -u openconnect@kb -n 50       # 최근 로그
journalctl -u openconnect@kb -f          # 실시간 관찰

journalctl -t kbvpn-watchdog -t kbvpn-renew --since '-7d'   # 자동 회수·주간 갱신 이력
systemctl list-timers 'kbvpn-*' --all                       # 타이머 2개가 정상

ip -br addr show tun0                    # 터널 IP
ip route                                 # 기본 경로가 ens4 인지 확인
```

> `stop` 은 영구 정지가 아니다. 워치독이 "active 가 아니면 켠다" 로 판정하므로 10분 안에
> 다시 올라온다. 정말로 내려 둬야 하면 워치독 타이머까지 멈춰야 한다
> (`sudo systemctl stop kbvpn-watchdog.timer`) — 그리고 **반드시 다시 켤 것.**

### 재시도 상한 — 이중 상한이며 회수는 자동이 기본이다

유닛의 `StartLimitIntervalSec=3600` + `StartLimitBurst=5` (**1시간 5회** 상한)는
**여전히 유효하고 그대로 유지한다.** 반복 인증 실패가 KB 계정 잠금으로 이어지는 것을 막는
안전장치다. 상한 초과 시 유닛이 `failed` 로 멈추는 것은 의도된 동작이다.

바뀐 것은 **그 상태를 사람이 아니라 워치독이 회수한다**는 점이다:

- `kbvpn-watchdog` 가 10분마다 돌며 `active` 가 아니면 `reset-failed` + `start` 를 **1회** 한다.
- 다만 **직전 회수로부터 1시간이 지나야** 다시 회수한다(스크립트 자체 상한).
- 따라서 상한은 이중이다 — **스크립트 시간당 1회** + **유닛 5회/1h**. 둘 다 계정 잠금
  보호 목적이므로 **어느 쪽도 완화하지 않는다.**

사람이 직접 리셋하는 것은 **원인을 확인한 뒤 즉시 복구가 필요할 때만** 한다
(워치독을 최대 10분 기다리는 대신):

```bash
sudo systemctl reset-failed openconnect@kb
sudo systemctl start openconnect@kb
```

> 상한에 걸렸다는 것은 무언가 잘못됐다는 뜻이다. 원인을 확인하기 전에 리셋하고
> 다시 시도하지 말 것. 시도 횟수는 계속 누적해서 세야 한다.

### 주간 예약 재접속 (`kbvpn-renew`)

| 항목 | 값 |
|------|-----|
| 왜 | 세션 인증이 **접속 시각 + 14일 롤링**으로 만료된다. 갱신하지 않으면 그 창이 언젠가 **장중에** 온다 |
| 언제 | 매주 일요일 06:00 KST — 유닛 값 `OnCalendar=Sun 06:00 Asia/Seoul` (systemd 252 가 캘린더 타임존을 직접 지원한다. VM 시계는 UTC 라 `list-timers` 에는 토요일 21:00 UTC 로 보인다) |
| 무엇을 | `systemctl restart openconnect@kb` **1회** + `logger -t kbvpn-renew` 로 시작·성공/실패 기록 |
| 실패 시 | **자체 재시도·백오프 없음.** 워치독(10분 주기)이 회수한다. 여기서 또 돌리면 `StartLimitBurst=5/1h` 예산과 KB 계정 시도 횟수를 이중으로 태운다 |
| 밀린 발화 따라잡기(`Persistent=true`) | **의도적으로 쓰지 않는다.** VM 이 며칠 꺼져 있다 장중에 부팅하면 놓친 발화가 그 자리에서 몰려 실행돼 **장중 재접속**이 걸린다. 한 주를 건너뛰어도 14일 창 안이라 손해가 없다 |
| 정본 | `infra/relay/startup.sh` 의 `install_renew_timer()` — VM 유닛은 이 함수가 매 부팅 재작성한다 |

```bash
systemctl list-timers 'kbvpn-*' --all    # watchdog + renew 2개가 정상
systemctl cat kbvpn-renew.timer          # OnCalendar 확인
journalctl -t kbvpn-renew --since '-30d' # 발화 이력
```

### 세션 인증 14일 롤링 — 만료 시 복구 경로

**만료는 계정 만료가 아니다.** KB 게이트웨이가 **접속 시각 + 14일**로 세션 인증 창을 준다.
재접속하면 그 시점부터 다시 14일이다. 확인은 마지막 줄만 보면 된다:

```bash
sudo journalctl -u openconnect@kb | grep -i 'Session authentication will expire' | tail -1
```

실측 2건 (로그 시각은 UTC):

```
Sep 05 14:28 접속 → Session authentication will expire at ... Sep 19 14:28
Sep 06 04:03 접속 → Session authentication will expire at ... Sep 20 04:03
```

**만료가 오면 이렇게 복구된다 (사람 개입 없이):**

1. 세션 인증 만료 → 게이트웨이가 세션 종료
2. `openconnect` 프로세스 종료 → 유닛이 `inactive` 또는 `failed`
3. **`kbvpn-watchdog` 가 10분 주기로 감지**
4. `systemctl reset-failed` + `systemctl start` **1회**
5. 새 14일 창 시작

**최악 지연 = 10분.** 단 직전 회수로부터 1시간이 지나지 않았다면 최대 **1시간** 대기한다
(워치독 자체 상한). **그 사이 호가·주문 경로가 끊긴다.**
→ 그래서 위의 **주간 예약 재접속**으로 만료가 장중에 오지 않게 창을 미리 민다.

즉시 수동 갱신이 필요하면:

```bash
sudo systemctl restart openconnect@kb    # KB 계정 인증 시도 예산을 1회 소모한다
```

### 3분 라우팅 안전장치

부팅 180초 뒤 `kbvpn-route-guard` 가 1회 실행되어, 기본 경로가 `tun*` 로 넘어가 있으면
`openconnect@*` 를 자동으로 중지한다. 로그는 `journalctl -t kbvpn-route-guard`.

---

## 교보 SecuwaySSL VPN — 상시 DMA 터널

교보증권 SSL VPN(SecuwaySSL U V2.1) 리눅스 클라이언트를 radar-gw 에 상시화한 경로다.
KB AnyConnect(`openconnect@kb`)와 **별개의 독립 터널**이며 서로 간섭하지 않는다.

이 터널 위의 relay KYOBO 관찰자(kyobo127 :9100)는 §다중 게이트웨이 관찰자 참고.

| 항목 | 값 |
|------|-----|
| 게이트웨이 | `211.47.36.230:443` = `ks.iprovest.com`(로그인) · 데이터채널 `:20001` (LEA-128-CBC). 2026-11-21 교보 VPN 작업으로 `.250` → `.230` 변경 — 아래 §접속 주소 변경 |
| 클라이언트 | `/opt/SecurwaySSL/SecuwaySSLU_client` (secuway.tar.gz, 2026-09-21 설치) |
| 인터페이스 | `tun1` (`10.212.8.x/16`) |
| 도달 대상 | 로그인 응답이 설치하는 호스트 라우트 `10.16.207.112` · `10.16.207.119` · `10.16.207.127` via `10.212.0.1` (.112·.119 `:22` 확인 2026-09-21 · .127 2026-09-28 추가 quick-260928-ei9 — §DMA 서버 추가 절차) |
| 라우팅 격리 | **redirect-gateway 없음.** 기본 경로(`ens4`) · KB `tun0` · `wg0` 무영향 |
| 시크릿 | Secret Manager `kyobo-vpn-cred` (2줄: User ID, Password). VM SA `gh-radar-relay-sa` 가 `secretAccessor` |

### systemd 구성 (부팅 자동기동)

정본은 repo `infra/relay/secuway/` (버전관리). VM 설치 경로:

- `/usr/local/sbin/secuway-fetch-secret` — `ExecStartPre`. 시크릿을 `/run/secuway.cred`(0600) 로 받는다. 값은 로그에 남기지 않는다.
- `/usr/local/sbin/secuway-connect` — `ExecStart`. cred 를 클라이언트 stdin 으로 주입 · 클라이언트 `Error:` 줄에서 즉시 종료(fail-fast) · 로그인마다 벤더 `inactive` 줄 기록.
- `/usr/local/sbin/secuway-watchdog` — 3분 주기 디바운스 탐침(4회) + keepalive ICMP 볼륨(회차당 약 295 KB) + failed 시간당 1회 회수.
- `/etc/systemd/system/securwayssl.service` · `securwayssl-watchdog.{service,timer}`

**프로세스 모델 (Type=simple 인 이유).** `SecuwaySSLU_client` 는 런처다 — 인증 후 터널 데몬 `sbin/sslvpn` 을 띄우고 스스로 종료한다. 그래서 `secuway-connect` 가 런처를 백그라운드로 돌린 뒤 `sslvpn` 을 찾아 그 PID 에 blocking 한다. 이 래퍼가 곧 `MainPID` 이고, 터널이 죽으면(서버 드롭, 또는 벤더 OpenVPN `--inactive <초> <바이트>` 의 **바이트 하한** 미달 — 야간·장전 약 4시간 주기 종료의 원인, §워치독 · 재접속 동작) 래퍼가 종료돼 `Restart=always` 가 재연결한다. `KillMode=control-group` 이 중지·재시작 시 런처+sslvpn 을 함께 정리한다. (Type=forking 은 sh·sslvpn·client 3프로세스 때문에 `MainPID` 추정이 실패해 죽음 감지가 watchdog 에만 의존하게 되어 폐기했다.) 2026-09-21 `pkill -x sslvpn` 실증: `NRestarts` 0→1, 새 PID 재기동, 55초 내 도달성 복구.

### ⚠ 데스크톱과 동시접속 금지 (상호배제)

이 VM 세션과 데스크톱 클라이언트는 **교보에 등록된 단말 MAC 이 동일**하다(VM `42:01:0a:0a:00:05` 를 등록). 동시에 접속하면 교보가 한쪽 세션을 끊거나 계정을 잠글 수 있다. **VM 상시 터널을 켜 둔 동안 데스크톱 SecuwaySSL 을 띄우지 말 것**(반대도 마찬가지). VM 을 잠시 내리려면 `sudo systemctl stop securwayssl.service`.

**Mac 앱을 끊은 뒤엔 Mac 게이트웨이(WireGuard)를 재기동한다.** Mac SecuwaySSL 앱은 접속할 때 `10.16.207.112` · `.119` · `.127`
경로를 자기 utun 으로 덮어쓰고, 끊을 때 그 경로를 지운다. 이때 WireGuard(`KB-DMA`) 쪽 경로까지 사라져 Mac → 교보 서버가 `en0`
(공유기)로 새고 접속이 안 된다 — VM · relay 는 정상이다(2026-11-21 사례). 메뉴바 「VM 게이트웨이」 를 껐다 켜거나
`sudo wg-quick down KB-DMA && sudo wg-quick up KB-DMA`. 확인은 `route -n get 10.16.207.119` 의 `interface: utun4`.

### 접속 주소 변경 (2026-11-21)

VM 클라이언트 설정 `/opt/SecurwaySSL/conf/client.info` 의 `vpn_ip` 는 **IP 하드코딩**이다(벤더 형식). Mac 앱은 `ks.iprovest.com`
(호스트명)을 들고 있어 교보가 IP 를 바꿔도 따라가지만 VM 은 안 따라간다.

- **증상:** 교보 작업 뒤 저널에 `sslvpn did not come up within 30s` 만 반복(`Error:` 줄 없음) → `StartLimitBurst` 소진 → `failed`.
  `client.log` 는 `Attempting to establish TCP connection with … :20001` 에서 멈춘 뒤 갱신이 없다. 옛 IP 의 443 · 20001 이 무응답이다.
- **진단:** `dig +short ks.iprovest.com` 과 `client.info` 의 `vpn_ip` 를 대조한다. Mac 앱이 붙어 있으면 `/Users/Shared/SecuwaySSLU/client.log`
  의 `TCP_CLIENT link remote` 줄이 실제 접속 IP 다.
- **복구 (Mac 앱 접속을 먼저 끊고 — 같은 계정):**
  ```bash
  F=/opt/SecurwaySSL/conf/client.info
  sudo cp -p $F $F.bak-$(date +%y%m%d)
  sudo sed -i 's/^vpn_ip: .*/vpn_ip: <새 IP> /' $F
  sudo systemctl reset-failed securwayssl.service && sudo systemctl start securwayssl.service
  ```
  2026-11-21: `.250` → `.230` 교체 후 첫 시도에 접속(재시작 0회) · 경로 3개 · MAC 등록 유지 · relay KYOBO119 `ready` (백업 `client.info.bak-261121`).
- **⚠ 벤더 아카이브는 옛 주소 그대로:** 저장소 `infra/relay/secuway.tar.gz` 안 `client.info` 는 여전히 `vpn_ip: 211.47.36.250` 이다.
  이 아카이브로 VM 을 재설치하면 위 `sed` 를 다시 해야 한다.

### 워치독 · 재접속 동작 (quick-261007-b9o)

> **반영 상태: 적용 대기** — 워치독은 핫 교체, connect·유닛은 20:00 KST 이후(SUMMARY 대기 런북 `.planning/quick/261007-b9o-secuwayssl-vpn-watchdog-4/261007-b9o-SUMMARY.md`).

정본 스크립트는 `infra/relay/secuway/secuway-watchdog` · `secuway-connect` · `securwayssl.service` 이고, 상수는 각 스크립트 맨 위에 있다.
드라이런 테스트: `bash infra/relay/secuway/tests/watchdog.test.sh` · `bash infra/relay/secuway/tests/connect.test.sh` (macOS 에서 돈다, VM 무접촉).

**① 디바운스 — 수 초 손실로는 재시작하지 않는다.** 워치독(3분 타이머)은 `10.16.207.119:22` TCP 탐침을
`PROBE_TRIES` 4회 · `PROBE_GAP_SEC` 5초 간격 · `PROBE_TIMEOUT_SEC` 3초로 찌른다(폭 15~27초). **전부** 실패하고, 결정 시점에도
유닛이 active 이며, active 진입 후 `GRACE_SEC` 60초가 지났을 때만 재시작한다(로그인 중인 세션을 죽여 「이미 로그인」 을 부르지 않게).
실패한 탐침마다 `probe <i>/4 … failed`, 결정마다 `recovered on probe` · `all 4 probes failed … restarting securwayssl` · `… skip` 이 `secuway-watchdog` 태그로 남는다.
사례: 2026-10-07 08:02 KST(23:02:03Z) 회차가 GCP 서울 엣지 주기 손실(23:02:04Z~, 수 초)과 겹쳐 탐침 **1회** 실패만으로 건강한 터널을 재시작했다 →
새 로그인 「이미 로그인한 사용자입니다」 거부 → 약 75초 교보 단절. 새 규칙이면 2번째 탐침(약 23:02:11Z)이 성공해 재시작이 없다.

**② fail-fast 와 재시도 — 이중 상한.** 클라이언트가 `Error:` 줄(예 「이미 로그인한 사용자입니다」 · 「등록된 MAC값이 일치하지 않습니다」)을 내면
`secuway-connect` 는 30초를 기다리지 않고 즉시 exit 1(`client reported Error — failing fast`) — 오류 문구는 분류하지 않는다.
→ `RestartSec=10` 뒤 재시도. **10초는 하한이다** — 같은 MAC 묶음 계정의 반복 로그인 잠금 정책이 미상이라 더 두드리지 않는다.
→ `StartLimitBurst=8` / `StartLimitIntervalSec=600` (서버가 옛 세션을 약 60초 쥐는 동안 약 6회 시작이 필요해 5→8) → 소진 시 유닛 `failed`
→ 워치독이 **시간당 1회** `reset-failed` + `start` (`/run/secuway-watchdog.last-recover` 스탬프).
KB(§재시도 상한)와 같은 이중 상한이지만 차이가 있다: **inactive(사람이 `systemctl stop`)는 회수하지 않는다.** 교보는 데스크톱 SecuwaySSL 과
상호배제라 stop 은 「데스크톱을 쓰려고 내렸다」 는 뜻이다. `activating (auto-restart)` 도 손대지 않는다(systemd 가 재시도 중).
즉시 회수가 필요하면 `journalctl -u securwayssl.service -n 80` 으로 **원인을 확인한 뒤에만** `sudo systemctl reset-failed securwayssl.service` 후 `sudo systemctl start securwayssl.service`.

**③ 약 4시간 주기 끊김의 원인 — 시간이 아니라 바이트 하한.** 벤더 런처가 쓰는 OpenVPN conf 에 `inactive %d %d`
(= OpenVPN `--inactive <초> <바이트>`)가 들어간다. 창(<초>) 안 tun 트래픽이 <바이트> 미만이면 sslvpn 이 `Inactivity timeout` 으로 끝난다.
3분마다 TCP SYN 1개로는 볼륨이 모자라 야간·장전에 끊겼다(2026-10-06 18:39:54Z · 22:40:29Z). 장중엔 DMA 트래픽이 커서 유지된다(22시간 세션 사례).
conf(`/tmp/conf.XXXXXX`)는 sslvpn 기동 뒤 곧 삭제되고, 서버 PUSH_REPLY 에는 inactive 가 없다(ping 10 · ping-restart 60 등만).
그래서 `secuway-connect` 가 로그인마다 conf 에서 **숫자만으로 된 `inactive` 줄 1줄만** best-effort 로 잡아 `vendor openvpn option: inactive <S> <B>` 로 저널에 남긴다
(숫자 전용 정규식이라 인증서·키 줄은 나갈 수 없다. 못 잡으면 `inactive line not captured (best-effort)` 후 기동 계속).

**④ keepalive 볼륨.** 탐침이 성공한 회차마다 워치독이 tun1 로 `.119` 에 큰 ICMP 를 보낸다(죽은 터널에는 보내지 않는다).

| 항목 | 값 |
|------|-----|
| `KEEPALIVE_SIZE` | 1200 바이트 (+ IP/ICMP 28 = 1228, tun MTU 안) |
| `KEEPALIVE_COUNT` · `KEEPALIVE_INTERVAL` | 120 · 0.2초 (5 pps, 약 24초, `KEEPALIVE_DEADLINE_SEC` 40) |
| 회차당 tun1 | 120 × 2 × 1228 ≈ **295 KB** (양방향) |
| 4시간 창 (80회) | 약 23.6 MB |
| 인터넷 송신 | 월 약 2 GB (월 수십 센트) |
| 벤더 바이트 하한 `B` (창 `S`초) | **실측 대기** — 배포 뒤 `vendor openvpn option: inactive <S> <B>` 줄로 채운다 |

조정 공식: **회차당 바이트 ≥ 3 × B ÷ (S ÷ 180)** (3배 여유, 180 = 타이머 주기). 부족하면 `KEEPALIVE_COUNT` 를 올려 워치독만 핫 교체한다.
응답이 COUNT 의 절반 미만이면 `keepalive ping <R>/120 replies` 진단 줄이 남는다(정상이면 조용).

**⑤ 조회.**

```bash
journalctl -t secuway-watchdog --since '-1d' --no-pager                     # 탐침 실패·회복·재시작·회수·keepalive 이상
journalctl -u securwayssl.service --no-pager | grep -E 'vendor openvpn option|failing fast|not captured'
systemctl show -p NRestarts -p ActiveEnterTimestamp securwayssl.service      # 재시작 횟수 · 현재 세션 시작
cat /sys/class/net/tun1/statistics/{tx,rx}_bytes                            # tun1 바이트 카운터 (회차 전후 비교)
```

**⑥ 배포 규칙.**

- **워치독 단독 교체는 장중 가능** — 핫 교체다. 타이머가 다음 회차(3분 안)부터 새 파일을 실행하고 터널 재시작이 없다.
- **`secuway-connect` · `securwayssl.service` 는 평일 20:00 KST 이후**, 21:00~21:20 limitup-pull 운반 창은 피한다. 장중(08:00~20:00 KST)에 securwayssl 을 재시작하지 않는다.
- `install.sh` 는 파일 교체 + `daemon-reload` + `enable` 만 하고 **재시작하지 않는다** — 유닛 값은 다음 (재)접속부터 적용된다.

### 조작

```bash
# 상태
systemctl status securwayssl.service
systemctl list-timers securwayssl-watchdog.timer
journalctl -u securwayssl.service -n 30
journalctl -t secuway-watchdog --since '-1d'

# 도달성 (읽기)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='for h in 10.16.207.112 10.16.207.119 10.16.207.127; do timeout 3 bash -c "</dev/tcp/$h/22" && echo "$h:22 open"; done'

# 수동 중지 / 재기동 (데스크톱 접속 전엔 반드시 중지)
sudo systemctl stop securwayssl.service
sudo systemctl start securwayssl.service

# 재설치 (repo infra/relay/secuway/ 갱신 후, 저장소 루트에서 — COPYFILE_DISABLE=1 은 macOS tar 의 ._* 부속 파일 방지)
COPYFILE_DISABLE=1 tar czf - -C infra/relay/secuway . | gcloud compute ssh radar-gw --tunnel-through-iap \
  --zone=asia-northeast3-a --command='mkdir -p /tmp/sd && tar xzf - -C /tmp/sd && sudo /tmp/sd/install.sh'

# 비밀번호·계정 교체: 새 버전을 Secret Manager 에 넣고 재기동 (값은 화면에 출력하지 않는다)
#   printf '%s\n%s\n' <ID> <PW> | gcloud secrets versions add kyobo-vpn-cred --data-file=-
#   sudo systemctl restart securwayssl.service
```

> **MAC 바인딩.** 교보 계정은 단말 MAC 에 묶인다. VM MAC(`42:01:0a:0a:00:05`)이 교보에 등록돼 있어야 접속된다 — 미등록이면 `Error: 등록된 MAC값이 일치하지 않습니다` 로 거부된다. VM 재생성으로 MAC 이 바뀌면 재등록이 필요하다.

### DMA 서버 추가 절차 (quick-260928-ei9 · Phase 29 Admin)

**Phase 29 이후 순서: 네트워크(수동) → `/admin/servers` 「+ 서버」(사용 꺼짐) → 연결 확인 → 사용 켬.** relay 배포도 env 도
필요 없다 — 서버 목록은 레지스트리 `dma_servers` 이고 relay 가 Admin 저장을 즉시 반영한다(29-19 · 29-21).

1. **네트워크 (수동 · 아래 1~5).** 라우트(교보는 로그인 응답 · KB 는 AnyConnect) · nft `wgfwd` · `DOCKER-USER` · startup-script
   메타데이터 · (필요하면) Mac `AllowedIPs`. IP 하드코딩이라 Admin 이 대신하지 않는다.
2. **관찰자 비밀.** 그 서버 `config/observer.toml` 에 **같은 증권사 비밀**을 배치하고 해시 앞 12자로 대조한다(§관찰자 비밀
   「Phase 29」 단락 — 서버별로 다르면 지금 구조로는 켤 수 없다). 게이트웨이를 재시작한다(20:00 이후).
3. **Admin 등록.** `/admin/servers` → 「+ 서버」 — 키(예 `KYOBO127`) · 증권사 · host · port. **새 서버는 사용 꺼짐으로 생긴다**
   (relay 가 아직 붙지 않는다).
4. **연결 확인 (켜기 전).** VM 에서 도달성만 읽는다:
   `gcloud compute ssh radar-gw --zone=asia-northeast3-a --tunnel-through-iap --command 'timeout 3 bash -c "</dev/tcp/<host>/<port>" && echo open'`.
   **교보 KYOBO127 은 이 단계 뒤 아래 「KYOBO127 활성화 전 커서 시드」 를 먼저 한다.**
5. **사용 켬.** 서버 카드 토글 → 확인 다이얼로그. 확인: `curl -s https://dma.jx1.io/healthz | jq '{adminConns, journalGateways}'` 의
   `adminConns.<키>.state = "ready"` · `journalGateways.<키>.state = "live"`. 기본 주문 서버 · 시세 주 서버 지정은 같은 화면의 라디오다
   (기본 주문 서버는 증권사당 1대 — `brokers.<증권사>.server` 가 따라간다 · uptime 체크 경로는 그대로 · 계좌별 지정은 아래
   §계좌별 주문 서버).

**KYOBO127 활성화 전 커서 시드 (RESEARCH Pitfall 2).** 29-25 키 개명은 `KYOBO` 의 127 시절(09-29~10-06) 이력까지 전부 `KYOBO119`
로 묶는다. 127 게이트웨이가 그 시절 저널 저장소(같은 epoch)를 아직 들고 있으면, 커서 없는 `KYOBO127` 이 since 0 으로 재생해 같은
주문이 `KYOBO127` 키로 한 번 더 투영된다(`dma_account_orders` 유니크 키에 gateway 가 들어 있어 충돌 없이 중복).

1. 127 의 현재 저널 epoch 를 확인한다 — 관찰자 로그인 응답(79 `ObserverLoginResp`)의 epoch. gh-trade 세션에 묻거나 gh-trade
   `server/scripts/uat/observer_probe.py` 로 읽는다(값은 epoch 문자열뿐 — 비밀 아님).
2. 옛 epoch 와 비교한다(Supabase SQL 편집기 · 서비스롤):
   ```sql
   SELECT journal_epoch, count(*) AS n, max(seq) AS max_seq
     FROM public.dma_journal_events WHERE gateway = 'KYOBO119'
    GROUP BY journal_epoch ORDER BY max(applied_at);
   ```
3. **같은 epoch 가 있으면** 켜기 전에 커서를 시드한다 — 그 epoch 의 `max(seq)` 부터 이어 받게:
   ```sql
   INSERT INTO public.dma_journal_cursor (gateway, journal_epoch, last_seq)
   SELECT 'KYOBO127', '<1 의 epoch>', max(seq)
     FROM public.dma_journal_events
    WHERE gateway = 'KYOBO119' AND journal_epoch = '<1 의 epoch>'
   ON CONFLICT (gateway) DO NOTHING;
   ```
   **같은 epoch 가 없으면**(127 이 저장소를 새로 시작했다) 시드하지 않는다 — since 0 재생이 맞다.
4. 그 뒤 위 5(사용 켬). 확인: `SELECT gateway, journal_epoch, last_seq FROM public.dma_journal_cursor WHERE gateway LIKE 'KYOBO%';`

**아래 1~5 는 네트워크 층(quick-260928-ei9 원문)이다.**
교보가 DMA 서버를 새로 열어 줄 때 다섯 곳을 함께 바꾼다(첫 사례 2026-09-28 `10.16.207.127`).
radar-gw 의 nft · `DOCKER-USER` 두 층과 Mac `AllowedIPs` 는 모두 IP 를 하드코딩하므로, 한 곳이라도 빠지면 패킷이 막힌다.

1. **저장소 `startup.sh` §8.** nft `wgfwd` 교보 세트 5곳(MSS 2 · accept · established · masquerade)에 새 IP 를 더하고,
   `wg0.conf` 의 `DOCKER-USER` 규칙을 기존 IP 줄의 거울로 추가한다(PostUp 선삭제·삽입 쌍 2개 + PostDown 2줄).
   선삭제 `iptables -D` 에는 `2>/dev/null || true` 꼬리가 필수다 — §사건 기록.
2. **radar-gw 라이브 반영 (무중단).** 편집한 `startup.sh` 에서 뽑은 `wgfwd.nft` 를 통째로 `nft -f` 로 다시 읽는다.
   파일 머리의 `table`/`delete table` 관용구가 원자 교체를 보장한다. 개별 `nft add rule` 은 체인 끝 ④ drop 뒤에 붙어
   **무효**다. `DOCKER-USER` 는 새 IP 의 PostUp 쌍만 손으로 실행한다. `wg-quick@wg0` 재시작은 개발기 연결을 끊으므로 하지 않는다.
3. **startup-script 메타데이터 갱신.** 재부팅 뒤에도 규칙이 남게 한다 —
   `gcloud compute instances add-metadata radar-gw --zone=asia-northeast3-a --metadata-from-file=startup-script=infra/relay/startup.sh`
   (`scripts/setup-relay-iam.sh` 갱신 명령에서 키 하나만 쓴 형태).
4. **교보 재접속.** 호스트 라우트는 **로그인 응답**(클라이언트가 만드는 conf)에서 오며 OpenVPN PUSH_REPLY 가 아니다.
   그래서 `sudo systemctl restart securwayssl.service` 로 재로그인해야 새 라우트가 깔린다. 재접속 뒤에도
   `ip route show | grep 10.16.207` 에 새 IP 가 없으면 **교보 측 계정 ACL 미갱신**이다 — 재시작을 반복하지 말고 교보에 요청한다.
   데스크톱 SecuwaySSL 과 동시에 접속하지 않는다(위 ⚠ 절).
5. **alex-mac.** `$(brew --prefix)/etc/wireguard/KB-DMA.conf` 의 `AllowedIPs` 에 새 `/32` 를 더한 뒤 `wg-quick down` → `up` 으로
   재연결한다. 메뉴바 헬퍼 `sudo -n /usr/local/sbin/kbdma-disconnect` · `kbdma-connect` 가 같은 일을 한다.
   `wg syncconf` 는 피어 설정만 바꾸고 OS 라우트를 깔지 않으므로 대신 쓰지 않는다.
   `install-vpn-menubar.sh` 를 다시 돌려도 `10.16.207.x/32` 항목은 보존된다.

### 계좌별 주문 서버 (G-1 · Phase 29 갭 클로징)

> 사용자 확정 2026-10-10(29-29 「G-1 운영 규칙」) — 29-CONTEXT D-10 「열린 세션은 옛 서버 유지 · 새 로그인부터」 와 D-17 「주문 서버
> 라디오」 의 뜻을 대체한다. 구현 29-29 · 29-33 · 29-35 · 29-36 · 29-37 · 29-38 · 29-39 · 29-42 · 29-43 · 29-44.

**유효 주문 서버.** 계좌 a(증권사 b)의 주문 서버 = a 의 **지정 서버**(레지스트리에서 enabled 이고 증권사가 b 일 때) → 아니면 b 의
**기본 주문 서버**(`dma_servers.is_order_server` — `/admin/servers` 화면 이름 「기본 주문 서버」). 지정 서버가 꺼지면 기본값으로
가고 지정은 지우지 않는다(다시 켜면 돌아온다). 그 계좌의 주문 · 상따 · 자동매도 명령과 계좌 · 주문 · 상따 · 83 프레임은 유효 주문
서버 세션 하나에서만 오가고 보인다 — 같은 사용자의 같은 증권사 두 서버 세션은 계좌들이 실제로 다른 서버를 고른 경우에만 함께 연다.

- **지정은 Admin `/admin/users` 편집 시트의 계좌 줄** 「주문 서버」 세그먼트(기본 · `<키>` + 그 계좌의 active 등록 서버 — 등록
  서버만 고를 수 있다 · 꺼진 칸 잠금). 저장은 Express `PUT …/accounts/:broker/:accountNo/order-server` → relay → RPC
  `dma_admin_set_account_order_server`(NULL = 기본값 · 미등록 서버는 `ORDER_SERVER_NOT_REGISTERED`) → relay `AccountOrderServers`
  즉시 재적재(평소 60초 주기 사본 · fail closed). 등록 해제 · 계좌 제거 · 사용자 삭제로 등록에서 빠지면 지정은 기본값으로 돌아간다.
- **변경은 즉시 재수립.** 계좌 지정이 바뀌거나 `/admin/servers` 에서 증권사 기본 주문 서버가 바뀌면, relay 는 영향받는 사용자마다
  (가) **옛 서버에 남은 그 계좌의 활성 전략(상따 · VI · 자동매도)을 먼저 끈다**(29-43 `StrategySweeper` · 29-36 결선 — 연결 없는
  사용자도 29-44 가 임시 세션으로 끈다 · 로그인 백스톱 · 60초 재시도) → 그 사용자 wss 1012 → 브라우저 1~3초 재접속 → 새 서버
  세션 ready → 25 → 66 재동기. 끄지 못하면 healthz `accountOrderServers.<키>.staleAccounts` · `/admin/servers` 카드 경고 한 줄 ·
  작업대 상태줄 안내로 보인다. 「재접속하면 적용」 배지는 없다(29-39 에서 걷어냄).
- **미체결은 건드리지 않는다.** 옛 서버의 미체결 정리와, 계좌가 되돌아올 때의 잔고 대사는 사용자가 클라(OCX) 대사로 한다(작업대
  「되돌아옴」 안내).
- **`/healthz`.** `accountOrderServers.<서버 키>` = `{ accounts, alerting, staleAccounts }` 는 **본문 전용**(503 축 아님) — 지정
  1건 이상 또는 끄지 못한 계좌가 있는 서버만 싣고, 합집합이 비면 키째 없다. `journal`(503 축) · `brokers.<증권사>`(uptime 고정
  경로)는 **증권사 기본 주문 서버** 그대로다.
- **고아 점검.** 배포 창 읽기 전용 쿼리 `supabase/ops/29-orphan-dma-users.sql`(29-27 — 「+ 사용자」 가 기존 DMA 연결을 덮어써 생긴
  옛 DMA 유저 확인).
- **사용자 삭제와 꺼진 서버.** 꺼진 등록 서버가 있으면 삭제 확인 다이얼로그가 그 서버를 알리고 `?skipDisabled=1` 로 보낸다 — relay 는
  꺼진 서버에 op 없이 그 서버 의도만 settle 하고, 켜진 서버가 전부 ok 면 삭제를 끝낸다(29-34).
- **Admin 요청 마감.** relay 10초(느린 서버는 `timeout` 으로 접어 200 으로 먼저 응답 · 실제 결과는 뒤에 기록) · Express → relay
  15초 · 브라우저 20초(29-32).

### 사건 기록 — 2026-09-26 재부팅 시 wg0 기동 실패

> **반영 상태: 완료 (2026-09-26).** startup-script 메타데이터 재적용(저장소와 일치) + 재부팅 검증 08:58 KST — wg-quick@wg0 active · Bad rule 0 · peers 5 · DOCKER-USER ACCEPT 7 · ens4 MAC 불변 · relay healthz ok.

**경위.** 2026-09-26(토) 08:11 KST e2-micro → e2-small 전환(§메모리 예산) 재부팅 뒤 `wg-quick@wg0` 만 failed 였다.
relay healthz · `openconnect@kb` · `securwayssl` · `caddy` · `docker` · `wg-probe` 는 active. relay(웹앱 호가·주문) 경로는
wg0 를 타지 않아 무영향이고, 끊긴 것은 wg0 로 게이트웨이·교보 DMA 서버에 붙는 gh-trade 클라이언트·alex-mac 직결이다.

**원인.** `startup.sh` §8.5 가 생성하는 `wg0.conf` 에서 교보 `10.16.207.119` 응답 규칙의 선삭제 PostUp 한 줄만
`2>/dev/null || true` 가 빠져 있었다(quick-260921-or9 · 커밋 `c6d1594`, 2026-09-22). 부팅 직후엔 지울 규칙이 없어
`Bad rule (does a matching rule exist in that chain?)` 로 실패했고 → wg-quick 이 wg0 를 지웠다. 직전 재부팅이 09-16 이라
도입 후 첫 부팅에서 드러났다.

**규칙.** `wg0.conf` PostUp 의 모든 `iptables -D` 는 `2>/dev/null || true` 로 끝나야 한다 — 부팅 직후엔 지울 규칙이 없다.
선삭제는 재적용 멱등(중복 삽입 방지)용일 뿐이다. `iptables -I` 에는 붙이지 않는다(삽입 실패는 숨기지 않는다).
수정: quick-260926-bwu (해당 줄 + §8.5 주석 가드).

**반영 절차 (장 마감 20:00 KST 이후 또는 주말).** ① `GCP_PROJECT_ID=gh-radar bash scripts/setup-relay-iam.sh` —
startup-script 메타데이터 재적용 ② VM 재부팅(`startup.sh` 가 매 부팅 `wg0.conf` 를 재작성한다) ③ 확인:
`systemctl is-active wg-quick@wg0` = active · `sudo iptables -S DOCKER-USER` 의 ACCEPT 7줄 · `ip route show default` = `dev ens4`.

---

## D-03 VPN 선검증 체크리스트 (7항목)

> ⚠️ **이 절은 2026-09-05 에 통과한 1회성 게이트의 이력이다** — 지금 실행할 절차가 아니다.
> 검증 결과는 `15-VPN-PREFLIGHT.md`, 현재 VPN 정책은 §VPN 조작 이 정본이다.
> 마지막 줄의 "검증이 끝나면 반드시 내린다"도 그 시점 규율이며, **지금은 상시 유지가 정책**이다.
>
> **[BLOCKING] 체크포인트.** 15-07 Task 2 에서 사용자와 함께 수행한다.
> **시도는 수동 최대 3회. 실패해도 자동 재시도하지 않는다** — 반복 실패는 KB 계정 잠금이다.
> 시작 전에 직렬 콘솔을 별도 터미널에 열어 두고, 연결 전 `ip route` / `curl -s ifconfig.me` 를 먼저 기록한다.

| # | 확인 항목 | 방법 | 판정 |
|---|-----------|------|------|
| 1 | 연결 성립 | `sudo systemctl start openconnect@kb` 후 `ip -br addr show tun0` | 주소가 잡히면 OK |
| 2 | 터널 IP | `ip -4 addr show tun0` | 값 기록 (Mac 실측은 3회 모두 동일 — 계정 고정 추정) |
| 3 | 출발지 공인 IP 제한 여부 | GCE 외부 IP 에서 연결 시도 | 성공 = 제한 없음. 실패 = **KB 문의로 전환** |
| 4 | Mac 세션과 동시 접속 | Mac 터널을 유지한 채 VM 에서 연결 | 둘 다 유지되는지 / 한쪽이 끊기는지 기록 |
| 5 | 라우팅 영향 | 연결 전후 `ip route` diff + `curl -s ifconfig.me` + `curl -sI https://secretmanager.googleapis.com` | 기본 경로가 `ens4` 유지 + 공인 IP 그대로 + 응답 있음. 무응답이면 **즉시 `sudo systemctl stop openconnect@kb`** |
| 6 | 게이트웨이 도달성 | `nc -zv 10.41.1.120 9100` | **연결만 확인, 로그인·주문 금지** (D-27). 포트가 열려 있는지만 본다 |
| 7 | 실패 처리 | 자동 재시도 없이 중단 | 시도 횟수 기록 후 즉시 사용자 보고. 3회 초과 금지 |

검증이 끝나면 반드시 내린다: `sudo systemctl stop openconnect@kb`
결과는 `.planning/phases/15-dma-relay-kb-gh-trade-server-10-wss/15-VPN-PREFLIGHT.md` 에 기록한다.

### D-27 경고 — 현재 상태로 갱신

> 원문(2026-09-05, 선검증 시점): *실서버 게이트웨이(`10.41.1.120:9100`) 에 대한 로그인·주문은
> 사용자의 명시적 지시가 있기 전까지 금지한다. 선검증에서 허용되는 것은 `nc -zv` 도달성 확인까지다.*

**현재는 그 지시가 있었고 relay 가 실 게이트웨이에 붙어 라이브다**(§실서버 라이브 상태).
따라서 남는 금지는 하나로 좁혀진다:

🚨 **주문을 실제로 발생시키지 않는다.** 운영·디버깅·스모크 어느 경로에서도
`POST /api/orders` · relay `OrderApi` 호출을 하지 않는다. 주문 왕복 검증이 필요하면
사용자의 명시 지시를 받고 그 자리에서만 수행한다(절차는 `15-LIVE-VERIFICATION.md` §7 의
C안 안전 규율 — 1주 · 체결 불가 지정가 · 접수 즉시 취소).

---

## Caddy / TLS

DNS A 레코드가 확인되기 **전에는 절대 켜지 않는다.** Let's Encrypt rate limit 을 소진한다.

```bash
dig +short dma.jx1.io                    # 예약 고정 IP 와 일치하는지 먼저 확인
sudo systemctl enable --now caddy        # 일치 확인 후에만
journalctl -u caddy -n 50                # 발급 로그

echo | openssl s_client -connect dma.jx1.io:443 -servername dma.jx1.io 2>/dev/null \
  | openssl x509 -noout -issuer -dates
```

발급이 실패하면 **반복 시도하지 않는다.** 원인(전파 미완료 / 443 방화벽 / TLS-ALPN)을 먼저 확인하고,
필요하면 staging CA 로 검증한 뒤 프로덕션으로 전환한다.

### 기동 전에 반드시 설정을 먼저 검증한다

`caddy validate` 는 ACME 요청을 보내지 않으므로 rate limit 을 소모하지 않는다.
**설정 오류로 인한 기동 실패를 ACME 시도 전에 걸러낸다.**

```bash
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

> ⚠️ **`sudo caddy validate` (root) 로 실행하지 말 것.**
> validate 는 파일 로거 모듈을 실제로 provisioning 하기 때문에
> `/var/log/caddy/dma.log` 를 `root:root 0600` 으로 만들어 버린다.
> 그 상태로 caddy(`User=caddy`)가 기동하면 `permission denied` 로
> **설정 로드 자체가 실패**한다. 반드시 `sudo -u caddy` 로 실행한다.
> (startup.sh 가 매 부팅 `chown -R caddy:caddy /var/log/caddy` 로 자가 치유하지만,
> 재부팅 없이 복구하려면 직접 `sudo chown caddy:caddy /var/log/caddy/dma.log`.)

### 챌린지는 TLS-ALPN-01 로 고정돼 있다

포트 80 은 D-09 에 따라 영구 차단이라 HTTP-01 은 **절대 성공할 수 없다.**
Caddyfile 의 `issuer acme { disable_http_challenge }` 가 이를 명시적으로 꺼서
갱신 때마다 실패 검증이 누적되는 것을 막는다 (T-15-13).
이 설정을 지우면 갱신마다 무의미한 실패가 쌓인다.

설정을 리로드하면 진행 중인 WebSocket 이 강제 종료되므로 **장중 변경은 하지 않는다.**

---

## /ghtrade/* — gh-trade 클라 자동 업데이트 정적 배포

> **적용 상태: 프로덕션 반영 완료 (2026-09-11 15:39:35 KST · quick-260911-dps).**
> 메타데이터 갱신 → `google_metadata_script_runner startup` 재적용(`/srv/ghtrade ready (alex:caddy 2755)` ·
> `/etc/caddy/Caddyfile` 배치 · caddy 가드 동작으로 미기동 · apt 업그레이드 0건) →
> `sudo -u caddy caddy validate` **Valid configuration**(exit 0, `dma.log` 소유권 `caddy:caddy` 유지) →
> `systemctl reload caddy`. 리로드 후 `/healthz` 200 유지 · wss 재접속 완료
> (`sessionCount` 2 · `everReadyCount` 2 · `stalledCount` 0).
>
> **양성·음성 실측** — 프로브 파일을 `/srv/ghtrade` 에 두고 확인한 뒤 삭제했다(현재 디렉터리는 비어 있다):
>
> | 요청 | 결과 |
> |------|------|
> | 헤더 있음 + 파일 존재 | **200** · 본문 정확 |
> | 헤더 없음 | **404** |
> | 틀린 키 | **404** |
> | `manifest.json` | `cache-control: no-store` |
> | 일반 파일 | `cache-control` 없음(기본 캐시) |
> | 디렉터리 목록 `/ghtrade/` | **404** (browse 비활성) |
> | 트레일링 슬래시 없는 `/ghtrade` | **404** (전용 블록이 막는다) |
>
> **404 만으로는 증명이 되지 않는다** — 인증 실패와 파일 부재가 같은 코드라, 매처가 항상 거부해도
> 똑같이 보인다. 그래서 프로브 파일로 **양성(200)** 을 먼저 확인했다. 이 절을 다시 검증할 사람도
> 같은 순서를 따를 것.
>
> scp 권한 논증도 실측으로 확인됐다 — 프로브 파일이 `alex:caddy 0644` 로 생성되고
> `sudo -u caddy test -r` 가 통과했다. setgid 가 그룹을 상속시킨다.

gh-trade WinForms 클라가 기동 시(로그인 창을 띄우기 전) `https://dma.jx1.io/ghtrade/manifest.json`
을 받아 서명을 검증하고, 파일별 SHA-256 이 다른 파일만 내려받아 자기 자신을 교체한 뒤 재실행한다.

**게이트웨이(10.41.1.120)가 아니라 여기에 둔 이유.** WireGuard 터널 사용자는 VM 의 nft `wgfwd`
규칙상 120 의 9100·22 에만 닿는다(alex-mac 만 121 의 같은 두 포트 예외).
반면 `dma.jx1.io` 는 공인 443 + Let's Encrypt TLS 가 이미
있어 **VPN·터널 상태와 무관하게** 받을 수 있다. 업데이트는 터널이 서기 전에 끝나야 한다.

### 인증

고정 `Authorization: Bearer <키>` 가 **정확히 일치**할 때만 서빙한다.
불일치·부재는 **404** 다 — 401 이 아니다. 401 은 "여기 뭔가 있다" 를 알려 주므로,
이 표면은 경로의 존재 자체를 숨긴다. 인증된 요청이라도 파일을 지목하지 않은
정확 경로 `/ghtrade` 는 404 다.

> **키 값은 이 문서에 적지 않는다.** 정본은 `infra/relay/Caddyfile` 의 `@ghtrade_deny`
> 매처 **한 곳**이고, 같은 문자열이 gh-trade 클라 소스 상수에도 들어간다(D-11).
> 한쪽만 바꾸면 배포된 전 클라가 404 를 받는다. 이 키가 왜 비밀이 아닌지
> (무결성은 클라의 manifest RSA-SHA256 서명 검증이 담당한다 — gh-trade D-09)
> 는 Caddyfile 의 해당 블록 주석에 5항목으로 적혀 있다.

### 캐시 · 디렉터리 목록

`manifest.json` · `manifest.sig` **2종만** `Cache-Control: no-store` 다 — 클라가 이 둘로
"무엇이 바뀌었나" 를 판단하므로 캐시된 옛 manifest 를 받으면 업데이트가 조용히 멈춘다.
나머지 파일은 내용이 바뀌면 해시가 달라지므로 기본 캐시 동작을 그대로 쓴다.

디렉터리 목록은 꺼져 있고 **의도적으로 켜지 않는다.** 켜면 배포 파일 전체 목록이 공개된다.

### 업로드 (gh-trade 발행 스크립트)

사용자 `alex`, 대상 `/srv/ghtrade`, 공개 URL `https://dma.jx1.io/ghtrade/<파일명>`.

```bash
gcloud compute scp --tunnel-through-iap --zone=asia-northeast3-a \
  <로컬파일...> alex@radar-gw:/srv/ghtrade/          # 디렉터리째면 --recurse
```

> ⚠️ **업로드 순서: 파일들 먼저 → `manifest.sig` → `manifest.json` 마지막** (gh-trade D-16).
> manifest 가 먼저 올라가면 아직 존재하지 않는 파일을 가리키는 중간 상태가 클라에 노출된다.

업로드 후 확인 (키 자리는 `infra/relay/Caddyfile` 의 값으로 채운다):

```bash
curl -sI -H "Authorization: Bearer <Caddyfile 의 값>" \
  https://dma.jx1.io/ghtrade/manifest.json
```

**권한 주의.** 올라간 파일이 `0600` 이면 caddy(uid 999)가 읽지 못해 **404 처럼 보인다.**
발행 측 umask 가 022(→`0644`)면 문제없고, 027(→`0640`)이어도 `/srv/ghtrade` 의
setgid(`2755`, 그룹 `caddy`) 덕에 읽힌다. umask 077 이면 발행 측이 모드를 보장해야 한다.

### 리로드 타이밍

이 블록을 바꾸면 §자산 갱신 절차 대로 메타데이터를 갱신하고 VM 에 재적용해야 하는데,
**`startup.sh` 재적용 자체는 caddy 를 켜거나 리로드하지 않는다**(가드 유지). 따라서
**사람이 명시적으로 리로드**해야 새 Caddyfile 이 반영된다.

> ⚠️ **Caddy 설정 리로드는 진행 중인 wss 연결을 강제 종료한다**
> (Caddyfile 상단 주석 ③ · §Caddy / TLS 마지막 줄과 같은 규칙).
> **장중(09:00–15:30 KST) 리로드 금지** — 장 마감 후 1회만.
> 최초 반영은 **2026-09-11 15:40 KST** 에 수행한다.

리로드 직전에는 반드시 VM 에서 설정을 먼저 검증한다(§기동 전에 반드시 설정을 먼저 검증한다):

```bash
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

---

## relay 로그 — Cloud Logging (Ops Agent)

> quick-261006-pdw (2026-10-06). 결정 근거는 §메모리 예산 의 「2026-10-06 Ops Agent 도입」.
> 설정 정본은 `infra/relay/ops-agent.yaml` — VM 의 `/etc/google-cloud-ops-agent/config.yaml` 을 직접 고치지 않는다.

### 구조

```
relay stdout (GCP 구조화 JSON 한 줄)
  → docker json-file  /var/lib/docker/containers/<id>/<id>-json.log   ← `sudo docker logs` 의 원천 (그대로)
  → Ops Agent (fluent-bit tail · 디스크 버퍼)
  → Cloud Logging  logName projects/gh-radar/logs/relay_docker · resource gce_instance
```

- 처리 3단: `docker_json`(docker 줄 → log·stream·time, time 을 timestamp 로) → `relay_json`(relay JSON 을 펼쳐 `jsonPayload.message`·
  `jsonPayload.serviceContext.version`·`jsonPayload.gateway` 등이 필드가 된다) → `relay_severity`(`jsonPayload.severity` → LogEntry `severity`).
  비JSON 줄(크래시 스택 등)은 `jsonPayload.log` 원문 + `jsonPayload.stream` 으로 남고 severity 는 DEFAULT 다.
- 컨테이너 구분: 라벨 `agent.googleapis.com/log_file_path` 에 파일 경로(= 컨테이너 ID)가 남는다.
- syslog(wg-probe journald 출력 포함)와 호스트 메트릭은 보내지 않는다 — 두 기본 파이프라인을 껐다.

**재배포 교체가 kill → 3초 → rm 인 이유.** `docker rm -f` 는 json 로그 파일을 즉시 지운다. 그 순간 에이전트가 아직 읽지 못한
마지막 줄들(대개 사건 직전의 가장 중요한 줄)이 Cloud Logging 에 실리지 못하고 사라진다. 그래서 `scripts/deploy-relay.sh` 는
`docker kill`(기본 SIGKILL — rm -f 와 같은 종료 의미, 수동 정지로 표시돼 `restart=always` 가 되살리지 않는다) → 3초 대기 → `docker rm -f`
순서로 교체한다. 대가는 교체 중단 +3초다. 첫 배포(컨테이너 없음)는 대기 없이 지나간다.

**보존·볼륨.** `_Default` 버킷 30일. 볼륨 추정 ≤ 하루 20 MB → 월 ≲ 1 GiB (프로젝트 무료 할당 50 GiB/월 안).

### 조회

모든 예시는 개발기에서 `--project=gh-radar` 로 돈다. VM·docker 시각은 UTC 다 — 시각 창은 `+09:00` 을 명시해 KST 로 쓴다.
`--format=json` 을 붙이면 전체 필드(labels·jsonPayload 전부)를 본다.

```bash
# ① 최근 30분 전체 (KST 표기)
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker"' --project=gh-radar \
  --freshness=30m --order=asc \
  --format='value(timestamp.date(tz=Asia/Seoul),severity,jsonPayload.message)'

# ② WARNING 이상, 최근 1일
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND severity>=WARNING' --project=gh-radar \
  --freshness=1d --format='value(timestamp.date(tz=Asia/Seoul),severity,jsonPayload.message)'

# ③ 텍스트 — `:` 는 부분일치·대소문자 무시라 [journal] 도 잡힌다 (구분하려면 =~ "\\[JOURNAL\\]")
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND jsonPayload.message:"[JOURNAL]"' --project=gh-radar \
  --freshness=1h --format='value(timestamp.date(tz=Asia/Seoul),jsonPayload.message)'

# ④ KST 시각 창 — 지난 재배포 이전 구간도 여기서 찾는다
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND timestamp>="2026-10-06T08:00:00+09:00" AND timestamp<"2026-10-06T09:00:00+09:00"' \
  --project=gh-radar --order=asc --format='value(timestamp.date(tz=Asia/Seoul),severity,jsonPayload.message)'

# ⑤ 특정 배포 · 과거 컨테이너
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND jsonPayload.serviceContext.version="<sha>"' \
  --project=gh-radar --freshness=1d --format='value(timestamp.date(tz=Asia/Seoul),jsonPayload.message)'
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND labels."agent.googleapis.com/log_file_path":"<컨테이너 ID 앞 12자>"' \
  --project=gh-radar --freshness=1d --format='value(timestamp.date(tz=Asia/Seoul),jsonPayload.message)'
#    어떤 컨테이너(파일)들이 있었나 — 경로 목록
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker"' --project=gh-radar --freshness=1d \
  --format='value(labels."agent.googleapis.com/log_file_path")' | sort | uniq -c

# ⑥ KYOBO 관찰자
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND jsonPayload.gateway="KYOBO"' --project=gh-radar \
  --freshness=30m --format='value(timestamp.date(tz=Asia/Seoul),severity,jsonPayload.message)'

# ⑦ 비JSON 줄 (크래시 스택 등)
gcloud logging read 'logName="projects/gh-radar/logs/relay_docker" AND (jsonPayload.log:* OR jsonPayload.stream="stderr")' \
  --project=gh-radar --freshness=1d --format='value(timestamp.date(tz=Asia/Seoul),jsonPayload.log)'
```

실시간·현재 컨테이너는 기존대로 VM 에서 `sudo docker logs -f --since 10m gh-radar-relay` 를 쓴다.
위 예시 ①~⑦ 은 2026-10-06 20:10 KST 적용 직후 전부 실행 확인했다(⑦ 은 해당 줄이 없어 0건). 첫 적용 때 에이전트가 기존 컨테이너 파일을 처음부터 읽어
그날 14:48 이후 줄이 함께 올라갔다 — 이런 소급분은 `--freshness` 창에 걸릴 수 있으니 과거 구간은 ④ 처럼 `timestamp` 로 자른다.

### 적용·갱신 런북

저장소 루트에서:

```bash
# ① 메타데이터 — 장중 안전 (VM 을 건드리지 않는다). setup-relay-iam.sh 전체 재실행도 같은 키를 싣는다.
gcloud compute instances add-metadata radar-gw --zone=asia-northeast3-a --project=gh-radar \
  --metadata-from-file=ops-agent-config=infra/relay/ops-agent.yaml,startup-script=infra/relay/startup.sh

# ② startup.sh 재적용 — 장 마감(20:00 KST) 이후에만 (§장 마감 후 재부팅 생존 반영 런북 「② 가 장중 금지인 이유」)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo google_metadata_script_runner startup'

# ③ 확인 (읽기만)
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a --command='
  systemctl is-active google-cloud-ops-agent-fluent-bit google-cloud-ops-agent-opentelemetry-collector google-cloud-ops-agent-diagnostics
  systemctl show -p Id -p MemoryCurrent google-cloud-ops-agent-fluent-bit google-cloud-ops-agent-opentelemetry-collector google-cloud-ops-agent-diagnostics
  sudo grep -c relay_docker /run/google-cloud-ops-agent-fluent-bit/fluent_bit_main.conf
  sudo grep -c /var/log/syslog /run/google-cloud-ops-agent-fluent-bit/fluent_bit_main.conf || true
  sudo grep -iE "error|invalid time format" /var/log/google-cloud-ops-agent/subagents/logging-module.log | tail -20 || true'
```

기대: 하위 유닛 3종 active · 생성 설정에 relay_docker 입력이 있고 `/var/log/syslog` 입력이 0건 · logging-module.log 에 오류 없음 ·
위 조회 ① 에 줄이 나오고 severity 가 DEFAULT 가 아님.

`ops-agent.yaml` 만 바꾼 경우에도 ①② 가 같다 — §10 은 설정 내용이 다를 때만 에이전트를 재기동하며 relay 컨테이너는 건드리지 않는다.

### 끄기·롤백

```bash
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo systemctl disable --now google-cloud-ops-agent'
gcloud compute instances remove-metadata radar-gw --zone=asia-northeast3-a --project=gh-radar --keys=ops-agent-config
```

키가 없으면 `startup.sh` §10 이 설치·설정을 건너뛰므로 재부팅해도 다시 켜지지 않는다. relay 는 영향이 없다.
재배포의 kill → 3초 → rm 은 그대로 둬도 무해하다. 이미 Cloud Logging 에 실린 줄은 30일 동안 남는다.

---

## 자산 갱신 절차

`infra/relay/` 의 파일이 단일 정본이다. VM 에는 사본을 두지 않는다.
자산을 수정한 뒤:

```bash
GCP_PROJECT_ID=gh-radar bash scripts/setup-relay-iam.sh   # 메타데이터 갱신
gcloud compute ssh radar-gw --tunnel-through-iap --zone=asia-northeast3-a \
  --command='sudo google_metadata_script_runner startup'  # 재적용
```

`startup.sh` 는 매 부팅 실행되며 전 단계가 멱등이다.

WireGuard(섹션 8)를 **처음** 반영할 때는 방화벽 규칙이 먼저 필요하다 — §적용 런북 을 따른다.

`Caddyfile` 을 바꾼 경우 위 메타데이터 재적용만으로는 **반영되지 않는다.** `startup.sh` 는
caddy 를 기동·재기동·리로드하지 않기 때문이다(2026-09-06 전면 down 재발 방지 가드).
반영하려면 **사람이 명시적으로 리로드**해야 하고, 그 타이밍 규칙은
§`/ghtrade/*` 의 「리로드 타이밍」 을 따른다 — **장중(09:00–15:30 KST) 금지.**

---

## 메모리 예산 (2048 MB · e2-small — 2026-09-26 전환)

| 구성요소 | 추정 RSS |
|----------|----------|
| Debian 12 + systemd + sshd + guest agent | 120–180 MB |
| dockerd + containerd | 120–180 MB |
| Caddy | 30–60 MB |
| openconnect | 10–20 MB |
| relay (Node 22, 5 세션 + ws + deflate) | 120–250 MB |
| wg-probe (python3 1 + ping 2) | **≈8 MB 실측** (2026-09-16 `MemoryCurrent` · 유닛 상한 `MemoryMax=64M`) |
| Ops Agent 2.72.0 (fluent-bit · otelcol) | **≈135 MB 실측** (2026-10-06 20:10 KST `MemoryCurrent` — fluent-bit 26 MB · otelcol 107 MB · diagnostics 비활성). 메트릭 파이프라인을 꺼도 otelcol 은 상주한다 |
| **합계** | **543–833 MB** · Ops Agent 포함 (여유 1215–1505 MB · 적용 직후 실측 `available` 1300–1358 MB) |

**2026-10-06 Ops Agent 도입.** 그날 장중 재배포 2회로 08:00~14:48 KST relay 로그가 사라졌다 — `json-file` 은
컨테이너와 함께 지워지므로(`docker rm -f`) 재배포 한 번에 사건 증거(저널 끊김·KYOBO 거부·주문 경로)를 잃는다.
Phase 15 에서 Ops Agent 를 거절한 근거는 메모리(+150–250 MB, e2-micro 1024 MB 에서 위험 구간)였는데,
e2-small 전환(여유 1350–1640 MB)으로 해소됐다. 그래서 VM 에 Ops Agent 를 깔아 `json-file` 을 옆에서 tail 해
Cloud Logging `relay_docker` 로 보낸다(§relay 로그 — Cloud Logging).

**왜 docker `gcplogs` 로그 드라이버가 아닌가.** 두 가지다.
① `gcplogs` 는 컨테이너를 시작할 때 Cloud Logging 에 닿지 못하면 **컨테이너 시작 자체가 실패**한다. docker 의 자동 재시작은
시작 실패를 다시 시도하지 않으므로, GCP 서울 엣지의 주기적 끊김(§외부 경로 단절 판정 — netcut)과 relay 크래시가 겹치면 **relay 가 정지한 채로 남는다**
(부팅 때도 같다). 로그 수집 장애가 호가·주문 경로 정지로 번지는 구조다.
② `gcplogs` 는 줄 전체를 `jsonPayload.message` 문자열 하나로 보낸다 — relay 가 찍는 severity·insertId·serviceContext 가 사라지고
전부 DEFAULT 가 된다. Ops Agent 는 파일을 읽기만 하고 디스크 버퍼를 쓰므로 Cloud Logging 이 끊겨도 relay 와 무관하다.
`json-file` 로그 로테이션(`docker logs` 원천)과 Cloud Monitoring uptime check 는 그대로 유지한다.

**2026-09-26 e2-small 전환.** 2026-09-26(토) 08:11 KST 사용자 요청으로 e2-micro → e2-small 로 올렸다.
메모리 압박이 아니라 CPU 여유 때문이다 — 5명 × 30종목 풀구독 시 추정 피크 0.22코어가 e2-micro 보장 0.25코어의 약 90% 였다(e2-small 보장 0.5코어).
전환 후 실측 RAM 1976 MB, 외부/내부 IP 와 ens4 MAC 불변, relay healthz ok. 단 `wg-quick@wg0` 는 기동 실패했다 — §교보 SecuwaySSL VPN → 사건 기록.

다음에 머신 타입을 바꿀 때도 같은 3단계다. 정지가 relay·KB/교보 VPN·wg0 를 전부 끊으므로 **장 마감(20:00 KST) 이후 또는 주말에만** 한다.
아래는 2026-09-26 에 실행한 명령이며, 다음엔 `--machine-type` 값만 바꾼다:

```bash
gcloud compute instances stop  radar-gw --zone=asia-northeast3-a
gcloud compute instances set-machine-type radar-gw --zone=asia-northeast3-a --machine-type=e2-small
gcloud compute instances start radar-gw --zone=asia-northeast3-a
```

외부/내부 고정 IP 는 예약되어 있으므로 재시작해도 주소는 바뀌지 않는다. ens4 MAC 도 유지된다(교보 등록 MAC 과 같아야 접속된다 — §교보 SecuwaySSL VPN).
재기동 뒤 `systemctl is-active wg-quick@wg0 openconnect@kb securwayssl caddy docker wg-probe` 가 전부 active 인지 확인한다.

---

## 파일 맵

| 저장소 파일 | VM 배치 위치 | 권한 |
|-------------|--------------|------|
| `startup.sh` | 인스턴스 메타데이터 `startup-script` | — |
| `kbvpn-fetch-secret.sh` | `/usr/local/sbin/kbvpn-fetch-secret` | 0700 |
| `kbvpn-connect.sh` | `/usr/local/sbin/kbvpn-connect` | 0700 |
| `kbvpn-vpnc-wrapper.sh` | `/usr/local/sbin/kbvpn-vpnc-wrapper` | 0700 |
| `openconnect@.service` | `/etc/systemd/system/openconnect@.service` | 0644 |
| `Caddyfile` | `/etc/caddy/Caddyfile` | 0644 |
| `wg-probe.py` | `/usr/local/sbin/wg-probe` | 0700 |
| `wg-probe.service` | `/etc/systemd/system/wg-probe.service` | 0644 |
| `ops-agent.yaml` | `/etc/google-cloud-ops-agent/config.yaml` (메타데이터 `ops-agent-config`) | 0644 |
| `netcut-probe.sh` | `/usr/local/sbin/netcut-probe-260917` | 0700 |
| `netcut-daily.sh` | `/usr/local/sbin/netcut-daily` | 0700 |
| `netcut-daily.service` | `/etc/systemd/system/netcut-daily.service` | 0644 |
| `netcut-daily.timer` | `/etc/systemd/system/netcut-daily.timer` | 0644 |
| _(생성됨)_ | `/usr/local/sbin/kbvpn-route-guard` | 0700 |
| _(생성됨)_ | `/usr/local/sbin/relay-docker-login` | 0700 |
| _(생성됨)_ | `/usr/local/sbin/kbvpn-watchdog` | 0700 |
| _(생성됨)_ | `/etc/systemd/system/kbvpn-watchdog.service` | 0644 |
| _(생성됨)_ | `/etc/systemd/system/kbvpn-watchdog.timer` | 0644 |
| _(생성됨)_ | `/usr/local/sbin/kbvpn-renew` | 0700 |
| _(생성됨)_ | `/etc/systemd/system/kbvpn-renew.service` | 0644 |
| _(생성됨)_ | `/etc/systemd/system/kbvpn-renew.timer` | 0644 |
| _(생성됨)_ | `/etc/wireguard/wg0.conf` | 0600 |
| _(생성됨)_ | `/etc/wireguard/wgfwd.nft` | 0600 |
| _(생성됨)_ | `/usr/local/sbin/wg-peer-add` | 0700 |
| _(생성됨)_ | `/etc/sysctl.d/99-wireguard.conf` | 0644 |
| _(생성됨)_ | `/etc/systemd/system/wg-quick@wg0.service.d/10-after-docker.conf` | 0644 |
| **(VM 이 1회 생성 — 재작성하지 않는다)** | `/etc/wireguard/wg0.key` | 0600 |
| **(사람이 관리 — 없으면 빈 파일만 만든다)** | `/etc/wireguard/peers.conf` | 0600 |
| **(생성됨 — 디렉터리만. 내용물은 gh-trade 발행 스크립트가 올린다)** | `/srv/ghtrade` | `2755` (소유 `alex:caddy`) |
| `wireguard/client.conf.template` | **VM 배치 없음** — 개발기에서 채워 쓰는 템플릿 | — |

> `_(생성됨)_` 항목은 `startup.sh` 가 **매 부팅마다 재작성**한다(멱등).
> VM 에서 직접 고치지 말 것 — 다음 부팅에 덮어쓰인다. 저장소가 단일 정본이다.
>
> **예외 2종.** `/etc/wireguard/wg0.key` 는 **없을 때만 1회 생성**한다 — 재생성하면 서버
> 공개키가 바뀌어 배포된 모든 클라이언트 프로필이 한꺼번에 무효가 된다.
> `/etc/wireguard/peers.conf` 는 **사람(관리자)이 `wg-peer-add` 로 관리**하며,
> `startup.sh` 는 파일이 없을 때만 빈 목록을 만들고 있으면 손대지 않는다.
>
> **예외 3.** `/srv/ghtrade` 는 **디렉터리만** `startup.sh` 가 매 부팅 보증하고
> **안의 파일은 저장소가 정본이 아니다** — gh-trade 발행 스크립트의 산출물이다.
> `startup.sh` 는 그 내용물을 만들지도 지우지도 않는다. 자세한 내용은 §`/ghtrade/*`.
>
> **예외 4.** 위 `netcut-*` **4종만 `startup.sh` 가 배치하지 않는다** — `setup-relay-iam.sh` 에
> 메타데이터 키가 없어 인스턴스 메타데이터에 실리지 않기 때문이다. 이 표의 다른 모든 행과 다르다.
> 그래서 **재부팅은 생존하지만 VM 재생성에는 사라진다.** 저장소가 정본인 것은 같지만 배치는
> 사람이 해야 하고, 그 절차는 §외부 경로 단절 판정 — netcut 의 §운영 한계 ⓑ 에 있다.
>
> **Ops Agent 패키지.** `google-cloud-ops-agent`(major 2) 패키지 자체는 `startup.sh` §10 이 **설치돼 있지 않을 때만** 설치한다
> (메타데이터 `ops-agent-config` 가 없으면 설치도 하지 않는다). 설정 파일만 매 실행 내용 비교 후 다를 때 덮고 에이전트를 재기동한다.
