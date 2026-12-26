const LETTERS = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  þ: "th",
  ø: "o",
  ł: "l",
  ı: "i",
  đ: "d",
  ð: "d",
};

/** The lower-case letters Unicode does not decompose, written as people type them (281 folds the stored names the same way). */
export const foldLetters = (text) =>
  text.replace(/[ßæœþøłıđð]/g, (letter) => LETTERS[letter]);
