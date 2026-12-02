"use client";

/**
 * MeClient — My page (`/me`) 본문 (MYPAGE-01 · 16-UI-SPEC C1~C7 · D-19/D-20/D-21).
 *
 * ① 세로 순서 계약은 **탭 순서**로 승계됐다 (D-20 → quick-261006-pey D-1)
 *   옛 계약은 한 세로 열 「상태줄 → 전략 현황 → 계좌 A(미체결, 잔고) → 계좌 B(…) → … → **오늘 주문**」
 *   이었다. 지금은 계정 카드 아래 5탭이 그 순서를 잇는다 — 현황(상태줄 → 전략) → 잔고(계좌 A → B …) →
 *   주문 → 손익 → 설정(quick-261107-fbj — 설정을 맨 뒤로). 전략이 지금 어떤 상태인지가 먼저이고, 계좌별 주문·잔고는
 *   그 결과이며, 오늘의 주문 이력과 일자별 실현손익(Phase 36 D-17 ②)은 그 뒤에 붙는 기록이다. 설정은 매매 설정만 남아
 *   맨 끝이다. 제목 바로 아래 계정 카드(`AccountCard` · Phase 21 D-08)는 탭 **위**
 *   공통이라 순서 자체를 바꾸지 않는다.
 *   ★ 전 종목 전략 로그(D-25a · G-21-R3-2 · 스케치 008 ① B)는 **새 칸이 아니다** — 전략 현황 칸 안의
 *     「현황 | 로그」 전환(기본 = 현황)이라 이 순서도 /me 세로 길이도 그대로다. 앱도 quick-261107-fbj 부터
 *     /trading 하단 공용 패널을 다시 보인다 — /me 「현황 | 로그」 전환은 두 번째 입구로 그대로 둔다
 *     (`strategy-status-card.tsx` ⑧ · `lib/strategy-log-feed.tsx`).
 *
 * ② ★ 탭 위 계좌 칩 한 곳에서 고른다 (Phase 32 D-20 — Phase 16 D-21 「계좌 선택 UI 없음 · 세로 반복」 을
 *   2026-10-16 사용자 결정으로 뒤집음)
 *   계정 카드 아래 · 탭 줄 위 계좌 칩 줄(`MeAccountChips`)이 유일한 계좌 선택이다. 네 탭이 **같은 계좌**를 따라야
 *   「지금 보는 계좌」 와 「선택된 계좌」 가 어긋나지 않는다 — 탭마다 따로 고르면 그 어긋남이 다시 생긴다. 고른 계좌는
 *   `MeTabs` 가 상태로 쥐고 각 카드에 prop 으로 내린다(카드는 스스로 계좌를 고르지 않는다). 선택은 작업대 계좌칸과
 *   따로 기기별로 기억한다(`lib/trading-layout.ts` 「/me 계좌 칩」). 계좌 목록(`accounts[]`)을 아직 모르면 칩 줄도
 *   필터도 없다(종전 전 계좌 모양 — 빈 화면 깜빡임 방지). 계좌번호는 **마스킹 없이 전체** 표시한다(D2 · S-5 —
 *   마스킹은 relay 로그에서만).
 *
 * ③ ★ 계좌별 상태는 `accountStates` 에서 가져온다 (16-15)
 *   relay 는 인증 직후 계좌마다 `acct` 프레임을 한 벌씩 내려보낸다. `account` 는 그중
 *   **마지막 한 건**이라 계좌가 2개 이상이면 나머지가 사라진다 — 그 값을 계좌 카드에
 *   그대로 물리면 계좌 A 의 카드가 계좌 B 의 주문을 보여주거나 「미체결 없음」이라고
 *   거짓말한다.
 *
 * ④ ★ 잘림 방지 규칙은 `account-panel` 안에 있다 (R4)
 *   ≥1280px 배치와 `min-w-0` 자식 규칙은 계좌 패널이 소유한다 — 3표면이 공유하는
 *   리플로우를 여기서 다시 만들면 한 곳만 고쳐지고 나머지가 조용히 갈린다. `min-width:0`
 *   이 빠지면 표의 콘텐츠 최소폭(미체결 439px · 잔고 444px) 때문에 스크롤이 아니라
 *   **조용한 잘림**이 된다(`tasks/lessons.md` 등재 함정).
 *   잔고 탭은 고른 계좌 한 벌이다(Phase 32 D-22 — 계좌마다 세로로 반복하던 Phase 16 D-21 을 뒤집음). 계좌는
 *   탭 위 칩이 말하므로 패널 머리 줄을 생략시킨다(account-panel 의 머리 생략 prop).
 *   My page 는 본문 900 폭이라 `stack`(세로 — 미체결 위 · 잔고 아래)을 넘긴다(quick-260926-o2u).
 *   900 카드에서 2열이면 칸마다 표 영역이 약 419px 로 두 표의 최소폭보다 좁아 가로 스크롤된다.
 *
 * ⑤ ★ 오늘 주문 이력 표를 **만든다** — D-20 의 유예를 명시적으로 되돌렸다 (RELAY-02)
 *   ⓐ 왜 뒤집었나. 「오늘 주문 목록 복원」은 RELAY-02 의 요구사항이고 D-20 의 부재는 v1
 *      편의였다 — 요구사항이 이긴다. 16-16 이 접수를 wss 로 옮기면서 복원을 옮기지 않아
 *      새로고침하면 오늘 낸 주문이 화면에서 사라졌다. 이 주석은 그 부재를 서술하던 자리이고,
 *      **조용히 어기지 않으려고** 같은 커밋에서 다시 썼다(`me.spec.ts` 단언도 함께 고쳤다).
 *   ⓑ 조회는 **페이지당 1회**이고 계좌 카드 안이 아니다. `AccountPanel` 은 4표면이 공유하고
 *      계좌 칩을 바꿀 때마다 그 계좌로 다시 그려지므로, 그 안에 넣으면 계좌 축이 없는 같은 응답을
 *      칩 전환마다 부르게 된다. T-16-02 의 취지(표면마다 조회 경로를 늘리지 않는다)는
 *      유지된다 — 늘어난 조회 표면은 **하나**이고, 그 라우트는 `user_id` 로만 거른다.
 *      주문 탭을 처음 열 때 1회 — 열지 않으면 0회(아래 ⑦ · 한 번 연 탭은 마운트 유지라 재방문 재조회 없음).
 *   ⓒ 미체결로는 이 요구를 담을 수 없다. **취소된 주문은 정의상 미체결 목록에 없다** —
 *      「오늘 낸 주문 전체」는 취소·거부까지 남는 별도 표면이어야 한다.
 *
 * ⑥ 직접 URL 진입은 게이트가 받는다 (D-19 / C6)
 *   사이드바에서 숨겨져 있어도 주소창으로는 들어올 수 있다. 비로그인·매핑 없음은
 *   `<DmaGate>` 가 본문을 **대체**한다. 다만 게이트는 권한 장치가 아니다 — 실제 차단은
 *   relay `unauthorized` 와 middleware 로그인 벽이다(T-16-04). 게이트 분기에는 탭이 없다.
 *
 * ⑦ 4탭 셸 (quick-261006-pey D-1 · sketch 013 변형 A)
 *   ⓐ 메커니즘 정본은 `lib/use-url-tab.ts` — 종목상세 3탭과 **같은 훅**이다(`?tab=` 단일 진실 · pushState ·
 *      화이트리스트 밖은 기본 탭(현황) · 한 번 연 탭 마운트 유지 · 열지 않은 탭은 마운트 0). 이 파일에서
 *      pushState 를 직접 부르지 않는다.
 *   ⓑ 라벨 숫자 — 잔고 = 고른 계좌 미체결 · 주문 = 고른 계좌 오늘 주문(Phase 32 D-22 · D-23). 잔고는 relay
 *      컨텍스트만 읽으므로 조회가 아니다(미방문이어도 선다 · 계좌를 아직 못 골랐으면 `unfilledCountOf` 합) ·
 *      주문은 오늘 주문 카드 헤더 「N건」 과 같은 수(`onCountChange` — 미방문이면 카드가 없으니 숫자도 없다).
 *      0 이면 숫자를 생략한다.
 *   ⓒ Suspense 경계는 탭 영역(`MeTabs`)만 감싼다 — `/me` 는 정적 라우트라 `useSearchParams` 에 경계가 필요하다
 *      (Next 15 · `/trading` 관례). 제목 · 계정 카드는 경계 밖이라 서버 HTML 에 그대로 남는다(me.spec
 *      「서버 응답에 me-page」 계약). 폴백은 null — 스켈레톤으로 위장하지 않는다.
 *   ⓓ 패널 글자 크기 — shadcn `TabsContent` 기본 `text-sm` 이 옮겨 넣은 표면의 상속 글자 크기를 바꾸지 않도록
 *      패널에 `--t-base`(body 와 같은 값)를 둔다(내부 무변경 원칙).
 *   ⓔ 상태줄은 현황 탭 **안**이다(전 탭 공통 아님 — D-1 · 목업 A).
 */

