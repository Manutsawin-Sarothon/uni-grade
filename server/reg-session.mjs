import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { RegError } from './reg-client.mjs';
import { endRegSession } from './grade-parser.mjs';
export const SESSION_COOKIE='__Host-unigrade-reg';
// Browsers cap persistent cookies; renew on use without an application expiry.
const COOKIE_MAX_AGE=400*24*60*60;
const hash=v=>createHash('sha256').update(v).digest('hex');
function key(){
  const secret=process.env.REG_SESSION_KEY;
  if(!secret || !/^[a-f0-9]{64}$/.test(secret))throw new RegError('REG_SESSION_UNAVAILABLE','ระบบอัปเดตอัตโนมัติยังไม่พร้อม กรุณาลองใหม่',503);
  return Buffer.from(secret,'hex');
}
export function sealSession(payload,host){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(host));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(payload)),cipher.final()]);
  const token=Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  if(token.length>3700)throw new RegError('REG_SESSION_TOO_LARGE','เซสชัน REG มีขนาดเกินกำหนด',502);
  return token;
}
export function openSession(token,host,now=Date.now()){
  try{
    if(!token || token.length>3700)throw Error();
    const bytes=Buffer.from(token,'base64url');
    const decipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(host));decipher.setAuthTag(bytes.subarray(12,28));
    const data=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
    if(data.v!==1 || !Number.isFinite(data.born) || data.born>now || !/^[a-f0-9]{64}$/.test(data.accountKey) || !/^[a-f0-9]{64}$/.test(data.ownerHash) || !Array.isArray(data.jar) || data.jar.length>20 || !data.credentials || !/^\d{8,12}$/.test(data.credentials.username) || typeof data.credentials.password!=='string' || !data.credentials.password || data.credentials.password.length>256)throw Error();
    for(const [k,c] of data.jar)if(typeof k!=='string' || c.host!=='reg.buu.ac.th' || !(c.path==='/' || c.path==='/registrar' || String(c.path).startsWith('/registrar/')) || typeof c.value!=='string' || /[\r\n;]/.test(c.value))throw Error();
    return data;
  }catch{throw new RegError('REG_SESSION_EXPIRED','เซสชัน REG หมดอายุ กรุณาเข้าสู่ระบบใหม่เพื่ออัปเดตอัตโนมัติ',401);}
}
export function getSession(req,ownerKey,accountKey){
  const cookie=String(req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith(SESSION_COOKIE+'='))?.slice(SESSION_COOKIE.length+1);
  const session=openSession(cookie,String(req.headers.host));
  if(session.ownerHash!==hash(ownerKey) || session.accountKey!==accountKey)throw new RegError('REG_ACCOUNT_MISMATCH','บัญชีที่เชื่อมต่อ REG เปลี่ยนไป กรุณาเข้าสู่ระบบใหม่',401);
  return session;
}
export function writeSession(res,client,accountKey,ownerKey,host,born=Date.now(),credentials){
  const payload={v:1,jar:[...client.jar],accountKey,ownerHash:hash(ownerKey),born,credentials};
  const token=sealSession(payload,host);
  // Verify the complete stored payload before reporting that remembering worked.
  openSession(token,host);
  res.setHeader('Set-Cookie',`${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE}`);
  return true;
}
export function clearSession(res){res.setHeader('Set-Cookie',`${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);}


export async function rememberFetchedSession(res, client, accountKey, ownerKey, host, born, credentials) {
  try {
    return { remembered: writeSession(res, client, accountKey, ownerKey, host, born, credentials) };
  } catch (error) {
    if (!(error instanceof RegError)) throw error;
    clearSession(res);
    await endRegSession(client);
    return { remembered:false, rememberWarning:'ดึงข้อมูลสำเร็จ แต่จำบัญชี REG บนอุปกรณ์นี้ไม่ได้ ครั้งถัดไปให้เชื่อมต่อใหม่' };
  }
}
