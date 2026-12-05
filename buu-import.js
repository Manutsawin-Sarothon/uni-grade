export const REG_GRADES = ['A','B+','B','C+','C','D+','D','F','W','S','U','I','P','NP','AU','IP','V','T'];
const leadingCode = /^(\d{6,12})(?=$|[\s·:–—-])(?:\s*[·:–—-])?\s*/;
const comparable = value => String(value || '').trim().replace(leadingCode, '').toLowerCase();
const courseCode = subject => String(subject.regCode || '') || String(subject.name || '').trim().match(leadingCode)?.[1] || '';

export function mergeBuuTerms(data, terms, { accountKey, updateExisting = false, nextId } = {}) {
  const result = JSON.parse(JSON.stringify(data));
  let added = 0, updated = 0, skipped = 0;
  for (const source of terms) {
    if (!/^\d+\/\d{4}$/.test(source.key) || !Array.isArray(source.subjects)) throw new Error('ข้อมูลเทอมไม่ถูกต้อง');
    let target = result.terms.find(t => t.regTermKey === source.key && t.regAccountKey === accountKey);
    if (!target) target = result.terms.find(t => !t.regTermKey && [source.name, `เทอม ${source.key}`, source.key].includes(t.name));
    if (!target) { target = { id: nextId(), name: source.name, subjects: [] }; result.terms.push(target); }
    target.regTermKey = source.key; target.regAccountKey = accountKey;
    const nameCounts = new Map();
    for (const item of source.subjects) {
      const name = comparable(item?.name);
      nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    }
    for (const item of source.subjects) {
      if (!/^\d{6,12}$/.test(item.code) || !item.name || !Number.isFinite(item.credits) || item.credits < 0 || item.credits > 20 || item.grade !== null && !REG_GRADES.includes(item.grade)) throw new Error('ข้อมูลรายวิชาไม่ถูกต้อง');
      const name = comparable(item.name);
      const sameCode = target.subjects.find(subject => courseCode(subject) === item.code);
      // A title can only attach a code when the match is unambiguous in both lists.
      const uncoded = !sameCode && nameCounts.get(name) === 1
        ? target.subjects.filter(subject => !courseCode(subject) && comparable(subject.name) === name)
        : [];
      const existing = sameCode || (uncoded.length === 1 ? uncoded[0] : null);
      if (existing) {
        // Matching by name attaches a stable identifier without discarding coursework.
        existing.regCode = item.code;
        if (updateExisting) {
          existing.regStatus = item.status;
          existing.credits = item.credits;
          if (item.grade) { existing.quickMode = true; existing.quickGrade = item.grade; }
          updated++;
        } else skipped++;
        continue;
      }
      target.subjects.push({ id: nextId(), name: `${item.code} · ${item.name}`, credits: item.credits, regCode: item.code, regStatus: item.status,
        quickMode: !!item.grade, quickGrade: item.grade, note: 'นำเข้าจาก BUU REG',
        categories: ['assignment','midterm','final'].map((type,i) => ({ id: nextId(), type, name: ['คะแนนเก็บ','สอบกลางภาค','สอบปลายภาค'][i], items: [] })) });
      added++;
    }
    if (target.subjects.length > 500) throw new Error('รายวิชาเกิน 500 วิชาต่อเทอม');
  }
  if (result.terms.length > 50) throw new Error('จำนวนเทอมเกิน 50 เทอม');
  return { data: result, added, updated, skipped };
}
