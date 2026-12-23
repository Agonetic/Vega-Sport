"use client";
// The assistants' marks.
// Claude's spark: twelve rounded rays of alternating length around the centre, rounded to two decimals so the
// server and the browser draw the same path.
const SPARK_RAYS = Array.from({ length: 12 }, (_, index) => {
  const angle = ((index * 30 - 90 + (index % 2 ? 6 : 0)) * Math.PI) / 180;
  const outer = index % 3 === 0 ? 10.2 : index % 2 ? 8 : 9.1;
  const inner = 2.6;
  const at = (radius, fn) => Number((12 + radius * fn(angle)).toFixed(2));
  return {
    x1: at(inner, Math.cos),
    y1: at(inner, Math.sin),
    x2: at(outer, Math.cos),
    y2: at(outer, Math.sin),
  };
});

function ClaudeMark() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" focusable="false">
      <g stroke="currentColor" strokeWidth="2.15" strokeLinecap="round">
        {SPARK_RAYS.map((ray, index) => (
          <line key={index} {...ray} />
        ))}
      </g>
    </svg>
  );
}

/** ChatGPT's knot, drawn as six petals turning around the centre. */
function ChatGptMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      focusable="false"
    >
      <g stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round">
        {[0, 60, 120, 180, 240, 300].map((angle) => (
          <rect
            key={angle}
            x="9.15"
            y="2.6"
            width="5.7"
            height="11.2"
            rx="2.85"
            transform={`rotate(${angle} 12 12)`}
          />
        ))}
      </g>
    </svg>
  );
}

/** The assistant's mark on its tile. */
export function AssistantMark({ id }) {
  return (
    <span
      className={`account-tile account-mark account-mark-${id}`}
      aria-hidden="true"
    >
      {id === "claude" ? <ClaudeMark /> : <ChatGptMark />}
    </span>
  );
}
