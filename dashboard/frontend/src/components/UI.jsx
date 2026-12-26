import Icon from "./Icon.jsx";
import { useCardFold } from "./PhoneFold.jsx";
import useImageIntent from "../hooks/useImageIntent.js";
import ApiImage from "./ApiImage.jsx";
import DirectMediaImage from "./DirectMediaImage.jsx";
import { useResolvedMedia } from "./MediaContext.jsx";
import { useHydrated } from "../hooks/useStaticRender.js";
import mediaStyles from "./Media.module.css";
import React, { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeServiceError } from "../i18n/domain.js";
import { GRADE_HIGH, matchGrade10 } from "../services/grades.js";
import {
  number,
  safeImageUrl,
  mediaImageSource,
  mediaInitials,
  MEDIA_SIZES,
} from "../services/format.js";
/** Keep the same space for later list rows, including flags drawn as CSS backgrounds. */
function NearbyImage({ children, className, size }) {
  const [ref, nearby] = useImageIntent(true, true, "400px 480px");
  return nearby ? (
    children
  ) : (
    <span
      ref={ref}
      aria-hidden="true"
      className={className}
      style={size ? { width: size, height: size, flex: "none" } : undefined}
    />
  );
}

/** The image's place in the page's HTML, the image once React runs there. */
function ImageAfterCode({ children, className, size }) {
  return useHydrated() ? (
    children
  ) : (
    <span
      aria-hidden="true"
      className={className}
      style={size ? { width: size, height: size, flex: "none" } : undefined}
    />
  );
}

const MEDIA_CLASS = { player: "player-avatar", club: "crest" };
/**
 * A crest or portrait (dashboard/frontend/AGENTS.md, « Images »). `kind`: "player" (round,
 * cover) or "club" (square, contain; competitions and nations too); without it, `className`
 * decides as before. `size`: a side of MEDIA_SIZES, else the CSS of its place sets it.
 * `label`: the name for screen readers when it is not written beside the image (true = `name`).
 * Order: the image, then `fallbackUrl`, then initials; while an image loads, the shell only.
 * `afterCode`: for the many rows of a table in the page's HTML. On a slow line their images come before the page's code,
 * which then answers a tap later: they wait for it.
 */
