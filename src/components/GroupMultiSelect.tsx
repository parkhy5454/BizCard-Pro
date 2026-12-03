import React, { useState, useRef, useEffect } from 'react';
import { Check, Search, X } from 'lucide-react';
import { ContactGroup } from '../types.js';

// 드롭다운에서 새로 만든 그룹의 기본 색 (그룹 관리 화면에서 나중에 바꿀 수 있음)
const DEFAULT_NEW_GROUP_COLOR = 'bg-amber-500 text-amber-950 border-amber-400';

interface Props {
  groups: ContactGroup[];
  value: string[];
  onChange: (ids: string[]) => void;
  className?: string;
  // [추가] 선택창에서 바로 새 그룹을 만들 수 있게 한다. 만들어진 그룹은 자동으로 선택된다.
  onCreateGroup?: (g: { name: string; color: string }) => Promise<ContactGroup | null>;
}

// [수정] 검색 목록을 항상 펼쳐서 보여주던 방식(고정 리스트) 대신, 검색창을 누르면 그
// 아래에 드롭다운으로 목록이 뜨고, 바깥을 누르면 닫히는 방식으로 바꿨다(ContactSearchSelect와
// 동일한 동작 방식). 평소엔 검색창 한 줄만 차지해서 화면이 훨씬 깔끔하다.
export const GroupMultiSelect: React.FC<Props> = ({ groups, value, onChange, className, onCreateGroup }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const toggle = (id: string) => {
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };

  const handleCreate = async (name: string) => {
    if (!onCreateGroup || creating) return;
    setCreating(true);
    try {
      const created = await onCreateGroup({ name, color: DEFAULT_NEW_GROUP_COLOR });
      if (created) {
        onChange(value.includes(created.id) ? value : [...value, created.id]);
        setQuery('');
        setOpen(false);
      }
    } finally {
      setCreating(false);
    }
  };

  if (groups.length === 0 && !onCreateGroup) {
    return <p className="text-[11px] text-slate-400">등록된 그룹이 없습니다. "그룹 관리"에서 먼저 만들어주세요.</p>;
  }

  const selectedGroups = groups.filter((g) => value.includes(g.id));
  const q = query.trim().toLowerCase();
  const filteredGroups = groups.filter((g) => !q || g.name.toLowerCase().includes(q));
  const trimmedQuery = query.trim();
  const canCreate = !!onCreateGroup && trimmedQuery.length > 0 && !groups.some((g) => g.name.trim().toLowerCase() === trimmedQuery.toLowerCase());

  return (
    <div ref={wrapRef} className={`space-y-2 ${className || ''}`}>
      {/* 이미 선택한 그룹 - 검색창과 별개로 항상 위에 표시 */}
      {selectedGroups.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedGroups.map((g) => (
            <button
              type="button"
              key={g.id}
              onClick={() => toggle(g.id)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-all ${g.color}`}
            >
              <Check className="w-3 h-3" />
              {g.name}
              <X className="w-3 h-3 opacity-60 ml-0.5" />
            </button>
          ))}
        </div>
      )}

      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 z-10" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setOpen(true)}
          placeholder="그룹 이름으로 검색..."
          className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-indigo-500"
        />

        {/* [수정] 검색창을 누르기 전엔 안 보이다가, 누르면 바로 아래에 드롭다운으로 뜬다. */}
        {open && (
          <div className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-2xl divide-y divide-slate-100">
            {canCreate && (
              <button
                type="button"
                disabled={creating}
                onClick={() => handleCreate(trimmedQuery)}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-left text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-indigo-500" />
                <span className="flex-1 truncate">{creating ? '그룹 만드는 중...' : `"${trimmedQuery}" 새 그룹으로 추가`}</span>
              </button>
            )}
            {filteredGroups.length === 0 && !canCreate ? (
              <p className="text-[11px] text-slate-400 py-3 text-center">
                {q ? '검색 결과가 없습니다.' : '등록된 그룹이 없습니다.'}
              </p>
            ) : (
              filteredGroups.map((g) => {
                const checked = value.includes(g.id);
                return (
                  <button
                    type="button"
                    key={g.id}
                    onClick={() => { toggle(g.id); setQuery(''); setOpen(false); }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left transition-colors ${checked ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'}`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${g.color.split(' ').find((c) => c.startsWith('bg-')) || 'bg-slate-300'}`} />
                    <span className="flex-1 truncate">{g.name}</span>
                    {checked && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
};
