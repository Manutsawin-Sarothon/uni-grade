export const SHARE_ID = /^[a-f0-9]{36}$/;
export const SHARE_COLLECTION = 'unigradeSharedResults';
export const SHARE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const shareGrades = new Set(['A','B+','B','C+','C','D+','D','F','W','S','U','I','P','NP','AU','IP','V','T']);
const asText = (value, max, fallback) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) || fallback : fallback;
const asNumber = (value, max) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : null;

export function normalizeGradeReport(raw) {
  if (!raw || !Array.isArray(raw.s) || raw.s.length < 1 || raw.s.length > 500) return null;
  const h = raw.h === true;
  const gpa = asNumber(raw.g?.gpa, 4);
  return {
    t: asText(raw.t, 80, 'ผลการเรียนที่แชร์'),
    h,
    g: h || gpa === null ? null : {gpa, credits: asNumber(raw.g?.credits, 10000) ?? 0},
    s: raw.s.map(course => ({
      n: asText(course?.n, 120, 'ไม่ระบุชื่อ'),
      c: asNumber(course?.c, 20) ?? 0,
      gr: !h && shareGrades.has(course?.gr) ? course.gr : null,
      estimated: !h && shareGrades.has(course?.gr) && course?.estimated === true
    }))
  };
}

export function createGradeShareId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, '0')).join('');
}
