import { createHash } from 'node:crypto';

export const stages = ['건축허가', '사업계획승인', '착공'];
export const roles = ['developer','contractor','architect','supervisor','operator'];
const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s·()_-]/g,'');
const clean = s => typeof s === 'string' && s.trim().length <= 500 ? s.trim() : '';
const httpsUrl = s => { try { return new URL(s).protocol === 'https:'; } catch { return false; } };
export function day(offset = 0, now = Date.now()) {
  return new Date(now + 9 * 3600000 + offset * 86400000).toISOString().slice(0,10);
}
export function validate(row, sources, start, end, minimum) {
  if (!row || !clean(row.name) || !clean(row.address) || !stages.includes(row.stage) ||
      !/^\d{4}-\d\d-\d\d$/.test(row.date) || row.date < start || row.date > end ||
      !Number.isFinite(row.area) || row.area < minimum ||
      !httpsUrl(row.url) || !sources.has(row.url)) return null;
  const parties = {};
  for (const role of roles) {
    const party = row.parties?.[role];
    if (clean(party?.name) && httpsUrl(party.url) && sources.has(party.url))
      parties[role] = {name: clean(party.name), url: party.url};
  }
  return {name: clean(row.name), address: clean(row.address), permit: clean(row.permit),
    issuer: clean(row.issuer), stage: row.stage, date: row.date, area: row.area, url: row.url, parties};
}
export function plan(projects, row) {
  const name = norm(row.name), address = norm(row.address);
  const key = row.permit && row.issuer ? norm(row.issuer) + '/' + norm(row.permit) : '';
  const possible = projects.filter(p => (key && p.discovery?.key === key) ||
    norm(p.name) === name || norm(p.siteLocation) === address ||
    (Math.min(norm(p.name).length, name.length) >= 5 &&
      (norm(p.name).includes(name) || name.includes(norm(p.name)))));
  const exact = possible.filter(p => (key && p.discovery?.key === key) ||
    (norm(p.name) === name && norm(p.siteLocation) === address && !(key && p.discovery?.key && key !== p.discovery.key)));
  const strong = key && exact.filter(p => p.discovery?.key === key);
  const old = strong && strong.length === 1 ? strong[0] : exact.length === 1 && possible.length === 1 ? exact[0] : null;
  if (!old && possible.length) return {action:'검토', reason:'기존 사업과 식별정보 중복'};
  for (const [role, party] of Object.entries(row.parties)) {
    const values = role === 'developer' ? [old?.endCustomer,old?.developer] : [old?.[role]];
    if (values.some(v => v && norm(v) !== norm(party.name))) return {action:'검토', reason:'기존 업체와 상충'};
  }
  const id = 'weekly-' + createHash('sha256').update(key || name + '/' + address).digest('hex').slice(0,32);
  const p = old ? structuredClone(old) : {id,name:row.name,siteLocation:row.address,status:'opportunity',
    priority:'medium',dueDate:'',contactIds:[],followUps:[],createdAt:new Date().toISOString()};
  const d = p.discovery ??= {key:'',events:{},sources:{}};
  if (!d.key && key) d.key = key;
  const event = d.events[row.stage];
  if (event && event.date !== row.date) return {action:'검토',reason:'기존 단계 일자와 상충'};
  d.events[row.stage] ??= {date:row.date,area:row.area,url:row.url};
  for (const [role,party] of Object.entries(row.parties)) {
    p[role] ||= party.name;
    if (role === 'developer') p.endCustomer ||= party.name;
    d.sources[role] ||= party.url;
  }
  if (JSON.stringify(old) === JSON.stringify(p)) return {action:'동일'};
  if (!event) p.description = [p.description, row.stage + ' ' + row.date + ' · 연면적 ' + row.area.toLocaleString('ko-KR') + '㎡ · ' + row.url].filter(Boolean).join('\n');
  return {action:old ? '갱신' : '신규', project:p};
}