import { Suspense, useEffect, useMemo, useState } from "react";
import type { PnlRange, RelayAccountState } from "@gh-radar/shared";

import { PageHeader } from "@/components/layout/page-header";
import {
  PNL_RANGE_LABEL,
  PnlPeriodControl,
  PnlReportView,
  pnlCaptionRangeOf,
  usePnlReport,
} from "@/components/pnl/pnl-report";
import { PAGE_WRAP, SECTION_COUNT } from "@/components/layout/page-layout";
import { AccountCard } from "@/components/me/account-card";
import { MeAccountChips } from "@/components/me/account-chips";
import { LimitChaserDefaultsSection } from "@/components/me/limit-chaser-defaults";
import { AccountPanel } from "@/components/orderbook/account-panel";
import { DmaGate, useDmaGateReason } from "@/components/trading/dma-gate";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StrategyStatusCard } from "@/components/trading/strategy-status-card";
import { TodayOrdersCard } from "@/components/trading/today-orders-card";
import { stockCodeOf } from "@/components/trading/vi-order-list";
import { useAuth } from "@/lib/auth-context";
import { fetchMyPnl } from "@/lib/pnl-api";
import { useIsinLabels } from "@/lib/isin-labels";
import { isActiveStrategy } from "@/lib/limit-chaser";
import { useNativeRefresh } from "@/lib/native/use-native-refresh";
import { useRelayContext } from "@/lib/relay-provider";
import { clearNavStallLog, readNavStallLog, type NavStallRecord } from "@/lib/router-transition";
import { priceIsinsOf, useSubscribedPriceOf } from "@/lib/use-available-krw";
import { orderPillOf, quotePillOf } from "@/lib/quote-state";
import { viAccountRunning } from "@/lib/use-relay-socket";
import {
  meAccountChoicesOf,
  meAccountOf,
  readMeAccount,
  readTradingAccount,
  writeMeAccount,
} from "@/lib/trading-layout";
import {
  URL_TAB_BAR_CLASS,
  URL_TAB_LIST_CLASS,
  URL_TAB_TRIGGER_CLASS,
  useUrlTab,
} from "@/lib/use-url-tab";
import { cn } from "@/lib/utils";

