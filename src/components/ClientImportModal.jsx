import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    X, Upload, FileSpreadsheet, Smartphone, Table2, AlertTriangle, Info, Search,
    ChevronDown, Download, Loader2, RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useModalA11y } from '../hooks/useModalA11y';
import { useProgressiveList } from '../hooks/useProgressiveList';
import { toastError } from '../utils/supabaseErrorHandler';
import { exportToCSV } from '../utils/csvExport';
import { normalizeSearch } from '../utils/format';
import {
    IMPORT_FIELDS, MAX_IMPORT_ROWS, TEMPLATE_COLUMNS, TEMPLATE_ROWS,
    csvToGrid, decodeText, detectDuplicates, gridToTable, parseVCards, tableToClients, toClientRow,
} from '../utils/clientImport';

/**
 * « Importer des clients » : l'artisan qui arrive d'un autre logiciel, d'un
 * tableau Excel ou de son seul téléphone reprend son fichier clients en une
 * fois, au lieu de le ressaisir fiche par fiche.
 *
 * Rien n'est écrit avant l'aperçu : on y voit chaque client tel qu'il sera
 * créé, les colonnes du fichier peuvent être réaffectées, et les clients déjà
 * enregistrés sont décochés d'office (réimporter le même fichier ne crée pas
 * de doublons).
 */

const MAX_FILE_BYTES = 30 * 1024 * 1024; // un carnet de contacts avec photos pèse lourd
const BATCH_SIZE = 100;
const ACCEPT = [
    '.csv', '.tsv', '.txt', '.xlsx', '.vcf',
    'text/csv', 'text/vcard', 'text/x-vcard',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
].join(',');

const SOURCES = [
    {
        Icon: FileSpreadsheet,
        title: 'Un autre logiciel de devis ou de factures',
        hint: 'Dans ce logiciel : liste des clients → Exporter (CSV ou Excel).',
    },
    {
        Icon: Table2,
        title: 'Un tableau Excel',
        hint: 'Une ligne par client, les titres des colonnes sur la première ligne.',
    },
    {
        Icon: Smartphone,
        title: 'Les contacts de votre téléphone',
        hint: 'Application Contacts → Exporter ou Partager → fichier .vcf.',
    },
];

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

// Erreur dont le message s'adresse à l'artisan (affiché tel quel).
const userError = (message) => Object.assign(new Error(message), { forUser: true });

/** Lit le fichier choisi : { kind: 'table', grid } ou { kind: 'vcard', ...fiches }. */
const readFile = async (file) => {
    const extension = file.name.split('.').pop().toLowerCase();
    if (file.size > MAX_FILE_BYTES) throw userError('Ce fichier est trop volumineux (30 Mo maximum).');
    if (extension === 'xls') {
        throw userError("Ancien format Excel (.xls) : ouvrez le fichier dans Excel et enregistrez-le en .xlsx ou en CSV.");
    }
    if (extension === 'xlsx') {
        const { readSheet } = await import('read-excel-file/browser');
        return { kind: 'table', grid: await readSheet(file) };
    }
    const text = decodeText(await file.arrayBuffer());
    if (extension === 'vcf' || /^\s*BEGIN:VCARD/i.test(text.slice(0, 200))) {
        return { kind: 'vcard', ...parseVCards(text) };
    }
    return { kind: 'table', grid: csvToGrid(text) };
};

