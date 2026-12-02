'use client';

/**
 * ViSettingsRows — `/trading` 작업대의 **VI 설정 2줄** (UI-SPEC §레이아웃 계약 3 · E2,
 * TRADE-08 · D-05 · D-27). 정본은 상단 정리 목업 `260923-bjb-mockup.html` 의 `.visets` · `.virow`
 * 다. VI 패널(`vi-trigger-strip.tsx`) 「더보기」 펼침 안에 선다.
 *
 * ① 무엇을 그리는가
 *   거래소당 한 줄 — 줄 = 거래소 태그 · on/off 스위치(`run`) · 「상승률」 % · 「금액」 만원 ·
 *   더티면 줄 끝 「수정」. 줄 바로 아래 보조 줄(`vi-mcap-row` · quick-261202-r2d · 스케치 035 B)이 「시총 [200]억
 *   이상만 · 0이면 끔」 — 같은 폼 · 같은 「수정」 으로 나가고 원래 줄을 밀지 않는다. 본문(`@container/wb`) 830 미만은 KRX·NXT 가 위아래로 쌓이고, 830
 *   이상은 한 줄에 나란히(2열 · 세로 구분선) 선다. 경계 정본은 `globals.css` §2.2b.
 *   가동 상태는 스위치가 말한다 — 색·위치와 `aria-checked` · `aria-label` 「VI {EX} 중지|시작」.
 *   ★ **계좌 셀렉터는 줄에 없다** — 계좌는 상태줄이 고르고 prop 으로 내려온다(Q-1 채택값, 18-11).
 *
 * ② ★ 줄의 거래소가 곧 `vi.set` 의 거래소다 (Pitfall 8)
 *   Phase 17 까지는 고정 거래소 상수 하나를 캡션·송신·요약이 함께 읽었다. 이제 거래소는
 *   **줄의 prop** 이고, 송신부가 그 prop 을 그대로 싣는다. 고정 값이 한 곳이라도 남으면 NXT
 *   줄의 「수정」이 KRX 전략을 덮는다 — 사용자는 NXT 를 고쳤다고 믿고 KRX 에서 다른 금액으로
 *   무인 매수가 나간다.
 *   ★ 두 줄은 값이 완전히 같아도 **서로 다른 전략 슬롯**이다. 폼·기준선·전송 잠금·에코 상관을
 *     줄 인스턴스마다 따로 든다 — 상위에서 에코를 받아 나눠 주는 구조를 만들지 않는다
 *     (Pitfall 9 와 같은 이유: 분배 로직이 상관의 두 번째 벌이 된다).
 *
 * ③ ★ 값은 자동 반영되지 않는다 (Phase 16 D-07 승계)
 *   상승률·금액을 바꾸면 줄이 더티가 되고 줄 끝 「수정」을 눌러야 `SetVITriggerReq(11)` 이
 *   나간다. **`run` 은 그때 현재값 그대로** 실린다. 디바운스도 지연 전송도 없다.
 *
 * ④ ★ 시작/중지만 확인 다이얼로그 (Phase 16 D-07 · T-16-10)
 *   스위치는 바로 보내지 않는다 — 사람 확인 없이 주문이 나가기 시작하는 유일한 조작이다.
 *   다이얼로그 규율(기본 포커스 = 취소/닫기, `showCloseButton={false}`, 요약에 계좌·금액·
 *   상승률·거래소)은 `ViConfirmDialog` 한 곳에 있다.
 *
 * ⑤ ★ 제출 후 즉시 재활성하지 않는다 — 그리고 **타이머는 잠금을 풀 뿐 아무것도 다시 보내지
 *   않는다** (T-16-10). 에코(61) 전에는 「수정」이 「반영 중…」+disabled, 스위치는 pending.
 *   3초 안에 에코가 없으면 잠금을 풀고 줄 아래에 「미반영」을 말한다 — 서버는 거부를 응답
 *   코드로 주지 않으므로 **에코가 오지 않는 것이 곧 거부**다. 더티 값은 그대로 둔다.
 *   ★ `send` 가 `false`(보내지 **못함**)면 잠그지 않는다 (GC-WR-06).
 *
 * ⑥ ★ 에코 규율 (D-27 · CR-01)
 *   에코가 오면 기준선을 덮고 더티를 지운다 — 다른 단말의 에코가 더티를 덮어도 따로 알리지 않는다
 *   (2026-09-29 「다른 단말에서 변경됨」 고지 제거 · 값이 화면에 보인다). 빈 61(`null`, 미등록)은
 *   사용자의 입력을 지우지 않는다.
 *
 * ⑦ ★ 단위 (「한 번 더 곱하면 1만 배 주문」)
 *   폼은 만원, 와이어는 원이다. 변환은 `manwonToKrw`/`krwToManwon`(`lib/vi-alert.ts`) 뿐이다.
 *   이 파일에 만원 곱셈을 인라인으로 쓰지 않는다.
 *
 * ⑧ ★ LOCKED 색 규칙 (UI-SPEC §Color)
 *   가동 스위치의 빨강 채움은 `--up`(가격 방향 축)이지 `--destructive` 가 아니다. 두 값이 같으므로
 *   다이얼로그의 「중지」는 테두리형, 「시작」만 `--up` 채움이다.
 *
 * ⑨ ★ Phase 32 D-18 — 행 = 고른 계좌의 (계좌, 거래소) 슬롯 · 숨은 계좌 행은 마운트 유지
 *   행은 세션 계좌(`accounts[]`) × KRX · NXT 를 `${계좌}|${거래소}` 키로 전부 마운트하고 상단 줄에서 고른 계좌의 두 행만
 *   보인다(작업대 카드 숨김 주차와 같은 「버리지 않는다」 규율). 그래서 저장 안 한 편집(더티)이 계좌 전환을 견딘다 — 다시
 *   고르면 그대로다. 행의 서버 값은 `viSlotOf(viSlots, 계좌, 거래소)`(키 부재 = 모름 · null = 미등록 빈 행 · 객체 = 등록)이고
 *   그 행이 보내는 `vi.set` 의 계좌는 **그 행의 계좌**다 — 미등록 행을 저장하면 그 계좌 슬롯으로 등록된다.
 *   계좌 목록이 비었거나 고른 계좌가 목록 밖이면 고른 계좌(공란이면 잠긴 행) 두 행을 그대로 그린다(종전 빈 모양).
 *
 *   Phase 32 D-18 — 계좌별 슬롯이라 옮기기가 없다(같은 거래소에 다른 계좌로 저장 = 그 계좌의 새 슬롯).
 *
 * ⑩ ★ `vi.set` 거부는 보낸 (계좌, 거래소) 행에만 선다 (UI-SPEC S12 error)
 *   relay 거부(`src "Relay"` · `kind "vi.set"` — 소유 세션 · 계좌 대조)와 서버 54(`src "SetVITrigger"`)는 거래소 축이 없다.
 *   그래서 이 섹션이 최근 송신의 (계좌, 거래소)를 기억해 두고, 새 거부를 계좌가 맞는 **가장 최근 송신** 행에 귀속한다(판정은
 *   `isViSetRejection` 하나). 행은 아직 답(에코)을 못 받은 송신이 있을 때만 받아 잠금을 풀고 기존 VI 오류 문구(`ViServerErrorLine`
 *   · 출처 배지 + 원문)를 그 행 아래에 보인다. 다음 송신이나 에코가 지운다. 작업대 VI 패널의 한 자리 경보는 그대로다(패널이
 *   접혀도 보이는 자리).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MAX_VI_MIN_MCAP_EOK, VI_DEFAULT_MIN_MCAP_EOK, serverMsgBadge } from '@gh-radar/shared';
import type {
  RelayAccount,
  RelayExchange,
  RelayViOrderItem,
  RelayViSetMsg,
  RelayViTrigger,
} from '@gh-radar/shared';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ExchangeTag } from '@/components/trading/vi-order-list';
import { MAX_VI_ORDER_AMOUNT_MANWON, krwToManwon, manwonToKrw } from '@/lib/vi-alert';
import { useRelayContext } from '@/lib/relay-provider';
import {
  VI_EXCHANGES,
  viSlotOf,
  type RelayServerMessageEntry,
  type RelayViSlots,
} from '@/lib/use-relay-socket';
import type { ViServerError } from '@/lib/use-vi-server-error';
import { cn } from '@/lib/utils';

const NUM = new Intl.NumberFormat('ko-KR');

/* ───────────────────────── 승계 상수 (Phase 16 옛 VI 설정 카드 · 18-13 삭제) ───────────────────────── */

