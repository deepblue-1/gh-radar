import { budgetSyncViewOf, type AdminAccountMaster, type AdminUsersOverview, type BudgetSyncView } from "@gh-radar/shared";

// RED 뼈대 — Task 1 GREEN 에서 채운다.
export const ACCOUNT_BUDGET_SYNC_TEXT = {} as const;

export function accountBudgetSyncView(_account: AdminAccountMaster, _overview: AdminUsersOverview | null): BudgetSyncView {
  return budgetSyncViewOf({ state: undefined, servers: [], orderServer: null });
}

export interface AccountBudgetSyncProps {
  account: AdminAccountMaster;
  overview: AdminUsersOverview | null;
  onChanged: () => void;
}

export function AccountBudgetSync(_props: AccountBudgetSyncProps) {
  return null;
}
