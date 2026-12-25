"use client";
// /assistant: the question, then its answer as it is written. The texts come from the server (i18n/assistant-server.js);
// the conversation lives in this tab alone (services/assistant-client.js), and Agonetic keeps only how many were asked.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  QUESTION_MAX,
  ASSISTANT_PLANS,
} from "../../../shared/assistant-plans.js";
import { LEVELS } from "../../../shared/plan-access.js";
import { useAccount } from "../hooks/useAccount.js";
import { translate } from "../i18n/engine.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { signInHref } from "../services/account-links.js";
import { fetchAssistant, refreshSession } from "../services/account-state.js";
import {
  askAssistant,
  historyOf,
  keepTurns,
  keptTurns,
  resetOf,
  spentOf,
} from "../services/assistant-client.js";
import { PLANS_PATH, paywallMode } from "../services/plan-access.js";
import AssistantAnswer from "./AssistantAnswer.jsx";
import s from "./AssistantChat.module.css";

const HERE = "/assistant";

function Arrow() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 16V4.5M5 9.2l5-4.9 5 4.9" />
    </svg>
  );
}

function Turn({ turn, copy, onRetry, last }) {
  const { t } = useI18n();
  const { running, answer, steps, stop, error } = turn;
  const step = steps.at(-1);
  const named = (one) =>
    `${copy.tools[one.tool] ?? copy.thinking}${one.subject ? `, ${one.subject}` : ""}`;
  // While it reads, the read under way; once it writes, what the answer was drawn from.
  const read = answer || !running ? [...new Set(steps.map(named))] : [];
  return (
    <article className={s.turn} data-last={last || undefined}>
      <h2>{turn.question}</h2>
      {running && !answer ? (
        <p className={s.step} data-running="">
          {step ? named(step) : copy.thinking}
        </p>
      ) : (
        read.length > 0 && <p className={s.step}>{read.join(" · ")}</p>
      )}
      <div className={s.answer} aria-live="polite" aria-busy={Boolean(running)}>
        <AssistantAnswer text={answer} isWriting={running} />
      </div>
      {error ? (
        <p className={s.note} role="alert">
          {copy.failed} {error.refunded && copy.uncounted}
          {onRetry && (
            <button type="button" className={s.pill} onClick={onRetry}>
              {t("errors.retry")}
            </button>
          )}
        </p>
      ) : (
        copy[stop] && <p className={s.note}>{copy[stop]}</p>
      )}
    </article>
  );
}

