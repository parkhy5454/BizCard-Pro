// ------------------------------------------------------------------
// 📨 동의 기반 안내 메일 자동 발송 - 서버 부분
// [추가] server.ts에서 registerMarketingMail(app, deps)로 한 번 연결한다.
//
// 안전장치 (둘 다 켜져야 실제로 나간다):
//  1) 환경변수 MARKETING_MAIL_ENABLED=true   ← 서버 전체 스위치 (기본: 꺼짐)
//  2) 화면에서 캠페인 "자동 발송 켜기"        ← 캠페인 스위치 (기본: 꺼짐)
// 둘 중 하나라도 꺼져 있으면 미리보기만 되고 메일은 한 통도 나가지 않는다.
//
// 보내는 메일 계정(주소·방법·비밀번호)은 화면에서 사용자가 직접 정한다(아래 SenderConfig).
// 한 사람씩 따로 보내서 받는 사람끼리 주소가 보이지 않는다.
// 환경변수: MARKETING_MAIL_ENABLED, CRON_SECRET, APP_BASE_URL,
//           MARKETING_SECRET_KEY(선택: 비밀번호 암호화 키, 없으면 CRON_SECRET으로 만든다)
// ------------------------------------------------------------------
import express from 'express';
import crypto from 'crypto';
import type { Pool } from 'pg';
import {
  MarketingCampaign, MarketingConsent, MarketingSettings, RecipientCandidate,
  defaultCampaign, ensureAdSubject, escapeHtml, isValidEmail, kstParts, needsReconfirm,
  normalizeEmail, pickRecipients, sendWindowBlockers, settingsMissing, buildMarketingHtml,
  DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_PRIORITY_KEYWORDS
} from './src/marketingMail.js';

interface MinimalUser {
  id: string;
  email: string;
  name?: string;
  type?: string;
  role?: string;
}

interface ContactLike {
  email?: string;
  name?: string;
  company?: string;
  title?: string;
  department?: string;
}

export interface MarketingMailDeps {
  pool: Pool;
  isDbConfigured: boolean;
  findUser: (userId: string) => MinimalUser | undefined;
  scopeIdForUser: (user: MinimalUser) => string;
  getContacts: (scopeId: string) => Promise<ContactLike[]>;
  appBaseUrl: string;
}

export const MARKETING_CRON_PATH = '/api/marketing/run-scheduled';

const nowIso = () => new Date().toISOString();
const randomToken = () => crypto.randomBytes(24).toString('base64url');

function globalSendEnabled(): boolean {
  return process.env.MARKETING_MAIL_ENABLED === 'true';
}
// ---------------- 보내는 메일 계정 (사용자가 직접 지정) ----------------
// [추가] 보내는 주소와 발송 방법은 화면에서 사용자가 직접 정한다.
//  - brevo: Brevo(무료 하루 300통) API 키 + Brevo에서 인증한 발신 주소. Render 무료 서버에서도 된다.
//  - smtp : 다음·네이버·회사 메일 등의 SMTP 서버. Render 무료 서버는 SMTP 포트를 막아서
//           유료 서버(또는 다른 서버)로 옮겨야 실제로 나간다. 연결 확인 버튼으로 미리 알 수 있다.
// API 키와 비밀번호는 DB에 암호화해서 저장하고, 화면에는 절대 다시 내려주지 않는다.
export interface SenderConfig {
  provider: 'brevo' | 'smtp' | '';
  fromEmail: string;
  fromName: string;
  brevoKeyEnc?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassEnc?: string;
  verifiedAt?: string;   // 마지막으로 연결 확인에 성공한 시각
}

function secretKey(): Buffer | null {
  const raw = process.env.MARKETING_SECRET_KEY || process.env.CRON_SECRET || '';
  if (raw.length < 16) return null;
  return crypto.createHash('sha256').update(`bizpro-marketing-sender:${raw}`).digest();
}
export function encryptSecret(plain: string): string {
  const key = secretKey();
  if (!key) throw new Error('서버 암호화 키(MARKETING_SECRET_KEY 또는 CRON_SECRET)가 없어서 비밀번호를 저장할 수 없어요.');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}
export function decryptSecret(stored?: string): string {
  if (!stored) return '';
  const key = secretKey();
  const [v, iv, tag, data] = stored.split(':');
  if (!key || v !== 'v1' || !iv || !tag || !data) return '';
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch { return ''; }
}

export function senderProblems(s?: SenderConfig): string[] {
  if (!s || !s.provider) return ['보내는 메일 계정이 아직 설정되지 않았어요.'];
  const out: string[] = [];
  if (!isValidEmail(s.fromEmail)) out.push('보내는 메일 주소를 확인해 주세요.');
  if (s.provider === 'brevo' && !decryptSecret(s.brevoKeyEnc)) out.push('Brevo API 키가 없어요.');
  if (s.provider === 'smtp') {
    if (!s.smtpHost || !s.smtpPort) out.push('SMTP 서버 주소와 포트가 없어요.');
    if (!s.smtpUser || !decryptSecret(s.smtpPassEnc)) out.push('SMTP 아이디나 비밀번호가 없어요.');
  }
  return out;
}

export function senderPublic(s?: SenderConfig) {
  return {
    provider: s?.provider || '', fromEmail: s?.fromEmail || '', fromName: s?.fromName || '',
    smtpHost: s?.smtpHost || '', smtpPort: s?.smtpPort || 465, smtpSecure: s?.smtpSecure !== false, smtpUser: s?.smtpUser || '',
    hasBrevoKey: Boolean(decryptSecret(s?.brevoKeyEnc)), hasSmtpPass: Boolean(decryptSecret(s?.smtpPassEnc)),
    verifiedAt: s?.verifiedAt || ''
  };
}

