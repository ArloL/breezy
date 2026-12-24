#!/bin/bash
# info.sh name [lines] : a file's kinds of case with seconds over the three browsers, and what its commits changed in web/
n=$1; p=scenarios/platform/$n.test.ts; [ $n = native.e2e ] && p=scenarios/native.e2e.ts
node -e '
const l=require("fs").readFileSync("build/pp/'${2:-base}'/'$n'.log","utf8").split("\n"),k=new Map();
for(let i=0;i<l.length;i++){const m=/^ *(not ok|ok) \d+ - (.*)$/.exec(l[i]);if(!m||/type: .suite./.test(l.slice(i,i+4).join(""))||/# SKIP/.test(m[2]))continue;
const d=/duration_ms: ([\d.]+)/.exec(l.slice(i,i+4).join("\n")),name=m[2].replace(/,? in (chromium|firefox|webkit)/i,"");const e=k.get(name)??[0,0,0];e[0]++;e[1]+=d?+d[1]/1000:0;if(m[1]!=="ok")e[2]++;k.set(name,e);}
for(const[n,e]of k)console.log(`${e[0]}x ${e[1].toFixed(0)}s${e[2]?" RED"+e[2]:""}  ${n.slice(0,170)}`)'
for c in $(git log --reverse --format=%h -- $p); do d=$(git show $c --format= -- web ':!web/test' | grep '^[+-]' | grep -v '^[+-] *//\|^[+-] *\*\|^[+-] */\*\*' | cut -c1-${W:-210} | head -${L:-14}); [ -n "$d" ] && { echo "== $(git show -s --format='%h %s' $c | cut -c1-120)"; echo "$d"; }; done
