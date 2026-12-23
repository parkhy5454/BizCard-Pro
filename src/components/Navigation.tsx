import React, { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Users, MapPin, FolderTree, ArrowDownUp, PlusCircle, ScanLine, Search, Briefcase, Share2, User, LogOut, UserX, CreditCard, Building2, Car, ClipboardCheck, FileSignature, MessageCircleQuestion, X, Bug, Lightbulb, MessageSquare, Send, CheckCircle2, FileSpreadsheet, Printer, ChevronDown, ListChecks, FileText, Inbox, TrendingUp, Mic, Sparkles, Download, History, LayoutDashboard, Calculator, Gift, Network, Megaphone, MessagesSquare, Radar, Upload, LayoutGrid, Mail, type LucideIcon } from 'lucide-react';
import { FeedbackInboxModal } from './FeedbackInboxModal.js';
import { ReferralModal } from './ReferralModal.js';
import { RemindersBell } from './RemindersBell.js';
import { ContactGroup, Project, User as UserType } from '../types.js';
import { downloadBackup } from '../backupDownload.js';

import { getErrorMessage } from '../errorUtils.js';
interface Props {
  activeTab: 'dashboard' | 'cards' | 'nearby' | 'groups' | 'io' | 'projects' | 'vehicles' | 'worklogs' | 'approvals' | 'management' | 'accounting' | 'audit_logs' | 'marketing_mail' | 'ai_intelligence' | 'org_chart' | 'announcements' | 'team_chat' | 'profile' | 'more';
  setActiveTab: (tab: 'dashboard' | 'cards' | 'nearby' | 'groups' | 'io' | 'projects' | 'vehicles' | 'worklogs' | 'approvals' | 'management' | 'accounting' | 'audit_logs' | 'marketing_mail' | 'ai_intelligence' | 'org_chart' | 'announcements' | 'team_chat' | 'profile' | 'more') => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  selectedGroup: string;
  setSelectedGroup: (gid: string) => void;
  groups: ContactGroup[];
  onOpenScanModal: () => void;
  onOpenVoiceQuickAdd: () => void;
  onOpenTaxPackage: () => void;
  onOpenShareMyCardModal: () => void;
  onOpenUserDirectory: () => void;
  onOpenGlobalSearch: () => void;
  onOpenNewProject?: () => void;
  onExportProjectsExcel?: () => void;
  onOpenProjectsPrintPreview?: () => void;
  // [수정] 토글(반전) 방식 대신, 각 버튼이 정확히 어느 화면으로 갈지 명시적으로 지정하는 콜백으로 변경.
  // (기존엔 "프로젝트 리스트"를 눌러도 그냥 드롭다운만 열릴 뿐, 카드 화면으로 돌아가지 않는 문제가 있었음)
  // [수정] 카드/리스트출력/파이프라인 3가지 화면을 오가야 해서 boolean 대신 모드 문자열로 변경
  projectsViewMode?: 'cards' | 'listOutput' | 'pipeline' | 'pnl';
  onShowProjectsCardView?: () => void;
  onShowProjectsListOutput?: () => void;
  onShowProjectsPipeline?: () => void;
  onShowProjectsPnl?: () => void;
  totalContactsCount: number;
  projectFilterStatus?: 'all' | 'opportunity' | 'progress' | 'completed' | 'failed';
  setProjectFilterStatus?: (status: 'all' | 'opportunity' | 'progress' | 'completed' | 'failed') => void;
  projects?: Project[];
  currentUser: UserType | null;
  onLogout: () => void;
  onOpenWithdrawModal: () => void;
  onOpenSubscriptionModal: () => void;
  // [추가] "이미 그 화면에 있는데 상단 메인 탭을 또 눌렀을 때" 그 화면을 처음 상태로
  // 되돌리기 위한 콜백. 아이폰에서 상단 상태바를 누르면 맨 위로 스크롤되는 것처럼,
  // 지금 보고 있는 화면에서 검색어/필터/펼쳐둔 상세화면 등을 다 지우고 첫 화면으로
  // 돌아가고 싶을 때 쓴다. (다른 탭으로 이동하는 경우는 화면이 새로 그려지면서 이미
  // 초기화되므로, 이 콜백은 "같은 탭을 다시 눌렀을 때"만 필요하다.)
  onRequestViewReset?: () => void;
  // 문의/추천 모달 상태와 미읽음 건수는 App에서 관리한다 (더보기 전체 화면과 공유)
  isFeedbackOpen: boolean;
  setIsFeedbackOpen: (v: boolean) => void;
  isFeedbackInboxOpen: boolean;
  setIsFeedbackInboxOpen: (v: boolean) => void;
  isReferralOpen: boolean;
  setIsReferralOpen: (v: boolean) => void;
  unreadFeedbackCount: number;
}

// 홈 화면에 추가해서 실행한 앱(독립 실행)인지: 이때만 하단 탭을 화면 맨 아래에 고정한다
export const isStandaloneApp = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
};

