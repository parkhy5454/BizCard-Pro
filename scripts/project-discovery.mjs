import { createHash } from 'node:crypto';

export const stages = ['심의완료', '건축허가', '사업계획승인', '착공'];
const roles = {developer:'시행사', endCustomer:'발주처', contractor:'시공사', architect:'설계사', supervisor:'감리사', operator:'운영사'};
const clean = value => typeof value === 'string' && value.trim().length <= 500 ? value.trim() : '';
const norm = value => clean(value).normalize('NFKC').toLowerCase().replace(/[\s·()_,]/g,'');
function validUrl(value) {
  try { return ['https:', 'http:'].includes(new URL(value).protocol); }
  catch { return false; }
}

export function week(now = Date.now()) {
  const local = new Date(now + 9 * 3600000);
  const end = local.toISOString().slice(0,10);
  local.setUTCDate(local.getUTCDate() - local.getUTCDay());
  return {start:local.toISOString().slice(0,10), end};
}

const provinces = [
  '서울특별시 서울', '부산광역시 부산', '대구광역시 대구', '인천광역시 인천',
  '광주광역시 광주', '대전광역시 대전', '울산광역시 울산', '세종특별자치시 세종 세종시',
  '경기도 경기', '강원특별자치도 강원도 강원', '충청북도 충북', '충청남도 충남',
  '전북특별자치도 전라북도 전북', '전라남도 전남', '경상북도 경북', '경상남도 경남',
  '제주특별자치도 제주도 제주'
].map(line => line.split(' '));

function location(address) {
  const [first, ...rest] = clean(address).replace(/\s+/g,' ').split(' ');
  const province = provinces.find(group => group.includes(first))?.[0];
  const district = province === '세종특별자치시' ? '' : rest.shift();
  if (!province || (province !== '세종특별자치시' && !/^[가-힣]+[시군구]$/.test(district || ''))) return null;
  const region = [province,district].filter(Boolean).join(' ');
  return {region, address:[region,...rest].join(' '), detail:rest.join(' ')};
}

export function screen(raw, sources, period) {
  const name = clean(raw?.name), site = location(raw?.address);
  const url = validUrl(raw?.url) && sources.has(raw.url) ? raw.url : '';
  const info = {name, address:clean(raw?.address), stage:clean(raw?.stage), date:clean(raw?.date), url};
  const review = reason => ({...info, action:'확인 필요', reason});
  if (raw?.use === '공동주택단독' || (Number.isFinite(raw?.area) && raw.area < 10000)) return null;
  if (!name || !url) return review('사업명 또는 원문 출처 미확인');
  if (!stages.includes(raw.stage)) return review('계획·신청 단계 또는 심의·허가·착공 미확인');
  if (!Number.isFinite(raw.area)) return review('연면적 미확인');
  if (!['비주거','복합용도'].includes(raw.use)) return review('공동주택 단독 여부 미확인');
  if (!site?.detail || /^(미정|미상|일원|미확인)$/.test(site.detail)) return review('시도·시군구 또는 상세 현장 위치 미확인');
  const date = new Date(info.date);
  if (!/^\d{4}-\d\d-\d\d$/.test(info.date) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0,10) !== info.date) return review('실제 사건 일자 미확인');
  if (info.date < period.start || info.date > period.end) return null;
  const parties = {};
  for (const role of Object.keys(roles)) {
    const party = raw.parties?.[role];
    if (clean(party?.name) && validUrl(party.url) && sources.has(party.url))
      parties[role] = {name:clean(party.name),url:party.url};
  }
  return {...info, address:site.address, region:site.region, use:raw.use, area:raw.area,
    issuer:clean(raw.issuer), permit:clean(raw.permit), parties};
}

function najin(name, address) {
  const text = norm(name) + ' ' + norm(address);
  if (!/나진/.test(text) && !(/용산/.test(text) && /특별계획구역/.test(text))) return null;
  if (!/용산|한강로|전자상가|특별계획구역/.test(text) && !/나진.*(?:16동|구역)/.test(text)) return '보류';
  if (/나진.*16동/.test(text)) return '보류';
  const numbers = [...text.matchAll(/(?:특별계획구역|구역)제?(\d+)|제?(\d+)(?:특별계획구역|구역)/g)]
    .map(match => match[1] || match[2]);
  return numbers.length === 1 && ['4','5','6','7','8','10'].includes(numbers[0]) ? numbers[0] : '보류';
}