interface SendOpts {
  to: string; toName?: string; subject: string; html: string; replyTo?: string;
  headers?: Record<string, string>;
}

async function sendViaSender(sender: SenderConfig | undefined, opts: SendOpts): Promise<string | undefined> {
  const problems = senderProblems(sender);
  if (problems.length) throw new Error(problems.join(' '));
  const s = sender as SenderConfig;
  if (s.provider === 'smtp') {
    const nodemailer = (await import('nodemailer')).default;
    const t = nodemailer.createTransport({
      host: s.smtpHost, port: s.smtpPort, secure: s.smtpSecure !== false,
      auth: { user: s.smtpUser, pass: decryptSecret(s.smtpPassEnc) },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000
    });
    const info = await t.sendMail({
      from: { name: s.fromName || s.fromEmail, address: s.fromEmail },
      to: opts.toName ? { name: opts.toName, address: opts.to } : opts.to,
      subject: opts.subject, html: opts.html,
      replyTo: opts.replyTo && isValidEmail(opts.replyTo) ? opts.replyTo : undefined,
      headers: opts.headers
    });
    return info.messageId;
  }
  const payload: Record<string, unknown> = {
    sender: { name: s.fromName || s.fromEmail, email: s.fromEmail },
    to: [{ email: opts.to, name: opts.toName || opts.to }],
    subject: opts.subject,
    htmlContent: opts.html
  };
  if (opts.replyTo && isValidEmail(opts.replyTo)) payload.replyTo = { email: opts.replyTo };
  if (opts.headers) payload.headers = opts.headers;
  // MARKETING_BREVO_URL은 로컬 테스트 때 가짜 메일 서버로 돌리기 위한 값이다(운영에서는 비워 둔다).
  const res = await fetch(process.env.MARKETING_BREVO_URL || 'https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': decryptSecret(s.brevoKeyEnc), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Brevo 발송 실패 (${res.status}): ${t.slice(0, 300)}`);
  }
  const body = await res.json().catch(() => ({} as { messageId?: string }));
  return (body as { messageId?: string }).messageId;
}

// 메일을 보내지 않고 연결(로그인)만 확인한다.
async function verifySender(s: SenderConfig): Promise<void> {
  const problems = senderProblems(s);
  if (problems.length) throw new Error(problems.join(' '));
  if (s.provider === 'smtp') {
    const nodemailer = (await import('nodemailer')).default;
    const t = nodemailer.createTransport({
      host: s.smtpHost, port: s.smtpPort, secure: s.smtpSecure !== false,
      auth: { user: s.smtpUser, pass: decryptSecret(s.smtpPassEnc) },
      connectionTimeout: 15000, greetingTimeout: 15000
    });
    await t.verify();
    return;
  }
  const url = (process.env.MARKETING_BREVO_URL || 'https://api.brevo.com/v3/smtp/email').replace(/\/smtp\/email$/, '/senders');
  const res = await fetch(url, { headers: { 'api-key': decryptSecret(s.brevoKeyEnc), Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Brevo API 키를 확인해 주세요 (${res.status}).`);
  const body = await res.json().catch(() => ({})) as { senders?: { email?: string; active?: boolean }[] };
  const ok = (body.senders || []).some((x) => normalizeEmail(x.email) === normalizeEmail(s.fromEmail) && x.active !== false);
  if (!ok) throw new Error(`${s.fromEmail} 주소가 Brevo의 인증된 발신 주소 목록에 없어요. Brevo에서 먼저 발신 주소를 인증해 주세요.`);
}

