// Pure wall-clock recurrence for both the local page and the optional mail process.
// All minute arithmetic is on the explicit China Standard Time clock.
const Alarm=(()=>{
    const min=60000,day=86400000
    const fmt=ms=>new Date(ms).toISOString().slice(0,16)
    const clock=(ms=Date.now())=>fmt(ms+8*60*min)
    const stamp=s=>Date.parse(s+(s.length===10?'T00:00':'')+':00Z')
    const move=(s,n)=>fmt(stamp(s)+n*min)
    const dateOf=d=>fmt(d).slice(0,10)
    const iso=s=>typeof s==='string'&&/^(19\d\d|20\d\d|2100)-\d\d-\d\d$/.test(s)&&Number.isFinite(stamp(s))&&dateOf(stamp(s))===s
    const time=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)
    const number=(n,lo,hi)=>Number.isInteger(n)&&n>=lo&&n<=hi
    const array=(xs,f,limit)=>Array.isArray(xs)&&xs.length>0&&xs.length<=limit&&xs.every(f)&&new Set(xs).size===xs.length
    const weekday=d=>new Date(d).getUTCDay()||7
    const mins=s=>Number(s.slice(0,2))*60+Number(s.slice(-2))
    /* Month lengths and leap month numbers derived offline using lunar-javascript v1.8.2.
       Low 4 bits = leap month (0 = none), then 1 bit per month (29 + bit).
       The extra years let boundary calculations step beyond 1900–2100.
MIT License

Copyright (c) 2018 6tail

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
    */
    const codes=[
        44368,93480,29984,59984,91301,25776,43440,87396,22176,46480,95522,29984,111190,45648,
        42160,84661,10960,22192,46738,55952,121127,59680,53840,107733,42336,11104,88916,27968,
        60048,125218,59680,53862,21168,42352,76645,46496,27968,60563,29840,92471,43312,21168,
        42422,43728,22176,111956,47680,46224,108850,43344,86743,21344,43728,88741,23328,55888,
        119971,54432,43352,43376,21856,43862,44368,27936,59988,59984,25760,51571,43440,87463,
        22176,46736,95525,46368,45648,91316,42160,84664,10960,22224,46742,55952,55584,119380,
        53840,107738,42336,11104,23382,27984,60048,125221,59680,53856,42339,42352,85352,13728,
        27984,93333,29840,26928,86708,21168,42416,87458,22176,111959,47680,46224,108853,43344,
        21200,43732,43856,88745,23840,55888,119974,54432,51536,86756,21856,43856,88866,27936,
        59990,29264,25776,51573,51888,21920,44387,46736,95531,46368,45648,107702,42160,19120,
        21941,23248,46752,111906,55584,119383,53840,42320,84693,19296,23376,55971,60560,125224,
        59680,53856,42342,42352,19808,27988,30032,29840,59699,26928,86711,21168,42416,87461,
        22176,46672,95396,46240,108888,43344,21200,43734,43856,23200,47700,55888,54432,117075,
        51552,103655,21856,43856,88869,27936,59984,58532,26800,51576,19120,21936,44390,46752,
        29984,94804,46160,43184,84402,19120,38327,
    ]
    const lunarMonths=[]
    let boundary=Date.UTC(1899,1,10)
    codes.forEach((code,index)=>{
        const leap=code&15
        for(let j=0;j<(leap?13:12);j++){
            const size=29+((code>>>(4+j))&1)
            lunarMonths.push({start:boundary,year:1899+index,month:j+1-(leap&&j>=leap?1:0),size,leap:!!leap&&j===leap})
            boundary+=day*size
        }
    })
    function lunar(d){
        let lo=0,hi=lunarMonths.length
        while(lo<hi){
            const i=(lo+hi)>>1
            if(lunarMonths[i].start<=d)lo=i+1
            else hi=i
        }
        const p=lunarMonths[lo-1]
        if(!p||d>=boundary)throw Error('支持 1900 至 2100 年的日期')
        return {...p,day:Math.floor((d-p.start)/day)+1}
    }
    function period(d,chinese){
        if(!chinese){
            const dt=new Date(d),year=dt.getUTCFullYear(),m=dt.getUTCMonth()
            const start=Date.UTC(year,m,1)
            return {year,month:m+1,start,size:(Date.UTC(year,m+1,1)-start)/day}
        }
        return lunar(d)
    }
    const isCycle=q=>['monthly','yearly'].includes(q.freq)
    function issue(q){
        if(!q||!['notify','repeat'].includes(q.mode)||!['plan','due','follow'].includes(q.kind))return '请选择类型'
        if(!['once','hourly','daily','weekly','monthly','yearly','dates'].includes(q.freq))return '请选择频率'
        if(q.mode==='repeat'&&q.freq==='once')return '重复事项需要周期或多组日期'
        if(!iso(q.start)||q.end&&(!iso(q.end)||q.end<q.start))return '请核对起止日期'
        if(!array(q.times,time,12))return '请填写有效且不重复的时间'
        if(!number(q.every,1,999))return '间隔应为 1 至 999 的整数'
        if(!array(q.advance,x=>number(x,0,525600),10))return '请设置至少一个提醒提前量'
        if(q.freq==='hourly'&&(!time(q.untilTime)||q.untilTime<q.times[0]||q.times.length!==1||q.every>24))return '每小时提醒须在同一天的有效时段内'
        if(q.freq==='weekly'&&!array(q.days,n=>number(n,1,7),7))return '请至少选择一天'
        if(q.freq==='dates'&&!array(q.dates,iso,180))return '请填入有效的日期列表'
        if(q.freq==='dates'&&q.mode==='repeat'&&q.dates.length*q.times.length<2)return '至少选择两期'
        if(isCycle(q)){
            if(!['solar','lunar'].includes(q.calendar)||!['regular','both','leap'].includes(q.leap)||!['skip','last'].includes(q.short))return '请核对历法和短月规则'
            if(q.freq==='yearly'&&!number(q.month,1,12))return '请选择月份'
            if(!['date','last','nth'].includes(q.select))return '请选择每月的日期规则'
            if(q.select==='date'&&!number(q.day,1,q.calendar==='lunar'?30:31))return '日期超出本月可选范围'
            if(q.select==='nth'&&!(number(q.weekday,1,7)&&(q.nth===-1||number(q.nth,1,5))))return '请核对第几个星期几'
        }
        if(q.cursor&&(!iso(q.cursor.slice(0,10))||q.cursor[10]!=='T'||!time(q.cursor.slice(11))))return '当前期次无效'
        return ''
    }
    function* dates(q,lo,hi){
        const begin=stamp(q.start),first=Math.max(begin,lo),stop=Math.min(hi,stamp(q.end||'2100-12-31'))
        if(first>stop)return
        if(q.freq==='once'){if(first===begin)yield begin;return}
        if(q.freq==='dates'){for(const v of [...q.dates].sort()){const d=stamp(v);if(first<=d&&d<=stop)yield d}return}
        if(isCycle(q)){
            const cn=q.calendar==='lunar',initial=period(begin,cn)
            for(let p=period(first,cn);p.start<=stop;p=period(p.start+p.size*day,cn)){
                if(cn&&((q.leap==='regular'&&p.leap)||(q.leap==='leap'&&!p.leap)))continue
                const delta=p.year-initial.year
                if(q.freq==='yearly'?p.month!==q.month||delta%q.every:(12*delta+p.month-initial.month)%q.every)continue
                let n=q.day
                if(q.select==='last')n=p.size
                else if(q.select==='nth'){
                    n=q.nth===-1?p.size-(weekday(p.start+(p.size-1)*day)-q.weekday+7)%7:
                        1+(q.weekday-weekday(p.start)+7)%7+(q.nth-1)*7
                }else if(n>p.size&&q.short==='last')n=p.size
                const d=p.start+(n-1)*day
                if(n<=p.size&&first<=d&&d<=stop)yield d
            }
            return
        }
        const monday=begin-(weekday(begin)-1)*day
        for(let d=first;d<=stop;d+=day){
            if(q.freq==='weekly'&&(Math.floor((d-monday)/day/7)%q.every||!q.days.includes(weekday(d))))continue
            if(q.freq==='daily'&&((d-begin)/day)%q.every)continue
            yield d
        }
    }
    function upcoming(q,from,count=3,through='2100-12-31'){
        const problem=issue(q);if(problem)throw Error(problem)
        const out=[],times=[...q.times].sort()
        if(q.freq==='hourly')for(let i=mins(times[0])+q.every*60;i<=mins(q.untilTime);i+=q.every*60)
            times.push(fmt(i*min).slice(11))
        for(const d of dates(q,stamp(from.slice(0,10)),stamp(through.slice(0,10)))){
            for(const time of times){
                const at=dateOf(d)+'T'+time
                if(at>=from){out.push(at);if(out.length>=count)return out}
            }
        }
        return out
    }
    // Compute triggers, including alerts on a preceding date. Never reuse a past advance as an on-time alert.
    function triggers(q,from,n=3,to='2100-12-31T23:59',preview=false){
        let rows=[]
        for(const lead of q.advance){
            const lo=move(from,lead),hi=move(to,lead)
            const slots=q.mode==='repeat'&&q.cursor&&!preview?[q.cursor]:upcoming(q,q.cursor&&q.cursor>lo?q.cursor:lo,n,hi)
            for(const when of slots){
                const at=move(when,-lead)
                if(at>=from&&at<=to)rows.push({at,when,lead})
            }
        }
        return rows.sort((a,b)=>a.at.localeCompare(b.at)||a.when.localeCompare(b.when)).slice(0,n)
    }
    const kinds={plan:'计划',due:'截止',follow:'跟进'}
    function onDay(q,date){
        if(q.paused)return []
        if(q.mode==='repeat'&&q.cursor)return q.cursor.startsWith(date)?[q.cursor]:[]
        return upcoming(q,date+'T00:00',24,date)
    }
    function digest(model,now){
        const date=now.slice(0,10),sections={计划:[],截止:[],跟进:[],已过期:[]}
        for(const r of model.items){
            const add=(at,k)=>{
                const row=at.slice(0,10),target=row<date?'已过期':k
                if(row<=date)sections[target].push((row<date?row+' · '+k+' ':'')+(at.slice(11)||'全天')+'　'+r.title)
            }
            if(r.date)add(r.date+'T'+r.time,r.wait?'跟进':'计划')
            for(const q of r.alarms){
                if(q.paused)continue
                const slots=onDay(q,date)
                if(q.cursor&&q.cursor.slice(0,10)<date)slots.push(q.cursor)
                if(q.freq==='once'&&q.kind==='due'&&q.start<date)slots.push(q.start+'T'+q.times[0])
                for(const at of slots)add(at,kinds[q.kind])
            }
        }
        const out=[date+'　今日日程（北京时间）']
        for(const [k,a] of Object.entries(sections))if(a.length)out.push(k+'\n'+[...new Set(a)].sort().join('\n'))
        if(out.length===1)out.push('今天没有待处理的安排。')
        if(model.stats?.date===date)out.push('昨日有记录的事项 '+model.stats.recent+' 项　·　待确认 '+model.stats.pending+' 条')
        return out.join('\n\n')
    }
    function mail(model,now,from){
        const out=[],date=now.slice(0,10)
        if(!model.enabled)return out
        if(model.daily&&now>=date+'T'+model.at&&date+'T'+model.at>=model.since)
            out.push({key:'day/'+date,subject:'今日日程 · '+date,body:digest(model,now)})
        if(model.alerts===false)return out
        for(const r of model.items)for(const q of r.alarms){
            if(q.paused)continue
            const lo=[from,model.since,q.enabledAt||''].sort().pop()
            if(lo>now)continue
            const hits=triggers(q,lo,500,now)
            if(!hits.length)continue
            // After sleep, send one catch-up per rule instead of an inbox full of hourly reminders.
            const h=hits.at(-1)
            const key=[r.id,q.id,h.at,h.when].join('/')
            const title=kinds[q.kind]+'提醒 · '+r.title
            out.push({key,subject:title,body:r.title+'\n'+kinds[q.kind]+'时间　'+h.when.replace('T',' ')+'（北京时间）\n提醒时间　'+h.at.replace('T',' ')+(hits.length>1?'\n已合并 '+hits.length+' 次提醒。':'')})
        }
        return out
    }
    return {clock,move,iso,time,lunar,issue,upcoming,triggers,onDay,kinds,digest,mail}
})()
if(typeof module!=='undefined'&&module.exports)module.exports=Alarm
