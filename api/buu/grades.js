import { rememberFetchedSession, clearSession } from '../../server/reg-session.mjs';
import { createHash } from 'node:crypto';
import { RegClient, RegError } from '../../server/reg-client.mjs';
import { fetchGrades, endRegSession } from '../../server/grade-parser.mjs';

const attempts = new Map();
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const send = (status, data) => res.status(status).json(data);
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'ใช้ POST เพื่อเชื่อมต่อ REG' }); }
  const origin = req.headers.origin;
  if (!origin || origin !== `https://${req.headers.host}`) return send(403, { error: 'กรุณาเชื่อมต่อจากหน้า UniGrade โดยตรง' });
  if (!String(req.headers['content-type']).startsWith('application/json')) return send(415, { error: 'รูปแบบคำขอไม่ถูกต้อง' });
  if (Number(req.headers['content-length']) > 4096) return send(413, { error: 'คำขอมีขนาดเกินกำหนด' });
  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch { return send(400, { error: 'รูปแบบคำขอไม่ถูกต้อง' }); }
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string' || !/^\d{8,12}$/.test(body.username) || !body.password || body.password.length > 256)
    return send(400, { error: 'กรอกรหัสนิสิตและรหัสผ่าน REG ให้ครบถ้วน' });
  const now = Date.now();
  for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
  const key = createHash('sha256').update(body.username + ':' + String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '')).digest('hex');
  const bucket = attempts.get(key) || { until: now + 60000, count: 0 };
  if (++bucket.count > 5 || attempts.size > 10000) { res.setHeader('Retry-After', '60'); return send(429, { error: 'ลองเชื่อมต่อบ่อยเกินไป กรุณารอ 1 นาที' }); }
  attempts.set(key, bucket);
  const client=new RegClient({timeoutMs:10000});
  const retain=body.remember !== false && typeof body.ownerKey==='string' && body.ownerKey.length>0 && body.ownerKey.length<=180;
  try {
    const data=await fetchGrades(client,body.username,body.password,{calendarOnly:body.mode==='calendar',retainSession:retain});
    const accountKey=createHash('sha256').update(body.username).digest('hex');
    let session = { remembered:false };
    if (retain) {
      session = await rememberFetchedSession(res, client, accountKey, body.ownerKey, String(req.headers.host), Date.now(),
        {username:body.username, password:body.password});
    } else {
      clearSession(res);
    }
    console.info('BUU REG import REG_IMPORT_READY', { hasGrades: data.terms.length > 0, hasCalendar: Boolean(data.calendar) });
    return send(200, {...data, accountKey, ...session});
  }
  catch (error) {
    const status = error instanceof RegError ? error.status : 502;
    const code = error instanceof RegError ? error.code : 'REG_UNAVAILABLE';
    if (status >= 500) console.warn('BUU REG import', code, error instanceof RegError ? error.loginResult ?? '' : '');
    if (retain) await endRegSession(client);
    return send(status, { error: error instanceof RegError ? error.message : 'เชื่อมต่อ REG ไม่สำเร็จ กรุณาลองใหม่', code });
  } finally { body.password = '';client.jar.clear(); }
}
