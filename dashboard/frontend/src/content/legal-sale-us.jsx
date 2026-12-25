// /conditions-generales-de-vente/etats-unis: the terms of sale for consumers who live in the United States, binding in
// English (text of 24 December 2026). Same commercial rules as the European version (src/content/legal-sale.jsx),
// written for US automatic renewal laws: the federal Restore Online Shoppers' Confidence Act and state laws such as
// California's (Business and Professions Code § 17600 and following, as amended from 1 July 2025): clear terms near
// the consent, express consent, an acknowledgment, online cancellation, and the renewal, trial and price notices.
// No arbitration clause and no class action waiver. Written in English: the page marks it lang="en" (LegalPage.jsx).
import Link from "next/link";
import { BellRing, CalendarX2, RefreshCw, Undo2 } from "lucide-react";
import {
  LegalField,
  LegalPublisher,
  LegalTable,
  legalRefs,
} from "../components/Legal.jsx";
import { SITE_URL } from "../brand-config.js";

const Ref = legalRefs(() => saleUs.sections);
const Name = () => <LegalPublisher lang="en" />;
const Address = () => <LegalField name="publisherAddress" before=", " />;
const Email = () => <LegalField name="contactEmail" />;
const Withdraw = () => (
  <Link prefetch={false} href="/retractation">
    Withdraw from contract here
  </Link>
);

