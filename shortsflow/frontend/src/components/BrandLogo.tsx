import React from 'react';

export const BrandLogo: React.FC<{ className?: string }> = ({ className = 'h-8 w-8' }) => (
  <svg viewBox="0 0 36 36" fill="none" className={className} aria-label="ShortsFlow Logo">
    <defs>
      <linearGradient id="sf-grad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#7c3aed" />
        <stop offset="100%" stopColor="#4edea3" />
      </linearGradient>
    </defs>
    <rect width="36" height="36" rx="10" fill="url(#sf-grad)" />
    <path
      d="M11 22V14M15.5 25V11M20 23V13M24.5 20V16"
      stroke="#ffffff"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
  </svg>
);
