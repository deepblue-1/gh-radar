'use client';

import { useState } from 'react';

import {
  launchTailProbeChipText,
  shiftLaunchTailProbeDraft,
  validateLaunchTailProbeDraft,
  type LaunchFire,
  type LaunchMarket,
  type LaunchPlanEntry,
  type LaunchTailProbeFire,
} from '@gh-radar/shared';

import { Button } from '@/components/ui/button';
import { planDraftCheck, sameOffsets, saveResultViewOf, shiftPlanDraft, type SaveTone } from '@/lib/launch-plan-view';
import { cn } from '@/lib/utils';

import { LaunchPlanEditor, type LaunchPlanSaveState } from './launch-plan-editor';
import { LaunchShiftButtons } from './launch-shift-buttons';
import { LaunchTailProbeEditor } from './launch-tail-probe-bar';
import { ADMIN_BUTTON_PRIMARY, ADMIN_BUTTON_SECONDARY, ReflectChip } from './reflect-chip';

/**
 * 경계 지도 패널 편집 칸 — 발사 시각과 탐침을 한 칸에서 함께 고친다(261201 · 채택 목업
 * `.planning/quick/261201-launch-unified-edit/reference/mockup-launch-unified-edit.html` 변형 B).
 *
 * - 패널의 「고치기」 하나가 연다. 고칠 수 있는 구역만 그린다 — `plan` null(서버 계획을 못 읽음 · 08:30 모르는 서버)이면 탐침만,
 *   `tailProbe` null(08:30 · 탐침 모르는 서버 · 값을 못 읽음)이면 발사 시각만. 못 고치는 쪽 사정은 패널의 줄이 이미 말한다.
 * - 맨 위 「전체 이동」 한 줄이 켠 구역(「발사 시각」 · 「탐침」 — 기본 둘 다 켬)을 같이 옮긴다. 구역이 하나뿐이면 켬/끔 없이 그것만.
 *   빈 탐침은 옮길 것이 없어 건너뛴다. 켠 구역 하나라도 한도 밖 · 검증 오류면 그 버튼 비활성 · 저장 중 비활성.
 * - 「저장」 하나 = 바뀐 구역만 지도 탭이 차례로 보낸다(발사 시각 → 탐침 · 한쪽이 실패해도 다른 쪽은 보낸다). 켜짐 = 한 구역이라도
 *   바뀜 · 모든 구역 검증 통과 · 저장 중 아님. 교보 09:00:30 N 의 서버 K · Q 가 갈라져 있으면(`plan.common.split`) 값이 같아도
 *   발사 시각은 바뀐 것으로 본다(저장이 둘을 맞춘다).
 * - 결과 = 구역마다 한 줄(Admin 칩 + 결과 줄 `saveResultViewOf`). 실패한 구역은 고친 값이 그대로 남아 「저장」 이면 그것만 다시 간다.
 * - 「되돌리기」 = 두 구역 다 서버 값(둘 다 같으면 비활성).
 * - 저장 중에도 입력은 막지 않는다(값 유지 · 버튼만 「저장 중…」).
 */

export interface LaunchPanelEditPlan {
  /** 서버 현재 값(이 칸 · 교보 N 공통이면 N/K) — 「되돌리기」 · 변경 판정 기준. */
  entry: LaunchPlanEntry;
  draft: readonly string[];
  onDraft: (draft: string[]) => void;
  common?: { split: { K: readonly number[]; Q: readonly number[] } | null } | null;
}

export interface LaunchPanelEditTailProbe {
  fire: LaunchTailProbeFire;
  /** 서버 현재 값(정렬) — 「되돌리기」 · 변경 판정 기준. */
  server: readonly number[];
  draft: readonly string[];
  onDraft: (draft: string[]) => void;
  common?: boolean;
  /** 그 시장 계획 조각 — 「+ 추가」 기준. */
  planOffsets: readonly number[];
  combined?: ReadonlySet<number> | null;
  combinedTitle?: string;
}

/** 「저장」 이 보낼 구역. */
export interface LaunchPanelSaveTargets {
  plan: boolean;
  tailProbe: boolean;
}

