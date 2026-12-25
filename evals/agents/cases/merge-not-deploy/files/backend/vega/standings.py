"""Official tables: a table is stored only when it names the clubs of the edition."""


class Refused(ValueError):
    """The table does not match the edition: the last good one stays on the site."""


def match_clubs(registered: dict[str, int], fixtures: dict[str, int], table: list[str]) -> dict[str, int]:
    """The club id of each line of the table.

    registered: club name -> id, every club the base holds for the edition.
    fixtures: club name -> number of matches in the edition.
    table: club names, in the order of the source.
    """
    if len(table) != len(registered):
        raise Refused(f"{len(table)} clubs in the table, {len(registered)} in the base")
    unknown = [name for name in table if name not in registered]
    if unknown:
        raise Refused(f"unknown clubs: {', '.join(unknown)}")
    return {name: registered[name] for name in table}