export default function AssistantChat({ copy }) {
  const { t, lang, locale } = useI18n();
  const { status, user } = useAccount();
  const [turns, setTurns] = useState([]);
  const [text, setText] = useState("");
  // What the account may still ask: { level, left }, null until read. `closed`: a refusal's own words on it.
  const [quota, setQuota] = useState(null);
  const [closed, setClosed] = useState(null);
  const field = useRef(null);
  const thread = useRef(null);
  const running = useRef(null);
  const isRunning = Boolean(turns.at(-1)?.running);

  useEffect(() => {
    // The example chosen before signing in: in the field, asked by whoever reads it (never on its own).
    setText(
      new URLSearchParams(location.search).get("q")?.slice(0, QUESTION_MAX) ??
        "",
    );
    refreshSession().then(({ status }) => {
      if (status === "signed-in") setTurns(keptTurns());
    });
    return () => running.current?.abort();
  }, []);
  const accountId = user?.id;
  useEffect(() => {
    if (!accountId) return undefined;
    let isHere = true;
    fetchAssistant().then((answer) => isHere && answer && setQuota(answer));
    return () => {
      isHere = false;
    };
  }, [accountId]);
  // The field grows with what is typed, to eight lines.
  useEffect(() => {
    const node = field.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [text, status]);

  // The question just asked goes to the top, its answer is read below it; one refused gives the place back.
  const hasAsked = useRef(false);
  useEffect(() => {
    if (hasAsked.current && turns.length > 1)
      thread.current?.lastElementChild?.scrollIntoView({ block: "start" });
  }, [turns.length]);

  const change = (patch) =>
    setTurns((all) => {
      const last = all.at(-1);
      return [...all.slice(0, -1), { ...last, ...patch(last) }];
    });
  /** The end of a turn: what it became is kept for a reload. */
  const close = (patch) =>
    setTurns((all) => {
      const next = [
        ...all.slice(0, -1),
        { ...all.at(-1), ...patch, running: false },
      ];
      keepTurns(next);
      return next;
    });

  async function ask(asked, before = turns) {
    const question = asked.trim();
    if (!question || running.current) return;
    const controller = (running.current = new AbortController());
    hasAsked.current = true;
    setText("");
    setClosed(null);
    setTurns([...before, { question, answer: "", steps: [], running: true }]);
    // The words come faster than the page is drawn: one drawing a frame.
    let written = "",
      frame = 0;
    const draw = () => {
      frame = 0;
      const answer = written;
      change(() => ({ answer }));
    };
    try {
      const end = await askAssistant(
        { question, history: historyOf(before), lang },
        {
          signal: controller.signal,
          on(name, data) {
            if (name === "step")
              change((turn) => ({ steps: [...turn.steps, data] }));
            else if (name === "text") written += data.text ?? "";
            else if (name === "reset") written = "";
            if (name !== "step") frame ||= requestAnimationFrame(draw);
          },
        },
      );
      cancelAnimationFrame(frame);
      close({
        answer: written,
        ...(end.name === "done"
          ? { stop: end.data.stop }
          : { error: end.data, answer: "" }),
      });
      if (end.data.left) setQuota((was) => ({ ...was, left: end.data.left }));
    } catch (error) {
      cancelAnimationFrame(frame);
      if (controller.signal.aborted) {
        close({ answer: written, stop: "stopped" });
        fetchAssistant().then((answer) => answer && setQuota(answer));
      } else if (error.code === "QUOTA_REACHED" || error.status === 401) {
        // Not asked: the question goes back to its field.
        setTurns(before);
        setText(question);
        if (error.status === 401) refreshSession({ force: true });
        else setClosed(error.details);
      } else close({ error: { retry: error.retry }, answer: "" });
    } finally {
      running.current = null;
    }
  }

  const say = (key, values) => translate(copy, key, values, lang);
  const spent = closed?.scope ?? spentOf(quota?.left);
  const level = closed?.level ?? quota?.level;
  const reset = () =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(
      closed?.resetsOn
        ? new Date(`${closed.resetsOn}T00:00:00Z`)
        : resetOf(spent),
    );
  const left = Object.entries(quota?.left ?? {})
    .map(([scope, count]) => say(`${scope}Left`, { count }))
    .join(", ");
  const isEmpty = turns.length === 0;

  return (
    <div className={s.page} data-empty={isEmpty || undefined}>
      <header className={s.head}>
        <h1>
          {copy.title}
          <span className={s.dot} aria-hidden="true" />
        </h1>
        {!isEmpty && (
          <button
            type="button"
            className={s.pill}
            disabled={isRunning}
            onClick={() => {
              setTurns([]);
              keepTurns([]);
              field.current?.focus();
            }}
          >
            {copy.fresh}
          </button>
        )}
      </header>
      {!isEmpty && (
        <div className={s.thread} ref={thread}>
          {turns.map((turn, index) => (
            <Turn
              key={index}
              turn={turn}
              copy={copy}
              last={index === turns.length - 1}
              onRetry={
                index === turns.length - 1 && turn.error?.retry !== false
                  ? () => ask(turn.question, turns.slice(0, -1))
                  : null
              }
            />
          ))}
        </div>
      )}
      <p className="sr-only" role="status">
        {!isEmpty && !isRunning && !turns.at(-1).error && copy.ready}
      </p>
      <div className={s.foot}>
        {status === "signed-out" ? (
          <div className={s.closed}>
            <p>{say("offer", { count: ASSISTANT_PLANS[1].trial })}</p>
            <Link
              prefetch={false}
              className={`${s.pill} ${s.main}`}
              href={signInHref(HERE, { create: true })}
            >
              {copy.signUp}
            </Link>
            <Link prefetch={false} className={s.pill} href={signInHref(HERE)}>
              {t("account.signIn")}
            </Link>
          </div>
        ) : spent && !isRunning ? (
          <div className={s.closed} role="status">
            <p>{say(spent, { date: reset() })}</p>
            {paywallMode() && !(level >= LEVELS.pro) && (
              <Link
                prefetch={false}
                className={`${s.pill} ${s.main}`}
                href={PLANS_PATH}
              >
                {t("account.plan.see")}
              </Link>
            )}
          </div>
        ) : (
          <form
            className={s.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (isRunning) running.current?.abort();
              else ask(text);
            }}
          >
            <textarea
              ref={field}
              rows={1}
              value={text}
              maxLength={QUESTION_MAX}
              placeholder={copy.question}
              aria-label={copy.question}
              enterKeyHint="send"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key !== "Enter" ||
                  event.shiftKey ||
                  event.nativeEvent.isComposing
                )
                  return;
                event.preventDefault();
                if (!isRunning) ask(text);
              }}
            />
            <button
              type="submit"
              aria-label={isRunning ? copy.stop : copy.send}
              disabled={!isRunning && (!text.trim() || status !== "signed-in")}
            >
              {isRunning ? <i /> : <Arrow />}
            </button>
          </form>
        )}
        {isEmpty && !spent && (
          <ul className={s.examples}>
            {copy.examples.map((example) => (
              <li key={example}>
                {status === "signed-out" ? (
                  <Link
                    prefetch={false}
                    href={signInHref(
                      `${HERE}?q=${encodeURIComponent(example)}`,
                      { create: true },
                    )}
                  >
                    {example}
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={status !== "signed-in"}
                    onClick={() => ask(example)}
                  >
                    {example}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className={s.made}>
          {copy.made}
          {left && !spent && status === "signed-in" && (
            <span>
              {copy.left} {left}
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
