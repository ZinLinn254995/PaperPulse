import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Copy,
  Wand2,
  X,
} from 'lucide-react';
import type { AppLang, StrategyConfig } from '../types/trading';
import type { ParseStrategyResult } from '../lib/strategyParser';
import { t } from '../lib/i18n';

interface PromptDialogProps {
  open: boolean;
  onClose: () => void;
  promptText: string;
  copiedPrompt: boolean;
  onCopyPrompt: () => void;
  lang: AppLang;
}

export const PromptDialog: React.FC<PromptDialogProps> = ({
  open,
  onClose,
  promptText,
  copiedPrompt,
  onCopyPrompt,
  lang,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Strategy Prompt"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111824] overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">AI Prompt</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCopyPrompt}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedPrompt ? t(lang, 'copied') : t(lang, 'copyPrompt')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-4 bg-slate-50 dark:bg-[#0D131D] overflow-y-auto">
          <pre className="text-xs leading-relaxed font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words select-all">
            {promptText}
          </pre>
        </div>
      </div>
    </div>
  );
};

interface PasteStrategyDialogProps {
  open: boolean;
  onClose: () => void;
  rawJson: string;
  onRawJsonChange: (next: string) => void;
  validation: ParseStrategyResult;
  onApply: (strategy: StrategyConfig, formattedJson: string) => void;
  onSave: (strategy: StrategyConfig, formattedJson: string) => void;
  lang: AppLang;
}

export const PasteStrategyDialog: React.FC<PasteStrategyDialogProps> = ({
  open,
  onClose,
  rawJson,
  onRawJsonChange,
  validation,
  onApply,
  onSave,
  lang,
}) => {
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPasteError(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handlePasteClipboard = async () => {
    setPasteError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteError('Clipboard is empty.');
        return;
      }
      onRawJsonChange(text);
    } catch {
      setPasteError('Press Ctrl+V (or Cmd+V) in the box below.');
    }
  };

  const handleFormat = () => {
    if (validation.ok && validation.formattedJson) {
      onRawJsonChange(validation.formattedJson);
    }
  };

  const handleApplyClick = () => {
    if (!validation.ok || !validation.strategy || !validation.formattedJson) return;
    onApply(validation.strategy, validation.formattedJson);
    onClose();
  };

  const handleSaveClick = () => {
    if (!validation.ok || !validation.strategy || !validation.formattedJson) return;
    onSave(validation.strategy, validation.formattedJson);
    onApply(validation.strategy, validation.formattedJson);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1600);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paste Strategy JSON"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111824] overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t(lang, 'pasteStrategy')}
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePasteClipboard}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              {t(lang, 'pasteClipboard')}
            </button>
            <button
              type="button"
              onClick={handleFormat}
              disabled={!validation.ok}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              {t(lang, 'formatJson')}
            </button>
            <button
              type="button"
              onClick={() => onRawJsonChange('')}
              className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              {t(lang, 'clear')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {pasteError && (
          <div className="px-4 py-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/50">
            {pasteError}
          </div>
        )}

        <div className="p-4 bg-slate-50 dark:bg-[#0D131D] flex-1 overflow-y-auto">
          <textarea
            autoFocus
            value={rawJson}
            onChange={(e) => onRawJsonChange(e.target.value)}
            spellCheck={false}
            rows={14}
            placeholder='{ "name": "...", ... }'
            className="w-full font-mono text-xs leading-relaxed bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none resize-none"
          />
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          {validation.ok && validation.strategy ? (
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="w-4 h-4 shrink-0" />
              <span>{t(lang, 'validStrategy')}</span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-900 dark:text-slate-100 truncate">
                {validation.strategy.name}
              </span>
            </div>
          ) : (
            <ul className="space-y-0.5 text-xs font-mono text-rose-600 dark:text-rose-400 max-h-20 overflow-y-auto">
              {validation.errors.map((err, i) => (
                <li key={i}>• {err}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleSaveClick}
              disabled={!validation.ok}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
            >
              {savedNotice ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <BookmarkPlus className="w-3.5 h-3.5" />
              )}
              {savedNotice ? 'Saved' : t(lang, 'saveLibrary')}
            </button>

            <button
              type="button"
              onClick={handleApplyClick}
              disabled={!validation.ok}
              className="px-4 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
            >
              {t(lang, 'applyStrategy')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ReportDialogProps {
  open: boolean;
  onClose: () => void;
  reportText: string;
  copiedReport: boolean;
  onCopyReport: () => void;
  lang: AppLang;
}

export const ReportDialog: React.FC<ReportDialogProps> = ({
  open,
  onClose,
  reportText,
  copiedReport,
  onCopyReport,
  lang,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Backtest Report for AI Chat"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111824] overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Backtest Result (AI Chat)
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCopyReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedReport ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedReport ? t(lang, 'copiedBacktestResult') : t(lang, 'copyBacktestResult')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="p-4 bg-slate-50 dark:bg-[#0D131D] overflow-y-auto">
          <pre className="text-xs leading-relaxed font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words select-all">
            {reportText}
          </pre>
        </div>
      </div>
    </div>
  );
};
