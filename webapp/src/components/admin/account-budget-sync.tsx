"use client";

import { useState } from "react";
import {
  budgetSyncKey,
  budgetSyncViewOf,
  resolveEffectiveOrderServer,
  type AdminAccountMaster,
  type AdminBudgetSyncStopReason,
  type AdminUsersOverview,
  type BudgetSyncStatus,
  type BudgetSyncView,
} from "@gh-radar/shared";

import { Button } from "@/components/ui/button";
import { pauseAdminAccountBudgetSync } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

import { EDIT_ERROR_LINE, WARN_LINE, josaEunNeun } from "./account-editor";
import { linkedAccountOf } from "./account-linked-summary";
import { ADMIN_BUTTON_PRIMARY, ADMIN_CHIP_BASE, ADMIN_TONE_CLASS } from "./reflect-chip";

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
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// 입력 접기 + 판정(블록 · 시트 D-15 · 목록 행 칩이 함께 쓴다)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 계좌 하나의 동기화 보기 — 마스터 자리를 서버 키로 접고 shared `budgetSyncViewOf` 를 부른다.
 * `state`: 개요에 상태 맵이 없으면 `undefined`(「확인 전」) · 맵은 있는데 그 계좌 행이 없으면 `null`(「시작 전」).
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
  const state = map === undefined ? undefined : (map[budgetSyncKey(account.broker, account.accountNo)] ?? null);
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

  if (view.status === "none") return null;
  const status = view.status;

  const differ = new Set(DIFFER_WARN.has(status) ? view.differs.map((d) => d.serverKey) : []);
  const showBaseline = status === "off" || status === "diverged";
  const showResume = status === "paused" || status === "stopped";
  const showPause = status === "on" || status === "diverged";
  const lines = statusLinesOf(view);

  const onPause = async () => {
    if (pauseBusy) return;
    setPauseError(false);
    setPauseBusy(true);
    try {
      await pauseAdminAccountBudgetSync(account.broker, account.accountNo);
      onChanged();
    } catch {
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
          <div data-slot="account-budget-sync-actions" className="ml-auto flex items-center gap-2">
            {(showBaseline || showResume) && (
              <Button size="sm" className={PRIMARY_BUTTON} disabled={pauseBusy} onClick={() => setPanelOpen(true)}>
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

      {pauseError && (
        <p data-slot="account-budget-sync-pause-error" role="alert" className={ERR}>
          {T.pauseFailed}
        </p>
      )}
    </div>
  );
}
