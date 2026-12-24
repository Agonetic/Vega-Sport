# Does a style of play go with a better level? Does one style beat another? Three seasons, five leagues.
import json,glob,numpy as np
rng=np.random.default_rng(4)
L=["l_4WFCIZ","l_0ErfuF","l_3FJFUl","l_1Isor4","l_0ALvwF"]
AX=["tilt","poss","direct","crosses","press","setshare","quality","acc","aerialVol","counter"]
def side(m,s,o):
    q={x["key"]:(x[s],x[o]) for x in m["stats"]}; g=lambda k,i=0:(q.get(k) or (None,None))[i]
    def sh(a,b): return None if a is None or b is None or a+b==0 else a/(a+b)
    try:
        return dict(poss=g("BallPossesion"),tilt=100*sh(g("opposition_half_passes"),g("opposition_half_passes",1)),direct=100*g("long_balls_accurate")/g("accurate_passes"),crosses=g("accurate_crosses"),press=g("passes",1)/max(1,g("matchstats.headers.tackles")+g("interceptions")+g("fouls")),setshare=100*(g("expected_goals_set_play") or 0)/max(.05,g("expected_goals")),quality=g("expected_goals")/max(1,g("total_shots")),acc=100*g("accurate_passes")/g("passes"),aerialVol=g("aerials_won")+g("aerials_won",1),tempo=g("passes")/max(1,g("BallPossesion")))
    except TypeError: return None
rowsX=[];lev=[];res=[]
for y in("old","old24","old23"):
    for l in L:
        ms={}
        for f in glob.glob(f"../m19/{y}/{l}-p*.json"):
            for m in json.load(open(f)).get("data",{}).get("matches",[]): ms[m["id"]]=m
        ms=[m for m in ms.values() if m["status"]=="finished"]; ids=sorted({m[s]["id"] for m in ms for s in("home","away")}); ix={t:i for i,t in enumerate(ids)}; n=len(ids)
        A=np.zeros((len(ms),n+1));d=np.zeros(len(ms));S=[[] for _ in ids]
        for i,m in enumerate(ms):
            x=next((q["home"],q["away"]) for q in m["stats"] if q["key"]=="expected_goals"); h,a=ix[m["home"]["id"]],ix[m["away"]["id"]]; A[i,h]=1;A[i,a]=-1;A[i,n]=1;d[i]=x[0]-x[1]
            for t,s,o in((h,"home","away"),(a,"away","home")):
                v=side(m,s,o)
                if v: S[t].append(list(v.values())); keys=list(v)
        R=np.eye(n+1)*3;R[n,n]=0;b=np.linalg.solve(A.T@A+R,A.T@d);lv=b[:n]-b[:n].mean();P=np.array([np.mean(s,0) for s in S]);Z=(P-P.mean(0))/P.std(0)
        rowsX.append(Z);lev.append(lv/ lv.std())
        for i,m in enumerate(ms): h,a=ix[m["home"]["id"]],ix[m["away"]["id"]]; res.append((y+l,Z[h],Z[a],d[i]-lv[h]+lv[a]-b[n]))
X=np.vstack(rowsX);Y=np.concatenate(lev);print("clubs-saisons",len(X),keys)
for j,k in enumerate(keys): print(f"{k:10} corrélation avec le niveau {np.corrcoef(X[:,j],Y)[0,1]:+.2f}")
B=np.linalg.lstsq(np.c_[X,np.ones(len(X))],Y,rcond=None)[0];print("R² du niveau par le style",round(1-((Y-np.c_[X,np.ones(len(X))]@B)**2).sum()/((Y-Y.mean())**2).sum(),2))
# matchups: antisymmetric products of the two sides' axes, cross-validated by league-season
H=np.array([r[1] for r in res]);W=np.array([r[2] for r in res]);e=np.array([r[3] for r in res]);g=np.array([r[0] for r in res]);k=X.shape[1];F=np.stack([H[:,i]*W[:,j]-H[:,j]*W[:,i] for i in range(k) for j in range(i+1,k)],1);F/=F.std(0)
def cv(F,e,lam):
    sse=0
    for q in np.unique(g):
        t=g!=q;b=np.linalg.solve(F[t].T@F[t]+lam*np.eye(F.shape[1]),F[t].T@e[t]);sse+=((e[~t]-F[~t]@b)**2).sum()
    return 1-sse/(e**2).sum()
for lam in(100,1000,10000): print("oppositions de styles, R² hors échantillon, pénalité",lam,round(cv(F,e,lam),4))
obs=np.array([np.corrcoef(F[:,j],e)[0,1] for j in range(F.shape[1])]);mx=[]
for _ in range(500): p=rng.permutation(e);mx.append(np.abs(F.T@p/len(p)/p.std()).max())
print("plus forte opposition",round(np.abs(obs).max(),3),"hasard (95 %)",round(np.quantile(mx,.95),3),"p",np.mean(np.array(mx)>=np.abs(obs).max()),[(keys[i],keys[j]) for i in range(k) for j in range(i+1,k)][np.abs(obs).argmax()],"écart type résidu",e.std().round(2),len(e))
