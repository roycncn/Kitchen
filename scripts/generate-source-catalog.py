"""Generate endpoint facts from cached official references; no credentials or paid API calls.
The docs cache is ignored. See docs/sources.md for acquisition and provenance.
"""
from pathlib import Path
import re,json,urllib.parse,difflib
ROOT=Path(__file__).resolve().parents[1]
CACHE=ROOT/'artifacts/provider-docs'
DATE='2026-12-09'
def norm(s):return re.sub(r'[^a-z0-9]','',s.lower().replace(' api',''))
metadata=json.loads((CACHE/'fmp-tools.json').read_text())
meta=[]
for tool in metadata:
 optional={}
 for key,typ in re.findall(r'^  (\w+)\?: ([^;]+);',tool['description'],re.M):
  key={'from_date':'from','to_date':'to'}.get(key,key)
  optional[key]='integer' if typ=='number' else 'boolean' if typ=='boolean' else 'array' if typ.startswith('Array') else 'string'
 for match in re.finditer(r'^- ([\w-]+)(?: \(([^)]+)\))?: (.+)$',tool['description'],re.M):
  required=[x.strip().rstrip('*') for x in (match[2]or'').split(',') if '*'in x]
  meta.append({'alias':match[1],'title':match[3],'required':required,'optional':optional})
entries=[];seen={};category='Other';title=''
for raw in (CACHE/'fmp-lines.txt').read_text().splitlines():
 line=re.sub(r'^L\d+: ?','',raw)
 if line.startswith('## '):category=line[3:].strip()
 match=re.match(r'^【\d+†([^】]+)】$',line)
 if match and not match[1].startswith('Image:'):title=match[1]
 if not line.startswith('https://financialmodelingprep.com/stable/'):continue
 url=urllib.parse.urlsplit(line);path=url.path;endpoint=path.removeprefix('/stable/')
 if path in seen:
  old=seen[path]
  if category not in old['categories']:old['categories'].append(category)
  continue
 sample=dict(urllib.parse.parse_qsl(url.query))
 best=max(meta or [{'title':'','required':[],'optional':{}}],key=lambda m:difflib.SequenceMatcher(None,norm(m['title']),norm(title)).ratio())
 score=difflib.SequenceMatcher(None,norm(best['title']),norm(title)).ratio()
 matched=score>=.78
 optional=best['optional'] if matched else {}
 names=list(dict.fromkeys([*sample,*optional]))
 # Real API-native field names only. Retain undocumented optional additions in raw parameters.
 params=[]
 for key in names:
  typ=optional.get(key,'integer' if key in ['year','quarter','page','limit','part','periodLength'] else 'string')
  if key in ['symbols']:typ='array'
  example=sample.get(key)
  if example is not None:
   if typ=='integer':
    try:example=int(example)
    except:typ='string'
   elif typ=='array':example=example.split(',')
   elif typ=='boolean':example=example.lower()=='true'
   sample[key]=example
  required=key in sample and key not in ['page','limit','from','to']
  if key in ['symbol','symbols','cik','query','cusip','isin','expertUID','firmName','senateID'] and key in sample:required=True
  p={'name':key,'location':'query','type':typ,'required':required}
  if example is not None:p['example']=example
  if key in ['from','to','date']:p['format']='date'
  params.append(p)
 ident='fmp-'+endpoint.replace('/','-')
 mode='download' if '-bulk' in endpoint or endpoint.endswith('-xlsx') else 'batch' if 'batch' in endpoint else 'request'
 entry={'id':ident,'provider':'fmp','name':title.removesuffix(' API'),'category':category,'categories':[category],'method':'GET','url':'https://financialmodelingprep.com'+path,'mode':mode,'parameters':params,'sample':sample,'docs':'https://site.financialmodelingprep.com/developer/docs','response':'auto' if mode=='download' else 'json','additionalParameters':True,'snapshotDate':DATE,'notes':['API parameter examples from official endpoint index; optional parameter hints from the connected FMP catalog. Additional documented parameters can be supplied explicitly.']}
 if 'page' in sample:entry['pagination']={'cursor':'page','size':'limit','kind':'page','defaultSize':100}
 entries.append(entry);seen[path]=entry
