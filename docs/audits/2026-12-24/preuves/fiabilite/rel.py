# How many minutes before a player's figure can be believed? Two seasons, five leagues, per match.
import json,glob,sys,pickle
import numpy as np
from collections import defaultdict
K=["goals","assists","npxg","xa","shots","shotsOnTarget","touchesBox","chancesCreated","passesFinalThird","dribbles","touches","duelsWon","tackles","interceptions","recoveries","clearances","fouls","wasFouled","aerialsWon","accurateCrosses","xg","xgot"]
R={"pass":("passesAccurate","passesAttempted"),"duel":("duelsWon",None),"aerial":("aerialsWon","aerialDuels"),"dribble":("dribbles","dribblesAttempted")}
def group(i):
    if i is None: return None
    i=int(i); return "G" if i==11 else "D" if 30<=i<=59 else "M" if 60<=i<=99 or 0<i<11 and False else "A" if i>=100 else None
def load(y):
    P=defaultdict(list)
    for f in glob.glob(f"ap/{y}-*.json"):
        D=json.load(open(f))["data"]
        for a in D["appearances"]:
            if (a.get("minutes") or 0)>0 and a.get("statsReliable",True): P[a["playerId"]].append(a)
    return P
if __name__=="__main__":
    P=load("old"); from collections import Counter
    print(len(P),Counter(a.get("positionId") for v in P.values() for a in v).most_common(60))