/**
 * 전송 후 잠금을 푸는 상한(ms). WinForms `RespTimeoutMs` 와 **같은 값**이다.
 * ★ 이 타이머는 잠금을 풀 뿐 **아무것도 다시 보내지 않는다**(⑤).
 */
export const VI_ACK_TIMEOUT_MS = 3_000;

/** WinForms `VITrigger` 초기 상태값 이식 — 금액 1,000만원 · 상승률 22%. */
export const VI_DEFAULT_AMOUNT_MANWON = 1_000;
export const VI_DEFAULT_CHECK_RATE = 22;

/**
 * 금액 상한 안내 문구 — **잘린 이유**를 말한다 (WR-07). 상한값의 정본은 `@gh-radar/shared`
 * 의 원 단위 상수이고, `vi-alert.ts` 가 만원으로 유도한 값을 쓴다 — 숫자를 여기 다시 적지 않는다.
 */
export const VI_AMOUNT_LIMIT_MESSAGE = `주문금액은 최대 ${NUM.format(MAX_VI_ORDER_AMOUNT_MANWON)}만원까지 넣을 수 있어요`;

/** `vi.set` 이 **나가지 못했을 때**의 문구 (GC-WR-06). */
export const VI_SET_SEND_FAILED_TEXT =
  '연결이 끊겨 설정을 보내지 못했어요. 연결이 복구된 뒤 다시 눌러 주세요.';

/** 3초 안에 에코가 없을 때 — 기존 VI 화면 상태줄 문구 그대로(신규 문구 없음, E2 error). */
export const VI_ACK_TIMEOUT_TEXT = '미반영 · 서버 응답을 기다리고 있어요';

/** 「수정」 보조 설명 — VI 줄 더티 바 기존 문구 유지(UI-SPEC §Copywriting). */
export const VI_DIRTY_HINT = '「수정」을 눌러야 반영돼요 · 가동 상태(run)는 그대로 유지돼요';

/**
 * `vi.set` 거부인가 (⑩) — relay 자기 거부(`src "Relay"` · `kind "vi.set"`)와 서버 54 `SetVITrigger` 의 ERROR 만.
 * ★ 동등 비교만 한다(`RelayServerMsg.src` · `kind` 규율). `Account` · `VITrigger` 통지는 행의 송신 답이 아니다.
 */
export function isViSetRejection(msg: Pick<RelayServerMessageEntry, 'lv' | 'src' | 'kind'>): boolean {
  if (msg.lv !== 'ERROR') return false;
  return (msg.src === 'Relay' && msg.kind === 'vi.set') || msg.src === 'SetVITrigger';
}

/** 행에 귀속한 거부 1건 — `seq` 가 바뀔 때만 행이 새 사건으로 읽는다. */
interface ViSlotRejection {
  slotKey: string;
  seq: number;
  error: ViServerError;
}

