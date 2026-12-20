"use client";

import { useEffect } from "react";

/** Reloads the page the person was trying to open. Also does so by itself once the connection returns. */
export function OfflineRetry({ label }: { label: string }) {
  useEffect(() => {
    const onOnline = () => window.location.reload();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return (
    <button type="button" className="offlineRetry" onClick={() => window.location.reload()}>
      {label}
    </button>
  );
}
