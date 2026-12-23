import React, { useEffect, useMemo, useState } from 'react';
import { Mail, RefreshCw, ShieldCheck, ShieldAlert, Copy, Send, UserPlus, Power, Save } from 'lucide-react';
import { User } from '../types.js';

// [추가] 동의 기반 안내 메일 자동 발송 화면 (관리자/개인 회원 본인 전용)
// 수신 동의한 사람에게만, 평일 하루 정해진 인원씩 자동으로 보낸다. 기본은 "꺼짐".

interface Props { currentUser: User }

interface ConsentRow {
  email: string; name?: string; company?: string; status: 'pending' | 'consented' | 'unsubscribed';
  source: 'web_form' | 'manual'; sourceNote?: string; recordedByName?: string;
  consentedAt?: string; unsubscribedAt?: string; needsReconfirm: boolean; received: boolean;
}
interface Campaign {
  name: string; subject: string; html: string; startDate: string; dailyCap: number;
  sendStartHour: number; sendEndHour: number; weekdaysOnly: boolean; extraHolidays: string[];
  priorityKeywords: string[]; excludeKeywords: string[]; excludeEmails: string[]; active: boolean;
}
interface Settings { senderName: string; senderCompany: string; senderAddress: string; senderPhone: string; replyTo: string }
interface SenderPublic {
  provider: '' | 'brevo' | 'smtp'; fromEmail: string; fromName: string; smtpHost: string; smtpPort: number; smtpSecure: boolean;
  smtpUser: string; hasBrevoKey: boolean; hasSmtpPass: boolean; verifiedAt: string;
}
// 많이 쓰는 메일 서버 설정. 다음 스마트워크(회사 도메인 메일)도 다음과 같은 서버를 쓴다.
const SMTP_PRESETS: { label: string; host: string; port: number; secure: boolean; hint: string }[] = [
  { label: '다음 / 다음 스마트워크', host: 'smtp.daum.net', port: 465, secure: true, hint: '다음 메일 환경설정 > IMAP/POP3에서 "IMAP/SMTP 사용"을 켜고, 2단계 인증을 쓰면 앱 비밀번호를 넣으세요. 아이디는 다음 아이디예요.' },
  { label: '네이버', host: 'smtp.naver.com', port: 465, secure: true, hint: '네이버 메일 환경설정 > POP3/IMAP 설정에서 사용함으로 바꾸세요. 2단계 인증을 쓰면 앱 비밀번호가 필요해요.' },
  { label: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true, hint: 'Google 계정 2단계 인증을 켜고 앱 비밀번호를 만들어 넣으세요.' }
];
interface Overview {
  globalEnabled: boolean; mailerConfigured: boolean; fromEmail: string; consentUrl: string;
  settings: Settings; sender: SenderPublic; campaign: Campaign;
  counts: { cardsWithEmail: number; cardsWithoutConsent: number; consented: number; pending: number; unsubscribed: number; sentTotal: number; sentToday: number };
  consents: ConsentRow[];
  today: { date: string; blockers: string[]; recipients: { email: string; name?: string; company?: string }[]; skipped: { email: string; reason: string }[]; remaining: number };
  log: { email: string; status: string; error?: string; kst_date: string; created_at: string }[];
}

const STATUS_LABEL: Record<ConsentRow['status'], string> = { consented: '동의함', pending: '확인 대기', unsubscribed: '수신거부' };
const STATUS_COLOR: Record<ConsentRow['status'], string> = {
  consented: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  unsubscribed: 'bg-slate-100 text-slate-500 border-slate-200'
};
const box = 'bg-white border border-slate-200 rounded-2xl p-4 space-y-3';
const field = 'w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-500';
const label = 'block text-xs font-bold text-slate-500 mb-1';
const btnPrimary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-sm font-bold text-slate-600 disabled:opacity-50';
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-');
const joinList = (v: string[]) => (v || []).join(', ');
const splitList = (v: string) => v.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);

