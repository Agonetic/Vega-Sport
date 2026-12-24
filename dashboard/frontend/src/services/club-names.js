/** A club's name as the site writes it, shorter than the source's. */
const clubNames = {
  "Parma Calcio 1913": "Parma",
  "Espérance Sportive Troyes Aube Champagne": "Troyes",
  "OGC Nice Côte d'Azur": "Nice",
  "Stade Brestois 29": "Brest",
  "Vitória SC Guimarães": "Vitória SC",
  "Alkmaar Zaanstreek": "AZ Alkmaar",
  "Nijmegen Eendracht Combinatie": "NEC",
  "Cambuur Leeuwarden": "Cambuur",
  "SC Cambuur Leeuwarden": "Cambuur",
  "Linzer Athletik Sport Klub": "LASK",
  "Fenerbahçe Spor Kulübü": "Fenerbahçe",
  "Royale Union Saint-Gilloise": "Union SG",
  "Aarhus Gymnastikforening": "AGF",
  "Universitatea Craiova 1948 Club Sportiv": "Craiova",
  "CS Marítimo Funchal": "Marítimo",
  "Rayo Vallecano de Madrid": "Rayo Vallecano",
  "VfB Stuttgart 1893": "Stuttgart",
  "1. FC Union Berlin": "Union Berlin",
  "Angers Sporting Club de l'Ouest": "Angers",
  "Association Jeunesse Auxerroise": "Auxerre",
  "ŠK Slovan Bratislava": "Slovan",
  "Heart of Midlothian FC": "Hearts",
  "Kuopion Palloseura": "KuPS",
  "Real Racing Club": "Racing",
  "Manchester United FC": "Man United",
  "Manchester City FC": "Man City",
  "Newcastle United FC": "Newcastle",
  "Paris FC": "Paris FC",
  "Racing Club de Lens": "Lens",
  "FC Bayern München": "Bayern Munich",
  "Beşiktaş Jimnastik Kulübü": "Beşiktaş",
  "Bayer 04 Leverkusen": "Leverkusen",
  "Hapoel Be'er Sheva": "H. Be’er Sheva",
  "Club Atlético de Madrid": "Atlético Madrid",
  "Reial Club Deportiu Espanyol de Barcelona": "Espanyol",
  "Real Club Celta de Vigo": "Celta Vigo",
  "Real Sociedad de Fútbol": "Real Sociedad",
  "Atalanta Bergamasca Calcio": "Atalanta",
  "Brighton & Hove Albion FC": "Brighton",
  "RasenBallsport Leipzig": "RB Leipzig",
  "TSG 1899 Hoffenheim": "Hoffenheim",
  "Paris Saint-Germain FC": "Paris Saint-Germain",
  "BV Borussia 09 Dortmund": "Dortmund",
  "Olympique de Marseille": "Marseille",
  "Olympique Lyonnais": "Lyon",
  "FC Internazionale Milano": "Inter Milan",
  "Calcio Como 1907": "Como",
  "Feyenoord Rotterdam": "Feyenoord",
  "Club Foot Estrela": "Estrela Amadora",
  "Tottenham Hotspur FC": "Tottenham",
  "Real Betis Balompié": "Real Betis",
  "VfL Borussia Mönchengladbach": "Mönchengladbach",
  "Sporting Clube de Portugal": "Sporting CP",
  "Sporting Clube de Braga": "Braga",
  "RC Deportivo de La Coruña": "Deportivo",
  "FK Crvena zvezda Beograd": "Crvena zvezda",
};
export function clubLabel(name) {
  if (!name) return "";
  return (
    clubNames[name] ||
    name
      .replace(
        /^(FC |CF |AFC |AS |SS |SSC |SL |RSC |RC |CA |AC |SC |SBV |FK |PFK |SV |VfL |GD |CD )/,
        "",
      )
      .replace(/ (FC|CF|AFC|SC|CFC|SK|Calcio)$/, "") ||
    name
  );
}
