# Failure modes: a Deploy sees at once what has ended

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_deploy_waits.py` and `test_deploy_flow.py` (the numbers in the names).

What the Deploys of 24 and 25 December show (logs, CloudFormation and ECS events):

- A migration that stops the worker took about 300 s in step 4. Its SQL took 17 s at most: the rest is AWS, and the script finding out late.
- `aws cloudformation deploy` and `aws cloudformation wait` look at a stack every 30 s. Between a stack's end and the script's next line: 16 s at the median of 37 updates, 22 to 101 s in a full Deploy.
- `aws ecs wait tasks-stopped` waits for a task's network to be removed. The migrations' last line came 29 s before the script went on.

**The rule.** The Deploy makes the same changes in the same order, with the same rights. It reads a stack's status every 5 s, and a migrate task's exit code as soon as its container has ended.

| # | What could go wrong | What must happen |
|---|---|---|
| MW1 | A stack's update ends between two looks | seen within 5 s |
| MW2 | The change set is empty | nothing is executed, the step succeeds |
| MW3 | The update fails and rolls back | the rollback is awaited to its end, the step fails and names the status; the services are restored as before |
| MW4 | The change set is refused | the step fails, nothing is executed |
| MW5 | The CLI's answer names no change set and does not say that nothing changes | the step fails, nothing is executed: never a success guessed |
| MW6 | A status read fails (throttled, a cut) | asked again; the fifth failure in a row fails the step |
| MW7 | The stack lives in another region (web ACL, edge logs, edge alarms) | the change set is executed and read in that region |
| MW8 | A first install | the creation is awaited like an update |
| MW9 | The migrate task's container has ended, ECS still removes its network | its exit code is read at once and the Deploy goes on |
| MW10 | A container ends without an exit code, or never started | awaited until ECS says STOPPED, no exit code: the Deploy fails as before |
| MW11 | The migrate task runs long, or ECS does not show it yet | awaited for the same six rounds of ten minutes; a read that does not find it uses up no round |
| MW12 | The answer to the execution is lost | the step fails; what the stack holds decides, never the CLI's word (GH157.3) |
| MW13 | The script asks for the execution otherwise than the CLI did: without the stack's name (its right is given by stack), or leaving the rollback to a default | the same request, field for field: a failed update rolls back |
