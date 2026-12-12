import React, {useRef, useState} from 'react';
import type {ComicMeta} from '../types/comic';
import {usePWAInstall} from '../hooks/usePWAInstall';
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
} from 'lucide-react';

interface LibraryScreenProps {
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
  isStaticHost?: boolean;
  onOpenApiKeyModal?: () => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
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
  isStaticHost,
  onOpenApiKeyModal,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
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
    const fileList = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (fileList.length > 0) {
      onUploadFiles(fileList);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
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

      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-4 sm:px-8 py-3.5 pt-safe bg-[#09090D]/90 backdrop-blur-md border-b border-white/10">
        <a
          href="#library"
          className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          ComiX AI
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          <a
            href="#library"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Библиотека
          </a>
          <a
            href="#modes"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Режимы 11&quot;
          </a>
          <a
            href="#pipeline"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Точная нарезка
          </a>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {onOpenApiKeyModal && (
            <button
              onClick={onOpenApiKeyModal}
              title={
                hasApiKey
                  ? 'Gemini API ключ сохранён (нажмите, чтобы изменить)'
                  : 'Указать Gemini API ключ'
              }
              aria-label="Настройка Gemini API ключа"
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
                {hasApiKey ? 'API ключ' : 'Ввести ключ'}
              </span>
            </button>
          )}
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isExtracting}
            className="min-h-[44px] px-4 py-2 text-xs sm:text-sm font-semibold text-[#09090D] bg-amber-400 hover:bg-amber-300 active:scale-[0.98] rounded-xl transition-all flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-lg shadow-amber-500/10"
          >
            <Upload className="w-4 h-4" />
            <span>Загрузить .CBZ / .CBR</span>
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
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10"
              aria-label="Закрыть уведомление"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Hero Upload & Tablet Cinema Showcase */}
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
                Умный ИИ-ридер для планшетов 11&quot; (16:10) · Xiaomi Redmi Pad SE · PWA
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white text-balance leading-tight">
                Идеальная покадровая нарезка .CBZ и .CBR без обрезанных пузырей
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                Загрузите любой архив <span className="text-white font-semibold">.CBZ</span>,{' '}
                <span className="text-white font-semibold">.CBR</span> или{' '}
                <span className="text-white font-semibold">.ZIP</span>. ИИ определяет геометрию
                каждого кадра, расширяет рамки с защитой выступающих пузырей и выносных титров
                и вырезает кадры в оригинальном качестве с предзагрузкой на 3 страницы вперёд.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isExtracting}
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-[#09090D] font-bold text-sm sm:text-base flex items-center gap-2.5 shadow-lg shadow-amber-500/15 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-5 h-5" />
                  <span>
                    {isExtracting ? extractionMessage : 'Загрузить .CBZ / .CBR'}
                  </span>
                </button>

                <button
                  onClick={onDownloadDemoCbz}
                  className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4 text-amber-400" />
                  <span>Скачать тестовый .CBZ</span>
                </button>

                {!isInstalled && isInstallable && (
                  <button
                    onClick={install}
                    className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Tablet className="w-4 h-4 text-amber-400" />
                    <span>Установить на планшет (PWA)</span>
                  </button>
                )}

                {!isInstalled && !isInstallable && isIOS && (
                  <button
                    onClick={() => setShowIOSModal(true)}
                    className="min-h-[48px] px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-semibold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Smartphone className="w-4 h-4 text-amber-400" />
                    <span>На экран «Домой» (iOS)</span>
                  </button>
                )}
              </div>
            </div>

            {/* Ergonomic Tablet Feature Summary */}
            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-xs sm:text-sm text-slate-300 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
              <div className="flex items-start gap-3">
                <Tablet className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Планшет PRO (16:10 Split-Stage)</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Слева карта всей страницы с кликабельными кадрами, справа крупный активный кадр целиком.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Layers className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Умная сетка (Портрет и скролл)</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Узкие кадры парами 2-в-ряд, широкие во всю ширину, с ограничением 84% высоты экрана.
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Eye className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Кино-зум (Полный экран)</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Плавный полёт камеры по странице с гарантией попадания всего текста в 92% кадра.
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
                Недавние комиксы
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                Все страницы и ИИ-переводы сохраняются локально в IndexedDB без повторных запросов
              </p>
            </div>

            <button
              onClick={onLoadDemoComic}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Открыть демо-выпуск</span>
            </button>
          </div>

          {comics.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/15 bg-[#13131C]/60 p-10 text-center space-y-4">
              <BookOpen className="w-10 h-10 text-amber-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">
                  Ваша библиотека пока пуста
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                  Загрузите файл .CBZ / .CBR с вашего iPhone или планшета, либо откройте
                  встроенный демонстрационный комикс с русским ИИ-переводом.
                </p>
              </div>
              <div className="flex justify-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 text-[#0B0B0F] font-bold text-xs sm:text-sm cursor-pointer"
                >
                  Выбрать файл .CBZ / .CBR
                </button>
                <button
                  onClick={onLoadDemoComic}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-xs sm:text-sm cursor-pointer"
                >
                  Запустить демо-выпуск
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {comics.map((comic) => {
                const currentPage = Math.min(comic.pageCount, comic.lastPageIndex + 1);
                const progressPct = Math.round((currentPage / Math.max(1, comic.pageCount)) * 100);

                return (
                  <div
                    key={comic.id}
                    onClick={() => onOpenComic(comic.id)}
                    className="group relative flex gap-4 p-4 rounded-2xl bg-[#13131C] hover:bg-[#191926] border border-white/10 transition-all cursor-pointer"
                  >
                    {/* Cover Thumbnail */}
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

                    {/* Comic Info & Unboxed Metadata */}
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
                            aria-label="Удалить из библиотеки"
                            className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center text-slate-500 hover:text-rose-400 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Zero-Pill Unboxed Metadata with · separators */}
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 font-mono-num">
                          <span>{formatFileSize(comic.fileSize)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{comic.readingDirection === 'rtl' ? 'Манга (←)' : 'Западный (→)'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-400">
                            ИИ: {comic.analyzedCount} / {comic.pageCount} стр.
                          </span>
                        </div>

                        {comic.rollingContext?.previousSummary && (
                          <p className="text-xs text-slate-400 line-clamp-2 pt-1 leading-relaxed">
                            {comic.rollingContext.previousSummary}
                          </p>
                        )}
                      </div>

                      {/* Reading Progress Bar */}
                      <div className="space-y-1.5 pt-3">
                        <div className="flex items-center justify-between text-xs font-mono-num">
                          <span className="text-slate-300 font-medium">
                            стр. {currentPage} из {comic.pageCount}
                          </span>
                          <span className="text-slate-400">{progressPct}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                          <div
                            style={{width: `${progressPct}%`}}
                            className="h-full bg-amber-400 rounded-full transition-all duration-300"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Architecture & Modes Info Section */}
        <section
          id="modes"
          className="pt-4 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-6 text-sm"
        >
          <div className="space-y-1.5">
            <h3 className="font-bold text-white">01. Нативный выбор файлов iOS 18</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Исправлена проблема Safari, блокирующая .CBZ и .CBR в приложении «Файлы». Выбирайте
              архивы напрямую с iCloud Drive, памяти iPhone или SD-карты планшета.
            </p>
          </div>
          <div className="space-y-1.5" id="pipeline">
            <h3 className="font-bold text-white">02. Сквозной глоссарий персонажей</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              При постраничном разборе Gemini передаёт глоссарий имён и краткое содержание
              предыдущих сцен, обеспечивая единый перевод имён и тона от обложки до финала.
            </p>
          </div>
          <div className="space-y-1.5">
            <h3 className="font-bold text-white">03. Мгновенный кэш в IndexedDB</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Распакованные страницы и координаты всех пузырей привязаны к имени и размеру файла.
              Повторное открытие комикса работает мгновенно и офлайн.
            </p>
          </div>
        </section>
      </main>

      {/* iOS Safari Add to Home Screen Guide Modal */}
      {showIOSModal && (
        <div
          onClick={() => setShowIOSModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[#161622] border border-white/15 p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-white">
              Установка ComiX AI на iPhone / iPad
            </h3>
            <ol className="text-xs sm:text-sm text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
              <li>
                Нажмите кнопку <strong>«Поделиться»</strong> в нижней панели Safari.
              </li>
              <li>
                Прокрутите меню вниз и выберите <strong>«На экран „Домой“»</strong>.
              </li>
              <li>
                Запустите <strong>ComiX AI</strong> во весь экран без рамок браузера.
              </li>
            </ol>
            <button
              onClick={() => setShowIOSModal(false)}
              className="w-full min-h-[44px] rounded-xl bg-amber-400 text-[#0B0B0F] font-bold text-sm"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
