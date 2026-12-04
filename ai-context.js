export function buildCoachContext(data,options,calculate){
  const {scope='term',termId,subjectId,hours=8,focus='',includeNotes=false}=options;
  const all=data.terms || [],selected=scope==='all'?all:all.filter(t=>t.id===termId);
  const terms=selected.map(t=>({label:t.regTermKey || t.name,subjects:t.subjects.filter(s=>scope!=='subject' || s.id===subjectId).map(s=>{
    const result=calculate(s);
    return {id:String(s.id),code:s.regCode || s.name.match(/^\d{6,12}/)?.[0] || '',name:s.name,credits:s.credits,
      grade:result.finalized || s.quickMode?result.letter:'-',score:result.score,finalized:result.finalized,
      categories:(s.categories || []).map(c=>({name:c.name,type:c.type,items:c.items.map(i=>({name:i.name,score:i.score===''?null:i.score,maxScore:i.maxScore,weight:i.weight,locked:i.locked,deadline:i.deadline || null}))})),
      ...(includeNotes && s.note?{providedContent:s.note.slice(0,2000)}:{})};
  })})).filter(t=>t.subjects.length);
  const courseCount=terms.reduce((n,t)=>n+t.subjects.length,0);
  if(!courseCount)throw new Error('เพิ่มหรือนำเข้ารายวิชาก่อนใช้ Gemini');
  if(courseCount>80)throw new Error('เลือกวิเคราะห์ทีละเทอมหรือไม่เกิน 80 วิชา');
  return {scope,terms,historicalSummary:all.map(t=>({label:t.regTermKey || t.name,subjects:t.subjects.filter(s=>calculate(s).finalized).map(s=>({name:s.name,credits:s.credits,grade:calculate(s).letter}))})),
    gpaTarget:data.gpaTarget,studyHoursPerWeek:Number(hours),focus:String(focus).trim().slice(0,2000),today:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Bangkok'})};
}
