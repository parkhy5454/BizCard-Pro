import { describe, it, expect } from 'vitest';
import {
  MarketingConsent, defaultCampaign, ensureAdSubject, exclusionReason, kstParts, needsReconfirm,
  pickRecipients, sendWindowBlockers, buildFooterHtml, isValidEmail
} from './marketingMail.js';

const iso = '2026-12-01T00:00:00.000Z';
const consent = (email: string, over: Partial<MarketingConsent> = {}): MarketingConsent => ({
  email, status: 'consented', source: 'manual', token: 't-' + email, createdAt: iso, updatedAt: iso, consentedAt: iso, ...over
});
const camp = (over = {}) => ({ ...defaultCampaign(iso), html: '<p>본문</p>', active: true, ...over });
// 한국 시간 = UTC + 9
const at = (ymd: string, hourKst: number) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10), hourKst - 9));

describe('동의 기반 메일 - 보내는 시각', () => {
  it('한국 시간으로 날짜와 시를 계산한다', () => {
    expect(kstParts(at('2026-12-28', 10))).toEqual({ ymd: '2026-12-28', hour: 10, weekday: 1 });
  });
  it('평일 근무시간이면 막는 이유가 없다', () => {
    expect(sendWindowBlockers(camp(), at('2026-12-28', 10))).toEqual([]);
  });
  it('시작일 전, 주말, 공휴일, 밤에는 보내지 않는다', () => {
    expect(sendWindowBlockers(camp(), at('2026-12-24', 10)).join()).toContain('시작일');
    expect(sendWindowBlockers(camp(), at('2027-01-02', 10)).join()).toContain('주말');
    expect(sendWindowBlockers(camp(), at('2027-01-01', 10)).join()).toContain('공휴일');
    expect(sendWindowBlockers(camp(), at('2027-02-09', 10)).join()).toContain('공휴일');
    expect(sendWindowBlockers(camp(), at('2026-12-28', 7)).join()).toContain('시간');
    expect(sendWindowBlockers(camp({ sendStartHour: 5, sendEndHour: 23 }), at('2026-12-28', 22)).join()).toContain('시간');
  });
  it('캠페인이 꺼져 있으면 보내지 않는다', () => {
    expect(sendWindowBlockers(camp({ active: false }), at('2026-12-28', 10)).join()).toContain('꺼져');
  });
});

describe('동의 기반 메일 - 받는 사람 고르기', () => {
  const contacts = new Map([
    ['a@x.kr', { email: 'a@x.kr', company: '한빛전기' }],
    ['b@x.kr', { email: 'b@x.kr', company: '(주)ABB코리아' }],
    ['c@x.kr', { email: 'c@x.kr', company: '가나무역' }],
    ['d@x.kr', { email: 'd@x.kr', company: '미래건축사사무소' }]
  ]);

  it('동의한 사람만, 제외 회사는 빼고, 업종 우선순위대로 고른다', () => {
    const r = pickRecipients({
      consents: [consent('c@x.kr'), consent('b@x.kr'), consent('a@x.kr'), consent('d@x.kr'),
        consent('e@x.kr', { status: 'pending' }), consent('f@x.kr', { status: 'unsubscribed' })],
      contactsByEmail: contacts, alreadySent: new Set(), sentToday: 0, campaign: camp()
    });
    expect(r.picked.map((p) => p.email)).toEqual(['d@x.kr', 'a@x.kr', 'c@x.kr']);
    expect(r.skipped.find((s) => s.email === 'b@x.kr')?.reason).toContain('ABB');
  });

  it('이미 받은 사람은 다시 보내지 않고, 하루 한도를 지킨다', () => {
    const many = Array.from({ length: 30 }, (_, i) => consent(`p${i}@x.kr`));
    const r = pickRecipients({ consents: many, contactsByEmail: new Map(), alreadySent: new Set(['p0@x.kr']), sentToday: 15, campaign: camp() });
    expect(r.remainingToday).toBe(5);
    expect(r.picked).toHaveLength(5);
    expect(r.picked.map((p) => p.email)).not.toContain('p0@x.kr');
  });

  it('개별 제외 주소(친구·친척 등)는 뺀다', () => {
    expect(exclusionReason({ email: 'Friend@X.kr' }, { excludeKeywords: [], excludeEmails: ['friend@x.kr'] })).toBe('개별 제외 주소');
  });
});

describe('동의 기반 메일 - 법정 표시', () => {
  it('제목 앞에 (광고)를 붙인다', () => {
    expect(ensureAdSubject('세미나 안내')).toBe('(광고) 세미나 안내');
    expect(ensureAdSubject('(광고) 세미나 안내')).toBe('(광고) 세미나 안내');
    expect(ensureAdSubject('[광고] 세미나 안내')).toBe('(광고) 세미나 안내');
  });
  it('본문 끝에 보내는 사람 정보와 수신거부 링크가 들어간다', () => {
    const html = buildFooterHtml({ consentKey: 'k', senderName: '박현용', senderCompany: '(주)카이저솔루션', senderAddress: '서울', senderPhone: '02-000-0000', replyTo: '' }, 'https://x/mail/unsubscribe?t=abc', iso);
    expect(html).toContain('수신거부');
    expect(html).toContain('https://x/mail/unsubscribe?t=abc');
    expect(html).toContain('(주)카이저솔루션 박현용');
    expect(html).toContain('2026-12-01');
  });
  it('동의 후 2년이 다가오면 다시 확인이 필요하다고 알려준다', () => {
    expect(needsReconfirm(consent('a@x.kr', { consentedAt: '2025-01-01T00:00:00Z' }), new Date('2026-12-22'))).toBe(true);
    expect(needsReconfirm(consent('a@x.kr'), new Date('2026-12-22'))).toBe(false);
  });
  it('이메일 형식을 확인한다', () => {
    expect(isValidEmail('a@b.kr')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail('a b@c.kr')).toBe(false);
  });
});
