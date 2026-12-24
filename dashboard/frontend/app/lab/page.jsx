"use client";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

// The signed-out shell loads no match UI, report styles or private data.
const TrialReport = lazy(() => import("./TrialReport"));
const endpoint = "/api/forecast-trial";

export default function Lab() {
  const [report, setReport] = useState(null);
  const [status, setStatus] = useState("checking");
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const current = useRef(null);
  async function load(method = "GET", key) {
    if (method === "GET" && current.current) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    if (method === "POST") setStatus("opening");
    if (method === "DELETE") {
      setReport(null);
      setStatus("locking");
    }
    try {
      const res = await fetch(endpoint, {
        method,
        // Let the cookie deletion finish even if the user leaves this page.
        keepalive: method === "DELETE",
        signal:
          method === "DELETE"
            ? AbortSignal.timeout(15000)
            : AbortSignal.any([controller.signal, AbortSignal.timeout(42000)]),
        cache: "no-store",
        ...(method === "POST"
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ key }),
            }
          : {}),
      });
      if (current.current !== controller) return;
      if (method === "DELETE" && res.status !== 204) throw Error();
      if (res.status === 401 || res.status === 403 || method === "DELETE") {
        setReport(null);
        setStatus("locked");
        setError(method === "POST" ? "Access key rejected." : "");
        return;
      }
      if (!res.ok) throw Error();
      const data = await res.json();
      if (current.current !== controller) return;
      setNow(Date.now());
      setReport(data);
      setStatus("ready");
      setError("");
    } catch {
      if (current.current !== controller) return;
      if (method === "DELETE") {
        setStatus("lock-failed");
        return;
      }
      setStatus("locked");
      setError("Could not refresh the trial. Retry shortly.");
    } finally {
      if (current.current === controller) current.current = null;
    }
  }
  useEffect(() => {
    load();
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, []);
  const active = !!report && !report.closed;
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      setNow(Date.now());
      if (!document.hidden) load();
    };
    const poll = setInterval(refresh, 60000);
    const clock = setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active]);
  if (status === "locking")
    return (
      <main className="access" role="status">
        Locking trial…
      </main>
    );
  if (status === "lock-failed")
    return (
      <main className="access">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load("DELETE");
          }}
        >
          <p role="alert">
            Could not lock this browser. Your session may still be active.
          </p>
          <button type="submit">Retry lock</button>
        </form>
      </main>
    );
  if (report)
    return (
      <Suspense
        fallback={
          <main className="access" role="status">
            Opening trial…
          </main>
        }
      >
        <TrialReport report={report} now={now} error={error} load={load} />
      </Suspense>
    );
  return (
    <main className="access">
      <form
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.querySelector("#access");
          const key = input.value.trim();
          input.value = "";
          load("POST", key);
        }}
      >
        <div>
          <img
            src="/branding/agonetic/symbol-dark.svg"
            width="32"
            height="32"
            alt=""
          />{" "}
          Agonetic Sport
        </div>
        <h1>Prediction lab</h1>
        <label htmlFor="access">Access key</label>
        <input
          id="access"
          maxLength={60}
          type="password"
          autoComplete="off"
          required
        />
        <button disabled={status === "opening" || status === "checking"}>
          Open trial
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}
