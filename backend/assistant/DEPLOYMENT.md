# The assistant and the MCP server: how to open, change and stop them

> Résumé : tout est éteint par défaut. Deux interrupteurs SSM, `/vega/v2/assistant-deploy` et `/vega/v2/mcp-deploy`,
> créent chacun leur fonction au prochain Deploy complet. L'assistant demande d'abord une clé Anthropic avec un plafond
> mensuel. Le serveur MCP attend l'accord écrit de PitchAPI. La section 2 est la marche à suivre du propriétaire.

Status (25 December 2026): written and tested offline. Nothing exists at AWS, Anthropic or Vercel for either.

## 1. What there is

Stack `vega-v2-account-ai` (`infra/aws/account-ai.yaml`), deployed by step 11a of `deploy.sh`, after the account API:

| Function | Address | Limits | Holds |
|---|---|---|---|
| `vega-v2-account-assistant` | Function URL, answer in stream | 120 s, 1024 MB, 10 copies | The Anthropic key, the pass key |
| `vega-v2-account-mcp` | Function URL, whole answer | 30 s, 1024 MB, 5 copies | The pass key |

Both are outside the VPC and may only write their log and invoke `vega-v2-account-store`. Logs: 14 days. The secrets are
NoEcho parameters, then environment variables, as the account API's: whoever may read a function's configuration in the
AWS account sees them.

**The roles stack needs no update**: `deploy-roles.yaml` already covers the names `vega-v2-account*`, the uploads under
`releases/v2-account/` and the store's invocation (`test_workload_boundary.py`, `test_deploy_grants.py`).

The store's tables are `backend/account/sql/006_assistant_and_keys.sql`, applied by the migrate task of the first whole
Deploy that carries it while `/vega/v2/account-deploy` is `on`, whatever the two switches. The file is not marked
`-- vega:online`: that Deploy stops the worker and the backfill for the time of its migrations, as the earlier ones did.

## 2. To open, in this order

Before: the branch is merged, and the account API is deployed (`backend/account/DEPLOYMENT.md`, section 3). The commands
run on the owner's Mac.

```sh
aws login --profile statarena
put() { aws ssm put-parameter --profile statarena --region us-east-2 --overwrite "$@"; }
```

### The assistant

**1. The Anthropic key** (owner; Claude Console). Create a workspace for this use alone, give it a monthly spend limit,
then create the key in it. The limit is what really stops the spending: nothing in AWS does.

**2. The key in SSM**, through a file, never on a command line:

```sh
umask 077; pbpaste | tr -d '\n' > /tmp/anthropic-key   # the key copied from the Console
put --type SecureString --name /vega/v2/anthropic-api-key --value file:///tmp/anthropic-key
rm /tmp/anthropic-key
```

**3. The AWS budget** (owner): `vega-v2-budget` must exist (`infra/aws/README.md`, « Spend alerts »). It watches AWS only.

**4. The switch, then a Deploy** (GitHub, Actions, « Deploy », components `all`):

```sh
put --type String --name /vega/v2/assistant-deploy --value on
```

The preflight names anything missing and stops before any change. The log ends with `assistant: https://….on.aws/`.

**5. Check**, before the site shows it:

```sh
curl -i -X POST <the address>assistant/ask    # 401 SESSION_REQUIRED; 503 NOT_CONFIGURED: read the function's log
```

**6. The site** (owner; Vercel, Production, server-side): `ASSISTANT_API_ORIGIN` = that address without its final slash,
then a new deployment of the site. Without the variable, the page and its entries do not exist.

### The MCP server

**1. PitchAPI's written agreement** (owner). The server hands their data to a third party's client. Do not go further
without it: no code checks this.

**2. The address a client types**, a path of the site (its origin must be in `/vega/v2/site-origins`), and the switch:

```sh
put --type String --name /vega/v2/mcp-address --value https://app.agonetic.com/mcp
put --type String --name /vega/v2/mcp-deploy --value on
```

**3. A Deploy** (`all`). The log ends with `mcp: https://….on.aws/`.

