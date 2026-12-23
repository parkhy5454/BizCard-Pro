import { APP_PUBLIC_URL } from '../appConfig.js';
import { getErrorField } from '../errorUtils.js';
import React, { useRef, useState, useEffect } from 'react';
import { Phone, Building2, Printer, Mail, MapPin, History, Eye, Trash2, Edit3, ChevronLeft, ChevronRight, Sparkles, Navigation, Search, AlertTriangle, X, Brain, Handshake, ArrowRight, ArrowDownUp, Globe, Eraser, Smartphone, MessageSquare, Share2, UserPlus } from 'lucide-react';
import { BusinessCard, ContactGroup, Project, User } from '../types.js';
import { getContactGroupIds } from '../groupUtils.js';
import { getContactImageProxyUrl } from '../imageProxy.js';
import { downloadContactVCard, generateContactVCardText } from '../vcardUtils.js';
import { filterContactsForIntel } from '../contactFilters.js';
import { getTodayLocalStr } from '../dateUtils.js';
import { computeRelationshipInsights, computeMissingParticipants, useDismissedContactIds } from '../relationshipIntel.js';

interface Props {
  contacts: BusinessCard[];
  groups: ContactGroup[];
  // [수정] "관계 인텔리전스" 패널에서 명함과 프로젝트/팔로우업을 엮어서 분석하기 위해 필요
  projects?: Project[];
  // [추가] "관계 인텔리전스" 패널에서 개인/회사 계정에 따라 분석 대상을 다르게 거르기 위해
  // 필요(개인 계정은 모든 명함, 회사 계정은 나만보기·은행/보험/컨설팅 등 그룹 제외).
  currentUser?: User | null;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onSelectContact: (contact: BusinessCard) => void;
  onEditContact: (contact: BusinessCard) => void;
  onDeleteContact: (id: string, e: React.MouseEvent) => void;
  // [추가] 목록 화면(상세보기 안 들어간 상태)에서도 "AI 기업 인텔리전스"를 바로 조회해서
  // 저장할 수 있게 하기 위한 콜백. 안 넘겨주면 그 카드에서는 검색 버튼이 그냥 숨겨진다.
  onUpdateContact?: (contact: BusinessCard) => void;
  // [수정] 인텔리전스 패널에서 "프로젝트 보기"를 누르면 프로젝트 탭으로 이동시키기 위한 콜백 (선택)
  onNavigateToProjects?: () => void;
  // [추가] "관계 인텔리전스" 패널 중 "아직 등록 안 된 참여사" 목록에서 특정 프로젝트로 바로
  // 이동하기 위한 콜백. 안 넘겨주면 onNavigateToProjects로 프로젝트 탭까지만 이동한다.
  onOpenProject?: (projectId: string) => void;
  // [추가] "관계 인텔리전스" 패널의 전화 버튼에서도, 눌렀을 때 자동으로 통화 시도 기록을
  // 남기기 위해 필요. 선택값이라, 이 prop을 안 넘겨도 기존처럼 그냥 전화만 걸린다.
  onAddCallHistory?: (contactId: string, record: { type: 'incoming' | 'outgoing' | 'missed'; note?: string }) => void;
  // [추가] 정렬 방식 — 부모(App.tsx)가 실제 정렬을 처리하고, 여기서는 드롭다운 UI만 보여준다.
  sortOrder?: 'recent' | 'name';
  setSortOrder?: (order: 'recent' | 'name') => void;
  // [추가] 명함 주소에 잘못 섞여 들어간 "\" 문자를 찾아 정리하는 관리자 전용 도구 버튼.
  // 관리자가 아니거나 콜백을 안 넘겨주면 버튼 자체가 안 보인다.
  isAdmin?: boolean;
  onOpenAddressCleanup?: () => void;
}

