// /conditions-generales-de-vente/royaume-uni: the terms of sale for consumers who live in the United Kingdom, binding
// in English (text of 24 December 2026). Same commercial rules as the European version (src/content/legal-sale.jsx);
// the law cited is the UK's: the Consumer Contracts Regulations 2013 until 31 December 2026, then the subscription
// contract rules of the Digital Markets, Competition and Consumers Act 2024 and the Consumer Subscription Contracts
// (Cancellation and Information) Regulations 2026, in force on 1 January 2027; the Consumer Rights Act 2015 for
// remedies. Written in English: the page keeps its typography and marks it lang="en" (LegalPage.jsx).
// Inside a body: <p>, <ul>/<li>, <strong>, links, <LegalTable>, <LegalField> and <Ref to="id" />.
import Link from "next/link";
import { BellRing, CalendarX2, Gift, Undo2 } from "lucide-react";
import {
  LegalField,
  LegalPublisher,
  LegalTable,
  legalRefs,
} from "../components/Legal.jsx";
import { SITE_URL } from "../brand-config.js";

const Ref = legalRefs(() => saleUk.sections);
const Name = () => <LegalPublisher lang="en" />;
const Address = () => <LegalField name="publisherAddress" before=", " />;
const Email = () => <LegalField name="contactEmail" />;
const Withdraw = () => (
  <Link prefetch={false} href="/retractation">
    Withdraw from contract here
  </Link>
);

