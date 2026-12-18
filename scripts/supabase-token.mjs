import { execFileSync } from "node:child_process";

export const PROJECT = "cdjobwsyzndtltzfpyqa";
export const KEYCHAIN_ITEM = "supabase-pagewise";

function keychainToken() {
  if (process.platform !== "darwin") return undefined;
  try {
    const token = execFileSync("security", ["find-generic-password", "-s", KEYCHAIN_ITEM, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return token.trim() || undefined;
  } catch {
    return undefined;
  }
}

export const supabaseToken = () => process.env.SUPABASE_ACCESS_TOKEN || keychainToken();