// ---------------- 공개 페이지(로그인 없이 보는 화면) ----------------
function page(title: string, inner: string): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="robots" content="noindex"></head>
<body style="margin:0;background:#f8fafc;font-family:'Malgun Gothic',sans-serif;color:#0f172a;">
<div style="max-width:480px;margin:40px auto;padding:28px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;">
<h1 style="font-size:20px;margin:0 0 16px;">${escapeHtml(title)}</h1>${inner}</div></body></html>`;
}
const btn = 'display:inline-block;padding:12px 22px;background:#4f46e5;color:#fff;border:0;border-radius:10px;font-weight:bold;font-size:15px;cursor:pointer;';
const input = 'width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:15px;margin:4px 0 12px;';

function clientIp(req: express.Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '';
}

// 아주 단순한 IP별 제한(공개 동의 신청 남용 방지): 10분에 5번
const formHits = new Map<string, number[]>();
function tooManyRequests(ip: string): boolean {
  const now = Date.now();
  const list = (formHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  formHits.set(ip, list);
  if (formHits.size > 5000) formHits.clear();
  return list.length > 5;
}

export function registerMarketingMail(app: express.Express, deps: MarketingMailDeps) {
  const { pool } = deps;
  const base = deps.appBaseUrl.replace(/\/$/, '');

  // ---------------- DB ----------------
  let ready: Promise<void> | null = null;
  function ensureTables(): Promise<void> {
    if (!deps.isDbConfigured) return Promise.reject(new Error('데이터베이스가 설정되지 않았습니다.'));
    if (!ready) {
      ready = pool.query(`
        CREATE TABLE IF NOT EXISTS marketing_settings (
          scope_id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS marketing_consents (
          scope_id TEXT NOT NULL, email TEXT NOT NULL, data JSONB NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (scope_id, email));
        CREATE INDEX IF NOT EXISTS marketing_consents_token ON marketing_consents ((data->>'token'));
        CREATE INDEX IF NOT EXISTS marketing_consents_confirm ON marketing_consents ((data->>'confirmToken'));
        CREATE TABLE IF NOT EXISTS marketing_campaigns (
          scope_id TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (scope_id, id));
        CREATE TABLE IF NOT EXISTS marketing_send_log (
          id BIGSERIAL PRIMARY KEY, scope_id TEXT NOT NULL, campaign_id TEXT NOT NULL, email TEXT NOT NULL,
          status TEXT NOT NULL, error TEXT, message_id TEXT, kst_date TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
        CREATE UNIQUE INDEX IF NOT EXISTS marketing_send_once ON marketing_send_log (scope_id, campaign_id, email)
          WHERE status IN ('sending','sent');
      `).then(() => undefined).catch((e) => { ready = null; throw e; });
    }
    return ready;
  }

  type StoredSettings = MarketingSettings & { sender?: SenderConfig };
  async function getSettings(scopeId: string): Promise<StoredSettings> {
    await ensureTables();
    const { rows } = await pool.query('SELECT data FROM marketing_settings WHERE scope_id=$1', [scopeId]);
    if (rows.length) return rows[0].data as StoredSettings;
    const fresh: MarketingSettings = {
      consentKey: randomToken().slice(0, 16), senderName: '', senderCompany: '', senderAddress: '', senderPhone: '', replyTo: ''
    };
    await pool.query('INSERT INTO marketing_settings (scope_id, data) VALUES ($1,$2) ON CONFLICT (scope_id) DO NOTHING', [scopeId, JSON.stringify(fresh)]);
    const again = await pool.query('SELECT data FROM marketing_settings WHERE scope_id=$1', [scopeId]);
    return again.rows[0].data as StoredSettings;
  }
  async function saveSettings(scopeId: string, s: StoredSettings) {
    await pool.query(
      'INSERT INTO marketing_settings (scope_id, data) VALUES ($1,$2) ON CONFLICT (scope_id) DO UPDATE SET data=$2, updated_at=CURRENT_TIMESTAMP',
      [scopeId, JSON.stringify(s)]
    );
  }
  async function scopeByConsentKey(key: string): Promise<{ scopeId: string; settings: StoredSettings } | null> {
    if (!key || key.length > 64) return null;
    await ensureTables();
    const { rows } = await pool.query("SELECT scope_id, data FROM marketing_settings WHERE data->>'consentKey'=$1", [key]);
    return rows.length ? { scopeId: rows[0].scope_id, settings: rows[0].data } : null;
  }

  async function getCampaign(scopeId: string): Promise<MarketingCampaign> {
    await ensureTables();
    const { rows } = await pool.query("SELECT data FROM marketing_campaigns WHERE scope_id=$1 AND id='default'", [scopeId]);
    return rows.length ? (rows[0].data as MarketingCampaign) : defaultCampaign(nowIso());
  }
  async function saveCampaign(scopeId: string, c: MarketingCampaign) {
    await pool.query(
      'INSERT INTO marketing_campaigns (scope_id, id, data) VALUES ($1,$2,$3) ON CONFLICT (scope_id, id) DO UPDATE SET data=$3, updated_at=CURRENT_TIMESTAMP',
      [scopeId, c.id, JSON.stringify(c)]
    );
  }

  async function listConsents(scopeId: string): Promise<MarketingConsent[]> {
    await ensureTables();
    const { rows } = await pool.query('SELECT data FROM marketing_consents WHERE scope_id=$1 ORDER BY email', [scopeId]);
    return rows.map((r) => r.data as MarketingConsent);
  }
  async function getConsent(scopeId: string, email: string): Promise<MarketingConsent | null> {
    const { rows } = await pool.query('SELECT data FROM marketing_consents WHERE scope_id=$1 AND email=$2', [scopeId, email]);
    return rows.length ? (rows[0].data as MarketingConsent) : null;
  }
  async function saveConsent(scopeId: string, c: MarketingConsent) {
    await pool.query(
      'INSERT INTO marketing_consents (scope_id, email, data) VALUES ($1,$2,$3) ON CONFLICT (scope_id, email) DO UPDATE SET data=$3, updated_at=CURRENT_TIMESTAMP',
      [scopeId, c.email, JSON.stringify(c)]
    );
  }
  async function findConsentByToken(field: 'token' | 'confirmToken', token: string): Promise<{ scopeId: string; consent: MarketingConsent } | null> {
    if (!token || token.length > 80) return null;
    await ensureTables();
    const { rows } = await pool.query(`SELECT scope_id, data FROM marketing_consents WHERE data->>'${field}'=$1`, [token]);
    return rows.length ? { scopeId: rows[0].scope_id, consent: rows[0].data } : null;
  }

  // ---------------- 관리자 확인 ----------------
  function requireOwner(req: express.Request, res: express.Response): { user: MinimalUser; scopeId: string } | null {
    const uid = req.headers['x-user-id'] as string | undefined;
    const user = uid ? deps.findUser(uid) : undefined;
    // 개인 회원은 본인, 회사 회원은 관리자만 쓸 수 있다.
    if (!user || !(user.type === 'individual' || user.role === 'admin')) {
      res.status(403).json({ error: '관리자만 쓸 수 있는 화면입니다.' });
      return null;
    }
    if (!deps.isDbConfigured) {
      res.status(503).json({ error: '데이터베이스가 설정되지 않았습니다.' });
      return null;
    }
    return { user, scopeId: deps.scopeIdForUser(user) };
  }

  const urlencoded = express.urlencoded({ extended: false, limit: '20kb' });

  // ---------------- 공개: 수신 동의 신청 ----------------
  app.get('/mail/consent/:key', async (req, res) => {
    try {
      const found = await scopeByConsentKey(req.params.key);
      if (!found) return res.status(404).send(page('페이지를 찾을 수 없어요', '<p>주소를 다시 확인해 주세요.</p>'));
      const s = found.settings;
      const company = escapeHtml(s.senderCompany || '보내는 회사');
      res.send(page(`${company} 안내 메일 받기`, `
<p style="font-size:14px;color:#475569;line-height:1.6;">${company}의 기술 세미나·제품 소식 등 <b>광고성 정보</b>를 이메일로 받으실지 선택해 주세요. 신청 후 받은 확인 메일의 버튼을 누르면 완료됩니다.</p>
<form method="post" action="/mail/consent/${escapeHtml(req.params.key)}">
  <label style="font-size:14px;">이메일 (필수)<input style="${input}" type="email" name="email" required maxlength="254"></label>
  <label style="font-size:14px;">이름<input style="${input}" name="name" maxlength="60"></label>
  <label style="font-size:14px;">회사명<input style="${input}" name="company" maxlength="100"></label>
  <div style="font-size:13px;color:#475569;background:#f1f5f9;border-radius:10px;padding:12px;margin-bottom:12px;line-height:1.6;">
    <b>개인정보 수집·이용 안내</b><br>
    수집 항목: 이메일, 이름, 회사명<br>
    이용 목적: 세미나·제품 안내 메일 발송<br>
    보유 기간: 수신거부 또는 동의 철회 시까지<br>
    동의하지 않으셔도 불이익은 없으며, 메일 하단 수신거부로 언제든 철회할 수 있어요.
  </div>
  <label style="display:block;font-size:14px;margin-bottom:8px;"><input type="checkbox" name="agree_privacy" value="yes" required> 개인정보 수집·이용에 동의합니다 (필수)</label>
  <label style="display:block;font-size:14px;margin-bottom:16px;"><input type="checkbox" name="agree_ads" value="yes" required> 이메일로 광고성 정보 수신에 동의합니다 (필수)</label>
  <input type="text" name="website" value="" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;" aria-hidden="true">
  <button type="submit" style="${btn}">신청하기</button>
</form>`));
    } catch (e) {
      console.error('[marketing] consent page', e);
      res.status(500).send(page('잠시 후 다시 시도해 주세요', '<p>일시적인 오류가 생겼어요.</p>'));
    }
  });

  app.post('/mail/consent/:key', urlencoded, async (req, res) => {
    try {
      const done = page('확인 메일을 보냈어요', '<p style="line-height:1.6;">입력하신 주소로 확인 메일을 보냈어요. 메일의 <b>수신 동의 확인</b> 버튼을 누르면 신청이 끝나요. 메일이 안 보이면 스팸함도 확인해 주세요.</p>');
      const found = await scopeByConsentKey(req.params.key);
      if (!found) return res.status(404).send(page('페이지를 찾을 수 없어요', '<p>주소를 다시 확인해 주세요.</p>'));
      if (req.body?.website) return res.send(done); // 자동 입력 로봇
      const ip = clientIp(req);
      if (tooManyRequests(ip)) return res.status(429).send(page('잠시 후 다시 시도해 주세요', '<p>요청이 너무 많아요.</p>'));
      const email = normalizeEmail(req.body?.email);
      if (!isValidEmail(email)) return res.status(400).send(page('이메일을 확인해 주세요', '<p>올바른 이메일 주소를 입력해 주세요.</p>'));
      if (req.body?.agree_privacy !== 'yes' || req.body?.agree_ads !== 'yes') {
        return res.status(400).send(page('동의가 필요해요', '<p>두 항목에 모두 직접 체크해 주셔야 신청돼요.</p>'));
      }
      const existing = await getConsent(found.scopeId, email);
      if (existing?.status === 'consented') return res.send(done);
      const t = nowIso();
      const consent: MarketingConsent = {
        ...(existing || { email, token: randomToken(), createdAt: t, source: 'web_form' as const }),
        email,
        name: String(req.body?.name || '').slice(0, 60) || existing?.name,
        company: String(req.body?.company || '').slice(0, 100) || existing?.company,
        status: 'pending',
        source: 'web_form',
        confirmToken: randomToken(),
        confirmTokenExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        consentIp: ip,
        consentUserAgent: String(req.headers['user-agent'] || '').slice(0, 300),
        updatedAt: t
      } as MarketingConsent;
      await saveConsent(found.scopeId, consent);
      // 본인이 신청한 확인 메일이라 광고 내용은 넣지 않는다.
      if (senderProblems(found.settings.sender).length === 0) {
        const link = `${base}/mail/confirm?t=${encodeURIComponent(consent.confirmToken!)}`;
        const company = escapeHtml(found.settings.senderCompany || '');
        sendViaSender(found.settings.sender, {
          to: email,
          toName: consent.name,
          subject: `${found.settings.senderCompany || ''} 안내 메일 수신 동의 확인`.trim(),
          html: `<div style="font-family:'Malgun Gothic',sans-serif;padding:24px;color:#111;line-height:1.6;">
<p>${company} 안내 메일 수신을 신청하셨어요. 본인이 맞으면 아래 버튼을 눌러 확인해 주세요.</p>
<p><a href="${escapeHtml(link)}" style="${btn}text-decoration:none;">수신 동의 확인</a></p>
<p style="font-size:12px;color:#6b7280;">신청하지 않으셨다면 이 메일을 무시하세요. 아무 메일도 더 가지 않아요. 링크는 7일 동안 쓸 수 있어요.</p></div>`
        }).catch((e) => console.error('[marketing] confirm mail', e));
      }
      res.send(done);
    } catch (e) {
      console.error('[marketing] consent submit', e);
      res.status(500).send(page('잠시 후 다시 시도해 주세요', '<p>일시적인 오류가 생겼어요.</p>'));
    }
  });

  // 메일 보안 검사기가 링크를 미리 열어도 동의가 되지 않도록, 버튼(POST)을 눌러야 확정한다.
  app.get('/mail/confirm', async (req, res) => {
    const t = String(req.query.t || '');
    const found = await findConsentByToken('confirmToken', t).catch(() => null);
    if (!found) return res.status(404).send(page('확인 링크가 올바르지 않아요', '<p>이미 확인했거나 기간이 지난 링크예요.</p>'));
    res.send(page('수신 동의 확인', `<p>${escapeHtml(found.consent.email)} 주소로 안내 메일을 받으시겠어요?</p>
<form method="post" action="/mail/confirm"><input type="hidden" name="t" value="${escapeHtml(t)}"><button style="${btn}" type="submit">네, 받을게요</button></form>`));
  });

  app.post('/mail/confirm', urlencoded, async (req, res) => {
    try {
      const found = await findConsentByToken('confirmToken', String(req.body?.t || ''));
      if (!found) return res.status(404).send(page('확인 링크가 올바르지 않아요', '<p>이미 확인했거나 기간이 지난 링크예요.</p>'));
      const c = found.consent;
      if (c.confirmTokenExpiresAt && new Date(c.confirmTokenExpiresAt).getTime() < Date.now()) {
        return res.status(410).send(page('기간이 지난 링크예요', '<p>신청 화면에서 다시 신청해 주세요.</p>'));
      }
      const t = nowIso();
      await saveConsent(found.scopeId, {
        ...c, status: 'consented', consentedAt: t, confirmToken: undefined, confirmTokenExpiresAt: undefined,
        consentIp: clientIp(req), consentUserAgent: String(req.headers['user-agent'] || '').slice(0, 300), updatedAt: t
      });
      res.send(page('신청이 완료됐어요', '<p>감사합니다. 앞으로 안내 메일을 보내드릴게요. 메일 하단 수신거부로 언제든 그만 받으실 수 있어요.</p>'));
    } catch (e) {
      console.error('[marketing] confirm', e);
      res.status(500).send(page('잠시 후 다시 시도해 주세요', '<p>일시적인 오류가 생겼어요.</p>'));
    }
  });

  // ---------------- 공개: 수신거부 ----------------
  app.get('/mail/unsubscribe', async (req, res) => {
    const t = String(req.query.t || '');
    const found = await findConsentByToken('token', t).catch(() => null);
    if (!found) return res.status(404).send(page('수신거부 링크가 올바르지 않아요', '<p>메일에 있는 링크를 다시 눌러 주세요.</p>'));
    if (found.consent.status === 'unsubscribed') return res.send(page('수신거부가 처리되어 있어요', '<p>더 이상 안내 메일을 보내지 않아요.</p>'));
    res.send(page('수신거부', `<p>${escapeHtml(found.consent.email)} 주소로 더는 안내 메일을 받지 않으시겠어요?</p>
<form method="post" action="/mail/unsubscribe"><input type="hidden" name="t" value="${escapeHtml(t)}"><button style="${btn}" type="submit">수신거부</button></form>`));
  });

  // 메일 앱의 "구독 취소" 버튼(List-Unsubscribe-Post)도 여기로 온다. 주소의 ?t= 로 들어온다.
  app.post('/mail/unsubscribe', urlencoded, async (req, res) => {
    try {
      const t = String(req.body?.t || req.query.t || '');
      const found = await findConsentByToken('token', t);
      if (!found) return res.status(404).send(page('수신거부 링크가 올바르지 않아요', '<p>메일에 있는 링크를 다시 눌러 주세요.</p>'));
      if (found.consent.status !== 'unsubscribed') {
        const now = nowIso();
        await saveConsent(found.scopeId, { ...found.consent, status: 'unsubscribed', unsubscribedAt: now, updatedAt: now });
      }
      res.send(page('수신거부가 처리됐어요', `<p>${escapeHtml(found.consent.email)} 주소로 더 이상 안내 메일을 보내지 않아요.</p>`));
    } catch (e) {
      console.error('[marketing] unsubscribe', e);
      res.status(500).send(page('잠시 후 다시 시도해 주세요', '<p>일시적인 오류가 생겼어요.</p>'));
    }
  });

  // ---------------- 발송 엔진 ----------------
  async function contactsMap(scopeId: string): Promise<Map<string, RecipientCandidate>> {
    const map = new Map<string, RecipientCandidate>();
    const contacts = await deps.getContacts(scopeId).catch(() => [] as ContactLike[]);
    for (const c of contacts) {
      for (const raw of String(c.email || '').split(/[,;\s]+/)) {
        const email = normalizeEmail(raw);
        if (email && !map.has(email)) map.set(email, { email, name: c.name, company: c.company, title: c.title, department: c.department });
      }
    }
    return map;
  }

  async function sentState(scopeId: string, campaignId: string, today: string) {
    const { rows } = await pool.query(
      "SELECT email, kst_date FROM marketing_send_log WHERE scope_id=$1 AND campaign_id=$2 AND status IN ('sending','sent')",
      [scopeId, campaignId]
    );
    return {
      alreadySent: new Set<string>(rows.map((r) => r.email as string)),
      sentToday: rows.filter((r) => r.kst_date === today).length
    };
  }

  async function plan(scopeId: string, now = new Date()) {
    const [settings, campaign, consents, cmap] = await Promise.all([
      getSettings(scopeId), getCampaign(scopeId), listConsents(scopeId), contactsMap(scopeId)
    ]);
    const today = kstParts(now).ymd;
    const { alreadySent, sentToday } = await sentState(scopeId, campaign.id, today);
    const pick = pickRecipients({ consents, contactsByEmail: cmap, alreadySent, sentToday, campaign });
    const blockers = sendWindowBlockers(campaign, now);
    if (!globalSendEnabled()) blockers.unshift('서버 전체 발송 스위치(MARKETING_MAIL_ENABLED)가 꺼져 있어요.');
    for (const problem of senderProblems(settings.sender).reverse()) blockers.unshift(problem);
    const missing = settingsMissing(settings);
    if (missing.length) blockers.push(`보내는 사람 정보가 비어 있어요: ${missing.join(', ')}`);
    return { settings, campaign, consents, cmap, today, alreadySent, sentToday, pick, blockers };
  }

  const running = new Set<string>();
  async function runScope(scopeId: string): Promise<{ sent: number; failed: number; blockers: string[] }> {
    if (running.has(scopeId)) return { sent: 0, failed: 0, blockers: ['이미 보내는 중이에요.'] };
    running.add(scopeId);
    try {
      const p = await plan(scopeId);
      if (p.blockers.length) return { sent: 0, failed: 0, blockers: p.blockers };
      let sent = 0, failed = 0;
      for (const r of p.pick.picked) {
        // 보내기 직전에 동의 상태를 한 번 더 확인 (그 사이 수신거부했을 수 있음)
        const fresh = await getConsent(scopeId, r.email);
        if (!fresh || fresh.status !== 'consented') continue;
        const ins = await pool.query(
          "INSERT INTO marketing_send_log (scope_id, campaign_id, email, status, kst_date) VALUES ($1,$2,$3,'sending',$4) ON CONFLICT DO NOTHING RETURNING id",
          [scopeId, p.campaign.id, r.email, p.today]
        );
        if (!ins.rows.length) continue; // 다른 실행이 이미 보냄
        const logId = ins.rows[0].id;
        const unsub = `${base}/mail/unsubscribe?t=${encodeURIComponent(fresh.token)}`;
        try {
          const messageId = await sendViaSender(p.settings.sender, {
            to: r.email,
            toName: r.name,
            subject: ensureAdSubject(p.campaign.subject),
            html: buildMarketingHtml(p.campaign, p.settings, unsub, fresh.consentedAt),
            replyTo: p.settings.replyTo,
            headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
          });
          await pool.query("UPDATE marketing_send_log SET status='sent', message_id=$2 WHERE id=$1", [logId, messageId || null]);
          sent++;
        } catch (e) {
          await pool.query("UPDATE marketing_send_log SET status='failed', error=$2 WHERE id=$1", [logId, String((e as Error)?.message || e).slice(0, 500)]);
          failed++;
          if (failed >= 3) break; // 연속 실패가 많으면 멈추고 다음 실행 때 다시 시도
        }
        await new Promise((r2) => setTimeout(r2, 1500)); // 한꺼번에 몰아 보내지 않기
      }
      return { sent, failed, blockers: [] };
    } finally {
      running.delete(scopeId);
    }
  }

  async function runAllActive(): Promise<{ scopes: number; sent: number; failed: number }> {
    if (!globalSendEnabled() || !deps.isDbConfigured) return { scopes: 0, sent: 0, failed: 0 };
    await ensureTables();
    const { rows } = await pool.query("SELECT DISTINCT scope_id FROM marketing_campaigns WHERE (data->>'active')='true'");
    let sent = 0, failed = 0;
    for (const r of rows) {
      const out = await runScope(r.scope_id).catch((e) => { console.error('[marketing] run', e); return { sent: 0, failed: 0 }; });
      sent += out.sent; failed += out.failed;
    }
    if (sent || failed) console.log(`[marketing] 자동 발송: 성공 ${sent}, 실패 ${failed}`);
    return { scopes: rows.length, sent, failed };
  }

  // 서버가 깨어 있을 때는 15분마다 스스로 확인한다. Render 무료 서버는 잠들기 때문에
  // 외부 크론(GitHub Actions 등)이 MARKETING_CRON_PATH를 주기적으로 불러 주는 것이 안전하다.
  setInterval(() => { runAllActive().catch((e) => console.error('[marketing] interval', e)); }, 15 * 60 * 1000);

  app.post(MARKETING_CRON_PATH, async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) return res.status(500).json({ error: 'CRON_SECRET 환경변수가 없습니다.' });
    const got = String(req.headers['x-cron-secret'] || '');
    const a = crypto.createHash('sha256').update(got).digest();
    const b = crypto.createHash('sha256').update(secret).digest();
    if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'unauthorized' });
    try {
      res.json({ success: true, ...(await runAllActive()) });
    } catch (e) {
      res.status(500).json({ error: String((e as Error)?.message || e) });
    }
  });

  // ---------------- 관리자 API ----------------
  app.get('/api/marketing/overview', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const p = await plan(who.scopeId);
      const now = new Date();
      const consentEmails = new Set(p.consents.map((c) => c.email));
      const count = (s: string) => p.consents.filter((c) => c.status === s).length;
      const { rows: log } = await pool.query(
        'SELECT email, status, error, kst_date, created_at FROM marketing_send_log WHERE scope_id=$1 ORDER BY id DESC LIMIT 200',
        [who.scopeId]
      );
      res.json({
        globalEnabled: globalSendEnabled(),
        mailerConfigured: senderProblems(p.settings.sender).length === 0,
        consentUrl: `${base}/mail/consent/${p.settings.consentKey}`,
        settings: { ...p.settings, sender: undefined },
        sender: senderPublic(p.settings.sender),
        campaign: p.campaign,
        defaults: { priorityKeywords: DEFAULT_PRIORITY_KEYWORDS, excludeKeywords: DEFAULT_EXCLUDE_KEYWORDS },
        counts: {
          cardsWithEmail: p.cmap.size,
          cardsWithoutConsent: Array.from(p.cmap.keys()).filter((e) => !consentEmails.has(e)).length,
          consented: count('consented'), pending: count('pending'), unsubscribed: count('unsubscribed'),
          sentTotal: p.alreadySent.size, sentToday: p.sentToday
        },
        consents: p.consents.map((c) => ({
          email: c.email, name: c.name, company: c.company, status: c.status, source: c.source, sourceNote: c.sourceNote,
          recordedByName: c.recordedByName, consentedAt: c.consentedAt, unsubscribedAt: c.unsubscribedAt,
          needsReconfirm: needsReconfirm(c, now), received: p.alreadySent.has(c.email)
        })),
        today: { date: p.today, blockers: p.blockers, recipients: p.pick.picked, skipped: p.pick.skipped, remaining: p.pick.remainingToday },
        log
      });
    } catch (e) {
      console.error('[marketing] overview', e);
      res.status(500).json({ error: String((e as Error)?.message || e) });
    }
  });

  app.put('/api/marketing/settings', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const cur = await getSettings(who.scopeId);
      const b = req.body || {};
      const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
      const next: StoredSettings = {
        ...cur,
        senderName: str(b.senderName, 60), senderCompany: str(b.senderCompany, 100),
        senderAddress: str(b.senderAddress, 200), senderPhone: str(b.senderPhone, 40),
        replyTo: isValidEmail(b.replyTo) ? normalizeEmail(b.replyTo) : ''
      };
      await saveSettings(who.scopeId, next);
      res.json({ success: true, settings: { ...next, sender: undefined } });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  app.put('/api/marketing/campaign', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const cur = await getCampaign(who.scopeId);
      const b = req.body || {};
      const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(/[,\n]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 200);
      const hour = (v: unknown, d: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(23, Math.max(0, n)) : d; };
      const next: MarketingCampaign = {
        ...cur,
        name: String(b.name ?? cur.name).slice(0, 100),
        subject: ensureAdSubject(String(b.subject ?? cur.subject).slice(0, 200)),
        html: String(b.html ?? cur.html).slice(0, 200000),
        startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate)) ? String(b.startDate) : cur.startDate,
        dailyCap: Math.min(300, Math.max(1, Math.floor(Number(b.dailyCap ?? cur.dailyCap)) || 20)),
        sendStartHour: hour(b.sendStartHour, cur.sendStartHour),
        sendEndHour: hour(b.sendEndHour, cur.sendEndHour),
        weekdaysOnly: b.weekdaysOnly === undefined ? cur.weekdaysOnly : Boolean(b.weekdaysOnly),
        extraHolidays: b.extraHolidays === undefined ? cur.extraHolidays : list(b.extraHolidays).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
        priorityKeywords: b.priorityKeywords === undefined ? cur.priorityKeywords : list(b.priorityKeywords),
        excludeKeywords: b.excludeKeywords === undefined ? cur.excludeKeywords : list(b.excludeKeywords),
        excludeEmails: b.excludeEmails === undefined ? cur.excludeEmails : list(b.excludeEmails).map(normalizeEmail),
        active: b.active === undefined ? cur.active : b.active === true,
        updatedAt: nowIso()
      };
      await saveCampaign(who.scopeId, next);
      res.json({ success: true, campaign: next });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  // 직접(전화·미팅·세미나 신청서 등) 동의를 받은 경우 기록. 누가, 언제, 어떻게 받았는지 남긴다.
  app.post('/api/marketing/consents', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const b = req.body || {};
      const email = normalizeEmail(b.email);
      if (!isValidEmail(email)) return res.status(400).json({ error: '이메일 주소를 확인해 주세요.' });
      const note = String(b.sourceNote || '').trim().slice(0, 200);
      if (!note) return res.status(400).json({ error: '어떻게 동의를 받았는지 적어 주세요. (예: 12/23 전화로 직접 동의)' });
      if (b.confirmed !== true) return res.status(400).json({ error: '"본인에게 직접 수신 동의를 받았습니다"에 체크해 주세요.' });
      const existing = await getConsent(who.scopeId, email);
      const card = (await contactsMap(who.scopeId)).get(email);
      const t = nowIso();
      const c: MarketingConsent = {
        email,
        name: String(b.name || '').trim().slice(0, 60) || existing?.name || card?.name,
        company: String(b.company || '').trim().slice(0, 100) || existing?.company || card?.company,
        status: 'consented',
        source: 'manual',
        sourceNote: note,
        recordedByUserId: who.user.id,
        recordedByName: who.user.name || who.user.email,
        consentedAt: t,
        token: existing?.token || randomToken(),
        createdAt: existing?.createdAt || t,
        updatedAt: t
      };
      await saveConsent(who.scopeId, c);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  // 전화 등으로 "그만 받겠다"는 요청을 받았을 때 관리자가 대신 수신거부 처리
  app.post('/api/marketing/consents/unsubscribe', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const email = normalizeEmail(req.body?.email);
      const existing = await getConsent(who.scopeId, email);
      const t = nowIso();
      await saveConsent(who.scopeId, {
        ...(existing || { email, token: randomToken(), createdAt: t, source: 'manual' as const }),
        status: 'unsubscribed', unsubscribedAt: t, updatedAt: t
      } as MarketingConsent);
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  // 보내는 메일 계정 저장. 비밀번호/API 키는 새로 적었을 때만 바꾸고, 비워 두면 기존 값을 유지한다.
  app.put('/api/marketing/sender', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const cur = await getSettings(who.scopeId);
      const prev = cur.sender;
      const b = req.body || {};
      const provider = b.provider === 'smtp' ? 'smtp' : b.provider === 'brevo' ? 'brevo' : '';
      const fromEmail = normalizeEmail(b.fromEmail);
      if (provider && !isValidEmail(fromEmail)) return res.status(400).json({ error: '보내는 메일 주소를 확인해 주세요.' });
      const port = Math.floor(Number(b.smtpPort) || 465);
      const next: SenderConfig = {
        provider,
        fromEmail,
        fromName: String(b.fromName || '').trim().slice(0, 60),
        smtpHost: String(b.smtpHost || '').trim().slice(0, 120),
        smtpPort: Math.min(65535, Math.max(1, port)),
        smtpSecure: b.smtpSecure !== false,
        smtpUser: String(b.smtpUser || '').trim().slice(0, 120),
        brevoKeyEnc: b.brevoKey ? encryptSecret(String(b.brevoKey).trim()) : prev?.brevoKeyEnc,
        smtpPassEnc: b.smtpPass ? encryptSecret(String(b.smtpPass)) : prev?.smtpPassEnc,
        verifiedAt: undefined
      };
      if (b.clearSecrets === true) { next.brevoKeyEnc = undefined; next.smtpPassEnc = undefined; }
      await saveSettings(who.scopeId, { ...cur, sender: next });
      res.json({ success: true, sender: senderPublic(next) });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  // 메일은 보내지 않고 로그인(연결)만 확인
  app.post('/api/marketing/sender/verify', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const cur = await getSettings(who.scopeId);
      if (!cur.sender) return res.status(400).json({ error: '보내는 메일 계정을 먼저 저장해 주세요.' });
      try {
        await verifySender(cur.sender);
      } catch (e) {
        const msg = String((e as Error)?.message || e);
        const blocked = /ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|timeout/i.test(msg) && cur.sender.provider === 'smtp';
        if (/ENOTFOUND|EAI_AGAIN/.test(msg)) return res.status(400).json({ error: 'SMTP 서버 주소를 찾지 못했어요. 서버 주소를 다시 확인해 주세요.' });
        if (/535|Invalid login|authentication|auth/i.test(msg)) return res.status(400).json({ error: '아이디나 비밀번호(앱 비밀번호)가 맞지 않아요. 메일 설정에서 SMTP 사용이 켜져 있는지도 확인해 주세요.' });
        return res.status(400).json({ error: blocked
          ? '메일 서버에 연결하지 못했어요. 지금 서버(Render 무료)는 SMTP 연결을 막기 때문일 수 있어요. Brevo 방식을 쓰거나 서버를 유료로 바꿔야 해요.'
          : `연결 확인 실패: ${msg.slice(0, 300)}` });
      }
      await saveSettings(who.scopeId, { ...cur, sender: { ...cur.sender, verifiedAt: nowIso() } });
      res.json({ success: true });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });

  // 시험 발송: 화면에서 적은 주소 한 곳에만 한 통. 법정 안내 문구와 수신거부 링크가 어떻게 보이는지 확인용.
  app.post('/api/marketing/test-send', async (req, res) => {
    const who = requireOwner(req, res); if (!who) return;
    try {
      const [settings, campaign] = await Promise.all([getSettings(who.scopeId), getCampaign(who.scopeId)]);
      const problems = senderProblems(settings.sender);
      if (problems.length) return res.status(400).json({ error: problems.join(' ') });
      if (!campaign.html.trim()) return res.status(400).json({ error: '본문을 먼저 넣어 주세요.' });
      // 시험 메일은 화면에서 적은 주소(없으면 로그인 주소) 한 곳에만 보낸다.
      const to = normalizeEmail(req.body?.to || who.user.email);
      if (!isValidEmail(to)) return res.status(400).json({ error: '시험 메일 받을 주소를 확인해 주세요.' });
      await sendViaSender(settings.sender, {
        to,
        subject: `[시험] ${ensureAdSubject(campaign.subject)}`,
        html: buildMarketingHtml(campaign, settings, `${base}/mail/unsubscribe?t=test`, nowIso()),
        replyTo: settings.replyTo
      });
      res.json({ success: true, to });
    } catch (e) { res.status(500).json({ error: String((e as Error)?.message || e) }); }
  });
}
