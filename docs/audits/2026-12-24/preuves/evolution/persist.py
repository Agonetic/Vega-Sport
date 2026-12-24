# 2025/2026, five leagues: how much of a change of level lasts over the next 8 matches?
import json,glob
import numpy as np
rng=np.random.default_rng(3); D=[]
def solve(rows,n,ix,lam=3.0):
    A=np.zeros((len(rows),n+1));y=np.zeros(len(rows))
    for i,(h,a,d) in enumerate(rows): A[i,h]=1;A[i,a]=-1;A[i,n]=1;y[i]=d
    R=np.eye(n+1)*lam;R[n,n]=0;b=np.linalg.solve(A.T@A+R,A.T@y);return b[:n]-b[:n].mean(),b[n]
def best(M,ks,N):
    c=np.cumsum(M,1);T=c[:,-1:];return ((T-c[:,ks-1])/(N-ks)-c[:,ks-1]/ks)/np.sqrt(1/ks+1/(N-ks))/M.std(1,ddof=1)[:,None]
for lid in ["l_4WFCIZ","l_0ErfuF","l_3FJFUl","l_1Isor4","l_0ALvwF"]:
    ms={}
    for p in glob.glob(f"old/{lid}-p*.json"):
        for m in json.load(open(p)).get("data",{}).get("matches",[]): ms[m["id"]]=m
    ms=sorted(ms.values(),key=lambda m:m["timeUtc"]); ids=sorted({m[s]["id"] for m in ms for s in("home","away")});ix={t:i for i,t in enumerate(ids)};n=len(ids);rows=[]
    for m in ms:
        x=next(((s["home"],s["away"]) for s in m["stats"] if s["key"]=="expected_goals"),None)
        if x and None not in x: rows.append((ix[m["home"]["id"]],ix[m["away"]["id"]],x[0]-x[1]))
    full,hf=solve(rows,n,ix); print(lid,len(ms),len(rows),n)
    for t in range(12,27,2):
        cnt=np.zeros(n,int); past=[]; 
        for r in rows:
            if cnt[r[0]]<t and cnt[r[1]]<t: past.append(r)
            cnt[r[0]]+=1;cnt[r[1]]+=1
        s,h=solve(past,n,ix); seq=[[] for _ in ids]
        for a,b,d in rows: seq[a].append((d,b,1)); seq[b].append((-d,a,-1))
        for c in range(n):
            q=seq[c]; 
            if len(q)<t+8: continue
            v=np.array([d-h*w+s[o] for d,o,w in q[:t]]); f=np.mean([d-hf*w+full[o] for d,o,w in q[t:t+8]])
            ks=np.arange(4,t-3); z=best(v[None],ks,t)[0]; i=np.abs(z).argmax(); k=ks[i]; P=np.array([rng.permutation(v) for _ in range(400)]); p=(np.abs(best(P,ks,t)).max(1)>=abs(z[i])-1e-12).mean()
            D.append((lid+str(c),t,k,v[:k].mean(),v[k:].mean(),v.mean(),f,p))
c=np.array([d[0] for d in D]); X=np.array([[*d[1:]] for d in D],float); a=X[:,3]-X[:,4]; y=X[:,5]-X[:,4]; p=X[:,6]
a=X[:,3]-X[:,4]
names=["t","k","before","after","avg","future","p"]; after=X[:,3];avg=X[:,4];fut=X[:,5];p=X[:,6]
def slope(m,boot=True):
    # control for regression of the whole average towards 0: future = g*avg + l*(after-avg)
    def fit(idx): A=np.c_[avg[idx],(after-avg)[idx]]; return np.linalg.lstsq(A,fut[idx],rcond=None)[0]
    idx=np.where(m)[0]; b=fit(idx); cl=np.unique(c[idx]); by={q:idx[c[idx]==q] for q in cl}; B=[fit(np.concatenate([by[q] for q in rng.choice(cl,len(cl))])) for _ in range(500)]
    return len(idx),len(cl),b.round(2),np.percentile(np.array(B)[:,1],[2.5,97.5]).round(2)
print("tous",slope(p>=0)); print("p<.05",slope(p<.05)); print("p<.10",slope(p<.10)); print(".10-.5",slope((p>=.1)&(p<.5))); print("p>=.5",slope(p>=.5))
big=np.abs(after-X[:,2])>=1; print("écart>=1",slope(big)); print("part p<.05",(p<.05).mean().round(3))
for l in (0,.25,.5,1): print("erreur quadratique, part gardée",l,round(float(np.mean((fut-.9*avg-l*(after-avg))**2)),4), "| p<.1:",round(float(np.mean((fut-.9*avg-l*(after-avg))[p<.1]**2)),4))
