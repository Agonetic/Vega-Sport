"use client";
// The personal keys of the MCP server (« Paramètres », Assistants), shown when it is on: its address, the keys of the
// account, and a new one, which is readable once. The store keeps a key's print alone (backend/account).
import { useEffect, useState } from "react";
import Link from "next/link";
import { KEY_NAME_MAX } from "../../../../shared/assistant-plans.js";
import { localizePlanLabel } from "../../i18n/domain.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { useTools } from "../../i18n/tools.js";
import { createAccountApi } from "../../services/account-sync.js";
import { PLANS_PATH, paywallMode } from "../../services/plan-access.js";
import { Skeleton } from "../UI.jsx";

const PRO = 3;
const api = createAccountApi();
const QUIET = "account-btn-outline";

function Copy({ text, tl }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={QUIET}
      onClick={() =>
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      <span role="status">{tl(copied ? "mcp.copied" : "mcp.copy")}</span>
    </button>
  );
}

function Line({ title, code, note, children }) {
  return (
    <div className="settings-row settings-key">
      <div className="settings-text">
        <b>{title}</b>
        {code && <code>{code}</code>}
        {note && <small>{note}</small>}
      </div>
      {children}
    </div>
  );
}

export default function AccountKeys() {
  const { t, formatDate, formatNumber } = useI18n();
  const { tl, ready } = useTools();
  const [held, setHeld] = useState(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  // The key just made, whole; the id of the one about to be revoked.
  const [made, setMade] = useState(null);
  const [leaving, setLeaving] = useState(null);

  const read = () =>
    api.getKeys().then(
      (answer) => {
        setHeld(answer);
        setFailed("");
      },
      () => setFailed("read"),
    );
  useEffect(() => {
    read();
  }, []);
  async function run(action) {
    setBusy(true);
    setFailed("");
    try {
      await action();
      await read();
    } catch {
      setFailed("write");
    }
    setBusy(false);
  }

  if (!ready || (!held && !failed))
    return (
      <div className="settings-row">
        <Skeleton label={t("account.loading")} lines={1} />
      </div>
    );
  if (!held)
    return (
      <Line title={tl("mcp.title")} note={tl("mcp.failed")}>
        <button type="button" className={QUIET} onClick={read}>
          {t("errors.retry")}
        </button>
      </Line>
    );
  if (held.level < PRO)
    return (
      <Line
        title={tl("mcp.title")}
        note={t("account.plan.only", { plan: localizePlanLabel(PRO, t) })}
      >
        {paywallMode() && (
          <Link prefetch={false} className={QUIET} href={PLANS_PATH}>
            {t("account.plan.see")}
          </Link>
        )}
      </Line>
    );
  const address = `${location.origin}/mcp`;
  const command =
    made &&
    `claude mcp add --transport http agonetic ${address} --header "Authorization: Bearer ${made.key}"`;
  return (
    <>
      <Line title={tl("mcp.address")} code={address}>
        <Copy text={address} tl={tl} />
      </Line>
      {made && (
        <div className="settings-made" role="group" aria-label={made.name}>
          <Line title={made.name} code={made.key} note={tl("mcp.once")}>
            <Copy text={made.key} tl={tl} />
          </Line>
          <Line title="Claude Code" code={command}>
            <Copy text={command} tl={tl} />
          </Line>
          <button type="button" className={QUIET} onClick={() => setMade(null)}>
            {tl("mcp.done")}
          </button>
        </div>
      )}
      {held.keys.map((key) => (
        <Line
          key={key.id}
          title={key.name}
          note={
            leaving === key.id
              ? tl("mcp.sure")
              : key.lastUsedOn
                ? tl("mcp.used", { date: formatDate(key.lastUsedOn) })
                : tl("mcp.unused")
          }
        >
          {leaving === key.id && (
            <button
              type="button"
              className="account-btn-ghost"
              onClick={() => setLeaving(null)}
            >
              {t("account.cancel")}
            </button>
          )}
          <button
            type="button"
            className={
              leaving === key.id ? "account-btn-danger-outline" : QUIET
            }
            disabled={busy}
            onClick={() => {
              if (leaving !== key.id) return setLeaving(key.id);
              return run(async () => {
                await api.revokeKey(key.id);
                setLeaving(null);
                if (made?.id === key.id) setMade(null);
              });
            }}
          >
            {tl("mcp.revoke")}
          </button>
        </Line>
      ))}
      {held.keys.length < held.max ? (
        <form
          className="settings-row settings-new"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              setMade(await api.createKey(name.trim()));
              setName("");
            });
          }}
        >
          <input
            value={name}
            maxLength={KEY_NAME_MAX}
            placeholder={tl("mcp.name")}
            aria-label={tl("mcp.name")}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
          <button className={QUIET} disabled={busy || !name.trim()}>
            {tl("mcp.create")}
          </button>
        </form>
      ) : (
        <Line title={tl("mcp.limit", { max: held.max })} />
      )}
      {failed && (
        <p className="account-error" role="alert">
          {tl("mcp.failed")}
        </p>
      )}
      {held.left && (
        <p className="settings-left">
          {tl("mcp.left", {
            hour: formatNumber(held.left.hour),
            month: formatNumber(held.left.month),
          })}
        </p>
      )}
    </>
  );
}
