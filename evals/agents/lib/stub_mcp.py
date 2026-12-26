"""Stand-in MCP server (stdio). Tools, descriptions, schemas and answers come from the environment's tools.json.
Each tool: {"name", "description", "inputSchema", "result": text | [text per call], "error": bool}. Calls are logged."""
import json, sys
C = json.load(open(sys.argv[1])); T = {t["name"]: t for t in C["tools"]}; N = {}
def send(i, r): sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": i, "result": r}) + "\n"); sys.stdout.flush()
for line in sys.stdin:
    try: m = json.loads(line)
    except ValueError: continue
    k, i = m.get("method"), m.get("id")
    if k == "initialize": send(i, {"protocolVersion": m["params"].get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}}, "serverInfo": {"name": "vega", "version": "1"}, **({"instructions": C["instructions"]} if C.get("instructions") else {})})
    elif k == "tools/list": send(i, {"tools": [{"name": t["name"], "description": t["description"], "inputSchema": t["inputSchema"]} for t in C["tools"]]})
    elif k == "tools/call":
        n, a = m["params"]["name"], m["params"].get("arguments") or {}; open(C["log"], "a").write(json.dumps({"tool": n, "args": a}, ensure_ascii=False) + "\n"); t = T.get(n, {"result": "unknown tool", "error": True})
        r = t.get("result", "ok"); N[n] = N.get(n, 0) + 1; r = r[min(N[n], len(r)) - 1] if isinstance(r, list) else r
        send(i, {"content": [{"type": "text", "text": r if isinstance(r, str) else json.dumps(r, ensure_ascii=False)}], "isError": bool(t.get("error"))})
    elif i is not None: send(i, {})