export const MarketingMailView: React.FC<Props> = ({ currentUser }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | ConsentRow['status']>('all');
  const [query, setQuery] = useState('');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [camp, setCamp] = useState<(Omit<Campaign, 'extraHolidays' | 'priorityKeywords' | 'excludeKeywords' | 'excludeEmails'> & {
    extraHolidays: string; priorityKeywords: string; excludeKeywords: string; excludeEmails: string;
  }) | null>(null);
  const [manual, setManual] = useState({ email: '', name: '', company: '', sourceNote: '', confirmed: false });
  const [sender, setSender] = useState<(SenderPublic & { brevoKey: string; smtpPass: string }) | null>(null);
  const [testTo, setTestTo] = useState('');

  const headers = { 'Content-Type': 'application/json', 'x-user-id': currentUser.id };

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch('/api/marketing/overview', { headers });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `불러오기 실패 (${res.status})`);
      setData(body);
      setSettings(body.settings);
      setSender({ ...body.sender, brevoKey: '', smtpPass: '' });
      setTestTo((t) => t || body.sender?.fromEmail || currentUser.email);
      const c: Campaign = body.campaign;
      setCamp({ ...c, extraHolidays: joinList(c.extraHolidays), priorityKeywords: joinList(c.priorityKeywords), excludeKeywords: joinList(c.excludeKeywords), excludeEmails: (c.excludeEmails || []).join('\n') });
    } catch (e) {
      setError((e as Error).message);
    } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [currentUser.id]);

  const call = async (url: string, method: string, body: unknown, ok: string) => {
    setBusy(true); setNotice(null); setError(null);
    try {
      const res = await fetch(url, { method, headers, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `실패 (${res.status})`);
      setNotice(ok);
      await load();
      return true;
    } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); }
  };

  const campaignPayload = () => camp && ({
    ...camp,
    extraHolidays: splitList(camp.extraHolidays), priorityKeywords: splitList(camp.priorityKeywords),
    excludeKeywords: splitList(camp.excludeKeywords), excludeEmails: splitList(camp.excludeEmails)
  });

  const rows = useMemo(() => (data?.consents || [])
    .filter((c) => statusFilter === 'all' || c.status === statusFilter)
    .filter((c) => { const q = query.trim().toLowerCase(); return !q || [c.email, c.name, c.company].join(' ').toLowerCase().includes(q); }),
  [data, statusFilter, query]);

  if (loading && !data) return <div className="text-center py-12 text-sm text-slate-400">불러오는 중...</div>;
  if (!data || !settings || !camp || !sender) {
    return <div className="max-w-4xl mx-auto p-4"><div className="text-center py-12 text-sm text-rose-500 bg-rose-50 rounded-2xl border border-dashed border-rose-200">{error || '불러오지 못했어요.'}</div></div>;
  }

  const ready = data.today.blockers.length === 0;
  const qr = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(data.consentUrl)}`;

  const toggleActive = async () => {
    if (!camp.active) {
      const msg = `동의한 ${data.counts.consented}명에게 ${camp.startDate}부터 평일 하루 최대 ${camp.dailyCap}명씩 자동으로 메일이 나가요.\n제목: ${camp.subject}\n\n자동 발송을 켤까요?`;
      if (!window.confirm(msg)) return;
    }
    await call('/api/marketing/campaign', 'PUT', { ...campaignPayload(), active: !camp.active }, camp.active ? '자동 발송을 껐어요.' : '자동 발송을 켰어요.');
  };

  return (
    <div className="max-w-4xl md:max-w-3xl mx-auto pt-0 pb-6 md:py-6 px-4 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-indigo-500" />
          <h2 className="text-xl font-bold text-slate-900">메일 발송</h2>
        </div>
        <button onClick={load} className={btnGhost}><RefreshCw className="w-3.5 h-3.5" /> 새로고침</button>
      </div>
      <p className="text-sm md:text-xs text-slate-500">수신에 동의한 분께만 안내 메일을 보내요. 제목 앞 (광고) 표시, 보내는 사람 정보, 수신거부 링크가 자동으로 붙고, 한 분씩 따로 보내서 다른 분 주소는 보이지 않아요.</p>

      {notice && <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{notice}</div>}
      {error && <div className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</div>}

      {/* 1. 지금 상태 */}
      <div className={box}>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            {ready ? <ShieldCheck className="w-4 h-4 text-emerald-500" /> : <ShieldAlert className="w-4 h-4 text-amber-500" />}
            {camp.active ? '자동 발송 켜짐' : '자동 발송 꺼짐'}
          </div>
          <button onClick={toggleActive} disabled={busy} className={camp.active ? btnGhost : btnPrimary}>
            <Power className="w-3.5 h-3.5" /> {camp.active ? '자동 발송 끄기' : '자동 발송 켜기'}
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-center">
          {[
            ['동의함', data.counts.consented], ['확인 대기', data.counts.pending],
            ['수신거부', data.counts.unsubscribed], [`오늘 보냄 / 한도`, `${data.counts.sentToday} / ${camp.dailyCap}`]
          ].map(([k, v]) => (
            <div key={String(k)} className="bg-slate-50 rounded-xl py-2"><div className="text-lg font-bold text-slate-800">{v}</div><div className="text-xs text-slate-500">{k}</div></div>
          ))}
        </div>
        <p className="text-xs text-slate-500">명함에 이메일이 있는 {data.counts.cardsWithEmail}명 중 {data.counts.cardsWithoutConsent}명은 아직 동의 기록이 없어서 보내지 않아요.</p>
        {data.today.blockers.length > 0 && (
          <ul className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 list-disc pl-6 space-y-0.5">
            {data.today.blockers.map((b) => <li key={b}>{b}</li>)}
          </ul>
        )}
      </div>

      {/* 2. 동의 받기 */}
      <div className={box}>
        <div className="font-bold text-slate-800">수신 동의 받기</div>
        <div className="flex gap-4 flex-wrap items-start">
          <img src={qr} alt="동의 신청 QR" className="w-32 h-32 border border-slate-200 rounded-xl" />
          <div className="flex-1 min-w-[220px] space-y-2">
            <div className="text-xs text-slate-500">아래 주소나 QR을 명함 교환할 때, 카톡 1:1 대화, 세미나 신청서·발표 자료에 넣으세요. 신청한 분이 확인 메일의 버튼을 누르면 "동의함"이 돼요.</div>
            <div className="flex gap-2">
              <input readOnly value={data.consentUrl} className={field} />
              <button className={btnGhost} onClick={() => { navigator.clipboard?.writeText(data.consentUrl); setNotice('주소를 복사했어요.'); }}><Copy className="w-3.5 h-3.5" /> 복사</button>
            </div>
            <div className="text-xs text-rose-600">동의를 묻는 메일을 동의 안 한 분들께 한꺼번에 보내는 것도 광고 메일로 봐요. 이 주소는 직접 대화나 신청서로만 안내하세요.</div>
          </div>
        </div>
      </div>

      {/* 3. 직접 받은 동의 기록 */}
      <div className={box}>
        <div className="font-bold text-slate-800 flex items-center gap-1.5"><UserPlus className="w-4 h-4" /> 직접 받은 동의 기록하기</div>
        <div className="grid md:grid-cols-3 gap-2">
          <div><span className={label}>이메일 (필수)</span><input className={field} value={manual.email} onChange={(e) => setManual({ ...manual, email: e.target.value })} /></div>
          <div><span className={label}>이름</span><input className={field} value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="비우면 명함에서 가져와요" /></div>
          <div><span className={label}>회사</span><input className={field} value={manual.company} onChange={(e) => setManual({ ...manual, company: e.target.value })} placeholder="비우면 명함에서 가져와요" /></div>
        </div>
        <div><span className={label}>어떻게 받았나요? (필수)</span><input className={field} value={manual.sourceNote} onChange={(e) => setManual({ ...manual, sourceNote: e.target.value })} placeholder="예: 12/23 전화로 메일 안내 받기에 직접 동의" /></div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={manual.confirmed} onChange={(e) => setManual({ ...manual, confirmed: e.target.checked })} /> 본인에게 직접 광고성 메일 수신 동의를 받았습니다</label>
        <button className={btnPrimary} disabled={busy} onClick={async () => {
          if (await call('/api/marketing/consents', 'POST', manual, `${manual.email} 동의를 기록했어요.`)) setManual({ email: '', name: '', company: '', sourceNote: '', confirmed: false });
        }}>기록하기</button>
      </div>

      {/* 4. 동의 목록 */}
      <div className={box}>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="font-bold text-slate-800">수신 동의 목록</div>
          <div className="flex gap-2">
            <input className={field} placeholder="이름·회사·이메일 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">전체</option><option value="consented">동의함</option><option value="pending">확인 대기</option><option value="unsubscribed">수신거부</option>
            </select>
          </div>
        </div>
        {rows.length === 0 ? <div className="text-center py-8 text-sm text-slate-400">아직 기록이 없어요.</div> : (
          <div className="divide-y divide-slate-100">
            {rows.map((c) => (
              <div key={c.email} className="py-2 flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-800 truncate">{c.name || '-'} <span className="font-normal text-slate-500">{c.company || ''}</span></div>
                  <div className="text-xs text-slate-500 truncate">{c.email} · {c.source === 'web_form' ? '신청 화면' : `직접 기록: ${c.sourceNote || ''}`} · {c.status === 'unsubscribed' ? `거부 ${fmt(c.unsubscribedAt)}` : `동의 ${fmt(c.consentedAt)}`}{c.received ? ' · 받음' : ''}</div>
                  {c.needsReconfirm && <div className="text-xs text-amber-600">동의한 지 2년이 다 돼가요. 동의 유지 여부를 따로 안내해야 해요.</div>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs border px-2 py-0.5 rounded-md font-semibold ${STATUS_COLOR[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                  {c.status !== 'unsubscribed' && (
                    <button className="text-xs text-slate-500 underline" disabled={busy} onClick={() => {
                      if (window.confirm(`${c.email} 주소를 수신거부로 바꿀까요? 이후로는 메일이 가지 않아요.`)) call('/api/marketing/consents/unsubscribe', 'POST', { email: c.email }, '수신거부로 바꿨어요.');
                    }}>수신거부 처리</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5-1. 보내는 메일 계정 */}
      <div className={box}>
        <div className="font-bold text-slate-800">보내는 메일 계정</div>
        <p className="text-xs text-slate-500">지금 쓰시는 주소(예: 회사 메일)로 보낼 수 있어요. 비밀번호와 키는 암호화해서 저장하고 화면에 다시 보여 주지 않아요.</p>
        <div className="grid md:grid-cols-2 gap-2">
          <div><span className={label}>보내는 메일 주소</span><input className={field} value={sender.fromEmail} onChange={(e) => setSender({ ...sender, fromEmail: e.target.value })} placeholder="예: hypark@kaisersolution.com" /></div>
          <div><span className={label}>받는 분께 보일 이름</span><input className={field} value={sender.fromName} onChange={(e) => setSender({ ...sender, fromName: e.target.value })} placeholder="예: 카이저솔루션 박현용" /></div>
        </div>
        <div className="space-y-1">
          <label className="flex items-start gap-2 text-sm text-slate-700"><input type="radio" checked={sender.provider === 'smtp'} onChange={() => setSender({ ...sender, provider: 'smtp' })} />
            <span><b>메일 서버로 직접 보내기 (다음·네이버·Gmail 등)</b><br /><span className="text-xs text-slate-500">지금 쓰는 메일 계정 그대로 보내요. 단, 지금 서버(Render 무료)는 이 방식을 막아서, 서버를 유료로 바꿔야 실제로 나가요.</span></span></label>
          <label className="flex items-start gap-2 text-sm text-slate-700"><input type="radio" checked={sender.provider === 'brevo'} onChange={() => setSender({ ...sender, provider: 'brevo' })} />
            <span><b>Brevo로 보내기</b><br /><span className="text-xs text-slate-500">지금 서버에서 바로 돼요(무료 하루 300통). Brevo에 위 주소를 발신 주소로 등록·인증해야 해요.</span></span></label>
        </div>
        {sender.provider === 'smtp' && (
          <div className="space-y-2">
            <div className="flex gap-2 flex-wrap">
              {SMTP_PRESETS.map((p) => (
                <button key={p.label} className={btnGhost} onClick={() => setSender({ ...sender, smtpHost: p.host, smtpPort: p.port, smtpSecure: p.secure })}>{p.label}</button>
              ))}
            </div>
            {SMTP_PRESETS.find((p) => p.host === sender.smtpHost) && <div className="text-xs text-slate-500">{SMTP_PRESETS.find((p) => p.host === sender.smtpHost)!.hint}</div>}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <div className="col-span-2"><span className={label}>SMTP 서버</span><input className={field} value={sender.smtpHost} onChange={(e) => setSender({ ...sender, smtpHost: e.target.value })} /></div>
              <div><span className={label}>포트</span><input type="number" className={field} value={sender.smtpPort} onChange={(e) => setSender({ ...sender, smtpPort: Number(e.target.value) })} /></div>
              <label className="flex items-end gap-2 text-sm text-slate-700 pb-2"><input type="checkbox" checked={sender.smtpSecure} onChange={(e) => setSender({ ...sender, smtpSecure: e.target.checked })} /> SSL</label>
              <div className="col-span-2"><span className={label}>아이디</span><input className={field} value={sender.smtpUser} onChange={(e) => setSender({ ...sender, smtpUser: e.target.value })} autoComplete="off" /></div>
              <div className="col-span-2"><span className={label}>비밀번호(앱 비밀번호) {sender.hasSmtpPass ? '· 저장됨, 바꿀 때만 입력' : ''}</span><input type="password" className={field} value={sender.smtpPass} onChange={(e) => setSender({ ...sender, smtpPass: e.target.value })} autoComplete="new-password" /></div>
            </div>
          </div>
        )}
        {sender.provider === 'brevo' && (
          <div><span className={label}>Brevo API 키 {sender.hasBrevoKey ? '· 저장됨, 바꿀 때만 입력' : ''}</span><input type="password" className={field} value={sender.brevoKey} onChange={(e) => setSender({ ...sender, brevoKey: e.target.value })} autoComplete="new-password" /></div>
        )}
        <div className="text-xs text-slate-500">{sender.verifiedAt ? `마지막 연결 확인 성공: ${fmt(sender.verifiedAt)}` : '아직 연결 확인을 하지 않았어요.'}</div>
        <div className="flex gap-2 flex-wrap">
          <button className={btnPrimary} disabled={busy} onClick={() => call('/api/marketing/sender', 'PUT', sender, '보내는 메일 계정을 저장했어요.')}><Save className="w-3.5 h-3.5" /> 저장</button>
          <button className={btnGhost} disabled={busy || !sender.provider} onClick={() => call('/api/marketing/sender/verify', 'POST', {}, '연결 확인에 성공했어요. (메일은 보내지 않았어요)')}><ShieldCheck className="w-3.5 h-3.5" /> 연결 확인 (메일 안 보냄)</button>
        </div>
      </div>

      {/* 5. 보내는 사람 정보 */}
      <div className={box}>
        <div className="font-bold text-slate-800">보내는 사람 정보 (메일 하단에 표시)</div>
        <div className="grid md:grid-cols-2 gap-2">
          {([['senderCompany', '회사명 (필수)'], ['senderName', '보내는 사람 이름 (필수)'], ['senderPhone', '연락처 (필수)'], ['replyTo', '답장 받을 이메일'], ['senderAddress', '회사 주소']] as [keyof Settings, string][]).map(([k, l]) => (
            <div key={k} className={k === 'senderAddress' ? 'md:col-span-2' : ''}><span className={label}>{l}</span><input className={field} value={settings[k]} onChange={(e) => setSettings({ ...settings, [k]: e.target.value })} /></div>
          ))}
        </div>
        <button className={btnPrimary} disabled={busy} onClick={() => call('/api/marketing/settings', 'PUT', settings, '보내는 사람 정보를 저장했어요.')}><Save className="w-3.5 h-3.5" /> 저장</button>
      </div>

      {/* 6. 안내 메일 설정 */}
      <div className={box}>
        <div className="font-bold text-slate-800">안내 메일 내용과 일정</div>
        <div><span className={label}>제목 ((광고)가 자동으로 앞에 붙어요)</span><input className={field} value={camp.subject} onChange={(e) => setCamp({ ...camp, subject: e.target.value })} /></div>
        <div><span className={label}>본문 HTML (세미나_메일본문.html 내용을 붙여 넣으세요)</span><textarea className={`${field} h-40 font-mono text-xs`} value={camp.html} onChange={(e) => setCamp({ ...camp, html: e.target.value })} /></div>
        {camp.html.trim() && (
          <div><span className={label}>미리보기</span><iframe title="미리보기" sandbox="" srcDoc={camp.html} className="w-full h-72 border border-slate-200 rounded-xl bg-white" /></div>
        )}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <div><span className={label}>발송 시작일</span><input type="date" className={field} value={camp.startDate} onChange={(e) => setCamp({ ...camp, startDate: e.target.value })} /></div>
          <div><span className={label}>하루 최대 인원</span><input type="number" min={1} max={300} className={field} value={camp.dailyCap} onChange={(e) => setCamp({ ...camp, dailyCap: Number(e.target.value) })} /></div>
          <div><span className={label}>보내는 시간 (시작)</span><input type="number" min={8} max={20} className={field} value={camp.sendStartHour} onChange={(e) => setCamp({ ...camp, sendStartHour: Number(e.target.value) })} /></div>
          <div><span className={label}>보내는 시간 (끝, 이 시각 전까지)</span><input type="number" min={9} max={21} className={field} value={camp.sendEndHour} onChange={(e) => setCamp({ ...camp, sendEndHour: Number(e.target.value) })} /></div>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={camp.weekdaysOnly} onChange={(e) => setCamp({ ...camp, weekdaysOnly: e.target.checked })} /> 평일(월~금)만 보내기 · 공휴일은 자동으로 쉬어요</label>
        <div><span className={label}>추가로 쉬는 날 (예: 2026-12-31, 쉼표로 구분)</span><input className={field} value={camp.extraHolidays} onChange={(e) => setCamp({ ...camp, extraHolidays: e.target.value })} /></div>
        <div><span className={label}>먼저 보낼 업종 단어 (앞에 있을수록 먼저)</span><input className={field} value={camp.priorityKeywords} onChange={(e) => setCamp({ ...camp, priorityKeywords: e.target.value })} /></div>
        <div><span className={label}>보내지 않을 회사·단어 (회사명, 이름, 이메일에 들어 있으면 제외)</span><input className={field} value={camp.excludeKeywords} onChange={(e) => setCamp({ ...camp, excludeKeywords: e.target.value })} /></div>
        <div><span className={label}>보내지 않을 주소 (친구·친척 등, 한 줄에 하나)</span><textarea className={`${field} h-20`} value={camp.excludeEmails} onChange={(e) => setCamp({ ...camp, excludeEmails: e.target.value })} /></div>
        <div className="flex gap-2 flex-wrap">
          <button className={btnPrimary} disabled={busy} onClick={() => call('/api/marketing/campaign', 'PUT', campaignPayload(), '안내 메일 설정을 저장했어요.')}><Save className="w-3.5 h-3.5" /> 저장</button>
          <input className={`${field} max-w-xs`} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="시험 메일 받을 내 주소" />
          <button className={btnGhost} disabled={busy || !data.mailerConfigured} onClick={() => {
            if (window.confirm(`저장된 내용으로 ${testTo} 한 곳에만 시험 메일 1통을 보낼까요?`)) call('/api/marketing/test-send', 'POST', { to: testTo }, `${testTo}로 시험 메일을 보냈어요.`);
          }}><Send className="w-3.5 h-3.5" /> 시험 발송</button>
        </div>
      </div>

      {/* 7. 오늘 보낼 사람 미리보기 */}
      <div className={box}>
        <div className="font-bold text-slate-800">오늘({data.today.date}) 보낼 사람 미리보기 · {data.today.recipients.length}명</div>
        {data.today.recipients.length === 0 ? <div className="text-sm text-slate-400">보낼 사람이 없어요.</div> : (
          <ol className="text-sm text-slate-700 list-decimal pl-5 space-y-0.5">
            {data.today.recipients.map((r) => <li key={r.email}>{r.company || '-'} · {r.name || '-'} · {r.email}</li>)}
          </ol>
        )}
        {data.today.skipped.length > 0 && (
          <details className="text-xs text-slate-500"><summary>제외된 {data.today.skipped.length}명</summary>
            <ul className="mt-1 space-y-0.5">{data.today.skipped.map((s) => <li key={s.email}>{s.email} · {s.reason}</li>)}</ul>
          </details>
        )}
      </div>

      {/* 8. 발송 기록 */}
      <div className={box}>
        <div className="font-bold text-slate-800">발송 기록 (최근 200건)</div>
        {data.log.length === 0 ? <div className="text-sm text-slate-400">아직 보낸 메일이 없어요.</div> : (
          <div className="divide-y divide-slate-100 text-xs">
            {data.log.map((l, i) => (
              <div key={i} className="py-1.5 flex justify-between gap-2">
                <span className="truncate">{l.email}</span>
                <span className={l.status === 'sent' ? 'text-emerald-600' : l.status === 'failed' ? 'text-rose-600' : 'text-slate-500'}>
                  {l.status === 'sent' ? '보냄' : l.status === 'failed' ? `실패${l.error ? `: ${l.error.slice(0, 60)}` : ''}` : '보내는 중'} · {fmt(l.created_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
