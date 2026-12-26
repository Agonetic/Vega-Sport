const LINES = [['G', /^GK$/], ['D', /^(CB|LB|RB|LWB|RWB)$/], ['M', /^(DM|CM|AM|LM|RM)$/], ['F', /^(LW|RW|CF|ST|SS)$/]];

export const lineOf = (position) => LINES.find(([, re]) => re.test(position ?? ''))?.[0] ?? null;