/**
 * 서버가 준 갱신시각(`AccountState.st`)을 `HH:MM:SS` 로 읽는다.
 *
 * 게이트웨이는 `YYYYMMDDHHMMSS` 를 주지만 구현/스텁에 따라 `HH:MM:SS` 로 오기도 한다.
 * **모르는 모양은 지어내지 않고 `null`** 을 돌려준다 — 없는 시각을 그리느니 칸을 비운다.
 */
export function formatServerTime(raw: string | undefined): string | null {
  if (raw === undefined || raw === "") return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 14) {
    return `${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 2)}:${digits.slice(2, 4)}:${digits.slice(4, 6)}`;
  }
  return null;
}

/**
 * 계좌 **전체** 중 가장 최근 갱신시각 (16-23).
 *
 * 16-23 이전에는 「마지막으로 프레임이 온 계좌」 단일 값의 `st` 를 그렸다. 그 필드가
 * 계좌 경계 사고의 원인이라 계약에서 제거됐으므로(CR-01) 여기서는 계좌 전체를 훑는다 —
 * 상태줄은 계좌 축이 없는 전역 표시라 「어느 계좌인가」가 아니라 **「가장 최근 언제
 * 반영됐나」**가 답이어야 한다. 계좌가 하나면 결과는 이전과 완전히 같다.
 *
 * ★ 비교는 **정규화 전** 값으로 한다 (GC-IN-03). `formatServerTime` 은 `HH:MM:SS` 로 자르며
 *   **날짜를 버리는데**, 날짜를 버린 뒤 비교하면 두 자리에서 최댓값이 뒤집힌다:
 *     - **자정 경계** — 전일 `23:59:00` 과 당일 `00:01:00` 이 있으면 `"23:59:00" > "00:01:00"`
 *       이라 **어제 값이 「가장 최근」으로 뽑힌다.**
 *     - **혼합 포맷** — 게이트웨이는 `YYYYMMDDHHMMSS` 를, 구현·스텁은 `HH:MM:SS` 를 준다.
 *       날짜를 버리면 날짜를 **아는** 값과 모르는 값이 같은 축에서 겨루게 된다.
 *   그래서 아래 `serverTimeKey` 로 **원문에서** 비교 키를 만들고(날짜 유무를 축으로 분리),
 *   승자를 고른 뒤 **그 승자의 원문에서** 표시 문자열을 뽑는다. 반환 계약(표시 문자열 ·
 *   값이 없으면 `null`)과 소비부(상태줄 C1)의 표시 형식은 그대로다 — 바뀌는 것은
 *   **어느 값을 고르는가**뿐이고, 모든 값이 `HH:MM:SS` 뿐이면 결과는 이전과 완전히 같다.
 */
export function latestAccountTime(
  states: ReadonlyMap<string, RelayAccountState>,
): string | null {
  let best: { key: ServerTimeKey; raw: string } | null = null;
  for (const state of states.values()) {
    const key = serverTimeKey(state.st);
    if (key === null) continue;
    if (best === null || isNewerServerTime(key, best.key)) best = { key, raw: state.st };
  }
  // 표시는 **승자의 원문**에서 뽑는다 — 고르기와 그리기가 같은 값을 본다.
  return best === null ? null : formatServerTime(best.raw);
}

/**
 * 비교용 키. `dated` 가 **첫 번째 축**이다 — 날짜를 아는 값이 모르는 값에 지면 안 된다.
 * `key` 는 제로패딩 숫자열이라 같은 축 안에서는 문자열 비교가 곧 시각 비교다.
 */
interface ServerTimeKey {
  /** 원문에 날짜가 실려 있는가(`YYYYMMDDHHMMSS`). */
  dated: boolean;
  /** 날짜가 있으면 14자리, 없으면 `HHMMSS` 6자리. */
  key: string;
}

/** 원문 → 비교 키. 모르는 모양은 `formatServerTime` 과 **같은 기준**으로 버린다. */
function serverTimeKey(raw: string | undefined): ServerTimeKey | null {
  if (raw === undefined || raw === "") return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 14) return { dated: true, key: digits.slice(0, 14) };
  if (digits.length === 6) return { dated: false, key: digits };
  return null;
}

/**
 * `a` 가 `b` 보다 최근인가.
 *
 * ★ 날짜를 아는 값이 **언제나** 이긴다. 둘을 같은 축에서 겨루게 할 방법이 없기 때문이다 —
 *   날짜 없는 `23:59:00` 이 오늘인지 어제인지 이 함수는 알 수 없고, 모르는 값을 오늘로
 *   가정하면 자정 직후마다 「가장 최근」이 어제로 뒤집힌다.
 */
function isNewerServerTime(a: ServerTimeKey, b: ServerTimeKey): boolean {
  if (a.dated !== b.dated) return a.dated;
  return a.key > b.key;
}

