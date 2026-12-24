# Does last season help to believe this season's figures, and at what discount?
import json,numpy as np
from rel import load
from rel2 import table
R=json.load(open("rel.json"));A,B=table(load("old24")),table(load("old"));D=[0,.15,.3,.5,.7,1];tot=np.zeros(len(D));n=0
for k in("goals","assists","xg","xa","shots","chancesCreated","touchesBox","dribbles","tackles","interceptions","duels","passes"):
    e=np.zeros(len(D));raw=0;c=0
    for p,(g,X) in B.items():
        if p not in A or A[p][0]!=g: continue
        mu,t2,s2=R[f"{k}.{g}"];x,E=X[k];y,F=A[p][1][k];h=len(x)//2
        if h<6 or E[h:].sum()<(5 if k not in("duels","passes") else 40) or F.sum()<=0: continue
        out=x[h:].sum()/E[h:].sum();raw+=((x[:h].sum()/max(E[:h].sum(),1e-9)-out)**2)/t2;c+=1
        for i,d in enumerate(D):
            s=x[:h].sum()+d*y.sum();q=E[:h].sum()+d*F.sum();b=mu+(q/(q+s2/t2))*(s/q-mu);e[i]+=(b-out)**2/t2
    print(f"{k:15}{c} erreur, chiffre brut {raw/c:.2f}; part de la saison passée "+" ".join(f"{d}:{v/c:.3f}" for d,v in zip(D,e)));tot+=e/e[0];n+=1
print("moyenne relative"," ".join(f"{d}:{v/n:.3f}" for d,v in zip(D,tot)))
