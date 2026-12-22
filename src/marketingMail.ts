// ------------------------------------------------------------------
// 📨 동의 기반 안내 메일(광고성 메일) 자동 발송 - 순수 로직 모음
// [추가] 서버(marketingMailServer.ts)와 화면(MarketingMailView.tsx)이 함께 쓰는 규칙들이다.
// DB나 네트워크 없이 돌아가는 함수만 모아서, 테스트(marketingMail.test.ts)로 검증한다.
//
// 지키는 원칙 (정보통신망법 제50조 취지):
//  - 수신에 "동의(consented)"한 사람에게만 보낸다. 명함을 받은 것만으로는 동의가 아니다.
//  - 제목 맨 앞에 "(광고)"를 붙인다.
//  - 본문 끝에 보내는 사람 정보와 "수신거부" 링크를 넣는다. 수신거부는 로그인 없이 바로 된다.
//  - 밤 9시 ~ 다음 날 아침 8시(한국 시간)에는 보내지 않는다.
//  - 평일(월~금)만, 공휴일 제외, 하루 정해진 인원(기본 20명)까지만 보낸다.
//  - 한 사람에게 같은 안내 메일은 한 번만 보낸다. 받는 사람마다 따로 보내서 서로 주소가 안 보인다.
// ------------------------------------------------------------------

export type ConsentStatus = 'pending' | 'consented' | 'unsubscribed';
export type ConsentSource = 'web_form' | 'manual';

