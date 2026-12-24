#!/bin/bash
# mk.sh name file 'old' 'new' [file old new ...] : writes plants/name.patch from exact one-place replacements, leaves the tree clean
name=$1; shift
python3 - "$@" <<'PY' || { git checkout -q web; exit 1; }
import sys
a=sys.argv[1:]
for i in range(0,len(a),3):
    f,old,new=a[i:i+3]; s=open(f).read()
    if s.count(old)!=1: sys.exit(f"{f}: {s.count(old)} places for {old!r}")
    open(f,'w').write(s.replace(old,new))
PY
git diff web > plants/$name.patch; git checkout -q web; grep -c '^[+-][^+-]' plants/$name.patch
