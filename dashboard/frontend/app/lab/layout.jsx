import "../../src/fonts.css";
import "../../src/brand-tokens.css";
import "./trial.css";

export const metadata = {
  title: "Prediction lab · Agonetic Sport",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
  icons: { icon: "/branding/agonetic/favicon.svg" },
};

export default function LabLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
