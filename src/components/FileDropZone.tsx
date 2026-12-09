import React, { useState } from 'react';

interface FileDropZoneProps {
  /** 끌어다 놓은 파일 목록을 받는다. 파일이 아닌 항목(텍스트 등)은 무시한다. */
  onFiles: (files: File[]) => void;
  /** 끌어다 놓는 중인지 여부에 따라 모양을 바꿀 때 사용한다. */
  children: (isDragOver: boolean) => React.ReactNode;
  className?: string;
}

/** 파일 선택 영역 위에 파일을 끌어다 놓을 수 있게 감싸는 공용 컴포넌트. */
export const FileDropZone: React.FC<FileDropZoneProps> = ({ onFiles, children, className }) => {
  const [isDragOver, setIsDragOver] = useState(false);

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

  return (
    <div
      className={className}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        // 자식 요소 위로 옮겨갈 때 깜빡이지 않도록, 영역 밖으로 나갔을 때만 해제한다.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setIsDragOver(false);
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) onFiles(files);
      }}
    >
      {children(isDragOver)}
    </div>
  );
};
