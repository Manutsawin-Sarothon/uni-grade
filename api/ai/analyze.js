import { createHash } from 'node:crypto';
import { coachInput,generateCoachReport } from '../../server/gemini-coach.mjs';
const rates=new Map();
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private');res.setHeader('X-Robots-Tag','noindex, nofollow');
  const send=(s,v)=>res.status(s).json(v);
  if(req.method==='GET')return send(200,{configured:!!process.env.GOOGLE_GENERATIVE_AI_API_KEY,searchAvailable:process.env.GEMINI_ENABLE_SEARCH==='true'});
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return send(405,{error:'ใช้ POST เพื่อวิเคราะห์ข้อมูล'});}
  if(req.headers.origin!==`https://${req.headers.host}`)return send(403,{error:'กรุณาวิเคราะห์จากหน้า UniGrade โดยตรง'});
  if(!String(req.headers['content-type']).startsWith('application/json'))return send(415,{error:'รูปแบบคำขอไม่ถูกต้อง'});
  if(Number(req.headers['content-length'])>250000)return send(413,{error:'ข้อมูลมากเกินไป กรุณาเลือกทีละเทอม'});
  let body=req.body;try{if(typeof body==='string')body=JSON.parse(body);}catch{return send(400,{error:'ข้อมูลไม่ถูกต้อง'});}
  const parsed=coachInput.safeParse(body);if(!parsed.success)return send(400,{error:'ตรวจข้อมูลรายวิชา ชั่วโมงอ่านหนังสือ และขอบเขตการวิเคราะห์อีกครั้ง'});
  if(!process.env.GOOGLE_GENERATIVE_AI_API_KEY)return send(503,{error:'Gemini ยังไม่ได้เปิดใช้งาน กำลังรอเชื่อมต่อ API key',code:'AI_NOT_CONFIGURED'});
  const now=Date.now();for(const [key,value] of rates)if(value.until<now)rates.delete(key);
  const key=createHash('sha256').update(String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || 'unknown')).digest('hex');
  const bucket=rates.get(key) || {count:0,last:0,until:now+3600000};
  if(now-bucket.last<60000 || bucket.count>=10 || rates.size>10000){res.setHeader('Retry-After','60');return send(429,{error:'กรุณารอสักครู่ก่อนวิเคราะห์อีกครั้ง หรือกลับมาใหม่ในชั่วโมงถัดไป'});}
  bucket.count++;bucket.last=now;rates.set(key,bucket);
  try{return send(200,await generateCoachReport(parsed.data));}
  catch(error){
    const status=error.status || error.statusCode;
    let providerError;try{providerError=JSON.parse(error.responseBody || '{}').error;}catch{}
    if(status)console.warn('gemini_provider_status',JSON.stringify({status,reason:providerError?.status,quotas:(providerError?.details || []).flatMap(d=>d.violations || []).map(v=>({metric:v.quotaMetric,id:v.quotaId,model:v.quotaDimensions?.model,limit:v.quotaValue}))}));
    if(status===429)return send(429,{error:'โควตา Gemini ของเว็บไซต์เต็มชั่วคราว กรุณาลองใหม่ภายหลัง'});
    if(status===401 || status===403)return send(503,{error:'Gemini ไม่อนุญาตการเชื่อมต่อ ผู้ดูแลต้องตรวจ API key'});
    const known=['AI_NOT_CONFIGURED','AI_INCOMPLETE_REPORT','AI_INVALID_PLAN'].includes(error.code);
    return send(known?error.status:502,{error:known?error.message:'Gemini วิเคราะห์ไม่สำเร็จ กรุณาลองใหม่หรือลดขอบเขตเป็นทีละเทอม',code:known?error.code:'AI_UNAVAILABLE'});
  }
}
