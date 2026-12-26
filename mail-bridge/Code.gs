/**
 * Sanya OS – Mail follow-ups bridge (one copy per Gmail account)
 * Used by the "Mail follow-ups" tab of os.sanyapharma.com.
 *
 *  - Syncs every thread labelled "FollowUp" to Firebase (mailfu/v1) every hour
 *  - Prepares a reminder draft (Gemini reads the trail + attachments; falls back to a standard reminder)
 *  - Sends the reminder as a reply-all inside the same thread, with this account's Gmail signature,
 *    re-attaching the files from our last mail that had attachments
 *  - Auto-sends only for threads you assigned "Auto" in the app (weekdays 10am–6pm, max 5, then flags you)
 *  - Mark closed / reopen moves the thread between "FollowUp" and "FollowUp-Closed"
 *
 * Only threads carrying the FollowUp label can be replied to through this script.
 */
var CFG = {
  SECRET: '__SECRET__',            // must match the secret saved in the app (Setup)
  GEMINI_KEY: '__GEMINI_KEY__',    // or set Script property GEMINI_KEY (overrides this)
  GEMINI_MODELS: ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  FB: 'https://fintech-nd-default-rtdb.asia-southeast1.firebasedatabase.app/mailfu/v1',
  LABEL: 'FollowUp',
  CLOSED: 'FollowUp-Closed',
  GAP_DAYS: 7,
  AUTO_MAX: 5,
  AUTO_FROM_HOUR: 10, AUTO_TO_HOUR: 18,   // IST, weekdays only
  AUTO_PER_RUN: 10,
  AI_PER_RUN: 6,
  MAX_ATTACH_BYTES: 15 * 1024 * 1024,
  VER: 'bridge v3 · 25 Dec 2026 (Airplaza scan, Gmail API)'
};
var DAY = 86400000;

/* ---------------- entry points ---------------- */

/** Run once after pasting: authorises, creates labels + hourly trigger, first sync. */
function setup() {
  label_(CFG.LABEL); label_(CFG.CLOSED);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'hourly') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('hourly').timeBased().everyHours(1).create();
  var r = sync();
  Logger.log('Setup done for ' + me_().email + ' – ' + r.n + ' FollowUp threads synced. Now Deploy > New deployment > Web app.');
}

function hourly() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try { sync(); autoRun_(); } finally { lock.releaseLock(); }
}

function doGet() {
  return ContentService.createTextOutput('Sanya mail bridge OK – ' + CFG.VER);
}

function doPost(e) {
  var out;
  try {
    var q = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!q.secret || q.secret !== CFG.SECRET) throw new Error('Wrong secret');
    var a = q.action;
    if (a === 'ping') out = { ok: true, email: me_().email, ver: CFG.VER, quota: MailApp.getRemainingDailyQuota(), ai: !!geminiKey_() };
    else if (a === 'sync') out = withLock_(function () { return sync(); });
    else if (a === 'draft') out = draft_(q.id, q.n);
    else if (a === 'send') out = withLock_(function () { return send_(q.id, q.body, q.attach !== false, 'manual', q.by || ''); });
    else if (a === 'close') out = setClosed_(q.id, true, q.note || '', q.by || '');
    else if (a === 'reopen') out = setClosed_(q.id, false, '', q.by || '');
    else if (a === 'apList') out = apList_(q.q, q.pageToken || '');
    else if (a === 'apGet') out = apGet_(q.ids || []);
    else throw new Error('Unknown action ' + a);
    out.ok = true;
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) throw new Error('Busy – another sync/send is running, try again in a minute');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------------- account / helpers ---------------- */

