"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ADMIN_BUDGET_SYNC_BUSY,
  ADMIN_BUDGET_SYNC_NOT_READY,
  budgetSyncKey,
  budgetSyncViewOf,
  isSettlementMarketHours,
  parseBudgetKrw,
  resolveEffectiveOrderServer,
  type AdminAccountMaster,
  type AdminBudgetSyncStopReason,
  type AdminServerResult,
  type AdminUsersOverview,
  type BudgetSyncStatus,
  type BudgetSyncView,
} from "@gh-radar/shared";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { baselineAdminAccountBudgetSync, pauseAdminAccountBudgetSync } from "@/lib/admin-api";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/utils";

import {
  CostChipView,
  EDIT_ERROR_LINE,
  WARN_LINE,
  costChipOf,
  formatBudgetInput,
  josaEunNeun,
  type CostChip,
} from "./account-editor";
import { linkedAccountOf } from "./account-linked-summary";
import { ADMIN_BUTTON_PRIMARY, ADMIN_BUTTON_SECONDARY, ADMIN_CHIP_BASE, ADMIN_TONE_CLASS } from "./reflect-chip";

/**
 * account-budget-sync — 계좌 시트 「서버 간 동기화」 블록(① · Phase 45 D-14 · D-15 · D-18 · D-21) + 「기준점 맞추기」 패널(② · D-10 ~ D-12).
 *
 * - 상태 판정은 shared `budgetSyncViewOf` 한 벌이다 — 여기는 입력 접기(`accountBudgetSyncView`) · 문구 · 모양만. 45-11 의 시트 D-15
 *   판정 · 목록 행 칩도 `accountBudgetSyncView` 를 같이 쓴다(두 벌 금지).
 * - 서버 값 = 계좌 마스터의 (사용자 × active 서버) 자리를 서버 키로 접은 것(처음 나온 순 = server `registered` 순) · 값은 그 서버를
 *   가진 첫 사용자 뷰의 `costs`(67 live 우선 · 없으면 87 — `summarizeLinkedCosts` 와 같은 원천).
 * - 주문 서버 = shared `resolveEffectiveOrderServer`(UI-SPEC 「주문 표시와 패널 미리 선택은 그 결과 한 벌」). `summarizeAccountCosts` 의
 *   출처는 주문 서버 값을 모를 때 다른 서버로 내려가므로 「주문」 표시에 쓰지 않는다.
 * - 화면 문구는 전부 UI-SPEC 문구 정본 그대로의 고정 문구 — 서버가 돌려준 message 원문은 줄 · 칩 `title` 어디에도 싣지 않는다(재량 12).
 */

// ─────────────────────────────────────────────────────────────────────────────
// 문구(UI-SPEC 문구 정본 ① · ②)
// ─────────────────────────────────────────────────────────────────────────────

/** 서버 키 뒤 조사 이/가 — 끝 숫자 한자어 읽기(2 이 · 4 사 · 5 오 · 9 구 → 받침 없음 「가」). `josaEunNeun` 과 같은 규칙. */
export function josaIGa(serverKey: string): "이" | "가" {
  return josaEunNeun(serverKey) === "는" ? "가" : "이";
}

/** 서버 키 뒤 조사 과/와 — 같은 규칙(받침 없음 「와」). */
export function josaGwaWa(serverKey: string): "과" | "와" {
  return josaEunNeun(serverKey) === "는" ? "와" : "과";
}

const KO_NUM = new Intl.NumberFormat("ko-KR");
/** 원 콤마 + 「원」 — 「387,401,657원」. */
const won = (krw: number) => `${KO_NUM.format(krw)}원`;
/** 여러 서버 키 — 「KB117 · KB121」(조사는 마지막 키로). */
const keysText = (keys: readonly string[]) => keys.join(" · ");
const lastKey = (keys: readonly string[]) => keys[keys.length - 1] ?? "";
/** 패널 설명의 서버 수 낱말(재량 13 · IN-55 붙어 있는 서버가 하나뿐이면 「한」). */
const COUNT_WORD: Readonly<Record<number, string>> = { 1: "한", 2: "두", 3: "세", 4: "네", 5: "다섯" };

