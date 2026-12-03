"use client";

import { useId, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  formatEokMan,
  hgOf,
  isGateRejectedPend,
  kstDateIso,
  pendAccKeys,
  settlementDateLabel,
  settlementStampLabel,
  type SettlementLedgerRow,
  type SettlementPend,
  type SettlementSettleRow,
} from "@gh-radar/shared";

import { josaEulReul } from "@/components/admin/account-editor";
import { ADMIN_BUTTON_SECONDARY, ADMIN_CHIP_BASE, ADMIN_TONE_CLASS } from "@/components/admin/reflect-chip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { accLabel, ledgerFlowParts, ledgerKindLabel, personName } from "./settlement-format";

/**
 * LedgerRow — 활동 카드(⑥)의 계좌 거래 줄 하나(UI-SPEC ⑥ · 목업 `ledRow` · D-19 · D-20 · D-22 · D-26).
 *
 * - 줄은 `<button aria-expanded>` — 누르면 그 아래에 펼침 상자가 열린다(바로 시트를 열지 않는다 · D-22).
 *   펼침 상자는 버튼의 형제다(「다시 반영」 · 「고치기」 도 버튼이라 안에 넣을 수 없다).
 * - 좁으면 두 줄(「날짜 흐름 금액 셰브론」 / 「날짜 꼬리표」) · 정산 본문 ≥ 768 이면 한 줄.
 * - 꼬리표 조합(목업 그대로): 거래 종류(중립) · 법인 용역이면 「법인 용역 · 개인 이체 아님」(ok) 아니고 명의가 바뀌면 「현중 → 근형」(warn) ·
 *   바로 출금 줄이면 「M/D 정산」(중립) · 못 보낸 예수금이 있으면 「예수금 미반영」(err) · 메모(꼬리표 아님 · 12 `--muted-fg`).
 * - 펼침: 적은 사람(배포 때 넣은 줄은 「배포 때 미리 넣은 내역」) · 고친 사람 · 예수금(반영함 / 그대로 둠 / 사유별 미반영 문장 + 「다시 반영」 ·
 *   게이트 거절이면 그 아래 안내 줄 — Phase 45 D-07) ·
 *   단추 줄(바로 출금 줄은 단추 대신 안내 문장 · 아니면 핸들러가 있을 때만 「고치기」 · 「지우기」 — 누를 수 없는 단추를 두지 않는다).
 * - 금액은 부호 · 방향색 없는 `formatEokMan`(거래 금액은 무색).
 */

/** 펼침 줄 버튼 공통 — hover · 열림 면. 포커스 링은 전역 규칙 그대로(이 버튼에 링 클래스를 따로 달지 않는다 — 터치 링 규율). */
export const ACTIVITY_ROW_BUTTON =
  "grid w-full items-center gap-x-3 gap-y-1 rounded-[8px] px-1 py-3 text-left text-[14px] hover:bg-[color-mix(in_oklab,var(--muted)_60%,transparent)]";
export const ACTIVITY_ROW_OPEN = "bg-[color-mix(in_oklab,var(--muted)_60%,transparent)]";
/** 펼침 상자(`.sub`). */
export const ACTIVITY_SUB = "mb-2 rounded-[12px] bg-[var(--muted)] px-4 py-1";
/** 펼침 단추 줄(`.ma`). */
export const ACTIVITY_ACTIONS =
  "flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-2 pb-3 text-[12px] first:border-t-0";
/**
 * 터치 히트 44(quick 261121-gdx · 44-UI-REVIEW 5 · 8) — 보이는 크기는 그대로 두고 누르는 영역만 세로 44.
 * 위아래로 넘친 부분은 투명 의사 요소(reflect-box 스위치 `after:` 히트 선례). 높이가 18 이든 32 든 가운데 기준 44.
 * 줄바꿈된 알약 줄 사이(틈 8)에서는 위아래 히트가 4px 겹친다(뒤 DOM 이 이김 · 보이는 알약 면은 가리지 않음).
 */
export const SETTLE_HIT_44 =
  "relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";
