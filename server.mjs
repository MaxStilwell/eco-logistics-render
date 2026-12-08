import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';

const MAX_CV_SIZE = 5 * 1024 * 1024;
const publicDirectory = fileURLToPath(new URL('./dist/', import.meta.url));

export function createApp({ env = process.env, sendRequest = fetch } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (env.RENDER === 'true') app.set('trust proxy', 1);

  const ready = Boolean(env.RESEND_API_KEY && env.FORM_FROM && env.FORM_TO);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_CV_SIZE, files: 1, fields: 5, fieldSize: 12 * 1024, parts: 8 }
  });

  app.use((_request, response, next) => {
    response.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    });
    next();
  });
  app.get('/health', (_request, response) => response.send('OK'));
  app.use('/api/forms', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/forms/status', (_request, response) => response.json({ ready }));

  const limitSubmissions = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Too many attempts. Please wait a few minutes before trying again.' }
  });

  function checkRequest(request, response, next) {
    if (!ready) return response.status(503).json({ message: 'This form is temporarily unavailable.' });
    const origin = request.get('Origin');
    if (origin && origin !== `${request.protocol}://${request.get('Host')}`) {
      return response.status(403).json({ message: 'Please submit the form from this website.' });
    }
    if (!request.is('multipart/form-data')) {
      return response.status(415).json({ message: 'Please use the form on this website.' });
    }
    next();
  }

  app.post('/api/forms/contact', limitSubmissions, checkRequest, upload.none(), (request, response) => {
    const name = field(request.body, 'name', 100);
    const email = field(request.body, 'email', 254);
    const message = field(request.body, 'message', 3000);
    if (!name || !validEmail(email) || !message || !emptyHoneypot(request.body)) {
      return response.status(400).json({ message: 'Please enter your name, a valid email address and a message.' });
    }
    return deliver(response, {
      subject: 'Website enquiry',
      reply_to: email,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`
    });
  });

  app.post('/api/forms/application', limitSubmissions, checkRequest, upload.single('cv'), (request, response) => {
    const name = field(request.body, 'name', 100);
    const email = field(request.body, 'email', 254);
    const experience = field(request.body, 'experience', 1600);
    if (!name || !validEmail(email) || !experience || request.body?.workEligibility !== 'yes' || !emptyHoneypot(request.body)) {
      return response.status(400).json({ message: 'Please complete each field and confirm your eligibility to work on a self-employed basis in the UK.' });
    }

    const cv = request.file;
    if (!isPdf(cv)) {
      return response.status(400).json({ message: 'Please upload a valid PDF CV of up to 5 MB.' });
    }
    return deliver(response, {
      subject: 'Electric cargo rider application',
      reply_to: email,
      text: `Name: ${name}\nEmail: ${email}\nConfirmed eligible to work on a self-employed basis in the UK.\n\n${experience}`,
      attachments: [{ filename: 'rider-cv.pdf', content: cv.buffer.toString('base64') }]
    });
  });

  app.use(express.static(publicDirectory, { maxAge: '5m' }));

  app.use((error, _request, response, _next) => {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return response.status(413).json({ message: 'Please upload a PDF CV of up to 5 MB.' });
    }
    return response.status(400).json({ message: 'We couldn’t read this submission. Please check the form and try again.' });
  });

  async function deliver(response, details) {
    const body = JSON.stringify({ from: env.FORM_FROM, to: [env.FORM_TO], ...details });
    const idempotencyKey = createHash('sha256').update(body).digest('hex');
    try {
      const result = await sendRequest('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey
        },
        body,
        signal: AbortSignal.timeout(12000)
      });
      if (!result.ok) {
        console.error('Form email was rejected by the delivery service', result.status);
        return response.status(502).json({ message: 'We couldn’t send this. Please try again shortly.' });
      }
      return response.status(200).json({ ok: true });
    } catch {
      console.error('The form email delivery service could not be reached');
      return response.status(502).json({ message: 'We couldn’t confirm it was sent. Please try again shortly.' });
    }
  }

  return app;
}

function field(body, name, max) {
  if (typeof body?.[name] !== 'string') return '';
  const value = body[name].trim();
  return value.length <= max ? value : '';
}

function validEmail(email) {
  const address = /^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/i;
  return address.test(email);
}

function emptyHoneypot(body) {
  return body.website === '' || body.website === undefined;
}

function isPdf(file) {
  if (!file || !file.originalname.toLowerCase().endsWith('.pdf')) return false;
  const { buffer } = file;
  return buffer.subarray(0, 5).toString() === '%PDF-' && buffer.subarray(-2048).includes('%%EOF');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1';
  const port = Number(process.env.PORT || 8143);
  createApp().listen(port, host, () => console.log(`Eco Logistics Group listening on http://${host}:${port}`));
}