export const ACCOUNT_BUDGET_SYNC_TEXT = {
  title: "서버 간 동기화",
  chip: {
    unknown: "확인 전",
    off: "꺼짐",
    on: "켜짐",
    diverged: "값이 달라요",
    paused: "멈춤",
    stopped: "멈춤",
  },
  baseline: "기준점 맞추기",
  resume: "기준점 맞추고 다시 켜기",
  pause: "멈춤",
  orderTag: "주문",
  unknownValue: "확인 전",
  unset: "미설정",
  offline: "서버 연결 안 됨",
  /** 재량 5 — 상태를 못 읽음(그리고 relay 오류로 멈춤 · 읽을 수 없는 이유 — 새 문구 없이 다시 쓴다). */
  unreadable: "동기화 상태를 읽지 못했어요 — 닫았다가 다시 열어 주세요",
  /** 시작 전 꼬리(값 같음이면 이것만 note). */
  offTail: "지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.",
  /** 시작 전 · 값 다름 앞 조각 — 「KB117 값이 달라요(383,602,554원)」 · 0 이면 「(미설정)」. */
  offDiffer: (serverKey: string, value: string) => `${serverKey} 값이 달라요(${value})`,
  offDifferLine: (parts: readonly string[]) =>
    `${parts.join(" · ")} — 지금은 서버마다 따로 가요. 기준점을 맞추면 그때부터 체결이 서로 전달돼요.`,
  /** 값이 다름 조각 — 「KB117 이 3,799,103원 적어요」 / 「… 많아요」. */
  divergedPart: (serverKey: string, absKrw: number, more: boolean) =>
    `${serverKey} ${josaIGa(serverKey)} ${won(absKrw)} ${more ? "많아요" : "적어요"}`,
  divergedLine: (parts: readonly string[]) =>
    `모든 서버가 다 받았는데도 ${parts.join(" · ")} — 전달은 계속하고 있어요. 기준점을 맞추면 같아져요.`,
  /** 사람이 멈춤 — 시각 = KST 「M/D HH:MM」. */
  pausedLine: (at: string) => `${at} 에 멈췄어요 — 서버마다 따로 가고 있어요. 다시 켜면 값을 맞춘 뒤 그때부터 전달해요.`,
  /** 저절로 멈춤 이유(D-18) — 마침표 유무는 결정 원문 그대로. */
  stopNoPosition: (keys: readonly string[]) => `${keysText(keys)} 에 시작 위치가 없어요 — 기준점을 맞춰야 다시 전달돼요.`,
  stopLegacy: (keys: readonly string[]) =>
    `${keysText(keys)} ${josaIGa(lastKey(keys))} 옛 버전이라 받을 수 없어요 — 서버를 올린 뒤 기준점을 맞춰 주세요`,
  stopSameEpoch: (a: string, b: string) => `${a} ${josaGwaWa(a)} ${b} 의 주문 기록 식별자가 같아요 — 전달을 멈췄어요`,
  pauseFailed: "멈추지 못했어요 — 다시 눌러 주세요",
  // ── ② 「기준점 맞추기」 패널 ──
  panelTitle: "기준점 맞추기",
  /** 설명 — 실제로 맞춰지는(붙어 있는) 서버 수에 따라 한 · 두 · 세 · 네(재량 13 · IN-55). */
  panelDesc: (count: number) =>
    `고른 값으로 ${COUNT_WORD[count] ?? String(count)} 서버의 예수금을 맞추고, 지금부터의 체결만 서로 전달해요.`,
  optionsLabel: "맞출 값",
  orderServerChip: "주문 서버",
  custom: "직접 입력",
  customAria: "직접 입력 금액(원)",
  wonUnit: "원",
  /** 장중 줄(평일 08:00 ~ 20:00 KST · D-19 꼴). */
  market: "장 마감 뒤에 하는 것이 안전해요 — 맞추는 순간 체결이 겹치면 다시 어긋날 수 있어요.",
  cancel: "취소",
  /** 실행 단추 — 고른 값 + 「원으로 맞추고 시작」(D-11) · 값이 없거나 0 이면 「맞추고 시작」(비활성 · 재량 14). */
  run: (krw: number | null) => (krw !== null ? `${KO_NUM.format(krw)}원으로 맞추고 시작` : "맞추고 시작"),
  /** 거절(409 BUDGET_SYNC_BUSY · D-12) — 마침표 없음(결정 원문). */
  rejectBusy: "방금 체결이 있어 지금은 맞출 수 없어요 — 체결이 멈춘 뒤 다시 눌러 주세요",
  /** 거절(409 BUDGET_SYNC_NOT_READY · UI-SPEC 보충 N2 — 45-12 objective 표). */
  rejectNotReady: "체결 기록을 아직 확인하지 못해 지금은 맞출 수 없어요 — 잠시 뒤 다시 눌러 주세요",
  /** 일부 실패(재량 9) — 「KB117 · KB121 에는 …」. */
  partial: (keys: readonly string[]) => `${keysText(keys)} 에는 맞추지 못했어요 — 다시 누르면 고른 값으로 모든 서버를 다시 맞춰요`,
  /** 요청 자체 실패(재량 10). */
  failed: "기준점을 맞추지 못했어요 — 다시 눌러 주세요",
  busyChip: (serverKey: string) => `${serverKey} · 보내는 중`,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// 입력 접기 + 판정(블록 · 시트 D-15 · 목록 행 칩이 함께 쓴다)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 계좌 하나의 동기화 보기 — 마스터 자리를 서버 키로 접고 shared `budgetSyncViewOf` 를 부른다.
 * `state`: 개요에 상태 맵이 없거나 그 계좌 항목을 server 가 버렸으면(`budgetSyncUnknown`) `undefined`(「확인 전」) · 맵은 있는데
 *   그 계좌 행이 없으면 `null`(「시작 전」).
 * `connected`: 개요 `offlineServers` 에 없으면 붙어 있음(키 없음 = 모름 → 붙어 있다고 본다).
 */
export function accountBudgetSyncView(account: AdminAccountMaster, overview: AdminUsersOverview | null): BudgetSyncView {
  const linked = linkedAccountOf(account, overview);
  const offline = new Set(overview?.offlineServers ?? []);

  const keys: string[] = [];
  for (const s of linked.slots) if (!keys.includes(s.serverKey)) keys.push(s.serverKey);

  const servers = keys.map((serverKey) => {
    let budgetKrw: number | null = null;
    for (const s of linked.slots) {
      if (s.serverKey !== serverKey) continue;
      const v = linked.views.get(s.dmaUserId)?.costs?.[serverKey];
      if (v != null) {
        budgetKrw = v.budgetKrw;
        break;
      }
    }
    return { serverKey, budgetKrw, connected: !offline.has(serverKey) };
  });

  // 주문 서버 — 첫 사용자 뷰의 지정 · 기본(계좌 시트 「주문 서버」 칸과 같은 입력 · 켜진 등록 서버 안에서만).
  const firstView = linked.slots.map((s) => linked.views.get(s.dmaUserId)).find((v) => v !== undefined);
  const enabled = (k: string) => linked.registry.find((r) => r.key === k)?.enabled ?? true;
  const enabledKeys = keys.filter(enabled);
  const designated = firstView?.orderServer ?? null;
  const orderServer =
    resolveEffectiveOrderServer({
      designated: designated !== null && enabledKeys.includes(designated) ? designated : null,
      defaultKey: firstView?.defaultOrderServer ?? null,
      registered: enabledKeys,
    })?.key ?? null;

  const map = overview?.budgetSync;
  const key = budgetSyncKey(account.broker, account.accountNo);
  // IN-52 — server 가 모양 위반으로 버린 항목은 「시작 전」 이 아니라 「확인 전」.
  const state =
    map === undefined || (overview?.budgetSyncUnknown ?? []).includes(key) ? undefined : (map[key] ?? null);
  return budgetSyncViewOf({ state, servers, orderServer });
}

// ─────────────────────────────────────────────────────────────────────────────
// 모양(UI-SPEC Spacing · Typography · Color)
// ─────────────────────────────────────────────────────────────────────────────

/** 이 문서의 「dim」 — 점선 칩 모양 + `--muted-fg` 글자(재량 23). */
const DIM_CHIP = cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.only, "text-[var(--muted-fg)]");
const CHIP_CLASS: Record<Exclude<BudgetSyncStatus, "none">, string> = {
  unknown: DIM_CHIP,
  off: DIM_CHIP,
  on: cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.ok),
  diverged: cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.warn),
  paused: DIM_CHIP,
  stopped: cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.err),
};
/** 다른 값 글자를 warn 으로 칠하는 상태(판정표 「다른 값 글자색」 — 켜짐 · 확인 전은 무색). */
const DIFFER_WARN: ReadonlySet<BudgetSyncStatus> = new Set(["off", "diverged", "paused", "stopped"]);

