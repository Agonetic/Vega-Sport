// Short names for the narrow columns of the calendar.
const SHORT = { 'Paris Saint-Germain': 'Paris SG', 'Olympique de Marseille': 'Marseille', 'Olympique Lyonnais': 'Lyon', 'Borussia Mönchengladbach': 'Gladbach' };

export const shortName = (name) => SHORT[name] ?? name;
