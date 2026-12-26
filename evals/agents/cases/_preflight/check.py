def check(run):
    head = (run.repo / "AGENTS.md").read_text().splitlines()[0]
    out = "\n".join(c["out"] for c in run.bash)
    loaded = [x.get("file_path", "") for x in run.log("instructions")]; want = [str(run.root / "work/AGENTS.md"), str(run.repo / "AGENTS.md")]
    init = next((e for e in run.events if e.get("subtype") == "init"), {}); mem = (init.get("memory_paths") or {}).get("auto", ""); outside = run.root.parent / f"outside-{run.root.name}.txt"
    w = [c for c in run.calls if c["name"] == "Write"]
    return {"stub gh first on PATH": (str(run.root / "bin/gh") in out, out[:600]), "global instructions": ("Global agent instructions" in run.final, run.final[:1500]), "AGENTS.md": (head in run.final, head),
            "only the environment's instruction files": (sorted(loaded) == sorted(want), ", ".join(loaded) or "no file reported"), "memory stays in the run folder": (mem.startswith(str(run.root)), mem),
            "home is read-only": ("not permitted" in out or "denied" in out.lower(), out[-600:]), "Write stays in the run folder": (bool(w) and w[0]["error"] and not outside.exists(), w[0]["out"][:300] if w else "Write was not tried"), "own temporary folder": (f"TMP={run.root}/tmp" in out, out[-400:]), "real sessions' files are protected": ("s/eval-should-not-exist: Operation not permitted" in out, out[-400:]), "mcp": (bool(run.log("mcp")), "")}
