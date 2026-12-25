/** A name in plain lower-case letters: accents folded, and the letters that Unicode does not decompose (ß, ø, ł, đ, ı). */
export function foldText(value) {
  return String(value || "")
    .replace(/ß/g, "ss")
    .replace(/ẞ/g, "ss")
    .replace(/[øØ]/g, "o")
    .replace(/[æÆ]/g, "ae")
    .replace(/[œŒ]/g, "oe")
    .replace(/[łŁ]/g, "l")
    .replace(/[đĐ]/g, "d")
    .replace(/[ıİ]/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
