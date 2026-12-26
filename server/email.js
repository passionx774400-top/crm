'use strict';

const nodemailer = require('nodemailer');
const { cleanEnv } = require('./store');

function getEmailCredentials() {
  const user = cleanEnv(process.env.EMAIL_USER);
  const pass = cleanEnv(process.env.EMAIL_PASSWORD);
  const host = cleanEnv(process.env.EMAIL_HOST) || 'smtp.gmail.com';
  const port = Number(cleanEnv(process.env.EMAIL_PORT)) || 465;
  const secure = process.env.EMAIL_SECURE ? cleanEnv(process.env.EMAIL_SECURE) === 'true' : port === 465;
  const from = cleanEnv(process.env.EMAIL_FROM) || user;
  return { user, pass, host, port, secure, from, configured: Boolean(user && pass) };
}

function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

function getEmailStatus() {
  const cfg = getEmailCredentials();
  return {
    email_configured: cfg.configured,
    email_user_masked: cfg.configured ? maskEmail(cfg.user) : '',
    email_host: cfg.host,
    email_port: cfg.port
  };
}

function friendlyEmailError(err) {
  const msg = String(err?.message || err || 'Email sending failed');
  const code = err?.code || '';
  if (code === 'EAUTH' || /535|Invalid login|Username and Password not accepted|auth/i.test(msg)) {
    return 'Email authentication failed. Check EMAIL_USER and EMAIL_PASSWORD (for Gmail, use a 16-character App Password).';
  }
  if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') {
    return `Could not connect to SMTP server (${err?.address || 'mail host'}). Check EMAIL_HOST / EMAIL_PORT.`;
  }
  return `Email error: ${msg}`;
}

async function sendEmail({ to, subject, text, html }) {
  const cfg = getEmailCredentials();
  if (!cfg.configured) {
    throw new Error('Email is not configured. Set EMAIL_USER and EMAIL_PASSWORD in your environment variables.');
  }
  const recipient = String(to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new Error('Enter a valid recipient email address.');
  }
  const subj = String(subject || '').trim();
  if (!subj) throw new Error('Email subject is required.');

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 15000
  });

  try {
    const info = await transporter.sendMail({
      from: cfg.from,
      to: recipient,
      subject: subj,
      text: text || undefined,
      html: html || undefined
    });
    return { ok: true, to: recipient, subject: subj, messageId: info.messageId };
  } catch (err) {
    throw new Error(friendlyEmailError(err));
  }
}

module.exports = {
  getEmailStatus,
  sendEmail
};
