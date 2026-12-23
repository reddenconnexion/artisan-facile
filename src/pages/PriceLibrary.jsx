import { useState, useEffect, useRef } from 'react';
import { supabase } from '../utils/supabase';
import { fetchAllRows } from '../utils/fetchAllRows';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { useRealtimeSubscription } from '../hooks/useRealtimeSubscription';
import { useUserProfile } from '../hooks/useDataCache';
import RealtimeStatusBadge from '../components/RealtimeStatusBadge';
import MarginCoefficientSetting from '../components/MarginCoefficientSetting';
import { toast } from 'sonner';
import { Plus, Upload, Download, Trash2, Search, FileSpreadsheet, X, Save, Pencil, BookOpen, ChevronDown, Zap, RefreshCw, Clock, Hammer, Globe } from 'lucide-react';
import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/browser';
import { exportToCSV } from '../utils/csvExport';
import { OverflowMenu } from '../components/ui';
import { mapImportedRows, splitUpsert, suggestedSellingPrice, priceLibraryCsvColumns } from '../utils/priceLibraryCsv';
import { buildOuvrageRows, ouvragePrice, ouvragePriceUpdates, parseHourlyRate } from '../utils/ouvrages';
import { OUVRAGES_ELECTRICITE } from '../constants/ouvragesElectricite';
import { filterLibrary, libraryCategories, sortLibrary, LIBRARY_SORTS } from '../utils/priceLibraryFilter';
import { tradeLibraryOptions, tradeLibraryRows } from '../utils/tradeLibraryRows';
import { compareBlocker, BLOCKER_MESSAGES } from '../utils/priceCompare';
import PriceCompareModal from '../components/PriceCompareModal';

const EMPTY_ITEM = {
    description: '',
    price: '',
    buying_price: '',
    supplier: '',
    unit: 'unité',
    category: '',
    barcode: '',
    reference: '',
    labor_hours: ''
};

const formatHours = (h) => `${String(Math.round(Number(h) * 100) / 100).replace('.', ',')} h`;

/** « 0,6 » → 0.6 ; vide → null (article sans temps de pose). */
const parseLaborHours = (raw) => {
    const text = String(raw ?? '').trim().replace(',', '.');
    if (!text) return null;
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 ? n : null;
};

