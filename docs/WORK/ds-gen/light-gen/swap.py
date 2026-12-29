import json,re,sys
T=json.load(open('/home/claude/ds/project/tokens.json'))
tok={t['name']:t['value'] for t in T['color']['tokens']}
def res(v,th):
    while v.startswith('{'): v=tok[v[1:-1]][th]
    return v
def norm(c):
    c=c.strip()
    m=re.match(r'#([0-9A-Fa-f]{6})$',c)
    if m: return '#'+m.group(1).upper()
    m=re.match(r'#([0-9A-Fa-f]{3})$',c)
    if m: return '#'+''.join(x*2 for x in m.group(1)).upper()
    m=re.match(r'rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$',c)
    if m:
        r,g,b=[int(round(float(x))) for x in m.groups()[:3]]; a=m.group(4)
        if a is None or float(a)==1: return '#%02X%02X%02X'%(r,g,b)
        return 'rgba(%d,%d,%d,%s)'%(r,g,b,('%g'%float(a)))
    return c
BG={};FG={}
for n,v in tok.items():
    d=norm(res(v['dark'],'dark')); l=res(v['light'],'light')
    BG.setdefault(d,l)
# explicit role choices for shared dark values
BG['#0A0A0A']=tok['surface-0']['light']; FG['#0A0A0A']=tok['on-harness']['light']
BG['#141414']=tok['surface-1']['light']; FG['#141414']=tok['on-accent']['light']
BG['#EDEDED']=tok['text-1']['light']; BG['#CACACA']=tok['text-2']['light']; BG['#9A9A9A']=tok['text-3']['light']; BG['#666666']=tok['text-4']['light']
BG['#FFFFFF']='#FFFFFF'; BG['#2C2C2C']=tok['surface-4']['light']; BG['#222222']=tok['surface-3']['light']
KEEP={'#FF5F57','#FEBC2E','#28C840'}  # macOS window buttons: not tokens
EXTRA=json.load(open('extra.json')) if __import__('os').path.exists('extra.json') else {}
BG.update(EXTRA)
missing=set()
CRE=r'#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b|rgba?\([^)]*\)'
def mp(c,fg):
    n=norm(c)
    if n in KEEP: return c
    if n.startswith('rgba(') and n not in BG and n not in FG:
        # rgba with token base?  try mapping the solid colour
        pass
    if fg and n in FG: return FG[n]
    if n in BG: return BG[n]
    missing.add(n); return c
def sub_style(st):
    out=[]
    for decl in st.split(';'):
        if ':' not in decl: out.append(decl); continue
        p,v=decl.split(':',1); fg=p.strip().lower() in ('color','stroke','fill','caret-color','-webkit-text-fill-color')
        out.append(p+':'+re.sub(CRE,lambda m:mp(m.group(0),fg),v))
    return ';'.join(out)
def swap(h):
    h=re.sub(r'style="([^"]*)"',lambda m:'style="'+sub_style(m.group(1))+'"',h)
    h=re.sub(r'\b(stroke|fill|color|stop-color)="([^"]*)"',lambda m:m.group(1)+'="'+re.sub(CRE,lambda k:mp(k.group(0),True),m.group(2))+'"',h)
    # text nodes and anything left (labels)
    parts=re.split(r'(<[^>]*>)',h)
    for i in range(0,len(parts),2): parts[i]=re.sub(CRE,lambda m:mp(m.group(0),False),parts[i])
    return ''.join(parts)
def swap_css(css):
    return re.sub(r'\{([^}]*)\}',lambda m:'{'+sub_style(m.group(1))+'}',css)
