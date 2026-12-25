"""What a Deploy does about the assistant and the MCP server, in each state of their two switches
(backend/assistant/DEPLOYMENT.md, section 3).

The real infra/aws/deploy.sh, offline, with the stand-ins and the starting states of test_account_deploy.py. Held here:

- both switches absent -> nothing of them is read beyond the switches, nothing is written, the Deploy is the account's;
- one on -> that function alone: its package, its values, the other's parameters empty; nothing of the other is asked;
- a value missing or malformed, the account off, a stack CloudFormation cannot update -> refused before anything changes,
  every problem named, no value in the log;
- a switch set to off -> its function goes (its parameters emptied, the Anthropic key first), the other stays as it was;
  with nothing to close, no stack is made;
- the secrets are masked in the workflow's log; what is passed is what account-ai.yaml accepts.

Not verifiable here: AWS's own creation of the stack.
"""
import hashlib
from pathlib import Path
import re
import shutil
import unittest

import test_account_deploy as account

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = (ROOT / "infra/aws/account-ai.yaml").read_text()
ASSISTANT, MCP = "/vega/v2/assistant-deploy", "/vega/v2/mcp-deploy"
STACK = "vega-v2-account-ai"
KEY = "sk-ant-api03-" + "Ab_-" * 20
VALUES = {
    "/vega/v2/anthropic-api-key": ("SecureString", KEY),
    "/vega/v2/mcp-address": ("String", "https://vegasport.vercel.app/mcp"),
}
OFF_LINE = f"assistant, mcp: off (no SSM parameter {ASSISTANT} nor {MCP}): neither is deployed (backend/assistant/DEPLOYMENT.md)"


def package(kind):
    return f"releases/v2-account/{hashlib.sha256(kind.encode()).hexdigest()}.zip"


def pattern(name):
    """A parameter's AllowedPattern in account-ai.yaml, written on one line or in a block."""
    block = re.search(rf"\n  {name}:(.*?)(?=\n  \w+:|\n  #|\nConditions:)", TEMPLATE, re.S).group(0)
    found = re.search(r"AllowedPattern: '((?:[^']|'')*)'", block)
    return found.group(1) if found else None


def prepared(assistant=None, mcp=None, values=VALUES, state=None):
    state = state or account.prepared(account.base_state())
    for name, value in ((ASSISTANT, assistant), (MCP, mcp)):
        state["params"].pop(name, None)
        if value is not None:
            state["params"][name] = {"Type": "String", "Value": value}
    for name, (kind, value) in values.items():
        state["params"][name] = {"Type": kind, "Value": value}
    return state


