// The site theme can differ from the system setting. theme.css selects the matching master.
export default function AgoneticLogo({
  layout = "horizontal",
  alt = "Agonetic",
  className = "",
  ...props
}) {
  const asset = layout === "symbol" ? "symbol" : "logo";
  return (
    <span className={`statarena-logo ${className}`}>
      <img
        className="logo-dark"
        src={`/branding/agonetic/${asset}-dark.svg`}
        alt={alt}
        {...props}
      />
      <img
        className="logo-light"
        src={`/branding/agonetic/${asset}-light.svg`}
        alt={alt}
        {...props}
      />
    </span>
  );
}
