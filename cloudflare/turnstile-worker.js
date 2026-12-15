/**
 * Turnstile-verified proxy between the patolicpa.com forms and the firm's
 * own form receiver (form-receiver.gs), which logs and emails each submission.
 *
 * Routes (all POST, multipart or urlencoded form bodies):
 *   /submit             contact form
 *   /submit/individual  new individual client intake
 *   /submit/business    new business client intake
 *
 * Secret bindings required: TURNSTILE_SECRET, FORM_ENDPOINT (receiver web app URL)
 */

const ALLOWED_ORIGINS = [
  'https://patolicpa.com',
  'https://www.patolicpa.com',
  'http://localhost:4321',
];

const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const TEXT_MAX = 300;
const LONG_TEXT_MAX = 5000;

const text = (key, required = false, max = TEXT_MAX) => ({ key, required, type: 'text', max });
const longText = (key, required = false) => ({ key, required, type: 'text', max: LONG_TEXT_MAX });
const date = (key, required = false) => ({ key, required, type: 'date' });
const choice = (key, options, required = false) => ({ key, required, type: 'choice', options });
const checkboxes = (key, options, required = false) => ({ key, required, type: 'checkboxes', options });

const FORMS = {
  '/submit': {
    name: 'Contact',
    fields: [
      ['Name', text('entry.807866370', true)],
      ['Email', text('entry.837588410', true)],
      ['Phone', text('entry.435000044')],
      ['Message', longText('entry.603333347', true)],
    ],
  },
  '/submit/individual': {
    name: 'New Individual Client',
    fields: [
      ['Filing status', choice('entry.34271753', ['Single', 'Married filing jointly', 'Married filing separately', 'Head of Household', 'Qualifying Surviving Spouse', 'Unsure'], true)],
      ['More than one state', choice('entry.899960226', ['Yes, I need to file in more than one state'])],
      ['Taxpayer name', text('entry.1188523742', true)],
      ['Taxpayer date of birth', date('entry.520230671', true)],
      ['Taxpayer occupation', text('entry.415572170', true)],
      ['Spouse name', text('entry.1428231473')],
      ['Spouse date of birth', date('entry.1177470525')],
      ['Spouse occupation', text('entry.1119238828')],
      ['Address', text('entry.1081073742', true)],
      ['City', text('entry.591580004', true)],
      ['State', text('entry.1950372971')],
      ['ZIP', text('entry.1985439352')],
      ['Taxpayer phone', text('entry.1304892919', true)],
      ['Taxpayer email', text('entry.255512335', true)],
      ['Spouse phone', text('entry.1163791718')],
      ['Spouse email', text('entry.540594178')],
      ['Dependents', choice('entry.1148722232', ['0', '1', '2', '3', '4+'], true)],
      ['Notes', longText('entry.1172336037')],
    ],
  },
  '/submit/business': {
    name: 'New Business Client',
    fields: [
      ['Entity type', choice('entry.1060108075', ['Corporation', 'S-Corp', 'Partnership', 'LLC', 'Sole Proprietorship', 'Nonprofit', 'Unsure'], true)],
      ['Partnership type', choice('entry.1545952302', ['General Partnership', 'Limited Partnership', 'Limited Liability Partnership', 'Limited Liability Company', 'Foreign Partnership', 'Other'])],
      ['Business name', text('entry.564355504', true)],
      ['DBA', text('entry.240377413')],
      ['Primary contact', text('entry.1758505165', true)],
      ['Address', text('entry.948455584', true)],
      ['City', text('entry.444002907', true)],
      ['State', text('entry.1846349346')],
      ['ZIP', text('entry.521316135')],
      ['Phone', text('entry.1291336900', true)],
      ['Email', text('entry.792393476', true)],
      ['Services requested', checkboxes('entry.1338849861', ['Audit or Review', 'Accounting', 'Tax', 'Other', 'Accounting Services / Bookkeeping', 'Consulting / Advisory'], true)],
      ['Additional details', longText('entry.1411316858')],
    ],
  },
};

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(request),
    },
  });
}

function field(formData, name) {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Validate one submitted field against its spec. Returns its text (empty for
 * a blank optional field), or null when the value is invalid.
 */
function readField(spec, formData) {
  if (spec.type === 'checkboxes') {
    const values = formData
      .getAll(spec.key)
      .filter((v) => typeof v === 'string')
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) return spec.required ? null : '';
    return values.every((v) => spec.options.includes(v)) ? values.join(', ') : null;
  }

  const value = field(formData, spec.key);
  if (!value) return spec.required ? null : '';

  if (spec.type === 'text') return value.length <= spec.max ? value : null;
  if (spec.type === 'choice') return spec.options.includes(value) ? value : null;
  if (spec.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      // Preflight. Headers are empty of Allow-Origin for disallowed origins,
      // which is enough for the browser to block the real request.
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const form = FORMS[url.pathname];
    if (!form) {
      return json(request, 404, { ok: false, error: 'not_found' });
    }

    if (request.method !== 'POST') {
      return json(request, 405, { ok: false, error: 'method_not_allowed' });
    }

    // Hard origin rejection: refuse before any work happens. Browser bots
    // carry a real Origin; non-browser bots must at least spoof an allowed one.
    const origin = request.headers.get('Origin');
    if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
      return json(request, 403, { ok: false, error: 'forbidden_origin' });
    }

    let formData;
    try {
      formData = await request.formData();
    } catch {
      return json(request, 400, { ok: false, error: 'invalid_request' });
    }

    const token = field(formData, 'cf-turnstile-response');
    if (!token) {
      return json(request, 403, { ok: false, error: 'verification_failed' });
    }

    const verifyBody = new URLSearchParams({
      secret: env.TURNSTILE_SECRET,
      response: token,
    });

    const remoteIp = request.headers.get('CF-Connecting-IP');
    if (remoteIp) verifyBody.set('remoteip', remoteIp);

    let verification;
    try {
      const verifyRes = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: verifyBody,
      });
      verification = await verifyRes.json();
    } catch {
      return json(request, 403, { ok: false, error: 'verification_failed' });
    }

    if (!verification || verification.success !== true) {
      return json(request, 403, { ok: false, error: 'verification_failed' });
    }

    const fields = [];
    for (const [label, spec] of form.fields) {
      const value = readField(spec, formData);
      if (value === null) {
        return json(request, 400, { ok: false, error: 'invalid_input' });
      }
      fields.push([label, value]);
    }

    // The receiver replies through a redirect, which fetch follows. Only its
    // own "ok" counts: an error page can also come back with status 200.
    try {
      const res = await fetch(env.FORM_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ form: form.name, fields }),
      });
      const result = await res.json();
      if (result.ok !== true) throw new Error('receiver rejected submission');
    } catch (err) {
      console.error(err);
      return json(request, 502, { ok: false, error: 'upstream_error' });
    }

    return json(request, 200, { ok: true });
  },
};