const PriceLibrary = () => {
    const { user } = useAuth();
    const confirm = useConfirm();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [categoryFilter, setCategoryFilter] = useState('');
    const [sort, setSort] = useState('recent');
    const [showTradeModal, setShowTradeModal] = useState(false);
    const [tradeBusy, setTradeBusy] = useState(false);
    // « /app/library?import=1 » ouvre directement l'import (suggestion faite
    // à l'inscription : reprendre ses prix d'un autre logiciel).
    const [showImportModal, setShowImportModal] = useState(
        () => new URLSearchParams(window.location.search).get('import') === '1'
    );
    const [showAddModal, setShowAddModal] = useState(false);
    const [showAdvancedFields, setShowAdvancedFields] = useState(false);
    const fileInputRef = useRef(null);

    // New Item State
    const [newItem, setNewItem] = useState({ ...EMPTY_ITEM });
    const [editingItem, setEditingItem] = useState(null);
    // Vrai dès que le prix de vente a été saisi à la main : le pré-calcul
    // « prix d'achat × coefficient » ne doit alors plus l'écraser.
    const [priceEdited, setPriceEdited] = useState(false);

    // Coefficient de marge par défaut (Profil → Personnalisation du contexte).
    // 0 = non configuré : aucun pré-remplissage du prix de vente.
    const { data: profile } = useUserProfile();
    const [compareItem, setCompareItem] = useState(null);
    // « Chercher moins cher » : visible sur les articles à référence des métiers
    // couverts ; hors formule Pro, le bouton explique comment l'obtenir.
    const canShowCompare = (item) => Boolean(item.reference) && compareBlocker(profile?.plan, profile?.trade, item.reference) !== 'trade';
    const openCompare = (item) => {
        const blocker = compareBlocker(profile?.plan, profile?.trade, item.reference);
        if (blocker) {
            toast.info(BLOCKER_MESSAGES[blocker]);
            return;
        }
        setCompareItem(item);
    };
    const coefficient = parseFloat(profile?.default_margin_coefficient) || 0;
    const hourlyRate = parseHourlyRate(profile?.ai_hourly_rate);
    const rates = { hourlyRate, marginCoef: coefficient };
    const [ouvrageBusy, setOuvrageBusy] = useState(false);

    useEffect(() => {
        if (user) {
            fetchItems();
        }
    }, [user]);

    const { status: realtimeStatus } = useRealtimeSubscription(
        user ? 'price_library_changes' : null,
        { table: 'price_library' },
        () => fetchItems()
    );

    const fetchItems = async () => {
        try {
            setLoading(true);
            const { data, error } = await fetchAllRows((from, to) => supabase
                .from('price_library')
                .select('*')
                .order('created_at', { ascending: false })
                .order('id')
                .range(from, to));

            if (error) throw error;
            setItems(data || []);
        } catch (error) {
            console.error('Error fetching library:', error);
            toast.error('Erreur lors du chargement de la bibliothèque');
        } finally {
            setLoading(false);
        }
    };

    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const fileExt = file.name.split('.').pop().toLowerCase();

        if (fileExt === 'csv') {
            parseCSV(file);
        } else if (['xlsx', 'xls'].includes(fileExt)) {
            parseExcel(file);
        } else {
            toast.error('Format de fichier non supporté. Utilisez CSV ou Excel.');
        }
    };

    const parseCSV = (file) => {
        Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            complete: (results) => {
                processImportedData(results.data);
            },
            error: (error) => {
                toast.error('Erreur lors de la lecture du CSV');
                console.error(error);
            }
        });
    };

    const parseExcel = async (file) => {
        try {
            // readSheet = lignes de la première feuille. L'export par défaut de
            // read-excel-file (v8) renvoie la liste des feuilles [{ sheet, data }] :
            // tout fichier valide passait alors pour « vide ».
            const rows = await readSheet(file);
            if (rows.length < 2) {
                toast.error("Le fichier Excel est vide ou ne contient que des en-têtes.");
                return;
            }
            // Première ligne = en-têtes, lignes suivantes = données
            const headers = rows[0].map(h => String(h ?? ''));
            const jsonData = rows.slice(1).map(row => {
                const obj = {};
                headers.forEach((h, i) => { obj[h] = row[i]; });
                return obj;
            });
            processImportedData(jsonData);
        } catch (error) {
            toast.error("Erreur lors de la lecture du fichier Excel");
            console.error(error);
        }
    };

    const processImportedData = async (data) => {
        const { rows } = mapImportedRows(data, { coefficient });

        if (rows.length === 0) {
            toast.error("Aucune donnée valide trouvée. Vérifiez les colonnes (Description, Prix ou Prix d'achat).");
            return;
        }

        // Réimport = mise à jour : les articles déjà connus (même EAN,
        // référence ou description) sont mis à jour au lieu d'être dupliqués.
        const { toInsert, toUpdate } = splitUpsert(rows, items, user.id);

        try {
            if (toInsert.length > 0) {
                const { error } = await supabase.from('price_library').insert(toInsert);
                if (error) throw error;
            }
            if (toUpdate.length > 0) {
                const { error } = await supabase.from('price_library').upsert(toUpdate);
                if (error) throw error;
            }

            const unchanged = rows.length - toInsert.length - toUpdate.length;
            toast.success(
                `Import terminé : ${toInsert.length} ajouté(s), ${toUpdate.length} mis à jour` +
                (unchanged > 0 ? `, ${unchanged} inchangé(s)` : '')
            );
            setShowImportModal(false);
            fetchItems();
        } catch (error) {
            console.error('Import error:', error);
            toast.error("Erreur lors de l'importation en base de données");
        }
    };

    const handleEdit = (item) => {
        setNewItem({
            description: item.description,
            price: item.price,
            buying_price: item.buying_price > 0 ? item.buying_price : '',
            supplier: item.supplier || '',
            unit: item.unit,
            category: item.category || '',
            type: item.type || 'service',
            barcode: item.barcode || '',
            reference: item.reference || '',
            labor_hours: item.labor_hours ?? ''
        });
        // En modification, le prix de vente existant fait foi : pas de
        // recalcul automatique tant qu'il n'est pas vidé volontairement.
        setPriceEdited(true);
        setEditingItem(item);
        setShowAddModal(true);
    };

    // Prix proposé tant que l'artisan n'a pas saisi le sien : ouvrage (temps de
    // pose × taux horaire + matériel × coefficient) ou fourniture (achat × coefficient).
    const suggestPrice = (item) => {
        const labor = parseLaborHours(item.labor_hours);
        if (labor !== null && hourlyRate) return ouvragePrice(labor, item.buying_price, rates);
        return coefficient > 0 ? suggestedSellingPrice(item.buying_price, coefficient) : null;
    };

    const handleBuyingPriceChange = (value) => {
        setNewItem(prev => {
            const next = { ...prev, buying_price: value };
            if (!priceEdited) {
                const suggested = suggestPrice(next);
                if (suggested !== null || coefficient > 0) next.price = suggested !== null ? suggested : '';
            }
            return next;
        });
    };

    const handleLaborHoursChange = (value) => {
        setNewItem(prev => {
            const next = { ...prev, labor_hours: value };
            if (!priceEdited) {
                const suggested = suggestPrice(next);
                if (suggested !== null) next.price = suggested;
            }
            return next;
        });
    };

    const handleImportOuvrages = async () => {
        if (!hourlyRate) {
            toast.error("Renseignez d'abord votre taux horaire (Profil → Tarifs) : il sert à calculer le prix des ouvrages.");
            return;
        }
        const rows = buildOuvrageRows(OUVRAGES_ELECTRICITE, {
            userId: user.id,
            ...rates,
            existingDescriptions: items.map(i => i.description),
        });
        if (rows.length === 0) {
            toast.info('Tous les ouvrages électricité sont déjà dans votre bibliothèque.');
            return;
        }
        const coefText = coefficient > 0 ? `× ${String(coefficient).replace('.', ',')}` : 'non réglé (matériel au prix d\'achat)';
        const ok = await confirm({
            title: `Ajouter ${rows.length} ouvrages électricité`,
            message: `Chaque ouvrage a un temps de pose (neuf et rénovation). Prix = temps × ${String(hourlyRate).replace('.', ',')} €/h + matériel, coefficient ${coefText}. Les ouvrages déjà présents ne sont pas modifiés. Temps et prix d'achat sont des valeurs de départ, à corriger selon vos chantiers.`,
            confirmLabel: 'Ajouter',
        });
        if (!ok) return;
        setOuvrageBusy(true);
        try {
            const { error } = await supabase.from('price_library').insert(rows);
            if (error) throw error;
            toast.success(`${rows.length} ouvrages ajoutés à votre bibliothèque`);
            fetchItems();
        } catch (error) {
            console.error('Import ouvrages error:', error);
            toast.error("Impossible d'ajouter les ouvrages");
        } finally {
            setOuvrageBusy(false);
        }
    };

    // Base de prix d'un métier ajoutée à une bibliothèque déjà commencée
    // (second corps d'état, chantier tous corps d'état) : seuls les articles
    // absents sont insérés.
    const handleImportTrade = async ({ trade, label }) => {
        const rows = tradeLibraryRows(trade, {
            userId: user.id,
            ...rates,
            existingDescriptions: items.map(i => i.description),
        });
        if (rows.length === 0) {
            toast.info(`Toute la base ${label} est déjà dans votre bibliothèque.`);
            return;
        }
        setTradeBusy(true);
        try {
            const { error } = await supabase.from('price_library').insert(rows);
            if (error) throw error;
            toast.success(`${rows.length} prix ${label} ajoutés à votre bibliothèque`);
            setShowTradeModal(false);
            fetchItems();
        } catch (error) {
            console.error('Import trade library error:', error);
            toast.error("Impossible d'ajouter cette base de prix");
        } finally {
            setTradeBusy(false);
        }
    };

    const handleRecomputeOuvrages = async () => {
        if (!hourlyRate) {
            toast.error('Renseignez d\'abord votre taux horaire (Profil → Tarifs).');
            return;
        }
        const updates = ouvragePriceUpdates(items, rates);
        if (updates.length === 0) {
            toast.info('Les prix des ouvrages sont déjà à jour.');
            return;
        }
        const ok = await confirm({
            title: `Recalculer ${updates.length} prix`,
            message: `Prix = temps de pose × ${String(hourlyRate).replace('.', ',')} €/h + prix d'achat × ${coefficient > 0 ? String(coefficient).replace('.', ',') : '1'}. Les prix saisis à la main sur ces ouvrages seront remplacés.`,
            confirmLabel: 'Recalculer',
        });
        if (!ok) return;
        setOuvrageBusy(true);
        try {
            const { error } = await supabase
                .from('price_library')
                .upsert(updates.map(u => ({ ...u, updated_at: new Date() })));
            if (error) throw error;
            toast.success(`${updates.length} prix mis à jour`);
            fetchItems();
        } catch (error) {
            console.error('Recompute ouvrages error:', error);
            toast.error('Impossible de recalculer les prix');
        } finally {
            setOuvrageBusy(false);
        }
    };

    const handleAddItem = async (e) => {
        e.preventDefault();
        try {
            if (editingItem) {
                const { error } = await supabase
                    .from('price_library')
                    .update({
                        description: newItem.description,
                        price: parseFloat(newItem.price),
                        buying_price: parseFloat(newItem.buying_price) || 0,
                        supplier: newItem.supplier?.trim() || null,
                        unit: newItem.unit,
                        category: newItem.category,
                        type: newItem.type || 'service',
                        barcode: newItem.barcode,
                        reference: newItem.reference,
                        labor_hours: parseLaborHours(newItem.labor_hours)
                    })
                    .eq('id', editingItem.id);

                if (error) throw error;
                toast.success('Article modifié');
            } else {
                const { error } = await supabase
                    .from('price_library')
                    .insert([{
                        user_id: user.id,
                        ...newItem,
                        price: parseFloat(newItem.price),
                        buying_price: parseFloat(newItem.buying_price) || 0,
                        supplier: newItem.supplier?.trim() || null,
                        labor_hours: parseLaborHours(newItem.labor_hours)
                    }]);

                if (error) throw error;
                toast.success('Article ajouté');
            }

            setNewItem({ ...EMPTY_ITEM });
            setEditingItem(null);
            setShowAddModal(false);
            fetchItems();
        } catch (error) {
            console.error(error);
            toast.error(editingItem ? "Erreur lors de la modification" : "Erreur lors de l'ajout");
        }
    };

    const handleDelete = async (id) => {
        const ok = await confirm({ title: 'Supprimer cet article', confirmLabel: 'Supprimer', danger: true });
        if (!ok) return;
        try {
            const { error } = await supabase
                .from('price_library')
                .delete()
                .eq('id', id);

            if (error) throw error;
            toast.success('Article supprimé');
            setItems(items.filter(i => i.id !== id));
        } catch {
            toast.error("Erreur lors de la suppression");
        }
    };

    // Les acomptes enregistrés depuis un devis ne sont pas des articles.
    const libraryItems = items.filter(item => !item.description.toLowerCase().includes('acompte'));
    const categories = libraryCategories(libraryItems);
    // Catégorie vidée ou renommée entre-temps : le filtre ne doit pas masquer toute la liste.
    const activeCategory = categories.some(c => c.name === categoryFilter) ? categoryFilter : '';
    const filteredItems = sortLibrary(
        filterLibrary(libraryItems, { search: searchTerm, category: activeCategory }),
        sort
    );
    const isFiltered = Boolean(searchTerm.trim() || activeCategory);
    const tradeOptions = tradeLibraryOptions();
    const existingKeys = new Set(items.map(i => String(i.description ?? '').trim().toLowerCase()));

    return (
        <div className="max-w-6xl mx-auto">
            <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
                <div>
                    <div>
                        <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                            <BookOpen className="w-8 h-8 text-blue-600" />
                            Bibliothèque de Prix
                            <RealtimeStatusBadge status={realtimeStatus} className="ml-1" />
                        </h1>
                        <p className="text-gray-500 dark:text-gray-400">Enregistrez vos prestations et tarifs pour les réutiliser en un clic dans vos devis</p>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => {
                            setEditingItem(null);
                            setNewItem({ ...EMPTY_ITEM });
                            setPriceEdited(false);
                            setShowAdvancedFields(false);
                            setShowAddModal(true);
                        }}
                        className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                    >
                        <Plus className="w-4 h-4 mr-2" />
                        Nouvel Article
                    </button>
                    <OverflowMenu
                        label="Plus d'options"
                        items={[
                            {
                                label: 'Importer (Excel/CSV)',
                                description: 'Ajouter ou mettre à jour vos tarifs depuis un fichier',
                                icon: Upload,
                                onClick: () => setShowImportModal(true),
                            },
                            {
                                label: 'Ajouter une base de prix métier',
                                description: 'Plomberie, peinture, maçonnerie… les prix de départ d\'un autre corps d\'état',
                                icon: Hammer,
                                onClick: () => setShowTradeModal(true),
                            },
                            {
                                label: 'Ajouter les ouvrages électricité',
                                description: 'Ouvrages avec temps de pose, neuf et rénovation, chiffrés à votre taux horaire',
                                icon: Zap,
                                disabled: ouvrageBusy,
                                onClick: handleImportOuvrages,
                            },
                            {
                                label: 'Recalculer les prix des ouvrages',
                                description: 'Après un changement de taux horaire ou de coefficient',
                                icon: RefreshCw,
                                disabled: ouvrageBusy,
                                onClick: handleRecomputeOuvrages,
                            },
                            {
                                label: 'Exporter (CSV)',
                                description: 'Toute la bibliothèque, pour Excel ou une sauvegarde',
                                icon: Download,
                                onClick: () => {
                                    if (items.length === 0) {
                                        toast.error('La bibliothèque est vide, rien à exporter');
                                        return;
                                    }
                                    exportToCSV(items, priceLibraryCsvColumns, 'bibliotheque_prix');
                                },
                            },
                        ]}
                    />
                </div>
            </div>

            {/* Coefficient de marge : réglé là où il sert (aussi dans Profil). */}
            <MarginCoefficientSetting />

            {/* Recherche, tri, catégories */}
            <div className="mb-6 space-y-3">
                <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                        <input
                            type="text"
                            placeholder="Rechercher un ouvrage, une référence…"
                            aria-label="Rechercher dans la bibliothèque"
                            className="w-full pl-10 pr-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>
                    <select
                        aria-label="Trier la bibliothèque"
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                        className="px-3 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                        {LIBRARY_SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </div>
                {categories.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
                        {[{ name: '', label: 'Tout', count: libraryItems.length }, ...categories.map(c => ({ ...c, label: c.name }))].map(c => {
                            const active = c.name === activeCategory;
                            return (
                                <button
                                    key={c.name || '__all'}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setCategoryFilter(c.name)}
                                    className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-medium border transition-colors ${active
                                        ? 'bg-blue-600 border-blue-600 text-white'
                                        : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-blue-300'}`}
                                >
                                    {c.label}
                                    <span className={`text-xs ${active ? 'text-blue-100' : 'text-gray-400'}`}>{c.count}</span>
                                </button>
                            );
                        })}
                    </div>
                )}
                {!loading && libraryItems.length > 0 && (
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        {isFiltered
                            ? `${filteredItems.length} sur ${libraryItems.length} articles`
                            : `${libraryItems.length} article${libraryItems.length > 1 ? 's' : ''}`}
                        {isFiltered && (
                            <button
                                type="button"
                                onClick={() => { setSearchTerm(''); setCategoryFilter(''); }}
                                className="ml-2 text-blue-600 hover:underline"
                            >
                                Tout afficher
                            </button>
                        )}
                    </p>
                )}
            </div>

            {/* List */}
            <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
                {/* Téléphone : une carte par article. Le tableau n'y montrait que
                    la description et la catégorie, les prix étaient hors écran. */}
                <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-800">
                    {loading ? (
                        <p className="px-4 py-8 text-center text-gray-500 dark:text-gray-400">Chargement...</p>
                    ) : filteredItems.length === 0 ? (
                        <div className="px-4 py-12 text-center">
                            <p className="text-3xl mb-3">⚡</p>
                            <p className="font-semibold text-gray-900 dark:text-white mb-1">
                                {isFiltered ? 'Aucun résultat' : 'Votre bibliothèque est vide'}
                            </p>
                            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4 max-w-xs mx-auto">
                                {isFiltered
                                    ? 'Aucune prestation ne correspond à votre recherche.'
                                    : 'Ajoutez vos prestations habituelles (déplacement, pose, fournitures…) pour les insérer en un clic dans n\'importe quel devis.'}
                            </p>
                            {!isFiltered && (
                                <button
                                    onClick={() => { setEditingItem(null); setNewItem({ ...EMPTY_ITEM }); setPriceEdited(false); setShowAddModal(true); }}
                                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors"
                                >
                                    <Plus className="w-4 h-4" />
                                    Ajouter ma première prestation
                                </button>
                            )}
                        </div>
                    ) : (
                        filteredItems.map((item) => (
                            <div key={item.id} className="px-4 py-3">
                                <div className="flex items-start justify-between gap-3">
                                    <p className="min-w-0 font-medium text-gray-900 dark:text-white leading-snug">{item.description}</p>
                                    <p className="shrink-0 text-right font-semibold text-gray-900 dark:text-white whitespace-nowrap">
                                        {item.price.toFixed(2)} €
                                        <span className="text-gray-400 text-xs font-normal"> / {item.unit}</span>
                                    </p>
                                </div>
                                <div className="mt-1 flex items-center justify-between gap-2">
                                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                                        {item.category && (
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-full font-medium bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300">
                                                {item.category}
                                            </span>
                                        )}
                                        {item.buying_price > 0 && (
                                            <span>
                                                Achat {item.buying_price.toFixed(2)} €
                                                {item.price > 0 && (
                                                    <span className="text-emerald-600 dark:text-emerald-400"> · marge {Math.round(((item.price - item.buying_price) / item.price) * 100)} %</span>
                                                )}
                                            </span>
                                        )}
                                        {item.labor_hours != null && (
                                            <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />Pose {formatHours(item.labor_hours)}</span>
                                        )}
                                        {item.supplier && <span>{item.supplier}</span>}
                                        {item.reference && <span className="text-blue-600 font-mono">Réf: {item.reference}</span>}
                                        {item.web_check?.best_price != null && (
                                            <span className="text-emerald-600 dark:text-emerald-400">Web {item.web_check.best_price.toFixed(2)} €</span>
                                        )}
                                    </div>
                                    <div className="shrink-0 flex items-center -mr-2">
                                        {canShowCompare(item) && (
                                            <button
                                                onClick={() => openCompare(item)}
                                                aria-label={`Chercher moins cher : ${item.description}`}
                                                title="Chercher moins cher sur le web"
                                                className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 active:bg-emerald-50 dark:active:bg-emerald-900/20 active:text-emerald-600"
                                            >
                                                <Globe className="w-[18px] h-[18px]" />
                                            </button>
                                        )}
                                        <button
                                            onClick={() => handleEdit(item)}
                                            aria-label={`Modifier ${item.description}`}
                                            className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 active:bg-blue-50 dark:active:bg-blue-900/20 active:text-blue-600"
                                        >
                                            <Pencil className="w-[18px] h-[18px]" />
                                        </button>
                                        <button
                                            onClick={() => handleDelete(item.id)}
                                            aria-label={`Supprimer ${item.description}`}
                                            className="w-11 h-11 flex items-center justify-center rounded-full text-gray-400 active:bg-red-50 dark:active:bg-red-900/20 active:text-red-600"
                                        >
                                            <Trash2 className="w-[18px] h-[18px]" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>
                <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left">
                        <thead className="bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-800">
                            <tr>
                                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Description</th>
                                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Catégorie</th>
                                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase text-right">Prix d'achat</th>
                                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase text-right">Prix Unitaire</th>
                                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {loading ? (
                                <tr>
                                    <td colSpan="5" className="px-6 py-8 text-center text-gray-500 dark:text-gray-400">Chargement...</td>
                                </tr>
                            ) : filteredItems.length === 0 ? (
                                <tr>
                                    <td colSpan="5" className="px-6 py-16 text-center">
                                        <p className="text-3xl mb-3">⚡</p>
                                        <p className="font-semibold text-gray-900 dark:text-white mb-1">
                                            {isFiltered ? 'Aucun résultat' : 'Votre bibliothèque est vide'}
                                        </p>
                                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4 max-w-xs mx-auto">
                                            {isFiltered
                                                ? 'Aucune prestation ne correspond à votre recherche.'
                                                : 'Ajoutez vos prestations habituelles (déplacement, pose, fournitures…) pour les insérer en un clic dans n\'importe quel devis.'}
                                        </p>
                                        {!isFiltered && (
                                            <button
                                                onClick={() => { setEditingItem(null); setNewItem({ ...EMPTY_ITEM }); setPriceEdited(false); setShowAddModal(true); }}
                                                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors"
                                            >
                                                <Plus className="w-4 h-4" />
                                                Ajouter ma première prestation
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ) : (
                                filteredItems.map((item) => (
                                    <tr key={item.id} className="hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                                        <td className="px-6 py-4 text-gray-900 dark:text-white font-medium">
                                            {item.description}
                                            <div className="flex flex-col gap-0.5 mt-1">
                                                {item.labor_hours != null && (
                                                    <span className="inline-flex items-center gap-1 text-xs font-normal text-gray-500 dark:text-gray-400"><Clock className="w-3 h-3" />Temps de pose : {formatHours(item.labor_hours)}</span>
                                                )}
                                                {item.supplier && <span className="text-xs text-gray-500 dark:text-gray-400">Fournisseur : {item.supplier}</span>}
                                                {item.reference && <span className="text-xs text-blue-600 font-mono">Réf: {item.reference}</span>}
                                                {item.barcode && <span className="text-xs text-gray-400 font-mono">EAN: {item.barcode}</span>}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-gray-500 dark:text-gray-400">
                                            {item.category && (
                                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 dark:bg-blue-900/30 text-blue-800">
                                                    {item.category}
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-6 py-4 text-right text-gray-500 dark:text-gray-400">
                                            {item.buying_price > 0 ? (
                                                <div>
                                                    <span>{item.buying_price.toFixed(2)} €</span>
                                                    {item.web_check?.best_price != null && (
                                                        <div className="text-xs text-emerald-600 dark:text-emerald-400">web {item.web_check.best_price.toFixed(2)} €</div>
                                                    )}
                                                    {item.price > 0 && (
                                                        <div className="text-xs text-emerald-600 dark:text-emerald-400">
                                                            marge {Math.round(((item.price - item.buying_price) / item.price) * 100)} %
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <span className="text-gray-300 dark:text-gray-600">—</span>
                                            )}
                                        </td>
                                        <td className="px-6 py-4 text-right text-gray-900 dark:text-white font-medium">
                                            {item.price.toFixed(2)} € <span className="text-gray-400 text-sm font-normal">/ {item.unit}</span>
                                        </td>
                                        <td className="px-6 py-4 text-right whitespace-nowrap">
                                            {canShowCompare(item) && (
                                                <button
                                                    onClick={() => openCompare(item)}
                                                    aria-label={`Chercher moins cher : ${item.description}`}
                                                    title="Chercher moins cher sur le web"
                                                    className="text-gray-400 hover:text-emerald-600 p-1 rounded hover:bg-emerald-50 dark:hover:bg-emerald-900/20 mr-2"
                                                >
                                                    <Globe className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button
                                                onClick={() => handleEdit(item)}
                                                className="text-gray-400 hover:text-blue-600 p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/20 mr-2"
                                            >
                                                <Pencil className="w-4 h-4" />
                                            </button>
                                            <button
                                                onClick={() => handleDelete(item.id)}
                                                className="text-gray-400 hover:text-red-600 p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {compareItem && (
                <PriceCompareModal
                    item={compareItem}
                    coefficient={profile?.default_margin_coefficient}
                    onClose={() => setCompareItem(null)}
                    onUpdated={fetchItems}
                />
            )}

            {/* Import Modal */}
            {showImportModal && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Importer une liste de prix</h3>
                            <button onClick={() => setShowImportModal(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="space-y-4">
                            <div className="p-4 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 rounded-lg text-sm">
                                <p className="font-semibold mb-1">Format attendu (Excel ou CSV) :</p>
                                <ul className="list-disc list-inside space-y-1">
                                    <li>Colonnes : <strong>Description</strong>, <strong>Prix</strong> et/ou <strong>Prix d'achat</strong></li>
                                    <li>Optionnel : Unité, Catégorie, Type, Référence, EAN</li>
                                    <li>Les articles déjà connus (même référence, EAN ou description) sont <strong>mis à jour</strong>, pas dupliqués</li>
                                </ul>
                                <p className="mt-2 text-xs">
                                    Astuce : exportez d'abord votre bibliothèque, complétez la colonne « Prix d'achat » depuis vos factures fournisseur, puis réimportez le fichier.
                                </p>
                            </div>
                            <div className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center hover:border-blue-500 transition-colors cursor-pointer dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                onClick={() => fileInputRef.current?.click()}>
                                <FileSpreadsheet className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                                <p className="text-gray-600 dark:text-gray-400 font-medium">Cliquez pour sélectionner un fichier</p>
                                <p className="text-xs text-gray-400 mt-1">.csv, .xlsx, .xls</p>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    className="hidden"
                                    accept=".csv, .xlsx, .xls"
                                    onChange={handleFileUpload}
                                />
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Base de prix d'un métier */}
            {showTradeModal && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto">
                        <div className="flex justify-between items-center mb-2">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Ajouter une base de prix métier</h3>
                            <button onClick={() => setShowTradeModal(false)} aria-label="Fermer" className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                            Des prix de départ à corriger selon vos fournisseurs. Vos articles existants ne sont pas modifiés : seuls les articles absents sont ajoutés.
                            {' '}
                            {hourlyRate
                                ? `Les prestations avec un temps de pose sont chiffrées à votre taux de ${String(hourlyRate).replace('.', ',')} €/h.`
                                : 'Renseignez votre taux horaire (Profil → Tarifs) pour chiffrer les prestations à votre taux.'}
                        </p>
                        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                            {tradeOptions.map(option => {
                                const missing = tradeLibraryRows(option.trade, { existingDescriptions: [...existingKeys] }).length;
                                return (
                                    <li key={option.trade} className="flex items-center justify-between gap-3 py-2.5">
                                        <div className="min-w-0">
                                            <p className="font-medium text-gray-900 dark:text-white">{option.label}</p>
                                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                                {missing === 0
                                                    ? 'Déjà dans votre bibliothèque'
                                                    : missing === option.count
                                                        ? `${option.count} prix`
                                                        : `${missing} prix à ajouter sur ${option.count}`}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={tradeBusy || missing === 0}
                                            onClick={() => handleImportTrade(option)}
                                            className="shrink-0 px-3 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:bg-gray-200 disabled:text-gray-400 dark:disabled:bg-gray-800 dark:disabled:text-gray-600"
                                        >
                                            Ajouter
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                </div>
            )}

            {/* Add Item Modal */}
            {showAddModal && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full p-6">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                                {editingItem ? "Modifier l'article" : "Nouvel Article"}
                            </h3>
                            <button
                                onClick={() => {
                                    setShowAddModal(false);
                                    setEditingItem(null);
                                    setNewItem({ ...EMPTY_ITEM });
                                }}
                                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <form onSubmit={handleAddItem} className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                                <input
                                    type="text"
                                    required
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newItem.description}
                                    onChange={e => setNewItem({ ...newItem, description: e.target.value })}
                                />
                            </div>
                            <div className="grid grid-cols-3 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Prix d'achat HT</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newItem.buying_price}
                                        onChange={e => handleBuyingPriceChange(e.target.value)}
                                        placeholder="0,00"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Prix de vente HT</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        required
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newItem.price}
                                        onChange={e => {
                                            setPriceEdited(true);
                                            setNewItem({ ...newItem, price: e.target.value });
                                        }}
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Unité</label>
                                    <input
                                        type="text"
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newItem.unit}
                                        onChange={e => setNewItem({ ...newItem, unit: e.target.value })}
                                    />
                                </div>
                            </div>
                            {(() => {
                                const bp = parseFloat(newItem.buying_price);
                                const p = parseFloat(newItem.price);
                                if (!(bp > 0) || !(p > 0)) return null;
                                const margin = Math.round(((p - bp) / p) * 100);
                                return (
                                    <p className={`text-xs -mt-2 ${margin < 0 ? 'text-red-600' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                        Marge : {margin} %{coefficient > 0 && !priceEdited ? ` · pré-rempli (achat ×${coefficient})` : ''}
                                    </p>
                                );
                            })()}
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Temps de pose (heures, pour 1 {newItem.unit || 'unité'})</label>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newItem.labor_hours}
                                    onChange={e => handleLaborHoursChange(e.target.value)}
                                    placeholder="Ex : 0,6 — vide pour une fourniture seule"
                                />
                                {parseLaborHours(newItem.labor_hours) !== null && (
                                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                        {hourlyRate
                                            ? `Prix ouvrage = ${String(newItem.labor_hours).replace('.', ',')} h × ${String(hourlyRate).replace('.', ',')} €/h + matériel${coefficient > 0 ? ` × ${String(coefficient).replace('.', ',')}` : ''} = ${ouvragePrice(parseLaborHours(newItem.labor_hours), newItem.buying_price, rates)?.toFixed(2)} €`
                                            : 'Renseignez votre taux horaire (Profil → Tarifs) pour calculer le prix automatiquement.'}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Fournisseur</label>
                                <input
                                    type="text"
                                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                    value={newItem.supplier || ''}
                                    onChange={e => setNewItem({ ...newItem, supplier: e.target.value })}
                                    placeholder="Ex: Rexel, Point P…"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Catégorie</label>
                                    <input
                                        type="text"
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newItem.category}
                                        onChange={e => setNewItem({ ...newItem, category: e.target.value })}
                                        placeholder="Ex: Plomberie"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type</label>
                                    <select
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                        value={newItem.type || 'service'}
                                        onChange={e => setNewItem({ ...newItem, type: e.target.value })}
                                    >
                                        <option value="service">Main d'oeuvre</option>
                                        <option value="material">Matériel</option>
                                    </select>
                                </div>
                            </div>
                            <div className="border-t border-gray-100 dark:border-gray-800 pt-3">
                                <button
                                    type="button"
                                    onClick={() => setShowAdvancedFields(v => !v)}
                                    className="flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                                >
                                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvancedFields ? 'rotate-180' : ''}`} />
                                    Options avancées (référence fabricant, code-barres)
                                </button>
                                {showAdvancedFields && (
                                    <div className="grid grid-cols-2 gap-4 mt-3">
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Référence Fabricant</label>
                                            <input
                                                type="text"
                                                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                                value={newItem.reference || ''}
                                                onChange={e => setNewItem({ ...newItem, reference: e.target.value })}
                                                placeholder="Ex: REF-123"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Code-barres (EAN)</label>
                                            <input
                                                type="text"
                                                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                                                value={newItem.barcode || ''}
                                                onChange={e => setNewItem({ ...newItem, barcode: e.target.value })}
                                                placeholder="Scan..."
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>
                            <button
                                type="submit"
                                className="w-full flex items-center justify-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                            >
                                <Save className="w-4 h-4 mr-2" />
                                Enregistrer
                            </button>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PriceLibrary;
