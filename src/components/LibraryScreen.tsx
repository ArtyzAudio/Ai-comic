import React, {useRef, useState} from 'react';
import type {AiProvider} from '../services/aiAnalyzer';
import type {ComicMeta} from '../types/comic';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {getTranslations, type AppLanguage} from '../i18n';
import {
  BookOpen,
  Upload,
  Sparkles,
  Trash2,
  Download,
  Smartphone,
  Tablet,
  Layers,
  Eye,
  KeyRound,
  X,
  FileUp,
} from 'lucide-react';

interface LibraryScreenProps {
  lang: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  comics: ComicMeta[];
  isExtracting: boolean;
  extractionMessage: string;
  errorBanner: string | null;
  onDismissError: () => void;
  onUploadFiles: (files: File[]) => void;
  onOpenComic: (comicId: string) => void;
  onDeleteComic: (comicId: string) => void;
  onLoadDemoComic: () => void;
  onDownloadDemoCbz: () => void;
  hasApiKey?: boolean;
  aiProvider?: AiProvider;
  isStaticHost?: boolean;
  onOpenApiKeyModal?: () => void;
  onSwitchAiProvider?: (provider: AiProvider) => void;
  onImportComixJson?: (comicId: string, file: File) => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  lang,
  onChangeLanguage,
  comics,
  isExtracting,
  extractionMessage,
  errorBanner,
  onDismissError,
  onUploadFiles,
  onOpenComic,
  onDeleteComic,
  onLoadDemoComic,
  onDownloadDemoCbz,
  hasApiKey,
  aiProvider = 'gemini',
  isStaticHost,
  onOpenApiKeyModal,
  onSwitchAiProvider,
  onImportComixJson,
}) => {
  const tr = getTranslations(lang);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jsonImportInputRef = useRef<HTMLInputElement>(null);
  const importTargetComicIdRef = useRef<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showIOSModal, setShowIOSModal] = useState(false);
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    if (fileList.length > 0) {
      onUploadFiles(fileList);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const fileList = e.dataTransfer.files
      ? Array.from(e.dataTransfer.files)
      : [];
    if (fileList.length > 0) {
      onUploadFiles(fileList);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} ${tr.kbUnit}`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} ${tr.mbUnit}`;
  };

  return (
    <div className="min-h-dvh bg-[#09090D] text-[#F4F4F6] flex flex-col">
      {/* Unrestricted file input so .cbz and .cbr are never greyed out in Android Chrome or iOS Files */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 sm:gap-6 px-4 sm:px-8 py-3.5 pt-safe bg-[#09090D]/95 border-b border-white/10">
        <a
          href="#library"
          className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          {tr.appTitle}
        </a>

        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-400">
          <a
            href="#library"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {tr.navLibrary}
          </a>
          <a
            href="#modes"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {tr.navModes}
          </a>
          <a
            href="#pipeline"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {tr.navFeatures}
          </a>
        </nav>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* EN | RU Language Switcher Pill */}
          <div
            role="group"
            aria-label="Language"
            className="flex items-center bg-[#14141F] p-0.5 rounded-xl border border-white/15 shrink-0"
          >
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              className={`h-9 px-2.5 rounded-[10px] text-xs font-extrabold transition-colors cursor-pointer ${
                lang === 'en'
                  ? 'bg-amber-400 text-[#09090D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('ru')}
              className={`h-9 px-2.5 rounded-[10px] text-xs font-extrabold transition-colors cursor-pointer ${
                lang === 'ru'
                  ? 'bg-amber-400 text-[#09090D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              RU
            </button>
          </div>

          {onOpenApiKeyModal && (
            <div className="flex items-center gap-1.5 shrink-0">
              {onSwitchAiProvider && (
                <div
                  className="hidden md:flex items-center p-0.5 rounded-xl bg-white/5 border border-white/10"
                  role="group"
                  aria-label={tr.aiProviderLabel}
                >
                  {(
                    [
                      {id: 'local', label: 'Offline', activeClass: 'bg-teal-400 text-[#09090D]'},
                      {id: 'puter', label: 'Puter', activeClass: 'bg-sky-400 text-[#09090D]'},
                      {id: 'openrouter', label: 'OpenRouter', activeClass: 'bg-violet-400 text-[#09090D]'},
                      {id: 'gemini', label: 'Gemini', activeClass: 'bg-amber-400 text-[#09090D]'},
                      {id: 'openai', label: 'ChatGPT', activeClass: 'bg-emerald-400 text-[#09090D]'},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSwitchAiProvider(opt.id)}
                      className={`h-8 px-2 rounded-[9px] text-[11px] font-bold transition-colors cursor-pointer ${
                        aiProvider === opt.id
                          ? opt.activeClass
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
              <button
                onClick={onOpenApiKeyModal}
                title={
                  hasApiKey ? tr.apiKeySavedTooltip : tr.apiKeyMissingTooltip
                }
                aria-label={tr.apiModalLabel}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                  hasApiKey
                    ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-400/30 text-emerald-300'
                    : isStaticHost
                      ? 'bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/40 text-amber-300'
                      : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-300'
                }`}
              >
                <KeyRound className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">
                  {hasApiKey || aiProvider === 'local'
                    ? `${
                        aiProvider === 'local'
                          ? 'Offline'
                          : aiProvider === 'puter'
                            ? 'Puter'
                            : aiProvider === 'openrouter'
                              ? 'OpenRouter'
                              : aiProvider === 'openai'
                                ? 'ChatGPT'
                                : 'Gemini'
                      } ✓`
                    : tr.apiKeyButtonMissing}
                </span>
              </button>
            </div>
          )}

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isExtracting}
            className="min-h-[44px] px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-[#09090D] bg-amber-400 hover:bg-amber-300 active:scale-[0.98] rounded-xl transition-all flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-lg shadow-amber-500/10"
          >
            <Upload className="w-4 h-4" />
            <span>{tr.uploadArchive}</span>
          </button>
        </div>
      </header>

      {/* Main Responsive Content Container */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-10 space-y-10 pb-24">
        {errorBanner && (
          <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-sm">
            <span>{errorBanner}</span>
            <button
              onClick={onDismissError}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              aria-label={tr.close}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Hero Upload & Reader Feature Showcase */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative rounded-3xl p-6 sm:p-8 transition-all border ${
            isDragging
              ? 'bg-amber-500/10 border-amber-400'
              : 'bg-[#12121A] border-white/10'
          }`}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="text-xs font-medium text-amber-400 tracking-wide">
                {tr.heroBadge}
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white text-balance leading-tight">
                {tr.heroTitle}
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                {tr.heroDescription}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isExtracting}
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-[#09090D] font-bold text-sm sm:text-base flex items-center gap-2.5 shadow-lg shadow-amber-500/15 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-5 h-5" />
                  <span>
                    {isExtracting ? extractionMessage : tr.uploadArchive}
                  </span>
                </button>

                <button
                  onClick={onDownloadDemoCbz}
                  className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4 text-amber-400" />
                  <span>{tr.downloadDemoCbz}</span>
                </button>

                {!isInstalled && isInstallable && (
                  <button
                    onClick={install}
                    className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Tablet className="w-4 h-4 text-amber-400" />
                    <span>{tr.installPwa}</span>
                  </button>
                )}

                {!isInstalled && !isInstallable && isIOS && (
                  <button
                    onClick={() => setShowIOSModal(true)}
                    className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Smartphone className="w-4 h-4 text-amber-400" />
                    <span>{tr.addToHomeIos}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Reader Modes Summary */}
            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-xs sm:text-sm text-slate-300 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
              <div className="flex items-start gap-3">
                <Eye className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">
                    {tr.featureCinemaTitle}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {tr.featureCinemaDesc}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Layers className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">
                    {tr.featureSoftStageTitle}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {tr.featureSoftStageDesc}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Tablet className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">
                    {tr.featureTabletProTitle}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {tr.featureTabletProDesc}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Library Grid Section */}
        <section id="library" className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-white">
                {tr.recentComics}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                {tr.recentComicsSubtitle}
              </p>
            </div>

            <button
              onClick={onLoadDemoComic}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{tr.openDemoIssue}</span>
            </button>
          </div>

          {comics.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/15 bg-[#13131C]/60 p-10 text-center space-y-4">
              <BookOpen className="w-10 h-10 text-amber-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">
                  {tr.emptyLibraryTitle}
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                  {tr.emptyLibraryDesc}
                </p>
              </div>
              <div className="flex justify-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 text-[#0B0B0F] font-bold text-xs sm:text-sm cursor-pointer"
                >
                  {tr.chooseFile}
                </button>
                <button
                  onClick={onLoadDemoComic}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-xs sm:text-sm cursor-pointer"
                >
                  {tr.launchDemo}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {comics.map((comic) => {
                const currentPage = Math.min(
                  comic.pageCount,
                  comic.lastPageIndex + 1
                );
                const progressPct = Math.round(
                  (currentPage / Math.max(1, comic.pageCount)) * 100
                );

                return (
                  <div
                    key={comic.id}
                    onClick={() => onOpenComic(comic.id)}
                    className="group relative flex gap-4 p-4 rounded-2xl bg-[#13131C] hover:bg-[#191926] border border-white/10 transition-all cursor-pointer"
                  >
                    <div className="w-24 sm:w-28 aspect-[2/3] rounded-xl overflow-hidden bg-[#0B0B0F] border border-white/10 shrink-0">
                      {comic.coverDataUrl ? (
                        <img
                          src={comic.coverDataUrl}
                          alt={comic.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <BookOpen className="w-6 h-6" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-base font-bold text-white leading-snug line-clamp-2 group-hover:text-amber-300 transition-colors">
                            {comic.title}
                          </h3>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteComic(comic.id);
                            }}
                            aria-label={tr.deleteFromLibrary}
                            className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center text-slate-500 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 font-mono-num">
                          <span>{formatFileSize(comic.fileSize)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {comic.readingDirection === 'rtl'
                              ? tr.directionManga
                              : tr.directionWestern}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-400">
                            {tr.aiProgressLabel(
                              comic.analyzedCount,
                              comic.pageCount
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-3">
                        <div className="flex items-center justify-between text-xs font-mono-num">
                          <span className="text-slate-300 font-medium">
                            {tr.pageOfTotal(currentPage, comic.pageCount)}
                          </span>
                          <span className="text-slate-400">{progressPct}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                          <div
                            style={{width: `${progressPct}%`}}
                            className="h-full bg-amber-400 rounded-full transition-all duration-300"
                          />
                        </div>
                        {onImportComixJson && (
                          <div className="pt-1 flex justify-end">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                importTargetComicIdRef.current = comic.id;
                                jsonImportInputRef.current?.click();
                              }}
                              className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-[10px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <FileUp className="w-3 h-3 text-teal-400" />
                              <span>{tr.importComixJson}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Architecture & Features Info Section */}
        <section
          id="modes"
          className="pt-4 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-6 text-sm"
        >
          <div className="space-y-1.5">
            <h3 className="font-bold text-white">{tr.arch1Title}</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {tr.arch1Desc}
            </p>
          </div>
          <div className="space-y-1.5" id="pipeline">
            <h3 className="font-bold text-white">{tr.arch2Title}</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {tr.arch2Desc}
            </p>
          </div>
          <div className="space-y-1.5">
            <h3 className="font-bold text-white">{tr.arch3Title}</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              {tr.arch3Desc}
            </p>
          </div>
        </section>
      </main>

      {/* iOS Safari Add to Home Screen Guide Modal */}
      <input
        ref={jsonImportInputRef}
        type="file"
        accept=".json,application/json,*/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = importTargetComicIdRef.current;
          e.target.value = '';
          if (file && targetId && onImportComixJson) {
            onImportComixJson(targetId, file);
          }
        }}
      />
      {showIOSModal && (
        <div
          onClick={() => setShowIOSModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[#161622] border border-white/15 p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-white">
              {tr.iosModalTitle}
            </h3>
            <ol className="text-xs sm:text-sm text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
              <li>{tr.iosModalStep1}</li>
              <li>{tr.iosModalStep2}</li>
              <li>{tr.iosModalStep3}</li>
            </ol>
            <button
              onClick={() => setShowIOSModal(false)}
              className="w-full min-h-[44px] rounded-xl bg-amber-400 text-[#0B0B0F] font-bold text-sm cursor-pointer"
            >
              {tr.gotIt}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