export interface MarketingConsent {
  email: string;            // 소문자로 정리한 주소 (스코프 안에서 고유)
  name?: string;
  company?: string;
  status: ConsentStatus;
  source: ConsentSource;
  sourceNote?: string;      // 직접 받은 경우: 어떻게 받았는지(전화, 미팅, 세미나 신청서 등)
  recordedByUserId?: string;
  recordedByName?: string;
  consentedAt?: string;     // ISO
  consentIp?: string;
  consentUserAgent?: string;
  unsubscribedAt?: string;
  token: string;            // 수신거부 링크용 무작위 값
  confirmToken?: string;    // 웹 신청 후 메일로 "확인" 누를 때 쓰는 값
  confirmTokenExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MarketingSettings {
  consentKey: string;       // 공개 동의 페이지 주소에 들어가는 무작위 값
  senderName: string;       // 보내는 사람 (예: 박현용)
  senderCompany: string;    // 회사명
  senderAddress: string;    // 회사 주소
  senderPhone: string;      // 연락처
  replyTo: string;          // 답장 받을 주소
}

export interface MarketingCampaign {
  id: string;
  name: string;
  subject: string;
  html: string;
  startDate: string;        // YYYY-MM-DD (한국 날짜)
  dailyCap: number;
  sendStartHour: number;    // 0~23 (한국 시간)
  sendEndHour: number;      // 이 시각 "전"까지
  weekdaysOnly: boolean;
  extraHolidays: string[];  // 회사 휴무일 등 추가로 쉬는 날
  priorityKeywords: string[];
  excludeKeywords: string[];
  excludeEmails: string[];  // 친구·친척 등 개별 제외 주소
  active: boolean;          // 이 캠페인의 자동 발송 켜짐 여부 (기본 꺼짐)
  createdAt: string;
  updatedAt: string;
}

export interface RecipientCandidate {
  email: string;
  name?: string;
  company?: string;
  title?: string;
  department?: string;
  consentedAt?: string;
}

// 주말이 아닌 한국 공휴일·대체공휴일 (주말에 걸린 날도 그냥 함께 둔다).
// 매년 말에 다음 해 날짜를 추가해야 한다. 회사 휴무일은 캠페인의 extraHolidays에 넣는다.
export const KOREAN_HOLIDAYS: ReadonlySet<string> = new Set([
  // 2026
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-01', '2026-03-02',
  '2026-05-01', '2026-05-05', '2026-05-24', '2026-05-25', '2026-06-03', '2026-06-06',
  '2026-07-17', '2026-08-15', '2026-08-17', '2026-09-24', '2026-09-25', '2026-09-26',
  '2026-10-03', '2026-10-05', '2026-10-09', '2026-12-25',
  // 2027
  '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01',
  '2027-05-01', '2027-05-03', '2027-05-05', '2027-05-13', '2027-06-06', '2027-07-17',
  '2027-07-19', '2027-08-15', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16',
  '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27'
]);

// 채널 규칙: 건축, 전기, 설계, 인테리어, 설비 업체를 먼저 보낸다.
export const DEFAULT_PRIORITY_KEYWORDS = ['건축', '전기', '설계', '인테리어', '설비', '건설', '엔지니어링', '기계', '시공'];
// 채널 규칙: 글로벌 회사·인증기관·연구소·협회는 보내지 않는다.
export const DEFAULT_EXCLUDE_KEYWORDS = [
  'ABB', '슈나이더', 'Schneider', 'se.com', '지멘스', 'Siemens', '와고', 'WAGO',
  '인증', '연구소', '연구원', '협회', '해외', '친구', '친척', '가족'
];

const NIGHT_START_HOUR = 21; // 밤 9시부터
const NIGHT_END_HOUR = 8;    // 아침 8시까지는 보내지 않는다

export function normalizeEmail(raw: string | undefined | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmail(raw: string | undefined | null): boolean {
  const e = normalizeEmail(raw);
  return e.length <= 254 && /^[^\s@<>(),;:"']+@[^\s@<>(),;:"']+\.[a-z]{2,}$/i.test(e);
}

// 한국 시간(UTC+9, 서머타임 없음) 기준 날짜/시/요일
export function kstParts(now: Date): { ymd: string; hour: number; weekday: number } {
  const k = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const ymd = k.toISOString().slice(0, 10);
  return { ymd, hour: k.getUTCHours(), weekday: k.getUTCDay() }; // weekday: 0=일 ~ 6=토
}

export function ensureAdSubject(subject: string): string {
  const s = String(subject || '').trim();
  if (s.startsWith('(광고)')) return s;
  return `(광고) ${s.replace(/^\[?광고\]?\s*/, '')}`.trim();
}

// 지금 이 캠페인을 보내도 되는 시각인지. 안 되면 이유(한국어)를 돌려준다.
export function sendWindowBlockers(campaign: MarketingCampaign, now: Date): string[] {
  const reasons: string[] = [];
  const { ymd, hour, weekday } = kstParts(now);
  if (!campaign.active) reasons.push('이 안내 메일의 자동 발송이 꺼져 있어요.');
  if (campaign.startDate && ymd < campaign.startDate) reasons.push(`발송 시작일(${campaign.startDate}) 전이에요.`);
  if (campaign.weekdaysOnly !== false && (weekday === 0 || weekday === 6)) reasons.push('주말이에요.');
  if (KOREAN_HOLIDAYS.has(ymd) || (campaign.extraHolidays || []).includes(ymd)) reasons.push('공휴일(또는 휴무일)이에요.');
  const start = Math.max(NIGHT_END_HOUR, Number(campaign.sendStartHour ?? 9));
  const end = Math.min(NIGHT_START_HOUR, Number(campaign.sendEndHour ?? 18));
  if (hour < start || hour >= end) reasons.push(`보내는 시간(${start}시~${end}시)이 아니에요.`);
  if (!campaign.subject?.trim() || !campaign.html?.trim()) reasons.push('제목이나 본문이 비어 있어요.');
  return reasons;
}

function haystack(r: RecipientCandidate): string {
  return [r.company, r.name, r.email, r.title, r.department].filter(Boolean).join(' ').toLowerCase();
}

export function exclusionReason(r: RecipientCandidate, campaign: Pick<MarketingCampaign, 'excludeKeywords' | 'excludeEmails'>): string | null {
  const email = normalizeEmail(r.email);
  if ((campaign.excludeEmails || []).map(normalizeEmail).includes(email)) return '개별 제외 주소';
  const text = haystack(r);
  const hit = (campaign.excludeKeywords || []).find((k) => k && text.includes(k.toLowerCase()));
  return hit ? `제외 단어 "${hit}"` : null;
}

// 앞쪽 단어일수록 점수가 높다. 하나도 안 맞으면 0.
export function priorityScore(r: RecipientCandidate, keywords: string[]): number {
  const text = haystack(r);
  let score = 0;
  (keywords || []).forEach((k, i) => {
    if (k && text.includes(k.toLowerCase())) score += 100 - i;
  });
  return score;
}

export function needsReconfirm(consent: Pick<MarketingConsent, 'status' | 'consentedAt'>, now: Date): boolean {
  if (consent.status !== 'consented' || !consent.consentedAt) return false;
  const twoYears = 2 * 365 * 24 * 60 * 60 * 1000;
  const warnBefore = 30 * 24 * 60 * 60 * 1000;
  return now.getTime() - new Date(consent.consentedAt).getTime() >= twoYears - warnBefore;
}

export interface PickResult {
  picked: RecipientCandidate[];
  skipped: { email: string; reason: string }[];
  remainingToday: number;
}

// 오늘 보낼 사람을 고른다. 동의한 사람만, 이미 받은 사람 제외, 제외 규칙 적용, 우선순위 순.
export function pickRecipients(opts: {
  consents: MarketingConsent[];
  contactsByEmail: Map<string, RecipientCandidate>;
  alreadySent: Set<string>;   // 이 캠페인을 이미 받은(또는 보내는 중인) 주소
  sentToday: number;
  campaign: MarketingCampaign;
}): PickResult {
  const cap = Math.max(0, Math.min(300, Math.floor(Number(opts.campaign.dailyCap) || 0)));
  const remainingToday = Math.max(0, cap - opts.sentToday);
  const skipped: { email: string; reason: string }[] = [];
  const seen = new Set<string>();
  const pool: (RecipientCandidate & { score: number })[] = [];

  for (const c of opts.consents) {
    const email = normalizeEmail(c.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    if (c.status !== 'consented') continue;
    if (!isValidEmail(email)) { skipped.push({ email, reason: '주소 형식 오류' }); continue; }
    if (opts.alreadySent.has(email)) continue;
    const fromCard = opts.contactsByEmail.get(email);
    const cand: RecipientCandidate = {
      email,
      name: c.name || fromCard?.name,
      company: c.company || fromCard?.company,
      title: fromCard?.title,
      department: fromCard?.department,
      consentedAt: c.consentedAt
    };
    const why = exclusionReason(cand, opts.campaign);
    if (why) { skipped.push({ email, reason: why }); continue; }
    pool.push({ ...cand, score: priorityScore(cand, opts.campaign.priorityKeywords) });
  }

  pool.sort((a, b) => b.score - a.score || String(a.consentedAt || '').localeCompare(String(b.consentedAt || '')) || a.email.localeCompare(b.email));
  const picked = pool.slice(0, remainingToday).map(({ score: _s, ...rest }) => rest);
  return { picked, skipped, remainingToday };
}

export function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 본문 끝에 붙는 법정 안내(보내는 사람 정보 + 수신거부 링크)
export function buildFooterHtml(settings: MarketingSettings, unsubscribeUrl: string, consentedAt?: string): string {
  const who = [settings.senderCompany, settings.senderName].filter(Boolean).map(escapeHtml).join(' ');
  const addr = settings.senderAddress ? ` · ${escapeHtml(settings.senderAddress)}` : '';
  const tel = settings.senderPhone ? ` · ${escapeHtml(settings.senderPhone)}` : '';
  const when = consentedAt ? ` (동의일: ${escapeHtml(consentedAt.slice(0, 10))})` : '';
  return `
<div style="margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;font-family:'Malgun Gothic',sans-serif;font-size:12px;line-height:1.6;color:#6b7280;">
  <p style="margin:0 0 4px;">이 메일은 광고성 정보 수신에 동의하신 분께만 보내드립니다${when}.</p>
  <p style="margin:0 0 4px;">보낸 사람: ${who || '-'}${addr}${tel}</p>
  <p style="margin:0;">더 받지 않으시려면 <a href="${escapeHtml(unsubscribeUrl)}" style="color:#4f46e5;font-weight:bold;">수신거부</a>를 눌러 주세요. 로그인 없이 바로 처리되며 비용이 들지 않습니다.</p>
</div>`;
}

export function buildMarketingHtml(campaign: MarketingCampaign, settings: MarketingSettings, unsubscribeUrl: string, consentedAt?: string): string {
  return `${campaign.html}\n${buildFooterHtml(settings, unsubscribeUrl, consentedAt)}`;
}

export function settingsMissing(settings: MarketingSettings): string[] {
  const missing: string[] = [];
  if (!settings.senderCompany?.trim()) missing.push('회사명');
  if (!settings.senderName?.trim()) missing.push('보내는 사람 이름');
  if (!settings.senderPhone?.trim()) missing.push('연락처');
  return missing;
}

export function defaultCampaign(nowIso: string): MarketingCampaign {
  return {
    id: 'default',
    name: '찾아가는 기술 세미나 안내',
    subject: '(광고) 찾아가는 기술 세미나 - 주제를 누르면 바로 신청',
    html: '',
    startDate: '2026-12-28',
    dailyCap: 20,
    sendStartHour: 9,
    sendEndHour: 17,
    weekdaysOnly: true,
    extraHolidays: [],
    priorityKeywords: [...DEFAULT_PRIORITY_KEYWORDS],
    excludeKeywords: [...DEFAULT_EXCLUDE_KEYWORDS],
    excludeEmails: [],
    active: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}
