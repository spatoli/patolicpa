/**
 * Receives website form submissions from the Cloudflare Worker, logs each one
 * in a private Google Sheet, and emails a notice to the firm.
 *
 * Run setup() once, then deploy as a web app (Execute as: Me, Access: Anyone).
 * Keep the web app URL private: it goes in the Worker secret FORM_ENDPOINT.
 */
const NOTIFY_EMAIL = 'spatoli@patolicpa.com';
const FORM_NAMES = ['Contact', 'New Individual Client', 'New Business Client'];

function setup() {
  const sheet = getBook_();
  MailApp.sendEmail(NOTIFY_EMAIL, 'Website forms: setup worked',
    'Website form messages will come to this address.\n\nAll submissions are saved here:\n' + sheet.getUrl());
}

function getBook_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const book = SpreadsheetApp.create('Patoli Website Form Submissions');
  props.setProperty('SHEET_ID', book.getId());
  return book;
}

// Stop a submitted value from being run as a spreadsheet formula.
function safe_(value) {
  return /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    if (FORM_NAMES.indexOf(data.form) === -1 || !Array.isArray(data.fields)) {
      return reply_({ ok: false });
    }
    const fields = data.fields.map(function (f) { return [String(f[0]), String(f[1])]; });

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    let book;
    try {
      book = getBook_();
      let tab = book.getSheetByName(data.form);
      if (!tab) {
        tab = book.insertSheet(data.form);
        tab.appendRow(['Received'].concat(fields.map(function (f) { return f[0]; })));
        tab.setFrozenRows(1);
      }
      tab.appendRow([new Date()].concat(fields.map(function (f) { return safe_(f[1]); })));
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }

    // The submission is saved by now, so a mail problem must not report failure.
    try { notify_(data.form, fields, book.getUrl()); } catch (err) { console.error(err); }
    return reply_({ ok: true });
  } catch (err) {
    console.error(err);
    return reply_({ ok: false });
  }
}

function notify_(form, fields, url) {
  // Dates of birth and street addresses stay in the Sheet, out of email.
  const shown = fields.filter(function (f) {
    return f[1] && !/birth|^(address|city|state|zip)$/i.test(f[0]);
  });
  const find = function (re) {
    const hit = fields.filter(function (f) { return re.test(f[0]) && f[1]; })[0];
    return hit ? hit[1] : '';
  };
  const name = find(/^(name|taxpayer name|business name)$/i).replace(/[\r\n]+/g, ' ');
  const email = find(/^(email|taxpayer email)$/i);
  const message = {
    to: NOTIFY_EMAIL,
    subject: 'Website: ' + form + (name ? ' - ' + name : ''),
    body: shown.map(function (f) { return f[0] + ': ' + f[1]; }).join('\n') +
      '\n\nFull submission: ' + url,
  };
  if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) message.replyTo = email;
  MailApp.sendEmail(message);
}

function reply_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