**4. Check**: `curl -i -X POST <the address>mcp` answers `401 KEY_REQUIRED`.

**5. The site** (owner; Vercel, Production): `VEGA_MCP_ORIGIN` = that address without its final slash, then a new
deployment. The site then relays `/mcp`, and « Mon compte » makes the keys.

**Later, OAuth** (claude.ai has no field for a key): once Neon Auth's OAuth server is set up, write its issuer in
`/vega/v2/mcp-issuer` (String) and run a Deploy. Absent, only personal keys are accepted.

## 3. What a Deploy does, and how to turn off

Only a whole Deploy (`all`, or an `auto` that resolves to it) reads the switches.

| Switches | What the Deploy does |
|---|---|
| Both absent (today) | One line in the log. Nothing else is read, nothing is made. A stack that exists stays as it is. |
| One `on` | Its function is made or updated. The other, `off` or absent, has none. |
| One goes from `on` to `off` | Its function, its address, its alarms and its copy of the secrets are deleted. Its log stays 14 days. |
| Both `off`, or one `off` and the other absent | The stack keeps the two logs alone; without a stack, nothing is made. |
| One `on`, something missing or malformed | Refused before any change, each problem named, no value printed. |
| Another value than `on` or `off` | Refused before any change. |

**To stop at once**, without a Deploy:

- the assistant: disable the key in the Claude Console. Each question then ends in an error and is given back;
- either one, from the Mac (`vega-v2-account-assistant` or `vega-v2-account-mcp`; every request is then refused):

  ```sh
  aws lambda put-function-concurrency --profile statarena --region us-east-2 \
    --function-name vega-v2-account-mcp --reserved-concurrent-executions 0
  ```

  To resume, the same command with the number of copies of section 1. A Deploy may not put it back by itself.

**To close properly**: remove the Vercel variable and deploy the site, so that nobody meets a dead page; then the switch
to `off` and a Deploy `all`.

**On again after `off`**: the function has a **new address**. Update the Vercel variable.

**If the first creation failed**, the next preflight says `ROLLBACK_COMPLETE` and gives the command that deletes the stack.

## 4. The cost

Three limits, from the reader to the invoice:

1. the quotas per account, and the trials of all free accounts together in a day (`dashboard/shared/assistant-plans.js`);
2. the alarm `vega-v2-account-assistant-requests`: 500 requests or more in a day, mailed to the owners. It warns, it stops
   nothing, and it counts refused requests too. The number is `AssistantDailyRequests` in `account-ai.yaml`;
3. the workspace's monthly limit in the Claude Console. Reached, every question fails and is given back until it is raised
   or the month ends.

Two more alarms tell of five failures in 15 minutes (`…-assistant-errors`, `…-mcp-errors`). The MCP server calls no model.
Each answer's log line gives its tokens and its model; the Console gives the price.

## 5. To change something

| What | Where | Then |
|---|---|---|
| The model | `put --type String --name /vega/v2/assistant-model --value claude-…`; absent, the code's `DEFAULT_MODEL` | Deploy `all` |
| The effort | `/vega/v2/assistant-effort`: `low`, `medium`, `high`, `xhigh` or `max`; absent, `DEFAULT_EFFORT` | Deploy `all` |
| The quotas | `dashboard/shared/assistant-plans.js`, by a commit | Deploy `all` (the store counts with them) and the site's publication (it shows them) |
| The Anthropic key | A second key in the same workspace, then step 2 of the assistant | Deploy `all`, one question asked on the site, then delete the old key in the Console |

To go back to a default, delete the parameter: `aws ssm delete-parameter --profile statarena --region us-east-2 --name <name>`.

## 6. Not verified before the first Deploy

- That AWS creates the stack: the template passes `cfn-lint`, and `test_assistant_deploy.py` runs the real `deploy.sh`
  with a stand-in for `aws`.
- The stream through the Function URL and the site's relay.
- That a real client (Claude Code, claude.ai) connects through the site's `/mcp`.