assert len(seen)==243, f'Unexpected FMP coverage: {len(seen)}'

def parse_params(text):
 result=[]
 for section in re.finditer(r'^## (Path parameters|Query parameters|Request body)\n(.*?)(?=^## |\Z)',text,re.S|re.M):
  location={'Path parameters':'path','Query parameters':'query','Request body':'body'}[section[1]]
  for match in re.finditer(r'^- ([\w-]+): ([^\n]+)\n(.*?)(?=^- |\Z)',section[2],re.M|re.S):
   name,header,details=match.groups()
   if name in ['token','Authorization']:continue
   typ='array' if 'array' in header else 'object' if 'object' in header else 'integer' if 'integer' in header else 'number' if 'number' in header else 'boolean' if 'boolean' in header else 'string'
   p={'name':name,'location':location,'type':typ,'required':'required' in header}
   ex=re.search(r'^  (?:Example|Default) `([^`]+)`',details,re.M)
   if ex:
    val=ex[1]
    try:val=json.loads(val)
    except:pass
    p['example']=val
   maximum=re.search(r'Maximum (\d+)',header)
   if maximum:p['maximum']=int(maximum[1])
   if 'YYYY-MM-DD' in header:p['format']='date'
   result.append(p)
 return result
sec_pages=0
for file in sorted(CACHE.glob('sec-*.md')):
 if file.name in ['sec-index.md','sec-query.md']:continue
 text=file.read_text();match=re.search(r'(GET|POST)`([^`]+)`',text)
 if not match:continue
 sec_pages+=1;method,url=match.groups();title=text.splitlines()[0].removeprefix('# ').split(' API Reference')[0];slug=file.stem.removeprefix('sec-')
 url=re.sub(r'<([^>]+)>',r'{\1}',url)
 split=urllib.parse.urlsplit(url);params=parse_params(text)
 # Query template placeholders are parameter metadata, not part of the path template.
 for key,value in urllib.parse.parse_qsl(split.query):
  if not any(p['name']==key for p in params):params.append({'name':key,'location':'query','type':'string','required':True})
 url=urllib.parse.urlunsplit((split.scheme,split.netloc,split.path,'',''))
 sample={p['name']:p['example'] for p in params if 'example'in p}
 for p in params:
  if p['type']=='string' and p['name'] in sample and not isinstance(sample[p['name']],str):sample[p['name']]=str(sample[p['name']])
 heading=re.search(r'^Source: [^\n]+\n\n([^\n]+)',text,re.M);category=heading[1] if heading else 'Other'
 response='binary' if slug=='pdf-generator' else 'auto' if slug=='download-api' else 'text' if slug=='extractor' else 'json'
 mode='download' if slug in ['download-api','pdf-generator'] else 'request'
 if slug=='bulk-datasets':params=[];sample={}
 entry={'id':'sec-'+slug,'provider':'sec-api','name':title,'category':category,'method':method,'url':url,'mode':mode,'parameters':params,'sample':sample,'docs':'https://sec-api.io/api-reference/'+slug,'response':response,'additionalParameters':False,'snapshotDate':DATE}
 if any(p['name']=='from' for p in params) and any(p['name']=='size' for p in params):entry['pagination']={'cursor':'from','size':'size','kind':'offset','maxOffset':10000,'defaultSize':int(sample.get('size',50))}
 if slug in ['form-8k-item-4-01','form-8k-item-4-02','form-8k-item-5-02']:entry['notes']=['Uses shared /form-8k endpoint; specify the desired item fields in the Lucene query.']
 if slug=='full-text-search':
  entry['sample']={'query':'NVIDIA','formTypes':['10-Q'],'ciks':['1045810'],'startDate':'2026-01-01','endDate':'2026-12-09','page':'1'}
  entry['pagination']={'cursor':'page','size':'__fixedPageSize','kind':'page','defaultSize':100,'maxOffset':101}
 if slug=='xbrl-to-json':entry['sample']={'accession-no':sample.get('accession-no','0001045810-26-000075')}
 entries.append(entry)