const core = name => norm(name).replace(/신축공사|건립사업|조성사업|건립공사|신축|프로젝트/g,'');
function matchProject(projects, row, key) {
  const zone = najin(row.name,row.address);
  if (zone === '보류') return {reason:'나진 16동 또는 구역 번호 확인 필요'};
  const matches = [];
  for (const p of projects) {
    const oldSite = location(p.siteLocation);
    const oldKey = p.discovery?.key || (p.issuer && p.permit ? norm(p.issuer)+'/'+norm(p.permit) : '');
    const samePermit = key && oldKey === key;
    const sameRegion = oldSite?.region === row.region;
    const oldZone = najin(p.name,p.siteLocation || '');
    const sameZone = zone && zone === oldZone;
    if (oldSite && !sameRegion && !samePermit) continue;
    const oldProvince = provinces.find(group => group.includes(clean(p.siteLocation).split(/\s+/)[0]));
    if (oldProvince && !row.region.startsWith(oldProvince[0]) && !samePermit) continue;
    if (zone && oldZone && !sameZone && !samePermit) continue;
    const sameAddress = norm(oldSite?.address || p.siteLocation) === norm(row.address);
    const sameName = norm(p.name) === norm(row.name);
    const left = core(p.name), right = core(row.name);
    const similar = Math.min(left.length,right.length) >= 4 && (left.includes(right) || right.includes(left));
    const sameDeveloper = row.parties.developer && norm(p.developer) === norm(row.parties.developer.name);
    const sharedWords = clean(p.name).split(/\s+/).filter(word => word.length >= 3 && right.includes(norm(word)));
    const aliasRisk = sameRegion && (sharedWords.length >= 2 || (sameDeveloper && sharedWords.length > 0));
    const localAddress = norm(p.siteLocation);
    const partial = localAddress.length >= 5 && (norm(row.address).includes(localAddress) ||
      localAddress.includes(norm(row.address)) || (sameRegion && oldSite.detail.length >= 3 &&
      norm(row.address).startsWith(norm(oldSite.address))));
    if (!(samePermit || sameZone || sameAddress || sameName || similar || partial || aliasRisk ||
          (sameRegion && sameDeveloper && !oldSite?.detail))) continue;
    const conflict = (key && oldKey && key !== oldKey) ||
      (oldSite && !sameRegion) || (zone && !sameZone) || (!zone && oldZone);
    matches.push({p, certain:!conflict && (samePermit || sameZone || (sameAddress && sameName))});
  }
  if (matches.length === 1 && matches[0].certain) return {old:matches[0].p};
  if (matches.length || zone) return {reason:zone ? '나진 구역의 기존 기록을 특정할 수 없음' : '중복 가능성 또는 식별정보 충돌'};
  return {};
}

export function plan(projects,row, checked) {
  const key = row.permit && row.issuer ? norm(row.issuer) + '/' + norm(row.permit) : '';
  const {old,reason} = matchProject(projects,row,key);
  const hold = reason => ({action:'확인 필요',reason});
  if (reason) return hold(reason);
  const review = row.stage === '심의완료';
  if (review && old) return {action:'동일'};
  if (old && ['completed','failed'].includes(old.status)) return hold('종료된 영업 기록');
  const id = 'weekly-' + createHash('sha256').update(key || norm(row.name)+'/'+norm(row.address)).digest('hex').slice(0,32);
  if (!old && projects.some(p=>p.id === id)) return hold('기존 ID 충돌');
  const p = old ? structuredClone(old) : {id,name:row.name,priority:'medium',dueDate:'',contactIds:[],followUps:[],createdAt:new Date().toISOString()};
  const changes = [];
  function set(field,label,value,url=row.url) {
    if (p[field] === value) return;
    p[field] = value;
    changes.push({field:label,value,url});
  }
  if (!p.siteLocation?.trim()) set('siteLocation','현장/지역',row.address);
  set('status','진행 단계',review ? 'opportunity' : 'progress');
  const d = p.discovery ??= {key:'',events:{},sources:{}};
  if (!d.key && key) {
    d.key = key;
    changes.push({field:'허가·승인번호',value:row.issuer+' '+row.permit,url:row.url});
  }
  const event = d.events[row.stage];
  if (event && event.date !== row.date) return hold('기존 단계 일자와 상충');
  if (!event) {
    d.events[row.stage] = {date:row.date,area:row.area,url:row.url};
    changes.push({field:row.stage+'일', value:row.date,url:row.url});
  }
  for (const [role,party] of Object.entries(row.parties)) {
    if (p[role]?.trim()) continue;
    set(role,roles[role],party.name,party.url);
    d.sources[role] = party.url;
  }
  if (!changes.length) return {action:'동일'};
  const note = [checked+' 확인',row.stage+' '+row.date,review && '건축허가 전 단계이며 허가·착공 아님',
    '연면적 '+row.area.toLocaleString('ko-KR')+'㎡',row.url].filter(Boolean).join(' · ');
  p.description = [p.description,note].filter(Boolean).join('\n');
  changes.push({field:'메모 추가',value:note,url:row.url});
  return {action:old?'갱신':'신규',project:p,changes};
}
