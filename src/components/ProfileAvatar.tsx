import { useEffect, useState, type ReactNode } from 'react';
import { getFastCoverUrl } from '../utils/format';

interface ProfileAvatarProps {
  name?: string | null;
  username?: string | null;
  avatarColor?: string | null;
  avatarUrl?: string | null;
  previewUrl?: string | null;
  className?: string;
  textClassName?: string;
  children?: ReactNode;
}

export function ProfileAvatar({
  name,
  username,
  avatarColor,
  avatarUrl,
  previewUrl,
  className = 'w-10 h-10 text-sm',
  textClassName = '',
  children,
}: ProfileAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const resolvedSource = previewUrl
    ? previewUrl
    : avatarUrl
      ? getFastCoverUrl(avatarUrl, 'thumb')
      : '';

  useEffect(() => {
    setImageFailed(false);
  }, [resolvedSource]);

  const initial = ((username || name || 'P').trim().slice(0, 1) || 'P').toUpperCase();
  const showImage = Boolean(resolvedSource) && !imageFailed;

  return (
    <span
      className={`relative inline-flex items-center justify-center rounded-full font-bold text-[#090B10] shrink-0 overflow-hidden select-none ${className}`}
      style={{ backgroundColor: avatarColor || '#FB923C' }}
    >
      {showImage ? (
        <img
          src={resolvedSource}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className={textClassName}>{initial}</span>
      )}
      {children}
    </span>
  );
}
