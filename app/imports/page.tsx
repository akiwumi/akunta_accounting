import { redirect } from "next/navigation";

/** The bank statement import lives on the reconciliation screen now. */
export default function ImportsPage() {
  redirect("/reconciliation");
}
