/**
 * An experimental form+cookie session client for a legacy ASP registration site.
 * This is NOT an official BUU API/SSO client. It only supports HTML form POSTs;
 * JavaScript challenges, CAPTCHA, or policy restrictions require official support.
 */
import { buildBuuX1 } from './buu-x1.mjs';
import { load } from 'cheerio';

export const DEFAULT_REG_BASE = 'https://reg.buu.ac.th';

export class RegError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'RegError';
    this.code = code;
    this.status = status;
  }
}

const studentPath = '/registrar/student.asp';
const studentLinks = new Set(['/registrar/grade.asp', '/registrar/caledarstd.asp', '/registrar/time_table.asp']);
const diagnosticPaths = new Set([studentPath, ...studentLinks, '/registrar/validate.asp', '/registrar/login.asp', '/registrar/auth_needed.asp']);
const sessionRequired = /ท่านยังไม่ได้เข้าสู่ระบบ|กรุณาป้อนรหัสประจำตัวและรหัสผ่าน/;

function describeLoginResult(page) {
  const path = new URL(page.url).pathname.toLowerCase();
  const $ = load(page.html);
  return {
    status:page.status,
    page:diagnosticPaths.has(path) ? path : 'other',
    hasPasswordField:$('input[type="password" i]').length > 0,
    hasLogoutLink:$('a[href*="logout.asp" i]').length > 0,
    hasGradeLink:$('a[href*="grade.asp" i]').length > 0,
    hasCalendarLink:$('a[href*="caledarstd.asp" i]').length > 0,
    hasMetaRefresh:$('meta[http-equiv="refresh" i]').length > 0,
    hasFrames:$('frame, iframe').length > 0,
    hasScriptNavigation:$('script:not([src])').toArray().some(script => /\b(?:location(?:\.href)?\s*=|location\.(?:replace|assign)\s*\()/i.test($(script).text())),
  };
}

export function isStudentPage(page) {
  const url = new URL(page.url);
  if (url.origin !== DEFAULT_REG_BASE || url.pathname.toLowerCase() !== studentPath) return false;
  const $ = load(page.html);
  if ($('input[type="password" i]').length || sessionRequired.test($('body').text())) return false;
  const paths = new Set();
  for (const link of $('a[href]')) {
    try {
      const target = new URL($(link).attr('href'), url);
      if (target.origin === url.origin) paths.add(target.pathname.toLowerCase());
    } catch { /* Invalid navigation link. */ }
  }
  // The protected student menu is where BUU REG publishes account-specific links.
  // Some menu layouts omit the logout anchor; the data readers verify their pages separately.
  return [...studentLinks].some(path => paths.has(path));
}

function loginRejection(page) {
  const path = new URL(page.url).pathname.toLowerCase();
  const $ = load(page.html);
  if (path === '/registrar/auth_needed.asp' || sessionRequired.test($('body').text())) {
    return new RegError('AUTH_SESSION_NOT_ESTABLISHED', 'BUU REG ยังไม่เปิดเซสชันนิสิตหลังเข้าสู่ระบบ กรุณาตรวจสอบการเข้าสู่ระบบที่เว็บ BUU REG โดยตรง', 401);
  }
  if (path === '/registrar/login.asp' || $('input[type="password" i]').length) {
    return new RegError('AUTH_REJECTED_OR_CHALLENGED', 'REG กลับไปที่หน้าเข้าสู่ระบบ กรุณาตรวจรหัสนิสิต รหัสผ่าน หรือขั้นตอนยืนยันที่เว็บ BUU REG', 401);
  }
  return null;
}

function studentContinuation(page) {
  const $ = load(page.html);
  const candidates = $('meta[http-equiv="refresh" i]').toArray().map(tag =>
    $(tag).attr('content')?.match(/^\s*\d+(?:\.\d+)?\s*;\s*url\s*=\s*(.+)$/i)?.[1]);
  for (const tag of $('script:not([src])')) {
    for (const m of $(tag).text().matchAll(/\blocation(?:\.href)?\s*=\s*(['"])([^'"\r\n]+)\1\s*(?=[;\r\n}]|$)/gi)) candidates.push(m[2]);
  }
  for (const value of candidates) {
    if (!value) continue;
    try {
      const target = new URL(value.trim().replace(/^(['"])(.*)\1$/, '$2'), page.url);
      if (target.origin === DEFAULT_REG_BASE && target.pathname.toLowerCase() === studentPath) return target.href;
    } catch { /* Invalid redirect value. */ }
  }
  return null;
}

function decodeEntities(str) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return String(str ?? '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const n = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return named[entity.toLowerCase()] ?? all;
  });
}

function attrs(text) {
  const out = {};
  const input = text.replace(/^<\/?[\w-]+\b/i, '').replace(/\/?\s*>$/, '');
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of input.matchAll(re)) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

/** Sanitized diagnostics: no HTML body, query strings, password, or cookies. */
function childFrameUrls(html, pageUrl) {
  const out = [];
  for (const match of html.matchAll(/<(?:frame|iframe)\b[^>]*>/gi)) {
    const attr = attrs(match[0]);
    if (!attr.src) continue;
    try {
      const dest = new URL(attr.src, pageUrl);
      if (dest.origin === new URL(pageUrl).origin &&
          dest.pathname.toLowerCase().startsWith('/registrar/') &&
          !out.some(v => v.href === dest.href)) out.push(dest);
    } catch { /* malformed link, leave untouched */ }
  }
  return out.slice(0, 5);
}

/**
 * A tolerant structural scanner. Unlike a single <form>...</form> regex, this
 * lists unclosed forms and ignores fake HTML embedded in scripts/comments.
 * It is a diagnostic aid, not a browser-equivalent HTML parser.
 */
function scanStructure(html) {
  const forms = [];
  const orphanControls = [];
  const allControls = [];
  let active = null;
  let nestedFormTags = 0;
  let orphanCloseFormTags = 0;
  const tagRx = /<\s*(\/?)\s*([a-z][a-z0-9:-]*)\b/gi;
  let cursor = 0;
  while (cursor < html.length) {
    const i = html.indexOf('<', cursor);
    if (i === -1) break;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      cursor = end < 0 ? html.length : end + 3;
      continue;
    }
    tagRx.lastIndex = i;
    const token = tagRx.exec(html);
    if (!token || token.index !== i) { cursor = i + 1; continue; }
    let end = tagRx.lastIndex;
    let quote = null;
    while (end < html.length) {
      const ch = html[end];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') { end++; break; }
      end++;
    }
    if (end > html.length || html[end - 1] !== '>') break;
    const tag = token[2].toLowerCase();
    const close = token[1] === '/';
    const raw = html.slice(i, end);
    cursor = end;
    if (tag === 'script' || tag === 'style') {
      if (!close) {
        const re = new RegExp('\\s*<\\/\\s*' + tag + '\\s*>', 'ig');
        re.lastIndex = end;
        const found = re.exec(html);
        cursor = found ? re.lastIndex : html.length;
      }
      continue;
    }
    if (tag === 'form') {
      if (close) {
        if (active) { active.closed = true; active = null; }
        else orphanCloseFormTags++;
      } else {
        const newForm = { attributes: attrs(raw), controls: [], closed: false, nested: Boolean(active), start: i };
        if (active) nestedFormTags++;
        forms.push(newForm);
        // Separate the new form as a diagnostic region, but flag nested tags as ambiguous.
        active = newForm;
      }
    } else if (!close && ['input', 'button', 'select', 'textarea'].includes(tag)) {
      const c = { ...attrs(raw), _tag: tag };
      allControls.push(c);
      if (active) active.controls.push(c);
      else orphanControls.push(c);
    }
  }
  return { forms, allControls, orphanControls, nestedFormTags, orphanCloseFormTags };
}

function summarizeForm(form, pageUrl, index) {
  const a = form.attributes;
  const controls = form.controls;
  const pw = controls.filter(i => (i.type || '').toLowerCase() === 'password');
  let actionType = 'none';
  let actionPath = null;
  if (a.action) {
    try {
      const target = new URL(a.action, pageUrl);
      actionType = target.origin === new URL(pageUrl).origin ? 'same-origin' : 'external';
      if (actionType === 'same-origin') actionPath = target.pathname;
    } catch { actionType = 'invalid'; }
  }
  return {
    index, method: (a.method || 'GET').toUpperCase(), actionType, actionPath,
    closed: form.closed, nested: form.nested,
    controlCount: controls.length,
    namedControlCount: controls.filter(c => Boolean(c.name)).length,
    unnamedPasswordCount: pw.filter(c => !c.name).length,
    namedPasswordCount: pw.filter(c => Boolean(c.name)).length,
    passwordWithIdCount: pw.filter(c => Boolean(c.id)).length,
    hiddenInputCount: controls.filter(c => (c.type || '').toLowerCase() === 'hidden').length,
    submitControlCount: controls.filter(c => ['submit', 'image', 'button'].includes((c.type || '').toLowerCase()) || c._tag === 'button').length,
    hasOnSubmitHandler: Boolean(a.onsubmit),
    hasInlineControlHandlers: controls.some(c => Object.keys(c).some(k => k.startsWith('on'))),
  };
}

/** Structure only: never return HTML, script contents, form field names or values. */
export function describeLoginPage(html, pageUrl) {
  const parsed = scanStructure(html);
  const inputs = parsed.allControls.filter(x => x._tag === 'input');
  const passwords = inputs.filter(x => (x.type || '').toLowerCase() === 'password');
  const orphanPasswords = parsed.orphanControls.filter(x => (x.type || '').toLowerCase() === 'password');
  return {
    path: new URL(pageUrl).pathname,
    formCount: parsed.forms.length,
    formSummaryCount: parsed.forms.length,
    unclosedFormCount: parsed.forms.filter(f => !f.closed).length,
    nestedFormTagCount: parsed.nestedFormTags,
    unmatchedFormCloseCount: parsed.orphanCloseFormTags,
    passwordFieldCount: passwords.length,
    passwordFieldsHaveNames: passwords.every(i => Boolean(i.name)),
    hasTextInput: inputs.some(i => ['text', 'email', ''].includes((i.type || 'text').toLowerCase())),
    formSummaries: parsed.forms.map((form, i) => summarizeForm(form, pageUrl, i + 1)),
    passwordOutsideParsedForm: orphanPasswords.length > 0, // compatibility with v0.3
    orphanPasswordCount: orphanPasswords.length,
    orphanPasswordWithFormAttributeCount: orphanPasswords.filter(x => Boolean(x.form)).length,
    framePaths: childFrameUrls(html, pageUrl).map(u => u.pathname),
    hasMetaRefresh: /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(html),
    hasScripts: /<script\b/i.test(html),
    hasExternalScripts: /<script\b[^>]*\bsrc\s*=/i.test(html),
    mightAlreadyBeLoggedIn: /logout\.asp/i.test(html) && /student\.asp/i.test(pageUrl),
    likelyFormInJavascript: passwords.length === 0 && /<script\b/i.test(html),
  };
}

/**
 * Recognize only the *observed* BUU scripted login form. This permits an
 * unclosed form tag (observed on the legacy REG page), but not nested tags.
 * Deliberately avoids guessing names, calling foreign URLs, or evaluating JS.
 */
function inspectKnownBuuX1Form(parsed, pageUrl) {
  if (parsed.nestedFormTags || parsed.orphanCloseFormTags) return null;
  for (const form of parsed.forms) {
    const attr = form.attributes;
    if ((attr.method || 'GET').toUpperCase() !== 'POST') continue;
    if (!/^\s*return\s+checki\s*\(\s*\)\s*;?\s*$/i.test(attr.onsubmit || '')) continue;
    let action;
    try { action = new URL(attr.action, pageUrl); }
    catch { continue; }
    if (action.origin !== new URL(pageUrl).origin ||
        action.pathname.toLowerCase() !== '/registrar/validate.asp') continue;
    const inputs = form.controls.filter(c => c._tag === 'input' && !('disabled' in c));
    const id = name => inputs.find(c => c.id?.toLowerCase() === name);
    const user = id('f_uid');
    const pass = id('f_pwd');
    if (!user || !pass || user.name || pass.name ||
        !['text', ''].includes((user.type || '').toLowerCase()) ||
        (pass.type || '').toLowerCase() !== 'password') continue;
    const hidden = name => inputs.find(c => (c.name || '').toLowerCase() === name.toLowerCase() &&
        (c.type || '').toLowerCase() === 'hidden');
    const x1 = hidden('x1');
    const sk = hidden('sk');
    const fx = hidden('fx');
    const build = hidden('BUILDKEY');
    if (!x1 || !sk?.value || fx?.value !== 'dx' || !build) continue;
    // Preserve fresh HTML values verbatim, including BUILDKEY (it may change
    // on each GET). Never invent or hard-code the login key values.
    const fields = {};
    for (const c of inputs) {
      if (!c.name || (c.type || '').toLowerCase() !== 'hidden') continue;
      fields[c.name] = c.value ?? '';
    }
    return {
      flow: 'buu_x1', actionUrl: action.href, pageUrl,
      method: 'POST', usernameField: null, passwordField: null,
      fields, key: sk.value, mode: fx.value,
      detectedFields: inputs.filter(c => c.name).map(c => ({ name: c.name, type: c.type ?? 'text' })),
    };
  }
  return null;
}

export function inspectLoginForm(html, pageUrl, options = {}) {
  const parsed = scanStructure(html);
  const knownScript = inspectKnownBuuX1Form(parsed, pageUrl);
  if (knownScript) return knownScript;
  // A password input without a name is NOT included in regular HTML form POSTs.
  // An onsubmit script may transform it into a hidden field or use fetch/XHR.
  // Never invent a field name or submit credentials until this is verified in an authorized browser session.
  const candidates = parsed.forms.filter(f => f.controls.some(x => (x.type ?? '').toLowerCase() === 'password'));
  if (candidates.some(f =>
    f.attributes.onsubmit &&
    f.controls.some(x => (x.type ?? '').toLowerCase() === 'password' && !x.name))) {
    throw new RegError('LOGIN_SCRIPT_REQUIRED', 'REG มีช่อง Password ที่ไม่มี name และใช้ onsubmit JavaScript ต้องตรวจ DOM และวิธีส่งคำขอจริงก่อน ไม่สามารถ POST ฟอร์ม HTML ปกติได้');
  }
  // If HTML is malformed, do not guess which controls belong to which form.
  if (parsed.nestedFormTags || parsed.forms.some(f => !f.closed)) {
    throw new RegError('AMBIGUOUS_LOGIN_FORM', 'REG มี Form ไม่สมบูรณ์หรือซ้อนกัน ต้องตรวจ DOM จากเบราว์เซอร์ก่อนส่งรหัสผ่าน');
  }
  for (const f of candidates) {
    const inputs = f.controls.filter(x => x._tag === 'input');
    const pw = inputs.find(x => x.type?.toLowerCase() === 'password' && x.name);
    if (!pw) continue;
    const textFields = inputs.filter(x => x.name && !('disabled' in x) && ['text','email','tel','number',''].includes((x.type ?? 'text').toLowerCase()));
    const user = options.usernameField
      ? inputs.find(x => x.name === options.usernameField)
      : (textFields.find(x => /user|login|student|std|userid|account|idcode|username/i.test(`${x.name} ${x.id ?? ''}`)) ?? (textFields.length === 1 ? textFields[0] : undefined));
    const pass = options.passwordField ? inputs.find(x => x.name === options.passwordField) : pw;
    if (!user?.name || !pass?.name) throw new RegError('LOGIN_FIELD_UNKNOWN', 'ตรวจไม่พบช่องชื่อผู้ใช้หรือรหัสผ่านที่แน่ชัด กรุณาตรวจฟอร์มจริงและกำหนดชื่อฟิลด์');
    const fa = f.attributes;
    const actionUrl = new URL(fa.action || pageUrl, pageUrl);
    const pageOrigin = new URL(pageUrl).origin;
    if (actionUrl.origin !== pageOrigin || !actionUrl.pathname.startsWith('/registrar/')) {
      throw new RegError('UNTRUSTED_FORM_ACTION', 'ฟอร์มเปลี่ยนปลายทางออกจากโดเมน REG ที่อนุญาต');
    }
    const fields = {};
    for (const item of inputs) {
      if (!item.name || 'disabled' in item || ['password', 'file', 'button', 'reset', 'image'].includes((item.type ?? '').toLowerCase())) continue;
      if (['checkbox', 'radio'].includes((item.type ?? '').toLowerCase()) && !('checked' in item)) continue;
      if ((item.type ?? '').toLowerCase() === 'submit') continue;
      fields[item.name] = item.value ?? '';
    }
    const submit = inputs.find(x => (x.type ?? '').toLowerCase() === 'submit' && x.name);
    if (submit) fields[submit.name] = submit.value ?? '';
    fields[user.name] = '';
    fields[pass.name] = '';
    return { actionUrl: actionUrl.href, method: (fa.method ?? 'get').toUpperCase(), usernameField: user.name,
      passwordField: pass.name, fields, detectedFields: inputs.map(x => ({ name: x.name || '', type: x.type ?? 'text' })).filter(x => x.name) };
  }
  throw new RegError('LOGIN_FORM_NOT_FOUND', 'REG ไม่ได้แสดงฟอร์มล็อกอิน HTML ที่ระบบรองรับ');
}

function getCookieHeader(cookieJar, url) {
  const parsed = new URL(url);
  return [...cookieJar.values()].filter(c => (!c.secure || parsed.protocol === 'https:') &&
      parsed.hostname === c.host && (parsed.pathname === c.path || parsed.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/')) &&
      (c.expires == null || Date.now() < c.expires))
    .sort((a,b) => b.path.length - a.path.length)
    .map(c => `${c.name}=${c.value}`).join('; ');
}
function saveSetCookie(cookieJar, header, url) {
  if (!header) return;
  const u = new URL(url);
  const [nameValue, ...options] = header.split(';');
  const idx = nameValue.indexOf('=');
  if (idx < 1) return;
  const name = nameValue.slice(0, idx).trim();
  const value = nameValue.slice(idx + 1).trim();
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[\x00-\x20\x7f]/.test(value)) return;
  const rec = { name, value, host: u.hostname, path: u.pathname.slice(0, u.pathname.lastIndexOf('/')) || '/', secure: false, expires: null };
  let maxAge;
  for (const opt of options) {
    const [rawKey, ...rawVal] = opt.trim().split('=');
    const key = rawKey.toLowerCase(); const val = rawVal.join('=');
    if (key === 'path' && val.startsWith('/')) rec.path = val;
    if (key === 'domain' && ![u.hostname, 'buu.ac.th'].includes(val.toLowerCase().replace(/^\./, ''))) return;
    if (key === 'secure') rec.secure = true;
    if (key === 'max-age' && /^-?\d+$/.test(val)) maxAge = Number(val);
    if (key === 'expires' && !Number.isNaN(Date.parse(val))) rec.expires = Date.parse(val);
  }
  if (Number.isFinite(maxAge)) rec.expires = Date.now() + 1000 * maxAge;
  const cookieKey = `${rec.host}|${rec.path}|${name}`;
  if (rec.expires !== null && rec.expires <= Date.now()) cookieJar.delete(cookieKey);
  else cookieJar.set(cookieKey, rec);
}

export class RegClient {
  constructor({ fetchImpl = fetch, base = DEFAULT_REG_BASE, timeoutMs = 12000, usernameField, passwordField } = {}) {
    if(new URL(base).origin !== DEFAULT_REG_BASE) throw new RegError('UNTRUSTED_TARGET','Only the BUU REG host is permitted',400);
    this.fetchImpl = fetchImpl;
    this.origin = new URL(base).origin;
    this.base = this.origin;
    this.jar = new Map();
    this.timeoutMs = timeoutMs;
    this.usernameField = usernameField;
    this.passwordField = passwordField;
  }
  async request(path, { method = 'GET', body, referer } = {}) {
    const startUrl = new URL(path, this.base);
    if (startUrl.origin !== this.origin || !startUrl.pathname.startsWith('/registrar/')) {
      throw new RegError('UNTRUSTED_TARGET', 'ไม่อนุญาตให้ส่งคำขอไปยังปลายทางภายนอก REG');
    }
    let url = startUrl;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const cookie = getCookieHeader(this.jar, url.href);
      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
            ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
            ...(method === 'POST' ? { Origin: this.origin } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
            ...(referer ? { Referer: referer } : {}),
          },
          body, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        throw new RegError('REG_NETWORK_FAILURE', 'เชื่อมต่อ REG ไม่สำเร็จหรือหมดเวลา', 502);
      }
      for (const v of (response.headers.getSetCookie?.() ?? [])) saveSetCookie(this.jar, v, url.href);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        const redirectFrom = url.href;
        url = new URL(location, url);
        if (url.origin !== this.origin || !url.pathname.startsWith('/registrar/')) throw new RegError('REG_REDIRECT_UNTRUSTED', 'REG ส่งต่อไปยังโดเมนที่ไม่รองรับ');
        if (response.status === 303 || (response.status !== 307 && response.status !== 308 && method === 'POST')) { method = 'GET'; body = undefined; }
        referer = referer ?? redirectFrom;
        continue;
      }
      if (response.status === 500) throw new RegError('REG_HTTP_500', 'REG ตอบ HTTP 500 ระหว่างดำเนินการ ต้องตรวจคำขอเทียบกับเบราว์เซอร์จริง', 502);
      if (response.status >= 400) throw new RegError('REG_HTTP_ERROR', `REG ตอบ HTTP ${response.status}`, 502);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 2_000_000) throw new RegError('REG_RESPONSE_TOO_LARGE', 'หน้า REG มีขนาดเกินขีดจำกัด');
      const ct = response.headers.get('content-type') ?? '';
      const charset = ct.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || 'windows-874';
      let html;
      try { html = new TextDecoder(charset).decode(bytes); }
      catch { html = new TextDecoder('utf-8').decode(bytes); }
      return { html, url: url.href, status: response.status };
    }
    throw new RegError('REG_TOO_MANY_REDIRECTS', 'REG Redirect มากเกินไป');
  }
  async inspect() {
    const page = await this.request('/registrar/login.asp');
    const candidates = [page];
    // Some older ASP sites load the actual login page inside a same-origin frameset.
    // Only follow REG frames and never send credentials to guessed URLs.
    const seen = new Set([page.url]);
    for (let i = 0; i < candidates.length && i < 6; i++) {
      const item = candidates[i];
      try {
        const form = inspectLoginForm(item.html, item.url,
          { usernameField: this.usernameField, passwordField: this.passwordField });
        return { ...form, pageUrl: item.url };
      } catch (e) {
        if (!(e instanceof RegError) || e.code !== 'LOGIN_FORM_NOT_FOUND') throw e;
      }
      if (i >= 2) continue; // At most two additional frame depths
      for (const u of childFrameUrls(item.html, item.url)) {
        if (seen.has(u.href) || candidates.length >= 6) continue;
        seen.add(u.href);
        candidates.push(await this.request(u.href));
      }
    }
    throw new RegError('LOGIN_FORM_NOT_FOUND', 'ตรวจหน้า REG และ Frame ที่เกี่ยวข้องแล้ว ยังไม่พบฟอร์ม Username/Password แบบ HTML');
  }
  async diagnose() {
    const page = await this.request('/registrar/login.asp');
    const summaries = [describeLoginPage(page.html, page.url)];
    const seen = new Set([page.url]);
    const frames = childFrameUrls(page.html, page.url);
    for (const u of frames) {
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      try {
        const frame = await this.request(u.href);
        summaries.push(describeLoginPage(frame.html, frame.url));
      } catch (e) {
        summaries.push({ path: u.pathname, error: e instanceof RegError ? e.code : 'NETWORK_ERROR' });
      }
    }
    return {
      ok: true,
      pages: summaries,
      diagnosis: summaries.some(x => x.formSummaries?.some(f => f.hasOnSubmitHandler && f.unnamedPasswordCount > 0))
        ? 'พบฟอร์ม POST ที่ใช้ onsubmit JavaScript และมี Password ไม่มี name ต้องตรวจ DOM ในเบราว์เซอร์และวิธีส่งคำขอจริง ไม่ควร POST รหัสผ่านโดยเดาชื่อฟิลด์'
        : summaries.some(x => x.unclosedFormCount > 0 || x.nestedFormTagCount > 0)
        ? 'HTML มี Form ไม่ปิดหรือซ้อนกัน ตัวอ่านเวอร์ชันก่อนอาจนับฟอร์มไม่ครบ ต้องตรวจ DOM ในเบราว์เซอร์ก่อนส่งบัญชี'
        : summaries.some(x => x.passwordFieldCount > 0 && x.passwordFieldsHaveNames === false)
          ? 'พบ Password ไม่มี name ซึ่งอาจใช้ JavaScript จัดการ แต่ยังสรุปกลไกการส่งข้อมูลไม่ได้ ห้ามเดาชื่อฟิลด์'
        : summaries.some(x => x.passwordFieldCount > 0)
          ? 'พบช่อง Password ที่มี name แล้ว ตรวจ Form Action และฟิลด์ Username ผ่าน /api/buu/form-info'
          : frames.length > 0
            ? 'หน้า REG ใช้ Frame แต่ไม่พบช่องรหัสผ่าน อาจอยู่ในหน้าอื่นหรือถูกสร้างด้วย JavaScript'
            : 'หน้า REG ไม่มีช่องรหัสผ่านใน HTML ที่ Backend ได้รับ ต้องตรวจเส้นทางเข้าหน้า Login หรือการทำงานของ JavaScript',
      note: 'รายงานเฉพาะโครงสร้าง ไม่รวม HTML, ชื่อฟิลด์, ค่าของฟอร์ม, โค้ด JavaScript, รหัสผ่าน หรือ Session Cookie',
    };
  }
  async login(username, password) {
    const form = await this.inspect();
    if (form.method !== 'POST') throw new RegError('NON_POST_LOGIN_FORM', 'REG ใช้การส่งฟอร์มที่ไม่รองรับ โปรดตรวจรูปแบบจริงก่อนทำต่อ');
    const data = new URLSearchParams(form.fields);
    if (form.flow === 'buu_x1') {
      // The original page uses checki() to populate named hidden input x1.
      // f_uid/f_pwd have ids but no names, so raw credentials MUST NOT be POSTed.
      const x1Field = Object.keys(form.fields).find(n => n.toLowerCase() === 'x1');
      data.set(x1Field, buildBuuX1(username, password, form.key, form.mode));
    } else {
      data.set(form.usernameField, username);
      data.set(form.passwordField, password);
    }
    const result = await this.request(form.actionUrl, { method: 'POST', body: data.toString(), referer: form.pageUrl });
    if (isStudentPage(result)) return { ok: true, page: result };
    const rejection = loginRejection(result);
    if (rejection) throw rejection;

    const submitted = describeLoginResult(result);
    let dashboard;
    // REG can finish on a signed-in landing page with only a logout link.
    // Use that page as a cue to read the fixed, protected student menu once.
    // The landing page alone never confirms a session.
    const canOpenMenu = submitted.page !== studentPath &&
      (submitted.page === '/registrar/validate.asp' || submitted.hasLogoutLink);
    const next = studentContinuation(result) ?? (canOpenMenu ? studentPath : null);
    if (next && getCookieHeader(this.jar, new URL(next, this.origin).href)) {
      dashboard = await this.request(next, { referer: result.url });
      if (isStudentPage(dashboard)) return { ok: true, page: dashboard };
      const dashboardRejection = loginRejection(dashboard);
      if (dashboardRejection) throw dashboardRejection;
    }
    const error = new RegError('AUTH_UNCONFIRMED', 'UniGrade ยังยืนยันเซสชันจาก BUU REG ไม่ได้ จึงยังดึงข้อมูลไม่ได้', 502);
    // Record only page shape and known route categories. Never log request or response bodies.
    error.loginResult = { submitted, dashboard:dashboard ? describeLoginResult(dashboard) : null };
    throw error;
  }
}