/* ───────────────────────────── 순수 조각 ───────────────────────────── */

/** 줄 폼이 다루는 값 3개. `null` 은 **공란**이다(0 이 아니다 — 공란이면 「수정」이 잠긴다). */
interface ViRowForm {
  /** 정수 %. */
  checkRate: number | null;
  /** **만원 단위**. 와이어(원)로는 `manwonToKrw` 를 통해서만 나간다. */
  amountManwon: number | null;
  /**
   * 시총 하한 — **억 원**(0 = 끔 · quick-261202-r2d · 스케치 035 B). 와이어 단위 그대로라 변환이 없다.
   * 공란(`null`)은 0 으로 접지 않는다 — 0 은 「필터 끔」 이라 뜻이 다르다.
   */
  minMcapEok: number | null;
}

type ViRowField = keyof ViRowForm;

const DEFAULT_FORM: ViRowForm = {
  checkRate: VI_DEFAULT_CHECK_RATE,
  amountManwon: VI_DEFAULT_AMOUNT_MANWON,
  minMcapEok: VI_DEFAULT_MIN_MCAP_EOK,
};

/** 서버 에코 → 줄 폼. `null`/`undefined` 는 폼을 만들지 않는다(⑥ — 호출부가 거른다). */
function formFromServer(server: RelayViTrigger): ViRowForm {
  return {
    checkRate: server.checkRate,
    amountManwon: krwToManwon(server.orderAmountKrw),
    minMcapEok: server.minMcapEok,
  };
}

/** 두 값의 차이 필드 집합. 라벨 접두와 개수가 **같은 계산**을 쓴다. */
function dirtyFieldsOf(form: ViRowForm, base: ViRowForm): ReadonlySet<ViRowField> {
  const out = new Set<ViRowField>();
  if (form.checkRate !== base.checkRate) out.add('checkRate');
  if (form.amountManwon !== base.amountManwon) out.add('amountManwon');
  if (form.minMcapEok !== base.minMcapEok) out.add('minMcapEok');
  return out;
}

/** 입력 문자열에서 숫자만 남긴다. 숫자가 하나도 없으면 **공란(null)** 이다. */
export function parseDigits(raw: string): number | null {
  const digits = raw.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
  return digits.length === 0 ? null : Number(digits);
}

/** 중지 확인 요약용 — 아직 살아 있는(미체결) VI 주문인가. 중지해도 **유지**된다. */
function isLiveViOrder(item: RelayViOrderItem): boolean {
  return item.state === 'Pending' || item.state === 'Accepted' || item.state === 'Cancelling';
}

type ViSubmitResult = 'sent' | 'blocked' | 'failed';

/* ───────────────────────────── 2줄 ───────────────────────────── */

export interface ViSettingsRowsProps {
  /**
   * VI (계좌, 거래소) 슬롯 (Phase 32 D-17 · relay `vi.slot`). 행마다 `viSlotOf` 로 고른다 —
   * 키 부재 = 미조회 / `null` = 미등록 / 객체 = 등록됨(3상태를 뭉개지 않는다).
   */
  viSlots: RelayViSlots;
  /** 세션 계좌 목록 — 행을 계좌마다 마운트한다(숨은 계좌 행의 더티 보존 · ⑨). 이름 조회도 여기서 한다. */
  accounts: readonly RelayAccount[];
  /**
   * 상단 줄에서 고른 계좌 — 이 계좌의 KRX · NXT 두 행만 보인다(D-18). 비어 있으면 행이 잠긴다
   * (계좌 없는 `vi.set` 은 서버가 버린다).
   */
  accountNo: string;
  /** 고른 계좌의 이름 — 계좌 목록에 이름이 없을 때의 보조값. */
  accountName?: string;
  /** 세션이 준비되지 않았다(`status !== 'ready'`). */
  disabled?: boolean;
  /** 중지 확인 요약의 「오늘 VI 주문」·「미체결」 — 행의 (계좌, 거래소)로 걸러 센다. */
  viOrders?: readonly RelayViOrderItem[];
  /** 전송한 프레임 알림(로그용). */
  onSent?: (msg: RelayViSetMsg) => void;
  /** 모든 슬롯 행(숨은 계좌 행 포함) 더티 개수의 **합** — 상위 이탈 경고 게이트. */
  onDirtyCountChange?: (count: number) => void;
  className?: string;
}

/** 행 슬롯 키 — 더티 합 · React key 가 같은 한 벌을 쓴다. */
function rowSlotKey(accountNo: string, exchange: RelayExchange): string {
  return `${accountNo}|${exchange}`;
}