/**
 * 상태줄 (C1) — 시세 · 주문 · 상따 N건 · VI 가동/중지 · 반영 시각(N · VI 는 /me 계좌 칩이 고른 계좌 — Phase 32 D-21).
 * `accountNo` 가 없으면(계좌 목록 미수신) 전 계좌다(종전). 「계좌 N개」 칸은 없다 — 계좌는 탭 위 칩이 말한다.
 *
 * ★ 상태 문구는 `RELAY_STATE_LABELS` **단일 정본**을 쓴다(D-36). 화면마다 문구를 다시
 *   지으면 호가주문 탭은 「실시간」, My page 는 다른 말이 되어 같은 상태가 두 이름을 갖는다.
 * ★ 시세 · 주문 2축(Phase 26 D-01 · D-04 · 26-13 채택안 안 B)은 작업대 상태줄과 **같은 판정 함수**
 *   `quotePillOf` · `orderPillOf`(`lib/quote-state.ts`)를 쓴다. 시세 상태를 모르면 시세 필이 없고, 끊기면
 *   시세 필만 적색 「HH:MM:SS~ 멈춤」 이며 주문 필은 사용자 DMA 세션만 말한다. 점도 작업대와 같은 톤
 *   (정상 `--led-armed` · 진행/꺼짐 `--flat` · 끊김 `--destructive`)이다(채택안 메모 ④).
 */
function MeStatusBar({ accountNo }: { accountNo?: string }) {
  const { status, statusLabel, quoteState, subLimit, limitChasers, viSlots, accountStates } =
    useRelayContext();
  const labels = useIsinLabels();
  const quote = quotePillOf(quoteState, subLimit, subLimit === null ? undefined : labels.get(subLimit.i));
  const order = orderPillOf(status, statusLabel);
  const updatedAt = latestAccountTime(accountStates);
  // 켜진 전략 수 — 카드·사이드바와 같은 isActiveStrategy 기준(quick-260928-no0) · 고른 계좌로 거른다(D-21).
  const activeCount = limitChasers.filter(
    (c) => isActiveStrategy(c) && (accountNo === undefined || c.accountNo === accountNo),
  ).length;
  // 가동 판정은 `viAccountRunning` 한 함수다(현황 카드 요약 줄과 같은 답) — 고른 계좌의 (계좌, 거래소) 슬롯(Phase 32 D-18).
  const viRunning = viAccountRunning(viSlots, accountNo);

  return (
    <div
      data-slot="me-status-bar"
      data-status={status}
      aria-live="polite"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--muted)] px-[var(--s-3)] py-[var(--s-2)] text-[length:var(--t-caption)] text-[var(--muted-fg)]"
    >
      {quote !== null && (
        <span
          data-slot="me-quote"
          aria-live="polite"
          data-tone={quote.tone}
          title={quote.title ?? undefined}
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-[7px] shrink-0 rounded-full",
              quote.tone === "ok" ? "bg-[var(--led-armed)]" : "bg-[var(--destructive)]",
            )}
          />
          {quote.label}
          {quote.detail !== null && (
            <>
              {" "}
              <b
                className={cn(
                  "font-semibold",
                  quote.tone === "down" ? "text-[var(--destructive)]" : "text-[var(--fg)]",
                )}
              >
                {quote.detail}
              </b>
            </>
          )}
          {quote.srDetail !== null && <span className="sr-only"> {quote.srDetail}</span>}
        </span>
      )}
      <span data-slot="me-dma" className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span
          aria-hidden="true"
          data-tone={order.tone}
          className={cn(
            "size-[7px] shrink-0 rounded-full",
            order.tone === "ok" ? "bg-[var(--led-armed)]" : "bg-[var(--flat)]",
            // prefers-reduced-motion 은 globals.css 전역 규칙 + 로컬 가드로 끈다.
            order.pulse && "animate-pulse motion-reduce:animate-none",
          )}
        />
        {order.label}
        {order.detail !== null && (
          <>
            {" "}
            <b className="font-semibold text-[var(--fg)]">{order.detail}</b>
          </>
        )}
        {order.srDetail !== null && <span className="sr-only"> {order.srDetail}</span>}
      </span>
      <span>
        상따 <b className="font-semibold text-[var(--fg)]">{activeCount}건</b>
      </span>
      <span>
        VI <b className="font-semibold text-[var(--fg)]">{viRunning ? "가동" : "중지"}</b>
      </span>
      {/* 반영 시각은 **아는 경우에만** 그린다(위 `formatServerTime`). */}
      {updatedAt !== null && <span className="mono ml-auto">반영 {updatedAt}</span>}
    </div>
  );
}

/**
 * 미체결·잔고 행 → 그 종목의 작업대 카드(2026-09-27). 작업대 `?code=` 는 카드를 보장하고 펼친 채 머리 위로
 * 올린다(D-30 착지와 같은 경로). ISIN 이 KR 형식이 아니면 링크를 만들지 않는다 — 지어내지 않는다.
 * `accountNo` — 이 화면에서 고른 계좌(2026-12-02). 작업대 `?account=` 가 그 계좌로 바꾼 **뒤** 카드를 보장한다 —
 * 작업대 기억 계좌가 달라도 누른 행의 계좌 카드가 열린다. relay `accounts[]` 밖 계좌면 싣지 않는다(작업대가
 * 그 계좌로 바꿀 수 없어 착지가 보류된 채 남는다).
 */
export function tradingCardHref(isin: string, accountNo?: string): string | null {
  const code = stockCodeOf(isin);
  if (code === null) return null;
  return accountNo === undefined
    ? `/trading?code=${code}`
    : `/trading?code=${code}&account=${encodeURIComponent(accountNo)}`;
}

/** D-1 — 탭 순서 · 값 · 라벨 확정값(위 ①). 현황 → 잔고 → 주문 → 손익 → 설정(quick-261107-fbj — 설정을 맨 뒤로). */
const ME_TABS = [
  { v: "status", label: "현황" },
  { v: "accounts", label: "잔고" },
  { v: "orders", label: "주문" },
  // Phase 36 D-17 ② — 「손익」(개수 배지 없음 · 고른 계좌 한 벌의 일자별 실현손익).
  { v: "pnl", label: "손익" },
  { v: "settings", label: "설정" },
] as const;

