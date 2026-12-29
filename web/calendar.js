function calendarFile(){
const items=list().filter(r=>r.date&&r.date>=today()&&['已安排','进行中','待确认'].includes(r.state)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))
if(!items.length)return alert('还没有从今天开始、已填日期且可以执行的安排。')
const enc=new TextEncoder()
function fold(s){let lines=[''],n=0;for(let c of s){let w=enc.encode(c).length;if(n+w>75){lines.push(' ');n=1}lines[lines.length-1]+=c;n+=w}return lines.join('\r\n')}
const quote=s=>s.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,c=>'\\'+c),stamp=new Date().toISOString().replace(/[.]\d+Z/,'Z').replace(/[:-]/g,'')
let raw=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//JinZhanBu//Personal Planner//ZH-CN','CALSCALE:GREGORIAN']
for(let r of items){
let day=r.date.replaceAll('-',''),t=r.time.replaceAll(':','').slice(0,4)
raw.push('BEGIN:VEVENT','UID:'+seed.edition+'-'+r.id+'@jinzhanbu.local','DTSTAMP:'+stamp,t?'DTSTART:'+day+'T'+t+'00':'DTSTART;VALUE=DATE:'+day,'TRANSP:TRANSPARENT','SUMMARY:'+quote(r.sub+' · '+r.title),'END:VEVENT')
}
raw.push('END:VCALENDAR')
download('日程-'+today()+'.ics',raw.map(fold).join('\r\n')+'\r\n','text/calendar')
}
