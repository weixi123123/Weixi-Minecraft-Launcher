import { useEffect, useState, type ReactNode } from 'react';

export function ProjectIcon({
  src,
  title,
  size = 56,
  radius = 16,
  fallback,
  className = '',
}: {
  src?: string | null;
  title: string;
  size?: number;
  radius?: number;
  fallback?: ReactNode;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const style = { width: size, height: size, borderRadius: radius };
  if (!src || failed) {
    return (
      <span className={`project-icon project-icon--fallback ${className}`} style={style}>
        {fallback || <span className="project-icon__letter">{(title || '?').trim().slice(0, 1).toUpperCase()}</span>}
      </span>
    );
  }
  return (
    <span className={`project-icon ${className}`} style={style}>
      <img src={src} alt="" draggable={false} loading="lazy" onError={() => setFailed(true)} />
    </span>
  );
}
