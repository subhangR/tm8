import os,re,sys,shutil,hashlib
root,backup,apply=sys.argv[1],sys.argv[2],sys.argv[3]=='apply'
fixed=same=diff=0
for d in sorted(os.listdir(root)):
    p=os.path.join(root,d,'SKILL.md')
    if not os.path.isfile(p) or os.path.islink(p): continue
    t=open(p).read()
    if not t.startswith('---\n'): continue
    e1=t.find('\n---\n',4)
    first=t[:e1+5]; rest=t[e1+5:]
    m=re.match(r'(\s*)(---\n.*?\n---\n)',rest,re.S)
    if not m or not re.match(r'---\n(name|description):',m.group(2)): continue
    second=m.group(2)
    if second==first:
        same+=1; tag='IDENTICAL'
        if apply:
            os.makedirs(os.path.join(backup,d),exist_ok=True); shutil.copy2(p,os.path.join(backup,d,'SKILL.md'))
            new=first+rest[m.end():].lstrip('\n')
            new=first+'\n'+rest[m.end():].lstrip('\n')
            open(p,'w').write(new); fixed+=1
    else:
        diff+=1; tag='DIFFERENT (left alone)'
    print(d,tag)
print(f'identical={same} different={diff} fixed={fixed}')
