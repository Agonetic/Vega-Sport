# Would bolder percentages have been better? p**k, scaled back to 1. k is fitted on one season and judged on the other.
import json,math,random
d=json.load(open("dashboard/frontend/public/data/forecast-record.json"))
M=[(m[1],m[2],0 if m[5]>m[6] else 1 if m[5]==m[6] else 2,[p/1000 for p in m[7:10]]) for m in d["matches"]]
A=[m for m in M if m[0]<"2026-07-15"];B=[m for m in M if m[0]>="2026-07-15"]
def bold(p,k):
    q=[max(.001,x)**k for x in p];s=sum(q);return [x/s for x in q]
def ll(L,k): return sum(-math.log(max(.001,bold(m[3],k)[m[2]])) for m in L)/len(L)
def brier(L,k): return sum(sum((x-(i==m[2]))**2 for i,x in enumerate(bold(m[3],k))) for m in L)/len(L)
G=[.8+.01*i for i in range(121)]
fit=lambda L:min(G,key=lambda k:ll(L,k))
print("n",len(A),len(B))
for n,tr,te in(("25/26 -> 26/27",A,B),("26/27 -> 25/26",B,A)):
    k=fit(tr);print(n,"k",round(k,2),"loss",round(ll(te,1),4),"->",round(ll(te,k),4),"brier",round(brier(te,1),4),"->",round(brier(te,k),4))
k=fit(M);print("all k",round(k,2),round(ll(M,1),4),round(ll(M,k),4))
random.seed(3);ks=sorted(fit(random.choices(M,k=len(M))) for _ in range(120));print("95% k",round(ks[3],2),round(ks[116],2))
# paired gain on the unseen season, both ways, bootstrap
ka,kb=fit(A),fit(B);g=[-math.log(max(.001,m[3][m[2]]))+math.log(max(.001,bold(m[3],kb if m[0]<"2026-07-15" else ka)[m[2]])) for m in M]
bs=sorted(sum(random.choices(g,k=len(g)))/len(g) for _ in range(1000));print("gain unseen",round(sum(g)/len(g),5),"95%",round(bs[25],5),round(bs[975],5))
for lo,hi in((.6,.7),(.7,.8)):
  for kk in(1,k):
    r=[(q,i==m[2]) for m in M for i,q in enumerate(bold(m[3],kk)) if lo<=q<hi];print(lo,"k",round(kk,2),len(r),round(sum(x[0] for x in r)/len(r),3),round(sum(x[1] for x in r)/len(r),3))
for li,l in enumerate(d["leagues"]): 
    L=[m for m in M if m[1]==li];print(l,len(L),"k",round(fit(L),2))
