/** Phase 45 Plan 04 — 예수금 동기화 상태부(골격 · RED). */
import type { AdminBudgetSyncAccount, AdminBudgetSyncMode, AdminBudgetSyncStopReason } from "@gh-radar/shared";

import type { JournalCommitted, JournalCommittedPosition } from "../journal/writer.js";
import type { DmaBroker } from "../registry/registry.js";
import type { BudgetSyncStore } from "./budget-sync-store.js";
import type { AdminConnLike } from "./dispatcher.js";
import type { AdminUsersSnapshot } from "./types.js";

export const BUDGET_SYNC_QUIET_MS = 0;
export const BUDGET_SYNC_LAG_SEQ = 0;
export const BUDGET_SYNC_ADVANCE_MIN_MS = 0;
export const INT64_MAX_SEQ = 0n;

export type BudgetSyncSum = (a: {
  gateway: string;
  epoch: string;
  accountNo: string;
  afterSeq: bigint;
  uptoSeq: bigint;
}) => Promise<{ deltaKrw: bigint; fills: number; lastFillSeq: bigint | null }>;

export type BudgetSyncDeps = {
  pipelines: {
    get(key: string):
      | {
          admin: AdminConnLike & { readonly generation: number };
          writer: {
            committedPosition(): { epoch: string; seq: number } | null;
            previousEpoch(): string | null;
            readonly queueDepth: number;
            health(): { readonly seqRegressions: number };
          };
          observer: { readonly state: string };
        }
      | undefined;
  };
  registry: { all(): { key: string; broker: DmaBroker; enabled: boolean }[] };
  store: Pick<BudgetSyncStore, "ready" | "whenReady" | "all" | "get" | "upsert" | "notReadyForMs">;
  sum: BudgetSyncSum;
  now?: () => number;
};

export class BudgetSync {
  constructor(_deps: BudgetSyncDeps) {}
  onSnapshot(_serverKey: string, _input: { generation: number; snapshot: AdminUsersSnapshot }): void {}
  onCommitted(_serverKey: string, _e: JournalCommitted): void {}
  onSourcePosition(_serverKey: string, _pair: JournalCommittedPosition): void {}
  resetGeneration(_serverKey: string): void {}
  modeOf(_broker: DmaBroker, _accountNo: string): AdminBudgetSyncMode | "unknown" {
    return "off";
  }
  msSinceLastFill(_broker: DmaBroker, _accountNo: string): number {
    return -1;
  }
  lastBudget(_serverKey: string, _accountNo: string): { krw: number; atMs: number } | undefined {
    return undefined;
  }
  states(): Record<string, AdminBudgetSyncAccount> | null {
    return {};
  }
  async stopAccount(_broker: DmaBroker, _accountNo: string, _reason: AdminBudgetSyncStopReason): Promise<void> {}
  close(): void {}
}
