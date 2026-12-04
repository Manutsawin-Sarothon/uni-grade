import { load } from 'cheerio';
import { RegError } from './reg-client.mjs';
const months = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const clean = s => String(s).replace(/\s+/g,' ').trim();
export function parseThaiCalendarDate(value) {
  const m = clean(value).match(/^(\d{1,2})\s+(\S+)\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*น\.?$/);
  if (!m) throw new RegError('CALENDAR_DATE_UNKNOWN','ไม่รู้จักรูปแบบวันที่ในปฏิทิน REG');
  const year = Number(m[3]) - 543, month = months.indexOf(m[2]) + 1, day = Number(m[1]), hour = Number(m[4]), minute = Number(m[5]);
  const d = new Date(Date.UTC(year,month-1,day));
  if (!month || year < 2000 || year > 2200 || d.getUTCFullYear() !== year || d.getUTCMonth() !== month-1 || d.getUTCDate() !== day || hour > 23 || minute > 59)
    throw new RegError('CALENDAR_DATE_INVALID','วันที่ในปฏิทิน REG ไม่ถูกต้อง');
  return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}T${String(hour).padStart(2,'0')}:${m[5]}:00+07:00`;
}
export function findCalendarLink(html, pageUrl) {
  const $ = load(html);
  return $('a[href]').toArray().map(a=>{try{return new URL($(a).attr('href'),pageUrl);}catch{return null;}})
    .find(u=>u && u.origin === 'https://reg.buu.ac.th' && u.pathname.toLowerCase() === '/registrar/caledarstd.asp')?.href;
}
export function parseCalendar(html, pageUrl) {
  const $ = load(html); $('script,style').remove();
  if (!/logout\.asp/i.test(html)) throw new RegError('CALENDAR_REQUIRES_LOGIN','กรุณาเข้าสู่ REG เพื่อดึงปฏิทินการศึกษา',401);
  const group = clean($('body').text()).match(/ชุดปฏิทิน\s*:\s*(\d+)\s+(.+?)(?=ปีการศึกษา)/);
  let term = null;
  $('tr').each((_,row)=>{
    const c=$(row).children('td,th');
    if(c.length !== 2 || !clean(c.last().text()).startsWith('ปีการศึกษา'))return;
    const visible=c.last().clone();visible.find('a').remove();
    const m=clean(visible.text()).match(/^ปีการศึกษา\s*(\d{4})\s*\/\s*(\d+|ฤดูร้อน)$/);
    if(m)term={year:m[1],semester:m[2] === 'ฤดูร้อน' ? '3' : m[2]};
  });
  if(!group || !term)throw new RegError('CALENDAR_TERM_UNVERIFIED','ยืนยันชุดปฏิทินหรือปีและภาคเรียนจาก REG ไม่ได้');
  const events=[];let found=false;
  $('table').each((_,table)=>{
    const rows=$(table).children('tbody').children('tr').add($(table).children('tr')).toArray();
    const cells=r=>$(r).children('td,th').map((_,c)=>clean($(c).text())).get();
    if(!rows.some(r=>JSON.stringify(cells(r)) === JSON.stringify(['','รายการ','วันเริ่มต้น','วันสุดท้าย'])))return;
    if(found)throw new RegError('CALENDAR_AMBIGUOUS','พบตารางปฏิทินซ้ำ จึงหยุดเพื่อป้องกันข้อมูลผิด');found=true;
    for(const row of rows){
      const c=cells(row);if(c[1]==='รายการ' || c.every(x=>!x))continue;
      if(c.length!==4 || !c[1])throw new RegError('CALENDAR_ROW_UNKNOWN','โครงสร้างรายการปฏิทิน REG เปลี่ยนแปลง');
      const start=parseThaiCalendarDate(c[2]),end=parseThaiCalendarDate(c[3]);
      if(Date.parse(end)<Date.parse(start))throw new RegError('CALENDAR_RANGE_INVALID','ช่วงวันที่ในปฏิทิน REG ไม่ถูกต้อง');
      events.push({title:c[1].replace(/^[-–]\s*/,''),start,end});
    }
  });
  if(!found || !events.length || events.length>300)throw new RegError('CALENDAR_STRUCTURE_UNKNOWN','ไม่พบรายการปฏิทินที่ยืนยันได้จาก REG');
  const sourceUrl=`https://reg.buu.ac.th/registrar/caledarstd.asp?schedulegroupid=${group[1]}&acadyear=${term.year}&semester=${term.semester}`;
  return {groupId:group[1],groupName:clean(group[2]),termKey:`${term.semester}/${term.year}`,sourceUrl,syncedAt:new Date().toISOString(),events};
}