assert sec_pages==50,sec_pages
# Documented variants sharing a reference page.
for suffix,url,parameters,response in [
 ('index','https://api.sec-api.io/datasets/{dataset}.json',[{'name':'dataset','location':'path','type':'string','required':True,'example':'audit-fees'}],'json'),
 ('container','https://api.sec-api.io/datasets/{dataset}/{container}',[{'name':'dataset','location':'path','type':'string','required':True,'example':'audit-fees'},{'name':'container','location':'path','type':'string','required':True,'example':'2026/2026-09.jsonl.gz'}],'binary'),
 ('archive','https://api.sec-api.io/datasets/{dataset}.zip',[{'name':'dataset','location':'path','type':'string','required':True,'example':'audit-fees'}],'binary')]:
 entries.append({'id':'sec-dataset-'+suffix,'provider':'sec-api','name':'Dataset '+suffix,'category':'Filing Search and Retrieval','method':'GET','url':url,'mode':'download' if response=='binary' else 'request','parameters':parameters,'sample':{p['name']:p['example'] for p in parameters},'docs':'https://sec-api.io/api-reference/bulk-datasets','response':response,'additionalParameters':False,'snapshotDate':DATE})
# WebSockets: separate transport, never relabel polling as streaming.
for market in ['us-stocks','forex','crypto']:
 entries.append({'id':'fmp-stream-'+market,'provider':'fmp','name':market+' quote stream','category':'WebSocket','method':'WS','url':{'us-stocks':'wss://websockets.financialmodelingprep.com','forex':'wss://forex.financialmodelingprep.com','crypto':'wss://crypto.financialmodelingprep.com'}[market],'mode':'stream','parameters':[{'name':'symbols','location':'subscription','type':'array','required':True,'example':['nvda'] if market=='us-stocks' else ['eurusd'] if market=='forex' else ['btcusd']}],'sample':{'symbols':['nvda'] if market=='us-stocks' else ['eurusd'] if market=='forex' else ['btcusd']},'docs':'https://site.financialmodelingprep.com/developer/docs/'+{'us-stocks':'websocket-api','forex':'forex-websocket','crypto':'crypto-websocket'}[market],'response':'json','additionalParameters':False,'snapshotDate':DATE,'notes':['Uses the explicitly documented legacy WebSocket host and login/subscribe protocol. The dataset-page /ws/us-stocks example returned an HTTP 301 to a website on 2026-12-09, not a WebSocket upgrade. Access depends on account entitlements.']})
entries.append({'id':'sec-stream-filings','provider':'sec-api','name':'Real-time SEC filing events','category':'WebSocket','method':'WS','url':'wss://stream.sec-api.io','mode':'stream','parameters':[{'name':'ticker','location':'subscription','type':'string','required':False,'example':'NVDA'},{'name':'formTypes','location':'subscription','type':'array','required':False,'example':['10-Q','NT 10-Q']}],'sample':{'ticker':'NVDA','formTypes':['10-Q','NT 10-Q']},'docs':'https://sec-api.io/docs/stream-api','response':'json','additionalParameters':False,'snapshotDate':DATE,'notes':['Receives the provider feed; ticker/formTypes are local filters. No historical completeness is implied by an empty observation window.']})
assert len({e['id'] for e in entries})==len(entries)
out=ROOT/'packages/sources/src/catalog.generated.ts'
out.write_text('// Generated endpoint facts. Do not add credentials. See scripts/generate-source-catalog.py.\nimport type { EndpointDefinition } from "./types.js";\nexport const endpoints: EndpointDefinition[] = '+json.dumps(entries,ensure_ascii=False,indent=2)+';\n')
print('Catalog:',len(entries),'operations;',sum(e['provider']=='fmp' for e in entries),'FMP;',sum(e['provider']=='sec-api' for e in entries),'SEC API')