export function Media({
  name = "",
  url,
  fallbackUrl,
  className,
  kind,
  size,
  label,
  initials = true,
  priority = false,
  defer = false,
  afterCode = false,
}) {
  const person =
    kind === "player" ||
    (!kind && /(^|\s)player-avatar(\s|$)/.test(className || ""));
  const base = MEDIA_CLASS[kind] || "";
  const classes = [
    base && !(className || "").split(/\s+/).includes(base) ? base : "",
    className ?? (base ? "" : "crest"),
  ]
    .filter(Boolean)
    .join(" ");
  // Source changes remount the attempt state.
  const image = (
    <MediaSource
      key={`${url || ""}\n${fallbackUrl || ""}`}
      name={name}
      url={url}
      fallbackUrl={fallbackUrl}
      className={classes}
      person={person}
      size={MEDIA_SIZES.includes(size) ? size : undefined}
      label={label === true ? name : label || ""}
      initials={initials}
      priority={priority}
    />
  );
  const Wait = defer ? NearbyImage : afterCode ? ImageAfterCode : null;
  return Wait && !priority && !label ? (
    <Wait className={classes} size={size}>
      {image}
    </Wait>
  ) : (
    image
  );
}
/** A club's crest from its read ({ name, imageUrl }). */
export function ClubCrest({ club, ...props }) {
  return (
    <Media
      name={club?.name || ""}
      url={club?.imageUrl}
      kind="club"
      {...props}
    />
  );
}
/** A player's portrait from its read ({ name, imageUrl }). */
export function PlayerAvatar({ player, ...props }) {
  return (
    <Media
      name={player?.name || ""}
      url={player?.imageUrl}
      kind="player"
      {...props}
    />
  );
}
function MediaSource({
  name,
  url,
  fallbackUrl,
  className,
  person,
  size,
  label,
  initials,
  priority = false,
}) {
  const [failed, setFailed] = useState(false);
  const [directFailed, setDirectFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [loaded, setLoaded] = useState(null);
  // In the page's own HTML, as opposed to drawn later by the browser.
  const hydrated = useHydrated();
  const [served] = useState(!hydrated);
  const source = failed ? fallbackUrl : url;
  const direct = useResolvedMedia(source);
  const legacy = mediaImageSource(url, fallbackUrl, failed, fallbackFailed);
  const src = !directFailed && direct && legacy ? direct : legacy;
  return (
    <span
      className={`${className} ${mediaStyles.media}${!initials && (!src || loaded !== src) ? " " + mediaStyles.empty : ""}`}
      style={
        size
          ? { width: size, height: size, "--media-side": `${size}px` }
          : undefined
      }
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": "true" })}
      data-page-media=""
      data-media-kind={person ? "player" : "club"}
      data-media-size={size}
      data-media-state={
        !src ? "fallback" : loaded === src ? "ready" : "loading"
      }
    >
      {initials && !src ? (
        <span className={`image-fallback ${mediaStyles.fallback}`}>
          {mediaInitials(name, { person })}
        </span>
      ) : null}
      {src ? (
        <MediaImage
          direct={src === direct}
          priority={priority}
          dimension={
            size ||
            (/season-player-portrait|pc-portrait/.test(className)
              ? 192
              : /home-avatar-xl/.test(className)
                ? 96
                : 64)
          }
          // An image of the page's own HTML shows as soon as it arrives, before React starts; one drawn later, once
          // it is decoded.
          className={
            loaded === src || (served && src === direct)
              ? mediaStyles.imageReady
              : mediaStyles.imagePending
          }
          src={src}
          alt=""
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(src)}
          onError={() => {
            if (src === direct) setDirectFailed(true);
            else if (!failed && src === safeImageUrl(url)) {
              setFailed(true);
              setDirectFailed(false);
            } else setFallbackFailed(true);
          }}
        />
      ) : null}
    </span>
  );
}
function MediaImage({ direct, dimension, priority = false, ...props }) {
  return direct ? (
    <DirectMediaImage
      key={props.src}
      {...props}
      dimension={dimension}
      priority={priority}
    />
  ) : (
    <ApiImage {...props} priority={priority} />
  );
}
/** `fold`: on a phone the card shows closed, its heading alone (PhoneFold). */
export function Card({
  title,
  children,
  action,
  footer,
  className = "",
  fold = false,
  ...rest
}) {
  const f = useCardFold(fold && Boolean(title), title);
  return (
    <section className={`card ${className}`} {...rest} {...f.section}>
      {title && (
        <div className="card-header" {...f.head}>
          <h2 className="card-title">{title}</h2>
          {action && (
            <div className={`card-actions ${f.part}`.trim()}>{action}</div>
          )}
          {f.button}
        </div>
      )}
      <div className={`card-body ${f.part}`.trim()}>{children}</div>
      {footer && <div className={`card-footer ${f.part}`.trim()}>{footer}</div>}
    </section>
  );
}
export function Empty({ children }) {
  const { t } = useI18n();
  return <div className="chart-empty">{children ?? t("ui.noData")}</div>;
}
const SKELETON_WIDTHS = ["92%", "76%", "84%", "62%", "88%", "70%"];
/**
 * The shape of what is loading: grey lines in place of the content, its label read by
 * screen readers only. `kind`: "block" (lines of text), "table" (full rows) or "inline" (a
 * short line inside a sentence). Extra props (data-page-loading…) go to the outer element.
 */