export function ViSettingsRows({
  viSlots,
  accounts,
  accountNo,
  accountName,
  disabled = false,
  viOrders = [],
  onSent,
  onDirtyCountChange,
  className,
}: ViSettingsRowsProps) {
  const [dirtyBySlot, setDirtyBySlot] = useState<Readonly<Record<string, number>>>({});

  const handleRowDirty = useCallback((slotKey: string, count: number) => {
    setDirtyBySlot((prev) => ((prev[slotKey] ?? 0) === count ? prev : { ...prev, [slotKey]: count }));
  }, []);

  const total = Object.values(dirtyBySlot).reduce((sum, n) => sum + n, 0);
  useEffect(() => {
    onDirtyCountChange?.(total);
  }, [total, onDirtyCountChange]);

  /* ── `vi.set` 거부 귀속 (⑩) ── */
  const { messages } = useRelayContext();
  /** 최근 송신의 (계좌, 거래소) — 최신이 뒤. 슬롯당 1개 · 거부 귀속에만 쓴다. */
  const sentRef = useRef<{ slotKey: string; accountNo: string }[]>([]);
  const handleSent = useCallback(
    (msg: RelayViSetMsg) => {
      const slotKey = rowSlotKey(msg.accountNo, msg.exchange ?? 'KRX');
      sentRef.current = [
        ...sentRef.current.filter((s) => s.slotKey !== slotKey),
        { slotKey, accountNo: msg.accountNo },
      ].slice(-8);
      onSent?.(msg);
    },
    [onSent],
  );
  const [rejection, setRejection] = useState<ViSlotRejection | null>(null);
  /** 이미 본 최신 통지 — 마운트 전 통지는 이 섹션의 송신 답이 아니다(relay 는 최신을 index 0 에 둔다). */
  const seenMsgRef = useRef<RelayServerMessageEntry | null>(messages[0] ?? null);
  const rejectionSeqRef = useRef(0);
  useEffect(() => {
    if (messages.length === 0) return;
    const seen = seenMsgRef.current;
    const idx = seen === null ? -1 : messages.indexOf(seen);
    const fresh = idx < 0 ? messages : messages.slice(0, idx);
    seenMsgRef.current = messages[0];
    for (const msg of [...fresh].reverse()) {
      if (!isViSetRejection(msg)) continue;
      // 계좌가 맞는 가장 최근 송신 — 거부가 계좌를 싣지 않으면(전송 실패 등) 가장 최근 송신.
      const target = [...sentRef.current].reverse().find((s) => msg.a === '' || msg.a === s.accountNo);
      if (target === undefined) continue;
      sentRef.current = sentRef.current.filter((s) => s !== target);
      rejectionSeqRef.current += 1;
      setRejection({ slotKey: target.slotKey, seq: rejectionSeqRef.current, error: { text: msg.m, src: msg.src } });
    }
  }, [messages]);

  /** 마운트할 계좌 — 세션 계좌 전부 + (목록 밖이면) 고른 계좌. 목록이 비면 고른 계좌 하나(종전 빈 모양). */
  const rowAccounts = accounts.some((a) => a.accountNo === accountNo)
    ? accounts.map((a) => a.accountNo)
    : [...accounts.map((a) => a.accountNo), accountNo];

  return (
    <section
      data-slot="vi-settings-rows"
      className={cn(
        'grid min-w-0 grid-cols-1 gap-1.5 @min-[830px]/wb:grid-cols-2 @min-[830px]/wb:gap-x-4',
        className,
      )}
    >
      {rowAccounts.map((rowAccountNo) => {
        const shown = rowAccountNo === accountNo;
        const name = accounts.find((a) => a.accountNo === rowAccountNo)?.name ?? (shown ? accountName : undefined);
        return (
          /* `contents` — 두 행이 바깥 격자의 칸에 그대로 선다. 숨은 계좌는 `hidden`(마운트 유지 · 더티 보존). */
          <div
            key={rowAccountNo}
            data-slot="vi-settings-account"
            data-account={rowAccountNo}
            hidden={!shown}
            className="contents"
          >
            {VI_EXCHANGES.map((exchange) => {
              const mine = viOrders.filter((o) => o.exchange === exchange && o.accountNo === rowAccountNo);
              const slotKey = rowSlotKey(rowAccountNo, exchange);
              return (
                <ViSettingsRow
                  key={exchange}
                  slotKey={slotKey}
                  // 보이는 행만 종전 id(`vi-krx-rate` …)를 갖는다 — 숨은 계좌 행은 계좌를 붙여 id 가 겹치지 않게 한다.
                  idBase={shown ? `vi-${exchange.toLowerCase()}` : `vi-${exchange.toLowerCase()}-${rowAccountNo}`}
                  exchange={exchange}
                  server={viSlotOf(viSlots, rowAccountNo, exchange)}
                  accountNo={rowAccountNo}
                  accountName={name}
                  disabled={disabled}
                  todayOrderCount={mine.length}
                  unfilledCount={mine.filter(isLiveViOrder).length}
                  rejection={rejection?.slotKey === slotKey ? rejection : null}
                  onSent={handleSent}
                  onDirtyCountChange={handleRowDirty}
                />
              );
            })}
          </div>
        );
      })}
    </section>
  );
}

/**
 * 최신 VI 몫 서버 거부 1건 — 경보(`role="alert"`). 판정(`isViServerMessage`)은 작업대의
 * `useViServerError` 가 하고 여기서는 그리기만 한다(18-13 · 옛 VI 상태줄 계약 승계).
 * 줄마다가 아니라 **한 자리**인 이유: `Account`·`VITrigger` 통지에는 거래소 축이 없다(어느 줄의
 * 거부인지 서버가 말하지 않는다). 자리는 작업대가 정한다 — VI 패널이 접혀도 보이는 곳이다.
 * 예외는 이 화면이 보낸 `vi.set` 의 거부다 — 보낸 (계좌, 거래소)를 알므로 그 슬롯 행에도 같은 모양으로 선다(⑩ · `slot`).
 * 출처 배지는 `serverMsgBadge` 하나로 판정하는 텍스트 접두다(색만으로 가르지 않는다).
 */
export function ViServerErrorLine({
  error,
  slot = 'vi-server-error',
  className,
}: {
  error: ViServerError | null;
  /** 자리 식별자 — 작업대 한 자리 경보는 기본값, 슬롯 행 아래(⑩)는 `vi-row-server-error`. */
  slot?: string;
  className?: string;
}) {
  if (error === null) return null;
  return (
    <p
      role="alert"
      data-slot={slot}
      className={cn('m-0 min-w-0 text-[11px] break-keep text-[var(--destructive)]', className)}
    >
      <span data-slot="vi-server-error-src" className="font-semibold">
        {serverMsgBadge(error.src)}
      </span>{' '}
      {error.text}
    </p>
  );
}

/* ───────────────────────────── 한 줄 ───────────────────────────── */