const NOTE_LINE = "text-[12px] leading-[1.5] break-keep text-[var(--muted-fg)]";
const WARN = cn(WARN_LINE, "mt-0");
const ERR = cn(EDIT_ERROR_LINE, "mt-0");
const HEAD_BUTTON = "h-9 whitespace-nowrap sm:h-8";
const PRIMARY_BUTTON = cn(HEAD_BUTTON, ADMIN_BUTTON_PRIMARY);
const TEXT_BUTTON = cn(HEAD_BUTTON, "text-[12px] font-semibold text-[var(--muted-fg)]");

/** 멈춘 시각 KST 「M/D HH:MM」(재량 7) · 읽을 수 없으면 null. */
function kstMinute(iso: string | null): string | null {
  if (iso === null) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const k = new Date(t + 9 * 60 * 60 * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${two(k.getUTCHours())}:${two(k.getUTCMinutes())}`;
}

/** 저절로 멈춘 이유 하나 → 줄 문구. 읽을 수 없는 이유(relay 오류 · 서버 키 모자람)는 재량 5 문구를 다시 쓴다(새 문구 없음). */
function stopReasonText(r: AdminBudgetSyncStopReason): string {
  const T = ACCOUNT_BUDGET_SYNC_TEXT;
  switch (r.kind) {
    case "no_position":
      return r.servers.length > 0 ? T.stopNoPosition(r.servers) : T.unreadable;
    case "legacy_server":
      return r.servers.length > 0 ? T.stopLegacy(r.servers) : T.unreadable;
    case "same_epoch":
      return r.servers.length >= 2 ? T.stopSameEpoch(r.servers[0]!, r.servers[1]!) : T.unreadable;
    default:
      return T.unreadable;
  }
}

/** 상태 줄 — 톤과 문구(줄 여럿 가능 · 같은 문구는 한 번). 켜짐은 줄 없음. */
function statusLinesOf(view: BudgetSyncView): { tone: "note" | "warn" | "err"; text: string; reason?: boolean }[] {
  const T = ACCOUNT_BUDGET_SYNC_TEXT;
  switch (view.status) {
    case "unknown":
      return [{ tone: "note", text: T.unreadable }];
    case "off":
      if (view.differs.length === 0) return [{ tone: "note", text: T.offTail }];
      return [
        {
          tone: "warn",
          text: T.offDifferLine(view.differs.map((d) => T.offDiffer(d.serverKey, d.budgetKrw === 0 ? T.unset : won(d.budgetKrw)))),
        },
      ];
    case "diverged":
      return [
        {
          tone: "warn",
          text: T.divergedLine(view.differs.map((d) => T.divergedPart(d.serverKey, Math.abs(d.deltaKrw), d.deltaKrw > 0))),
        },
      ];
    case "paused": {
      const at = kstMinute(view.pausedAt);
      return [{ tone: "note", text: at !== null ? T.pausedLine(at) : T.unreadable }];
    }
    case "stopped": {
      const texts = view.stopReasons.length > 0 ? view.stopReasons.map(stopReasonText) : [T.unreadable];
      return [...new Set(texts)].map((text) => ({ tone: "err" as const, text, reason: true }));
    }
    default:
      return [];
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ② 「기준점 맞추기」 패널
// ─────────────────────────────────────────────────────────────────────────────

type Choice = { kind: "server"; key: string } | { kind: "custom" } | null;
const CUSTOM = "custom";

const OPTION_ROW =
  "flex min-h-11 cursor-pointer items-center gap-2 rounded-[8px] bg-[var(--muted)] px-3 py-2 text-[13px] leading-[1.5] sm:min-h-9";
const OPTION_ON = "shadow-[inset_0_0_0_1.5px_var(--primary)]";

function RadioDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-4 flex-none rounded-full",
        on ? "border-[5px] border-[var(--primary)]" : "border-[1.5px] border-[var(--faint)]",
      )}
    />
  );
}

/**
 * 패널(UI-SPEC ② · 블록 안에서 펼침 · 모달 아님). 열 때마다 새로 그려진다 — 「취소」 뒤 다시 열면 주문 서버 미리 선택 · 줄 없음.
 * 실행 중에도 패널 · 시트 닫기는 막지 않는다(요청은 끝까지 간다 · 재량 25).
 */
function BaselinePanel({
  view,
  account,
  onClose,
  onChanged,
}: {
  view: BudgetSyncView;
  account: AdminAccountMaster;
  onClose: () => void;
  onChanged: () => void;
}) {
  const T = ACCOUNT_BUDGET_SYNC_TEXT;
  const servers = view.servers;
  const selectable = (s: (typeof servers)[number]) => s.connected && s.budgetKrw !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);

  const [choice, setChoice] = useState<Choice>(() => {
    const order = servers.find((s) => s.serverKey === view.orderServer);
    return order && selectable(order) ? { kind: "server", key: order.serverKey } : null;
  });
  const [customText, setCustomText] = useState("");
  const [market] = useState(() => isSettlementMarketHours());
  const [running, setRunning] = useState(false);
  const [reject, setReject] = useState<"busy" | "notReady" | null>(null);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<AdminServerResult[] | null>(null);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const chosenKrw = (() => {
    if (choice?.kind === "server") return servers.find((s) => s.serverKey === choice.key)?.budgetKrw ?? null;
    if (choice?.kind === "custom") {
      const p = parseBudgetKrw(customText);
      return p.ok ? p.krw : null;
    }
    return null;
  })();
  // 빈 칸 · 0 은 맞출 값이 아니다(0 = 예수금 해제 · parseBudgetKrw("") 는 0 ok 라 따로 막는다).
  const value = chosenKrw !== null && chosenKrw > 0 ? chosenKrw : null;

  const ids = [...servers.map((s) => s.serverKey), CUSTOM];
  const enabledAt = (i: number) => {
    const s = servers[i];
    return s === undefined || selectable(s);
  };
  const choiceId = choice === null ? null : choice.kind === "custom" ? CUSTOM : choice.key;
  const tabStop = choiceId ?? ids.find((_, i) => enabledAt(i)) ?? CUSTOM;

  const pick = (id: string) => {
    if (running) return;
    const next: Choice = id === CUSTOM ? { kind: "custom" } : { kind: "server", key: id };
    if (id !== choiceId) setReject(null);
    setChoice(next);
  };

  const onGroupKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement) return; // 칸 안의 방향키는 글자 이동
    const at = choiceId === null ? -1 : ids.indexOf(choiceId);
    const n = ids.length;
    const step = (from: number, dir: 1 | -1) => {
      for (let k = 1; k <= n; k++) {
        const i = (((from + dir * k) % n) + n) % n;
        if (enabledAt(i)) return i;
      }
      return -1;
    };
    let to: number;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") to = step(at < 0 ? -1 : at, 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") to = step(at < 0 ? 0 : at, -1);
    else if (e.key === "Home") to = step(-1, 1);
    else if (e.key === "End") to = step(n, -1);
    else if (e.key === " " || e.key === "Enter") {
      const id = (e.target as HTMLElement).dataset.option;
      if (id !== undefined && enabledAt(ids.indexOf(id))) {
        e.preventDefault();
        pick(id);
      }
      return;
    } else return;
    e.preventDefault();
    if (running || to < 0) return;
    pick(ids[to]!);
    groupRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus();
  };

  const run = async () => {
    if (value === null || running) return;
    setReject(null);
    setFailed(false);
    setResults(null);
    setRunning(true);
    try {
      // WR-53 — 서버 값을 골랐으면 그 서버 · 그 값(단추에 적힌 값)을 basis 로 싣는다. relay 가 그 서버의 지금 값과 대조해 그 사이
      // 체결로 바뀌었으면 409 BUDGET_SYNC_BUSY 로 거절한다(시트를 연 때의 값으로 모든 서버를 되감지 않게). 직접 입력은 싣지 않는다.
      const basis = choice?.kind === "server" ? { serverKey: choice.key, budgetKrw: value } : undefined;
      const res = await baselineAdminAccountBudgetSync(account.broker, account.accountNo, value, basis);
      const list = Array.isArray(res?.results) ? res.results : [];
      // 결과 0건(옛 빌드 서버가 그 계좌를 가져 relay 가 아무 데도 보내지 않음)도 전부 ok 와 같이 닫는다 — 다시 읽은 블록이 말한다.
      if (list.every((r) => r.outcome === "ok")) {
        onClose();
        onChanged();
        return;
      }
      setResults(list);
      onChanged();
    } catch (err) {
      // 분기는 code 로만(문장 대조 금지) · 서버 message 원문은 보이지 않는다(재량 12).
      if (err instanceof ApiClientError && err.code === ADMIN_BUDGET_SYNC_BUSY) {
        setReject("busy");
        // 고른 서버 값이 그 사이 바뀌었을 수 있다(basis 대조 거절도 이 code) — 개요를 다시 읽어 다음 누름이 새 값으로 가게 한다.
        onChanged();
      } else if (err instanceof ApiClientError && err.code === ADMIN_BUDGET_SYNC_NOT_READY) setReject("notReady");
      else setFailed(true);
    } finally {
      setRunning(false);
    }
  };

  const failedKeys = results?.filter((r) => r.outcome !== "ok").map((r) => r.server) ?? [];
  const chips: CostChip[] | null = running
    ? servers.map((s) => ({ server: s.serverKey, tone: "only", text: T.busyChip(s.serverKey), title: null, busy: true }))
    : results !== null
      ? results.map((r) => ({ ...costChipOf(r), title: null }))
      : null;

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      data-slot="account-budget-sync-panel"
      className="flex flex-col gap-2 rounded-[12px] border border-[var(--border-subtle)] p-3 outline-none"
    >
      <p className="text-[13px] leading-[1.5] font-semibold text-[var(--fg)]">{T.panelTitle}</p>
      {/* IN-55 — 「서버 연결 안 됨」 서버는 맞춰지지 않는다(결과 offline) · 붙어 있는 서버만 센다. 하나도 없으면 등록 서버 수. */}
      <p className={NOTE_LINE}>{T.panelDesc(servers.filter((s) => s.connected).length || servers.length)}</p>

      <div
        ref={groupRef}
        role="radiogroup"
        aria-label={T.optionsLabel}
        onKeyDown={onGroupKeyDown}
        className="flex flex-col gap-2"
      >
        {servers.map((s) => {
          const on = choiceId === s.serverKey;
          const ok = selectable(s);
          return (
            <div
              key={s.serverKey}
              role="radio"
              aria-checked={on}
              aria-disabled={ok ? undefined : true}
              tabIndex={tabStop === s.serverKey ? 0 : -1}
              data-slot="account-budget-sync-option"
              data-option={s.serverKey}
              onClick={() => ok && pick(s.serverKey)}
              className={cn(OPTION_ROW, on && OPTION_ON, !ok && "cursor-default opacity-50")}
            >
              <RadioDot on={on} />
              <span className="font-semibold text-[var(--fg)]">{s.serverKey}</span>
              {s.serverKey === view.orderServer && <span className={DIM_CHIP}>{T.orderServerChip}</span>}
              {!s.connected ? (
                <span className={cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.warn, "ml-auto")}>{T.offline}</span>
              ) : s.budgetKrw === null ? (
                <span className="ml-auto whitespace-nowrap text-[var(--faint)]">{T.unknownValue}</span>
              ) : (
                <span className="ml-auto font-semibold whitespace-nowrap tabular-nums text-[var(--fg)]">
                  {s.budgetKrw === 0 ? T.unset : won(s.budgetKrw)}
                </span>
              )}
            </div>
          );
        })}
        <div
          role="radio"
          aria-checked={choiceId === CUSTOM}
          tabIndex={tabStop === CUSTOM ? 0 : -1}
          data-slot="account-budget-sync-option"
          data-option={CUSTOM}
          onClick={() => pick(CUSTOM)}
          className={cn(OPTION_ROW, choiceId === CUSTOM && OPTION_ON)}
        >
          <RadioDot on={choiceId === CUSTOM} />
          <span className="font-semibold whitespace-nowrap text-[var(--fg)]">{T.custom}</span>
          <span className="ml-auto flex items-center gap-1">
            <Input
              size="sm"
              inputMode="numeric"
              autoComplete="off"
              aria-label={T.customAria}
              placeholder="0"
              // 서버 값을 고른 채 Tab 으로 실행 단추에 가다가 칸에 들러 「직접 입력」 으로 바뀌지 않게 — 칸은 「직접 입력」 을 골랐을 때만
              // 탭 순서에 든다(누르기 · 탭하기는 그대로 칸을 잡고 고른다).
              tabIndex={choiceId === CUSTOM ? 0 : -1}
              readOnly={running}
              value={customText}
              onFocus={() => pick(CUSTOM)}
              onChange={(e) => {
                if (running) return;
                setCustomText(formatBudgetInput(e.target.value));
                pick(CUSTOM);
              }}
              className="h-9 w-32 bg-[var(--card)] px-2 text-right font-semibold tabular-nums sm:h-8"
            />
            <span className="text-[var(--muted-fg)]">{T.wonUnit}</span>
          </span>
        </div>
      </div>

      {market && (
        <p data-slot="account-budget-sync-market" className={WARN}>
          {T.market}
        </p>
      )}
      {reject !== null && (
        <p data-slot="account-budget-sync-reject" role="alert" className={ERR}>
          {reject === "busy" ? T.rejectBusy : T.rejectNotReady}
        </p>
      )}
      {failed && (
        <p data-slot="account-budget-sync-failed" role="alert" className={ERR}>
          {T.failed}
        </p>
      )}
      {!running && failedKeys.length > 0 && (
        <p data-slot="account-budget-sync-partial" role="alert" className={ERR}>
          {T.partial(failedKeys)}
        </p>
      )}
      {chips !== null && (
        <div data-slot="account-budget-sync-results" className="flex flex-wrap gap-1">
          {chips.map((c) => (
            <CostChipView key={c.server} chip={c} />
          ))}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="secondary" className={cn(HEAD_BUTTON, ADMIN_BUTTON_SECONDARY)} disabled={running} onClick={onClose}>
          {T.cancel}
        </Button>
        <Button
          size="sm"
          className={PRIMARY_BUTTON}
          disabled={value === null || running}
          aria-busy={running || undefined}
          onClick={run}
        >
          {T.run(value)}
        </Button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ① 블록
// ─────────────────────────────────────────────────────────────────────────────

export interface AccountBudgetSyncProps {
  account: AdminAccountMaster;
  overview: AdminUsersOverview | null;
  /** 멈춤 · 기준점 맞추기가 끝난 뒤 — 호출자가 개요를 다시 읽는다(블록은 다시 읽은 값으로 그린다 · 재량 19). */
  onChanged: () => void;
}

export function AccountBudgetSync({ account, overview, onChanged }: AccountBudgetSyncProps) {
  const T = ACCOUNT_BUDGET_SYNC_TEXT;
  const view = accountBudgetSyncView(account, overview);
  const [panelOpen, setPanelOpen] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [pauseError, setPauseError] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  // 패널이 닫히면 포커스를 다시 보이는 머리 단추로(재량 34 — 성공 뒤 상태가 바뀌어 연 단추가 없을 수 있어 첫 단추).
  useEffect(() => {
    if (panelOpen || !restoreFocus.current) return;
    restoreFocus.current = false;
    actionsRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [panelOpen]);

  if (view.status === "none") return null;
  const status = view.status;

  const differ = new Set(DIFFER_WARN.has(status) ? view.differs.map((d) => d.serverKey) : []);
  const showBaseline = status === "off" || status === "diverged";
  const showResume = status === "paused" || status === "stopped";
  const showPause = status === "on" || status === "diverged";
  const lines = statusLinesOf(view);

  const openPanel = () => {
    setPauseError(false);
    setPanelOpen(true);
    // WR-53 — 시트를 연 뒤 시간이 지났을 수 있다. 패널을 열 때 개요를 한 번 다시 읽어 서버 값(= 실행 단추 · basis 값)을 새로 한다.
    onChanged();
  };
  const closePanel = () => {
    restoreFocus.current = true;
    setPanelOpen(false);
  };

  const onPause = async () => {
    if (pauseBusy) return;
    setPauseError(false);
    setPauseBusy(true);
    try {
      await pauseAdminAccountBudgetSync(account.broker, account.accountNo);
      onChanged();
    } catch (err) {
      // 이미 다른 곳에서 꺼진 계좌(409 BUDGET_SYNC_NOT_ON) — 실패가 아니라 화면이 낡은 것이다. 다시 읽어 실제 상태를 보인다
      // (그대로 두면 같은 단추가 같은 거절을 되풀이한다 · 45-10 열린 항목 1).
      if (err instanceof ApiClientError && err.code === "BUDGET_SYNC_NOT_ON") {
        onChanged();
        return;
      }
      // 서버 message 원문은 보이지 않는다(재량 10 · 12) — 고정 문구 한 줄.
      setPauseError(true);
    } finally {
      setPauseBusy(false);
    }
  };

  return (
    <div data-slot="account-budget-sync" data-status={status} className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] leading-[1.5] font-semibold text-[var(--fg)]">{T.title}</span>
        <span data-slot="account-budget-sync-chip" data-status={status} className={CHIP_CLASS[status]}>
          {T.chip[status]}
        </span>
        {!panelOpen && (showBaseline || showResume || showPause) && (
          <div ref={actionsRef} data-slot="account-budget-sync-actions" className="ml-auto flex items-center gap-2">
            {(showBaseline || showResume) && (
              <Button size="sm" className={PRIMARY_BUTTON} disabled={pauseBusy} onClick={openPanel}>
                {showResume ? T.resume : T.baseline}
              </Button>
            )}
            {showPause && (
              <Button
                size="sm"
                variant="ghost"
                className={TEXT_BUTTON}
                disabled={pauseBusy}
                aria-busy={pauseBusy || undefined}
                onClick={onPause}
              >
                {T.pause}
              </Button>
            )}
          </div>
        )}
      </div>

      <div>
        {view.servers.map((s) => {
          const isOrder = s.serverKey === view.orderServer;
          return (
            <div
              key={s.serverKey}
              data-slot="account-budget-sync-server"
              data-server={s.serverKey}
              className="flex flex-wrap items-baseline gap-2 border-t border-[var(--border-subtle)] py-1 text-[12px] leading-[1.5]"
            >
              <span className="w-16 flex-none font-semibold text-[var(--fg-2)]">{s.serverKey}</span>
              {isOrder && <span className="text-[11px] leading-[1.4] font-semibold text-[var(--accent-fg)]">{T.orderTag}</span>}
              {!s.connected ? (
                <span data-slot="account-budget-sync-value" className={cn(ADMIN_CHIP_BASE, ADMIN_TONE_CLASS.warn, "ml-auto")}>
                  {T.offline}
                </span>
              ) : s.budgetKrw === null ? (
                <span data-slot="account-budget-sync-value" className="ml-auto whitespace-nowrap text-[var(--faint)]">
                  {T.unknownValue}
                </span>
              ) : (
                <span
                  data-slot="account-budget-sync-value"
                  className={cn(
                    "ml-auto font-semibold whitespace-nowrap tabular-nums text-[var(--fg)]",
                    differ.has(s.serverKey) && "text-[var(--led-latent)]",
                  )}
                >
                  {s.budgetKrw === 0 ? T.unset : won(s.budgetKrw)}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {!panelOpen && (
        <div data-slot="account-budget-sync-status" aria-live="polite" className="flex flex-col gap-1 empty:hidden">
          {lines.map((l) => (
            <p
              key={l.text}
              data-slot={l.reason ? "account-budget-sync-reason" : undefined}
              className={l.tone === "warn" ? WARN : l.tone === "err" ? ERR : NOTE_LINE}
            >
              {l.text}
            </p>
          ))}
        </div>
      )}

      {panelOpen && <BaselinePanel view={view} account={account} onClose={closePanel} onChanged={onChanged} />}

      {pauseError && (
        <p data-slot="account-budget-sync-pause-error" role="alert" className={ERR}>
          {T.pauseFailed}
        </p>
      )}
    </div>
  );
}
