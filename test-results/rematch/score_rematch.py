import json,glob,os,math,sys
from collections import Counter
exec(open('judge.py').read().split("SITES=")[0])   # builds J (exceptions)
d=json.load(open('ai-test-results.json'))
llm={r['i']+1:r for r in d['results'] if r['mode']=='llm'}
SITES=['flipkart','myntra','meesho']
def load(folder):
    S={}
    for f in glob.glob(folder+'/*.json'):
        S[int(os.path.basename(f)[:2])]={e['site']:e.get('match_id') for e in json.load(open(f))['sites']}
    return S
# Sonnet verdicts where its pick differs from Haiku's (judged by hand, same standards)
OVR={(2,'meesho'):'ok',(9,'meesho'):'ok',(15,'flipkart'):'wrong',(15,'myntra'):'ok',(21,'meesho'):'ok',(22,'meesho'):'ok',
     (25,'flipkart'):'ok',(25,'myntra'):'ok',(32,'flipkart'):'ok',(34,'myntra'):'ok',(34,'meesho'):'missed',(37,'meesho'):'missed',
     (44,'myntra'):'ok',(45,'myntra'):'ok',(46,'flipkart'):'wrong',(50,'flipkart'):'ok'}
S=load(os.path.join(os.path.dirname(__file__),'out-sonnet'))
V={'L':{},'A':{},'R':{},'S':{}}
for n in range(1,51):
    for s in SITES:
        j=J.get((n,s),{})
        for m in 'LAR': V[m][(n,s)]=j.get(m) or 'ok'
        same = S[n].get(s)==llm[n]['sites'][s].get('id')
        V['S'][(n,s)] = V['L'][(n,s)] if same else OVR[(n,s)]
def wilson(k,n,z=1.96):
    p=k/n; den=1+z*z/n; c=p+z*z/(2*n); h=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)); return (c-h)/den*100,(c+h)/den*100
def mcn(a,b):
    ab=sum(1 for k in V[a] if V[a][k]=='ok' and V[b][k]!='ok'); ba=sum(1 for k in V[a] if V[b][k]=='ok' and V[a][k]!='ok')
    n=ab+ba; p=min(1,2*sum(math.comb(n,i) for i in range(0,min(ab,ba)+1))/2**n) if n else 1
    return ab,ba,round(p,3)
for m,name in [('R','rules'),('L','Haiku single'),('S','Sonnet single'),('A','Sonnet agent')]:
    c=Counter(V[m].values()); k=c['ok']
    print(f"{name:14} {k}/150 = {k/1.5:.1f}%  CI {wilson(k,150)[0]:.1f}-{wilson(k,150)[1]:.1f}  {dict(c)}")
for a,b in [('S','L'),('A','S'),('A','L'),('S','R')]:
    print('mcnemar',a,'vs',b,mcn(a,b))
same=sum(1 for n in range(1,51) for s in SITES if S[n].get(s)==llm[n]['sites'][s].get('id'))
print('Sonnet same pick as Haiku:',same,'/150')
if len(sys.argv)>1:
    H=load(os.path.join(os.path.dirname(__file__),'out-haiku'))
    ok=[(n,s) for n in H for s in SITES if H[n].get(s)==llm[n]['sites'][s].get('id')]
    tot=len(H)*3
    print('Haiku control same pick as original Haiku:',len(ok),'/',tot)
    fnf=sum(1 for n in H for s in SITES if (H[n].get(s) is None)==(llm[n]['sites'][s].get('id') is None))
    print('  same found/not-found:',fnf,'/',tot)
    print('  differs:',[(n,s,llm[n]['sites'][s].get('id'),H[n].get(s)) for n in sorted(H) for s in SITES if H[n].get(s)!=llm[n]['sites'][s].get('id')])