interface ViSettingsRowProps {
  /** 이 행의 (계좌, 거래소) 슬롯 키 — 더티 합 보고에 쓴다. */
  slotKey: string;
  /** 입력 · 설명 요소 id 접두 — 보이는 행만 종전 값(`vi-krx`)이다. */
  idBase: string;
  /** ★ 이 줄의 거래소 — `vi.set` 페이로드의 `exchange` 로 **그대로** 나간다(②). */
  exchange: RelayExchange;
  /** 이 행 슬롯의 서버 값(`viSlotOf`). */
  server: RelayViTrigger | null | undefined;
  /** ★ 이 행의 계좌(⑨ D-18) — 잠금 · 송신 · 확인 요약이 이 한 값을 읽는다. 다른 계좌로 보내지 않는다. */
  accountNo: string;
  /** 이 행 계좌의 이름. */
  accountName?: string;
  disabled: boolean;
  todayOrderCount: number;
  unfilledCount: number;
  /** 이 행에 귀속된 최신 `vi.set` 거부(⑩) — 아니면 `null`. */
  rejection: ViSlotRejection | null;
  onSent?: (msg: RelayViSetMsg) => void;
  onDirtyCountChange: (slotKey: string, count: number) => void;
}

function ViSettingsRow({
  slotKey,
  idBase,
  exchange,
  server,
  accountNo,
  accountName,
  disabled,
  todayOrderCount,
  unfilledCount,
  rejection,
  onSent,
  onDirtyCountChange,
}: ViSettingsRowProps) {
  const { send } = useRelayContext();

  const [form, setForm] = useState<ViRowForm>(DEFAULT_FORM);
  /** 더티 기준선. 미등록이면 마지막 확정 표시값이다 — 비워 두면 첫 렌더부터 더티가 뜬다. */
  const [baseline, setBaseline] = useState<ViRowForm>(DEFAULT_FORM);
  const [rowError, setRowError] = useState('');
  /** 이 행 송신의 거부(⑩) — 기존 VI 오류 문구 그대로(출처 배지 + 원문). */
  const [serverError, setServerError] = useState<ViServerError | null>(null);
  const [amountClamped, setAmountClamped] = useState(false);

  const run = server?.run === true;

  /* ── 전송 잠금 (⑤) ── */
  const [submitting, setSubmitting] = useState(false);
  /** 같은 tick 의 두 번째 확정을 막는다 — state 는 다음 렌더에서야 보인다. */
  const submittingRef = useRef(false);
  /** 마지막으로 보낸 요청. 에코가 오면 비운다. **재전송에 쓰지 않는다.** */
  const pendingRef = useRef<RelayViSetMsg | null>(null);
  /** 보낸 뒤 아직 답(에코 · 거부)이 없다 — 3초 잠금 해제 뒤에 온 거부도 이 행 몫으로 받는다(⑩). */
  const awaitingAnswerRef = useRef(false);
  const ackTimer = useRef<number | null>(null);

  const unlock = useCallback(() => {
    submittingRef.current = false;
    setSubmitting(false);
    if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
    ackTimer.current = null;
  }, []);

  useEffect(
    () => () => {
      if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
    },
    [],
  );

  /* ── 에코 (⑥) ── */
  const prevServerRef = useRef<RelayViTrigger | null | undefined>(undefined);

  useEffect(() => {
    if (server === prevServerRef.current) return;
    prevServerRef.current = server;
    if (server === undefined) return; // 미조회는 사건이 아니다

    pendingRef.current = null;
    awaitingAnswerRef.current = false;
    unlock();
    setRowError('');
    setServerError(null);

    // 빈 61(미등록)은 입력값을 그대로 둔다(CR-01). 가동은 `run` 파생으로 저절로 내려간다.
    if (server === null) return;

    const next = formFromServer(server);
    setForm(next);
    setBaseline(next);
    setAmountClamped(false);
  }, [server, unlock]);

  /* ── 거부 (⑩) — 답을 기다리는 송신이 있을 때만 받는다 ── */
  const seenRejectionRef = useRef(0);
  useEffect(() => {
    if (rejection === null || rejection.seq === seenRejectionRef.current) return;
    seenRejectionRef.current = rejection.seq;
    if (!awaitingAnswerRef.current) return;
    awaitingAnswerRef.current = false;
    pendingRef.current = null;
    unlock();
    setRowError('');
    setServerError(rejection.error);
  }, [rejection, unlock]);

  const dirty = useMemo(() => dirtyFieldsOf(form, baseline), [form, baseline]);
  useEffect(() => {
    onDirtyCountChange(slotKey, dirty.size);
  }, [slotKey, dirty.size, onDirtyCountChange]);
  // 계좌가 목록에서 빠져 행이 사라지면 그 몫을 합에서 뺀다.
  useEffect(() => () => onDirtyCountChange(slotKey, 0), [slotKey, onDirtyCountChange]);

  const blank = form.checkRate === null || form.amountManwon === null || form.minMcapEok === null;
  const amountOverLimit = form.amountManwon !== null && form.amountManwon > MAX_VI_ORDER_AMOUNT_MANWON;
  const showAmountLimit = amountClamped || amountOverLimit;

  /** 잠금 판정의 유일 지점 — 입력·스위치·`submit` 이 같은 값을 본다. */
  const locked = disabled || server === undefined || accountNo === '';

  /* ── 입력 ── */
  const handleRate = useCallback((raw: string) => {
    setForm((prev) => ({ ...prev, checkRate: parseDigits(raw) }));
  }, []);

  /** 상한을 넘으면 **상한으로 고정**하고 이유를 말한다 — 조용히 삼키지 않는다(WR-07). */
  const handleAmount = useCallback((raw: string) => {
    const next = parseDigits(raw);
    const clamped = next !== null && next > MAX_VI_ORDER_AMOUNT_MANWON;
    setAmountClamped(clamped);
    setForm((prev) => ({ ...prev, amountManwon: clamped ? MAX_VI_ORDER_AMOUNT_MANWON : next }));
  }, []);

  /** 시총 하한 — 상한을 넘으면 상한으로 고정한다(상자에 그 값이 보인다 · 세 층 정본 `MAX_VI_MIN_MCAP_EOK`). */
  const handleMcap = useCallback((raw: string) => {
    const next = parseDigits(raw);
    setForm((prev) => ({
      ...prev,
      minMcapEok: next !== null && next > MAX_VI_MIN_MCAP_EOK ? MAX_VI_MIN_MCAP_EOK : next,
    }));
  }, []);

  /* ── 전송 ── */
  const submit = useCallback(
    (nextRun: boolean): ViSubmitResult => {
      if (locked) return 'blocked';
      if (submittingRef.current) return 'blocked'; // 두 번째 등록을 만들지 않는다
      if (form.checkRate === null || form.amountManwon === null || form.minMcapEok === null) return 'blocked';
      // 금액 상한 가드 (WR-07 / T-16-41) — 에코발 상한 초과 값을 그대로 보내지 않는다.
      if (form.amountManwon > MAX_VI_ORDER_AMOUNT_MANWON) {
        setAmountClamped(true);
        return 'blocked';
      }
      // 시총 하한 상한 가드 — 에코발 상한 밖 값을 그대로 보내지 않는다(relay zod 가 끊어 「미반영」 이 된다).
      if (form.minMcapEok > MAX_VI_MIN_MCAP_EOK) return 'blocked';
      const msg: RelayViSetMsg = {
        t: 'vi.set',
        // ★ 행의 계좌(⑨ D-18) — 계좌별 슬롯이라 다른 계좌로 보내면 그 계좌 VI 를 새로 만든다.
        accountNo,
        // ★ 줄의 거래소를 **명시**한다(②). 생략하면 relay 가 KRX 로 접는다.
        exchange,
        orderAmountKrw: manwonToKrw(form.amountManwon),
        checkRate: form.checkRate,
        run: nextRun,
        // ★ 늘 싣는다 — 생략하면 relay 가 슬롯 캐시값을 쓰므로 사용자가 고친 값이 안 나간다.
        minMcapEok: form.minMcapEok,
      };
      setServerError(null);
      if (!send(msg)) {
        setRowError(VI_SET_SEND_FAILED_TEXT);
        return 'failed';
      }
      setRowError('');
      pendingRef.current = msg;
      awaitingAnswerRef.current = true;
      submittingRef.current = true;
      setSubmitting(true);
      onSent?.(msg);
      if (ackTimer.current !== null) window.clearTimeout(ackTimer.current);
      // 표시 잠금을 풀고 「미반영」을 말할 뿐이다 — 재전송 경로는 이 파일에 없다.
      ackTimer.current = window.setTimeout(() => {
        pendingRef.current = null;
        unlock();
        setRowError(VI_ACK_TIMEOUT_TEXT);
      }, VI_ACK_TIMEOUT_MS);
      return 'sent';
    },
    [accountNo, exchange, form, locked, onSent, send, unlock],
  );

  /* ── 확인 다이얼로그 (④) ── */
  const [confirmKind, setConfirmKind] = useState<'start' | 'stop' | null>(null);
  const [dialogError, setDialogError] = useState('');

  const fixDescId = `${idBase}-fix-desc`;

  return (
    <div
      data-slot="vi-settings-block"
      data-exchange={exchange}
      className="flex min-w-0 flex-col gap-1 @min-[830px]/wb:not-first:border-l @min-[830px]/wb:not-first:border-[var(--border-subtle)] @min-[830px]/wb:not-first:pl-4"
    >
      {/* 한 줄 — 태그 · 스위치 · 상승률 · 금액 · (더티) 수정. 접히는 것은 「수정」 자리가 모자랄 때뿐. */}
      <div
        data-slot="vi-settings-row"
        data-exchange={exchange}
        data-run={run ? 'true' : 'false'}
        className="flex min-w-0 flex-wrap items-center gap-2"
      >
        <ExchangeTag exchange={exchange} size="md" />
        <RowSwitch
          exchange={exchange}
          checked={run}
          pending={submitting && pendingRef.current?.run !== run}
          disabled={locked || submitting}
          onClick={() => {
            setDialogError('');
            setConfirmKind(run ? 'stop' : 'start');
          }}
        />

        <RowField
          id={`${idBase}-rate`}
          label="상승률"
          unit="%"
          boxClassName="w-16"
          value={form.checkRate === null ? '' : String(form.checkRate)}
          dirty={dirty.has('checkRate')}
          disabled={locked}
          onChange={handleRate}
        />
        <RowField
          id={`${idBase}-amount`}
          label="금액"
          unit="만원"
          boxClassName="w-[92px]"
          value={form.amountManwon === null ? '' : NUM.format(form.amountManwon)}
          dirty={dirty.has('amountManwon')}
          disabled={locked}
          onChange={handleAmount}
        />

        {dirty.size > 0 && (
          <>
            <button
              type="button"
              data-slot="vi-row-fix"
              disabled={locked || submitting || blank}
              aria-describedby={fixDescId}
              title={VI_DIRTY_HINT}
              onClick={() => submit(run)}
              className="ml-auto h-[26px] flex-none rounded-[var(--r)] border border-transparent bg-[var(--primary)] px-2.5 text-[11px] font-semibold whitespace-nowrap text-[var(--destructive-fg)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? '반영 중…' : '수정'}
            </button>
            <span id={fixDescId} className="sr-only">
              {VI_DIRTY_HINT}
            </span>
          </>
        )}
      </div>

      {/* 시총 하한 보조 줄(스케치 035 B) — 원래 줄 아래 형제. 원래 줄을 밀지 않고 「수정」 한 번에 같이 나간다. */}
      <div
        data-slot="vi-mcap-row"
        data-exchange={exchange}
        className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-fg)]"
      >
        <RowField
          id={`${idBase}-mcap`}
          label="시총"
          unit="억"
          boxClassName="w-[72px]"
          value={form.minMcapEok === null ? '' : NUM.format(form.minMcapEok)}
          dirty={dirty.has('minMcapEok')}
          disabled={locked}
          onChange={handleMcap}
        />
        <span className="whitespace-nowrap">이상만 · 0이면 끔</span>
        {form.minMcapEok === 0 && (
          <span data-slot="vi-mcap-off" className="whitespace-nowrap font-semibold text-[var(--destructive)]">
            · 꺼짐
          </span>
        )}
      </div>

      {showAmountLimit && (
        <p role="status" data-slot="vi-amount-limit" className="m-0 text-[11px] text-[var(--destructive)]">
          {VI_AMOUNT_LIMIT_MESSAGE}
        </p>
      )}
      {rowError !== '' && (
        <p role="status" data-slot="vi-row-error" className="m-0 text-[11px] text-[var(--destructive)]">
          {rowError}
        </p>
      )}
      <ViServerErrorLine error={serverError} slot="vi-row-server-error" />

      <ViConfirmDialog
        kind={confirmKind}
        exchange={exchange}
        // ★ 요약의 「계좌」 = 실제로 나갈 계좌 = 행의 계좌(⑨) — 확인하는 계좌와 송신 계좌가 갈라지지 않는다.
        accountNo={accountNo}
        accountName={accountName}
        amountManwon={form.amountManwon}
        checkRate={form.checkRate}
        minMcapEok={form.minMcapEok}
        todayOrderCount={todayOrderCount}
        unfilledCount={unfilledCount}
        error={dialogError}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmKind(null);
            setDialogError('');
          }
        }}
        onConfirm={() => {
          if (confirmKind === null) return;
          const result = submit(confirmKind === 'start');
          // 못 나갔으면 닫지 않는다 — 「창이 닫혔다」가 성공 신호로 읽힌다(GC-WR-06).
          if (result === 'failed') {
            setDialogError(VI_SET_SEND_FAILED_TEXT);
            return;
          }
          setConfirmKind(null);
        }}
      />
    </div>
  );
}