type MeTabValue = (typeof ME_TABS)[number]["v"];

/** 화이트리스트(T-15-37) — 모듈 상수여야 한다(공용 훅 계약). */
const ME_TAB_VALUES: readonly MeTabValue[] = ME_TABS.map((t) => t.v);

/**
 * 패널 — 간격 12 는 D-08a 리듬 · 한 번 연 탭은 숨김으로 유지(T8) · 글자 크기는 body 값(위 ⑦ ⓓ).
 */
const ME_PANEL =
  "flex flex-col gap-[var(--s-3)] pt-[var(--s-3)] text-[length:var(--t-base)] data-[state=inactive]:hidden";

/**
 * 잔고 탭 라벨 숫자의 합 버전(위 ⑦ ⓑ) — 고른 계좌가 아직 없을 때만 쓴다. 계좌마다 미체결 수의 합. 각 계좌 패널 「미체결 (N)」 의 합과
 * 같다(`account-panel` 의 미체결 = `account.unf` 1:1). 목록 밖 계좌의 상태는 세지 않는다 — 그리지 않는 것을 세면
 * 라벨과 화면이 어긋난다.
 */
export function unfilledCountOf(
  accounts: readonly { accountNo: string }[],
  accountStates: ReadonlyMap<string, RelayAccountState>,
): number {
  let total = 0;
  for (const acct of accounts) total += accountStates.get(acct.accountNo)?.unf.length ?? 0;
  return total;
}

