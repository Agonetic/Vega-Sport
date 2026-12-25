// Percent of the pitch to metres, seen from the attacking side.
export const toMetres = ({ x, y }, flip = false) => ({ x: ((flip ? 100 - x : x) * 105) / 100, y: ((flip ? 100 - y : y) * 68) / 100 });