/* ───────────────────────────── 조각 ───────────────────────────── */

/** 「라벨 | 입력(단위)」 한 칸 (목업 `.virow .fld`). 더티는 색 + `● ` 문자로 말한다. */
function RowField({
  id,
  label,
  unit,
  boxClassName,
  value,
  dirty,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  /** 입력 상자 폭 — 상승률 64px · 금액 92px(목업 `.box` · `.box.w`). */
  boxClassName: string;
  value: string;
  dirty: boolean;
  disabled: boolean;
  onChange: (raw: string) => void;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <label
        htmlFor={id}
        className={cn(
          'text-[11px] whitespace-nowrap',
          dirty ? 'font-semibold text-[var(--primary)]' : 'text-[var(--muted-fg)]',
        )}
      >
        {dirty ? `● ${label}` : label}
      </label>
      <span
        className={cn(
          'flex h-7 flex-none items-center gap-1 rounded-[var(--r)] border bg-[var(--muted)] px-1.5',
          boxClassName,
          // 포커스는 테두리색 한 겹 — 안쪽 input 의 `data-focus-ring="seamless"` 와 짝이다.
          'focus-within:border-[var(--ring)]',
          dirty ? 'border-[var(--primary)]' : 'border-[var(--input)]',
          disabled && 'opacity-45',
        )}
      >
        <input
          id={id}
          type="text"
          inputMode="numeric"
          data-focus-ring="seamless"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mono w-0 min-w-0 flex-1 bg-transparent text-right text-[12px] text-[var(--fg)] outline-none disabled:cursor-not-allowed"
        />
        <span className="flex-none text-[10px] text-[var(--muted-fg)]">{unit}</span>
      </span>
    </span>
  );
}

