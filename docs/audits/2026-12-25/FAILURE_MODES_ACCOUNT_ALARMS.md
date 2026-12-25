# Failure modes: the account API's alarms

Written before the tests and the template, 25 December 2026. Payments have been open since 24 December. The alarms
of `infra/aws/alerts.yaml` watch the read API, the base, the worker and the live relay; none watched the account API
(`infra/aws/account.yaml`), so a sign-in or a payment that stopped working was known only when somebody wrote to us.

Four alarms, in the account's own stack, on the topic everyone already receives (`vega-v2-alerts`).
Tests: `backend/tests/test_account_alarms.py` (the template and what each alarm sends) and
`backend/account/test/alarm-lines.test.mjs` (the lines the real code writes, against the patterns of the template).

## A. `vega-v2-account-5xx`: the account API fails

It counts the 5xx answers of the front's Function URL (`AWS/Lambda` `Url5xxCount`), a figure AWS keeps by itself: no
line of ours is needed, so an answer that leaves no line counts too.

| | Case | Expected |
|---|---|---|
| A1 | the store or the base cannot be reached: each signed-in visit answers 503 | five in an hour: one e-mail, one more when it is over |
| A2 | Neon Auth does not give its keys: 503 on every session | the same |
| A3 | the function crashes, runs out of its 60 seconds, or starts without its settings (503, and no line for the request) | the same: AWS counts them |
| A4 | one visit fails and works when tried again; four in an hour | nothing |
| A5 | an outage of several hours, with quiet moments | one e-mail and its end, not one an hour |
| A6 | an expired session, a refused body, a stranger's request (4xx) | never counted |
| A7 | payments are closed here while the site still offers them: 503 at each click on a plan | five in an hour: an e-mail, for the site should not offer them |
| A8 | somebody signed in sends preferences nested 5,000 levels deep: writing them back as text overflowed the stack, and the call ended in a 502 | refused as invalid (400): 64 levels at most (`backend/account/src/contract.mjs`), ten times what the site writes |

## B. `vega-v2-account-payments`: payments fail

What somebody tries again: Stripe sends its events for three days, a person clicks once more. One failure alone may have
no consequence, and few people pay in a day, so a share or a rate says nothing: two in 24 hours are enough. A request
counts once, whatever the number of calls behind it.

| | Case | Expected |
|---|---|---|
| B1 | the webhook's secret changed at Stripe and not here: every event answers 400, and nobody who pays gets the plan before the next morning | the events of one purchase are enough |
| B2 | the base or Stripe is unreachable when an event comes: 503 or 500, and Stripe sends it again for three days | one alone: nothing; again: an e-mail |
| B3 | Stripe does not answer a payment page, a portal page or a withdrawal, or its price is not the site's: 502 | counted once a request |
| B4 | the portal opens although Stripe refused the change asked for (a payment late, a change already planned): answered 200, by design | not counted, though a `stripe` line is written |
| B5 | our own base does not answer when somebody asks to pay, to manage a plan or to withdraw: 503 | counted once a request, without waiting for the five of A |
| B6 | Stripe's settings are refused at the start (`payments closed`): every payment answers 503 | counted at each start of a copy |
| B7 | an account is erased here and its identity stays at Neon: 502 | counted: the person must try again |
| B8 | payments are not open (no Stripe key) | the alarms of B, C and D are not created |
| B9 | a stranger posts to the webhook's address: 400, as in B1; the two cannot be told apart from here | two such calls: one e-mail, then nothing more for 24 hours. Accepted: Stripe's own page (Developers, Webhooks) tells which it is |

## C. `vega-v2-account-left-undone`: something waits for somebody

What nobody tries again before the next morning, or ever. One is enough. A failure met only by the daily run comes once
a day: counted with B, it would never have been two in 24 hours.

| | Case | Expected |
|---|---|---|
| C1 | an e-mail is not sent: a confirmation, or a reminder the law asks for. The daily run tries again, once a day, for a few days | an e-mail to us at the first failure |
| C2 | the daily run could not write some subscriptions (`unwritten`) | the same |
| C3 | Stripe refuses a refund for good (a payment disputed at the bank, a key without the right): a withdrawal, or an account deleted while it still paid. The money is owed within 14 days, and asking again finds the subscription stopped | the same |
| C4 | an e-mail left and Stripe refused to note it: it would leave again every day, and the next ones wait behind it | the same |
| C5 | the events of one purchase come together, and each one sends the confirmation. Resend answers 409 to a call for an e-mail that is leaving | nothing: the mailer asks again half a second later (`backend/account/src/mails.mjs`), and one e-mail leaves |
| C6 | the same failure every morning, a minute earlier or later | one e-mail for the whole time, and its end two days after the last failure |
| C7 | two days are longer than what CloudWatch looks at every minute: it looks once an hour | the e-mail comes within the hour |

## D. `vega-v2-account-daily-missing`: the daily run did not finish

The run of 08:00 UTC sends what the law asks for (the reminders before a renewal) and writes again each subscription
whose event was lost: it is the net under B1 and B2. It ends with one line, `{"daily":"subscriptions",…}`.

| | Case | Expected |
|---|---|---|
| D1 | its three tries fail: Stripe refuses the key, or the 60 seconds no longer hold every subscription | an e-mail 28 hours after the last run that finished |
| D2 | the rule was disabled, or may no longer call the function | the same |
| D3 | a run that is late, or that works at its second try | nothing |
| D4 | the alarm is created at 14:00, before any run it can see | nothing: it starts to look after 28 hours (`WarmUpConfiguration`), and a run of 08:00 always falls in them |
| D5 | payments are not open: the run has nothing to do and writes no line | the alarm is not created |

## E. The template and its Deploy

| | Case | Expected |
|---|---|---|
| E1 | the account's stack needs the topic of the alerts' stack | exported since November; `deploy.sh` deploys the alerts (step 10) before the account (step 11), on a first install too |
| E2 | the log group does not exist when the filter is made | the filters are in the stack that creates it, not in `alerts.yaml`, deployed before |
| E3 | CloudFormation's role may not create them | it already may: `logs:*` on `/aws/lambda/vega-v2-account*`, alarms named `vega-v2-*`; no change of the roles |
| E4 | a pattern CloudWatch does not take | only the characters it documents; one expression a pattern (two at most), three patterns on this log group (five at most) |
| E5 | the cost | four alarms at $0.10 a month; the three figures drawn from the log are sent only in the hours when a line matches, so about $0.01 of the $0.30 a month each would cost |
| E6 | the lint of CI does not know `WarmUpConfiguration` yet (cfn-lint 1.43.0) | its check of the property names is off for this one alarm; the schema AWS publishes for us-east-2 has the property (read on 25 December 2026) |

Not covered: requests turned away because the ten copies are busy (429, given by AWS before our code): that limit
protects the base on purpose. The dashboard `vega-v2` does not list the four alarms: `alerts.yaml` is 119 bytes from the
largest template a Deploy can send.
