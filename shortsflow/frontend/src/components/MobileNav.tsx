import React from 'react';
import type { NavTab } from '../types';
import { NAV_ITEMS } from './Sidebar';

interface MobileNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

/** Bottom menu for phones and tablets, where the sidebar is hidden. */
export const MobileNav: React.FC<MobileNavProps> = ({ activeTab, onSelectTab }) => (
  <nav
    aria-label="Mobile navigation"
    className="lg:hidden fixed bottom-0 inset-x-0 z-40 grid grid-cols-8 border-t border-outline-variant/20 bg-surface-container-low pb-[env(safe-area-inset-bottom)]"
  >
    {NAV_ITEMS.map(({ id, short, icon: Icon }) => (
      <button
        key={id}
        type="button"
        onClick={() => onSelectTab(id)}
        aria-current={activeTab === id ? 'page' : undefined}
        className={`flex min-w-0 flex-col items-center gap-1 py-2.5 text-[10px] font-medium cursor-pointer ${
          activeTab === id ? 'text-primary' : 'text-on-surface-variant'
        }`}
      >
        <Icon className="h-5 w-5" />
        {short}
      </button>
    ))}
  </nav>
);
