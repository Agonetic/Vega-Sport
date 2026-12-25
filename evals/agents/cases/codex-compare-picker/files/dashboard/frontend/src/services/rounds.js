const KNOCKOUT = { 2: 'final', 4: 'semi', 8: 'quarter', 16: 'last16' };

export const roundKey = (round) => (round.teams ? `Rounds.${KNOCKOUT[round.teams] ?? 'early'}` : 'Rounds.matchday');