/**
 * on/off 스위치 44×26 (목업 `.sw`). 누르면 **확인 다이얼로그**가 열린다 — 직접 보내지 않는다.
 * 공용 `ui/switch.tsx` 를 쓰지 않는 이유는 `limit-chaser-form.tsx` ⑧ 과 같다(36×20 은 터치 타깃이 작다).
 */
function RowSwitch({
  exchange,
  checked,
  pending,
  disabled,
  onClick,
}: {
  exchange: RelayExchange;
  checked: boolean;
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`VI ${exchange} ${checked ? '중지' : '시작'}`}
      aria-busy={pending || undefined}
      data-pending={pending ? 'true' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative h-[26px] w-11 flex-none rounded-full border-0 transition-colors motion-reduce:transition-none',
        'disabled:cursor-not-allowed',
        checked ? 'bg-[var(--up)]' : 'bg-[var(--border)]',
        pending ? 'opacity-60' : disabled && 'opacity-45',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute top-[3px] size-5 rounded-full bg-white shadow-[0_1px_2px_oklch(0_0_0/.3)] transition-[left] motion-reduce:transition-none',
          checked ? 'left-[21px]' : 'left-[3px]',
        )}
      />
    </button>
  );
}

/**
 * 시작/중지 확인 다이얼로그 (Phase 16 UI-SPEC §되돌릴 수 없는 액션 1·2).
 *
 * 두 다이얼로그를 한 컴포넌트에 둔 이유: **기본 포커스·`showCloseButton={false}`·중복 제출
 * 가드**가 셋 다 같아야 하기 때문이다. 옛 `/trading/vi` 카드도 이 조각을 가져다 쓴다.
 */
