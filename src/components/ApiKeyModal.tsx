import React, {useState} from 'react';
import {ExternalLink, Eye, EyeOff, KeyRound, ShieldCheck} from 'lucide-react';

interface ApiKeyModalProps {
  initialValue?: string;
  canDismiss?: boolean;
  onSave: (apiKey: string) => void;
  onDismiss?: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  initialValue = '',
  canDismiss = true,
  onSave,
  onDismiss,
}) => {
  const [value, setValue] = useState(initialValue);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Пожалуйста, вставьте ваш Gemini API ключ.');
      return;
    }
    if (trimmed.length < 15) {
      setError('Ключ выглядит слишком коротким. Проверьте, что скопировали его целиком.');
      return;
    }
    setError(null);
    onSave(trimmed);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090D]/85 backdrop-blur-md p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-3xl bg-[#14141F] border border-white/15 p-6 sm:p-7 space-y-5 shadow-2xl"
      >
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-extrabold text-white leading-snug">
              Введите ваш бесплатный Gemini API ключ (1 раз для этого устройства)
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Нужен для умной ИИ-нарезки кадров и пузырей прямо в браузере без сервера.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="gemini-api-key-onboarding"
            className="block text-xs font-semibold text-slate-300"
          >
            Gemini API ключ
          </label>
          <div className="relative">
            <input
              id="gemini-api-key-onboarding"
              type={showKey ? 'text' : 'password'}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (error) setError(null);
              }}
              placeholder="AIzaSy..."
              autoComplete="off"
              autoFocus
              className="w-full min-h-[48px] pl-3.5 pr-11 rounded-xl bg-[#09090D] border border-white/15 focus:border-amber-400/70 focus:outline-none text-sm text-white placeholder:text-slate-500 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? 'Скрыть ключ' : 'Показать ключ'}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {error && (
            <p className="text-xs text-rose-400 font-medium">{error}</p>
          )}
        </div>

        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs sm:text-sm font-semibold text-amber-300 transition-colors"
        >
          <span>Где взять бесплатный ключ? Google AI Studio</span>
          <ExternalLink className="w-4 h-4 shrink-0" />
        </a>

        <div className="flex items-start gap-2 text-[11px] sm:text-xs text-slate-400 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            Ключ сохраняется только в <code className="text-slate-300">localStorage</code> этого устройства и отправляется напрямую в Google Gemini API. Поменять его можно в любой момент в Настройках.
          </span>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="submit"
            className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-[0.99] text-[#09090D] font-extrabold text-sm sm:text-base transition-all shadow-lg shadow-amber-500/15 cursor-pointer"
          >
            Сохранить и начать
          </button>

          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="w-full py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              Ввести позже (продолжить в библиотеку)
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
