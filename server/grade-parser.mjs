import { findCalendarLink, parseCalendar } from './calendar-parser.mjs';
import { load } from 'cheerio';
import { isStudentPage, RegError } from './reg-client.mjs';

const clean = value => String(value).replace(/\s+/g, ' ').trim();
const knownGrades = new Set(['A','B+','B','C+','C','D+','D','F','W','S','U','I','P','NP','AU','IP','V','T','??','?','-','']);

// Only the four-column grade table observed in REG is accepted.
export function parseGrades(html) {
  const $ = load(html);
  if ($('input[type="password"]').length || !/logout\.asp/i.test(html))
    throw new RegError('GRADE_REQUIRES_LOGIN', 'เซสชัน REG หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง', 401);
  const terms = new Map();
  $('table').each((_, table) => {
    const rows = $(table).children('tbody').children('tr').add($(table).children('tr'));
    const cells = row => $(row).children('td, th').map((_, c) => clean($(c).text())).get();
    const heading = rows.toArray().map(cells).find(c => c.length === 1 && /^ภาคการศึกษาที่\s*\d+\s*\/\s*\d{4}$/.test(c[0]));
    if (!heading) return;
    const [, semester, year] = heading[0].match(/(\d+)\s*\/\s*(\d{4})/);
    const key = `${semester}/${year}`;
    let headerSeen = false;
    const subjects = [];
    for (const row of rows.toArray()) {
      const c = cells(row);
      if (c.length === 4 && c[0] === 'รหัสวิชา' && /ชื่อ.*วิชา/.test(c[1]) && c[2] === 'หน่วยกิต' && c[3] === 'เกรด') { headerSeen = true; continue; }
      if (!headerSeen || c.length === 1 || c.every(x => !x)) continue;
      if (c.length !== 4 || !/^\d{6,12}$/.test(c[0]) || !c[1] || !/^\d+(?:\.\d+)?$/.test(c[2]) || Number(c[2]) > 20 || !knownGrades.has(c[3].toUpperCase()))
        throw new RegError('GRADE_ROW_UNRECOGNIZED', 'พบรูปแบบรายวิชาหรือเกรดที่ยังไม่รองรับ จึงหยุดนำเข้าเพื่อป้องกันข้อมูลผิด');
      subjects.push({ code: c[0], name: c[1], credits: Number(c[2]), grade: ['-', '?', '??', ''].includes(c[3]) ? null : c[3].toUpperCase(), status: /\?/.test(c[3]) ? 'hidden' : !c[3] || c[3] === '-' ? 'pending' : 'published' });
    }
    if (!headerSeen || terms.has(key)) throw new RegError('GRADE_STRUCTURE_UNRECOGNIZED', 'โครงสร้างหน้าเกรดเปลี่ยนแปลง กรุณาลองใหม่ภายหลัง');
    if (new Set(subjects.map(s=>s.code)).size !== subjects.length) throw new RegError('GRADE_DUPLICATE', 'พบรหัสวิชาซ้ำในเทอมเดียวกัน ไม่สามารถยืนยันข้อมูลได้');
    terms.set(key, { key, name: `ภาคเรียน ${key}`, semester, year, subjects });
  });
  if (!terms.size) throw new RegError('GRADE_STRUCTURE_UNRECOGNIZED', 'ไม่พบตารางผลการเรียนที่ยืนยันได้จาก REG');
  if (terms.size > 50 || [...terms.values()].some(t=>t.subjects.length>500)) throw new RegError('GRADE_TOO_LARGE', 'ข้อมูลผลการเรียนเกินขนาดที่รองรับ');
  return [...terms.values()];
}

export function findGradeLink(html, pageUrl) {
  const $ = load(html);
  return $('a[href]').toArray().map(a => {
    try { return new URL($(a).attr('href'), pageUrl); } catch { return null; }
  }).find(u => u && u.origin === 'https://reg.buu.ac.th' && u.pathname.toLowerCase() === '/registrar/grade.asp' && !u.searchParams.has('trialgrade') && !u.searchParams.has('gradeacadyear') && !u.searchParams.has('gradesemester'))?.href;
}

export async function endRegSession(client) {
  try {
    if (client.jar.size) await client.request('/registrar/logout.asp');
  } catch {
    // The local cookie jar is cleared even if upstream sign-out is unavailable.
  } finally {
    client.jar.clear();
  }
}

export async function fetchGrades(client, username, password, { calendarOnly = false, retainSession = false, authenticatedPage = null } = {}) {
  try {
    const page = authenticatedPage || (await client.login(username, password)).page;
    if(authenticatedPage && !isStudentPage(page))throw new RegError('REG_SESSION_EXPIRED','เซสชัน REG หมดอายุ กรุณาเข้าสู่ระบบใหม่',401);
    let terms=[];
    if(!calendarOnly){
      const link = findGradeLink(page.html, page.url);
      if (!link) throw new RegError('GRADE_LINK_NOT_FOUND', 'REG ไม่แสดงลิงก์ผลการเรียนสำหรับบัญชีนี้');
      let grades = await client.request(link, { referer: page.url });
      const all = findGradeLink(grades.html, grades.url);
      if (all && all !== grades.url) grades = await client.request(all, { referer: grades.url });
      terms=parseGrades(grades.html);
    }
    let calendar=null,calendarWarning=null;
    try{
      const calendarLink=findCalendarLink(page.html,page.url);
      if(!calendarLink)throw new RegError('CALENDAR_LINK_NOT_FOUND','REG ไม่แสดงลิงก์ปฏิทินการศึกษาสำหรับบัญชีนี้');
      const response=await client.request(calendarLink,{referer:page.url});
      calendar=parseCalendar(response.html,response.url);
    }catch(error){
      if(calendarOnly)throw error;
      calendarWarning=error instanceof RegError ? error.message : 'ดึงปฏิทินไม่สำเร็จ สามารถนำเข้าเกรดได้ตามปกติ';
    }
    return { terms, calendar, calendarWarning };
  } finally {
    // Keep upstream cookies only when the caller will seal the remembered account.
    if (!retainSession) await endRegSession(client);
  }
}