export const saleUs = {
  path: "/conditions-generales-de-vente/etats-unis",
  language: "en",
  title: "Terms of Sale — United States",
  description:
    "Terms of sale of Agonetic Sport subscriptions for consumers in the United States: plans and prices, automatic renewal, free trial, notices, online cancellation and the 14-day refund.",
  updated: "2026-12-25",
  intro:
    "These terms apply to Agonetic Sport's paid subscriptions, monthly or yearly, if you live in the United States.",
  siblings: [
    { path: "/conditions-utilisation/", title: "Conditions d'utilisation" },
    { path: "/confidentialite/", title: "Confidentialité" },
  ],
  saleFields: true,
  facts: [
    {
      icon: RefreshCw,
      label: "Automatic renewal",
      value: "Your subscription renews until you cancel it.",
      section: "renewal",
    },
    {
      icon: CalendarX2,
      label: "Cancel online",
      value: "At any time, from “My account”, in a few clicks.",
      section: "cancelling",
    },
    {
      icon: Undo2,
      label: "14-day refund",
      value: "Withdraw within 14 days and pay only for what you used.",
      section: "refund",
    },
    {
      icon: BellRing,
      label: "Notices",
      value: "Before a trial ends, before yearly renewals and price changes.",
      section: "notices",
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
            United States or its territories, that is people buying for
            personal, family or household purposes.
          </p>
          <p>
            They add to the{" "}
            <Link prefetch={false} href="/conditions-utilisation">
              Terms of use
            </Link>
            , which apply to the whole site. For a subscription, these terms
            prevail if the two differ. If you live elsewhere, choose your
            version with the “Version” switcher at the top of this page.
          </p>
          <p>
            You must be at least 18 years old, and old enough to make a binding
            contract where you live, to subscribe.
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
            there, plus any sales tax shown before you pay. If your bank
            converts it into dollars, it may charge a conversion or foreign
            transaction fee.
          </p>
        </>
      ),
    },
    {
      id: "renewal",
      title: "Automatic renewal terms",
      short: "Automatic renewal",
      body: (
        <>
          <p>
            <strong>
              YOUR SUBSCRIPTION RENEWS AUTOMATICALLY UNTIL YOU CANCEL IT. By
              subscribing, you authorize us to charge your payment method, at
              the start of each new month or year, the price of your plan shown
              when you subscribed (or a new price we have told you about in
              advance, see <Ref to="notices" />
              ), until you cancel. There is no minimum term. You can cancel at
              any time online from “My account” (<Ref to="cancelling" />
              ); cancellation takes effect at the end of the period already
              paid.
            </strong>
          </p>
          <p>
            <strong>
              IF YOUR PLAN STARTS WITH A FREE TRIAL, your card is charged the
              price of the plan when the trial ends, unless you cancel before
              then. The trial length and the date and amount of the first charge
              are shown before you start it.
            </strong>
          </p>
        </>
      ),
    },
    {
      id: "subscribing",
      title: "Subscribing and your consent",
      short: "Subscribing",
      body: (
        <>
          <p>The steps are:</p>
          <ul>
            <li>
              on the plans page, you choose the plan and monthly or yearly
              payment; next to the button, a summary shows the automatic renewal
              terms above, the price, any trial and the date of the first
              charge, how to cancel and the 14-day refund;
            </li>
            <li>
              you are sent to Stripe's secure payment page, which sums up the
              plan and its price;
            </li>
            <li>
              you tick the box that says you accept these terms, that you ask
              for access to start straight away and that your subscription
              renews automatically until you cancel it;
            </li>
            <li>
              you confirm with the button on the payment page, which shows the
              amount.
            </li>
          </ul>
          <p>
            We charge you only after this consent. We then send you an email you
            can keep, with the automatic renewal terms, the cancellation policy,
            how to cancel, and these terms.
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
          <li>A receipt is sent to you by email for each charge.</li>
          <li>
            If a charge fails, it is tried again for a few days and you are told
            by email. Without payment, the subscription ends and your account
            goes back to the free plan, keeping your preferences and lists.
          </li>
          <li>
            One free trial per person, across all plans. Trial days are never
            charged. Moving to a higher plan, or from monthly to yearly billing,
            during the trial ends it: the first charge is made that day.
          </li>
          <li>
            You can change plan or billing period from “My account”. Moving to a
            higher plan takes effect at once, and you pay the difference for the
            rest of the current period. Moving to a lower plan, or from yearly
            to monthly billing, even for a higher plan, takes effect at the end
            of the period already paid.
          </li>
        </ul>
      ),
    },
    {
      id: "notices",
      title: "Notices we send you",
      short: "Notices",
      body: (
        <>
          <p>We send you an email:</p>
          <ul>
            <li>three days before a free trial ends;</li>
            <li>for a yearly subscription, 35 days before each renewal;</li>
            <li>
              at least once a year for every subscription (every six months for
              a monthly one), with the plan, how often you are charged and the
              amount, and how to cancel;
            </li>
            <li>
              30 days before a price change, with the new price and the date it
              applies;
            </li>
            <li>
              before any other change to the automatic renewal terms that is
              more than minor.
            </li>
          </ul>
          <p>
            These notices follow the strictest state automatic renewal laws,
            such as California's, wherever you live in the United States. Each
            notice states how to cancel, with a direct link. By subscribing, you
            agree to receive these notices, receipts and other communications
            about your subscription by email, and that they satisfy any
            requirement that they be in writing.
          </p>
        </>
      ),
    },
    {
      id: "cancelling",
      title: "How to cancel",
      short: "Cancelling",
      body: (
        <>
          <p>
            You can cancel at any time, online, from “My account”: the “Manage
            subscription” button opens your customer area at Stripe, where you
            can cancel in a few clicks, without calling or writing to anyone. If
            we offer you something to stay, a button to cancel is shown with it.
            You can also cancel by email to <Email />. We confirm your
            cancellation by email.
          </p>
          <ul>
            <li>
              Cancellation takes effect at the end of the period already paid:
              you keep your plan until then.
            </li>
            <li>
              The period already started is not refunded, except under the
              14-day refund (<Ref to="refund" />
              ), when we change your plan to your disadvantage, or where the law
              requires.
            </li>
            <li>To delete your account, cancel your subscription first.</li>
          </ul>
        </>
      ),
    },
    {
      id: "refund",
      title: "14-day withdrawal and refund",
      short: "14-day refund",
      body: (
        <>
          <p>
            Although US law does not require it, you can withdraw from your
            subscription within 14 days of subscribing (the start of the trial,
            if there is one), for any reason.
          </p>
          <ul>
            <li>
              Use the “<Withdraw />” link, also at the foot of every page and in
              your confirmation email. On the form, which you can use without
              signing in, give your name and the email address of your account,
              then press “Confirm withdrawal”. We send you an acknowledgment by
              email straight away. You can also write to <Email />.
            </li>
            <li>
              If you are signed in, the subscription stops and the refund starts
              as soon as you confirm. Otherwise we check that the request comes
              from the subscriber before stopping it; the refund period still
              runs from when we receive it.
            </li>
            <li>
              We refund what you paid, less the paid days already used, within
              14 days, to the payment method you used. Trial days are never
              charged.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: "warranty",
      title: "Warranties",
      body: (
        <>
          <p>
            If a feature of your plan does not work as described, tell us at{" "}
            <Email /> and we will fix it within a reasonable time; if we cannot,
            you can cancel and get a refund of the period concerned.
          </p>
          <p>
            Otherwise, to the extent the law allows, the service is provided “as
            is” and we make no other warranty, express or implied. Statistics,
            ratings, probabilities and forecasts are information, not betting
            advice, and a forecast that does not come true is not a defect. Some
            states do not allow the exclusion of implied warranties, so this may
            not apply to you.
          </p>
        </>
      ),
    },
    {
      id: "liability",
      title: "Limitation of liability",
      body: (
        <>
          <p>
            To the extent the law allows, our total liability for any claim
            about a subscription is limited to the amount you paid us for it in
            the 12 months before the claim, and we are not liable for indirect
            or consequential damages.
          </p>
          <p>
            These limits do not apply where the law does not allow them,
            including for fraud, gross negligence or wilful misconduct. Some
            states do not allow these limits, so they may not apply to you.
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
          processes your payment details to take payments and prevent fraud. We
          keep the record of your consent to the automatic renewal terms for at
          least three years, or one year after your subscription ends if that is
          later. The{" "}
          <Link prefetch={false} href="/confidentialite">
            Privacy
          </Link>{" "}
          page describes your other data. We do not sell your personal
          information.
        </p>
      ),
    },
    {
      id: "disputes",
      title: "Questions and disputes",
      short: "Disputes",
      body: (
        <>
          <p>
            For any question or complaint, write to <Email /> first: most
            problems are settled this way.
          </p>
          <p>
            These terms contain no arbitration clause and no class action
            waiver. You may bring a claim in the courts of your state of
            residence, including small claims court.
          </p>
        </>
      ),
    },
    {
      id: "law",
      title: "Governing law",
      body: (
        <p>
          These terms are governed by French law, except where the law of your
          state of residence requires its own consumer protection laws to apply.
          Nothing in these terms limits the rights you have under those laws.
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
          before; if you do not accept it, you can cancel before that date.
        </p>
      ),
    },
  ],
};
