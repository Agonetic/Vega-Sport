
import pickle,json,numpy as np
rng=np.random.default_rng(5); D=[d for y in("old","old24","old23") for d in pickle.load(open(f"persist-{y}.pkl","rb"))]
c=np.array([d[0] for d in D]); X=np.array([d[1:] for d in D],float); t,k,bef,aft,avg,fut,p=X.T
def boot(idx,f,B=2000):
    cl=np.unique(c[idx]); by={q:idx[c[idx]==q] for q in cl}; v=[f(np.concatenate([by[q] for q in rng.choice(cl,len(cl))])) for _ in range(B)]; return np.percentile(np.array(v),[2.5,97.5],axis=0)
fit=lambda i:np.linalg.lstsq(np.c_[avg[i],(aft-avg)[i]],fut[i],rcond=None)[0]
out={}
for n,m in dict(tous=p>=0,p05=p<.05,p10=p<.1,big=np.abs(aft-bef)>=1).items():
    i=np.where(m)[0]; b=fit(i); ci=boot(i,fit,800); print(n,"cas",len(i),"clubs-saisons",len(np.unique(c[i])),"moyenne",b[0].round(2),"part prolongée",b[1].round(3),ci[:,1].round(3)); out[n]=[len(i),len(np.unique(c[i])),float(b[1]),*map(float,ci[:,1])]
for y in("old","old24","old23"):
    i=np.where(np.char.startswith(c,y+"l_"))[0]; print(y,len(i),fit(i).round(3))
for n,m in dict(hausse=aft-bef>=1,chute=aft-bef<=-1,hausse05=(aft>bef)&(p<.05),chute05=(aft<bef)&(p<.05)).items():
    i=np.where(m)[0]; f=lambda i:np.array([bef[i].mean(),aft[i].mean(),fut[i].mean(),avg[i].mean()]); v=f(i); ci=boot(i,f); print(n,len(i),len(np.unique(c[i])),"avant",v[0].round(2),"après",v[1].round(2),"8 suivants",v[2].round(2),ci[:,2].round(2),"moyenne",v[3].round(2)); out[n]=[len(i),len(np.unique(c[i])),*map(float,v),*map(float,ci[:,2])]
for l in(0,.1,.25,.5,1): print("part",l,"erreur",round(float(np.mean((fut-.9*avg-l*(aft-avg))**2)),4))
print("p<.05:",(p<.05).mean().round(3)); json.dump(out,open("persist.json","w"))