@unittest.skipUnless(shutil.which("bash") and shutil.which("openssl"), "requires bash and openssl")
class AssistantDeployTest(unittest.TestCase):
    deploy = account.AccountDeployTest.deploy

    def asked(self, run):
        """The SSM parameters whose value the run read."""
        return [a[a.index("--name") + 1] for a in run.aws("ssm", "get-parameter")]

    def stack_writes(self, run):
        return [w for w in run.writes() if STACK in w or "backend/assistant" in " ".join(w) or "account-assistant" in " ".join(w) or "account-mcp" in " ".join(w)]

    def assert_refused(self, run, *needles):
        self.assertNotEqual(run.code, 0, run.log)
        self.assertEqual(run.writes(), [])
        for needle in needles:
            self.assertIn(needle, run.log)
        self.assertIn("the Deploy stops before changing anything", run.log)
        self.assertNotIn(KEY, run.log)

    def test_absent_nothing_is_read_beyond_the_switches_and_nothing_is_made(self):
        run = self.deploy(prepared())
        self.assertEqual(run.code, 0, run.log)
        self.assertIn(OFF_LINE, run.out.splitlines())
        self.assertEqual(self.stack_writes(run), [])
        self.assertNotIn(STACK, run.state["stacks"])
        self.assertEqual([n for n in self.asked(run) if "assistant" in n or "mcp" in n or "anthropic" in n], [ASSISTANT, MCP])
        self.assertNotIn("== 11a.", run.out)

    def test_the_assistant_alone(self):
        run = self.deploy(prepared(assistant="on"), actions=True)
        self.assertEqual(run.code, 0, run.log)
        self.assertTrue(run.out.rstrip().endswith("done"), run.out)
        given, argv = run.overrides(STACK)
        key = run.state["params"]["/vega/v2/pass-key/k1"]["Value"]
        self.assertEqual(given, {
            "AssistantOn": "true", "AssistantReleaseKey": package("account-assistant"), "NeonAuthUrl": account.NEON["/vega/v2/neon-auth-url"],
            "AnthropicApiKey": KEY, "AssistantModel": "", "AssistantEffort": "",
            "McpOn": "false", "McpReleaseKey": "none", "SiteOrigin": "", "McpAddress": "", "McpIssuer": "",
            "ReadOrigin": "https://d111111abcdef8.cloudfront.net", "PassKeys": f"k1:{key}", "PassKeyCurrent": "k1"})
        self.assertEqual(argv[argv.index("--template-file") + 1], "infra/aws/account-ai.yaml")
        self.assertEqual(argv[argv.index("--capabilities") + 1], "CAPABILITY_IAM")
        for name, value in given.items():
            if pattern(name):
                self.assertIsNotNone(re.fullmatch(pattern(name), value), name)
        # After the account's stack, whose store it calls; its package alone, built after both folders' dependencies.
        writes = run.writes()
        after = writes[[w[1] for w in writes].index("vega-v2-account") + 1:]
        account.assert_stages(self, after, [
            ("npm", "ci --ignore-scripts --prefix backend/account"),
            ("npm", "ci --ignore-scripts --prefix backend/assistant"),
            ("python3", "infra/aws/package_api.py <tmp>/assistant-package account-assistant"),
            ("s3 cp", f"s3://{account.RELEASES}/{package('account-assistant')}"),
            ("deploy", STACK, *given),
            ("wave", [[p] for p in account.PROBES]),
        ])
        # Nothing of the MCP server is read; the key is masked before it is used, and never printed otherwise.
        self.assertEqual([n for n in self.asked(run) if n.startswith("/vega/v2/mcp-a") or n.startswith("/vega/v2/mcp-i")], [])
        self.assertEqual([line for line in run.log.splitlines() if KEY in line], [f"::add-mask::{KEY}"])
        self.assertIn("assistant: https://assistanturl.lambda-url.us-east-2.on.aws/", run.out)
        self.assertIn("mcp: off, no function", run.out)

    def test_the_mcp_server_alone_with_its_options_then_both(self):
        state = prepared(mcp="on")
        del state["params"]["/vega/v2/anthropic-api-key"]
        state["params"]["/vega/v2/mcp-issuer"] = {"Type": "String", "Value": account.NEON["/vega/v2/neon-auth-url"]}
        run = self.deploy(state)
        self.assertEqual(run.code, 0, run.log)
        given, _ = run.overrides(STACK)
        self.assertEqual((given["AssistantOn"], given["AssistantReleaseKey"], given["AnthropicApiKey"], given["NeonAuthUrl"]), ("false", "none", "", ""))
        self.assertEqual((given["McpOn"], given["McpReleaseKey"], given["McpAddress"], given["SiteOrigin"], given["McpIssuer"]),
                         ("true", package("account-mcp"), "https://vegasport.vercel.app/mcp", "https://vegasport.vercel.app", account.NEON["/vega/v2/neon-auth-url"]))
        for name, value in given.items():
            if pattern(name):
                self.assertIsNotNone(re.fullmatch(pattern(name), value), name)
        self.assertNotIn("/vega/v2/anthropic-api-key", self.asked(run))
        self.assertIn("mcp: https://mcpurl.lambda-url.us-east-2.on.aws/", run.out)
        # Then the assistant joins it, with a model and an effort of the owner's choice: one npm ci, two packages.
        state = prepared(assistant="on", mcp="on", state=run.state)
        state["params"]["/vega/v2/assistant-model"] = {"Type": "String", "Value": "claude-sonnet-5-6"}
        state["params"]["/vega/v2/assistant-effort"] = {"Type": "String", "Value": "medium"}
        both = self.deploy(state)
        self.assertEqual(both.code, 0, both.log)
        given, _ = both.overrides(STACK)
        self.assertEqual((given["AssistantOn"], given["McpOn"], given["AssistantModel"], given["AssistantEffort"]), ("true", "true", "claude-sonnet-5-6", "medium"))
        self.assertEqual([w for w in both.writes() if w == ("npm", "ci --ignore-scripts --prefix backend/assistant")],
                         [("npm", "ci --ignore-scripts --prefix backend/assistant")])

    def test_off_after_on_deletes_the_function_and_its_secret_and_keeps_the_other(self):
        first = self.deploy(prepared(assistant="on", mcp="on"))
        self.assertEqual(first.code, 0, first.log)
        self.assertEqual(first.state["stacks"][STACK]["parameters"]["AnthropicApiKey"], KEY)
        for value in ("off", None):  # absent counts as off beside the other's on
            with self.subTest(assistant=value):
                run = self.deploy(prepared(assistant=value, mcp="on", state=account.json.loads(account.json.dumps(first.state))))
                self.assertEqual(run.code, 0, run.log)
                held = run.state["stacks"][STACK]
                self.assertEqual((held["parameters"]["AssistantOn"], held["parameters"]["AnthropicApiKey"]), ("false", ""))
                self.assertEqual((held["parameters"]["McpOn"], sorted(held["outputs"])), ("true", ["McpUrl"]))
        # Both off: the stack stays, empty of functions and of secrets, whatever the account's switch and without a package.
        state = prepared(assistant="off", mcp="off", state=account.json.loads(account.json.dumps(first.state)))
        state["params"][account.SWITCH]["Value"] = "off"
        run = self.deploy(state)
        self.assertEqual(run.code, 0, run.log)
        held = run.state["stacks"][STACK]
        self.assertEqual({k: v for k, v in held["parameters"].items() if v and k != "AssistantDailyRequests"},
                         {"AssistantOn": "false", "McpOn": "false", "AssistantReleaseKey": "none", "McpReleaseKey": "none", "PassKeyCurrent": "k1"})
        self.assertEqual(held["outputs"], {})
        self.assertEqual([w for w in run.writes() if w[0] == "npm" and "assistant" in w[1]], [])
        # The switches deleted: the stack is left as it is.
        run = self.deploy(prepared(state=account.json.loads(account.json.dumps(first.state))))
        self.assertEqual(run.code, 0, run.log)
        self.assertEqual(run.state["stacks"][STACK], first.state["stacks"][STACK])

    def test_off_with_nothing_to_close_makes_no_stack(self):
        run = self.deploy(prepared(assistant="off", mcp="off"))
        self.assertEqual(run.code, 0, run.log)
        self.assertIn(f"assistant, mcp: off, and nothing of them exists (no stack {STACK})", run.out)
        self.assertEqual(self.stack_writes(run), [])

    def test_what_is_missing_or_malformed_is_named_before_anything_changes(self):
        run = self.deploy(prepared(assistant="on", mcp="on", values={}))
        self.assert_refused(run, "/vega/v2/anthropic-api-key: missing", "/vega/v2/mcp-address: missing")
        bad = {"/vega/v2/anthropic-api-key": ("SecureString", "sk-proj-" + "x" * 40), "/vega/v2/assistant-model": ("String", "gpt-x"),
               "/vega/v2/assistant-effort": ("String", "huge"), "/vega/v2/mcp-address": ("String", "http://vegasport.vercel.app/mcp"),
               "/vega/v2/mcp-issuer": ("String", "neon")}
        run = self.deploy(prepared(assistant="on", mcp="on", values=bad))
        self.assert_refused(run, *(f"{name}: malformed" for name in bad))
        self.assertNotIn(bad["/vega/v2/anthropic-api-key"][1], run.log)
        # An address that is not the site's would send the pages a tool names elsewhere.
        run = self.deploy(prepared(mcp="on", values={"/vega/v2/mcp-address": ("String", "https://mcp.example.com/mcp")}))
        self.assert_refused(run, "/vega/v2/mcp-address: its origin is not one of the site's")

    def test_another_value_of_a_switch_the_account_off_and_a_broken_stack_are_refused(self):
        self.assert_refused(self.deploy(prepared(assistant="On")), ASSISTANT, "on or off")
        self.assert_refused(self.deploy(prepared(mcp="true")), MCP, "on or off")
        state = prepared(assistant="on")
        state["params"][account.SWITCH]["Value"] = "off"
        self.assert_refused(self.deploy(state), f"{account.SWITCH} is not on")
        for status in ("ROLLBACK_COMPLETE", "UPDATE_ROLLBACK_FAILED", "DELETE_FAILED"):
            with self.subTest(status=status):
                state = prepared(assistant="on")
                state["stacks"][STACK] = {"status": status, "outputs": {}, "parameters": {}}
                self.assert_refused(self.deploy(state), STACK, status)

    def test_the_preflight_s_patterns_are_the_template_s(self):
        script = (ROOT / "infra/aws/deploy.sh").read_text()
        listed = dict(re.findall(r"(?m)^(?:assistant|mcp) (/vega/v2/[a-z-]+) (\S+) (?:required|optional) ", script))
        names = {"/vega/v2/anthropic-api-key": "AnthropicApiKey", "/vega/v2/assistant-model": "AssistantModel", "/vega/v2/mcp-address": "McpAddress",
                 "/vega/v2/mcp-issuer": "McpIssuer"}
        self.assertEqual(set(listed), {*names, "/vega/v2/assistant-effort"})
        for name, parameter in names.items():
            self.assertEqual(f"({listed[name]})?", pattern(parameter), name)
        efforts = re.search(r"AssistantEffort: \{[^}]*AllowedValues: \[([^\]]+)\]", TEMPLATE)[1].split(", ")
        self.assertEqual("(" + "|".join(efforts[1:]) + ")", listed["/vega/v2/assistant-effort"])