export function ViConfirmDialog({
  kind,
  exchange,
  accountNo,
  accountName,
  amountManwon,
  checkRate,
  minMcapEok,
  todayOrderCount,
  unfilledCount,
  error,
  onOpenChange,
  onConfirm,
}: {
  kind: 'start' | 'stop' | null;
  /** 요약의 「주문가 · 상한가 · {거래소}」 — 이 확인이 어느 시장 전략인지 말한다. */
  exchange: RelayExchange;
  accountNo: string;
  accountName?: string;
  amountManwon: number | null;
  checkRate: number | null;
  /** 시총 하한(억 원 · 0 = 끔 · `null` = 공란) — 시작 요약 「시총 하한」 줄. */
  minMcapEok: number | null;
  todayOrderCount: number;
  unfilledCount: number;
  /** 보내지 못한 사유(GC-WR-06). 빈 문자열이면 아무것도 그리지 않는다. */
  error: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  /** 기본 포커스 대상(취소/닫기). 실행 버튼에 포커스가 가면 Enter 한 번에 주문이 시작된다. */
  const dismissRef = useRef<HTMLButtonElement>(null);
  const isStart = kind === 'start';

  return (
    <Dialog open={kind !== null} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-sm"
        data-testid={isStart ? 'vi-start-dialog' : 'vi-stop-dialog'}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          dismissRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {isStart ? 'VI 자동매수를 시작할까요?' : 'VI 자동매수를 중지할까요?'}
          </DialogTitle>
          <DialogDescription>
            {isStart
              ? '조건에 맞는 VI 발동 종목을 자동으로 매수해요.'
              : '새 VI 발동에 더 이상 주문하지 않아요.'}
          </DialogDescription>
        </DialogHeader>

        <dl
          data-slot="vi-confirm-summary"
          className="flex flex-col gap-2 rounded-[var(--r-md)] border border-[var(--border)] p-3 text-[length:var(--t-caption)]"
        >
          {/* 「계좌」 는 시작·중지 모두 맨 앞이다 — 어느 계좌의 전략을 켜고 끄는지 말한다(CR-02). */}
          <SummaryRow label="계좌">{accountLabel(accountNo, accountName)}</SummaryRow>
          {isStart ? (
            <>
              {/* ★ 금액·상승률이 요약에 **반드시** 있어야 한다(T-16-10). */}
              <SummaryRow label="1건당 금액">
                {amountManwon === null ? '—' : `${NUM.format(amountManwon)}만원`}
              </SummaryRow>
              <SummaryRow label="상승률 조건">
                {checkRate === null ? '—' : `${NUM.format(checkRate)}% 이상`}
              </SummaryRow>
              <SummaryRow label="시총 하한">
                {minMcapEok === null ? '—' : minMcapEok === 0 ? '끔 (시총 무관)' : `${NUM.format(minMcapEok)}억 이상`}
              </SummaryRow>
              <SummaryRow label="주문가">상한가 · {exchange}</SummaryRow>
            </>
          ) : (
            <>
              <SummaryRow label="거래소">{exchange}</SummaryRow>
              <SummaryRow label="오늘 VI 주문">{NUM.format(todayOrderCount)}건</SummaryRow>
              <SummaryRow label="미체결">{NUM.format(unfilledCount)}건 (유지)</SummaryRow>
            </>
          )}
        </dl>

        <p
          data-slot="vi-confirm-warning"
          className="m-0 rounded-[var(--r-md)] border border-[var(--destructive)] px-3 py-2 text-[length:var(--t-caption)] text-[var(--destructive)]"
        >
          {isStart
            ? '시작하면 사람 확인 없이 주문이 나가요. 금액·상승률을 다시 확인해 주세요.'
            : '이미 접수된 주문은 취소되지 않아요. 미체결은 아래 표에서 개별 취소해 주세요.'}
        </p>

        {error === '' ? null : (
          <p data-slot="vi-confirm-error" role="alert" className="m-0 text-[length:var(--t-caption)] text-[var(--destructive)]">
            {error}
          </p>
        )}

        <DialogFooter>
          {/* 기본 포커스 대상 — 실행 버튼보다 **앞**에 둔다(탭 순서·오클릭 방어). */}
          <Button type="button" variant="outline" autoFocus ref={dismissRef} onClick={() => onOpenChange(false)}>
            {isStart ? '취소' : '닫기'}
          </Button>
          {isStart ? (
            <Button
              type="button"
              variant="outline"
              onClick={onConfirm}
              className="border-transparent bg-[var(--up)] text-[var(--destructive-fg)] hover:bg-[color-mix(in_oklab,var(--up)_88%,black)]"
            >
              시작
            </Button>
          ) : (
            /* 채움 금지 — `--destructive` 는 `--up`(매수)과 같은 색이다(⑧). */
            <Button
              type="button"
              variant="outline"
              onClick={onConfirm}
              className="border-[var(--destructive)] bg-transparent text-[var(--destructive)] hover:bg-[color-mix(in_oklab,var(--destructive)_10%,transparent)]"
            >
              중지
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 「번호 · 이름」 — 이름이 없으면 번호만. */
function accountLabel(accountNo: string, name?: string): string {
  return name !== undefined && name !== '' ? `${accountNo} · ${name}` : accountNo;
}

/** 요약 한 줄. 라벨은 `--muted-fg`, 값은 mono `--fg`. */
function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-[var(--muted-fg)]">{label}</dt>
      <dd className="mono min-w-0 text-right font-semibold break-all text-[var(--fg)]">{children}</dd>
    </div>
  );
}