export function Skeleton({
  label,
  lines = 3,
  kind = "block",
  className = "",
  ...rest
}) {
  const { t } = useI18n();
  const resolvedLabel = label ?? t("ui.loading");
  if (kind === "inline")
    return (
      <span
        className={`skeleton-inline ${className}`.trim()}
        role="status"
        {...rest}
      >
        <span className="sr-only">{resolvedLabel}</span>
        <span className="skeleton-line" aria-hidden="true" />
      </span>
    );
  return (
    <div
      className={`skeleton skeleton-${kind} ${className}`.trim()}
      role="status"
      aria-busy="true"
      {...rest}
    >
      <span className="sr-only">{resolvedLabel}</span>
      {Array.from({ length: lines }, (_, i) => (
        <span
          key={i}
          className="skeleton-line"
          aria-hidden="true"
          style={
            kind === "table"
              ? undefined
              : { width: SKELETON_WIDTHS[i % SKELETON_WIDTHS.length] }
          }
        />
      ))}
    </div>
  );
}
export function AsyncState({ resource, children, loading }) {
  const { t } = useI18n();
  return resource.loading ? (
    <div data-page-loading="">{loading || <Skeleton />}</div>
  ) : resource.error ? (
    <div role="alert" className="notice notice-warning">
      {localizeServiceError(resource.error, t)}{" "}
      <button className="button button-secondary" onClick={resource.retry}>
        {t("errors.retry")}
      </button>
    </div>
  ) : (
    children(resource.value)
  );
}
/**
 * What stands in the place of figures that are not there: nothing while they load, a failure to try again, or
 * `children` (« Aucune donnée disponible ») when there are none. `title`: the block's own, so that it is not lost.
 */
export function Missing({ read, title, children }) {
  const { t } = useI18n();
  if (!read.error && read.value === undefined) return null;
  const said = read.error ? (
    <div role="alert" className="notice notice-warning">
      {t("errors.loadFailed")}{" "}
      <button className="button button-secondary" onClick={read.retry}>
        {t("errors.retry")}
      </button>
    </div>
  ) : (
    <Empty>{children}</Empty>
  );
  return title ? <Card title={title}>{said}</Card> : said;
}
export function Grade({ value, title, scale = 100 }) {
  const { t } = useI18n();
  const shown =
    scale === 10 ? number(matchGrade10(value), 1) : number(value, 0);
  const fallbackTitle =
    scale === 10 ? t("ui.vegaGradeOutOf10") : t("ui.vegaGradeOutOf100");
  return (
    <span
      className={`rating-pill${value >= GRADE_HIGH ? " rating-high" : ""}`}
      title={title ?? fallbackTitle}
    >
      {shown}
    </span>
  );
}
export function Segments({ label, value, items, onChange }) {
  return (
    <div className="segmented-control" role="group" aria-label={label}>
      {items.map(([id, text]) => (
        <button
          key={id}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
export function Pager({ page, total, onChange, label }) {
  const { t } = useI18n();
  if (total <= 1) return null;
  return (
    <nav className="pagination" aria-label={label ?? t("ui.pagination")}>
      <button
        className="button button-secondary"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        {t("ui.previous")}
      </button>
      <span aria-label={t("ui.pageOf", { page, total })} aria-live="polite">
        {page} / {total}
      </span>
      <button
        className="button button-secondary"
        disabled={page >= total}
        onClick={() => onChange(page + 1)}
      >
        {t("ui.next")}
      </button>
    </nav>
  );
}
export function Modal({
  title: label,
  onClose,
  children,
  header,
  footer,
  className = "",
}) {
  const { t } = useI18n();
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.body.style.overflow;
    const opener = document.activeElement;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
      queueMicrotask(() => {
        if (opener?.isConnected && typeof opener.focus === "function")
          opener.focus({ preventScroll: true });
      });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-label={label}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
    >
      <div className={`modal-header${header ? " modal-custom-header" : ""}`}>
        {header || <h2>{label}</h2>}
        <button
          className="modal-close"
          onClick={onClose}
          aria-label={t("ui.close")}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-footer">{footer}</div>}
    </dialog>
  );
}
