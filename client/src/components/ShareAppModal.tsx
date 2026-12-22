import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  QrCode,
  RotateCcw,
  Share2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface ShareAppModalProps {
  onClose: () => void;
}

function getDefaultAppUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URL(import.meta.env.BASE_URL || '/', window.location.origin).href;
  } catch {
    return window.location.origin + (import.meta.env.BASE_URL || '/');
  }
}

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalOrPrivateUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}

export function ShareAppModal({ onClose }: ShareAppModalProps) {
  const defaultUrl = useMemo(() => getDefaultAppUrl(), []);
  const [appUrl, setAppUrl] = useState(defaultUrl);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const trimmedUrl = appUrl.trim();
  const isUrlValid = isValidHttpUrl(trimmedUrl);
  const isLocalAddress = isUrlValid && isLocalOrPrivateUrl(trimmedUrl);
  const isModified = trimmedUrl !== defaultUrl.trim();

  const handleCopy = async () => {
    if (!trimmedUrl) return;

    let success = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(trimmedUrl);
        success = true;
      }
    } catch {
      success = false;
    }

    if (!success) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = trimmedUrl;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        success = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        success = false;
      }
    }

    if (success) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 dark:bg-slate-950/60 backdrop-blur-sm p-2.5 sm:p-4">
      <div className="w-full max-w-md max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
        {/* Nagłówek */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Share2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold">Udostępnij aplikację</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Kod QR i link do EuroMap PWA
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition"
            aria-label="Zamknij"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Treść */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Kod QR */}
          <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-5">
            {isUrlValid ? (
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 dark:border-transparent shadow-sm">
                <QRCodeSVG
                  value={trimmedUrl}
                  size={192}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#0f172a"
                />
              </div>
            ) : (
              <div className="w-48 h-48 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 text-center px-4">
                <QrCode className="w-8 h-8 text-slate-400" />
                <span>Wpisz poprawny adres zaczynający się od https:// lub http://</span>
              </div>
            )}
          </div>

          {/* Ostrzeżenie dla adresu lokalnego / prywatnego IP */}
          {isLocalAddress && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/40 p-3 text-xs text-amber-800 dark:text-amber-200 leading-snug">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                To adres lokalny (<strong>localhost</strong> lub prywatne Wi-Fi) — znajomy poza
                Twoją siecią go nie otworzy. Wklej tutaj link z GitHub Pages (HTTPS) lub otwórz
                aplikację z wersji opublikowanej online.
              </span>
            </div>
          )}

          {/* Pole adresu z możliwością tymczasowego nadpisania */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="share-app-url"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Adres aplikacji
              </label>
              {isModified && (
                <button
                  type="button"
                  onClick={() => setAppUrl(defaultUrl)}
                  className="inline-flex items-center gap-1 text-[11px] text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300"
                >
                  <RotateCcw className="w-3 h-3" />
                  Przywróć domyślny
                </button>
              )}
            </div>
            <input
              id="share-app-url"
              type="url"
              value={appUrl}
              onChange={(e) => setAppUrl(e.target.value)}
              placeholder="https://twoj-nick.github.io/euromap/"
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Przycisk kopiowania */}
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!isUrlValid}
            className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed ${
              copied
                ? 'bg-emerald-700 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-4 h-4" />
                Skopiowano
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                Kopiuj link
              </>
            )}
          </button>

          {/* Krótka instrukcja */}
          <p className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3.5 py-3 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            Znajomy skanuje kod QR (gdy ma zasięg) i instaluje aplikację na ekranie głównym
            telefonu. Same mapy <span className="font-mono">.mapack</span> wyślesz mu już bez
            zasięgu w oknie <strong>Paczki offline</strong> przyciskiem <strong>Udostępnij</strong>{' '}
            przez Quick Share lub AirDrop.
          </p>
        </div>

        {/* Stopka */}
        <div className="shrink-0 flex justify-end px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            Zamknij
          </button>
        </div>
      </div>
    </div>
  );
}
