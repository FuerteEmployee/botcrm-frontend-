import { useAuth } from "./use-auth";

/**
 * What the company admin keeps from the signed-in sub-admin (Users page →
 * "Hide confidential details"). Everyone else gets all false.
 *
 * The server has already replaced these values with "******" in every answer
 * (backend middleware/confidential_mask.js). Pages use the flags only to show
 * the stars instead of a number they would otherwise compute from them, and to
 * hide controls that could change a value the person cannot see.
 */
export function useConfidential() {
  const { session } = useAuth();
  const h = session?.role === "subadmin" ? session.hideConfidential : undefined;
  return { pay: h?.pay === true, bank: h?.bank === true, ids: h?.ids === true };
}
