/**
 * PasswordInput — 带显隐切换与实时强度校验的密码输入框
 */
import React, { useMemo, useState } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  showStrength?: boolean;
}

interface StrengthEval {
  score: 0 | 1 | 2 | 3;
  label: string;
  barColor: string;
  textColor: string;
  checks: {
    minLength: boolean;
    letterAndNumber: boolean;
    upperOrSpecial: boolean;
  };
}

const evaluatePasswordStrength = (pwd: string): StrengthEval => {
  const minLength = pwd.length >= 8;
  const letterAndNumber = /[a-zA-Z]/.test(pwd) && /\d/.test(pwd);
  const upperOrSpecial = /[A-Z]/.test(pwd) || /[^a-zA-Z0-9]/.test(pwd);

  if (!pwd) {
    return {
      score: 0,
      label: '',
      barColor: 'bg-slate-200 dark:bg-slate-800',
      textColor: 'text-slate-500 dark:text-slate-400',
      checks: { minLength, letterAndNumber, upperOrSpecial },
    };
  }

  let passed = 0;
  if (minLength) passed += 1;
  if (letterAndNumber) passed += 1;
  if (upperOrSpecial) passed += 1;

  // 少于 8 位一律视为弱
  if (!minLength || passed <= 1) {
    return {
      score: 1,
      label: '弱',
      barColor: 'bg-rose-500',
      textColor: 'text-rose-600 dark:text-rose-400',
      checks: { minLength, letterAndNumber, upperOrSpecial },
    };
  }

  if (passed === 2) {
    return {
      score: 2,
      label: '中',
      barColor: 'bg-amber-500',
      textColor: 'text-amber-600 dark:text-amber-400',
      checks: { minLength, letterAndNumber, upperOrSpecial },
    };
  }

  return {
    score: 3,
    label: '强',
    barColor: 'bg-emerald-500',
    textColor: 'text-emerald-600 dark:text-emerald-400',
    checks: { minLength, letterAndNumber, upperOrSpecial },
  };
};

const PasswordInput: React.FC<PasswordInputProps> = ({
  showStrength = false,
  className = '',
  value,
  ...rest
}) => {
  const [visible, setVisible] = useState(false);
  const strValue = typeof value === 'string' ? value : '';
  const strength = useMemo(() => evaluatePasswordStrength(strValue), [strValue]);

  return (
    <div>
      <div className="relative">
        <input
          {...rest}
          value={value}
          type={visible ? 'text' : 'password'}
          className={`w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none ${className}`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          aria-pressed={visible}
          tabIndex={0}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 focus:outline-none focus-visible:text-primary-600 dark:focus-visible:text-primary-400 transition-colors motion-reduce:transition-none"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      {showStrength && strValue.length > 0 && (
        <div className="mt-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-3 gap-1.5" aria-hidden="true">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`h-1 rounded-full transition-colors motion-reduce:transition-none ${
                    strength.score >= idx
                      ? strength.barColor
                      : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>
            <span className={`text-xs font-medium shrink-0 ${strength.textColor}`}>
              强度：{strength.label}
            </span>
          </div>

          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
            {[
              { ok: strength.checks.minLength, text: '至少 8 位字符' },
              { ok: strength.checks.letterAndNumber, text: '含字母与数字' },
              { ok: strength.checks.upperOrSpecial, text: '含大写或特殊符号' },
            ].map((item) => (
              <span
                key={item.text}
                className={`inline-flex items-center gap-1 ${
                  item.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                <Check className={`h-3 w-3 ${item.ok ? 'opacity-100' : 'opacity-35'}`} />
                {item.text}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default PasswordInput;