/** 펼친 줄 작은 버튼 — `--muted` 상자 위 `--card` 면 + 테두리(researcher decision 22) · 히트 44. */
export const ACTIVITY_SMALL_BUTTON = cn(
  ADMIN_BUTTON_SECONDARY,
  "bg-[var(--card)] ring-1 ring-inset ring-[var(--border-subtle)]",
  SETTLE_HIT_44,
);
/** 형제 줄 위 hairline · 첫 줄 없음. */
export const ACTIVITY_ITEM = "border-t border-[var(--border-subtle)] first:border-t-0";

const CHIP_NEUTRAL = "bg-[var(--muted)] text-[var(--fg-2)]";

/** 셰브론(장식) — 열림 180° · 200ms. */
export function RowChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronDown
      aria-hidden="true"
      className={cn(
        "size-4 text-[var(--faint)] transition-transform duration-200 motion-reduce:transition-none",
        open && "rotate-180",
        className,
      )}
    />
  );
}

/** 펼침 메타 줄(`.mr`) — 라벨 왼쪽 · 값 오른쪽(좁으면 다음 줄 오른쪽). */
export function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      data-slot="settlement-meta"
      className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-[var(--border-subtle)] py-2 text-[12px] first:border-t-0"
    >
      <span className="text-[var(--muted-fg)]">{label}</span>
      <span className="ml-auto min-w-0 text-right text-[var(--fg)]">{children}</span>
    </div>
  );
}

/** 「적은 사람」 · (고쳤으면) 「고친 사람」 줄 — 이메일은 `break-all`. */
export function WhoMeta({
  by,
  at,
  seeded = false,
  editedBy = null,
  editedAt = null,
}: {
  by: string | null;
  at: string;
  seeded?: boolean;
  editedBy?: string | null;
  editedAt?: string | null;
}) {
  return (
    <>
      <MetaRow label="적은 사람">
        {seeded ? (
          "배포 때 미리 넣은 내역"
        ) : (
          <>
            <span className="break-all">{by ?? "—"}</span>
            {" · "}
            {settlementStampLabel(at)}
          </>
        )}
      </MetaRow>
      {editedBy !== null && editedAt !== null && (
        <MetaRow label="고친 사람">
          <span className="break-all">{editedBy}</span>
          {" · "}
          {settlementStampLabel(editedAt)}
        </MetaRow>
      )}
    </>
  );
}

/**
 * 못 보낸 예수금 문장(D-26 · 「플랜 단계 보강」) — 사유별로 계좌를 묶는다. 계좌 순서는 SETTLEMENT_ACCOUNTS 순서.
 * 「KB 정근형 · 교보 정근형 미반영 — 매매 서버에 보내지 못했어요」.
 *
 * Phase 45(D-06 · UI-SPEC ⑥ · 보충 N3 · 재량 32) — 줄 순서 = 체결 중(`sync_busy`) → 체결 기록 확인 전(`sync_not_ready`) →
 * 보내지 못함(일부 서버만 받은 `partial` 포함) → 0 이하. server `pendMessage`(settlement-budget.ts)와 같은 네 문장 · 같은 순서 —
 * 두 벌이라 각 시험이 잠근다.
 */
export function pendLines(pend: SettlementPend): string[] {
  const keys = pendAccKeys(pend);
  const busy = keys.filter((k) => pend[k]?.reason === "sync_busy");
  const notReady = keys.filter((k) => pend[k]?.reason === "sync_not_ready");
  const below = keys.filter((k) => pend[k]?.reason === "below_one");
  const other = keys.filter((k) => !busy.includes(k) && !notReady.includes(k) && !below.includes(k));
  const names = (ks: typeof keys) => ks.map(accLabel).join(" · ");
  const out: string[] = [];
  if (busy.length > 0) out.push(`${names(busy)} 미반영 — 체결 중이라 반영하지 못했어요`);
  if (notReady.length > 0) out.push(`${names(notReady)} 미반영 — 체결 기록을 확인하지 못해 반영하지 못했어요`);
  if (other.length > 0) out.push(`${names(other)} 미반영 — 매매 서버에 보내지 못했어요`);
  if (below.length > 0) out.push(`${names(below)} 미반영 — 예수금이 0 이하가 되어 보내지 않았어요`);
  return out;
}