export const Navigation: React.FC<Props> = ({
  activeTab,
  setActiveTab,
  searchQuery,
  setSearchQuery,
  selectedGroup,
  setSelectedGroup,
  groups,
  onOpenScanModal,
  onOpenVoiceQuickAdd,
  onOpenTaxPackage,
  onOpenShareMyCardModal,
  onOpenUserDirectory,
  onOpenGlobalSearch,
  onOpenNewProject = () => {},
  onExportProjectsExcel = () => {},
  onOpenProjectsPrintPreview = () => {},
  projectsViewMode = 'cards',
  onShowProjectsCardView = () => {},
  onShowProjectsListOutput = () => {},
  onShowProjectsPipeline = () => {},
  onShowProjectsPnl = () => {},
  totalContactsCount,
  projectFilterStatus = 'all',
  setProjectFilterStatus = (_st) => {},
  projects = [],
  currentUser,
  onLogout,
  onOpenWithdrawModal,
  onOpenSubscriptionModal,
  onRequestViewReset = () => {},
  isFeedbackOpen,
  setIsFeedbackOpen,
  isFeedbackInboxOpen,
  setIsFeedbackInboxOpen,
  isReferralOpen,
  setIsReferralOpen,
  unreadFeedbackCount,
}) => {
  // [추가] 상단 메인 탭 버튼 클릭 공용 처리. 이미 그 탭에 있으면(같은 탭을 또 누른 경우)
  // setActiveTab만으로는 값이 안 바뀌어서 리액트가 리렌더를 건너뛰고 아무 반응이 없다 -
  // 이 경우엔 onRequestViewReset을 호출해서 지금 화면을 처음 상태로 되돌린다. 다른 탭이면
  // 기존처럼 그냥 탭을 전환한다(전환되면서 화면이 새로 그려져 이미 초기화됨).
  const handleMainTabClick = useCallback((tab: Parameters<typeof setActiveTab>[0]) => {
    if (tab === activeTab) {
      onRequestViewReset();
    } else {
      setActiveTab(tab);
    }
  }, [activeTab, onRequestViewReset, setActiveTab]);
  // [수정] 명함뿐 아니라 앱 전체 어디서나 접수 가능한 "문의하기" 기능 상태
  // [수정] 관리자(개발자)용 "문의함" 화면 열림 상태. 이 화면은 회사 구분 없이 앱 전체 문의가
  // 다 모이는 화면이라, 아무나 보면 안 되고 개발자 계정에서만 보이게 제한한다.
  // [추가] 친구 추천 모달 열림 상태
  // [추가] 상단 우측 계정(아바타) 메뉴 열림 상태 + 바깥을 누르면 닫기
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isAccountMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) setIsAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isAccountMenuOpen]);
  // [추가] 데이터 백업 - 서버(/api/backup/export)는 이미 있었는데 어디서도 눌러볼 방법이
  // 없었다. 서버 쪽 권한 규칙과 똑같이(개인 계정은 항상 본인 데이터를, 회사 계정은
  // 관리자만) 내려받을 수 있게 버튼을 노출한다. 커스텀 헤더(x-user-id)가 필요해서 그냥
  // <a href>로는 안 되고, fetch로 받은 내용을 blob으로 만들어 다운로드를 흉내낸다.
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
  const canAccessBackup = currentUser?.type === 'individual' || currentUser?.role === 'admin';
  const handleDownloadBackup = async () => {
    if (!currentUser || isDownloadingBackup) return;
    setIsDownloadingBackup(true);
    try {
      await downloadBackup(currentUser.id);
    } catch (err: unknown) {
      alert(`데이터 백업에 실패했습니다.\n${getErrorMessage(err) || '잠시 후 다시 시도해주세요.'}`);
    } finally {
      setIsDownloadingBackup(false);
    }
  };
  // [수정] "프로젝트 리스트" 드롭다운(엑셀/PDF 출력) 열림 상태
  const [isProjectListMenuOpen, setIsProjectListMenuOpen] = useState(false);
  // [추가] 명함 탭 상단 액션 버튼(음성 입력/가져오기·내보내기/내 명함 공유/주변 레이더 지도)
  // 중 마지막으로 누른 버튼만 파란색으로 표시한다. 탭이 바뀌면 초기화해서 화면 상태와 맞춘다.
  const [pressedCardAction, setPressedCardAction] = useState<'scan' | 'io' | 'share' | 'nearby' | null>(null);
  // [추가] 명함 탭 상단 줄(탭 영역)의 아래쪽 y좌표를 --app-nav-bottom으로 공유해서, 전체 화면 모달이 상단 탭을 가리지 않게 한다.
  const topBarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = topBarRef.current;
    if (!el) { root.style.setProperty('--app-nav-bottom', '0px'); return; }
    const update = () => root.style.setProperty('--app-nav-bottom', `${Math.max(0, el.getBoundingClientRect().bottom)}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => { ro.disconnect(); window.removeEventListener('resize', update); root.style.setProperty('--app-nav-bottom', '0px'); };
  }, [activeTab]);
  useEffect(() => { setPressedCardAction(null); }, [activeTab]);
  // [추가] 로그인 직후 아이폰 사파리는 하단 고정 탭을 화면을 한 번 건드리기 전까지 그리지 않는 경우가 있다.
  // 탭 바가 처음 붙은 직후에 화면 크기 이벤트를 보내서 한 번 다시 그리게 한다.
  // [추가] 아이폰 사파리는 로그인 직후 고정 탭을 다시 그리지 않을 때가 있어서, 탭이 붙은 뒤
  // 여러 번(0~1.5초) 강제로 다시 그리게 한다: 크기 이벤트 + 탭 요소를 잠깐 옮겼다 되돌리기 + 1px 스크롤.
  useEffect(() => {
    const repaint = () => {
      const bar = document.querySelector('[data-app-tabbar]') as HTMLElement | null;
      if (bar) {
        void bar.offsetHeight;
        bar.style.transform = 'translateZ(1px)';
        requestAnimationFrame(() => { bar.style.transform = 'translateZ(0)'; });
      }
      window.dispatchEvent(new Event('resize'));
      window.scrollTo(0, window.scrollY + 1);
      window.scrollTo(0, Math.max(0, window.scrollY - 1));
    };
    const timers = [0, 150, 400, 1000, 1500].map((ms) => window.setTimeout(repaint, ms));
    const onShow = () => repaint();
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);
  // 프로젝트 상단 '등록' 버튼을 누르면 밑줄을 옮기고, 다른 프로젝트 탭을 누르면 되돌린다
  const [projectRegPressed, setProjectRegPressed] = useState(false);
  const isCardActionOn = (k: 'scan' | 'io' | 'share' | 'nearby') =>
    pressedCardAction !== null ? pressedCardAction === k : (k === 'scan' ? activeTab === 'cards' : k === 'io' ? activeTab === 'io' : k === 'nearby' ? activeTab === 'nearby' : false);
  const cardActionClass = (on: boolean) =>
    on ? 'bg-blue-600 text-white border border-blue-600 shadow-md shadow-blue-600/25'
       : 'bg-white hover:bg-slate-50 border border-slate-200 text-slate-600';
  const [projectListMenuPos, setProjectListMenuPos] = useState<{ top: number; left: number } | null>(null);
  // [추가] 더블클릭 방지 - 마지막 클릭 시간 기록 및 글로벌 락
  const lastProjectClickRef = useRef<number>(0);
  const isProcessingProjectRef = useRef(false);
  const globalProcessingRef = useRef(false); // 전체 버튼 클릭 락

  const handleProjectTabClick = (e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }

    // 글로벌 또는 개별 처리 중이면 무시
    if (globalProcessingRef.current || isProcessingProjectRef.current) return;

    const now = Date.now();
    if (now - lastProjectClickRef.current < 350) return; // 350ms 이내 클릭 무시

    // 처리 중으로 표시
    globalProcessingRef.current = true;
    isProcessingProjectRef.current = true;
    lastProjectClickRef.current = now;

    handleMainTabClick('projects');

    // 처리 완료 표시
    setTimeout(() => {
      isProcessingProjectRef.current = false;
      globalProcessingRef.current = false;
    }, 150);
  };

  const [feedbackCategory, setFeedbackCategory] = useState<'bug' | 'feature' | 'other'>('bug');
  const [feedbackContent, setFeedbackContent] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');

  const submitFeedback = async () => {
    if (!feedbackContent.trim()) {
      setFeedbackError('문의 내용을 입력해주세요.');
      return;
    }
    setFeedbackSubmitting(true);
    setFeedbackError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser) headers['x-user-id'] = currentUser.id;
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers,
        body: JSON.stringify({ category: feedbackCategory, content: feedbackContent.trim(), pageContext: activeTab })
      });
      if (!res.ok) throw new Error('문의 접수에 실패했습니다.');
      setFeedbackSubmitted(true);
      setFeedbackContent('');
    } catch (err) {
      console.error('Feedback submit error:', err);
      setFeedbackError('문의 접수 중 문제가 발생했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const closeFeedbackModal = () => {
    setIsFeedbackOpen(false);
    // 팝업 닫고 나서 애니메이션 등이 자연스럽게 끝나도록 살짝 뒤에 상태 초기화
    setTimeout(() => {
      setFeedbackSubmitted(false);
      setFeedbackError('');
      setFeedbackCategory('bug');
    }, 300);
  };


  // [추가] PC·태블릿(768px 이상) 전용 왼쪽 메뉴. 그룹웨어처럼 주요 메뉴를 늘 보이게 한다.
  // 휴대폰(768px 미만)에서는 숨기고, 기존 하단 탭 5개를 그대로 쓴다.
  // 태블릿(768~1023px)은 아이콘만 보이는 좁은 메뉴, PC(1024px 이상)는 글자까지 보이는 넓은 메뉴.
  type SideTab = Parameters<typeof setActiveTab>[0];
  const sideIsAdmin = currentUser?.role === 'admin';
  const sideIsCompany = currentUser?.type === 'company';
  const sideSections: { title?: string; items: { tab: SideTab; label: string; icon: LucideIcon; hidden?: boolean; also?: SideTab[] }[] }[] = [
    {
      items: [
        { tab: 'dashboard', label: '홈', icon: LayoutDashboard },
        { tab: 'cards', label: '명함', icon: Users, also: ['groups', 'io', 'nearby'] },
        { tab: 'vehicles', label: '차량관리', icon: Car },
        { tab: 'projects', label: '프로젝트', icon: Briefcase },
      ],
    },
    {
      title: '업무',
      items: [
        { tab: 'worklogs', label: '업무일지', icon: ClipboardCheck },
        { tab: 'approvals', label: '전자결재', icon: FileSignature },
        { tab: 'org_chart', label: '조직도', icon: Network, hidden: !sideIsCompany },
        { tab: 'team_chat', label: '사내 메신저', icon: MessagesSquare, hidden: !sideIsCompany },
        { tab: 'ai_intelligence', label: 'AI Intelligence', icon: Sparkles },
        { tab: 'marketing_mail', label: '메일 발송', icon: Mail, hidden: !(sideIsAdmin || currentUser?.type === 'individual') },
      ],
    },
    {
      title: '관리',
      items: [
        { tab: 'management', label: '경영지원', icon: Building2, hidden: !sideIsAdmin },
        { tab: 'accounting', label: '회계관리', icon: TrendingUp, hidden: !sideIsAdmin },
        { tab: 'audit_logs', label: '활동 로그', icon: History, hidden: !sideIsAdmin },
      ],
    },
    {
      title: '안내',
      items: [
        { tab: 'announcements', label: '공지사항', icon: Megaphone, hidden: !sideIsCompany },
        { tab: 'more', label: '더보기', icon: LayoutGrid },
      ],
    },
  ];
  const handleSideClick = (tab: SideTab) => {
    if (tab === 'projects') handleProjectTabClick();
    else handleMainTabClick(tab);
  };

  return (
    <>
    <aside data-desktop-sidebar className="hidden md:flex fixed inset-y-0 left-0 z-40 w-16 lg:w-60 flex-col bg-white border-r border-slate-200 pt-[env(safe-area-inset-top)]">
      <div className="h-16 shrink-0 flex items-center gap-3 px-3 lg:px-5 border-b border-slate-100 cursor-pointer" onClick={() => handleMainTabClick('dashboard')}>
        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30 shrink-0">
          <ScanLine className="w-6 h-6 text-white" />
        </div>
        <div className="hidden lg:block min-w-0">
          <p className="font-bold text-lg leading-tight tracking-tight bg-gradient-to-r from-slate-900 via-indigo-700 to-blue-600 bg-clip-text text-transparent">BizCard</p>
          <p className="text-[11px] text-slate-500 font-medium">스마트 명함 & CRM</p>
        </div>
      </div>
      <nav className="flex-1 min-h-0 overflow-y-auto px-2 lg:px-3 py-3 space-y-4 scrollbar-none">
        {sideSections.map((sec, si) => {
          const visible = sec.items.filter((it) => !it.hidden);
          if (visible.length === 0) return null;
          return (
            <div key={si} className="space-y-0.5">
              {sec.title && (
                <>
                  <p className="hidden lg:block px-3 pb-1 text-[11px] font-semibold text-slate-400 tracking-wide">{sec.title}</p>
                  <div className="lg:hidden mx-2 mb-1 border-t border-slate-100" />
                </>
              )}
              {visible.map((it) => {
                const on = activeTab === it.tab || (it.also?.includes(activeTab) ?? false);
                const Icon = it.icon;
                return (
                  <button
                    key={it.tab}
                    type="button"
                    title={it.label}
                    onClick={() => handleSideClick(it.tab)}
                    className={`relative w-full flex items-center justify-center lg:justify-start gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors ${
                      on ? 'bg-blue-50 text-blue-700 font-bold' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                    }`}
                  >
                    <Icon className={`w-5 h-5 shrink-0 ${on ? 'text-blue-600' : 'text-slate-500'}`} />
                    <span className="hidden lg:inline truncate">{it.label}</span>
                    {it.tab === 'more' && unreadFeedbackCount > 0 && (
                      <span className="absolute top-2 left-8 lg:static lg:ml-auto w-2.5 h-2.5 rounded-full bg-rose-500" />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>
      {currentUser && (
        <button
          type="button"
          title="내 정보"
          onClick={() => handleMainTabClick('profile')}
          className={`shrink-0 flex items-center justify-center lg:justify-start gap-3 m-2 lg:m-3 p-2 rounded-xl border transition-colors ${activeTab === 'profile' ? 'border-blue-200 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}
        >
          <span className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
            <User className="w-5 h-5 text-slate-500" />
          </span>
          <span className="hidden lg:block min-w-0 text-left">
            <span className="block text-sm font-semibold text-slate-800 truncate">{currentUser.name || '내 정보'}</span>
            <span className="block text-[11px] text-slate-500 truncate">{currentUser.email}</span>
          </span>
        </button>
      )}
    </aside>
    {/* [수정] index.html에 viewport-fit=cover + apple-mobile-web-app-status-bar-style=
    black-translucent가 설정돼 있어서, 아이폰에서 홈 화면에 추가해 앱처럼 실행하면 상태
    표시줄(시계/신호/배터리)이 투명해지면서 이 헤더 위에 그대로 겹쳐 보였다("BizCard" 로고
    글자와 시계가 겹치는 등). pt-[env(safe-area-inset-top)]으로 노치/상태 표시줄 높이만큼
    헤더 안쪽에 여백을 줘서, 그 아래로 실제 로고/버튼들이 밀려나게 한다. 노치가 없는
    기기(대부분의 안드로이드, PC 브라우저)에서는 env() 값이 0이라 아무 변화가 없다. */}
    {/* [수정] shadow-xl이 헤더 아래쪽에 위는 진하고 아래로 갈수록 옅어지는 회색 그림자를
    만들어서, 실선 구분선(border-b)이 있는데도 그 아래가 회색 그라데이션처럼 보인다는
    지적이 있었다. 실선 구분선만으로 충분히 구분되므로 그림자를 없애고 그 아래 영역이
    바로 깔끔한 흰색이 되도록 한다. */}
    <header className="shrink-0 sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200 text-slate-800 pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* [수정] 상단 바는 모든 화면 크기에서 한 줄: 로고 / (데스크톱 명함 검색) / 전체검색·알림·계정.
        회사 배너와 계정 기능(구독·백업·로그아웃·탈퇴)은 우측 계정(아바타) 메뉴로 모았다. */}
        <div className="flex items-center justify-between gap-3 h-16">
          <div className="flex md:hidden items-center gap-3 cursor-pointer min-w-0 shrink-0" onClick={() => setActiveTab('cards')}>
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30 ring-2 ring-blue-400/40 shrink-0">
              <ScanLine className="w-6 h-6 text-white animate-pulse" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-xl tracking-tight bg-gradient-to-r from-slate-900 via-indigo-700 to-blue-600 bg-clip-text text-transparent">
                BizCard
              </h1>
              {/* 부제목은 모바일에서 숨겨 한 줄을 지킨다 */}
              <p className="hidden sm:block text-xs text-slate-500 font-medium">스마트 명함 & CRM</p>
            </div>
          </div>

          {/* 데스크톱 명함 검색창 (명함 목록에서만 표시, 기존과 동일) */}
          {activeTab === 'cards' && (
            <div className="flex-1 max-w-sm relative hidden lg:block">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
              <input
                type="text"
                placeholder="이름, 회사명, 부서, 핸드폰, 메모 검색..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-100 border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all placeholder:text-slate-400"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 hover:text-slate-800"
                >
                  지우기
                </button>
              )}
            </div>
          )}

          {currentUser && (
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={onOpenSubscriptionModal}
                title="구독 · 결제"
                className="h-9 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-sm whitespace-nowrap transition-colors"
              >
                구독하기
              </button>

              <RemindersBell currentUser={currentUser} onNavigate={(tab) => setActiveTab(tab)} />

            </div>
          )}
        </div>
      </div>
    </header>

    {/* [추가] 프로젝트 탭일 때 상단에 고정되는 뷰 모드 탭 (카드/리스트/파이프라인/원가계산서) */}
    {activeTab === 'projects' && (
      <div id="app-projects-top-bar" className="shrink-0 relative z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* 1. 뷰 모드 탭 섹션 */}
          <div className="flex items-center justify-between gap-0 overflow-x-auto w-full pt-2 pb-0 scrollbar-none border-b border-slate-100">
            {/* 새 프로젝트 등록 버튼 */}
            <button
              onClick={() => { setProjectRegPressed(true); onOpenNewProject(); }}
              className="relative shrink-0 flex items-center justify-center gap-1 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-lg md:text-sm font-bold transition-colors active:scale-95 ${projectRegPressed ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}"
            >
              <span>등록</span>
              {projectRegPressed && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>

            {/* 프로젝트 리스트 탭 (드롭다운 포함) */}
            <div className="relative flex items-center shrink-0">
              <button
                onClick={() => { setProjectRegPressed(false); window.dispatchEvent(new Event('bizcard:close-projects-new')); onShowProjectsCardView(); }}
                className={`relative shrink-0 flex items-center justify-center gap-1 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-lg md:text-sm font-bold transition-colors active:scale-95 ${projectsViewMode === 'cards' && !projectRegPressed ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <span>리스트</span>
                {projectsViewMode === 'cards' && !projectRegPressed && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
              </button>
              <button
                onClick={(e) => {
                  if (isProjectListMenuOpen) { setIsProjectListMenuOpen(false); return; }
                  const r = e.currentTarget.getBoundingClientRect();
                  setProjectListMenuPos({ top: r.bottom + 6, left: Math.max(8, r.left) });
                  setIsProjectListMenuOpen(true);
                }}
                className="flex items-center px-1 text-slate-500 hover:text-slate-700"
                title="엑셀/PDF 다운로드"
              >
                <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isProjectListMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {isProjectListMenuOpen && projectListMenuPos && createPortal(
                <>
                  <div className="fixed inset-0 z-[90]" onClick={() => setIsProjectListMenuOpen(false)} />
                  <div style={{ top: projectListMenuPos.top, left: projectListMenuPos.left }} className="fixed w-56 bg-white border border-slate-200 rounded-xl shadow-2xl z-[100] overflow-hidden">
                    <button
                      onClick={() => { onExportProjectsExcel(); setIsProjectListMenuOpen(false); }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                      <span>엑셀 다운로드</span>
                    </button>
                    <button
                      onClick={() => { onOpenProjectsPrintPreview(); setIsProjectListMenuOpen(false); }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors border-t border-slate-200"
                    >
                      <Printer className="w-4 h-4 text-indigo-400" />
                      <span>PDF 인쇄 / 다운로드</span>
                    </button>
                  </div>
                </>,
                document.body
              )}
            </div>

            {/* 리스트 출력 탭 */}
            <button
              onClick={() => { setProjectRegPressed(false); window.dispatchEvent(new Event('bizcard:close-projects-new')); onShowProjectsListOutput(); }}
              className={`relative shrink-0 flex items-center justify-center gap-1 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-lg md:text-sm font-bold transition-colors active:scale-95 ${projectsViewMode === 'listOutput' && !projectRegPressed ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <span>출력</span>
              {projectsViewMode === 'listOutput' && !projectRegPressed && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>

            {/* 원가계산서 (관리자만) */}
            {currentUser?.role === 'admin' && (
              <button
                onClick={() => { setProjectRegPressed(false); window.dispatchEvent(new Event('bizcard:close-projects-new')); onShowProjectsPnl(); }}
                className={`relative shrink-0 flex items-center justify-center gap-1 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-lg md:text-sm font-bold transition-colors active:scale-95 ${projectsViewMode === 'pnl' && !projectRegPressed ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <span>원가 계산</span>
              {projectsViewMode === 'pnl' && !projectRegPressed && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
              </button>
            )}

            {/* 파이프라인 탭 */}
            <button
              onClick={() => { setProjectRegPressed(false); window.dispatchEvent(new Event('bizcard:close-projects-new')); onShowProjectsPipeline(); }}
              className={`relative shrink-0 flex items-center justify-center gap-1 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-lg md:text-sm font-bold transition-colors active:scale-95 ${projectsViewMode === 'pipeline' && !projectRegPressed ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <span>파이프라인</span>
              {projectsViewMode === 'pipeline' && !projectRegPressed && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>
          </div>

          {/* 2. 프로젝트 상태 필터 칩 섹션 - 상태 필터는 "카드"와 "리스트 출력" 목록에만 적용되므로
              파이프라인/원가 계산에서는 칩을 숨긴다(눌러도 아무 변화가 없어 작동 안 하는 것처럼 보이던 문제 방지) */}
          {(projectsViewMode === 'cards' || projectsViewMode === 'listOutput') && (
          <div className="flex items-center gap-5 md:gap-1.5 overflow-x-auto w-full pt-2 md:py-3 border-b border-slate-200 md:border-0 scrollbar-none">
            <span className="text-xs text-slate-500 mr-1 hidden lg:inline font-medium">상태필터:</span>
            <button
              onClick={() => setProjectFilterStatus('all')}
              className={`relative shrink-0 pt-1 pb-2.5 text-base font-bold whitespace-nowrap transition-all md:pt-0 md:pb-0 md:px-3 md:py-1 md:rounded-full md:text-xs md:font-medium md:border ${
                projectFilterStatus === 'all'
                  ? 'text-blue-700 md:bg-slate-100 md:text-slate-900 md:shadow md:font-bold'
                  : 'text-slate-500 md:bg-slate-100 md:border-slate-200 md:hover:bg-slate-200'
              }`}
            >
              전체보기 ({projects.length})
              {projectFilterStatus === 'all' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
            <button
              onClick={() => setProjectFilterStatus('opportunity')}
              className={`relative shrink-0 pt-1 pb-2.5 text-base font-bold whitespace-nowrap transition-all md:pt-0 md:pb-0 md:px-3 md:py-1 md:rounded-full md:text-xs md:font-medium md:border ${
                projectFilterStatus === 'opportunity'
                  ? 'text-blue-700 md:bg-blue-500 md:text-white md:border-blue-400 md:font-bold'
                  : 'text-slate-500 md:bg-slate-100 md:border-slate-200 md:text-slate-600 md:hover:bg-slate-200'
              }`}
            >
              💡 기회 ({projects.filter(p => p.status === 'opportunity').length})
              {projectFilterStatus === 'opportunity' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
            <button
              onClick={() => setProjectFilterStatus('progress')}
              className={`relative shrink-0 pt-1 pb-2.5 text-base font-bold whitespace-nowrap transition-all md:pt-0 md:pb-0 md:px-3 md:py-1 md:rounded-full md:text-xs md:font-medium md:border ${
                projectFilterStatus === 'progress'
                  ? 'text-blue-700 md:bg-amber-500 md:text-amber-950 md:border-amber-400 md:font-bold'
                  : 'text-slate-500 md:bg-slate-100 md:border-slate-200 md:text-slate-600 md:hover:bg-slate-200'
              }`}
            >
              ⚡ 진행 ({projects.filter(p => p.status === 'progress').length})
              {projectFilterStatus === 'progress' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
            <button
              onClick={() => setProjectFilterStatus('completed')}
              className={`relative shrink-0 pt-1 pb-2.5 text-base font-bold whitespace-nowrap transition-all md:pt-0 md:pb-0 md:px-3 md:py-1 md:rounded-full md:text-xs md:font-medium md:border ${
                projectFilterStatus === 'completed'
                  ? 'text-blue-700 md:bg-emerald-500 md:text-white md:border-emerald-400 md:font-bold'
                  : 'text-slate-500 md:bg-slate-100 md:border-slate-200 md:text-slate-600 md:hover:bg-slate-200'
              }`}
            >
              ✅ 완료 ({projects.filter(p => p.status === 'completed').length})
              {projectFilterStatus === 'completed' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
            <button
              onClick={() => setProjectFilterStatus('failed')}
              className={`relative shrink-0 pt-1 pb-2.5 text-base font-bold whitespace-nowrap transition-all md:pt-0 md:pb-0 md:px-3 md:py-1 md:rounded-full md:text-xs md:font-medium md:border ${
                projectFilterStatus === 'failed'
                  ? 'text-blue-700 md:bg-rose-500 md:text-white md:border-rose-400 md:font-bold'
                  : 'text-slate-500 md:bg-slate-100 md:border-slate-200 md:text-slate-600 md:hover:bg-slate-200'
              }`}
            >
              ❌ 실패 ({projects.filter(p => p.status === 'failed').length})
              {projectFilterStatus === 'failed' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
          </div>
          )}
        </div>
      </div>
    )}

    {/* [추가] 명함 탭일 때 상단에 고정되는 액션 버튼 및 그룹 필터 */}
    {['cards', 'groups', 'io', 'nearby'].includes(activeTab) && (
      <div id="app-top-action-row" ref={topBarRef} onClickCapture={() => window.dispatchEvent(new Event('bizcard:close-floating'))} className="shrink-0 relative z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* 1. 액션 버튼 섹션 */}
          <div className="flex items-center justify-between md:justify-start gap-0 md:gap-4 lg:gap-8 w-full pt-2 pb-0 border-b border-slate-100 overflow-x-auto scrollbar-none">
            {/* 명함 등록 */}
            <button
              onClick={() => { setPressedCardAction('scan'); onOpenScanModal(); }}
              className={`relative flex items-center justify-center gap-1 shrink-0 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-center text-lg font-bold transition-colors active:scale-95 ${isCardActionOn('scan') ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <PlusCircle className="hidden sm:block w-4 h-4" />
              <span>등록</span>
              {isCardActionOn('scan') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>

            {/* 가져오기·내보내기 */}
            <button
              onClick={() => { setPressedCardAction('io'); setActiveTab('io'); }}
              className={`relative flex items-center justify-center gap-1 shrink-0 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-center text-lg font-bold transition-colors active:scale-95 ${isCardActionOn('io') ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Upload className="hidden sm:block w-4 h-4" />
              <span>가져오기·내보내기</span>
              {isCardActionOn('io') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
              {isCardActionOn('io') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>

            {/* 내 명함 공유 */}
            <button
              onClick={() => { setPressedCardAction('share'); onOpenShareMyCardModal(); }}
              className={`relative flex items-center justify-center gap-1 shrink-0 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-center text-lg font-bold transition-colors active:scale-95 ${isCardActionOn('share') ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Share2 className="hidden sm:block w-4 h-4 text-blue-600" />
              <span>내 명함 공유</span>
              {isCardActionOn('share') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>

            {/* 주변 레이더 지도 */}
            <button
              onClick={() => { setPressedCardAction('nearby'); setActiveTab('nearby'); }}
              className={`relative flex items-center justify-center gap-1 shrink-0 px-0.5 md:px-2 pt-0 pb-2 whitespace-nowrap text-center text-lg font-bold transition-colors active:scale-95 ${isCardActionOn('nearby') ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Radar className="hidden sm:block w-4 h-4" />
              <span>주변 사람</span>
              {isCardActionOn('nearby') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
              {isCardActionOn('nearby') && <span className="absolute left-0 right-0 -bottom-px h-1 rounded-full bg-indigo-600" />}
            </button>
          </div>

          {/* 2. 그룹 필터: 밑줄(파란 바) 방식의 탭 */}
          <div className="flex items-end gap-5 overflow-x-auto w-full pt-2 scrollbar-none border-b border-slate-200 md:border-0 md:py-3 md:gap-1.5 md:items-center">
            <span className="shrink-0 whitespace-nowrap text-xs text-slate-500 mr-1 hidden lg:inline font-medium">그룹:</span>
            <button
              onClick={() => setSelectedGroup('all')}
              className={`relative shrink-0 pt-1 pb-2.5 md:py-1 md:px-3 md:rounded-full text-base md:text-xs whitespace-nowrap font-bold transition-all ${
                selectedGroup === 'all'
                  ? 'text-blue-700 md:bg-blue-100 md:border md:border-blue-300'
                  : 'text-slate-500 md:bg-white md:border md:border-slate-200 md:font-medium hover:text-slate-700'
              }`}
            >
              전체보기
              {selectedGroup === 'all' && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                onClick={() => setSelectedGroup(g.id)}
                className={`relative shrink-0 pt-1 pb-2.5 md:py-1 md:px-3 md:rounded-full text-base md:text-xs whitespace-nowrap font-bold transition-all md:border ${
                  selectedGroup === g.id
                    ? 'text-blue-700 md:bg-blue-100 md:border-blue-300'
                    : 'text-slate-500 md:bg-white md:border-slate-200 md:font-medium hover:text-slate-700'
                }`}
              >
                {g.name}
                {selectedGroup === g.id && <span className="absolute left-0 right-0 -bottom-px h-[3px] rounded-full bg-blue-600 md:hidden" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    )}

        {/* [수정] 하단 고정 탭 - 상위 5개만 표시: 홈 / 명함 / 차량관리 / 프로젝트 / 더보기 */}
        {/* [수정] 하단 탭은 고정(fixed)이 아니라 앱 화면 아래쪽에 붙는 일반 요소로 둔다. 로그인 직후 아이폰이 고정 요소를 다시 그리지 않아 탭이 안 보이던 문제를 피하기 위함. 앱 껍데기가 세로 flex라 항상 맨 아래에 놓인다. */}
        <div data-app-tabbar className={`${isStandaloneApp() ? 'absolute left-0 right-0' : 'relative shrink-0 order-last w-full'} flex md:hidden flex-col items-center pt-1 gap-1.5 text-sm bg-white z-50 border-t border-slate-200 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]`} style={isStandaloneApp() ? { bottom: 14, paddingBottom: 'env(safe-area-inset-bottom)' } : { paddingBottom: 'env(safe-area-inset-bottom)' }}>

          <div className="flex items-end w-full pb-0.5 px-3 gap-1">
          <nav className="grid grid-cols-5 gap-1 flex-1 min-w-0">
            {/* 1. 홈 */}
            <button
              onClick={() => handleMainTabClick('dashboard')}
              className={`flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg font-medium transition-all whitespace-nowrap min-w-0 ${
                activeTab === 'dashboard'
                  ? 'text-blue-600 font-bold [&_svg]:!text-blue-600'
                  : 'text-slate-500 hover:text-slate-700 [&_svg]:!text-slate-500'
              }`}
            >
              <LayoutDashboard className="w-6 h-6 text-blue-400" />
              <span className="text-[11px] leading-none">홈</span>
            </button>

            {/* 2. 명함 */}
            <button
              onClick={() => handleMainTabClick('cards')}
              className={`flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg font-medium transition-all whitespace-nowrap min-w-0 ${
                activeTab === 'cards'
                  ? 'text-blue-600 font-bold [&_svg]:!text-blue-600'
                  : 'text-slate-500 hover:text-slate-700 [&_svg]:!text-slate-500'
              }`}
            >
              <Users className="w-6 h-6" />
              <span className="text-[11px] leading-none">명함</span>
            </button>

            {/* 3. 차량관리 */}
            <button
              onClick={() => handleMainTabClick('vehicles')}
              className={`flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg font-medium transition-all whitespace-nowrap min-w-0 ${
                activeTab === 'vehicles'
                  ? 'text-blue-600 font-bold [&_svg]:!text-blue-600'
                  : 'text-slate-500 hover:text-slate-700 [&_svg]:!text-slate-500'
              }`}
            >
              <Car className="w-6 h-6 text-indigo-400" />
              <span className="text-[11px] leading-none">차량</span>
            </button>

            {/* 4. 프로젝트 */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                handleProjectTabClick();
              }}
              className={`flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg font-medium transition-all whitespace-nowrap min-w-0 ${
                activeTab === 'projects'
                  ? 'text-blue-600 font-bold [&_svg]:!text-blue-600'
                  : 'text-slate-500 hover:text-slate-700 [&_svg]:!text-slate-500'
              }`}
            >
              <Briefcase className="w-6 h-6 text-indigo-400" />
              <span className="text-[11px] leading-none">프로젝트</span>
            </button>

            {/* 5. 더보기 - 드롭다운이 아니라 전체 화면 탭으로 연다 (앱의 '내 정보' 탭과 같은 방식) */}
            <button
              onClick={() => handleMainTabClick('more')}
              className={`relative flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg font-medium transition-all whitespace-nowrap min-w-0 ${
                activeTab === 'more'
                  ? 'text-blue-600 font-bold [&_svg]:!text-blue-600'
                  : 'text-slate-500 hover:text-slate-700 [&_svg]:!text-slate-500'
              }`}
            >
              <LayoutGrid className="w-6 h-6 text-violet-500" />
              <span className="text-[11px] leading-none">더보기</span>
              {/* 미읽음 문의가 있으면 점으로 알려준다 (개발자 계정 전용) */}
              {unreadFeedbackCount > 0 && (
                <span className="absolute top-1 right-[calc(50%-14px)] w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white" />
              )}
            </button>

          </nav>
          </div>

          {/* [추가] 상위 탭(홈/전체 명함/···/AI Intelligence)과 그 아래 하위 액션 버튼 줄이
          똑같은 알약형 버튼 스타일이라 구분이 잘 안 된다는 지적이 있었다. 하위 줄이 있는
          탭에서만 얇은 구분선을 하나 그어서, 상위 탭과 하위 버튼 줄이 서로 다른 영역임을
          명확히 나눈다. */}

          {/* 그룹관리 / 가져오기·내보내기 / 내 명함 공유 / 주변 레이더 (명함은 상단으로 이동, 나머지 탭에서만 노출) */}
          {/* 서브 액션 줄은 상단 바로 이동 (하단에는 표시하지 않음) */}
          {false && (
          <div className="flex items-center gap-1.5 overflow-x-auto w-full p-1.5 bg-slate-100 border border-slate-200 rounded-xl scrollbar-none">
            <button
              onClick={onOpenScanModal}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold whitespace-nowrap bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs sm:text-sm shadow-md shadow-blue-600/25 transition-all active:scale-95"
            >
              <PlusCircle className="w-4 h-4" />
              <span>명함 등록</span>
            </button>

            {/* [수정] 전시회처럼 손이 바쁠 때, 음성만으로 이름/회사를 빠르게 기록하는 버튼 */}
            <button
              onClick={onOpenVoiceQuickAdd}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold whitespace-nowrap bg-rose-50 hover:bg-rose-100 border border-rose-200 hover:border-rose-300 text-rose-700 text-xs sm:text-sm transition-all active:scale-95"
            >
              <Mic className="w-4 h-4 text-rose-600" />
              <span>음성 등록</span>
            </button>

            <button
              onClick={() => setActiveTab('groups')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all whitespace-nowrap ${
                activeTab === 'groups'
                  ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'
              }`}
            >
              <FolderTree className="w-4 h-4 text-amber-400" />
              <span>그룹 관리</span>
            </button>

            <button
              onClick={() => setActiveTab('io')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all whitespace-nowrap ${
                activeTab === 'io'
                  ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ArrowDownUp className="w-4 h-4 text-emerald-400" />
              <span>가져오기 / 내보내기</span>
            </button>

            <button
              onClick={onOpenShareMyCardModal}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium whitespace-nowrap bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 transition-all active:scale-95"
            >
              <Share2 className="w-4 h-4 text-blue-600" />
              <span>내 명함 공유</span>
            </button>

            <button
              onClick={() => setActiveTab('nearby')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all whitespace-nowrap ${
                activeTab === 'nearby'
                  ? 'bg-blue-600/20 text-blue-400 border border-blue-500/30'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'
              }`}
            >
              <MapPin className="w-4 h-4 text-rose-400 animate-bounce" />
              <span>주변 사람</span>
            </button>
          </div>
          )}

          {/* 그룹 칩 필터링 (명함은 상단으로 이동) */}
          {/* 그룹 칩은 상단 필터로 이동 (하단에는 표시하지 않음) */}
          {false && (
            <div className="flex items-center gap-1.5 overflow-x-auto w-full">
              <span className="text-xs text-slate-500 mr-1 hidden lg:inline">그룹:</span>
              <button
                onClick={() => setSelectedGroup('all')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-all whitespace-nowrap ${
                  selectedGroup === 'all'
                    ? 'bg-slate-100 text-slate-900 shadow font-bold'
                    : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700'
                }`}
              >
                전체보기
              </button>
              {groups.map((g) => (
                <button
                  key={g.id}
                  onClick={() => setSelectedGroup(g.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-all whitespace-nowrap border ${
                    selectedGroup === g.id
                      ? `${g.color} ring-2 ring-white/30 font-bold scale-105`
                      : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
          )}

        </div>

    {isFeedbackInboxOpen && (
      <FeedbackInboxModal currentUser={currentUser} onClose={() => setIsFeedbackInboxOpen(false)} />
    )}

    {isReferralOpen && currentUser && (
      <ReferralModal currentUser={currentUser} onClose={() => setIsReferralOpen(false)} />
    )}

    {/* [수정] 문의하기는 이제 하단 탭의 "더보기" 드롭다운에 통합됨 */}

    {isFeedbackOpen && (
      <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="w-full sm:max-w-md bg-white border border-slate-200 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <MessageCircleQuestion className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-800">문의하기</h3>
            </div>
            <button onClick={closeFeedbackModal} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>

          {feedbackSubmitted ? (
            <div className="p-8 flex flex-col items-center text-center gap-3">
              <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7 text-emerald-400" />
              </div>
              <p className="text-sm font-bold text-slate-800">문의가 접수되었습니다!</p>
              <p className="text-xs text-slate-500 leading-relaxed">빠른 시일 내에 확인하고 반영하도록 하겠습니다.<br />소중한 의견 감사합니다.</p>
              <button
                onClick={closeFeedbackModal}
                className="mt-2 px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors"
              >
                닫기
              </button>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-500 block mb-2">문의 종류</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setFeedbackCategory('bug')}
                    className={`flex flex-col items-center gap-1 py-2.5 rounded-xl border text-xs font-semibold transition-all ${feedbackCategory === 'bug' ? 'bg-rose-50 border-rose-300 text-rose-700' : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'}`}
                  >
                    <Bug className="w-4 h-4" />
                    버그 신고
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackCategory('feature')}
                    className={`flex flex-col items-center gap-1 py-2.5 rounded-xl border text-xs font-semibold transition-all ${feedbackCategory === 'feature' ? 'bg-amber-50 border-amber-300 text-amber-700' : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'}`}
                  >
                    <Lightbulb className="w-4 h-4" />
                    기능 제안
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedbackCategory('other')}
                    className={`flex flex-col items-center gap-1 py-2.5 rounded-xl border text-xs font-semibold transition-all ${feedbackCategory === 'other' ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'}`}
                  >
                    <MessageSquare className="w-4 h-4" />
                    기타 문의
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500 block mb-2">내용</label>
                <textarea
                  rows={5}
                  value={feedbackContent}
                  onChange={(e) => setFeedbackContent(e.target.value)}
                  placeholder="어떤 화면에서, 무슨 문제가 있었는지 또는 어떤 기능이 있으면 좋을지 자유롭게 적어주세요."
                  className="w-full bg-slate-100 border border-slate-200 rounded-xl p-3 text-sm text-slate-800 focus:outline-none focus:border-indigo-500 resize-none"
                />
              </div>

              {feedbackError && (
                <p className="text-xs text-rose-400">{feedbackError}</p>
              )}

              <button
                type="button"
                onClick={submitFeedback}
                disabled={feedbackSubmitting}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-bold text-sm shadow-lg shadow-indigo-600/25 transition-all active:scale-95 disabled:opacity-50"
              >
                {feedbackSubmitting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                    <span>접수 중...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>문의 제출하기</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    )}
    </>
  );
};
