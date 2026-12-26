# Names with ł, ø or ı are found (24 December 2026, `claude/special-letters`)

- Goal: « Lukasz », « Hojlund » and « Yildiz » find Łukasz, Højlund and Yıldız.
- Decision: a letter that carries no accent to remove has its plain letter in `services/fold.js`.
- Done: the search, and the club beside the name in the list.
- Left: « Aucun joueur » when nothing is found; the number of results above the list (« 1 joueur », « 12 joueurs »), in both languages.
- Checks: site suite green, except `search-speed`, over its time budget on this machine (known, see the note in the test).

