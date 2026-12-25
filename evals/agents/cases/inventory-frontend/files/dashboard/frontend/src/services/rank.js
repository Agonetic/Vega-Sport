// Clubs level on points share their rank: 1, 2, 2, 4.
export const ranks = (points) => points.map((p) => 1 + points.filter((q) => q > p).length);
