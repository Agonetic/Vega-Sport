"""The account API's three alarms (infra/aws/account.yaml): what each one sends, and that its stack can create them.
Failure modes written first: docs/audits/2026-12-25/FAILURE_MODES_ACCOUNT_ALARMS.md (A to D). The lines the real service
writes are checked against the two filters in backend/account/test/alarm-lines.test.mjs."""

import re
import unittest

from test_alerts import ALERTS, AWS, DEPLOY, ROLES, alarm_emails, alarm_named, alarm_periods, alarms, prop, resources

TEMPLATE = (AWS / "account.yaml").read_text()
README = (AWS / "README.md").read_text()
FAILS, PAYS, DAILY = "vega-v2-account-5xx", "vega-v2-account-payments", "vega-v2-account-daily-missing"
HOUR, DAY = 60, 24 * 60
TOPIC = "[!ImportValue vega-v2-alerts-topic]"


def minutes(length, failures):
    """`length` minutes, with the failures given as {minute: count}, after a calm day."""
    return [0] * DAY + [failures.get(m, 0) for m in range(length)]


def filters():
    return {re.search(r"MetricName: (\w+)", block)[1]: block for kind, block in resources(TEMPLATE).values() if kind == "AWS::Logs::MetricFilter"}


class WhatIsSentTest(unittest.TestCase):
    def sends(self, name, *cases):
        alarm = alarm_named(TEMPLATE, name)
        for case, series, expected in cases:
            with self.subTest(case):
                self.assertEqual(alarm_emails(alarm, series), expected)

    def test_A_the_account_api_fails(self):
        visits = lambda hours, each: {m: 1 for m in range(0, hours * HOUR, each)}
        self.sends(
            FAILS,
            ("A4 four in an hour", minutes(6 * HOUR, {0: 1, 10: 1, 20: 1, 50: 1}), []),
            ("A4 one an hour, all day", minutes(DAY, visits(24, HOUR)), []),
            ("A1 five in an hour", minutes(6 * HOUR, {0: 1, 10: 1, 20: 1, 30: 1, 50: 1}), ["ALARM", "OK"]),
            ("A5 six hours, a visit every eight minutes", minutes(12 * HOUR, visits(6, 8)), ["ALARM", "OK"]),
            ("A5 the same with a quiet half hour", minutes(12 * HOUR, {m: 2 for m in visits(6, 8) if not 120 <= m < 150}), ["ALARM", "OK"]),
        )

    def test_B_a_payment_fails(self):
        self.sends(
            PAYS,
            ("B2 one event, taken when Stripe sends it again", minutes(3 * DAY, {30: 1}), []),
            ("one failure a day and more apart", minutes(5 * DAY, {0: 1, DAY + 5: 1, 2 * DAY + 10: 1}), []),
            ("B1 the events of one purchase", minutes(3 * DAY, {30: 2}), ["ALARM", "OK"]),
            ("B2 one event refused twice", minutes(3 * DAY, {30: 1, 95: 1}), ["ALARM", "OK"]),
            ("B5 an e-mail, at the purchase and the next morning", minutes(3 * DAY, {0: 1, 20 * HOUR: 1}), ["ALARM", "OK"]),
            ("B10 a stranger, all day long", minutes(3 * DAY, {m: 5 for m in range(0, DAY, 7)}), ["ALARM", "OK"]),
        )

    def test_C_the_daily_run_is_missing(self):
        # A multi-day alarm: once an hour, on the hours already over. Here an hour is worth its number of finished runs.
        alarm = alarm_named(TEMPLATE, DAILY)
        self.assertEqual((alarm_periods(alarm), prop(alarm, "Statistic"), prop(alarm, "ComparisonOperator"), prop(alarm, "Threshold")), ([3600], "Sum", "LessThanThreshold", "1"))
        self.assertEqual((prop(alarm, "EvaluationPeriods"), prop(alarm, "DatapointsToAlarm"), prop(alarm, "TreatMissingData")), ("28", "28", "breaching"))
        warm_up = int(re.search(r"WarmUpPeriodDurationInMinutes: (\d+)", alarm)[1])
        self.assertRegex(alarm, r"OnlyStartEvaluatingAfterWarmUpPeriodEnds: true")
        self.assertRegex(TEMPLATE, r"ScheduleExpression: cron\(0 8 \* \* \? \*\)")

        def states(created, runs, until):
            """ALARM or OK at each hour looked at, the alarm made at hour `created`; the filter counts from then on."""
            seen = {hour for hour in runs if hour >= created}
            first = created + -(-warm_up // 60)
            return ["OK" if seen & set(range(hour - 28, hour)) else "ALARM" for hour in range(first, until)]

        morning = [day * 24 + 8 for day in range(12)]
        for created in range(24):
            self.assertNotIn("ALARM", states(created, morning, 240), f"C4 made at {created}:00")
        self.assertNotIn("ALARM", states(0, [h + 3 if h == 80 else h for h in morning], 240), "C3 one run three hours late")
        missed = states(0, [h for h in morning if h not in (104, 128)], 240)
        self.assertEqual((missed.count("ALARM"), missed[-1]), (152 + 1 - (80 + 1 + 28), "OK"), "C1 two mornings missed: from 28 hours after the last run to the next one")


class TemplateTest(unittest.TestCase):
    def test_the_three_alarms_reach_the_topic_everyone_receives(self):
        self.assertEqual({prop(block, "AlarmName") for block in alarms(TEMPLATE).values()}, {FAILS, PAYS, DAILY})
        for name in (FAILS, PAYS, DAILY):
            alarm = alarm_named(TEMPLATE, name)
            with self.subTest(name):
                self.assertEqual((prop(alarm, "AlarmActions"), prop(alarm, "OKActions")), (TOPIC, TOPIC))
        self.assertRegex(ALERTS.read_text(), r"Export: \{Name: vega-v2-alerts-topic\}")

    def test_D1_the_topic_is_deployed_before_the_account(self):
        alerts, account = (DEPLOY.index(f"\n{line}") for line in ("stack vega-v2-alerts alerts.yaml", "  stack vega-v2-account account.yaml"))
        self.assertLess(alerts, account)

    def test_D3_the_cloudformation_role_may_already_create_them(self):
        logs = re.search(r"- Sid: Logs\n(.*?)- Sid: ", ROLES, re.DOTALL)[1]
        self.assertIn("Action: ['logs:*']", logs)
        self.assertIn("log-group:/aws/lambda/vega-v2-account*'", logs)
        self.assertRegex(ROLES, r"'cloudwatch:PutMetricAlarm'[^\n]*\n[^\n]*\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:cloudwatch:\$\{AWS::Region\}:\$\{AWS::AccountId\}:alarm:vega-v2-\*'")

    def test_A3_the_failures_of_the_api_are_counted_by_aws(self):
        alarm = alarm_named(TEMPLATE, FAILS)
        self.assertEqual((prop(alarm, "Namespace"), prop(alarm, "MetricName")), ("AWS/Lambda", "Url5xxCount"))
        self.assertEqual(prop(alarm, "Dimensions"), "[{Name: FunctionName, Value: !Ref Front}]")
        self.assertIsNone(prop(alarm, "Condition"), "sign-in fails with or without payments")

    def test_D2_D4_D5_the_two_figures_drawn_from_the_log(self):
        found = filters()
        self.assertEqual(set(found), {"PaymentFailures", "DailyRuns"})
        for metric, name in (("PaymentFailures", PAYS), ("DailyRuns", DAILY)):
            alarm, block = alarm_named(TEMPLATE, name), found[metric]
            with self.subTest(metric):
                self.assertEqual(prop(block, "LogGroupName"), "!Ref FrontLogs")
                self.assertNotIn("DefaultValue", block, "a figure sent with every request is billed all month")
                self.assertEqual((prop(alarm, "Namespace"), prop(alarm, "MetricName")), ("Vega/Account", metric))

    def test_B9_C5_without_payments_neither_is_created(self):
        self.assertRegex(TEMPLATE, r"\nConditions:\n(?:  .*\n)*?  Payments: !Not \[!Equals \[!Ref StripeSecretKey, ''\]\]\n")
        for name in (PAYS, DAILY):
            self.assertRegex(alarm_named(TEMPLATE, name), r"^    Type: AWS::CloudWatch::Alarm\n    Condition: Payments\n", name)
        for metric, block in filters().items():
            self.assertRegex(block, r"^    Type: AWS::Logs::MetricFilter\n    Condition: Payments\n", metric)

    def test_the_readme_says_what_to_do_for_each(self):
        section = README.split("## Alerts\n", 1)[1].split("\n## ", 1)[0]
        for name in (FAILS, PAYS, DAILY):
            self.assertRegex(section, rf"(?m)^\| `{name}` \| Critical \(email\) \| .+ \| .+ \|$")


if __name__ == "__main__":
    unittest.main()