var ME_ = null;
function me_() {
  if (ME_) return ME_;
  var email = Session.getEffectiveUser().getEmail().toLowerCase();
  var aliases = [email], name = '', sig = '';
  try {
    var sa = Gmail.Users.Settings.SendAs.list('me').sendAs || [];
    sa.forEach(function (s) { aliases.push(String(s.sendAsEmail).toLowerCase()); });
    var d = sa.filter(function (s) { return s.isDefault; })[0] || sa.filter(function (s) { return s.isPrimary; })[0];
    if (d) { name = d.displayName || ''; sig = d.signature || ''; if (d.sendAsEmail) email = String(d.sendAsEmail).toLowerCase(); }
  } catch (e) { }
  ME_ = { email: email, aliases: aliases, name: name, sig: sig, key: email.replace(/[^a-z0-9]/g, '_') };
  return ME_;
}
function label_(n) { return GmailApp.getUserLabelByName(n) || GmailApp.createLabel(n); }
function geminiKey_() {
  var p = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  var k = p || CFG.GEMINI_KEY;
  return k && k.indexOf('__') !== 0 ? k : '';
}
function emails_(s) { return (String(s || '').match(/[A-Z0-9._%+'\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/gi) || []).map(function (x) { return x.toLowerCase(); }); }
function isUs_(from) { var e = emails_(from)[0]; return !!e && me_().aliases.indexOf(e) >= 0; }
function uniqNotUs_(list, skip) {
  var seen = {}, out = [];
  (skip || []).forEach(function (x) { seen[x] = 1; });
  list.forEach(function (x) { if (!seen[x] && me_().aliases.indexOf(x) < 0) { seen[x] = 1; out.push(x); } });
  return out;
}
function msgs_(t) { return t.getMessages().filter(function (m) { return !m.isDraft() && !m.isInTrash(); }); }
function hasLabel_(t, n) { return t.getLabels().some(function (l) { return l.getName() === n; }); }
function fb_(method, path, data) {
  var o = { method: method, muteHttpExceptions: true, contentType: 'application/json' };
  if (data !== undefined) o.payload = JSON.stringify(data);
  var r = UrlFetchApp.fetch(CFG.FB + '/' + path + '.json', o);
  if (r.getResponseCode() >= 300) throw new Error('Firebase ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 120));
  return JSON.parse(r.getContentText() || 'null');
}
function acctPath_() { return 'accts/' + me_().key; }
function plain_(m, max) {
  var s = String(m.getPlainBody() || '').replace(/\r/g, '');
  // cut the quoted trail
  var cut = s.search(/\n\s*(On .{6,120} wrote:|-{2,}\s*Original Message|From:\s.+\n\s*Sent:)/i);
  if (cut > 40) s = s.slice(0, cut);
  s = s.split('\n').filter(function (l) { return !/^\s*>/.test(l); }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return max && s.length > max ? s.slice(0, max) + ' …' : s;
}
function recipients_(last) {
  var from = emails_(last.getFrom()), to = emails_(last.getTo()), cc = emails_(last.getCc());
  var T = isUs_(last.getFrom()) ? uniqNotUs_(to) : uniqNotUs_(from.concat(to));
  var C = uniqNotUs_(cc, T);
  if (!T.length && C.length) { T = C; C = []; }
  return { to: T, cc: C };
}
function ourAttachMsg_(ms) {
  for (var i = ms.length - 1; i >= 0; i--) {
    if (!isUs_(ms[i].getFrom())) continue;
    var a = ms[i].getAttachments({ includeInlineImages: false, includeAttachments: true });
    if (a.length) return { msg: ms[i], atts: a };
  }
  return null;
}
function attList_(ms) {
  var o = ourAttachMsg_(ms); if (!o) return [];
  var tot = 0;
  return o.atts.filter(function (a) { tot += a.getSize(); return tot <= CFG.MAX_ATTACH_BYTES; });
}

/* ---------------- sync ---------------- */

function threadInfo_(t) {
  var ms = msgs_(t); if (!ms.length) return null;
  var last = ms[ms.length - 1], lastUs = null, lastThem = null;
  ms.forEach(function (m) { if (isUs_(m.getFrom())) lastUs = m; else lastThem = m; });
  var people = uniqNotUs_([].concat.apply([], ms.map(function (m) { return emails_(m.getFrom() + ',' + m.getTo() + ',' + m.getCc()); })));
  var att = attList_(ms);
  return {
    id: t.getId(), subj: t.getFirstMessageSubject() || '(no subject)', n: ms.length,
    firstMs: ms[0].getDate().getTime(), lastMs: last.getDate().getTime(), lastId: last.getId(),
    lastFrom: String(last.getFrom()).replace(/<.*>/, '').replace(/"/g, '').trim() || emails_(last.getFrom())[0] || '',
    lastFromUs: isUs_(last.getFrom()),
    lastUsMs: lastUs ? lastUs.getDate().getTime() : 0, lastThemMs: lastThem ? lastThem.getDate().getTime() : 0,
    snip: plain_(last, 280), people: people.slice(0, 12),
    att: att.map(function (a) { return a.getName(); }).slice(0, 10)
  };
}

function sync() {
  var me = me_(), cur = fb_('get', acctPath_() + '/threads') || {}, up = {}, seen = {}, ai = 0, aiErr = '';
  var threads = GmailApp.search('label:' + CFG.LABEL, 0, 200);
  threads.forEach(function (t) {
    var g = threadInfo_(t); if (!g) return;
    var id = g.id, c = cur[id] || {};
    seen[id] = 1;
    up[id + '/g'] = g;
    if (c.st === 'closed') {
      if (g.lastMs > (c.closedAt || 0) + 60000) { up[id + '/st'] = 'open'; up[id + '/reopenNote'] = 'New mail after closing'; }
      else { try { t.removeLabel(label_(CFG.LABEL)); t.addLabel(label_(CFG.CLOSED)); } catch (e) { } return; }
    } else if (!c.st || c.st === 'gone') up[id + '/st'] = 'open';
    var a = c.ai || {};
    var retryOk = !(a.errId === g.lastId && a.errAt && Date.now() - a.errAt < DAY);
    if (geminiKey_() && a.lastId !== g.lastId && retryOk && ai < CFG.AI_PER_RUN) {
      ai++;
      try { var r = analyze_(t, null); r.lastId = g.lastId; r.at = Date.now(); delete r.draft; up[id + '/ai'] = r; }
      catch (e) { aiErr = String(e.message || e); up[id + '/ai/errId'] = g.lastId; up[id + '/ai/errAt'] = Date.now(); up[id + '/ai/err'] = aiErr.slice(0, 200); }
    }
  });
  Object.keys(cur).forEach(function (id) {
    if (!seen[id] && (cur[id].st || 'open') === 'open') { up[id + '/st'] = 'gone'; up[id + '/goneAt'] = Date.now(); }
  });
  if (Object.keys(up).length) fb_('patch', acctPath_() + '/threads', up);
  var meta = { email: me.email, name: me.name, sync: Date.now(), quota: MailApp.getRemainingDailyQuota(), ver: CFG.VER, n: threads.length, ai: geminiKey_() ? (aiErr ? 'error: ' + aiErr.slice(0, 160) : 'ok') : 'no key' };
  fb_('patch', acctPath_() + '/meta', meta);
  return { n: threads.length, meta: meta };
}

/* ---------------- Gemini ---------------- */

function trail_(ms) {
  return ms.slice(-6).map(function (m) {
    return '[' + Utilities.formatDate(m.getDate(), 'Asia/Kolkata', 'dd-MMM-yyyy HH:mm') + '] ' + (isUs_(m.getFrom()) ? 'US (Sanya Pharma)' : 'THEM') +
      '\nFrom: ' + m.getFrom() + '\nTo: ' + m.getTo() + (m.getCc() ? '\nCc: ' + m.getCc() : '') +
      '\nAttachments: ' + (m.getAttachments({ includeInlineImages: false }).map(function (a) { return a.getName(); }).join(', ') || 'none') +
      '\n' + plain_(m, 2500);
  }).join('\n\n-----\n\n');
}

function sheetText_(blob) {
  var name = blob.getName(), f = null;
  if (/\.csv$/i.test(name)) return blob.getDataAsString().slice(0, 25000);
  try {
    f = Drive.Files.create({ name: 'tmp_followup_' + Date.now(), mimeType: 'application/vnd.google-apps.spreadsheet' }, blob);
    var ss = SpreadsheetApp.openById(f.id), out = [];
    ss.getSheets().slice(0, 4).forEach(function (sh) {
      var v = sh.getDataRange().getDisplayValues().slice(0, 150);
      out.push('## Sheet: ' + sh.getName());
      v.forEach(function (r) { var row = r.slice(0, 25).join(' | ').replace(/(\s\|\s)+$/, ''); if (row.replace(/[\s|]/g, '')) out.push(row); });
    });
    return out.join('\n').slice(0, 25000);
  } finally {
    if (f) { try { Drive.Files.remove(f.id); } catch (e) { try { Drive.Files.update({ trashed: true }, f.id); } catch (e2) { } } }
  }
}

function attParts_(ms) {
  var list = [], seen = {}, bytes = 0, notes = [];
  var last = ms[ms.length - 1];
  var push = function (a, tag) { var k = a.getName() + '|' + a.getSize(); if (!seen[k]) { seen[k] = 1; list.push([a, tag]); } };
  last.getAttachments({ includeInlineImages: false }).forEach(function (a) { push(a, 'latest mail'); });
  var o = ourAttachMsg_(ms); if (o) o.atts.forEach(function (a) { push(a, 'our earlier mail'); });
  var parts = [];
  list.slice(0, 8).forEach(function (x) {
    var a = x[0], name = a.getName(), type = a.getContentType() || '';
    try {
      if (/\.(xlsx|xls|xlsm|csv)$/i.test(name) || /sheet|excel|csv/i.test(type)) {
        parts.push({ text: 'ATTACHMENT (' + x[1] + '): ' + name + '\n' + sheetText_(a.copyBlob()) });
      } else if ((/pdf|image\//i.test(type)) && a.getSize() < 8e6 && bytes + a.getSize() < 14e6) {
        bytes += a.getSize();
        parts.push({ text: 'ATTACHMENT (' + x[1] + '): ' + name });
        parts.push({ inline_data: { mime_type: /pdf/i.test(type) ? 'application/pdf' : type, data: Utilities.base64Encode(a.getBytes()) } });
      } else notes.push(name);
    } catch (e) { notes.push(name + ' (could not read)'); }
  });
  if (notes.length) parts.push({ text: 'Other attachments (not read): ' + notes.join(', ') });
  return parts;
}

function gemini_(parts) {
  var key = geminiKey_(); if (!key) throw new Error('No Gemini key');
  var err = '';
  for (var i = 0; i < CFG.GEMINI_MODELS.length; i++) {
    var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + CFG.GEMINI_MODELS[i] + ':generateContent?key=' + key, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4 } })
    });
    var c = r.getResponseCode(), body = r.getContentText();
    if (c === 200) {
      var d = JSON.parse(body), ps = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
      var txt = ps.filter(function (p) { return !p.thought && p.text; }).map(function (p) { return p.text; }).join('');
      var m = txt.match(/\{[\s\S]*\}/);
      return JSON.parse(m ? m[0] : txt);
    }
    try { err = c + ' ' + JSON.parse(body).error.message; } catch (e) { err = c + ' ' + body.slice(0, 150); }
    if (c === 400 || c === 401 || c === 402 || c === 403) break;   // key / billing problem – other models won't help
  }
  throw new Error('Gemini ' + err);
}

/** n = reminder number to quote (null for sync analysis) */
function analyze_(t, n) {
  var ms = msgs_(t), last = ms[ms.length - 1];
  var lastUs = null; ms.forEach(function (m) { if (isUs_(m.getFrom())) lastUs = m; });
  var days = Math.floor((Date.now() - (lastUs || last).getDate().getTime()) / DAY);
  var att = attList_(ms).map(function (a) { return a.getName(); });
  var prompt =
    'You help Sanya Pharma (a pharma & FMCG distributor in Patna, Bihar) follow up on email threads about claims, reconciliations, credit notes and payments that are pending with the other party.\n' +
    'Today is ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd-MMM-yyyy') + '. Subject: "' + t.getFirstMessageSubject() + '".\n' +
    (n ? 'We are now sending reminder no. ' + n + '. Our last mail on this thread was ' + days + ' days ago.\n' : '') +
    (att.length ? 'Our reminder will re-attach these files: ' + att.join(', ') + '.\n' : 'No files will be attached.\n') +
    'Read the mail trail (oldest to newest) and the attachments, then return ONLY JSON with keys:\n' +
    ' "summary": one line (max 25 words) on what is pending and with whom,\n' +
    ' "party": counterparty company name,\n' +
    ' "type": one of "Claim","Reconciliation","Payment","Other",\n' +
    ' "amount": main pending amount in rupees as a number, or null,\n' +
    ' "pending": what exactly we are waiting for from them (short),\n' +
    ' "resolved": true if their latest mail says it is settled / CN issued / paid, else false,\n' +
    ' "draft": the reminder email body in English.\n' +
    'Draft rules: polite but firm Indian business tone, 60-150 words. Start with "Dear Sir/Madam," or "Dear <first name>," when the addressee is clear. ' +
    'Refer to specifics from the trail and attachments: claim / invoice / CN / debit note numbers, amounts in Indian format (Rs. 1,23,456), periods and dates, and what they last said. ' +
    'If they asked for something earlier, address it. Say how long it has been pending. ' + (att.length ? 'Mention the documents are attached again. ' : '') +
    'Ask for a specific action (CN / payment / confirmation / signed reconciliation) by a reasonable date. ' +
    'Do NOT add any sender name, designation, company name or signature; end the body with "Regards," only. Plain text, no markdown.\n\nMAIL TRAIL:\n' + trail_(ms);
  var parts = [{ text: prompt }].concat(attParts_(ms));
  var r = gemini_(parts);
  return {
    summary: String(r.summary || '').slice(0, 300), party: String(r.party || '').slice(0, 120),
    type: String(r.type || ''), amount: isFinite(+r.amount) && r.amount !== null ? +r.amount : null,
    pending: String(r.pending || '').slice(0, 300), resolved: !!r.resolved, draft: String(r.draft || '')
  };
}

function template_(t, n) {
  var ms = msgs_(t), lastUs = null;
  ms.forEach(function (m) { if (isUs_(m.getFrom())) lastUs = m; });
  var since = (lastUs || ms[0]).getDate();
  var days = Math.floor((Date.now() - since.getTime()) / DAY);
  var att = attList_(ms).length;
  return 'Dear Sir/Madam,\n\n' +
    'This is ' + (n ? 'reminder no. ' + n : 'a gentle reminder') + ' regarding the trailing mail "' + t.getFirstMessageSubject() + '", ' +
    'pending with you since ' + Utilities.formatDate(since, 'Asia/Kolkata', 'dd-MMM-yyyy') + ' (' + days + ' days).' +
    (att ? ' We are attaching the documents again for your ready reference.' : '') + '\n\n' +
    'Kindly look into the matter and share the credit note / settlement / your confirmation at the earliest.\n\nRegards,';
}

/* ---------------- draft & send ---------------- */

function liveThread_(id) {
  var t = GmailApp.getThreadById(String(id));
  if (!t) throw new Error('Thread not found in this account');
  if (!hasLabel_(t, CFG.LABEL)) throw new Error('Thread is not labelled ' + CFG.LABEL + ' – not allowed');
  return t;
}

function draft_(id, n) {
  var t = liveThread_(id), ms = msgs_(t), rc = recipients_(ms[ms.length - 1]);
  var out = { subject: t.getFirstMessageSubject(), to: rc.to, cc: rc.cc, att: attList_(ms).map(function (a) { return { name: a.getName(), size: a.getSize() }; }), ai: false };
  if (geminiKey_()) {
    try { var r = analyze_(t, n || null); out.draft = r.draft; out.summary = r.summary; out.resolved = r.resolved; out.ai = !!r.draft; }
    catch (e) { out.aiError = String(e.message || e); }
  } else out.aiError = 'No Gemini key';
  if (!out.draft) out.draft = template_(t, n);
  out.sig = !!me_().sig;
  return out;
}

function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function hdr_(s) { return /[^\x20-\x7e]/.test(s) ? '=?UTF-8?B?' + Utilities.base64Encode(s, Utilities.Charset.UTF_8) + '?=' : s; }
function b64lines_(s) { return s.replace(/(.{76})/g, '$1\r\n'); }

function send_(id, body, attach, mode, by) {
  body = String(body || '').trim();
  if (body.length < 10) throw new Error('Reminder text is empty');
  var me = me_(), t = liveThread_(id), ms = msgs_(t), last = ms[ms.length - 1], rc = recipients_(last);
  if (!rc.to.length) throw new Error('No outside recipient on the last mail');
  var need = rc.to.length + rc.cc.length;
  if (MailApp.getRemainingDailyQuota() < need) throw new Error('Daily Gmail send quota left is below ' + need + ' recipients');
  var subj = t.getFirstMessageSubject() || ''; if (!/^re:/i.test(subj)) subj = 'Re: ' + subj;
  var when = Utilities.formatDate(last.getDate(), 'Asia/Kolkata', "EEE, d MMM yyyy 'at' h:mm a");
  var html = '<div dir="ltr">' + esc_(body).replace(/\r?\n/g, '<br>') + '</div>' +
    (me.sig ? '<br><div class="gmail_signature">' + me.sig + '</div>' : '') +
    '<br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On ' + when + ', ' + esc_(last.getFrom()) + ' wrote:<br></div>' +
    '<blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">' + last.getBody() + '</blockquote></div>';
  var atts = attach ? attList_(ms) : [];
  var mid = last.getHeader('Message-ID') || '', refs = ((last.getHeader('References') || '') + ' ' + mid).trim();
  var B = 'fu' + Utilities.getUuid().replace(/-/g, '');
  var L = [
    'From: ' + (me.name ? hdr_(me.name) + ' ' : '') + '<' + me.email + '>',
    'To: ' + rc.to.join(', ')
  ];
  if (rc.cc.length) L.push('Cc: ' + rc.cc.join(', '));
  L.push('Subject: ' + hdr_(subj));
  if (mid) { L.push('In-Reply-To: ' + mid); L.push('References: ' + refs); }
  L.push('MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="' + B + '"', '',
    '--' + B, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    b64lines_(Utilities.base64Encode(html, Utilities.Charset.UTF_8)));
  atts.forEach(function (a) {
    var nm = hdr_(a.getName()).replace(/"/g, '');
    L.push('--' + B, 'Content-Type: ' + (a.getContentType() || 'application/octet-stream') + '; name="' + nm + '"',
      'Content-Disposition: attachment; filename="' + nm + '"', 'Content-Transfer-Encoding: base64', '',
      b64lines_(Utilities.base64Encode(a.getBytes())));
  });
  L.push('--' + B + '--', '');
  var raw = Utilities.base64EncodeWebSafe(Utilities.newBlob(L.join('\r\n')).getBytes());
  var sent = Gmail.Users.Messages.send({ raw: raw, threadId: t.getId() }, 'me');
  var log = { at: Date.now(), mode: mode, by: by || '', to: rc.to.join(', '), cc: rc.cc.join(', '), files: atts.length, msg: sent.id || '' };
  var up = {}; up['log/l' + log.at] = log;
  var g = threadInfo_(GmailApp.getThreadById(t.getId())); if (g) up.g = g;
  fb_('patch', acctPath_() + '/threads/' + t.getId(), up);
  return { sent: true, to: rc.to, cc: rc.cc, files: atts.length };
}

function setClosed_(id, closed, note, by) {
  var t = GmailApp.getThreadById(String(id)); if (!t) throw new Error('Thread not found');
  if (closed) { t.removeLabel(label_(CFG.LABEL)); t.addLabel(label_(CFG.CLOSED)); }
  else { t.removeLabel(label_(CFG.CLOSED)); t.addLabel(label_(CFG.LABEL)); }
  var up = closed ? { st: 'closed', closedAt: Date.now(), closeNote: note, closedBy: by } : { st: 'open', closedAt: null, reopenNote: 'Reopened by ' + by };
  fb_('patch', acctPath_() + '/threads/' + t.getId(), up);
  return { closed: closed };
}

/* ---------------- auto-send ---------------- */

function autoRun_() {
  var now = new Date(), dow = +Utilities.formatDate(now, 'Asia/Kolkata', 'u'), hr = +Utilities.formatDate(now, 'Asia/Kolkata', 'H');
  if (dow > 5 || hr < CFG.AUTO_FROM_HOUR || hr >= CFG.AUTO_TO_HOUR) return;
  var cur = fb_('get', acctPath_() + '/threads') || {}, done = 0;
  Object.keys(cur).forEach(function (id) {
    if (done >= CFG.AUTO_PER_RUN) return;
    var c = cur[id] || {}, cfg = c.cfg || {}, g = c.g || {};
    if ((c.st || 'open') !== 'open' || cfg.mode !== 'auto' || cfg.autoStopped) return;
    var left = cfg.autoLeft == null ? CFG.AUTO_MAX : +cfg.autoLeft;
    if (left <= 0) { fb_('patch', acctPath_() + '/threads/' + id + '/cfg', { autoStopped: true, autoLeft: 0 }); return; }
    if (!g.lastFromUs && cfg.resumeId !== g.lastId) return;             // party replied – waits for you
    var gap = (+cfg.gap || CFG.GAP_DAYS) * DAY;
    if (Date.now() - (g.lastMs || 0) < gap) return;
    try {
      var t = liveThread_(id), n = Object.keys(c.log || {}).length + 1, body = '';
      try { body = analyze_(t, n).draft; } catch (e) { }
      if (!body) body = template_(t, n);
      send_(id, body, true, 'auto', 'Auto');
      left--;
      fb_('patch', acctPath_() + '/threads/' + id + '/cfg', left <= 0 ? { autoLeft: 0, autoStopped: true } : { autoLeft: left });
      done++;
    } catch (e) {
      fb_('patch', acctPath_() + '/threads/' + id, { autoErr: String(e.message || e).slice(0, 200), autoErrAt: Date.now() });
    }
  });
}


/* ---------------- Airplaza OS scan (read-only) ----------------
 * apList: message ids matching a Gmail query, 100 per page (newest first).
 * apGet:  for up to 15 message ids – date, subject, from/to, plain body (cut) and PDF attachments (base64).
 * Nothing is changed in the mailbox. Parsing happens in the app (os.sanyapharma.com, Airplaza OS tab). */
function apList_(query, pageToken) {
  if (!query) throw new Error('No query');
  var opt = { q: query, maxResults: 100 };
  if (pageToken) opt.pageToken = pageToken;
  var r = Gmail.Users.Messages.list('me', opt);
  return { ids: (r.messages || []).map(function (m) { return m.id; }), next: r.nextPageToken || '', est: r.resultSizeEstimate || 0 };
}
function apGet_(ids) {
  // Gmail advanced API (Gmail.Users.*) – much higher limits than GmailApp
  if (ids.length > 15) throw new Error('Max 15 ids per call');
  var out = [];
  var pad = function (d) { d = String(d).replace(/-/g, '+').replace(/_/g, '/'); while (d.length % 4) d += '='; return d; };
  var dec = function (d) { return typeof d === 'string' ? Utilities.newBlob(Utilities.base64Decode(pad(d))).getDataAsString() : Utilities.newBlob(d).getDataAsString(); };
  var std = function (d) { return typeof d === 'string' ? pad(d) : Utilities.base64Encode(d); };
  ids.forEach(function (id) {
    try {
      var m = Gmail.Users.Messages.get('me', id, { format: 'full' });
      var h = {}; ((m.payload && m.payload.headers) || []).forEach(function (x) { h[x.name.toLowerCase()] = x.value; });
      var plain = '', html = '', atts = [];
      var walk = function (p) {
        if (!p) return;
        var mt = p.mimeType || '', fn = p.filename || '';
        if (fn && p.body && (/pdf/i.test(mt) || /\.pdf$/i.test(fn))) {
          if ((p.body.size || 0) > 3 * 1024 * 1024) atts.push({ name: fn, big: true });
          else {
            var d = p.body.data || (p.body.attachmentId ? Gmail.Users.Messages.Attachments.get('me', id, p.body.attachmentId).data : '');
            if (d) atts.push({ name: fn, b64: std(d) });
          }
        } else if (!fn && mt === 'text/plain' && p.body && p.body.data && !plain) plain = dec(p.body.data);
        else if (!fn && mt === 'text/html' && p.body && p.body.data && !html) html = dec(p.body.data);
        (p.parts || []).forEach(walk);
      };
      walk(m.payload);
      var body = plain || html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
      out.push({ id: id, t: +m.internalDate, sub: h.subject || '', from: h.from || '', to: (h.to || '') + ',' + (h.cc || ''),
                 body: String(body || '').slice(0, 4000), atts: atts });
    } catch (e) { out.push({ id: id, err: String(e && e.message || e) }); }
  });
  return { msgs: out };
}
