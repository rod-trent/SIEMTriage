import { cookies } from "next/headers";

/**
 * Dev auth stub. Replace this module with NextAuth + MSAL Entra ID provider
 * for production. The rest of the app pulls the current user only through
 * getCurrentUser(), so swapping in real Entra SSO is one file's worth of work.
 */
export interface CurrentUser {
  email: string;
  displayName: string;
  isAnalyst: boolean;
}

export async function getCurrentUser(): Promise<CurrentUser> {
  const c = await cookies();
  const email = c.get("triage_dev_user")?.value ?? "analyst@dev.local";
  return {
    email,
    displayName: email.split("@")[0] ?? email,
    isAnalyst: true,
  };
}
