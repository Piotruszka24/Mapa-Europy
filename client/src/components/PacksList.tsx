import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Loader2,
  Package,
  QrCode,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { getServerBaseUrl } from '../services/serverApi';

interface PackInfo {
  name: string;
  fileName: string;
  sizeBytes: number;
  sizeMB: number;
  updatedAt: string;
}

interface NetworkAddress {
  ip: string;
  interface: string;
}

interface NetworkInfo {
  ip: string;
  port: number;
  baseUrl: string;
  addresses: NetworkAddress[];
}

interface PacksResponse {
  exporting: boolean;
  packs: PackInfo[];
}

interface PacksListProps {
  refreshKey?: number;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PacksList({ refreshKey = 0 }: PacksListProps) {
  const [packs, setPacks] = useState<PackInfo[]>([]);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [selectedIp, setSelectedIp] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const [activeQrFile, setActiveQrFile] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const baseUrl = getServerBaseUrl();
      const [packsRes, netRes] = await Promise.all([
        fetch(`${baseUrl}/api/packs`),
        fetch(`${baseUrl}/api/packs/network`),
      ]);

      if (!packsRes.ok) {
        throw new Error(`Nie udało się pobrać listy paczek (HTTP ${packsRes.status})`);
      }
      if (!netRes.ok) {
        throw new Error(`Nie udało się odczytać adresu Wi-Fi (HTTP ${netRes.status})`);
      }

      const packsData = (await packsRes.json()) as PacksResponse;
      const netData = (await netRes.json()) as NetworkInfo;

      setPacks(Array.isArray(packsData.packs) ? packsData.packs : []);
      setNetwork(netData);
      setSelectedIp((prev) => {
        if (prev && netData.addresses.some((addr) => addr.ip === prev)) {
          return prev;
        }
        return netData.ip;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd połączenia z serwerem PC.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const handleDelete = async (pack: PackInfo) => {
    const confirmed = window.confirm(
      `Usunąć paczkę „${pack.fileName}” (${pack.sizeMB.toFixed(2)} MB)?`
    );
    if (!confirmed) return;

    setDeletingFile(pack.fileName);
    setError(null);

    try {
      const res = await fetch(
        `${getServerBaseUrl()}/api/packs/${encodeURIComponent(pack.fileName)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Nie udało się usunąć paczki (HTTP ${res.status})`);
      }

      setPacks((prev) => prev.filter((item) => item.fileName !== pack.fileName));
      setActiveQrFile((prev) => (prev === pack.fileName ? null : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć paczki.');
    } finally {
      setDeletingFile(null);
    }
  };

  const qrBaseUrl =
    network && selectedIp
      ? `http://${selectedIp}:${network.port}`
      : network?.baseUrl ?? getServerBaseUrl();

  const isLocalhostOnly = selectedIp === '127.0.0.1' || qrBaseUrl.includes('127.0.0.1');

  const getDownloadUrl = (fileName: string) =>
    `${getServerBaseUrl()}/api/packs/${encodeURIComponent(fileName)}`;

  const getQrUrl = (fileName: string) => `${qrBaseUrl}/api/packs/${encodeURIComponent(fileName)}`;

  return (
    <div className="space-y-3">
      {/* Nagłówek sekcji */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Package className="w-4 h-4 text-emerald-600 dark:text-sky-400" />
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 uppercase tracking-wide">
            Zapisane paczki ({packs.length})
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={isLoading}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40"
          title="Odśwież listę"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Odśwież
        </button>
      </div>

      {/* Informacja o adresie Wi-Fi (z możliwością wyboru interfejsu) */}
      {network && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/90 px-3 py-2 text-[11px]">
          <span className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 shrink-0">
            <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Adres w Wi-Fi:
          </span>
          {network.addresses.length > 1 ? (
            <select
              value={selectedIp}
              onChange={(e) => setSelectedIp(e.target.value)}
              className="min-w-0 max-w-[240px] rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:border-emerald-500"
            >
              {network.addresses.map((addr) => (
                <option key={`${addr.interface}-${addr.ip}`} value={addr.ip}>
                  {addr.ip}:{network.port} ({addr.interface})
                </option>
              ))}
            </select>
          ) : (
            <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
              {selectedIp || network.ip}:{network.port}
            </span>
          )}
        </div>
      )}

      {/* Błąd */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/40 p-2.5 text-xs text-red-700 dark:text-red-200">
          <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Ładowanie / pusta lista */}
      {isLoading && packs.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          Wczytywanie paczek...
        </div>
      ) : packs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 py-5 px-3 text-center text-xs text-slate-500">
          Brak wygenerowanych paczek. Utwórz pierwszą w formularzu powyżej.
        </p>
      ) : (
        <ul className="space-y-2">
          {packs.map((pack) => {
            const isQrOpen = activeQrFile === pack.fileName;
            const isDeleting = deletingFile === pack.fileName;
            const qrUrl = getQrUrl(pack.fileName);

            return (
              <li
                key={pack.fileName}
                className="rounded-xl bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {pack.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {pack.sizeMB.toFixed(2)} MB
                      {pack.updatedAt ? ` • ${formatDate(pack.updatedAt)}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveQrFile(isQrOpen ? null : pack.fileName)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                        isQrOpen
                          ? 'bg-emerald-50 border-emerald-500/60 text-emerald-700 dark:bg-emerald-500/20 dark:border-emerald-500/50 dark:text-emerald-200'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      {isQrOpen ? 'Ukryj QR' : 'Pokaż QR'}
                    </button>

                    <a
                      href={getDownloadUrl(pack.fileName)}
                      download={pack.fileName}
                      className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-sky-600 hover:bg-slate-100 hover:text-sky-700 dark:bg-slate-900 dark:border-slate-700 dark:text-sky-300 dark:hover:bg-slate-800 dark:hover:text-sky-200 transition"
                      title={`Pobierz ${pack.fileName}`}
                      aria-label={`Pobierz ${pack.fileName}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleDelete(pack)}
                      disabled={isDeleting}
                      className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-rose-600 hover:bg-rose-50 hover:border-rose-300 dark:bg-slate-900 dark:border-slate-700 dark:text-rose-300 dark:hover:bg-rose-500/20 dark:hover:border-rose-500/40 transition disabled:opacity-40"
                      title={`Usuń ${pack.fileName}`}
                      aria-label={`Usuń ${pack.fileName}`}
                    >
                      {isDeleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Rozwijany panel z kodem QR */}
                {isQrOpen && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 px-4 py-4 flex flex-col items-center text-center gap-2.5">
                    <div className="bg-white p-3 rounded-xl border border-slate-200 dark:border-transparent shadow-inner">
                      <QRCodeSVG
                        value={qrUrl}
                        size={168}
                        level="M"
                        bgColor="#ffffff"
                        fgColor="#0f172a"
                      />
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Zeskanuj aparatem w telefonie (ta sama sieć Wi-Fi co komputer).
                    </p>
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 break-all max-w-full">
                      {qrUrl}
                    </p>
                    {isLocalhostOnly && (
                      <p className="flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        Wykryto tylko 127.0.0.1 — połącz komputer z Wi-Fi, aby pobrać na telefon.
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
