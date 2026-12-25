// /conditions-generales-de-vente/international: the terms of sale for consumers who live outside the EU and the EEA,
// the United Kingdom and the United States, binding in English (text of 24 December 2026). Same commercial rules as
// the European version (src/content/legal-sale.jsx); the mandatory consumer rules of the buyer's country of residence
// still apply, and where they give more, the buyer gets more. Written in English: the page marks it lang="en".
import Link from "next/link";
import { CalendarX2, CreditCard, Globe2, Undo2 } from "lucide-react";
import {
  LegalField,
  LegalPublisher,
  LegalTable,
  legalRefs,
} from "../components/Legal.jsx";
import { SITE_URL } from "../brand-config.js";

const Ref = legalRefs(() => saleIntl.sections);
const Name = () => <LegalPublisher lang="en" />;
const Address = () => <LegalField name="publisherAddress" before=", " />;
const Email = () => <LegalField name="contactEmail" />;
const Withdraw = () => (
  <Link prefetch={false} href="/retractation">
    Withdraw from contract here
  </Link>
);

export const saleIntl = {
  path: "/conditions-generales-de-vente/international",
  language: "en",
  title: "Terms of Sale — Other countries",
  description:
    "Terms of sale of Agonetic Sport subscriptions for consumers outside Europe, the United Kingdom and the United States: plans and prices, trial, renewal, cancelling, the 14-day withdrawal and your local rights.",
  updated: "2026-12-25",
  intro:
    "These terms apply to Agonetic Sport's paid subscriptions, monthly or yearly, if you live outside Europe, the United Kingdom and the United States.",
  siblings: [
    { path: "/conditions-utilisation/", title: "Conditions d'utilisation" },
    { path: "/confidentialite/", title: "Confidentialité" },
  ],
  saleFields: true,
  facts: [
    {
      icon: Undo2,
      label: "14 days",
      value: "To withdraw after you subscribe, online, for any reason.",
      section: "withdrawal",
    },
    {
      icon: CalendarX2,
      label: "No commitment",
      value: "Cancel at any time from “My account”.",
      section: "cancelling",
    },
    {
      icon: Globe2,
      label: "Your local rights",
      value: "The mandatory consumer rules of your country still apply.",
      section: "local-rights",
    },
    {
      icon: CreditCard,
      label: "Payment",
      value: "By card, through Stripe, at each renewal.",
      section: "payment",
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
            <Name /> (see <Ref to="seller" />) to consumers who live outside the
            European Union and the European Economic Area, the United Kingdom
            and the United States, that is people acting for personal purposes.
          </p>
          <p>
            They add to the{" "}
            <Link prefetch={false} href="/conditions-utilisation">
              Terms of use
            </Link>
            , which apply to the whole site. For a subscription, these terms
            prevail if the two differ. You accept them when you subscribe; the
            version in force that day is sent to you by email with your
            confirmation.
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
            <Address />, a business based in France.
          </p>
          <ul>
            <li>
              Company number: <LegalField name="companyId" />.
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
            You pay the price shown on the payment page, in the currency shown
            there, including the taxes we must collect in your country, shown
            before you pay. If your bank converts it, it may charge a fee. The
            price stays the same for the current period; a new price only
            applies from the next renewal, after an email sent at least 30 days
            before, and you can cancel before that date at no cost.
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
            You need an Agonetic Sport account and must be an adult under the
            law of your country. The steps are:
          </p>
          <ul>
            <li>
              on the plans page, you choose the plan and monthly or yearly
              payment; a summary next to the button shows the price, the
              automatic renewal, any trial and the date of the first payment,
              how to cancel and how to withdraw;
            </li>
            <li>
              you are sent to Stripe's secure payment page, which sums up the
              plan and its price and lets you go back to correct your choice;
            </li>
            <li>
              you tick the box that says you accept these terms, that you ask
              for access to start straight away and that the subscription renews
              automatically;
            </li>
            <li>
              you confirm with the button on the payment page, which shows the
              amount and makes clear that you agree to pay.
            </li>
          </ul>
          <p>
            The contract is made when your payment, or the registration of your
            card for a trial, is accepted. We then send you a confirmation by
            email with these terms.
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
            through Stripe, a payment provider. Your card details are entered
            with Stripe: we do not see or keep them.
          </li>
          <li>
            The price is charged when you subscribe (or when a trial ends), then
            at the start of each new month or year. A receipt is sent to you by
            email each time.
          </li>
          <li>
            If a payment fails, it is tried again for a few days and you are
            told by email. Without payment, the subscription ends and your
            account goes back to the free plan.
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
            Your card is asked for at the start, and we remind you by email
            three days before the trial ends. If you cancel before then, nothing
            is charged; otherwise the paid subscription starts when the trial
            ends.
          </li>
          <li>
            One trial per person, across all plans. Trial days are never
            charged. Moving to a higher plan, or from monthly to yearly payment,
            during the trial ends it: the first payment is taken that day.
          </li>
        </ul>
      ),
    },
    {
      id: "renewal",
      title: "Renewal",
      body: (
        <p>
          A subscription runs for a month or a year from the day it starts and
          renews automatically for the same length until you cancel it. The next
          renewal date is always shown in “My account”. For a yearly
          subscription, we remind you by email 35 days before each renewal. You
          can change plan or payment period from “My account”: moving to a
          higher plan takes effect at once, and you pay the difference for the
          rest of the current period; moving to a lower plan, or from yearly to
          monthly payment, even for a higher plan, takes effect at the end of
          the period already paid.
        </p>
      ),
    },
    {
      id: "cancelling",
      title: "Cancelling",
      body: (
        <>
          <p>
            You can cancel at any time, online, from “My account”: the button
            opens your customer area at Stripe, where it takes a few clicks. You
            can also cancel by email to <Email />. We confirm your cancellation
            by email.
          </p>
          <ul>
            <li>
              Cancellation takes effect at the end of the period already paid:
              you keep your plan until then, and your account then goes back to
              the free plan.
            </li>
            <li>
              The period already started is not refunded, except under the
              14-day withdrawal, when something goes wrong, when we change your
              plan to your disadvantage, or where the law requires.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: "withdrawal",
      title: "14-day withdrawal",
      body: (
        <>
          <p>
            You can withdraw from your subscription within 14 days of
            subscribing (the start of the trial, if there is one), for any
            reason.
          </p>
          <ul>
            <li>
              Use the “<Withdraw />” link, also at the foot of every page, in
              “My account” and in your confirmation email. On the form, which
              you can use without signing in, give your name, the email address
              of your account and the address for our reply, then press “Confirm
              withdrawal”. We send you an acknowledgement by email straight
              away. You can also write to <Email />.
            </li>
            <li>
              If you are signed in, the subscription stops and the refund starts
              as soon as you confirm. Otherwise we check that the statement
              comes from the subscriber before stopping it; the refund period
              still runs from when we receive it.
            </li>
            <li>
              Because you asked for access to start straight away, you pay for
              the paid days used until you withdraw; trial days are never
              charged. We refund the rest within 14 days, by the means of
              payment you used.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: "local-rights",
      title: "Your local rights",
      body: (
        <>
          <p>
            Nothing in these terms takes away the rights that the mandatory
            consumer rules of your country of residence give you. Where those
            rules give you more (for example a longer period to withdraw, a
            larger refund or a guarantee), you get more, and any clause of these
            terms that they do not allow does not apply to you.
          </p>
          <p>
            We may decline subscriptions from a country where selling them is
            not allowed by law or by sanctions, or where our payment provider
            does not operate.
          </p>
        </>
      ),
    },
    {
      id: "conformity",
      title: "If something goes wrong",
      body: (
        <>
          <p>
            If a feature of your plan does not work as it should, tell us at{" "}
            <Email />. We will put it right within a reasonable time, at no cost
            to you; if we cannot, you can ask for a price reduction or, if the
            fault is not minor, cancel with a refund of the period concerned.
          </p>
          <p>
            A forecast that does not come true is not a fault: ratings and
            forecasts are information, with no guaranteed result, and are not
            betting advice.
          </p>
        </>
      ),
    },
    {
      id: "liability",
      title: "Liability",
      body: (
        <p>
          We are responsible for the proper performance of your subscription. We
          are not responsible when a problem comes from you, from the
          unforeseeable act of a third party, or from events beyond our control.
          We do not limit our liability where the law of your country does not
          allow it.
        </p>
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
          page describes your other data and your rights.
        </p>
      ),
    },
    {
      id: "complaints",
      title: "Complaints",
      body: (
        <p>
          For any question or complaint, write to <Email />. We will reply as
          soon as we can.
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
          before; if you do not accept it, you can cancel before that date at no
          cost.
        </p>
      ),
    },
    {
      id: "law",
      title: "Law, courts and language",
      short: "Law and courts",
      body: (
        <>
          <p>
            These terms are governed by French law, without depriving you of the
            protection of the mandatory rules of your country of residence (
            <Ref to="local-rights" />
            ).
          </p>
          <p>
            You can bring a claim before the courts of your country of residence
            where its law gives you that right, or before the French courts.
          </p>
          <p>
            The binding text of these terms is in English. Summaries shown in
            other languages are given for convenience.
          </p>
        </>
      ),
    },
  ],
};
