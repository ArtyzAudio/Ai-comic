import React, {useEffect, useState} from 'react';
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import {getTranslations, type AppLanguage} from '../i18n';
import type {AiProvider} from '../services/aiAnalyzer';
import {
  getPuterUser,
  isPuterSignedIn,
  signInWithPuter,
  signOutPuter,
} from '../services/puterAuth';
import {startOpenRouterOAuth} from '../services/openRouterAuth';

interface ApiKeyModalProps {
  lang: AppLanguage;
  initialProvider?: AiProvider;
  initialGeminiKey?: string;
  initialOpenAiKey?: string;
  initialOpenRouterKey?: string;
  canDismiss?: boolean;
  onSave: (payload: {
    provider: AiProvider;
    geminiKey: string;
    openAiKey: string;
    openRouterKey: string;
  }) => void;
  onPuterStatusChange?: () => void;
  onDismiss?: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  lang,
  initialProvider = 'puter',
  initialGeminiKey = '',
  initialOpenAiKey = '',
  initialOpenRouterKey = '',
  canDismiss = true,
  onSave,
  onPuterStatusChange,
  onDismiss,
}) => {
  const tr = getTranslations(lang);
  const [provider, setProvider] = useState<AiProvider>(initialProvider);
  const [geminiValue, setGeminiValue] = useState(initialGeminiKey);
  const [openAiValue, setOpenAiValue] = useState(initialOpenAiKey);
  const [openRouterValue, setOpenRouterValue] = useState(initialOpenRouterKey);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [puterSignedIn, setPuterSignedIn] = useState<boolean>(() =>
    isPuterSignedIn()
  );
  const [puterUsername, setPuterUsername] = useState<string>('');
  const [puterBusy, setPuterBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (isPuterSignedIn()) {
      setPuterSignedIn(true);
      getPuterUser().then((user) => {
        if (active && user?.username) {
          setPuterUsername(user.username);
        }
      });
    }
    return () => {
      active = false;
    };
  }, []);

  const activeValue =
    provider === 'openai'
      ? openAiValue
      : provider === 'openrouter'
        ? openRouterValue
        : geminiValue;

  const setActiveValue = (next: string) => {
    if (provider === 'openai') {
      setOpenAiValue(next);
    } else if (provider === 'openrouter') {
      setOpenRouterValue(next);
    } else {
      setGeminiValue(next);
    }
  };

  const handlePuterSignIn = async () => {
    setError(null);
    setPuterBusy(true);
    try {
      const user = await signInWithPuter();
      const signedIn = isPuterSignedIn();
      setPuterSignedIn(signedIn);
      if (user?.username) setPuterUsername(user.username);
      onPuterStatusChange?.();
      if (signedIn) {
        onSave({
          provider: 'puter',
          geminiKey: geminiValue.trim(),
          openAiKey: openAiValue.trim(),
          openRouterKey: openRouterValue.trim(),
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Puter sign-in failed');
    } finally {
      setPuterBusy(false);
    }
  };

  const handlePuterSignOut = async () => {
    setPuterBusy(true);
    await signOutPuter();
    setPuterSignedIn(false);
    setPuterUsername('');
    onPuterStatusChange?.();
    setPuterBusy(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (provider === 'local') {
      setError(null);
      onSave({
        provider: 'local',
        geminiKey: geminiValue.trim(),
        openAiKey: openAiValue.trim(),
        openRouterKey: openRouterValue.trim(),
      });
      return;
    }

    if (provider === 'puter') {
      if (!puterSignedIn) {
        void handlePuterSignIn();
        return;
      }
      setError(null);
      onSave({
        provider: 'puter',
        geminiKey: geminiValue.trim(),
        openAiKey: openAiValue.trim(),
        openRouterKey: openRouterValue.trim(),
      });
      return;
    }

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
      openRouterKey: openRouterValue.trim(),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090D]/90 p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-3xl bg-[#14141F] border border-white/15 p-5 sm:p-7 space-y-4 shadow-2xl my-auto"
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

        {/* 5 Provider Tabs: Offline (Zero Limits), Puter (Easiest/Free), OpenRouter (1-Click OAuth), Gemini, ChatGPT */}
        <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-[#09090D] border border-white/10">
          <button
            type="button"
            onClick={() => {
              setProvider('local');
              setError(null);
            }}
            className={`col-span-2 min-h-[42px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
              provider === 'local'
                ? 'bg-teal-400 text-[#09090D] shadow-sm'
                : 'text-slate-200 hover:text-white hover:bg-white/5'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span>{tr.providerLocalLabel}</span>
            </span>
            <span
              className={`text-[10px] font-semibold ${
                provider === 'local' ? 'text-[#09090D]/85' : 'text-teal-300'
              }`}
            >
              {tr.providerLocalBadge}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider('puter');
              setError(null);
            }}
            className={`min-h-[42px] px-2.5 py-1.5 rounded-xl text-xs font-bold flex flex-col items-center justify-center transition-all cursor-pointer ${
              provider === 'puter'
                ? 'bg-sky-400 text-[#09090D] shadow-sm'
                : 'text-slate-200 hover:text-white hover:bg-white/5'
            }`}
          >
            <span className="flex items-center gap-1">
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>{tr.providerPuterLabel}</span>
            </span>
            <span
              className={`text-[9px] font-semibold ${
                provider === 'puter' ? 'text-[#09090D]/80' : 'text-sky-300'
              }`}
            >
              {tr.puterBadgeEasyFree}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider('openrouter');
              setError(null);
            }}
            className={`min-h-[42px] px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              provider === 'openrouter'
                ? 'bg-violet-400 text-[#09090D] shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span>{tr.providerOpenRouterLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider('gemini');
              setError(null);
            }}
            className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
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
            className={`min-h-[40px] px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              provider === 'openai'
                ? 'bg-emerald-400 text-[#09090D] shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-white/5'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>{tr.providerOpenAiLabel}</span>
          </button>
        </div>

        {/* Provider Body */}
        {provider === 'local' ? (
          <div className="space-y-2.5 rounded-2xl bg-[#09090D] border border-teal-400/25 p-4">
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {tr.providerLocalDescription}
            </p>
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{tr.localModeReadyBadge}</span>
            </div>
          </div>
        ) : provider === 'puter' ? (
          <div className="space-y-3 rounded-2xl bg-[#09090D] border border-sky-400/25 p-4">
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {tr.puterDescription}
            </p>
            {puterSignedIn ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/30 text-emerald-300 text-xs font-semibold">
                <span className="flex items-center gap-2 truncate">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {tr.puterSignedInAs(puterUsername || 'Puter')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handlePuterSignOut}
                  disabled={puterBusy}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  <span>{tr.puterSignOutBtn}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handlePuterSignIn}
                disabled={puterBusy}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-[#09090D] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <Zap className="w-4 h-4 shrink-0" />
                <span>{tr.puterSignInBtn}</span>
              </button>
            )}
            {error && <p className="text-xs text-rose-400 font-medium">{error}</p>}
          </div>
        ) : (
          <>
            {provider === 'openrouter' && (
              <div className="space-y-2 rounded-2xl bg-[#09090D] border border-violet-400/25 p-3.5">
                <p className="text-xs text-slate-300 leading-relaxed">
                  {tr.openRouterDescription}
                </p>
                <button
                  type="button"
                  onClick={() => void startOpenRouterOAuth()}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-violet-400 hover:bg-violet-300 text-[#09090D] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4 shrink-0" />
                  <span>{tr.openRouterConnectBtn}</span>
                </button>
              </div>
            )}

            <div className="space-y-2">
              <label
                htmlFor="ai-provider-key-onboarding"
                className="block text-xs font-semibold text-slate-300"
              >
                {provider === 'openai'
                  ? tr.openAiModalLabel
                  : provider === 'openrouter'
                    ? tr.openRouterKeyLabel
                    : tr.apiModalLabel}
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
                      : provider === 'openrouter'
                        ? tr.openRouterKeyPlaceholder
                        : tr.apiModalPlaceholder
                  }
                  autoComplete="off"
                  className="w-full min-h-[46px] pl-3.5 pr-11 rounded-xl bg-[#09090D] border border-white/15 focus:border-amber-400/70 focus:outline-none text-sm text-white placeholder:text-slate-500 font-mono"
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
              {error && (
                <p className="text-xs text-rose-400 font-medium">{error}</p>
              )}
            </div>

            {provider === 'gemini' && (
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs sm:text-sm font-semibold text-amber-300 transition-colors"
              >
                <span>{tr.apiModalGetFreeKey}</span>
                <ExternalLink className="w-4 h-4 shrink-0" />
              </a>
            )}

            {provider === 'openai' && (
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
          </>
        )}

        <div className="flex items-start gap-2 text-[11px] sm:text-xs text-slate-400 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{tr.apiModalSecurityNote}</span>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="submit"
            disabled={puterBusy}
            className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-[0.99] text-[#09090D] font-extrabold text-sm sm:text-base transition-all shadow-lg shadow-amber-500/15 cursor-pointer disabled:opacity-60"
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
