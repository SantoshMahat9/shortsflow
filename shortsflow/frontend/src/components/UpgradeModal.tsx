import React from 'react';
import { Check, X } from 'lucide-react';

interface UpgradeModalProps {
  isOpen: boolean;
  currentLimit: number;
  onSelectPlan: (newLimit: number) => void;
  onClose: () => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  isOpen,
  currentLimit,
  onSelectPlan,
  onClose,
}) => {
  if (!isOpen) return null;

  const plans = [
    {
      name: 'Creator Pro',
      audience: 'For solo podcast & YouTube creators',
      price: '$29 / mo',
      limit: 60,
      specs: ['60 render mins / mo', '4K 60fps vertical export', '24 dynamic caption presets'],
    },
    {
      name: 'Studio Scale',
      audience: 'For multi-channel production teams',
      price: '$79 / mo',
      limit: 300,
      specs: ['300 render mins / mo', 'Auto-Reframe 2-Host Split', 'Unlimited Channel Autopilot'],
      recommended: true,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div>
            <h2 className="font-[var(--font-display)] text-[18px] font-semibold text-[#e5e1e4]">
              Workspace Render Capacity
            </h2>
            <p className="text-[12px] text-[#958da1]">
              Upgrade monthly 4K cloud render minutes for your studio
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="p-1.5 rounded-lg text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#2a2a2c]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
          {plans.map((plan) => {
            const isCurrent = currentLimit === plan.limit;
            return (
              <div
                key={plan.name}
                className={`p-5 rounded-xl flex flex-col justify-between gap-4 ${
                  plan.recommended
                    ? 'bg-[#201f22] ring-2 ring-[#7c3aed]'
                    : 'bg-[#201f22] ring-1 ring-[#4a4455]/40'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
                      {plan.name}
                    </h3>
                    {plan.recommended && (
                      <span className="text-[11px] font-mono text-[#4edea3]">Recommended</span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#958da1] mt-1">{plan.audience}</p>
                  <div className="mt-3 font-[var(--font-display)] text-[24px] font-bold text-[#e5e1e4] tabular-nums">
                    {plan.price}
                  </div>
                  <ul className="mt-4 flex flex-col gap-2">
                    {plan.specs.map((s) => (
                      <li key={s} className="flex items-center gap-2 text-[12px] text-[#ccc3d8]">
                        <Check className="w-3.5 h-3.5 text-[#4edea3] shrink-0" />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => {
                    onSelectPlan(plan.limit);
                    onClose();
                  }}
                  className={`w-full py-2 rounded-lg text-[12px] font-semibold transition-colors ${
                    isCurrent
                      ? 'bg-[#2a2a2c] text-[#958da1] cursor-default'
                      : 'bg-[#7c3aed] hover:bg-[#732ee4] text-[#ede0ff]'
                  }`}
                >
                  {isCurrent ? 'Current Plan' : `Switch to ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
