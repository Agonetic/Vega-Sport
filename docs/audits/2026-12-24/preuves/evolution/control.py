# Positive control: a lasting shift injected in half of the clubs' real sequences (2025/2026). Would the measure see it? And the test's power.
import re,numpy as np
src=open("persist.py").read(); head=src[:src.index("c=np.array([d[0]")]
def run(shift,share,seed):
    code=head.replace("rng=np.random.default_rng(3)",f"rng=np.random.default_rng({seed})").replace('print(lid,len(ms),len(rows),n)','SH={i:(rng.integers(6,20),rng.choice([-1,1])*SHIFT) for i in range(n) if rng.random()<SHARE}').replace("for t in range(12,27,2):","for t in (14,20):").replace("range(400)","range(200)")
    code=code.replace("v=np.array([d-h*w+s[o] for d,o,w in q[:t]]); f=np.mean([d-hf*w+full[o] for d,o,w in q[t:t+8]])","g=lambda j:(SH[c][1] if c in SH and j>=SH[c][0] else 0); v=np.array([d-h*w+s[o]+g(j) for j,(d,o,w) in enumerate(q[:t])]); f=np.mean([d-hf*w+full[o]+g(j+t) for j,(d,o,w) in enumerate(q[t:t+8])])")
    code=code.replace("D.append((lid+str(c),t,k,","D.append((lid+str(c),t,(c in SH and 4<=SH[c][0]<=t-4),")
    ns={"SHIFT":shift,"SHARE":share}; exec(code,ns); D=ns["D"]; X=np.array([[float(z) for z in d[1:]] for d in D]); avg,aft,f,p,inj=X[:,4],X[:,3],X[:,5],X[:,6],X[:,1]>0
    b=np.linalg.lstsq(np.c_[avg,aft-avg],f,rcond=None)[0]; bi=np.linalg.lstsq(np.c_[avg,aft-avg][inj],f[inj],rcond=None)[0] if inj.sum()>10 else [np.nan]*2
    return f"injecté {shift:+.1f} à {share:.0%}: part prolongée {b[1]:.2f} (clubs touchés {bi[1]:.2f}, n={inj.sum()}), détecté p<.05 : {np.mean(p[inj]<.05) if inj.any() else float('nan'):.0%} des touchés, {np.mean(p[~inj]<.05):.0%} des autres"
import sys
print(run(float(sys.argv[1]),float(sys.argv[2]),int(sys.argv[3])))
