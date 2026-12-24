# Failure modes: a player searched by his full name and stored as "F. Last"

Written before the code (23 December 2026). Tests: `backend/api/test/directory-full-names.test.mjs`. Measurements:
`preuves/directory-full-names/`.

`jude bellingham`, `declan rice`, `erling haaland` and `bukayo saka` find nobody: these players are stored as an initial and a
surname, and the directory compares the text with the stored name. 15,643 of the 36,519 players of 2026/2027 are stored this way.
Two things can tell who is meant: a fuller name another source gave (`core.entity_names`, Transfermarkt's own name of a linked player),
or, failing that, the initial and the surname.

## A. Who is found

- **A1.** A fuller name that holds the text finds the player: "jude berrin" finds the J. Berrin known as Jude Berrin.
- **A2.** A fuller name that says otherwise rules a player out: "jude berrin" does not find the J. Berrin known as Jobe Berrin.
- **A3.** A fuller name with more words than were typed still counts: "erling haland", known as Erling Braut Håland.
- **A4.** Nothing fuller is known: the initial and the whole surname find him, if nobody else can be meant. One name of a single word
  ("Rodri"), or shortened itself, is not a fuller name.
- **A5.** Not a guess when someone has the name: "lucas herran" finds Lucas Herrán and the L. Herrán known as Lucas, not the L. Herrán
  nobody knows more about.
- **A11.** A first name that only starts the known one is a guess too: "ben whitel" finds the B. Whitel known as Benjamin, but "joe felin",
  who exists, does not bring the J. Felin known as Joel. (Added after the first measurements: 21 of the 1,675 players stored in full who
  have an "F. Last" namesake gained someone of another name.)
- **A6.** Not a guess when a club or a competition has the text: "stade vermeil" is the club, not S. Vermeil.
- **A7.** The start of a surname finds the players known by a fuller name ("jude ber"), as it does for a name stored in full; it is no
  ground for a guess, which would return everyone with that initial.
- **A8.** A doubted Transfermarkt link neither finds a player nor rules him out.
- **A9.** A merged player never appears.
- **A10.** Case, accents, a hyphen or an apostrophe in the first name, several spaces, a surname of several words: the same player. A sign
  (`%`, `_`, `\`) is compared as it is written.

## B. With the rest of the directory

- **B1.** Found with a venue, a period, a result, one league, several, one match, a position, a statistic to reach, another order, a
  whole selection or a page of profiles; and left out when he has no match among those kept.
- **B2.** Total, order and every field are those the same request gives him without a search.
- **B3.** Any other text keeps its answer, and the statement that gives it is the same, character for character: one word, an initial
  already typed ("j. berrin"), a club, a competition, nobody.

## C. What it costs

- **C1.** One word asks nothing more: the page sends each letter as it is typed.
- **C2.** The names are found from the index, and the fuller names read for those players alone, never the whole table.
- **C3.** Nothing is written to disk.

## Not covered

- The site's global search (`/api/search`) has the same gap and its own ranking: it is not changed here.
- A first name alone ("jude"), or a full name followed by a club, finds the players it found before.
- A middle word the stored name leaves out: "f. last" is looked for with all that follows the first word (207 of the 15,643 players).
