import json,sys,re
sys.path.insert(0,'/home/claude/rgen')
import swap as S
P='/home/claude/canvas/project/'
spec={'Chat-Dark':('Chat-Light','Sink — Chat, light, check board'),
      'Components-Dark':('Components-Light','Sink — Components, light: Basics, check board'),
      'Settings-Dark':('Settings-Light','Sink — Settings window, light, check board')}
for src,(dst,title) in spec.items():
    S.missing.clear()
    d=json.load(open(src+'.json'))
    h=S.swap(d['html']); css=''.join('<style>'+S.swap_css(c)+'</style>' for c in d['styles'])
    if src=='Components-Dark':
        for a,b in [('Components — dark','Components — light'),
                    ('Surface ladder · things on a place use a lighter step','Surface ladder · things on a place use a higher step'),
                    ('a warning is the amber triangle on a box one step lighter, never a brown box','a warning is the amber triangle on a box one step up, never a brown box')]:
            assert h.count(a)==1,(a,h.count(a)); h=h.replace(a,b)
    orig=open(P+src+'.dc.html').read()
    props=re.search(r"data-props='([^']*)'",orig).group(1)
    out='''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>TITLE</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&amp;family=JetBrains+Mono:wght@400;500;600&amp;display=swap">
<style>body{margin:0}</style>CSS
</helmet>
BODY
</x-dc>
<script type="text/x-dc" data-dc-script data-props='PROPS'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
'''.replace('TITLE',title).replace('PROPS',props).replace('CSS',css).replace('BODY',h)
    assert '{{' not in h
    open('out/'+dst+'.dc.html','w').write(out)
    left=sorted(set(S.norm(x) for x in re.findall(S.CRE,h+css)))
    print(dst,len(out),props,'missing',S.missing)
    print(' colors:',left)