/**
 * 「다시 반영」 안내 줄(D-07 · UI-SPEC ⑥ · 재량 16 · 18) — 게이트 거절 계좌(`isGateRejectedPend`)가 있을 때만.
 * 다시 반영은 그 계좌를 누른 순간의 예수금 ± 이 거래 금액으로 보낸다(목표값 대조 없음).
 * 계좌 하나면 그 계좌 `deltaKrw` 부호로 「…에서 N을 빼서」 / 「…에 N을 더해서」 · 둘 이상이면 고정 문장.
 * 일부 서버만 받은 미반영(`partial`)은 이 안내가 없다(그 경우 다시 반영 계산이 다르다).
 */
function PendGuide({ pend }: { pend: SettlementPend }) {
  const gate = pendAccKeys(pend).filter((k) => {
    const e = pend[k];
    return e !== undefined && isGateRejectedPend(e.reason);
  });
  if (gate.length === 0) return null;
  let body: ReactNode;
  if (gate.length > 1) {
    body = "다시 반영은 누른 순간의 예수금에 계좌마다 이 거래 금액을 더하거나 빼서 보내요.";
  } else {
    const delta = pend[gate[0]!]!.deltaKrw;
    const amt = formatEokMan(Math.abs(delta));
    const amtWord = (
      <span className="whitespace-nowrap">
        {amt}
        {josaEulReul(amt)}
      </span>
    );
    body =
      delta < 0 ? (
        <>다시 반영은 누른 순간의 예수금에서 {amtWord} 빼서 보내요.</>
      ) : (
        <>다시 반영은 누른 순간의 예수금에 {amtWord} 더해서 보내요.</>
      );
  }
  return (
    <span data-slot="settlement-pend-guide" className="mt-1 block break-keep text-[12px] text-[var(--muted-fg)]">
      {body}
    </span>
  );
}

/** 정산이 만든 줄의 「M/D」 — 정산을 확정한 날(KST). */
export function settleDateLabel(settle: Pick<SettlementSettleRow, "createdAt">, nowIso: string): string {
  return settlementDateLabel(kstDateIso(new Date(settle.createdAt)), nowIso);
}

export interface LedgerRowProps {
  row: SettlementLedgerRow;
  /** 바로 출금 줄이면 그 줄을 만든 정산(없으면 null). */
  settle: SettlementSettleRow | null;
  open: boolean;
  onToggle: () => void;
  nowIso: string;
  /** 44-10 이 단다 — 없으면 단추를 그리지 않는다. */
  onEdit?: (row: SettlementLedgerRow) => void;
  onDelete?: (row: SettlementLedgerRow) => void;
  /** 못 보낸 예수금 다시 반영(D-26) — 없으면 링크를 그리지 않는다. */
  onRetry?: (id: number) => void;
  retrying: boolean;
  /** 「다시 반영하지 못했어요 · …」 완성 문장. */
  retryError: string | null;
}

