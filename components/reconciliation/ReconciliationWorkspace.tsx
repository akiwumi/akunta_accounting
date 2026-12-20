"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { sendJson } from "@/components/reconciliation/api";
import { BalancePanel } from "@/components/reconciliation/BalancePanel";
import { type CounterAccount } from "@/components/reconciliation/BookingForm";
import { errorMessage, reconciliationCopy } from "@/components/reconciliation/copy";
import { ImportPanel } from "@/components/reconciliation/ImportPanel";
import { LineCard } from "@/components/reconciliation/LineCard";
import { useSessionInfo } from "@/components/layout/SessionContext";
import { type Locale } from "@/lib/i18n/locale";
import type { Workspace } from "@/lib/reconciliation/workspace";

type ReconciliationWorkspaceProps = {
  locale: Locale;
  workspace: Workspace;
  /** From getBusinessAccess() on the server. */
  canWrite: boolean;
  accounts: CounterAccount[];
  today: string;
};

const PAGE = 25;

/** The reconciliation screen: import, go through the lines, check the balance. */
export const ReconciliationWorkspace = ({ locale, workspace, canWrite: serverCanWrite, accounts, today }: ReconciliationWorkspaceProps) => {
  const copy = reconciliationCopy(locale);
  const router = useRouter();
  const session = useSessionInfo();
  const canWrite = serverCanWrite && session.canWrite;
  const [tab, setTab] = useState<"todo" | "done">("todo");
  const [shown, setShown] = useState(PAGE);
  const [, startTransition] = useTransition();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const refresh = () => startTransition(() => router.refresh());
  const { stats } = workspace;
  const sure = workspace.todo.filter((line) => line.suggestions[0]?.confidence === "high").length;
  const lines = tab === "todo" ? workspace.todo : workspace.done;
  const percent = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;

  const acceptSure = async () => {
    setBulkBusy(true);
    setBulkMessage(null);
    setBulkError(null);
    const response = await sendJson<{ accepted: number; failed: unknown[] }>("/api/reconciliation/match", { action: "accept_sure" });
    setBulkBusy(false);
    if (!response.ok) {
      setBulkError(errorMessage(copy, locale, response.body));
      return;
    }
    setBulkMessage(
      [copy.acceptedSure(response.data.accepted), response.data.failed.length > 0 ? copy.acceptFailed(response.data.failed.length) : ""]
        .filter(Boolean)
        .join(" ")
    );
    refresh();
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <ImportPanel locale={locale} canWrite={canWrite} imports={workspace.imports} />

      <article className="card stack" id="lines" style={{ gap: 16, padding: 24 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 style={{ margin: 0 }}>{copy.progressTitle}</h2>
          <p className="note" style={{ maxWidth: "76ch" }}>{copy.progressHelp}</p>
        </div>

        {stats.total === 0 ? (
          <p className="note">{copy.noLines}</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <strong style={{ fontSize: "1.1rem" }}>{copy.progress(stats.done, stats.total)}</strong>
              <span className="note">
                {stats.matched} {copy.statMatched} · {stats.booked} {copy.statBooked} · {stats.ignored} {copy.statIgnored}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={stats.total}
              aria-valuenow={stats.done}
              aria-label={copy.progress(stats.done, stats.total)}
              style={{ height: 8, borderRadius: 999, background: "var(--surface-container-highest)", overflow: "hidden" }}
            >
              <div style={{ width: `${percent}%`, height: "100%", background: "var(--secondary)", transition: "width 240ms ease-out" }} />
            </div>
            {stats.todo === 0 ? (
              <p className="success" role="status" style={{ margin: 0 }}>
                {copy.allDone}
              </p>
            ) : null}
          </div>
        )}

        {canWrite && sure > 0 ? (
          <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={() => void acceptSure()} disabled={bulkBusy}>
              {copy.acceptSure(sure)}
            </button>
            <span className="note">{copy.acceptSureHelp}</span>
          </div>
        ) : null}
        {bulkMessage ? (
          <p className="success" role="status" style={{ margin: 0 }}>
            {bulkMessage}
          </p>
        ) : null}
        {bulkError ? (
          <p className="error" role="alert" style={{ margin: 0 }}>
            {bulkError}
          </p>
        ) : null}

        {stats.total > 0 ? (
          <>
            <div className="row" role="tablist" style={{ gap: 8 }}>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "todo"}
                className={tab === "todo" ? undefined : "secondary"}
                onClick={() => {
                  setTab("todo");
                  setShown(PAGE);
                }}
              >
                {copy.tabTodo(stats.todo)}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "done"}
                className={tab === "done" ? undefined : "secondary"}
                onClick={() => {
                  setTab("done");
                  setShown(PAGE);
                }}
              >
                {copy.tabDone(stats.done)}
              </button>
            </div>

            <ul className="stack" role="tabpanel" style={{ gap: 12, padding: 0, margin: 0 }}>
              {lines.slice(0, shown).map((line) => (
                <LineCard
                  key={`${line.id}:${line.status}`}
                  locale={locale}
                  line={line}
                  canWrite={canWrite}
                  accounts={accounts}
                  vatRegistered={workspace.vatRegistered}
                  onChanged={refresh}
                />
              ))}
            </ul>
            {lines.length > shown ? (
              <button type="button" className="secondary" style={{ alignSelf: "flex-start" }} onClick={() => setShown(shown + PAGE)}>
                {copy.showMore(Math.min(PAGE, lines.length - shown))}
              </button>
            ) : null}
          </>
        ) : null}
      </article>

      <BalancePanel locale={locale} canWrite={canWrite} balance={workspace.balance} today={today} />
    </div>
  );
};
