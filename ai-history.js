const MAX_AI_LOGS = 8;
const MAX_AI_LOG_BYTES = 3_500_000;

const cleanText = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);

export function createAiHistoryEntry(payload, context) {
  if (!payload?.report || !Array.isArray(payload.report.courses) || !context?.terms) throw new Error('ผลวิเคราะห์ไม่สมบูรณ์');
  const generatedAt = Number.isFinite(Date.parse(payload.generatedAt)) ? payload.generatedAt : new Date().toISOString();
  return {
    id: `${Date.parse(generatedAt) || Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    generatedAt,
    scope: ['term', 'all', 'subject'].includes(context.scope) ? context.scope : 'term',
    courseCount: Math.max(0, Math.min(80, Number(payload.courseCount) || 0)),
    model: cleanText(payload.model, 80),
    headline: cleanText(payload.report.headline, 240),
    terms: context.terms.filter(Boolean).map(term => ({
      label: cleanText(term.label, 80),
      subjects: (Array.isArray(term.subjects) ? term.subjects.filter(Boolean) : []).map(subject => ({
        id: cleanText(subject.id, 80), name: cleanText(subject.name, 160), credits: Number(subject.credits) || 0, grade: cleanText(subject.grade || '-', 12)
      }))
    })),
    payload: { ...payload, searchEntryPoint: null }
  };
}

export function normalizeAiHistory(value) {
  const source = Array.isArray(value) ? value : [];
  return source.filter(entry => entry && typeof entry === 'object' && entry.id && entry.payload?.report && Array.isArray(entry.terms)).slice(0, MAX_AI_LOGS).map(entry => ({
    ...entry,
    id: cleanText(entry.id, 100), generatedAt: Number.isFinite(Date.parse(entry.generatedAt)) ? entry.generatedAt : new Date(0).toISOString(),
    scope: ['term', 'all', 'subject'].includes(entry.scope) ? entry.scope : 'term',
    courseCount: Math.max(0, Math.min(80, Number(entry.courseCount) || 0)), model: cleanText(entry.model, 80), headline: cleanText(entry.headline, 240),
    terms: entry.terms.filter(Boolean).map(term => ({label: cleanText(term.label, 80), subjects: (Array.isArray(term.subjects) ? term.subjects.filter(Boolean) : []).map(subject => ({id:cleanText(subject.id,80),name:cleanText(subject.name,160),credits:Number(subject.credits)||0,grade:cleanText(subject.grade||'-',12)}))})),
    payload: { ...entry.payload, searchEntryPoint: null }
  }));
}

export function addAiHistoryEntry(history, entry, {limit = MAX_AI_LOGS, maxBytes = MAX_AI_LOG_BYTES} = {}) {
  const next = [entry, ...normalizeAiHistory(history).filter(item => item.id !== entry.id)].slice(0, Math.max(1, limit));
  while (next.length > 1 && new TextEncoder().encode(JSON.stringify(next)).byteLength > maxBytes) next.pop();
  if (new TextEncoder().encode(JSON.stringify(next)).byteLength > maxBytes) throw new Error('ผลวิเคราะห์มีขนาดใหญ่เกินกว่าจะบันทึกประวัติ');
  return next;
}

export const AI_HISTORY_LIMIT = MAX_AI_LOGS;

export function createAiHistoryStore({database, readLegacy, writeLegacy, clearLegacy}) {
  let connection;
  function open() {
    return connection ??= new Promise(resolve => {
      try {
        const request = database.open('unigrade-reading-history', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('accounts');
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); connection = undefined; };
          resolve(db);
        };
        request.onerror = request.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
  }

  return async (key, change) => {
    const db = await open();
    const legacy = readLegacy(key);
    if (!db) {
      if (!change) return legacy;
      const next = change(legacy);
      if (!writeLegacy(key, next)) throw new Error('พื้นที่จัดเก็บประวัติไม่พร้อมใช้งาน');
      return next;
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('accounts', 'readwrite');
      const store = transaction.objectStore('accounts');
      const request = store.get(key);
      let next, failure;
      transaction.onabort = () => reject(failure || transaction.error || new Error('บันทึกประวัติไม่สำเร็จ'));
      transaction.oncomplete = () => {
        if (legacy.length) clearLegacy(key);
        resolve(next);
      };
      request.onsuccess = () => {
        try {
          const stored = normalizeAiHistory(request.result);
          const current = legacy.length
            ? [...new Map([...legacy, ...stored].map(entry => [entry.id, entry])).values()]
              .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt)).slice(0, MAX_AI_LOGS)
            : stored;
          next = change ? change(current) : current;
          if (change || legacy.length) store.put(next, key);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    });
  };
}
