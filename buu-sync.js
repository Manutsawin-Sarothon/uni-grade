import { mergeBuuTerms } from './buu-import.js?v=2';
export function normalizeRegSync(value){
  if(!value || !/^[a-f0-9]{64}$/.test(value.accountKey || ''))return null;
  return {accountKey:value.accountKey,enabled:value.enabled===true,allTerms:value.allTerms===true,
    termKeys:Array.isArray(value.termKeys)?[...new Set(value.termKeys.filter(k=>/^[1-3]\/\d{4}$/.test(k)))].slice(0,50):[],
    calendar:value.calendar===true,lastSyncAt:Number.isFinite(Date.parse(value.lastSyncAt))?value.lastSyncAt:null,
    remembered:value.remembered===true};
}
export function applyRegUpdate(data,payload,nextId,{calendarOnly=false}={}){
  const config=normalizeRegSync(data.regSync);
  if(!config || payload.accountKey!==config.accountKey)throw new Error('บัญชี REG ไม่ตรงกับข้อมูลที่นำเข้า กรุณาเชื่อมต่อใหม่');
  if (!Array.isArray(payload.terms)) throw new Error('ข้อมูล REG ไม่ครบถ้วน');
  if (calendarOnly && !payload.calendar) throw new Error('REG ไม่ได้ส่งปฏิทินกลับมา');
  const terms=calendarOnly ? [] : payload.terms.filter(t=>config.allTerms || config.termKeys.includes(t.key));
  const result=mergeBuuTerms(data,terms,{accountKey:config.accountKey,updateExisting:true,nextId});
  if ((config.calendar || calendarOnly) && payload.calendar) result.data.calendar = payload.calendar;
  const remembered = payload.remembered === true;
  result.data.regSync = {...config, calendar:config.calendar || calendarOnly,
    lastSyncAt:new Date().toISOString(), remembered, enabled:config.enabled && remembered};
  return result;
}
