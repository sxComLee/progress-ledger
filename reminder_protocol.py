"""Model output is an untrusted suggestion. Only the owner can create a rule in the UI."""
from datetime import date
import re

def enum(*values):
    return {'type':'string','enum':list(values)}
def integer(lo,hi):
    return {'type':'integer','minimum':lo,'maximum':hi}
def array(schema,n):
    return {'type':'array','items':schema,'uniqueItems':True,'minItems':1,'maxItems':n}

TIME={'type':'string','pattern':r'^([01][0-9]|2[0-3]):[0-5][0-9]$'}
DAY={'type':'string','format':'date'}
PROPERTIES={
    'mode':enum('notify','repeat'),'kind':enum('plan','due','follow'),
    'freq':enum('once','hourly','daily','weekly','monthly','yearly','dates'),
    'times':array(TIME,12),'start':DAY,'end':DAY,'advance':array(integer(0,525600),10),
    'every':integer(1,999),'untilTime':TIME,'dates':array(DAY,180),
    'days':array(integer(1,7),7),'calendar':enum('solar','lunar'),
    'leap':enum('regular','both','leap'),'short':enum('skip','last'),
    'month':integer(1,12),'day':integer(1,31),'select':enum('date','last','nth'),
    'weekday':integer(1,7),'nth':{'type':'integer','enum':[1,2,3,4,5,-1]},
    'bound':{'type':'boolean'}
}
SCHEMA={'type':'object','properties':PROPERTIES,'required':['mode','kind','freq'],'additionalProperties':False}

def check(v,rule):
    t=rule['type']
    if t=='string' and type(v) is not str:raise ValueError()
    if t=='boolean' and type(v) is not bool:raise ValueError()
    if t=='integer' and (type(v) is not int or not rule.get('minimum',-1)<=v<=rule.get('maximum',525600)):raise ValueError()
    if 'enum' in rule and v not in rule['enum']:raise ValueError()
    if 'pattern' in rule and not re.fullmatch(rule['pattern'],v):raise ValueError()
    if 'format' in rule and (date.fromisoformat(v).isoformat()!=v or not 1901<=int(v[:4])<=2100):raise ValueError()
    if t=='array':
        if type(v) is not list or not 1<=len(v)<=rule['maxItems']:raise ValueError()
        for item in v:check(item,rule['items'])
        if len(v)!=len(set(v)):raise ValueError()

def validate(q):
    if type(q) is not dict or not set(SCHEMA['required'])<=set(q)<=set(PROPERTIES):raise ValueError()
    for k,v in q.items():check(v,PROPERTIES[k])
    if q.get('end','9999')<q.get('start',''):raise ValueError()
    if q['freq']=='hourly' and (len(q.get('times',['']))>1 or q.get('every',1)>24):raise ValueError()
    if q.get('calendar')=='lunar' and (q['freq'] not in ('monthly','yearly') or q.get('day',1)>30):raise ValueError()
    if q.get('bound') and q['freq']!='once':raise ValueError()
    if q['mode']=='repeat' and q['freq']=='once':raise ValueError()
    return q
