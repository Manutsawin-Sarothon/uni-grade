import { isStudentPage, RegClient, RegError } from '../../server/reg-client.mjs';
import { fetchGrades } from '../../server/grade-parser.mjs';
import { getSession,rememberFetchedSession,clearSession } from '../../server/reg-session.mjs';
const requests=new Map();
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private');res.setHeader('X-Robots-Tag','noindex, nofollow');
  const send=(status,value)=>res.status(status).json(value);
  if(req.method!=='POST'){res.setHeader('Allow','POST');return send(405,{error:'ใช้ POST เพื่ออัปเดต REG'});}
  if(req.headers.origin!==`https://${req.headers.host}`)return send(403,{error:'กรุณาอัปเดตจากหน้า UniGrade โดยตรง'});
  if(!String(req.headers['content-type']).startsWith('application/json'))return send(415,{error:'รูปแบบคำขอไม่ถูกต้อง'});
  if(Number(req.headers['content-length'])>2048)return send(413,{error:'คำขอเกินขนาดที่รองรับ'});
  let body=req.body;try{if(typeof body==='string')body=JSON.parse(body);}catch{return send(400,{error:'คำขอไม่ถูกต้อง'});}
  if(!body || typeof body.ownerKey!=='string' || !body.ownerKey || body.ownerKey.length>180 || !/^[a-f0-9]{64}$/.test(body.accountKey || ''))return send(400,{error:'กรุณาเชื่อมต่อบัญชี REG ก่อนอัปเดต'});
  const client=new RegClient({timeoutMs:10000});
  try{
    const session=getSession(req,body.ownerKey,body.accountKey);client.jar=new Map(session.jar);
    if(body.disconnect){
      clearSession(res);try{if(client.jar.size)await client.request('/registrar/logout.asp');}catch{}
      return send(200,{ok:true});
    }
    const now=Date.now();for(const [key,at] of requests)if(now-at>60000)requests.delete(key);
    const rateKey=session.accountKey+session.ownerHash;
    if(requests.has(rateKey) && now-requests.get(rateKey)<30000){res.setHeader('Retry-After','30');return send(429,{error:'กรุณารอ 30 วินาทีก่อนอัปเดตอีกครั้ง'});}
    if(requests.size>10000)return send(503,{error:'ระบบไม่พร้อมชั่วคราว กรุณาลองใหม่'});
    requests.set(rateKey,now);
    let page = await client.request('/registrar/student.asp');
    let signedInAgain = false;
    const signIn = async () => {
      signedInAgain = true;
      client.jar.clear();
      return (await client.login(session.credentials.username, session.credentials.password)).page;
    };
    if (!isStudentPage(page)) page = await signIn();
    const read = authenticatedPage => fetchGrades(client,null,null,{
      authenticatedPage, retainSession:true, calendarOnly:body.calendarOnly===true
    });
    let data;
    try {
      data = await read(page);
    } catch (error) {
      if (signedInAgain || !(error instanceof RegError) || error.status !== 401) throw error;
      data = await read(await signIn());
    }
    const retention = await rememberFetchedSession(res,client,session.accountKey,body.ownerKey,
      String(req.headers.host),session.born,session.credentials);
    return send(200,{...data,accountKey:session.accountKey,...retention});
  }catch(error){
    if(error instanceof RegError && error.status===401)clearSession(res);
    if(body.disconnect){clearSession(res);return send(200,{ok:true});}
    const status = error instanceof RegError ? error.status : 502;
    const code = error instanceof RegError ? error.code : 'REG_UNAVAILABLE';
    if (status >= 500) console.warn('BUU REG refresh', code, error instanceof RegError ? error.loginResult ?? '' : '');
    return send(status,{error:error instanceof RegError?error.message:'อัปเดต REG ไม่สำเร็จ กรุณาลองใหม่',code});
  }finally{client.jar.clear();}
}
