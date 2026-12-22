import { describe, it, expect, beforeAll } from 'vitest';

describe('보내는 메일 계정 - 비밀번호 보관과 설정 확인', () => {
  let mod: typeof import('../marketingMailServer.js');
  beforeAll(async () => {
    process.env.MARKETING_SECRET_KEY = 'test-secret-key-for-unit-tests-only';
    mod = await import('../marketingMailServer.js');
  });

  it('비밀번호는 암호화되어 저장되고 다시 풀 수 있다', () => {
    const enc = mod.encryptSecret('app-password-123');
    expect(enc).not.toContain('app-password-123');
    expect(mod.decryptSecret(enc)).toBe('app-password-123');
    const parts = enc.split(':');
    parts[2] = Buffer.alloc(16, 7).toString('base64'); // 인증값을 바꿔치기
    expect(mod.decryptSecret(parts.join(':'))).toBe(''); // 변조되면 못 푼다
  });

  it('화면으로 내려주는 정보에는 비밀번호가 없다', () => {
    const pub = mod.senderPublic({ provider: 'smtp', fromEmail: 'hypark@kaisersolution.com', fromName: '박현용', smtpHost: 'smtp.daum.net', smtpPort: 465, smtpSecure: true, smtpUser: 'hypark', smtpPassEnc: mod.encryptSecret('pw') });
    expect(JSON.stringify(pub)).not.toMatch(/Enc|"pw"/);
    expect(pub.hasSmtpPass).toBe(true);
  });

  it('빠진 설정을 알려준다', () => {
    expect(mod.senderProblems(undefined)[0]).toContain('설정되지');
    expect(mod.senderProblems({ provider: 'smtp', fromEmail: 'a@b.kr', fromName: '' }).join()).toContain('SMTP');
    expect(mod.senderProblems({ provider: 'brevo', fromEmail: 'a@b.kr', fromName: '', brevoKeyEnc: mod.encryptSecret('k') })).toEqual([]);
  });
});