const formatCallDate = (isoStr: string) => {
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const date = String(d.getDate()).padStart(2, '0');
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${year}년 ${month}월 ${date}일 ${hours}시 ${minutes}분`;
  } catch {
    return isoStr;
  }
};

export const CardGrid: React.FC<Props> = ({ contacts, groups, projects = [], currentUser, searchQuery, setSearchQuery, onSelectContact, onEditContact, onDeleteContact, onUpdateContact, onNavigateToProjects, onOpenProject, onAddCallHistory, sortOrder = 'recent', setSortOrder, isAdmin, onOpenAddressCleanup }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isLeftArrowVisible, setIsLeftArrowVisible] = useState(false);
  const [isRightArrowVisible, setIsRightArrowVisible] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  // [추가] 목록 카드에서 메모를 바로 입력/수정할 때 쓰는 상태 (수정 중인 명함 id와 입력 중인 내용)
  const [memoEditingId, setMemoEditingId] = useState<string | null>(null);
  const [memoDraft, setMemoDraft] = useState('');
  // [추가] 목록 화면의 여러 카드 중 지금 "AI 기업 인텔리전스"를 조회 중인 카드가 어느
  // 것인지 추적한다(카드마다 독립적으로 로딩 상태를 보여주기 위함).
  const [searchingCompanyId, setSearchingCompanyId] = useState<string | null>(null);
  const handleSearchCompanySummary = async (contact: BusinessCard) => {
    if (!contact.company || !onUpdateContact) return;
    setSearchingCompanyId(contact.id);
    try {
      const response = await fetch('/api/company/search-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company: contact.company })
      });
      if (response.ok) {
        const data = await response.json();
        if (data.companyInfo) {
          onUpdateContact({ ...contact, companyInfo: data.companyInfo });
        }
      }
    } catch (error) {
      console.error('Error searching company summary:', error);
    } finally {
      setSearchingCompanyId(null);
    }
  };
  // [수정] 명함이 몇백~몇천 개로 늘어나도 느려지지 않도록, 처음엔 50개만 화면에 그리고
  // 스크롤해서 끝에 가까워지면 50개씩 더 그린다. 데이터 자체는 그대로 다 갖고 있고
  // (검색/지도/중복감지 등 다른 기능에 영향 없음), "화면에 그리는" 개수만 제한한다.
  const [visibleCount, setVisibleCount] = useState<number>(50);
  useEffect(() => {
    setVisibleCount(50);
  }, [searchQuery]);
  const visibleContacts = contacts.slice(0, Math.max(visibleCount, 50));
  const [expandedCallsId, setExpandedCallsId] = useState<string | null>(null);
  const [expandedNavId, setExpandedNavId] = useState<string | null>(null);
  const [cardImageSide, setCardImageSide] = useState<Record<string, 'front' | 'back'>>({});
  // [추가] 명함 보기 방식: 옆으로 넘겨보기(carousel) / 목록 보기(list). 마지막 선택을 기기에 기억한다.
  const [cardViewMode, setCardViewMode] = useState<'carousel' | 'list'>(() => {
    try { return localStorage.getItem('bizcard_card_view_mode') === 'list' ? 'list' : 'carousel'; } catch { return 'carousel'; }
  });
  const changeCardViewMode = (mode: 'carousel' | 'list') => {
    setCardViewMode(mode);
    try { localStorage.setItem('bizcard_card_view_mode', mode); } catch { /* 저장 불가 환경은 무시 */ }
  };
  const todayStr = getTodayLocalStr();
  // [추가] 목록 카드의 "다이렉트 액션" 중 "전달하기"/"앱 추천하기"는 눌렀을 때 잠깐
  // "복사되었습니다" 같은 피드백을 보여주는데, 카드마다 독립적으로 표시되도록 어느
  // 카드(contact.id)에서 지금 그 피드백을 보여줄지만 기억한다(상세보기 모달의
  // shareStatus/inviteStatus와 같은 역할, 목록에는 카드가 여러 장이라 id로 구분).
  const [shareStatusId, setShareStatusId] = useState<string | null>(null);
  const [inviteStatusId, setInviteStatusId] = useState<string | null>(null);

  // [추가] 상세보기 모달(CardDetailModal.tsx)의 "다이렉트 액션" 4가지(통화/문자/전달하기/
  // 앱 추천하기)를 목록 카드에서도 상세보기까지 안 들어가고 바로 쓸 수 있도록 그대로
  // 옮겨왔다("휴대폰 연락처에 저장"은 이미 카드 우측 상단에 있어서 제외).
  const handleGridDialClick = (contact: BusinessCard) => {
    if (!contact.phoneMobile) return;
    onAddCallHistory?.(contact.id, {
      type: 'outgoing',
      note: '(자동 기록) 전화 버튼을 눌러 발신을 시도했습니다.'
    });
  };

  const handleGridShareContact = async (contact: BusinessCard) => {
    const text = [
      `[명함 전달] ${contact.name} · ${contact.company}`,
      `${contact.title}${contact.department ? ' | ' + contact.department : ''}`,
      contact.phoneMobile ? `📞 ${contact.phoneMobile}` : '',
      contact.email ? `📧 ${contact.email}` : '',
      contact.address ? `🏢 ${contact.address}` : ''
    ].filter(Boolean).join('\n');

    const shareFiles: File[] = [];
    if (contact.frontImage) {
      try {
        const res = await fetch(contact.frontImage);
        const blob = await res.blob();
        shareFiles.push(new File([blob], `${contact.name}_명함.jpg`, { type: blob.type || 'image/jpeg' }));
      } catch {
        // 이미지를 파일로 바꾸는 데 실패해도 아래 텍스트/vCard 공유는 그대로 진행한다
      }
    }

    try {
      const nav = navigator;
      if (nav.canShare && typeof File !== 'undefined') {
        try {
          const vcardText = generateContactVCardText(contact);
          const vcardFile = new File([vcardText], `${contact.name}.vcf`, { type: 'text/vcard' });
          const filesWithVCard = [...shareFiles, vcardFile];
          if (nav.canShare({ files: filesWithVCard })) {
            await nav.share({ title: `${contact.name} 명함`, text, files: filesWithVCard });
            return;
          }
          if (shareFiles.length > 0 && nav.canShare({ files: shareFiles })) {
            await nav.share({ title: `${contact.name} 명함`, text, files: shareFiles });
            return;
          }
        } catch {
          // 파일 공유 준비 중 문제가 있으면 아래 텍스트 공유로 조용히 넘어간다
        }
      }
      if (nav.share) {
        await nav.share({ title: `${contact.name} 명함`, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShareStatusId(contact.id);
      setTimeout(() => setShareStatusId(null), 2000);
    } catch (err: unknown) {
      if (getErrorField(err, 'name') !== 'AbortError') {
        console.error('명함 전달 실패:', err);
      }
    }
  };

  const handleGridInviteContact = async (contact: BusinessCard) => {
    const inviteText = [
      `${currentUser?.name ? currentUser.name + '님이' : '지인이'} BizCard Pro를 추천했어요!`,
      `명함을 카메라로 찍기만 하면 AI가 자동으로 인식해서 저장해주는 스마트 명함 관리 앱이에요.`,
      `👉 ${APP_PUBLIC_URL}`
    ].join('\n');

    let channel: 'sms' | 'share' | 'other' = 'other';
    try {
      const nav = navigator;
      if (nav.share) {
        channel = 'share';
        await nav.share({ title: 'BizCard Pro 추천', text: inviteText });
      } else if (contact.phoneMobile) {
        channel = 'sms';
        window.open(`sms:${contact.phoneMobile}?body=${encodeURIComponent(inviteText)}`, '_blank');
      } else {
        await navigator.clipboard.writeText(inviteText);
        setInviteStatusId(contact.id);
        setTimeout(() => setInviteStatusId(null), 2000);
      }

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (currentUser) headers['x-user-id'] = currentUser.id;
        await fetch('/api/invites', {
          method: 'POST',
          headers,
          body: JSON.stringify({ contactId: contact.id, contactName: contact.name, channel })
        });
      } catch (err) {
        console.error('초대 기록 저장 실패:', err);
      }
    } catch (err: unknown) {
      if (getErrorField(err, 'name') !== 'AbortError') {
        console.error('초대 보내기 실패:', err);
      }
    }
  };

  // [수정] "관계 인텔리전스" 패널의 닫기 상태 (오늘 하루만 닫기, 날짜 바뀌면 자동 재표시)
  const [intelDismissedDate, setIntelDismissedDate] = useState<string>(() => {
    try { return localStorage.getItem('bizcard_relationship_intel_dismissed_date') || ''; } catch { return ''; }
  });
  const isIntelDismissed = intelDismissedDate === todayStr;
  // [추가] 모바일에서는 로그인 직후 패널을 접힌 칩(탭 줄)으로 두고, 칩을 눌렀을 때만 펼친다.
  // 이 상태는 저장하지 않고 화면 세션 동안만 유지한다. PC는 기존 동작 그대로.
  const [intelExpandedOnMobile, setIntelExpandedOnMobile] = useState(false);
  const isMobileView = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches;
  const isIntelCollapsed = isIntelDismissed || (isMobileView && !intelExpandedOnMobile);
  const dismissIntelForToday = () => {
    try { localStorage.setItem('bizcard_relationship_intel_dismissed_date', todayStr); } catch {}
    setIntelDismissedDate(todayStr);
  };
  const reopenIntel = () => {
    try { localStorage.removeItem('bizcard_relationship_intel_dismissed_date'); } catch {}
    setIntelDismissedDate('');
  };
  // [수정] "오늘 하루 닫기"(패널 전체, 날짜 지나면 자동 복구)와는 별개로, 특정 거래처 하나만
  // "관계 인텔리전스"에서 계속 빼고 싶을 때를 위한 건별 해제. 날짜와 상관없이 다시 켜기 전까지
  // 계속 유지되고, 로그인한 브라우저(계정)별로만 적용된다(localStorage - 서버에 저장/동기화하지
  // 않으므로 다른 기기·다른 직원에게는 영향 없음). AIIntelligenceView의 "AI 인텔리전스" 탭과
  // 같은 저장소(useDismissedContactIds)를 공유해서, 어느 화면에서 해제하든 양쪽 다 반영된다.
  const { dismissedContactIds: intelDismissedContactIds, dismissContact: dismissIntelContact, resetDismissedContacts: resetDismissedIntelContacts } = useDismissedContactIds();
  const swipeStartX = useRef<number>(0);

  const handleImageSwipeStart = (e: React.TouchEvent) => {
    swipeStartX.current = e.touches[0].clientX;
  };

  // 명함 스와이프 규칙
  //  앞뒤면이 있는 명함
  //  - 오른쪽으로 밀기: 앞면이면 뒷면 보기, 뒷면이면 다음 명함
  //  - 왼쪽으로 밀기: 뒷면이면 앞면 보기, 앞면이면 이전 명함
  //  앞면만 있는 명함
  //  - 오른쪽으로 밀기: 다음 명함
  //  - 왼쪽으로 밀기: 이전 명함
  const handleImageSwipeEnd = (contactId: string, hasBack: boolean) => (e: React.TouchEvent) => {
    const deltaX = e.changedTouches[0].clientX - swipeStartX.current;
    if (Math.abs(deltaX) < 40) return; // 스와이프로 인정할 최소 이동거리
    const side = cardImageSide[contactId] || 'front';
    const flipTo = (next: 'front' | 'back') => setCardImageSide((prev) => ({ ...prev, [contactId]: next }));
    // 이동 방향을 반대로: 오른쪽으로 밀면 이전 명함, 왼쪽으로 밀면 다음 명함
    // (앞뒤 전환 규칙은 그대로: 앞면 오른쪽=뒷면, 뒷면 왼쪽=앞면)
    if (deltaX > 0) {
      if (side === 'front' && hasBack) flipTo('back');
      else scroll('left');
    } else {
      if (side === 'back') flipTo('front');
      else scroll('right');
    }
  };

  const checkScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setIsLeftArrowVisible(scrollLeft > 10);
      setIsRightArrowVisible(scrollLeft + clientWidth < scrollWidth - 10);

      // Estimate current index based on item size
      const cardWidth = scrollRef.current.firstElementChild?.clientWidth || 380;
      const index = Math.min(
        Math.max(0, Math.round(scrollLeft / (cardWidth + 24))),
        contacts.length - 1
      );
      setCurrentIndex(index);

      // [수정] 오른쪽 끝(카드 약 2장 정도 남았을 때)에 가까워지면 50개씩 더 그린다.
      const nearEnd = scrollLeft + clientWidth > scrollWidth - (cardWidth + 24) * 2;
      if (nearEnd) {
        setVisibleCount((prev) => (prev < contacts.length ? Math.min(prev + 50, contacts.length) : prev));
      }
    }
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.addEventListener('scroll', checkScroll, { passive: true });
      // Run on next tick once dimensions are computed
      const timer = setTimeout(checkScroll, 100);
      return () => {
        el.removeEventListener('scroll', checkScroll);
        clearTimeout(timer);
      };
    }
  }, [contacts]);

  // [수정] 명함 한 장 단위로 이동한다. 예전에는 scrollBy(거리)로 움직여서, 스냅(snap) 위치와
  // 어긋나거나 스와이프 중에 끊기면 옆 카드로 제대로 넘어가지 않았다. 지금은 "몇 번째 카드인지"를
  // 계산해서 그 카드 위치로 정확히 이동한다(카드 간격 = 카드 폭 + gap 24px).
  const scroll = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const step = (el.firstElementChild?.clientWidth || 380) + 24;
    const current = Math.round(el.scrollLeft / step);
    const lastIndex = Math.max(0, el.children.length - 1);
    const next = Math.min(lastIndex, Math.max(0, current + (direction === 'right' ? 1 : -1)));
    el.scrollTo({ left: next * step, behavior: 'smooth' });
  };

  if (contacts.length === 0 && !searchQuery) {
    return (
      <div className="py-20 text-center">
        <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-4 text-slate-400">
          <Building2 className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-bold text-slate-700 mb-1">등록된 명함이 없습니다</h3>
        <p className="text-sm text-slate-500 max-w-sm mx-auto mb-6">
          상단의 '명함 스캔/등록' 버튼을 눌러 카메라 사진이나 이미지를 업로드하고 AI OCR 자동 파싱을 체험해보세요.
        </p>
      </div>
    );
  }

  let dismissedIntelChip: React.ReactNode = null;
  return (
    <div className="space-y-3">
      {/* 🧠 관계 인텔리전스: 명함 + 프로젝트 + 팔로우업 + 통화기록을 엮어서
          "지금 누구를 챙겨야 하는지, 왜"까지 알려주는 패널 */}
      {(() => {
        // [추가] 회사(company) 계정에 한해서만 "나만 보기(비공개)" 그룹 + 은행/보증/보험/
        // 컨설팅/투자/변호사/변리사, 인증/연구소/협회 그룹에 속한 명함을 실제 영업 대상
        // 거래처가 아니므로 이 패널의 분석 대상에서 제외한다. 개인(individual) 계정은
        // 모든 명함을 그대로 쓴다.
        const intelContacts = filterContactsForIntel(contacts, groups, currentUser?.type);

        // [수정] 채점 로직은 CardGrid·AIIntelligenceView가 공유하는 relationshipIntel.ts로
        // 옮겼다. 프로젝트에 명함이 직접 연결(contactIds)돼 있지 않아도, 명함 회사명이
        // 프로젝트의 "영업 파이프라인 정보"(최종고객/발주처, 시공사, 건축설계사 등) 칸과
        // 일치하면 관련 있는 것으로 보고 함께 분석한다.
        const insights = computeRelationshipInsights(intelContacts, projects);
        // [수정] 건별로 해제한 거래처는 순위 계산에서 아예 빼서, 그 자리에 다음 순위
        // 거래처가 대신 올라오게 한다(해제해도 계속 5곳이 채워져 보이도록).
        const rankedInsights = insights.filter((i) => !intelDismissedContactIds.includes(i.contact.id));
        const topInsights = rankedInsights.slice(0, 5);

        // [추가] 진행중/기회 프로젝트의 파이프라인 참여사 칸에는 회사명이 적혀 있는데, 그
        // 회사의 명함이 아직 하나도 등록돼 있지 않은 경우를 찾아서 같이 안내한다. 그룹
        // 필터링 전의 전체 명함(contacts)을 기준으로 "이미 있는데 못 찾은" 오탐을 막는다.
        const missingParticipants = computeMissingParticipants(projects, contacts).slice(0, 5);

        if (topInsights.length === 0 && missingParticipants.length === 0) return null;

        // 오늘 이미 닫은 상태면, 완전히 숨기지 않고 작은 뱃지로 흔적을 남긴다
        if (isIntelCollapsed) {
          dismissedIntelChip = (
            <button
              onClick={isIntelDismissed ? reopenIntel : () => setIntelExpandedOnMobile(true)}
              className="flex-1 min-w-0 h-10 flex items-center justify-center gap-1 px-2 rounded-2xl bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-indigo-600 text-xs font-semibold whitespace-nowrap text-center transition-all"
            >
              <Handshake className="w-3.5 h-3.5 shrink-0" />
              <span>챙길 거래처({topInsights.length}곳)</span>
            </button>
          );
          return null;
        }

        return (
          <div className="relative bg-white px-4 pt-1 pb-3 -mt-2 animate-fadeIn max-w-3xl mx-auto">
            <button
              onClick={isMobileView ? () => setIntelExpandedOnMobile(false) : dismissIntelForToday}
              className="absolute top-3 right-3 p-1.5 rounded-lg text-indigo-400 hover:text-indigo-700 hover:bg-indigo-100 transition-colors"
              title={isMobileView ? '접기' : '오늘 하루 닫기'}
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2.5 mb-2">
              <div className="w-8 h-8 flex items-center justify-center bg-indigo-100 text-indigo-600 rounded-lg border border-indigo-200 shrink-0">
                <Handshake className="w-4 h-4" />
              </div>
              <div className="pr-6">
                <h4 className="text-sm font-bold text-slate-900">
                  지금 챙기면 좋은 거래처{topInsights.length > 0 && ` ${topInsights.length}곳`}
                </h4>
                {/* [추가] 건별로 해제한 거래처가 있으면, 실수로 뺐을 때 되돌릴 수 있게 안내 겸
                    복구 버튼을 같이 보여준다. */}
                {intelDismissedContactIds.length > 0 && (
                  <button
                    onClick={resetDismissedIntelContacts}
                    className="text-[11px] text-indigo-400 hover:text-indigo-600 underline mt-1"
                  >
                    개별 해제한 거래처 {intelDismissedContactIds.length}곳 있음 · 전체 되돌리기
                  </button>
                )}
              </div>
            </div>

            {topInsights.length > 0 && (
            <div className="space-y-0 md:space-y-2">
              {topInsights.map((insight) => (
                <div
                  key={insight.contact.id}
                  className="flex items-center justify-between gap-3 bg-white border-b border-slate-200 md:border rounded-none md:rounded-2xl py-3.5 md:p-3 hover:border-blue-400 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-base md:text-sm font-bold text-slate-800">{insight.contact.name}</span>
                      <span className="text-sm md:text-xs text-slate-700">{insight.contact.company}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-xs md:text-[10px] font-bold border ${
                        insight.urgencyLabel === '높음'
                          ? 'bg-rose-50 text-rose-600 border-rose-200'
                          : 'bg-amber-50 text-amber-600 border-amber-200'
                      }`}>
                        긴급도 {insight.urgencyLabel}
                      </span>
                    </div>
                    <p className="text-sm md:text-[11px] text-slate-800 mt-1 truncate">
                      {insight.reasonText} · <span className="font-mono">{insight.daysSince}일째 활동 없음</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {insight.contact.phoneMobile && (
                      <a
                        href={`tel:${insight.contact.phoneMobile}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddCallHistory?.(insight.contact.id, {
                            type: 'outgoing',
                            note: '(자동 기록) 전화 버튼을 눌러 발신을 시도했습니다.'
                          });
                        }}
                        className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-600 transition-colors"
                        title="전화 걸기"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      onClick={() => onSelectContact(insight.contact)}
                      className="flex items-center gap-1 px-2.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs md:text-[11px] font-bold transition-colors"
                    >
                      <span>상세보기</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                    {/* [추가] 이 거래처 하나만 관계 인텔리전스에서 계속 빼고 싶을 때 - 패널
                        전체를 닫는 우측 상단 X("오늘 하루 닫기")와 달리, 이건 날짜와 상관없이
                        다시 켜기(위 "전체 되돌리기") 전까지 이 거래처만 계속 제외된다. */}
                    <button
                      onClick={(e) => { e.stopPropagation(); dismissIntelContact(insight.contact.id); }}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors"
                      title="이 거래처는 지금 챙기면 좋은 거래처에서 그만 알려주기"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            )}

            {/* [추가] 진행중/기회 프로젝트의 "영업 파이프라인 정보"(최종고객·시공사·설계사 등)
                칸에는 회사명이 적혀 있는데, 그 회사의 명함이 아직 하나도 등록돼 있지 않은
                경우를 같이 안내한다. 명함 등록을 놓친 참여사를 챙길 수 있게 하기 위함. */}
            {missingParticipants.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-200">
                <p className="text-base md:text-xs font-bold text-slate-900 mb-2">
                  📇 아직 명함이 없는 프로젝트 참여사 {missingParticipants.length}곳
                </p>
                <div className="space-y-0 md:space-y-1.5">
                  {missingParticipants.map((mp) => (
                    <div
                      key={`${mp.projectId}-${mp.roleLabel}-${mp.companyName}`}
                      className="flex items-center justify-between gap-3 bg-white border-b border-slate-200 md:border rounded-none md:rounded-xl py-3 md:py-2 px-0 md:px-3"
                    >
                      <p className="min-w-0 flex-1 text-base md:text-[11px] text-slate-800 truncate">
                        <span className="font-bold text-slate-700">{mp.companyName}</span>
                        <span className="text-slate-400"> · {mp.roleLabel} · "{mp.projectName}"</span>
                      </p>
                      <button
                        onClick={() => (onOpenProject ? onOpenProject(mp.projectId) : onNavigateToProjects?.())}
                        className="shrink-0 px-3 py-2 md:py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-sm md:text-[11px] font-bold transition-colors"
                      >
                        프로젝트 보기
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 명함 검색 영역 */}
      <div className="max-w-lg mx-auto flex items-center gap-2">
        {dismissedIntelChip}
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
          <input
            type="text"
            placeholder="검색..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => {
              // [수정] 아이폰에서 검색창을 누르면 키보드가 올라오면서 사파리가 페이지 전체를
              // 위로 밀어 올려 상단 로고·메뉴가 가려졌다. 키보드가 올라오는 동작이 끝난 뒤
              // 페이지 스크롤을 맨 위로 되돌린다. 이 검색창에만 적용되어 다른 입력칸에는 영향이 없다.
              window.setTimeout(() => {
                window.scrollTo(0, 0);
                document.documentElement.scrollTop = 0;
                document.body.scrollTop = 0;
              }, 300);
            }}
            className="w-full h-10 pl-11 pr-4 py-0 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-700 transition-all placeholder:text-slate-400 shadow-inner"
          />
        </div>
        {/* [추가] 정렬 방식 선택 - 최신순(기본)/이름순 */}
        {setSortOrder && (
          <div className="relative flex-1 min-w-0">
            <ArrowDownUp className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'recent' | 'name')}
              className="w-full h-10 pl-8 pr-3 py-0 rounded-2xl bg-white border border-slate-200 text-xs font-semibold text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 appearance-none cursor-pointer shadow-inner"
              title="명함 정렬 방식"
            >
              <option value="recent">최신 등록순</option>
              <option value="name">이름순</option>
            </select>
          </div>
        )}
        {/* [추가] 관리자 전용 - 명함 주소에 잘못 섞여 들어간 "\" 문자 찾아서 정리하는 도구 */}
        {isAdmin && onOpenAddressCleanup && (
          <button
            onClick={onOpenAddressCleanup}
            title="명함 주소에 섞인 '\' 문자 정리 (관리자 전용)"
            className="shrink-0 p-2.5 rounded-2xl bg-white border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-300 transition-all shadow-inner"
          >
            <Eraser className="w-4 h-4" />
          </button>
        )}
      </div>

      {contacts.length === 0 ? (
        <div className="py-16 text-center">
          <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400 border border-slate-200">
            <Search className="w-6 h-6 text-slate-500" />
          </div>
          <h3 className="text-base font-bold text-slate-600 mb-1">검색 결과가 없습니다</h3>
          <p className="text-xs text-slate-400 mb-4">
            '{searchQuery}'에 일치하는 이름 또는 회사명의 명함이 없습니다.
          </p>
          <button
            onClick={() => setSearchQuery('')}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold rounded-xl border border-slate-200 transition-all cursor-pointer"
          >
            검색어 초기화
          </button>
        </div>
      ) : (
        <>
          {/* 보기 방식 전환: 옆으로 넘겨보기 / 목록 보기 */}
          <div className="flex items-center justify-between px-1 mb-2 text-xs">
            <span className="text-slate-500 font-semibold">총 {contacts.length}명의 명함</span>
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => changeCardViewMode('carousel')}
                className={`px-3 py-1 rounded-lg font-bold transition-colors ${cardViewMode === 'carousel' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <span className="md:hidden">넘겨보기</span>
                <span className="hidden md:inline">바둑판</span>
              </button>
              <button
                type="button"
                onClick={() => changeCardViewMode('list')}
                className={`px-3 py-1 rounded-lg font-bold transition-colors ${cardViewMode === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
              >
                목록 보기
              </button>
            </div>
          </div>

          {/* 목록 보기: 세로로 쭉 보고 골라서 열기 */}
          {cardViewMode === 'list' && (
            <div className="space-y-2 pb-4">
              {/* PC 전용: 표 머리줄 */}
              <div className="hidden md:flex items-center gap-3 px-3 text-xs font-semibold text-slate-400">
                <div className="w-20 shrink-0" />
                <div className="w-48 lg:w-56">이름 · 직책</div>
                <div className="flex-1">회사</div>
                <div className="w-36 shrink-0">전화</div>
                <div className="hidden lg:block w-56 shrink-0">메일</div>
              </div>
              {visibleContacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectContact(c)}
                  className="w-full flex items-center gap-3 bg-white border border-slate-200 rounded-2xl p-3 text-left hover:shadow-md hover:border-indigo-300 transition-all"
                >
                  <div className="w-20 h-12 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                    {getContactImageProxyUrl(c, 'front') ? (
                      <img src={getContactImageProxyUrl(c, 'front')} alt="" referrerPolicy="no-referrer" className="w-full h-full object-contain" />
                    ) : (
                      <span className="text-[10px] text-slate-400">이미지 없음</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 md:flex-none md:w-48 lg:w-56">
                    <div className="text-sm font-bold text-slate-900 truncate">{c.name}</div>
                    <div className="text-xs text-slate-500 truncate md:hidden">{[c.title, c.company].filter(Boolean).join(' · ')}</div>
                    <div className="text-xs text-slate-500 truncate hidden md:block">{[c.title, c.department].filter(Boolean).join(' · ')}</div>
                  </div>
                  {/* PC 전용: 회사 / 전화 / 메일을 칸으로 나눠 표처럼 보여준다 */}
                  <div className="hidden md:block min-w-0 flex-1 text-sm text-slate-700 truncate">{c.company}</div>
                  <div className="text-[11px] text-slate-400 shrink-0 hidden sm:block md:hidden">{c.phoneMobile || c.phoneOffice || ''}</div>
                  <div className="hidden md:block w-36 shrink-0 text-sm text-slate-600 truncate">{c.phoneMobile || c.phoneOffice || ''}</div>
                  <div className="hidden lg:block w-56 shrink-0 text-sm text-slate-500 truncate">{c.email}</div>
                </button>
              ))}
              {visibleCount < contacts.length && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => Math.min(prev + 50, contacts.length))}
                  className="hidden md:flex w-full items-center justify-center py-3 rounded-2xl border border-dashed border-slate-300 text-sm font-bold text-slate-500 hover:text-indigo-600 hover:border-indigo-400"
                >
                  {contacts.length - visibleCount}명 더 보기
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between px-1 mb-2 text-xs" style={cardViewMode === 'list' ? { display: 'none' } : undefined}>
            <span className="text-slate-500 font-semibold">총 {contacts.length}명의 명함</span>
            <div className="flex md:hidden items-center gap-1.5 shrink-0">
              <span className="text-blue-500 font-semibold">옆으로 밀어서 보기</span>
              <button
                type="button"
                onClick={() => scroll('left')}
                disabled={!isLeftArrowVisible}
                aria-label="이전 명함"
                className="w-7 h-7 rounded-full bg-white border border-slate-200 text-slate-600 flex items-center justify-center hover:bg-indigo-600 hover:border-indigo-500 hover:text-white disabled:opacity-30 disabled:hover:bg-white disabled:hover:text-slate-600 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scroll('right')}
                disabled={!isRightArrowVisible}
                aria-label="다음 명함"
                className="w-7 h-7 rounded-full bg-white border border-slate-200 text-slate-600 flex items-center justify-center hover:bg-indigo-600 hover:border-indigo-500 hover:text-white disabled:opacity-30 disabled:hover:bg-white disabled:hover:text-slate-600 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="relative group/slider w-full" style={cardViewMode === 'list' ? { display: 'none' } : undefined}>
        {/* 가로 스크롤 카드 컨테이너 */}
        <div
          ref={scrollRef}
          className="flex overflow-x-auto gap-6 pb-4 pt-1 px-[calc(7.5vw-16px)] sm:px-0 scroll-smooth snap-x snap-mandatory scrollbar-none md:grid md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 md:overflow-visible md:snap-none md:gap-5"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {visibleContacts.map((contact) => {
            const contactGroups = getContactGroupIds(contact).map((gid) => groups.find((g) => g.id === gid)).filter((g): g is ContactGroup => Boolean(g));
            return (
              <div
                key={contact.id}
                onClick={() => onSelectContact(contact)}
                onTouchStart={handleImageSwipeStart}
                onTouchEnd={handleImageSwipeEnd(contact.id, !!contact.backImage)}
                className="group relative bg-white rounded-none md:rounded-2xl border-y md:border border-slate-200 hover:shadow-xl overflow-hidden cursor-pointer transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-blue-500/10 flex flex-col justify-between w-[85vw] sm:w-[380px] md:w-auto md:min-w-0 shrink-0 snap-center md:snap-start touch-pan-y"
              >
                {/* 카드 상단 배너 & 사진 프리뷰 배경 (명함 비율에 맞춰 전체가 보이도록, 뒷면 있으면 좌우로 밀어서 전환) */}
                <div
                  className="aspect-[1.586/1] relative overflow-hidden bg-white border-b border-slate-200 md:border-b-0"
                >
                  {(() => {
                    const side = cardImageSide[contact.id] || 'front';
                    const useBack = side === 'back' && !!contact.backImage;
                    const shownImage = useBack ? getContactImageProxyUrl(contact, 'back') : getContactImageProxyUrl(contact, 'front');
                    return shownImage ? (
                      <img
                        src={shownImage}
                        alt={contact.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain group-hover:scale-105 transition-all duration-500 select-none"
                        draggable={false}
                      />
                    ) : (
                      <div className="w-full h-full bg-white flex items-center justify-center">
                        <span className="text-4xl font-extrabold text-white/10 tracking-widest">{contact.company || 'BIZCARD'}</span>
                      </div>
                    );
                  })()}

                  {/* 앞/뒤 전환 점 표시기 (뒷면 있을 때만) */}
                  {contact.backImage && (
                    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 z-10">
                      <span className={`w-1.5 h-1.5 rounded-full transition-all ${(cardImageSide[contact.id] || 'front') === 'front' ? 'bg-white' : 'bg-white/40'}`} />
                      <span className={`w-1.5 h-1.5 rounded-full transition-all ${(cardImageSide[contact.id] || 'front') === 'back' ? 'bg-white' : 'bg-white/40'}`} />
                    </div>
                  )}
                  
                  {/* [수정] 예전엔 사진 위에 얹혀있던 뱃지/아이콘이 밝은 사진 위에서도 잘 보이라고
                  이 어두운 그라디언트를 항상 깔아뒀는데, 그 아이콘들을 본문 영역으로 옮기면서
                  더 이상 필요 없어졌다. 흰 배경으로 자동 생성된 명함 이미지가 이 오버레이 때문에
                  아래쪽이 탁하게 어두워 보이는 문제가 있어서, 뒷면 표시 점(dot)이 실제로 있을
                  때만 아주 옅게 깔아준다. */}
                  {contact.backImage && (
                    <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-slate-900/40 to-transparent pointer-events-none" />
                  )}

                  {/* [수정] 그룹 뱃지가 사진 위에 겹쳐있으면, 실제 명함 사진에 찍힌 회사명/로고와
                  겹쳐서 안 보이는 경우가 많았다(특히 회사명이 카드 왼쪽 위에 있는 경우). 사진
                  위에 얹는 대신, 아래 본문 텍스트 영역으로 옮겨서 항상 명확하게 보이게 한다. */}

                  {/* [수정] 삭제/수정 액션: 기존엔 PC 마우스 호버 시에만 나타났는데, 휴대폰은 "호버" 개념이
                      없어서 이 버튼 자체가 안 보이는 문제가 있었다. 그래서 작은 화면(터치 기기로 간주)에서는
                      항상 보이게 하고, 큰 화면(마우스 사용 PC)에서는 기존처럼 호버할 때만 나타나게 유지한다. */}
                  <div className="absolute top-3 right-3 flex items-center gap-1.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all duration-200 z-10">
                    {/* [추가] 캠카드의 "아이폰에 저장" 버튼과 동일한 기능. 목록에서 바로 이
                    명함을 vCard(.vcf) 파일로 받아서, 아이폰(iOS Safari)이면 곧바로 "연락처에
                    추가" 화면이 뜬다. 상세보기까지 들어가지 않아도 한 번의 클릭으로 되도록
                    목록 카드에도 같이 넣었다. */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadContactVCard(contact);
                      }}
                      title="휴대폰 연락처에 저장 (vCard)"
                      className="w-8 h-8 rounded-full bg-white/80 hover:bg-emerald-600 text-slate-600 hover:text-white flex items-center justify-center shadow transition-all duration-150 cursor-pointer"
                    >
                      <Smartphone className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditContact(contact);
                      }}
                      title="명함 수정"
                      className="w-8 h-8 rounded-full bg-white/80 hover:bg-indigo-600 text-slate-600 hover:text-white flex items-center justify-center shadow transition-all duration-150 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => onDeleteContact(contact.id, e)}
                      title="명함 삭제"
                      className="w-8 h-8 rounded-full bg-white/80 hover:bg-rose-600 text-slate-600 hover:text-white flex items-center justify-center shadow transition-all duration-150 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 카드 본문 내용 */}
                <div className="p-5 flex-1 flex flex-col justify-start space-y-4">
                  
                  {/* [수정] 명함 하나가 여러 그룹에 속할 수 있게 되면서, 뱃지도 여러 개
                  나란히 보여준다. */}
                  {contactGroups.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {contactGroups.map((g) => (
                        <span key={g.id} className={`self-start px-2.5 py-0.5 rounded-full text-xs font-semibold border shadow-sm bg-rose-50 text-rose-700 border-rose-200`}>
                          {g.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 이름 & 소속 */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-xl font-bold text-slate-900 tracking-tight group-hover:text-blue-600 transition-colors">
                          {contact.name}
                        </h3>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100">
                          {contact.title || '직책 미입력'}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-600 mt-1 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="truncate">{contact.company || '회사 미입력'} {contact.department ? `(${contact.department})` : ''}</span>
                      </p>
                    </div>

                    {/* 명함 앞/뒤 이미지 표시 아이콘 */}
                    <div className="flex items-center gap-1 shrink-0 text-slate-500 bg-slate-100 px-2 py-1 rounded-lg text-xs font-mono">
                      <Eye className="w-3.5 h-3.5 text-blue-400" />
                      <span>{contact.backImage ? '앞·뒤' : '앞면'}</span>
                    </div>
                  </div>

                  {/* 연락처 분리 정보 (핸드폰 / 사무실 / 팩스) */}
                  <div className="space-y-1 pt-2 border-t border-slate-200 text-sm text-slate-600">
                    {contact.phoneMobile && (
                      <div className="flex items-center gap-2 py-1.5">
                        <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-slate-500 w-12 font-medium">핸드폰:</span>
                        <a href={`tel:${contact.phoneMobile}`} onClick={(e) => { e.stopPropagation(); onAddCallHistory?.(contact.id, { type: 'outgoing', note: '(자동 기록) 번호를 눌러 발신을 시도했습니다.' }); }} className="font-mono text-slate-800 font-semibold underline decoration-slate-300 underline-offset-2 active:text-emerald-600">{contact.phoneMobile}</a>
                      </div>
                    )}

                    {contact.phoneOffice && (
                      <div className="flex items-center gap-2 py-1.5">
                        <Building2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="text-slate-500 w-12 font-medium">사무실:</span>
                        <a href={`tel:${contact.phoneOffice}`} onClick={(e) => { e.stopPropagation(); onAddCallHistory?.(contact.id, { type: 'outgoing', note: '(자동 기록) 회사 번호를 눌러 발신을 시도했습니다.' }); }} className="font-mono text-slate-700 underline decoration-slate-300 underline-offset-2 active:text-blue-600">{contact.phoneOffice}</a>
                      </div>
                    )}

                    {contact.phoneFax && (
                      <div className="flex items-center gap-2 py-1.5">
                        <Printer className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="text-slate-500 w-12 font-medium">팩스:</span>
                        <span className="font-mono text-slate-600">{contact.phoneFax}</span>
                      </div>
                    )}

                    {contact.email && (
                      <div className="flex items-center gap-2 truncate text-slate-500 pt-1">
                        <Mail className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                        <a href={`mailto:${contact.email}`} onClick={(e) => e.stopPropagation()} className="truncate underline decoration-slate-300 underline-offset-2 active:text-indigo-600">{contact.email}</a>
                      </div>
                    )}

                    {contact.website && (
                      <div className="flex items-center gap-2 truncate text-sky-600 pt-1">
                        <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <a
                          href={contact.website.startsWith('http') ? contact.website : `https://${contact.website}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="truncate hover:underline"
                        >
                          {contact.website}
                        </a>
                      </div>
                    )}

                    <div className="pt-1 border-t border-slate-200 space-y-1.5">
                      <div 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (contact.address && contact.address !== '주소 미등록') {
                            setExpandedNavId(expandedNavId === contact.id ? null : contact.id);
                          }
                        }}
                        className={`flex items-center justify-between gap-2 p-1 rounded-lg transition-all ${
                          contact.address && contact.address !== '주소 미등록' 
                            ? 'hover:bg-slate-100 cursor-pointer text-slate-600' 
                            : 'text-slate-400'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate min-w-0">
                          <MapPin className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                          <span className="truncate text-xs font-medium" title={contact.address || '주소 미등록'}>
                            {contact.address || '주소 미등록'}
                          </span>
                        </div>
                        {contact.address && contact.address !== '주소 미등록' && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold font-mono shrink-0 transition-colors ${
                            expandedNavId === contact.id ? 'bg-blue-500/20 text-blue-600' : 'bg-slate-100 text-slate-500 hover:text-blue-600'
                          }`}>
                            길찾기
                          </span>
                        )}
                      </div>

                      {expandedNavId === contact.id && contact.address && (
                        <div 
                          onClick={(e) => e.stopPropagation()}
                          className="flex flex-wrap gap-1 bg-slate-100 p-2 rounded-lg border border-slate-200 items-center justify-center"
                        >
                          <button
                            onClick={() => {
                              const enc = encodeURIComponent(contact.address);
                              window.open(`tmap://search?name=${enc}`, '_blank');
                              setTimeout(() => {
                                window.open(`https://search.naver.com/search.naver?query=${enc}+길찾기`, '_blank');
                              }, 500);
                            }}
                            className="text-[10px] px-1.5 py-0.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 rounded border border-amber-500/20 transition-all font-bold cursor-pointer"
                          >
                            티맵
                          </button>
                          <button
                            onClick={() => window.open(`https://map.kakao.com/link/search/${encodeURIComponent(contact.address)}`, '_blank')}
                            className="text-[10px] px-1.5 py-0.5 bg-yellow-400/10 hover:bg-yellow-400/20 text-yellow-500 rounded border border-yellow-400/20 transition-all font-bold cursor-pointer"
                          >
                            카카오
                          </button>
                          <button
                            onClick={() => window.open(`https://map.naver.com/v5/search/${encodeURIComponent(contact.address)}`, '_blank')}
                            className="text-[10px] px-1.5 py-0.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded border border-emerald-500/20 transition-all font-bold cursor-pointer"
                          >
                            네이버
                          </button>
                          <button
                            onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(contact.address)}`, '_blank')}
                            className="text-[10px] px-1.5 py-0.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded border border-blue-500/20 transition-all font-bold cursor-pointer"
                          >
                            구글맵
                          </button>
                          <button
                            onClick={() => window.open(`https://maps.apple.com/?q=${encodeURIComponent(contact.address)}`, '_blank')}
                            className="text-[10px] px-1.5 py-0.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 rounded border border-purple-500/20 transition-all font-bold cursor-pointer"
                          >
                            애플맵
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* [추가] "다이렉트 액션" - 상세보기 모달까지 안 들어가도 목록 카드에서 바로
                  통화/문자/전달/앱추천을 할 수 있게 한다("휴대폰 연락처에 저장"은 카드 우측
                  상단에 이미 있어서 여기선 뺌). 카드 안이라 상세보기보다 좁으므로 2x2로 배치. */}
                  <div
                    className="grid grid-cols-2 gap-1.5 pt-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <a
                      href={contact.phoneMobile ? `tel:${contact.phoneMobile}` : '#'}
                      onClick={() => contact.phoneMobile && handleGridDialClick(contact)}
                      className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg font-bold text-[10px] transition-all ${contact.phoneMobile ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white hover:from-emerald-500 hover:to-teal-500 active:scale-95' : 'bg-slate-100 text-slate-400 pointer-events-none'}`}
                    >
                      <Phone className="w-3 h-3" />
                      <span>핸드폰 통화</span>
                    </a>
                    <a
                      href={contact.phoneMobile ? `sms:${contact.phoneMobile}` : '#'}
                      className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg font-bold text-[10px] transition-all ${contact.phoneMobile ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-500 hover:to-indigo-500 active:scale-95' : 'bg-slate-100 text-slate-400 pointer-events-none'}`}
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>문자 보내기</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleGridShareContact(contact)}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-white border border-slate-200 hover:border-indigo-500/50 text-slate-700 font-bold text-[10px] transition-colors truncate"
                    >
                      <Share2 className="w-3 h-3 text-indigo-400 shrink-0" />
                      <span className="truncate">{shareStatusId === contact.id ? '복사됨!' : '외부로 전달'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGridInviteContact(contact)}
                      className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-200 hover:border-indigo-300 text-indigo-700 font-bold text-[10px] transition-colors truncate"
                    >
                      <UserPlus className="w-3 h-3 shrink-0" />
                      <span className="truncate">{inviteStatusId === contact.id ? '복사됨!' : '앱 추천하기'}</span>
                    </button>
                  </div>

                  {/* [수정] 예전엔 companyInfo가 있을 때만 이 박스가 보였는데, 그러면 아직
                  조회 안 한 명함은 검색할 방법이 아예 없었다. 상세보기 안 들어가고도 바로
                  조회할 수 있게, 항상 박스를 보여주고 "AI 기업 인텔리전스" 검색 버튼을
                  같이 둔다(이름은 상세보기 화면과 통일). */}
                  <div
                    className="text-xs text-slate-700"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-300">
                      <p className="text-xs text-slate-500 font-medium">AI 기업 인텔리전스</p>
                      {onUpdateContact && contact.company && (
                        <button
                          type="button"
                          disabled={searchingCompanyId === contact.id}
                          onClick={() => handleSearchCompanySummary(contact)}
                          className="px-2 py-0.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-[9px] flex items-center gap-1 transition-all active:scale-95 disabled:opacity-50 shrink-0"
                        >
                          {searchingCompanyId === contact.id ? (
                            <>
                              <div className="w-2 h-2 border-2 border-white border-t-transparent rounded-full animate-spin" />
                              <span>검색 중...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-2 h-2" />
                              <span>{contact.companyInfo ? '다시 검색' : '검색'}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {contact.companyInfo ? (
                      <p className="mt-2 line-clamp-2 leading-relaxed">{contact.companyInfo}</p>
                    ) : (
                      <p className="mt-2 text-slate-400">아직 요약되지 않았습니다. 검색 버튼을 눌러보세요.</p>
                    )}
                  </div>

                  {/* [수정] 메모 박스는 항상 보이고, 비어 있으면 "메모 / 요약 추가"로 안내한다.
                      누르면 여기서 바로 입력/수정할 수 있고, 명함 수정 화면의 메모 칸과 같은 값을 쓴다. */}
                  <p className="text-xs text-slate-500 font-medium pb-1.5 border-b border-slate-300">메모 / 요약</p>
                  <div
                    className="mt-2 text-xs text-slate-600"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {memoEditingId === contact.id && onUpdateContact ? (
                      <div className="space-y-2">
                        <textarea
                          rows={6}
                          value={memoDraft}
                          onChange={(e) => setMemoDraft(e.target.value)}
                          placeholder="메모 / 요약을 입력하세요"
                          className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-3 text-sm text-slate-700 leading-relaxed focus:outline-none focus:border-blue-500 resize-y min-h-[120px]"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setMemoEditingId(null)}
                            className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 font-bold text-xs"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateContact({ ...contact, memo: memoDraft });
                              setMemoEditingId(null);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs"
                          >
                            저장
                          </button>
                        </div>
                      </div>
                    ) : onUpdateContact ? (
                      <button
                        type="button"
                        onClick={() => { setMemoDraft(contact.memo || ''); setMemoEditingId(contact.id); }}
                        className="w-full text-left"
                      >
                        {contact.memo ? (
                          <p className="italic line-clamp-2 whitespace-pre-wrap">"{contact.memo}"</p>
                        ) : (
                          <p className="text-slate-400">+ 메모 / 요약 추가</p>
                        )}
                      </button>
                    ) : contact.memo ? (
                      <p className="italic line-clamp-2 whitespace-pre-wrap">"{contact.memo}"</p>
                    ) : null}
                  </div>
                </div>

                {/* 하단 푸터 (등록일 & 통화 히스토리 카운트) */}
                <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                  <div className="flex items-center gap-1.5 text-slate-400 text-[11px]">
                    <span>등록일: {new Date(contact.createdAt).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' })}</span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedCallsId(expandedCallsId === contact.id ? null : contact.id);
                    }}
                    className="flex items-center gap-1.5 text-blue-600 font-bold font-mono shrink-0 hover:text-blue-700 hover:bg-blue-100 transition-colors select-none cursor-pointer border border-blue-200 rounded-lg px-2 py-1 bg-blue-50 active:scale-95 shadow-sm"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>통화기록 {contact.callHistory?.length || 0}건</span>
                  </button>
                </div>

                {/* 확장된 통화기록 목록 (시계열, 최근 통화가 위로) */}
                {expandedCallsId === contact.id && (
                  <div 
                    onClick={(e) => e.stopPropagation()} // 카드 클릭 모달 오픈 방지
                    className="bg-slate-50 border-t border-slate-200 p-4 space-y-3 max-h-60 overflow-y-auto"
                  >
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                      <span className="text-xs font-bold text-slate-600 flex items-center gap-1">
                        <History className="w-3.5 h-3.5 text-blue-400" />
                        최근 통화 기록 상세
                      </span>
                      <button 
                        type="button"
                        onClick={() => setExpandedCallsId(null)}
                        className="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-500 px-1.5 py-0.5 rounded transition-all select-none cursor-pointer"
                      >
                        닫기
                      </button>
                    </div>

                    {!contact.callHistory || contact.callHistory.length === 0 ? (
                      <p className="text-center text-slate-400 text-[11px] py-4">등록된 통화기록이 없습니다.</p>
                    ) : (
                      <div className="space-y-3 relative pl-4 border-l border-slate-200">
                        {[...contact.callHistory]
                          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                          .map((record, idx) => {
                            const isInc = record.type === 'incoming';
                            const isOut = record.type === 'outgoing';
                            const isMiss = record.type === 'missed';
                            
                            return (
                              <div key={record.id || idx} className="relative text-[11px] space-y-1">
                                {/* 타임라인 동그라미 */}
                                <div className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border-2 border-slate-200 ${
                                  isInc ? 'bg-emerald-500' : isOut ? 'bg-blue-500' : 'bg-rose-500'
                                }`} />
                                
                                <div className="flex items-center justify-between text-slate-500">
                                  <span className="font-semibold text-slate-600 font-mono">
                                    {formatCallDate(record.timestamp)}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    isInc ? 'bg-emerald-50 text-emerald-600' : isOut ? 'bg-blue-50 text-blue-600' : 'bg-rose-50 text-rose-600'
                                  }`}>
                                    {isInc ? '수신' : isOut ? '발신' : '부재중'}
                                  </span>
                                </div>
                                
                                {record.note && (
                                  <p className="text-slate-700 bg-slate-100 p-2 rounded border border-slate-200 leading-relaxed font-medium">
                                    {record.note}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </div>
                )}

              </div>
            );
          })}

          {/* [수정] 스크롤 감지가 안 먹히는 경우를 대비한 수동 "더 보기" 카드 */}
          {visibleCount < contacts.length && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => Math.min(prev + 50, contacts.length))}
              className="flex flex-col items-center justify-center gap-2 bg-slate-100 hover:bg-white border border-dashed border-slate-300 hover:border-indigo-400 rounded-2xl w-[85vw] sm:w-[220px] md:w-auto md:min-h-[240px] shrink-0 snap-center md:snap-start text-slate-500 hover:text-indigo-600 transition-all"
            >
              <span className="text-2xl">＋</span>
              <span className="text-xs font-bold">{contacts.length - visibleCount}명 더 보기</span>
            </button>
          )}
        </div>
      </div>

          {/* 페이지네이션 정보 */}
          <div className="flex md:hidden flex-col items-center justify-center pt-2 space-y-2">
            <div className="flex items-center gap-1.5 bg-white/80 border border-slate-200 px-3 py-1.5 rounded-full text-xs font-semibold text-slate-500 shadow-lg">
              <span className="text-indigo-600 font-bold">{Math.min(currentIndex + 1, contacts.length)}</span>
              <span className="opacity-50">/</span>
              <span>{contacts.length}</span>
            </div>
            
            <div className="w-32 h-1 bg-slate-100 rounded-full overflow-hidden">
              <div 
                className="h-full bg-indigo-500 transition-all duration-300 rounded-full"
                style={{ width: `${((currentIndex + 1) / contacts.length) * 100}%` }}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
};
