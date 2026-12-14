import React, {useState} from 'react';
import {ExternalLink, Eye, EyeOff, KeyRound, ShieldCheck, Sparkles} from 'lucide-react';
import {getTranslations, type AppLanguage} from '../i18n';
import type {AiProvider} from '../services/aiAnalyzer';

interface ApiKeyModalProps {
  lang: AppLanguage;
  initialProvider?: AiProvider;
  initialGeminiKey?: string;
  initialOpenAiKey?: string;
  canDismiss?: boolean;
  onSave: (payload: {
    provider: AiProvider;
    geminiKey: string;
    openAiKey: string;
  }) => void;
  onDismiss?: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  lang,
  initialProvider = 'gemini',
  initialGeminiKey = '',
  initialOpenAiKey = '',
  canDismiss = true,
  onSave,
  onDismiss,
}) => {
  const tr = getTranslations(lang);
  const [provider, setProvider] = useState<AiProvider>(initialProvider);
  const [geminiValue, setGeminiValue] = useState(initialGeminiKey);
  const [openAiValue, setOpenAiValue] = useState(initialOpenAiKey);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeValue = provider === 'openai' ? openAiValue : geminiValue;
  const setActiveValue = (next: string) => {
    if (provider === 'openai') {
      setOpenAiValue(next);
    } else {
      setGeminiValue(next);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedActive = activeValue.trim();
    if (!trimmedActive) {
      setError(tr.apiModalErrorEmpty);
      return;
    }
    if (trimmedActive.length < 15) {
      setError(tr.apiModalErrorShort);
      return;
    }
    setError(null);
    onSave({
      provider,
      geminiKey: geminiValue.trim(),
      openAiKey: openAiValue.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090D]/90 p-4">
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
              {tr.apiModalTitle}
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              {tr.apiModalSubtitle}
            </p>
          </div>
        </div>

        {/* Provider Tabs: Google Gemini vs ChatGPT (OpenAI) */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#09090D] border border-white/10">
          <button
            type="button"
            onClick={() => {
              setProvider('gemini');
              setError(null);
            }}
            className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              provider === 'gemini'
                ? 'bg-amber-400 text-[#09090D] shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{tr.providerGeminiLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setProvider('openai');
              setError(null);
            }}
            className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              provider === 'openai'
                ? 'bg-emerald-400 text-[#09090D] shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>{tr.providerOpenAiLabel}</span>
          </button>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="ai-provider-key-onboarding"
            className="block text-xs font-semibold text-slate-300"
          >
            {provider === 'openai' ? tr.openAiModalLabel : tr.apiModalLabel}
          </label>
          <div className="relative">
            <input
              id="ai-provider-key-onboarding"
              type={showKey ? 'text' : 'password'}
              value={activeValue}
              onChange={(e) => {
                setActiveValue(e.target.value);
                if (error) setError(null);
              }}
              placeholder={
                provider === 'openai'
                  ? tr.openAiModalPlaceholder
                  : tr.apiModalPlaceholder
              }
              autoComplete="off"
              autoFocus
              className="w-full min-h-[48px] pl-3.5 pr-11 rounded-xl bg-[#09090D] border border-white/15 focus:border-amber-400/70 focus:outline-none text-sm text-white placeholder:text-slate-500 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? tr.apiModalHideKey : tr.apiModalShowKey}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              {showKey ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>
          </div>
          {error && <p className="text-xs text-rose-400 font-medium">{error}</p>}
        </div>

        {provider === 'gemini' ? (
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs sm:text-sm font-semibold text-amber-300 transition-colors"
          >
            <span>{tr.apiModalGetFreeKey}</span>
            <ExternalLink className="w-4 h-4 shrink-0" />
          </a>
        ) : (
          <div className="space-y-2">
            <a
              href="https://platform.openai.com/api-keys"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/25 text-xs sm:text-sm font-semibold text-emerald-300 transition-colors"
            >
              <span>{tr.openAiModalGetKey}</span>
              <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {tr.openAiModalNote}
            </p>
          </div>
        )}

        <div className="flex items-start gap-2 text-[11px] sm:text-xs text-slate-400 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{tr.apiModalSecurityNote}</span>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="submit"
            className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-[0.99] text-[#09090D] font-extrabold text-sm sm:text-base transition-all shadow-lg shadow-amber-500/15 cursor-pointer"
          >
            {tr.apiModalSaveAndStart}
          </button>

          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="w-full py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              {tr.apiModalSkipForNow}
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