class AssistantFunctionsTest(unittest.TestCase):
    def test_the_environment_is_the_code_s(self):
        """Each function gets every setting its code reads (backend/assistant/README.md, The settings), and no other."""
        table = re.findall(r"(?m)^\| (`VEGA_[^|]+) \| (\w+) \| (\w+) \|", (ROOT / "backend/assistant/README.md").read_text())
        wanted = {"Assistant": set(), "Mcp": set()}
        for names, assistant, mcp in table:
            for name in re.findall(r"`(VEGA_\w+)`", names):
                for function, need in (("Assistant", assistant), ("Mcp", mcp)):
                    if need != "no":
                        wanted[function].add(name)
        self.assertGreaterEqual(len(wanted["Assistant"]), 9)
        for function, names in wanted.items():
            block = re.search(rf"\n  {function}:\n    Type: AWS::Lambda::Function\n(.*?)\n  \w+:\n", TEMPLATE, re.S)[1]
            self.assertEqual(set(re.findall(r"\n          (VEGA_\w+): ", block)), names, function)

    def test_the_assistant_streams_and_the_mcp_server_does_not(self):
        self.assertIn("TargetFunctionArn: !GetAtt Assistant.Arn, InvokeMode: RESPONSE_STREAM}", TEMPLATE)
        self.assertIn("TargetFunctionArn: !GetAtt Mcp.Arn, InvokeMode: BUFFERED}", TEMPLATE)


if __name__ == "__main__":
    unittest.main()