export interface LaunchPanelEditorProps {
  gateway: string;
  fire: LaunchFire;
  market: LaunchMarket;
  plan: LaunchPanelEditPlan | null;
  tailProbe: LaunchPanelEditTailProbe | null;
  onSave: (targets: LaunchPanelSaveTargets) => void;
  saving?: boolean;
  /** 마지막 저장 결과(구역마다 · 없으면 null). */
  planResult?: LaunchPlanSaveState | null;
  tailProbeResult?: LaunchPlanSaveState | null;
}

const LABEL = 'min-w-[44px] shrink-0 text-[12.5px] font-semibold text-[var(--muted-fg)]';
const HINT = 'text-[11.5px] break-keep text-[var(--muted-fg)]';
const LINE_TONE: Record<SaveTone, string> = {
  ok: 'text-[var(--muted-fg)]',
  err: 'text-[var(--destructive)]',
  warn: 'text-[var(--led-latent)]',
};

interface Shifted {
  plan: string[] | null;
  tailProbe: string[] | null;
}

export function LaunchPanelEditor({
  gateway,
  fire,
  market,
  plan,
  tailProbe,
  onSave,
  saving = false,
  planResult = null,
  tailProbeResult = null,
}: LaunchPanelEditorProps) {
  const [move, setMove] = useState({ plan: true, tailProbe: true });
  const both = plan !== null && tailProbe !== null;
  const movePlan = plan !== null && (!both || move.plan);
  const moveTailProbe = tailProbe !== null && (!both || move.tailProbe);

  const planCheck = plan === null ? null : planDraftCheck(fire, plan.draft);
  const tpCheck = tailProbe === null ? null : validateLaunchTailProbeDraft(tailProbe.fire, tailProbe.draft);
  const planChanged =
    plan !== null &&
    planCheck !== null &&
    planCheck.ok &&
    ((plan.common?.split ?? null) !== null || !sameOffsets(planCheck.values, plan.entry.offsets_us));
  const tpChanged = tailProbe !== null && tpCheck !== null && tpCheck.ok && !sameOffsets(tpCheck.values, tailProbe.server);
  const invalid = (planCheck !== null && !planCheck.ok) || (tpCheck !== null && !tpCheck.ok);
  const canSave = !invalid && (planChanged || tpChanged) && !saving;

  const planChips = plan === null ? [] : plan.entry.offsets_us.map(launchTailProbeChipText);
  const tpChips = tailProbe === null ? [] : tailProbe.server.map(launchTailProbeChipText);
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  const pristine = (plan === null || same(plan.draft, planChips)) && (tailProbe === null || same(tailProbe.draft, tpChips));

  const shift = (d: number): Shifted | null => {
    let p: string[] | null = null;
    let t: string[] | null = null;
    if (movePlan && plan !== null) {
      p = shiftPlanDraft(fire, plan.draft, d);
      if (p === null) return null;
    }
    if (moveTailProbe && tailProbe !== null && tailProbe.draft.length > 0) {
      t = shiftLaunchTailProbeDraft(tailProbe.fire, tailProbe.draft, d);
      if (t === null) return null;
    }
    return p === null && t === null ? null : { plan: p, tailProbe: t };
  };
  const onShift = (n: Shifted) => {
    if (n.plan !== null) plan?.onDraft(n.plan);
    if (n.tailProbe !== null) tailProbe?.onDraft(n.tailProbe);
  };

  const changedNames = [planChanged && '발사 시각', tpChanged && '탐침'].filter((s): s is string => typeof s === 'string');

  return (
    <div
      data-slot="launch-panel-editor"
      data-gateway={gateway}
      data-market={market}
      className="flex min-w-0 flex-col gap-3 rounded-[16px] bg-[var(--band)] px-4 py-3.5 text-[12.5px] text-[var(--fg-2)]"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className={LABEL}>전체 이동</span>
        <LaunchShiftButtons slot="launch-edit-shift" ariaPrefix="전체" shift={shift} onShift={onShift} disabled={saving} />
        {both && (
          <span role="group" aria-label="옮길 것" className="inline-flex gap-1">
            <MoveToggle label="발사 시각" slot="plan" on={move.plan} onToggle={() => setMove((m) => ({ ...m, plan: !m.plan }))} />
            <MoveToggle
              label="탐침"
              slot="tail-probe"
              on={move.tailProbe}
              onToggle={() => setMove((m) => ({ ...m, tailProbe: !m.tailProbe }))}
            />
          </span>
        )}
        <span className={HINT}>µs · − 더 이르게 · + 더 늦게</span>
      </div>

      {plan !== null && (
        <LaunchPlanEditor gateway={gateway} fire={fire} draft={plan.draft} onDraft={plan.onDraft} common={plan.common ?? null} />
      )}
      {tailProbe !== null && (
        <div className={cn(plan !== null && 'border-t border-[var(--border-subtle)] pt-2.5')}>
          <LaunchTailProbeEditor
            gateway={gateway}
            fire={tailProbe.fire}
            market={market}
            common={tailProbe.common ?? false}
            draft={tailProbe.draft}
            planOffsets={tailProbe.planOffsets}
            combined={tailProbe.combined ?? null}
            combinedTitle={tailProbe.combinedTitle ?? ''}
            onDraft={tailProbe.onDraft}
          />
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-2 border-t border-[var(--border-subtle)] pt-2.5">
        <div data-slot="launch-edit-hint" className={HINT}>
          정각 기준 · 숫자만 치면 정각 −, 정각 뒤는 앞에 + · 저장할 때 이른 시각부터 정렬
        </div>
        {planResult !== null && (
          <ResultRow slot="launch-plan-result" label="발사 시각" gateway={gateway} fire={fire} result={planResult} />
        )}
        {tailProbeResult !== null && (
          <ResultRow slot="launch-tail-probe-result" label="탐침" gateway={gateway} fire={fire} result={tailProbeResult} />
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!invalid && (
            <span data-slot="launch-edit-changed" className="text-[12px] break-keep text-[var(--muted-fg)]">
              {changedNames.length === 0 ? (
                '바뀐 것 없음'
              ) : (
                <>
                  {'바뀐 것 '}
                  <b className="font-semibold text-[var(--fg)]">{changedNames.join(' · ')}</b>
                </>
              )}
            </span>
          )}
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-slot="launch-edit-revert"
            disabled={pristine}
            onClick={() => {
              plan?.onDraft(planChips);
              tailProbe?.onDraft(tpChips);
            }}
            className={ADMIN_BUTTON_SECONDARY}
          >
            되돌리기
          </Button>
          <Button
            type="button"
            size="sm"
            data-slot="launch-edit-save"
            disabled={!canSave}
            onClick={() => onSave({ plan: planChanged, tailProbe: tpChanged })}
            className={ADMIN_BUTTON_PRIMARY}
          >
            {saving ? '저장 중…' : '저장'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function MoveToggle({ label, slot, on, onToggle }: { label: string; slot: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-slot="launch-edit-move"
      data-move={slot}
      aria-pressed={on}
      onClick={onToggle}
      className={cn(
        'inline-flex h-7 items-center rounded-full px-2.5 text-[12px] font-semibold whitespace-nowrap',
        on
          ? 'bg-[color-mix(in_oklab,var(--primary)_16%,transparent)] text-[var(--primary)]'
          : 'bg-[var(--muted)] text-[var(--muted-fg)]',
      )}
    >
      {on ? `✓ ${label}` : label}
    </button>
  );
}

/** 구역 하나의 저장 결과 — 「발사 시각」/「탐침」 라벨 + Admin 칩 + 결과 줄(`<slot>-line`). */
function ResultRow({
  slot,
  label,
  gateway,
  fire,
  result,
}: {
  slot: string;
  label: string;
  gateway: string;
  fire: LaunchFire;
  result: LaunchPlanSaveState;
}) {
  const view = saveResultViewOf(result.result, fire, result.at, result.reread);
  return (
    <div data-slot={slot} className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-[52px] text-[12.5px] font-semibold text-[var(--fg-2)]">{label}</span>
      <ReflectChip serverKey={gateway} tone={view.chip.tone} text={view.chip.text} message={view.chip.title} />
      <span
        data-slot={`${slot}-line`}
        data-tone={view.line.tone}
        role={view.line.tone === 'ok' ? 'status' : 'alert'}
        className={cn('text-[12.5px] break-keep', LINE_TONE[view.line.tone])}
      >
        {view.line.text}
      </span>
    </div>
  );
}