const ClientImportModal = ({ existingClients = [], onClose, onImported }) => {
    const { user } = useAuth();
    const [source, setSource] = useState(null); // { kind, fileName, grid | clients… }
    const [reading, setReading] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [hasHeader, setHasHeader] = useState(undefined); // undefined = détecté
    const [mapping, setMapping] = useState(null); // null = correspondance devinée
    const [showColumns, setShowColumns] = useState(false);
    const [overrides, setOverrides] = useState({}); // index → coché, quand l'utilisateur a tranché
    const [search, setSearch] = useState('');
    const [progress, setProgress] = useState(null); // { done, total } pendant l'écriture
    const fileInputRef = useRef(null);

    const importing = progress !== null;
    const containerRef = useModalA11y(true, importing ? undefined : onClose);

    const table = useMemo(
        () => (source?.kind === 'table' ? gridToTable(source.grid, { hasHeader }) : null),
        [source, hasHeader]
    );
    const activeMapping = useMemo(() => mapping || table?.mapping || [], [mapping, table]);

    const parsed = useMemo(() => {
        if (!source) return null;
        if (source.kind === 'vcard') return source;
        return { ...tableToClients({ rows: table.rows, mapping: activeMapping }), truncated: table.truncated };
    }, [source, table, activeMapping]);

    const entries = useMemo(
        () => (parsed ? detectDuplicates(parsed.clients, existingClients) : []),
        [parsed, existingClients]
    );
    const isChecked = (index) => overrides[index] ?? !entries[index].duplicate;
    const selectedCount = entries.filter((_, index) => isChecked(index)).length;
    const knownCount = entries.filter((entry) => entry.duplicate?.source === 'existing').length;
    const repeatedCount = entries.filter((entry) => entry.duplicate?.source === 'file').length;
    const isContacts = source?.kind === 'vcard';

    const filtered = useMemo(() => {
        const term = normalizeSearch(search.trim());
        const indexed = entries.map((entry, index) => ({ ...entry, index }));
        if (!term) return indexed;
        return indexed.filter(({ client }) =>
            [client.name, client.email, client.phone, client.city].some((value) => normalizeSearch(value).includes(term))
        );
    }, [entries, search]);
    const { visibleItems, hasMore, hiddenCount, loadMore } = useProgressiveList(filtered, { pageSize: 100 });

    const reset = () => {
        setSource(null);
        setHasHeader(undefined);
        setMapping(null);
        setShowColumns(false);
        setOverrides({});
        setSearch('');
    };

    const handleFile = async (file) => {
        if (!file) return;
        setReading(true);
        try {
            const result = await readFile(file);
            reset();
            setSource({ ...result, fileName: file.name });
            if (result.kind === 'table') {
                // Colonnes à vérifier d'emblée quand le nom n'a pas été trouvé.
                const guessed = gridToTable(result.grid);
                setShowColumns(guessed.headerless || tableToClients(guessed).clients.length === 0);
            }
        } catch (error) {
            console.error('Client import: unreadable file', error);
            toast.error(error?.forUser
                ? error.message
                : "Ce fichier n'a pas pu être lu. Essayez un export CSV, Excel (.xlsx) ou vCard (.vcf).");
        } finally {
            setReading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const changeMapping = (column, field) => {
        setMapping(activeMapping.map((current, i) => (i === column ? field : current)));
        setOverrides({});
    };

    const changeHasHeader = (value) => {
        setHasHeader(value);
        setMapping(null);
        setOverrides({});
    };

    const setAll = (checked) => {
        // Avec une recherche en cours, seuls les clients affichés sont concernés.
        setOverrides((prev) => ({ ...prev, ...Object.fromEntries(filtered.map(({ index }) => [index, checked])) }));
    };

    const handleImport = async () => {
        const chosen = entries.filter((_, index) => isChecked(index)).map((entry) => entry.client);
        if (!chosen.length || importing) return;

        const stamp = Date.now();
        const rows = chosen.map((client, i) => toClientRow(client, user.id, stamp + i * 10));
        let done = 0;
        setProgress({ done, total: rows.length });
        try {
            for (let start = 0; start < rows.length; start += BATCH_SIZE) {
                const { error } = await supabase.from('clients').insert(rows.slice(start, start + BATCH_SIZE));
                if (error) throw error;
                done = Math.min(rows.length, start + BATCH_SIZE);
                setProgress({ done, total: rows.length });
            }
            toast.success(plural(done, 'client importé', 'clients importés'));
            onImported?.(done);
            onClose();
        } catch (error) {
            console.error('Client import: insert failed', error);
            // Les lots déjà écrits restent : la liste se recharge, et l'aperçu
            // les marque « déjà client » — relancer ne crée pas de doublons.
            toastError(error, done > 0
                ? `Import interrompu : ${done} clients sur ${rows.length} ont été enregistrés. Vous pouvez relancer pour le reste.`
                : "L'import a échoué. Aucun client n'a été enregistré.");
            if (done > 0) onImported?.(done);
            setOverrides({});
            setProgress(null);
        }
    };

    const unmappedName = table && !activeMapping.some((field) => ['name', 'last_name', 'company'].includes(field));

    return createPortal(
        <div
            className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-[60] sm:p-4"
            onClick={importing ? undefined : onClose}
        >
            <div
                ref={containerRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="client-import-title"
                className="bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-xl max-w-2xl w-full max-h-[92vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                {/* En-tête */}
                <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h3 id="client-import-title" className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                            <Upload className="w-5 h-5 text-blue-600 shrink-0" />
                            Importer des clients
                        </h3>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                            {source
                                ? source.fileName
                                : 'Reprenez votre fichier clients en une fois, sans rien ressaisir.'}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={importing}
                        className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 disabled:opacity-40"
                        aria-label="Fermer"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Corps */}
                <div className="px-5 py-4 overflow-y-auto flex-1 space-y-4">
                    {!source ? (
                        <>
                            <ul className="space-y-2">
                                {SOURCES.map(({ Icon, title, hint }) => (
                                    <li key={title} className="flex items-start gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60">
                                        <Icon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-sm font-medium text-gray-900 dark:text-white">{title}</p>
                                            <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>
                                        </div>
                                    </li>
                                ))}
                            </ul>

                            <label
                                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                                onDragLeave={() => setDragging(false)}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    setDragging(false);
                                    handleFile(e.dataTransfer.files?.[0]);
                                }}
                                className={`flex flex-col items-center justify-center gap-2 px-4 py-8 rounded-2xl border-2 border-dashed cursor-pointer transition-colors ${
                                    dragging
                                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                                        : 'border-gray-300 dark:border-gray-700 hover:border-blue-400 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                                }`}
                            >
                                {reading
                                    ? <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
                                    : <Upload className="w-7 h-7 text-blue-600" />}
                                <span className="text-sm font-semibold text-gray-900 dark:text-white">
                                    {reading ? 'Lecture du fichier…' : 'Choisir un fichier'}
                                </span>
                                <span className="text-xs text-gray-500 dark:text-gray-400 text-center">
                                    CSV, Excel (.xlsx) ou contacts (.vcf)
                                    <span className="hidden sm:inline"> — ou déposez-le ici</span>
                                </span>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept={ACCEPT}
                                    className="sr-only"
                                    disabled={reading}
                                    onChange={(e) => handleFile(e.target.files?.[0])}
                                />
                            </label>

                            <div className="flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400">
                                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                                <p>
                                    Rien n'est enregistré avant que vous ayez vérifié l'aperçu. Pas de fichier sous la main ?{' '}
                                    <button
                                        type="button"
                                        onClick={() => exportToCSV(TEMPLATE_ROWS, TEMPLATE_COLUMNS, 'modele_clients')}
                                        className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400"
                                    >
                                        <Download className="w-3.5 h-3.5" />
                                        Télécharger un modèle à remplir
                                    </button>
                                </p>
                            </div>
                        </>
                    ) : (
                        <>
                            {/* Bilan de lecture */}
                            <div className="flex items-start justify-between gap-3">
                                <div className="text-sm text-gray-700 dark:text-gray-300">
                                    <p className="font-semibold text-gray-900 dark:text-white">
                                        {entries.length === 0
                                            ? 'Aucun client trouvé dans ce fichier'
                                            : isContacts
                                                ? plural(entries.length, 'contact trouvé', 'contacts trouvés')
                                                : plural(entries.length, 'client trouvé', 'clients trouvés')}
                                    </p>
                                    {knownCount > 0 && (
                                        <p className="text-xs text-gray-500 dark:text-gray-400">
                                            {plural(knownCount, 'déjà dans vos clients, décoché', 'déjà dans vos clients, décochés')}.
                                        </p>
                                    )}
                                    {repeatedCount > 0 && (
                                        <p className="text-xs text-gray-500 dark:text-gray-400">
                                            {plural(repeatedCount, 'en double dans le fichier, décoché', 'en double dans le fichier, décochés')}.
                                        </p>
                                    )}
                                    {parsed.skipped > 0 && (
                                        <p className="text-xs text-gray-500 dark:text-gray-400">
                                            {isContacts
                                                ? plural(parsed.skipped, 'contact sans nom ignoré', 'contacts sans nom ignorés')
                                                : plural(parsed.skipped, 'ligne sans nom ignorée', 'lignes sans nom ignorées')}.
                                        </p>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={reset}
                                    disabled={importing}
                                    className="shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400 disabled:opacity-40"
                                >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    Autre fichier
                                </button>
                            </div>

                            {parsed.truncated && (
                                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 text-sm text-amber-800 dark:text-amber-300">
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                    <span>
                                        Fichier très long : seules les {MAX_IMPORT_ROWS} premières lignes sont reprises.
                                        Importez la suite dans un second fichier.
                                    </span>
                                </div>
                            )}

                            {isContacts && entries.length > 0 && (
                                <div className="flex items-start gap-2 p-3 rounded-xl bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-300">
                                    <Info className="w-4 h-4 shrink-0 mt-0.5" />
                                    <span>
                                        Un carnet de contacts mélange clients, famille et fournisseurs : décochez ceux qui
                                        ne sont pas des clients.
                                    </span>
                                </div>
                            )}

                            {/* Correspondance des colonnes (tableaux) */}
                            {table && (
                                <div className="rounded-xl border border-gray-200 dark:border-gray-700">
                                    <button
                                        type="button"
                                        onClick={() => setShowColumns((open) => !open)}
                                        aria-expanded={showColumns}
                                        className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left"
                                    >
                                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                                            <Table2 className="w-4 h-4 text-gray-400" />
                                            Colonnes du fichier
                                            <span className="font-normal text-gray-400">
                                                · {activeMapping.filter(Boolean).length} sur {table.headers.length} reprises
                                            </span>
                                        </span>
                                        <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showColumns ? 'rotate-180' : ''}`} />
                                    </button>

                                    {showColumns && (
                                        <div className="px-3 pb-3 space-y-3 border-t border-gray-100 dark:border-gray-800 pt-3">
                                            {unmappedName && (
                                                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 text-sm text-amber-800 dark:text-amber-300">
                                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                                    <span>Indiquez quelle colonne contient le <strong>nom</strong> du client.</span>
                                                </div>
                                            )}
                                            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                                                <input
                                                    type="checkbox"
                                                    checked={!table.headerless}
                                                    onChange={(e) => changeHasHeader(e.target.checked)}
                                                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                                />
                                                La première ligne contient les titres des colonnes
                                            </label>
                                            <ul className="space-y-2">
                                                {table.headers.map((header, column) => {
                                                    const sample = table.rows.map((row) => row[column]).find((value) => value !== '') || '';
                                                    return (
                                                        <li key={column} className="flex items-center gap-3">
                                                            <div className="flex-1 min-w-0">
                                                                <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{header}</p>
                                                                <p className="text-xs text-gray-400 dark:text-gray-500 truncate">
                                                                    {sample ? `ex. ${sample}` : 'colonne vide'}
                                                                </p>
                                                            </div>
                                                            <select
                                                                value={activeMapping[column] || ''}
                                                                onChange={(e) => changeMapping(column, e.target.value)}
                                                                aria-label={`Colonne « ${header} »`}
                                                                className={`w-40 sm:w-48 shrink-0 px-2 py-1.5 text-sm rounded-lg border bg-white dark:bg-gray-800 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
                                                                    activeMapping[column]
                                                                        ? 'border-blue-300 dark:border-blue-700 text-gray-900'
                                                                        : 'border-gray-200 dark:border-gray-700 text-gray-400'
                                                                }`}
                                                            >
                                                                <option value="">Ne pas reprendre</option>
                                                                {IMPORT_FIELDS.map((field) => (
                                                                    <option key={field.id} value={field.id}>{field.label}</option>
                                                                ))}
                                                            </select>
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Aperçu */}
                            {entries.length > 0 && (
                                <div>
                                    <div className="flex items-center justify-between gap-3 mb-2">
                                        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                                            Aperçu
                                        </h4>
                                        <div className="flex items-center gap-3 text-xs font-medium">
                                            <button type="button" onClick={() => setAll(true)} className="text-blue-600 hover:text-blue-800 dark:text-blue-400">
                                                Tout cocher
                                            </button>
                                            <button type="button" onClick={() => setAll(false)} className="text-blue-600 hover:text-blue-800 dark:text-blue-400">
                                                Tout décocher
                                            </button>
                                        </div>
                                    </div>

                                    {entries.length > 8 && (
                                        <div className="relative mb-2">
                                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                                            <input
                                                type="search"
                                                value={search}
                                                onChange={(e) => setSearch(e.target.value)}
                                                placeholder="Chercher dans le fichier…"
                                                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                            />
                                        </div>
                                    )}

                                    <ul className="rounded-xl border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-800 overflow-hidden">
                                        {visibleItems.map(({ client, duplicate, index }) => {
                                            const checked = isChecked(index);
                                            const details = [
                                                client.phone,
                                                client.email,
                                                [client.postal_code, client.city].filter(Boolean).join(' ') || client.address,
                                            ].filter(Boolean);
                                            return (
                                                <li key={index}>
                                                    <label className={`flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/60 ${checked ? '' : 'opacity-60'}`}>
                                                        <input
                                                            type="checkbox"
                                                            checked={checked}
                                                            onChange={(e) => setOverrides((prev) => ({ ...prev, [index]: e.target.checked }))}
                                                            className="mt-0.5 w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                                        />
                                                        <span className="flex-1 min-w-0">
                                                            <span className="flex items-center gap-2 flex-wrap">
                                                                <span className="text-sm font-medium text-gray-900 dark:text-white">{client.name}</span>
                                                                {client.type === 'professional' && (
                                                                    <span className="text-[10px] uppercase tracking-wide font-semibold text-indigo-600 dark:text-indigo-400">Pro</span>
                                                                )}
                                                                {duplicate && (
                                                                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/30 px-1.5 py-0.5 rounded-full">
                                                                        {duplicate.source === 'existing'
                                                                            ? `Déjà client${duplicate.name !== client.name ? ` : ${duplicate.name}` : ''}`
                                                                            : 'En double dans le fichier'}
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <span className="block text-xs text-gray-500 dark:text-gray-400 truncate">
                                                                {details.length ? details.join(' · ') : 'Aucune coordonnée'}
                                                            </span>
                                                        </span>
                                                    </label>
                                                </li>
                                            );
                                        })}
                                        {filtered.length === 0 && (
                                            <li className="px-3 py-4 text-sm text-gray-500 dark:text-gray-400 text-center">
                                                Aucun résultat pour « {search} ».
                                            </li>
                                        )}
                                    </ul>
                                    {hasMore && (
                                        <button
                                            type="button"
                                            onClick={loadMore}
                                            className="mt-2 w-full py-2 text-sm font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400"
                                        >
                                            Voir {Math.min(100, hiddenCount)} de plus
                                        </button>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* Pied */}
                <div className="px-5 py-4 border-t border-gray-100 dark:border-gray-800 flex gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={importing}
                        className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-40"
                    >
                        Annuler
                    </button>
                    {source && (
                        <button
                            type="button"
                            onClick={handleImport}
                            disabled={selectedCount === 0 || importing}
                            className="flex-1 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                        >
                            {importing && <Loader2 className="w-4 h-4 animate-spin" />}
                            {importing
                                ? `Import… ${progress.done} / ${progress.total}`
                                : selectedCount > 0
                                    ? `Importer ${plural(selectedCount, 'client', 'clients')}`
                                    : 'Importer'}
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default ClientImportModal;
