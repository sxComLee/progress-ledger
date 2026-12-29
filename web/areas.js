const direction=a=>data.directions?.find(x=>x.name===a)?.goal||''
const initialGoal=a=>direction(a)||(Object.hasOwn(proposals,a)?proposals[a]:'')
function areaGoal(a){
    return '<div class="areaGoal"><small>'+(direction(a)?'领域目标':'建议目标')+'</small><p>'+esc(initialGoal(a)||'还没有写目标')+'</p>'+btn('direction',direction(a)?'编辑':'确认或修改',a,'text')+'</div>'
}
function editGoal(a){
    pop('领域目标 / '+a,field('goal','希望达成的结果',initialGoal(a),'area',true),savebtn('确认目标'),o=>{
        if(!o.goal.trim())return
        let d=structuredClone(data)
        d.directions=[...(d.directions||[]).filter(v=>v.name!==a),{name:a,goal:o.goal.trim()}];commit(d,'领域目标已保存')
    })
}
function overview(){
    return areas().map(a=>{
        const items=list().filter(r=>r.area===a),subs=uniq(items.map(r=>r.sub))
        return '<details class="atlas"><summary>'+esc(a)+'<small>'+subs.length+' 小类　'+cnt(items,done)+' / '+items.length+' 完成</small></summary>'+areaGoal(a)+subs.map(s=>{
            const rr=items.filter(r=>r.sub===s),n=cnt(rr,r=>active(r)&&r.state!=='收件箱'&&r.block)
            return btn('drill','<strong>'+esc(s)+'</strong> <span>'+esc(rr.length===1?rr[0].goal:rr.length+' 项')+'</span><small>'+esc(n?n+' 项有卡点':rr.length===1?rr[0].state:cnt(rr,done)+' 项完成')+'</small>',rr[0].id,'drill')
        }).join('')+'</details>'
    }).join('')
}
