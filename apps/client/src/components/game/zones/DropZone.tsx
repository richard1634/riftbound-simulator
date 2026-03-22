import React from 'react';
import { useDroppable } from '@dnd-kit/core';

interface DropZoneProps {
  id: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
  label?: string;
}

export function DropZone({ id, children, style, label }: DropZoneProps) {
  const { isOver, setNodeRef } = useDroppable({ id });

  return (
    <div
      ref={setNodeRef}
      style={{
        ...zoneStyles.base,
        ...style,
        ...(isOver ? zoneStyles.over : {}),
      }}
    >
      {label && <div style={zoneStyles.label}>{label}</div>}
      {children}
    </div>
  );
}

const zoneStyles: Record<string, React.CSSProperties> = {
  base: {
    borderRadius: 8, border: '1px dashed rgba(255,255,255,0.3)', padding: 6,
    minHeight: 50, position: 'relative', transition: 'border-color 0.15s, background 0.15s',
  },
  over: { borderColor: '#e94560', background: 'rgba(233,69,96,0.1)' },
  label: {
    position: 'absolute', top: -10, left: 8, background: '#0a0a1a', padding: '0 4px',
    fontSize: 10, color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase' as const, letterSpacing: 1,
  },
};
