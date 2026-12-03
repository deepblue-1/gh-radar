/** Phase 45 Plan 04 — 예수금 동기화 상태 저장소(골격 · RED). */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminBudgetSyncStopReason } from "@gh-radar/shared";

import type { DmaBroker } from "../registry/registry.js";

export type BudgetSyncRow = {
  broker: DmaBroker;
  accountNo: string;
  mode: "on" | "paused" | "stopped";
  members: string[];
  stopReasons: AdminBudgetSyncStopReason[];
  enabledAt: string | null;
  pausedAt: string | null;
  stoppedAt: string | null;
  updatedBy: string;
};

export type BudgetSyncStoreDeps = { supabase: SupabaseClient; retryBaseMs?: number; retryMaxMs?: number; now?: () => number };

export class BudgetSyncStore {
  constructor(_deps: BudgetSyncStoreDeps) {}
  start(): void {}
  get ready(): boolean {
    return false;
  }
  whenReady(): Promise<void> {
    return new Promise(() => undefined);
  }
  all(): BudgetSyncRow[] {
    return [];
  }
  get(_broker: DmaBroker, _accountNo: string): BudgetSyncRow | undefined {
    return undefined;
  }
  async upsert(_row: BudgetSyncRow): Promise<void> {}
  notReadyForMs(): number | null {
    return null;
  }
  close(): void {}
}
