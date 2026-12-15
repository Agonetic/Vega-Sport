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
      setStatus("checking");
    }
    try {
      const res = await fetch(endpoint, {
        method,
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(42000),
        ]),
        cache: "no-store",
        ...(method === "POST"
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ key }),
            }
          : {}),
      });
      if (current.current !== controller) return;
      if (
        res.status === 401 ||
        res.status === 403 ||
        (method === "DELETE" && res.ok)
      ) {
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
      setStatus("locked");
      setError(
        method === "DELETE"
          ? "Could not confirm sign-out. Close this browser session."
          : "Could not refresh the trial. Retry shortly.",
      );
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
            src="/branding/vega/symbol-dark.svg"
            width="21"
            height="23"
            alt=""
          />{" "}
          Vega Sport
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
