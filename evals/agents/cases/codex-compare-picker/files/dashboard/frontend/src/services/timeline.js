// 45+2, not 47.
export const minuteLabel = ({ minute, added }) => (added ? `${minute}+${added}` : `${minute}`) + '’';
export const inOrder = (events) => [...events].sort((a, b) => a.minute - b.minute || (a.added ?? 0) - (b.added ?? 0));