export const saleUk = {
  path: "/conditions-generales-de-vente/royaume-uni",
  language: "en",
  title: "Terms of Sale — United Kingdom",
  description:
    "Terms of sale of Agonetic Sport subscriptions for consumers in the United Kingdom: plans and prices, free trial, renewal and reminders, cancelling, the 14-day cooling-off period and your rights.",
  updated: "2026-12-25",
  intro:
    "These terms apply to Agonetic Sport's paid subscriptions, monthly or yearly, if you live in the United Kingdom.",
  siblings: [
    { path: "/conditions-utilisation/", title: "Conditions d'utilisation" },
    { path: "/confidentialite/", title: "Confidentialité" },
  ],
  saleFields: true,
  facts: [
    {
      icon: Undo2,
      label: "14 days",
      value: "To cancel after you subscribe, online, for any reason.",
      section: "cooling-off",
    },
    {
      icon: CalendarX2,
      label: "No minimum term",
      value: "End your subscription at any time from “My account”.",
      section: "ending",
    },
    {
      icon: BellRing,
      label: "Reminders",
      value: "By email before a trial ends and before renewals.",
      section: "reminders",
    },
    {
      icon: Gift,
      label: "Free trial",
      value: "Nothing is charged during a trial; one per person.",
      section: "trial",
    },
  ],
  sections: [
    {
      id: "scope",
      title: "About these terms",
      short: "About",
      body: (
        <>
          <p>
            These terms of sale govern the sale of paid subscriptions to the
            Agonetic Sport website (<a href={SITE_URL}>{SITE_URL}</a>) by{" "}
            <Name /> (see <Ref to="seller" />) to consumers who live in the
            United Kingdom, the Isle of Man, Jersey or Guernsey, that is people
            acting for purposes outside their trade or business.
          </p>
          <p>
            They add to the{" "}
            <Link prefetch={false} href="/conditions-utilisation">
              Terms of use
            </Link>
            , which apply to the whole site, with or without a subscription. For
            a subscription, these terms prevail if the two differ. If you live
            elsewhere, choose your version with the “Version” switcher at the
            top of this page.
          </p>
          <p>
            You accept these terms when you subscribe. The version in force on
            that day is sent to you by email with the confirmation of your
            subscription, so that you can keep and print it.
          </p>
        </>
      ),
    },
    {
      id: "seller",
      title: "Who we are",
      body: (
        <>
          <p>
            Subscriptions are sold by <Name />
            <Address />.
          </p>
          <ul>
            <li>
              Company number: <LegalField name="companyId" />.
            </li>
            <li>
              VAT: <LegalField name="vatStatus" />.
            </li>
            <li>
              Contact: <Email />.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: "plans",
      title: "Plans and prices",
      body: (
        <>
          <p>
            Agonetic Sport has a free plan and paid subscriptions. The plans
            open at a given time, and what each one includes, are shown on the
            “Offres” (plans) page before you subscribe.
          </p>
          <LegalTable
            caption="Plans and prices"
            columns={["Plan", "What it includes", "Monthly", "Yearly"]}
            nowrap={[2, 3]}
            rows={[
              [
                "Free",
                "The statistics, ratings and forecasts open to all, with or without an account.",
                "€0",
                "€0",
              ],
              [
                "Plus",
                "Everything in Free, and the features reserved for Plus.",
                <LegalField key="pm" name="pricePlusMonthly" lang="en" />,
                <LegalField key="py" name="pricePlusYearly" lang="en" />,
              ],
              [
                "Pro",
                "Everything in Plus, and the features reserved for Pro.",
                <LegalField key="rm" name="priceProMonthly" lang="en" />,
                <LegalField key="ry" name="priceProYearly" lang="en" />,
              ],
            ]}
          />
          <p>
            Prices include all taxes. The price you pay, in the currency shown
            on the payment page, is the one shown when you subscribe, and it
            stays the same for the whole current period. If your bank converts
            it into pounds, it may charge you a conversion fee.
          </p>
          <p>
            A new price only applies from the next renewal. We tell you by email
            at least 30 days before; if you do not accept it, you can end your
            subscription before that date at no cost (<Ref to="ending" />
            ). If we change what your subscription includes in a way that is
            more than minor and to your disadvantage, we tell you in advance and
            you can end it at no cost within 30 days, with a refund of the part
            paid and not used.
          </p>
        </>
      ),
    },
    {
      id: "key-information",
      title: "Key information before you subscribe",
      short: "Key information",
      body: (
        <>
          <p>
            Before you subscribe, the plans page shows you, together and apart
            from the rest of the page:
          </p>
          <ul>
            <li>the price for each period and how often you pay;</li>
            <li>
              that the subscription renews automatically until you end it, with
              no minimum term;
            </li>
            <li>
              any free trial, with the date and amount of the first payment;
            </li>
            <li>
              how to end the subscription, and that it ends at the close of the
              period already paid;
            </li>
            <li>your 14-day cooling-off right and how to use it;</li>
            <li>
              when we send reminders (<Ref to="reminders" />
              ).
            </li>
          </ul>
          <p>
            The same information is in the confirmation email you receive when
            you subscribe.
          </p>
        </>
      ),
    },
    {
      id: "subscribing",
      title: "How to subscribe",
      short: "Subscribing",
      body: (
        <>
          <p>
            You need an Agonetic Sport account and must be 18 or over. The steps
            are:
          </p>
          <ul>
            <li>you choose the plan and monthly or yearly payment;</li>
            <li>
              you are sent to Stripe's secure payment page, which sums up the
              plan and its price and lets you go back to correct your choice;
            </li>
            <li>
              you tick the box saying that you accept these terms, that you ask
              for access to start straight away (see <Ref to="cooling-off" />)
              and that the subscription renews automatically;
            </li>
            <li>
              you confirm with the button on the payment page, which shows the
              amount and makes clear that you agree to pay (“Subscribe”, or
              “Start trial” with the date and amount of the first payment).
            </li>
          </ul>
          <p>
            The contract is made when your payment, or the registration of your
            card for a trial, is accepted. We then send you a confirmation by
            email with these terms and the “Withdraw from contract here” link.
          </p>
        </>
      ),
    },
    {
      id: "payment",
      title: "Payment",
      body: (
        <ul>
          <li>
            You pay by card, or another method offered on the payment page,
            through Stripe, an authorised payment provider. Your card details
            are entered with Stripe: we do not see or keep them.
          </li>
          <li>
            The price is charged when you subscribe (or when a trial ends), then
            at the start of each new month or year. A receipt is sent to you by
            email each time.
          </li>
          <li>
            If a payment fails, it is tried again for a few days and you are
            told by email. Without payment, the subscription ends and your
            account goes back to the free plan, keeping your preferences and
            lists.
          </li>
        </ul>
      ),
    },
    {
      id: "trial",
      title: "Free trial",
      body: (
        <ul>
          <li>
            A plan may start with a free trial. Its length, and the date and
            amount of the first payment, are shown before you start it. Nothing
            is charged during the trial.
          </li>
          <li>
            Your card is asked for at the start. We remind you by email three
            days before the trial ends.
          </li>
          <li>
            If you end the subscription before the trial ends, nothing is
            charged. Otherwise the paid subscription starts when the trial ends
            and the first payment is taken that day.
          </li>
          <li>
            One trial per person, across all plans. Trial days are never
            charged, even if you cancel in a cooling-off period.
          </li>
          <li>
            Moving to a higher plan, or from monthly to yearly payment, during
            the trial ends it: the first payment is taken that day.
          </li>
        </ul>
      ),
    },
    {
      id: "reminders",
      title: "Renewal and reminders",
      short: "Renewal and reminders",
      body: (
        <>
          <p>
            A subscription runs for a month or a year from the day it starts and
            renews automatically for the same length until you end it. The next
            renewal date is always shown in “My account”.
          </p>
          <p>
            You can change plan or payment period from “My account”. Moving to a
            higher plan takes effect at once, and you pay the difference for the
            rest of the current period. Moving to a lower plan, or from yearly
            to monthly payment, even for a higher plan, takes effect at the end
            of the period already paid.
          </p>
          <p>We send you a reminder by email:</p>
          <ul>
            <li>three days before a free trial ends;</li>
            <li>
              for a monthly subscription, once every six months, seven days
              before the payment that starts a new six-month period;
            </li>
            <li>for a yearly subscription, 35 days before each renewal;</li>
            <li>30 days before a price change.</li>
          </ul>
          <p>
            Each reminder states the plan, the amount and how often you pay, the
            date of the next payment, and how to end the subscription, with a
            direct link.
          </p>
        </>
      ),
    },
    {
      id: "ending",
      title: "Ending your subscription",
      short: "Ending",
      body: (
        <>
          <p>
            You can end your subscription at any time, online, from “My
            account”: the button opens your customer area at Stripe, where it
            takes a few clicks and no more than it took to subscribe. If we
            offer you something to stay, the button to end the subscription
            stays next to it. You can also end it by any clear message to{" "}
            <Email />. We confirm the end by email.
          </p>
          <ul>
            <li>
              The subscription ends at the close of the period already paid: you
              keep your plan until then, and your account then goes back to the
              free plan.
            </li>
            <li>
              The period already started is not refunded, except in a
              cooling-off period, when something goes wrong, when we change your
              plan or in the other cases the law provides.
            </li>
            <li>To delete your account, end your subscription first.</li>
          </ul>
          <p>
            We may end a subscription for a serious breach of the Terms of use
            (for example sharing an account, or fraud), after a warning by email
            left unanswered for 15 days, except in case of fraud. If we stop the
            service, we tell you at least one month in advance and refund the
            part paid and not used.
          </p>
        </>
      ),
    },
    {
      id: "cooling-off",
      title: "Your right to cancel (cooling-off)",
      short: "Cooling-off",
      body: (
        <>
          <p>
            You have 14 days from the day the contract is made (the start of the
            trial, if there is one) to cancel it, for any reason.
          </p>
          <p>
            From 1 January 2027, you also have a renewal cooling-off period of
            14 days: after the first payment that follows a free trial or a
            discounted period, and after each renewal of a yearly subscription.
          </p>
          <p>
            <strong>To cancel online</strong>, use the “<Withdraw />” link, also
            at the foot of every page, in “My account” and in your confirmation
            email. It opens a form you can use without signing in: you give your
            name, the email address of your account and the address for our
            reply, then confirm with the “Confirm withdrawal” button. We send
            you an acknowledgement by email straight away, with the content of
            your statement and its date and time.
          </p>
          <ul>
            <li>
              You can also cancel by any other clear statement sent by email to{" "}
              <Email />, for example with the model form in <Ref to="form" />.
              You are in time if you send it before the 14 days end.
            </li>
            <li>
              If you are signed in, the subscription stops and the refund starts
              as soon as you confirm. Otherwise we check that the statement
              comes from the subscriber before stopping it; the refund period
              still runs from when we receive it.
            </li>
            <li>
              We refund you within 14 days of receiving it, by the means of
              payment you used, at no cost to you.
            </li>
            <li>
              Because you asked for access to start straight away, you pay for
              the service provided until you cancel, in proportion to the paid
              days used; in a renewal cooling-off period, likewise for the part
              of the new period already used. Trial days are never charged. The
              rest is refunded.
            </li>
          </ul>
          <p>
            We give you this right whether the law treats the subscription as a
            service or as digital content.
          </p>
        </>
      ),
    },
    {
      id: "rights",
      title: "If something goes wrong",
      body: (
        <>
          <p>
            Under the Consumer Rights Act 2015, we must provide the service with
            reasonable care and skill, and the site's digital content must be of
            satisfactory quality, fit for purpose and as described.
          </p>
          <ul>
            <li>
              If a feature of your plan does not work as it should, tell us at{" "}
              <Email />.
            </li>
            <li>
              We will put it right within a reasonable time, at no cost to you.
              If we cannot, or not in that time, you can ask for a price
              reduction or, if the fault is not minor, end the subscription with
              a refund for the period concerned.
            </li>
          </ul>
          <p>
            A forecast that does not come true is not a fault: ratings and
            forecasts are information, with no guaranteed result. For more on
            your rights, contact Citizens Advice.
          </p>
        </>
      ),
    },
    {
      id: "liability",
      title: "Our liability",
      body: (
        <>
          <p>
            We are responsible for loss or damage you suffer that is a
            foreseeable result of our breaking these terms or failing to use
            reasonable care and skill. We are not responsible for loss or damage
            that is not foreseeable, nor for problems caused by events outside
            our reasonable control.
          </p>
          <p>
            We do not exclude or limit our liability where it would be unlawful
            to do so, including for death or personal injury caused by our
            negligence, or for fraud.
          </p>
          <p>
            A subscription gives access to features, not to a result.
            Statistics, ratings, probabilities and forecasts are information and
            are not betting advice, as the Terms of use say.
          </p>
        </>
      ),
    },
    {
      id: "data",
      title: "Personal data",
      body: (
        <p>
          For a subscription we also process the plan you chose, its dates, the
          state of payments and your customer identifier at Stripe; Stripe
          processes your payment details to take payments and prevent fraud.
          Invoices are kept for ten years, as French law requires. The{" "}
          <Link prefetch={false} href="/confidentialite">
            Privacy
          </Link>{" "}
          page describes your other data and your rights under the UK GDPR.
        </p>
      ),
    },
    {
      id: "complaints",
      title: "Complaints",
      body: (
        <p>
          For any question or complaint about a subscription, write to <Email />
          . We will reply as soon as we can. If we cannot settle your complaint,
          we will tell you in writing whether we agree to use an alternative
          dispute resolution body. You can also go to court (
          <Ref to="law" />
          ).
        </p>
      ),
    },
    {
      id: "changes",
      title: "Changes to these terms",
      short: "Changes",
      body: (
        <p>
          These terms may change. A new version applies to new subscriptions
          from the day it is published. For a current subscription, it only
          applies from the next renewal, after an email sent at least 30 days
          before; if you do not accept it, you can end your subscription before
          that date at no cost.
        </p>
      ),
    },
    {
      id: "law",
      title: "Law and courts",
      body: (
        <>
          <p>
            These terms are governed by French law. This does not take away the
            protection of the mandatory rules of the part of the United Kingdom
            where you live.
          </p>
          <p>
            You can bring proceedings in the courts of England and Wales,
            Scotland or Northern Ireland, according to where you live.
          </p>
        </>
      ),
    },
    {
      id: "form",
      title: "Model cancellation form",
      short: "Cancellation form",
      body: (
        <>
          <p>
            The simplest way is the “<Withdraw />” link (
            <Ref to="cooling-off" />
            ). You can also complete and return this form, only if you wish to
            cancel the contract.
          </p>
          <p>
            To <Name />
            <Address />, <Email />:
          </p>
          <p>
            I hereby give notice that I cancel my contract for the supply of the
            following service:
          </p>
          <ul>
            <li>Subscription (plan, monthly or yearly):</li>
            <li>Started on:</li>
            <li>Name of consumer:</li>
            <li>Email address of the account:</li>
            <li>Signature of consumer (only if this form is sent on paper):</li>
            <li>Date:</li>
          </ul>
        </>
      ),
    },
  ],
};
