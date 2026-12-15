import { MAX_CHILDREN } from "@/lib/account";

export const FAMILY_ACCOUNT_ONLY = "This report can only be saved to a family account.";

/**
 * A full family's answer when the public start would add a child (DRAFT, needs Cedric's yes). Saved children start
 * their test from Account (2026-12-12), so this never offers them. The save screen links the last word to /account.
 */
export const ACCOUNT_FULL_LEAD = `Your account already has ${MAX_CHILDREN} children. Start this child's test from`;
export const ACCOUNT_FULL = `${ACCOUNT_FULL_LEAD} Account.`;