/** 탭 셸(위 ⑦ · Phase 36 부터 5탭). `useSearchParams` 를 읽으므로 Suspense 경계 안에서만 렌더한다. */
function MeTabs() {
  const { accounts, accountStates, status, limitChasers, journalRows } = useRelayContext();
  const tab = useUrlTab(ME_TAB_VALUES, "status");

  /*
    ── 계좌 칩 (위 ② · Phase 32 D-20) ── 고른 계좌 · 이 화면 기억값 · 작업대 기억 계좌.
    기억값은 마운트 **뒤** 효과에서 읽는다(하이드레이션 규약 — 렌더 중 localStorage 금지 · 작업대와 같은 규약).
  */
  const { user, isLoading: authLoading } = useAuth();
  const userId = user?.id ?? "";
  const [meAccountNo, setMeAccountNo] = useState("");
  const [savedMe, setSavedMe] = useState<string | null>(null);
  const [savedWorkbench, setSavedWorkbench] = useState<string | null>(null);
  /** 기억값을 읽은 사용자 — 아직 안 읽었으면(마운트 첫 커밋 · 사용자 전환 직후) null · 다른 id. */
  const [savedFor, setSavedFor] = useState<string | null>(null);
  useEffect(() => {
    setSavedMe(readMeAccount(userId));
    setSavedWorkbench(readTradingAccount(userId));
    setSavedFor(userId);
  }, [userId]);
  /**
   * 기억값을 지금 사용자 기준으로 읽었나(WR-06) — 읽기 전에 기본 선택을 하면 첫 칩으로 한 렌더 섰다가 기억 계좌로 바뀐다(네 탭이 엉뚱한
   * 계좌를 한 번 그린다). 인증 확인 중(사용자를 아직 모름)도 기다린다. 그동안 `shownAccountNo` 는 undefined — 기존 로딩 모양이다.
   * 작업대의 `layoutRestored` 와 같은 게이트다.
   */
  const savedRead = !authLoading && savedFor === userId;
  /**
   * 오늘 주문 카드가 올린 병합 행(REST 복원 ∪ 푸시)의 계좌 집합(Phase 32 D-23 · Pitfall 10). 주문 탭을 연 뒤에만
   * 채워진다 — 카드가 마운트돼야 복원 조회가 있다(조회 경로를 늘리지 않는다).
   */
  const [rowAccounts, setRowAccounts] = useState<readonly string[]>([]);
  /** 칩 목록 = `accounts[]` 순 + 전략 · 주문 행에만 있는 계좌(번호만 · 맨 뒤 — RESEARCH Pitfall 10). */
  const choices = useMemo(
    () =>
      meAccountChoicesOf(accounts, [
        ...limitChasers.map((c) => c.accountNo),
        ...journalRows.map((r) => r.accountNo),
        ...rowAccounts,
      ]),
    [accounts, limitChasers, journalRows, rowAccounts],
  );
  // 기본 선택(`meAccountOf`) — 이 화면 기억값 → 작업대 기억 계좌 → 이미 고른 값 → 첫 칩. 자동 선택은 저장하지 않는다.
  useEffect(() => {
    if (!savedRead) return;
    const next = meAccountOf(choices, savedMe, savedWorkbench, meAccountNo);
    if (next !== meAccountNo) setMeAccountNo(next);
  }, [savedRead, choices, savedMe, savedWorkbench, meAccountNo]);
  /** 칩을 **직접** 고른 경우 — 화면 · 이번 마운트 기억 · 기기별 저장 셋을 같이 바꾼다(작업대 키는 건드리지 않는다). */
  const pickMeAccount = (next: string): void => {
    setMeAccountNo(next);
    setSavedMe(next);
    writeMeAccount(userId, next);
  };
  /**
   * 카드에 내릴 계좌 — `accounts[]` 를 아직 모르면 거르지 않는다(undefined = 전 계좌 · 종전 모양). 게이트는
   * `choices.length` 가 아니라 `accounts.length` 다 — 행 계좌만으로 칩이 서면 `accounts[]` 도착 때 칩이 갈린다.
   */
  const shownAccountNo = accounts.length > 0 && meAccountNo !== "" ? meAccountNo : undefined;
  /*
    잔고 탭 계좌 패널의 현재가 — 작업대 · 수동주문과 같은 규칙 한 벌(`holdingQuotePrice` · KRX → NXT · 36 WR-05).
    주문가능 요약 줄(D-11)이 시장가(price 0) 매수 미체결을 이 값으로 세고, 잔고 평가도 같은 값을 쓴다 — 한 계좌에
    「주문가능」 이 두 숫자가 되지 않게. 이 화면에는 그 종목 카드가 없으므로 잔고 탭이 열려 있는 동안 고른 계좌의 보유 ·
    시장가 매수 미체결 ISIN 을 직접 price 레벨로 구독하고, 구독 뒤 새로 온 시세만 쓴다(36 WR-02 R2 — 작업대에서 넘어온
    굳은 옛 시세로 평가 · 손익을 그리지 않는다). 시세가 아직 없으면 undefined(미체결은 0 · 평가 「—」 · 종전과 같다).
  */
  const shownAccount = shownAccountNo !== undefined ? (accountStates.get(shownAccountNo) ?? null) : null;
  const priceIsins = useMemo(() => priceIsinsOf(shownAccount), [shownAccount]);
  const priceOf = useSubscribedPriceOf(priceIsins, tab.active === "accounts");
  /**
   * 설정 탭 서버(Phase 32 D-24 · S8′) — 고른 계좌의 서버키 · 같은 서버의 다른 계좌 번호(`accounts[]` 순 · 캡션 안내).
   * 목록 밖 계좌는 서버키가 없어 둘 다 비고(키 "" 칸 · 새 relay 에서는 「불러오는 중」 잠금이 fail-safe), 목록 밖
   * 계좌는 같은 서버 안내에 들어가지 않는다(서버키를 모른다).
   */
  const settingsServerKey = choices.find((c) => c.accountNo === meAccountNo)?.serverKey;
  const sameServerAccountNos = useMemo(
    () =>
      settingsServerKey
        ? accounts
            .filter((a) => a.serverKey === settingsServerKey && a.accountNo !== meAccountNo)
            .map((a) => a.accountNo)
        : [],
    [accounts, settingsServerKey, meAccountNo],
  );
  /**
   * 설정 탭 저장 비행 · 대기열(Pitfall 12 · S13 잠금) — 그동안 계좌 칩 줄을 잠근다. 설정 탭을 열기 전에는 섹션이 없어
   * false 다. 「이 계좌 끄기」 대기는 잠그지 않는다(끄기는 계좌 인자를 실어 보내 전환해도 귀속이 안 깨진다 · S5′).
   */
  const [settingsBusy, setSettingsBusy] = useState(false);
  /* null = 주문 탭 미방문(카드 없음) — 숫자를 그리지 않는다. */
  const [ordersCount, setOrdersCount] = useState<number | null>(null);

  const countOf = (v: MeTabValue): number | null => {
    if (v === "accounts") {
      // 잔고 탭이 그리는 것과 같은 게이트(`shownAccountNo`) — 라벨과 화면이 어긋나지 않게.
      return shownAccountNo === undefined
        ? unfilledCountOf(accounts, accountStates)
        : (accountStates.get(shownAccountNo)?.unf.length ?? 0);
    }
    if (v === "orders") return ordersCount;
    return null;
  };

  return (
    <>
    {/*
      S13 — 계정 카드 아래 · 탭 줄 위. `accounts[]` 를 받은 뒤에만 마운트한다(계좌 0 = 줄 없음 · 높이 0 · 깜빡임 없음).
      칩 줄 ↔ 탭 줄 간격 12 는 `me-page` 의 gap 이 준다(이 Fragment 의 두 자식이 그 flex 열의 형제다).
    */}
    {accounts.length > 0 && (
      <MeAccountChips
        choices={choices}
        accountNo={meAccountNo}
        onChange={pickMeAccount}
        locked={settingsBusy}
        lockedTitle="저장 중에는 계좌를 바꿀 수 없어요"
      />
    )}
    <Tabs value={tab.active} onValueChange={tab.select} className="flex-col gap-0">
      {/*
        sticky 탭 바 — 클래스 정본은 공용 훅 모듈, 배경만 여기서(라이트 회색 본문면 `--surface` · P-2).
        ★ 좌우 bleed(`-mx/px` — 본문 패딩 상쇄)는 끈다. 그 상쇄는 폭 제한 없는 종목상세용이고, /me 는 PAGE_WRAP 900
          열 안이라 상쇄하면 기준선이 카드 가장자리보다 좌우 8~24px 삐져나간다(목업 A `.tabs4` 는 열 폭 그대로).
      */}
      <div
        ref={tab.tabBarRef}
        className={cn(
          URL_TAB_BAR_CLASS,
          "mx-0 px-0 md:mx-0 md:px-0 lg:mx-0 lg:px-0 bg-[var(--surface)]",
        )}
      >
        <TabsList variant="line" aria-label="My page 탭" className={URL_TAB_LIST_CLASS}>
          {ME_TABS.map((t) => {
            const count = countOf(t.v);
            return (
              <TabsTrigger key={t.v} value={t.v} className={URL_TAB_TRIGGER_CLASS}>
                {t.label}
                {count !== null && count > 0 && (
                  <span data-slot="me-tab-count" className={SECTION_COUNT}>
                    {count}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>

      <TabsContent
        value="status"
        data-testid="me-tab-panel-status"
        forceMount={tab.keepMounted("status")}
        className={ME_PANEL}
      >
        <MeStatusBar accountNo={shownAccountNo} />
        <StrategyStatusCard accountNo={shownAccountNo} />
      </TabsContent>

      <TabsContent
        value="accounts"
        data-testid="me-tab-panel-accounts"
        forceMount={tab.keepMounted("accounts")}
        className={ME_PANEL}
      >
        {shownAccountNo === undefined ? (
          /*
            `ready` 이전에는 빈 계좌 목록이 정상이다(`RelayAccount` 주의). 「계좌 없음」이
            아니라 「아직 모른다」이므로 빈 상태가 아니라 로딩으로 말한다. 계좌 목록은 왔지만 기본 칩이 아직
            안 정해진 한 박자(효과 전)도 같다 — 빈 계좌 패널(「미체결 없음」)을 한 번 비추지 않는다.
          */
          <MeAccountsLoading slot="me-accounts-loading" />
        ) : (
          /*
            고른 계좌 한 벌(Phase 32 D-22). 계좌는 탭 위 칩이 말하므로 패널 머리 줄(「계좌 · 번호 · 상품명」)을
            머리 생략 prop 으로 지운다 — 같은 계좌번호를 두 번 보이지 않는다. 고른 계좌가 `accountStates` 에
            없으면(목록 밖 · 상태 미수신) `account` null → 미체결 · 잔고 모두 기존 빈 문구다.
            `stack` — 900 폭 카드에서 ≥1280 2열이면 칸마다 표 영역이 약 419px 로 미체결 439 · 잔고 444
            최소폭보다 좁아 두 표가 가로 스크롤된다. 좁은 컨테이너를 호출부가 알려 주는 account-panel 의 기존
            장치다(위 ④ · quick-260926-o2u).
          */
          <section
            data-slot="me-account-card"
            data-account-no={shownAccountNo}
            className="overflow-hidden rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--card)]"
          >
            <AccountPanel
              selectedAccountNo={shownAccountNo}
              accountName={choices.find((c) => c.accountNo === shownAccountNo)?.name}
              account={accountStates.get(shownAccountNo) ?? null}
              status={status}
              stack
              hideAccountHeader
              priceOf={priceOf}
              stockHref={(isin) =>
                tradingCardHref(
                  isin,
                  accounts.some((a) => a.accountNo === shownAccountNo) ? shownAccountNo : undefined,
                )
              }
            />
          </section>
        )}
      </TabsContent>

      <TabsContent
        value="orders"
        data-testid="me-tab-panel-orders"
        forceMount={tab.keepMounted("orders")}
        className={ME_PANEL}
      >
        {/*
          「오늘 낸 주문」(위 ⑤ ⓑ·ⓒ) — 조회는 계좌 축 없이 1회, 표시는 고른 계좌의 평탄 목록(Phase 32 D-23).
          이 탭을 처음 열 때 마운트 = 조회 1회. 카드가 행 계좌 집합을 올려 칩 목록 합집합에 더한다(setter 는 안정
          참조라 카드 효과를 다시 돌리지 않는다).
        */}
        <TodayOrdersCard
          onCountChange={setOrdersCount}
          accountNo={shownAccountNo}
          onRowAccountsChange={setRowAccounts}
        />
      </TabsContent>

      <TabsContent
        value="settings"
        data-testid="me-tab-panel-settings"
        forceMount={tab.keepMounted("settings")}
        className={ME_PANEL}
      >
        {/* Phase 27 D-10 — 상따 기본설정(42/84). DMA 게이트 분기에는 없다. Phase 32 D-24 — 서버 = 고른 계좌의 서버키
            (위 `settingsServerKey` — 서버키 칩 · 서버 캡션 · 그 서버 84 · 그 서버로 42).
            `key` = 서버(WR-04) — 저장 기계(직전 84 · 실패 · 거부 원문 · 대기열)는 서버 하나의 것이다. 계좌 칩으로 서버가 바뀌면 새로
            시작한다 — 남겨 두면 두 서버 84 의 차이가 「저장 성공」 플래시로 읽히고 A 서버 거부 원문이 B 서버 화면에 선다. */}
        <LimitChaserDefaultsSection
          key={settingsServerKey ?? ""}
          serverKey={settingsServerKey}
          sameServerAccountNos={sameServerAccountNos}
          onBusyChange={setSettingsBusy}
        />
        {/* quick-261107-fbj — 설정 탭은 매매 설정만. 돌파 알림음 카드는 제거(소리도 꺼짐) · 앱 푸시 기기 관리는
            계정 카드의 「매매 알림」 종(시트/팝오버)으로 옮겼다(스케치 030 A). */}
      </TabsContent>

      <TabsContent
        value="pnl"
        data-testid="me-tab-panel-pnl"
        forceMount={tab.keepMounted("pnl")}
        className={ME_PANEL}
      >
        {/* Phase 36 D-17 ② — 고른 계좌 한 벌. 계좌 미정이면 잔고 탭과 같은 로딩 상자(빈 상태로 말하지 않는다). */}
        {shownAccountNo === undefined ? (
          <MeAccountsLoading slot="me-pnl-accounts-loading" />
        ) : (
          <MePnlTab accountNo={shownAccountNo} />
        )}
      </TabsContent>
    </Tabs>
    </>
  );
}

/** 계좌 미정 상자 — 잔고 · 손익 탭 공용(「계좌 없음」 이 아니라 「아직 모른다」 · 로딩으로 말한다). */
function MeAccountsLoading({ slot }: { slot: string }) {
  return (
    <p
      data-slot={slot}
      aria-busy="true"
      className="rounded-[var(--r-lg)] border border-dashed border-[var(--faint)] px-[var(--s-4)] py-[var(--s-5)] text-center text-[length:var(--t-sm)] text-[var(--muted-fg)]"
    >
      계좌 정보를 불러오는 중이에요…
    </p>
  );
}

/**
 * 「손익」 탭 본문(Phase 36 D-17 ② · UI-SPEC ⑤b). 기간은 탭 안 로컬 상태(기본 30일 · 주소에 싣지 않는다 — `?tab=` 훅과
 * 섞지 않는다). 계좌 · 기간이 바뀌면 다시 받고(로딩 → 카드 새로 섬 = 펼침 기본 복원), 묶음 머리 없는 카드 1장으로 그린다.
 * 어드민 권한 분기 없음 — 내 계좌만(server 가 가시성으로 거른다).
 */
function MePnlTab({ accountNo }: { accountNo: string }) {
  const [range, setRange] = useState<PnlRange>("30");
  const { status, report, retry } = usePnlReport(`${accountNo}|${range}`, () => fetchMyPnl(accountNo, range));
  const cap = pnlCaptionRangeOf(range, report);
  return (
    <div data-slot="me-pnl" className="flex min-w-0 flex-col gap-4">
      <PnlPeriodControl range={range} onChange={setRange} from={cap.from} to={cap.to} />
      <PnlReportView status={status} report={report} rangeLabel={PNL_RANGE_LABEL[range]} onRetry={retry} />
    </div>
  );
}

export function MeClient() {
  const gateReason = useDmaGateReason();
  const { probeNow } = useRelayContext();
  // D-16 — relay 재탐침. 계좌·잔고·미체결은 relay 푸시라 죽은 소켓만 다시 연다.
  useNativeRefresh(probeNow);

  if (gateReason !== null) {
    // D-08 — 계정 카드는 DMA 게이트 화면에서도 보인다. 미매핑 사용자도 로그아웃·테마 전환·매매 알림 기기 관리를
    // 앱에서 사이드바 드로어를 열지 않고 할 수 있어야 한다(quick-261107-fbj). 탭은 없다(D-1).
    return (
      <div className={PAGE_WRAP}>
        <AccountCard />
        <DmaGate reason={gateReason} surface="전략·잔고·미체결" />
      </div>
    );
  }

  return (
    // 본문 900 · 가운데(quick-260926-o2u D3). 간격은 D-08a 의 12 를 유지한다(twMerge 가 gap 을 덮는다).
    <div data-slot="me-page" className={cn(PAGE_WRAP, "gap-[var(--s-3)]")}>
      {/* 탭 루트라 뒤로가기 없음(quick-260926-o2u D2). */}
      <PageHeader title="My page" description="전략 현황 · 미체결 · 잔고" />

      {/* D-08a — 계정 카드 아래 16 여백 = 컨테이너 gap 12 + mb-1 4. 계정 카드는 탭 위 공통(위 ①). */}
      <div className="mb-1">
        <AccountCard />
      </div>

      {/* 위 ⑦ ⓒ — 경계는 탭 영역만. 제목 · 계정 카드는 서버 HTML 에 남는다. 폴백 null(스켈레톤 위장 금지). */}
      <Suspense fallback={null}>
        <MeTabs />
      </Suspense>

      <NavStallLogSection />
    </div>
  );
}

/**
 * 「이동 멈춤 기록」(debug ios-resume-sidebar-stall) — 메뉴를 눌렀는데 몇 초(`NAV_STALL_MS`) 넘게 안 넘어가 앱이 스스로 다시 연 기록.
 * 기기 localStorage 에만 있다(`lib/router-transition.ts`). 기록이 없으면 아무것도 그리지 않는다. 원인 확정용 증거라 접어 둔다.
 * 마운트 뒤에 읽는다 — 서버 HTML 에는 없다(하이드레이션 불일치 방지).
 */
function NavStallLogSection() {
  const [records, setRecords] = useState<NavStallRecord[]>([]);
  useEffect(() => {
    setRecords(readNavStallLog());
  }, []);
  if (records.length === 0) return null;
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)}초`;
  return (
    <details
      data-slot="nav-stall-log"
      className="rounded-[16px] bg-[var(--card)] px-4 py-3 text-[length:var(--t-sm)] text-[var(--fg)]"
    >
      <summary className="cursor-pointer font-semibold">이동 멈춤 기록 {records.length}건</summary>
      <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
        {[...records].reverse().map((r) => (
          <li
            key={`${r.at}-${r.to}`}
            className="mono break-all text-[12px] leading-snug text-[var(--muted-fg)]"
          >
            {new Date(r.at).toLocaleString("ko-KR", { hour12: false })} · {r.from} → {r.to} · 대기{" "}
            {sec(r.waitedMs)}
            {r.taps !== undefined && r.taps > 1 ? ` · 탭 ${r.taps}회` : ""} · 복귀 후 {r.sinceResumeMs === null ? "—" : sec(r.sinceResumeMs)} ·{" "}
            {r.online ? "온라인" : "오프라인"}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="mt-2 text-[12px] text-[var(--muted-fg)] underline"
        onClick={() => {
          clearNavStallLog();
          setRecords([]);
        }}
      >
        기록 지우기
      </button>
    </details>
  );
}