export function LedgerRow({
  row,
  settle,
  open,
  onToggle,
  nowIso,
  onEdit,
  onDelete,
  onRetry,
  retrying,
  retryError,
}: LedgerRowProps) {
  const subId = useId();
  const flow = ledgerFlowParts(row);
  const hg = hgOf(row);
  const lines = pendLines(row.pend);
  const hasPend = lines.length > 0;
  const fromSettle = row.settleId !== null;
  const settleLabel = settle ? settleDateLabel(settle, nowIso) : null;
  const canEdit = !fromSettle && (onEdit !== undefined || onDelete !== undefined);

  return (
    <div data-slot="settlement-ledger-item" data-id={row.id} className={ACTIVITY_ITEM}>
      <button
        type="button"
        data-slot="settlement-ledger-row"
        aria-expanded={open}
        aria-controls={open ? subId : undefined}
        onClick={onToggle}
        className={cn(
          ACTIVITY_ROW_BUTTON,
          "grid-cols-[52px_minmax(0,1fr)_auto_16px] @min-[768px]/settle:grid-cols-[56px_208px_minmax(0,1fr)_auto_16px]",
          open && ACTIVITY_ROW_OPEN,
        )}
      >
        <span
          data-slot="settlement-row-date"
          className="col-start-1 row-span-2 row-start-1 whitespace-nowrap text-[12px] text-[var(--muted-fg)] @min-[768px]/settle:row-span-1"
        >
          {settlementDateLabel(row.txDate, nowIso)}
        </span>
        <span
          data-slot="settlement-ledger-flow"
          className="col-start-2 row-start-1 min-w-0 break-keep font-semibold text-[var(--fg)]"
        >
          {flow.from}
          <span className="mx-0.5 font-normal text-[var(--faint)]"> → </span>
          {flow.to}
        </span>
        <span className="col-span-3 col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-1 @min-[768px]/settle:col-span-1 @min-[768px]/settle:col-start-3 @min-[768px]/settle:row-start-1">
          <Tag className={CHIP_NEUTRAL}>{ledgerKindLabel(row.kind)}</Tag>
          {row.via === "corp_service" ? (
            <Tag className={ADMIN_TONE_CLASS.ok}>법인 용역 · 개인 이체 아님</Tag>
          ) : hg ? (
            <Tag className={cn(ADMIN_TONE_CLASS.warn, "text-[var(--settle-warn-fg)]")}>
              {personName(hg.from).slice(1)} → {personName(hg.to).slice(1)}
            </Tag>
          ) : null}
          {settleLabel && <Tag className={CHIP_NEUTRAL}>{settleLabel} 정산</Tag>}
          {hasPend && <Tag className={ADMIN_TONE_CLASS.err}>예수금 미반영</Tag>}
          {row.memo && (
            <span
              data-slot="settlement-ledger-memo"
              className="min-w-0 break-keep text-[12px] text-[var(--muted-fg)]"
            >
              {row.memo}
            </span>
          )}
        </span>
        <span
          data-slot="settlement-ledger-amt"
          className="col-start-3 row-start-1 whitespace-nowrap text-right font-semibold tabular-nums text-[var(--fg)] @min-[768px]/settle:col-start-4"
        >
          {formatEokMan(row.amountKrw)}
        </span>
        <RowChevron open={open} className="col-start-4 row-start-1 @min-[768px]/settle:col-start-5" />
      </button>

      {open && (
        <div id={subId} data-slot="settlement-ledger-sub" className={ACTIVITY_SUB}>
          <WhoMeta
            by={row.createdBy}
            at={row.createdAt}
            seeded={row.seeded}
            editedBy={row.editedBy}
            editedAt={row.editedAt}
          />
          <MetaRow label="예수금">
            {hasPend
              ? lines.map((line, i) => (
                  <span key={line} data-slot="settlement-pend-line" className="block break-keep text-[var(--destructive)]">
                    {line}
                    {i === lines.length - 1 && onRetry && (
                      <>
                        {" "}
                        <button
                          type="button"
                          disabled={retrying}
                          aria-busy={retrying || undefined}
                          onClick={() => onRetry(row.id)}
                          className="ml-1 text-[var(--accent-fg)] hover:underline disabled:opacity-50 disabled:hover:no-underline"
                        >
                          다시 반영
                        </button>
                      </>
                    )}
                  </span>
                ))
              : row.reflect
                ? "반영함"
                : "그대로 둠"}
            {hasPend && <PendGuide pend={row.pend} />}
          </MetaRow>
          {retryError && (
            <p
              data-slot="settlement-retry-error"
              role="alert"
              className="pb-2 text-right break-keep text-[12px] text-[var(--destructive)]"
            >
              {retryError}
            </p>
          )}
          {fromSettle ? (
            <div data-slot="settlement-ledger-actions" className={ACTIVITY_ACTIONS}>
              <span className="text-[var(--muted-fg)]">
                {settleLabel ? `${settleLabel} ` : ""}정산 때 만든 줄이에요 — 그 정산을 취소하면 함께 사라져요
              </span>
            </div>
          ) : (
            canEdit && (
              <div data-slot="settlement-ledger-actions" className={ACTIVITY_ACTIONS}>
                {onEdit && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onEdit(row)}
                    className={ACTIVITY_SMALL_BUTTON}
                  >
                    고치기
                  </Button>
                )}
                {onDelete && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onDelete(row)}
                    className={cn(ACTIVITY_SMALL_BUTTON, "text-[var(--destructive)]")}
                  >
                    지우기
                  </Button>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

function Tag({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span data-slot="settlement-ledger-tag" className={cn(ADMIN_CHIP_BASE, className)}>
      {children}
    </span>
  );
}
