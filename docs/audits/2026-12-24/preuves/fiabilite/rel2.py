import json,sys,numpy as np
from collections import defaultdict
from rel import load,K
def group(i):
    if i is None: return None
    i=int(i)
    if i in(0,11): return "G"
    if i in(1,51,59) or 30<=i<40: return "D"
    if i==2 or 50<=i<80: return "M"
    if i==3 or 80<=i<120: return "O"
RATE={"duels":("duelsWon",lambda a:(a.get("duelsWon") or 0)+(a.get("duelsLost") or 0)),"passes":("passesAccurate",lambda a:a.get("passesAttempted") or 0),"aerials":("aerialsWon",lambda a:a.get("aerialDuels") or 0),"dribbling":("dribbles",lambda a:a.get("dribblesAttempted") or 0)}
def table(P):
    out={}
    for p,A in P.items():
        g=defaultdict(float)
        for a in A:
            q=group(a.get("positionId"))
            if q: g[q]+=a["minutes"]
        if not g: continue
        G=max(g,key=g.get)
        if G=="G": continue
        A=sorted(A,key=lambda a:a["date"]); t=np.array([a["minutes"]/90 for a in A])
        X={k:(np.array([float(a.get(k) or 0) for a in A]),t) for k in K}
        X["finishing"]=(X["goals"][0]-np.array([float(a.get("xg") or 0) for a in A]),X["shots"][0]) # per shot
        for k,(n,d) in RATE.items(): X[k]=(np.array([float(a.get(n) or 0) for a in A]),np.array([float(d(a)) for a in A]))
        out[p]=(G,X)
    return out
def fit(rows):
    """rows: [(x,e)] per player, e = exposure per match. mean, between variance, noise per unit of exposure."""
    r=[];E=[];s=[];df=[]
    for x,e in rows:
        m=e>0; x,e=x[m],e[m]
        if len(x)<5 or e.sum()<=0: continue
        b=x.sum()/e.sum(); r.append(b);E.append(e.sum());s.append((((x-b*e)**2)/e).sum());df.append(len(x)-1)
    r,E=np.array(r),np.array(E); s2=sum(s)/sum(df); w=E/E.sum(); mu=(w*r).sum()
    # DerSimonian–Laird between variance
    W=E/s2; Q=(W*(r-(W*r).sum()/W.sum())**2).sum(); t2=max(1e-12,(Q-(len(r)-1))/(W.sum()-(W**2).sum()/W.sum())); mu=((r/(t2+s2/E)).sum())/((1/(t2+s2/E)).sum())
    return mu,t2,s2,len(r)
def half(rows,mu,t2,s2,need):
    a=[];b=[];c=[];w=[]
    for x,e in rows:
        n=len(x)//2
        if n<4 or e[:n].sum()<need or e[n:].sum()<need: continue
        E1,E2=e[:n].sum(),e[n:].sum(); r1,r2=x[:n].sum()/E1,x[n:].sum()/E2; q=t2/(t2+s2/E1); a.append(r1);b.append(r2);c.append(mu+q*(r1-mu));w.append(E2)
    a,b,c=map(np.array,(a,b,c)); return len(a),np.corrcoef(a,b)[0,1],((c-b)**2).mean()/((a-b)**2).mean(),((mu-b)**2).mean()/((a-b)**2).mean()
if __name__=="__main__":
    T=table(load("old")); T2=table(load("old24")); res={}
    keys=[*K,"finishing",*RATE]
    for k in keys:
        for G in "DMO":
            rows=[X[k] for g,X in T.values() if g==G]; mu,t2,s2,n=fit(rows); unit=1 if k in("finishing",*RATE) else 90; M0=s2/t2*unit
            need=5 if unit==90 else (10 if k in("finishing","dribbling") else 30); h=half(rows,mu,t2,s2,need)
            # next season
            pr=[]
            for p,(g,X) in T2.items():
                if g==G and p in T and T[p][0]==G:
                    x,e=X[k];y,f=T[p][1][k]
                    if e.sum()>=need*2 and f.sum()>=need*2: r=x.sum()/e.sum();q=t2/(t2+s2/e.sum());pr.append((r,mu+q*(r-mu),y.sum()/f.sum()))
            pr=np.array(pr); ys=(((pr[:,1]-pr[:,2])**2).mean()/((pr[:,0]-pr[:,2])**2).mean(),((mu-pr[:,2])**2).mean()/((pr[:,0]-pr[:,2])**2).mean(),np.corrcoef(pr[:,0],pr[:,2])[0,1]) if len(pr)>20 else (np.nan,)*3
            res[f"{k}.{G}"]=[mu,t2,s2]
            print(f"{k:16}{G} n={n:4} moy {mu:8.3f} écart réel {t2**.5:7.3f} à croire {M0:7.0f} {'min' if unit==90 else 'essais'} | 2e moitié r={h[1]:.2f} err rétréci/brut {h[2]:.2f} (moyenne {h[3]:.2f}) | saison suivante r={ys[2]:.2f} {ys[0]:.2f} ({ys[1]:.2f}) n={len(pr)}")
    json.dump(res,open("rel.json","w"))
