import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useUserProfile, useQuotes, useInvalidateCache, useProcurementCostByQuote } from '../hooks/useDataCache';
import { paidQuoteIdSet, isCountedPaidDoc, splitServiceMaterial, periodNetIncome, paidDate, monthlyNetIncomeSeries } from '../utils/chantierMargin';
import { computeMicroContributions, URSSAF_RATES } from '../utils/taxUtils';
import { useTestMode } from '../context/TestModeContext';
import { toast } from 'sonner';
import { Calculator, TrendingUp, Calendar, AlertCircle, CheckCircle, Info, Euro, FileText, Settings, ChevronDown, ChevronUp, BookOpen, Download, Search, Copy, ExternalLink, List, X, Sparkles, Wallet, Loader2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import CopilotChat from '../components/CopilotChat';
import AccountingAdvisor from '../components/AccountingAdvisor';
import NetIncomeChart from '../components/NetIncomeChart';
import RevenueCarryoverField from '../components/RevenueCarryoverField';
import { carryoverForYear, splitCarryover } from '../utils/revenueCarryover';
import { DismissibleHelp, EmptyState } from '../components/ui';
import { supabase } from '../utils/supabase';
import { summarizeCharges } from '../utils/accountingAdvisor';
import { estimateIncomeTax, DEFAULT_MATERIAL_MARGIN_RATE, DEFAULT_TMI, TMI_OPTIONS } from '../utils/netIncome';
import { formatCurrency, formatDate } from '../utils/format';

// « 21,2 % » : taux affiché à la française.
const pctLabel = (rate, digits = 2) =>
  `${(rate * 100).toLocaleString('fr-FR', { maximumFractionDigits: digits })} %`;

const STATUS_LABELS = {
  micro_entreprise: 'Micro-entreprise (Auto-entrepreneur)',
  ei: 'Entreprise Individuelle (EI)',
  eirl: 'EIRL',
  eurl: 'EURL',
  sasu: 'SASU',
  sarl: 'SARL'
};

const ACTIVITY_LABELS = {
  services: 'Prestations de services artisanaux',
  vente: 'Achat/revente de marchandises',
  mixte: 'Activité mixte',
  liberal: 'Profession libérale'
};

// Plafonds de CA micro-entreprise 2026-2028
const CA_LIMITS = {
  services: 83600,
  vente: 203100,
  liberal: 83600
};

// Seuils Franchise en base de TVA 2025/2026
// Base: seuil standard. Majoré: seuil de tolérance (passage immédiat si dépassé)
const VAT_LIMITS = {
  services: { base: 37500, majore: 41250 },
  vente: { base: 85000, majore: 93500 },
  liberal: { base: 37500, majore: 41250 }
};

const Accounting = () => {
  const { user } = useAuth();
  const { isTestMode, testClient } = useTestMode();

  // Use hooks for reactive data
  const { data: profile, isLoading: profileLoading } = useUserProfile();
  const { data: invoices, isLoading: invoicesLoading } = useQuotes(); // Fetch all quotes (will filter locally)

  const loading = profileLoading || invoicesLoading;

  // Exclure les devis/factures du client test de la comptabilité quand le mode test est inactif
  const filteredInvoices = useMemo(() => {
    const all = invoices || [];
    if (isTestMode || !testClient?.id) return all;
    return all.filter(q => q.client_id !== testClient.id && !q.client_name?.includes('⚗️'));
  }, [invoices, isTestMode, testClient?.id]);

  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedPeriod, setSelectedPeriod] = useState('month'); // 'month' ou 'quarter'
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedQuarter, setSelectedQuarter] = useState(Math.floor(new Date().getMonth() / 3));
  const [hasAcre, setHasAcre] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  // Onglet actif, initialisable via ?tab= (deep-link depuis le devis vers le
  // calculateur de coût horaire, situé dans « Bilan & Conseils »).
  const [searchParams, setSearchParams] = useSearchParams();
  const TAB_IDS = ['charges', 'recettes', 'conseils'];
  const requestedTab = searchParams.get('tab');
  const [activeTab, setActiveTabState] = useState(TAB_IDS.includes(requestedTab) ? requestedTab : 'charges');
  const setActiveTab = (tab) => {
    setActiveTabState(tab);
    const next = new URLSearchParams(searchParams);
    if (tab === 'charges') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };
  const [detailModal, setDetailModal] = useState(null); // null | 'services' | 'vente' | 'total'
  const [recettesYear, setRecettesYear] = useState(new Date().getFullYear());
  const [recettesSearch, setRecettesSearch] = useState('');

  // Synchroniser hasAcre depuis le profil utilisateur
  useEffect(() => {
    if (profile?.ai_preferences?.has_acre !== undefined) {
      setHasAcre(profile.ai_preferences.has_acre === true);
    }
  }, [profile]);

  // CA manuel (pour saisie directe)
  const [manualCa, setManualCa] = useState('');

  // Pour activité mixte
  const [caVente, setCaVente] = useState('');
  const [caServices, setCaServices] = useState('');

  // Revenu net : marge conservée sur le matériel (%) + méthode/override impôt.
  const { invalidateProfile } = useInvalidateCache();
  const [netMarginRate, setNetMarginRate] = useState(String(Math.round(DEFAULT_MATERIAL_MARGIN_RATE * 100)));
  const [netTaxMethod, setNetTaxMethod] = useState('versement_liberatoire');
  const [netTmi, setNetTmi] = useState(DEFAULT_TMI);
  const [netTaxOverride, setNetTaxOverride] = useState('');
  const [savingNetPrefs, setSavingNetPrefs] = useState(false);
  // Dernier mois sous ACRE ('YYYY-MM') pour la courbe mois par mois.
  const [acreEndMonth, setAcreEndMonth] = useState('');

  // Synchroniser les préférences de revenu net depuis le profil.
  useEffect(() => {
    const p = profile?.ai_preferences;
    if (!p) return;
    if (p.material_margin_rate != null) setNetMarginRate(String(Math.round(p.material_margin_rate * 100)));
    if (p.income_tax_method) setNetTaxMethod(p.income_tax_method);
    if (p.income_tax_tmi != null) setNetTmi(p.income_tax_tmi);
    setAcreEndMonth(p.acre_end_month || '');
  }, [profile]);

  // Charges professionnelles fixes (business_charges) pour la déduction du net.
  const { data: businessCharges } = useQuery({
    queryKey: ['business-charges', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('business_charges')
        .select('amount, periodicity, category')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!user,
    staleTime: 60 * 1000,
  });

  // No need for loadData or useEffect for fetching

  // Calcul du CA détaillé pour la période sélectionnée (factures payées uniquement)
  // Retourne { total, services, vente }
  const periodData = useMemo(() => {
    const safeInvoices = filteredInvoices;
    if (!safeInvoices.length) return { total: 0, services: 0, vente: 0, detail: [] };

    // Exclure les doublons : si un devis (type!=invoice) est payé ET sa facture enfant aussi,
    // ne compter que l'un des deux (on exclut la facture enfant qui a un parent_id)
    const paidQuoteIds = paidQuoteIdSet(safeInvoices);

    const filtered = safeInvoices.filter(invoice => {
      // Payé, hors factures enfant dont le devis parent est déjà payé
      if (!isCountedPaidDoc(invoice, paidQuoteIds)) return false;

      // Micro-entreprise : on déclare le CA ENCAISSÉ, à la date du paiement.
      const invoiceDate = paidDate(invoice);
      if (isNaN(invoiceDate.getTime())) return false;

      const invoiceYear = invoiceDate.getFullYear();
      const invoiceMonth = invoiceDate.getMonth();

      if (invoiceYear !== selectedYear) return false;

      if (selectedPeriod === 'month') {
        return invoiceMonth === selectedMonth;
      } else {
        const invoiceQuarter = Math.floor(invoiceMonth / 3);
        return invoiceQuarter === selectedQuarter;
      }
    });

    let totalService = 0;
    let totalMaterial = 0;
    const detail = [];

    filtered.forEach(inv => {
      // Sans lignes : total_ht (ou total_ttc si pas de TVA) compté en main d'œuvre.
      const { serviceAmount: serviceAmt, materialAmount: materialAmt } = splitServiceMaterial(inv);
      totalService += serviceAmt;
      totalMaterial += materialAmt;
      detail.push({
        id: inv.id,
        parentId: inv.parent_id ?? null,
        quoteNumber: ['invoice', 'credit_note'].includes(inv.type) && inv.invoice_number ? inv.invoice_number : inv.quote_number,
        docType: inv.type || 'quote',
        client: inv.client_name || 'Client inconnu',
        title: inv.title || '',
        date: paidDate(inv),
        serviceAmount: serviceAmt,
        materialAmount: materialAmt,
      });
    });

    return {
      total: totalService + totalMaterial,
      services: totalService,
      vente: totalMaterial,
      detail,
    };

  }, [filteredInvoices, selectedYear, selectedPeriod, selectedMonth, selectedQuarter]);

  // Mettre à jour les champs "Auto-remplis" quand calculés
  useEffect(() => {
    setManualCa(periodData.total > 0 ? periodData.total.toFixed(2) : '');
    setCaServices(periodData.services > 0 ? periodData.services.toFixed(2) : '');
    setCaVente(periodData.vente > 0 ? periodData.vente.toFixed(2) : '');
  }, [periodData]);

  // Calcul du CA annuel (factures payées uniquement, sans doublons)
  const yearlyRevenue = useMemo(() => {
    const safeInvoices = filteredInvoices;
    const paidQuoteIds = paidQuoteIdSet(safeInvoices);
    return safeInvoices
      .filter(invoice => {
        // Payé, hors factures enfant dont le devis parent est déjà payé
        if (!isCountedPaidDoc(invoice, paidQuoteIds)) return false;
        const invoiceDate = paidDate(invoice);
        return !isNaN(invoiceDate.getTime()) && invoiceDate.getFullYear() === selectedYear;
      })
      .reduce((sum, invoice) => {
        const amount = invoice.total_ht || invoice.total_ttc || 0;
        return sum + amount;
      }, 0);
  }, [filteredInvoices, selectedYear]);

  // Récupération des préférences depuis ai_preferences
  // Valeurs par défaut si pas encore configurées
  const artisanStatus = profile?.ai_preferences?.artisan_status || 'micro_entreprise';
  const activityType = profile?.ai_preferences?.activity_type || 'mixte'; // Default to Mixte to show both fields if unsure

  // CA effectif (manuel ou calculé depuis factures)
  // On utilise les valeurs des inputs (qui sont pré-remplies par useEffect)
  // Cela permet à l'utilisateur de corriger manuellement si besoin
  const effectiveCa = manualCa !== '' ? parseFloat(manualCa) || 0 : periodData.total;
  const effectiveCaService = caServices !== '' ? parseFloat(caServices) || 0 : periodData.services;
  const effectiveCaVente = caVente !== '' ? parseFloat(caVente) || 0 : periodData.vente;

  // Calcul du montant à payer à l'URSSAF : cotisations sociales + CFP + taxe
  // de chambre consulaire (cf. computeMicroContributions, source unique).
  const calculateCharges = useMemo(() => {
    if (artisanStatus !== 'micro_entreprise') {
      return null;
    }

    // Ventilation services / vente dès que les deux types de CA coexistent
    // (activité mixte, ou activité déclarée services/vente mais CA réel des deux).
    const useMixteCalculation = activityType === 'mixte' || (activityType === 'services' && effectiveCaVente > 0) || (activityType === 'vente' && effectiveCaService > 0);

    if (useMixteCalculation) {
      const c = computeMicroContributions({
        caServices: effectiveCaService,
        caVente: effectiveCaVente,
        activityType,
        hasAcre,
      });
      return { ...c, details: { services: c.services, vente: c.vente } };
    }

    // Une seule nature de CA : tout le CA saisi est rattaché à l'activité.
    const c = computeMicroContributions(
      activityType === 'vente'
        ? { caServices: 0, caVente: effectiveCa, activityType, hasAcre }
        : { caServices: effectiveCa, caVente: 0, activityType, hasAcre }
    );
    const part = activityType === 'vente' ? c.vente : c.services;
    return { ...c, rate: part.rate, ca: effectiveCa };
  }, [artisanStatus, activityType, effectiveCa, effectiveCaService, effectiveCaVente, hasAcre]);

  // Coûts d'achat réels (« Matériel à commander ») agrégés par devis d'origine.
  const costByQuote = useProcurementCostByQuote();

  // Revenu net de la période : marge chantier (main d'œuvre + marge matériel)
  // puis déduction URSSAF (sur le CA total) + charges pro + impôt estimé.
  // La marge matériel des chantiers dont les achats sont suivis (prix
  // fournisseur renseigné) est calculée au RÉEL ; le forfait % ne s'applique
  // qu'au reste. Les devis, eux, ne sont jamais modifiés.
  const netIncomeData = useMemo(() => {
    const materialMarginRate = (parseFloat(netMarginRate) || 0) / 100;
    const chargesSummary = summarizeCharges(businessCharges || []);
    // Charges pro fixes ramenées à la période affichée.
    const proChargesForPeriod = selectedPeriod === 'month'
      ? chargesSummary.annualTotal / 12
      : chargesSummary.annualTotal / 4;
    const urssafCharges = calculateCharges?.total || 0;
    const estimatedTax = estimateIncomeTax({
      caServices: effectiveCaService,
      caMateriel: effectiveCaVente,
      activityType,
      method: netTaxMethod,
      tmi: netTmi,
    });
    const incomeTax = netTaxOverride.trim() !== '' ? (parseFloat(netTaxOverride) || 0) : estimatedTax;
    const detail = periodNetIncome({
      entries: periodData.detail,
      costByQuote,
      caServices: effectiveCaService,
      caMateriel: effectiveCaVente,
      materialMarginRate,
      urssafCharges,
      proChargesForPeriod,
      incomeTax,
    });
    return {
      ...detail,
      proChargesAnnual: chargesSummary.annualTotal,
      estimatedTax,
      isMicro: artisanStatus === 'micro_entreprise',
    };
  }, [netMarginRate, businessCharges, selectedPeriod, calculateCharges, effectiveCaService, effectiveCaVente, activityType, netTaxMethod, netTmi, netTaxOverride, artisanStatus, periodData, costByQuote]);

  const handleSaveNetPrefs = async () => {
    if (!user) return;
    setSavingNetPrefs(true);
    try {
      const prefs = profile?.ai_preferences || {};
      const nextPrefs = {
        ...prefs,
        material_margin_rate: (parseFloat(netMarginRate) || 0) / 100,
        income_tax_method: netTaxMethod,
        income_tax_tmi: netTmi,
        acre_end_month: acreEndMonth || null,
      };
      const { error } = await supabase.from('profiles').update({ ai_preferences: nextPrefs }).eq('id', user.id);
      if (error) throw error;
      invalidateProfile();
      toast.success('Préférences de revenu net enregistrées');
    } catch (err) {
      toast.error('Enregistrement impossible', { description: err?.message });
    } finally {
      setSavingNetPrefs(false);
    }
  };

  // Le mois de fin d'ACRE s'enregistre dès qu'il change (pas de bouton dédié).
  const handleAcreEndMonthChange = async (value) => {
    setAcreEndMonth(value);
    if (!user) return;
    const prefs = profile?.ai_preferences || {};
    const { error } = await supabase
      .from('profiles')
      .update({ ai_preferences: { ...prefs, acre_end_month: value || null } })
      .eq('id', user.id);
    if (error) {
      toast.error('Enregistrement impossible', { description: error.message });
      return;
    }
    invalidateProfile();
  };

  // Revenu net mois par mois de l'année sélectionnée (courbe), avec les
  // réglages du bloc « Revenu net » (marge matériel, impôt, ACRE).
  const monthlyNet = useMemo(() => monthlyNetIncomeSeries({
    docs: filteredInvoices,
    year: selectedYear,
    costByQuote,
    materialMarginRate: (parseFloat(netMarginRate) || 0) / 100,
    proChargesMonthly: summarizeCharges(businessCharges || []).annualTotal / 12,
    activityType,
    status: artisanStatus,
    hasAcre,
    acreEndMonth: acreEndMonth || null,
    taxMethod: netTaxMethod,
    tmi: netTmi,
  }), [filteredInvoices, selectedYear, costByQuote, netMarginRate, businessCharges, activityType, artisanStatus, hasAcre, acreEndMonth, netTaxMethod, netTmi]);

  // Calcul du CA Services annuel pour le plafond mixte (sans doublons)
  const yearlyRevenueServices = useMemo(() => {
    const safeInvoices = filteredInvoices;
    const paidQuoteIds = paidQuoteIdSet(safeInvoices);
    return safeInvoices
      .filter(invoice => {
        // Payé, hors factures enfant dont le devis parent est déjà payé
        if (!isCountedPaidDoc(invoice, paidQuoteIds)) return false;
        const invoiceDate = paidDate(invoice);
        if (isNaN(invoiceDate.getTime()) || invoiceDate.getFullYear() !== selectedYear) return false;
        return true;
      })
      .reduce((sum, invoice) => {
        let sDiff = 0;
        if (invoice.items && Array.isArray(invoice.items) && invoice.items.length > 0) {
          invoice.items.forEach(item => {
            if (item.type !== 'material' && item.type !== 'section' && !item.is_optional) {
              sDiff += (parseFloat(item.price) || 0) * (parseFloat(item.quantity) || 0);
            }
          });
        } else {
          if (activityType !== 'vente') {
            sDiff += (invoice.total_ht || invoice.total_ttc || 0);
          }
        }
        return sum + sDiff;
      }, 0);
  }, [filteredInvoices, selectedYear, activityType]);


  // Cumuls annuels comparés aux plafonds : encaissements suivis ici + chiffre
  // d'affaires déjà fait dans l'année avant Artisan Facile (saisi par l'artisan).
  // Les périodes de déclaration URSSAF, elles, n'en tiennent pas compte.
  const revenueCarryover = carryoverForYear(profile?.ai_preferences, selectedYear);
  const thresholdRevenue = yearlyRevenue + revenueCarryover;
  const thresholdRevenueServices = yearlyRevenueServices + splitCarryover(revenueCarryover, activityType).services;

  // Vérification du dépassement de plafond
  const limitStatus = useMemo(() => {
    // Cas Mixte :
    // 1. Le CA total ne doit pas dépasser 203 100 €
    // 2. La part Services ne doit pas dépasser 83 600 €

    if (activityType === 'mixte') {
      const globalLimit = CA_LIMITS.vente; // 203 100
      const serviceLimit = CA_LIMITS.services; // 83 600

      const globalPercentage = (thresholdRevenue / globalLimit) * 100;
      const servicePercentage = (thresholdRevenueServices / serviceLimit) * 100;

      // On prend le pire des deux cas pour l'affichage principal
      const isServiceWorse = servicePercentage > globalPercentage;

      return {
        limit: isServiceWorse ? serviceLimit : globalLimit,
        percentage: isServiceWorse ? servicePercentage : globalPercentage,
        isNearLimit: servicePercentage >= 80 || globalPercentage >= 80,
        isOverLimit: servicePercentage >= 100 || globalPercentage >= 100,
        label: isServiceWorse ? "Plafond Services (Mixte)" : "Plafond Global (Mixte)"
      };
    }

    const limitActivityType = activityType;
    const limit = CA_LIMITS[limitActivityType] || CA_LIMITS.services;
    const percentage = (thresholdRevenue / limit) * 100;

    return {
      limit,
      percentage,
      isNearLimit: percentage >= 80,
      isOverLimit: percentage >= 100,
      label: `Plafond ${ACTIVITY_LABELS[activityType] || 'Standard'}`
    };
  }, [profile, thresholdRevenue, thresholdRevenueServices, activityType]);

  // Vérification du seuil de TVA
  const vatLimitStatus = useMemo(() => {
    // Logique similaire au plafond CA
    if (activityType === 'mixte') {
      const globalLimit = VAT_LIMITS.vente.base;
      const serviceLimit = VAT_LIMITS.services.base;

      const globalPercentage = (thresholdRevenue / globalLimit) * 100;
      const servicePercentage = (thresholdRevenueServices / serviceLimit) * 100;

      const isServiceWorse = servicePercentage > globalPercentage;

      return {
        limit: isServiceWorse ? serviceLimit : globalLimit,
        percentage: isServiceWorse ? servicePercentage : globalPercentage,
        isNearLimit: servicePercentage >= 80 || globalPercentage >= 80,
        isOverLimit: servicePercentage >= 100 || globalPercentage >= 100,
        label: isServiceWorse ? "Seuil TVA Services (Mixte)" : "Seuil TVA Global (Mixte)",
        type: isServiceWorse ? 'services' : 'vente'
      };
    }

    const limitType = activityType;
    const limit = VAT_LIMITS[limitType]?.base || VAT_LIMITS.services.base;
    const percentage = (thresholdRevenue / limit) * 100;

    return {
      limit,
      percentage,
      isNearLimit: percentage >= 80,
      isOverLimit: percentage >= 100,
      label: `Seuil TVA ${ACTIVITY_LABELS[activityType] || 'Standard'}`,
      type: activityType
    };
  }, [thresholdRevenue, thresholdRevenueServices, activityType]);

  const months = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
  ];

  const quarters = ['T1 (Jan-Mar)', 'T2 (Avr-Jun)', 'T3 (Jul-Sep)', 'T4 (Oct-Déc)'];

  // Années disponibles : de la première facture payée jusqu'à l'année en cours
  const availableYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const allYears = new Set([currentYear]);
    filteredInvoices.forEach(inv => {
      const d = new Date(inv.date || inv.created_at);
      if (!isNaN(d.getTime())) allYears.add(d.getFullYear());
    });
    return Array.from(allYears).sort((a, b) => b - a); // Plus récent en premier
  }, [filteredInvoices]);

  const PAYMENT_METHOD_LABELS = {
    virement: 'Virement bancaire',
    cheque: 'Chèque',
    especes: 'Espèces',
    carte: 'Carte bancaire',
    paypal: 'PayPal',
    wero: 'Wero',
    autre: 'Autre'
  };

  // Livre de recettes : liste chronologique des encaissements
  const recettesData = useMemo(() => {
    const safeInvoices = filteredInvoices;

    // Filtrer les factures payées, exclure doublons parent/enfant
    const paidQuoteIds = paidQuoteIdSet(safeInvoices);

    return safeInvoices
      .filter(invoice => {
        // Payé, hors factures enfant dont le devis parent est déjà payé
        if (!isCountedPaidDoc(invoice, paidQuoteIds)) return false;

        // Filtre par année
        const paidDate = invoice.paid_at ? new Date(invoice.paid_at) : new Date(invoice.date || invoice.created_at);
        if (isNaN(paidDate.getTime())) return false;
        if (paidDate.getFullYear() !== recettesYear) return false;

        // Filtre par recherche
        if (recettesSearch) {
          const search = recettesSearch.toLowerCase();
          const matchClient = (invoice.client_name || '').toLowerCase().includes(search);
          const matchTitle = (invoice.title || '').toLowerCase().includes(search);
          const matchId = String(invoice.id).includes(search);
          if (!matchClient && !matchTitle && !matchId) return false;
        }

        return true;
      })
      .map(invoice => {
        const paidDate = invoice.paid_at ? new Date(invoice.paid_at) : new Date(invoice.date || invoice.created_at);

        // Déterminer la nature : service ou vente
        let nature = 'Prestation de services';
        if (invoice.items && Array.isArray(invoice.items)) {
          const hasMaterial = invoice.items.some(i => i.type === 'material');
          const hasService = invoice.items.some(i => i.type !== 'material');
          if (hasMaterial && hasService) nature = 'Mixte (services + vente)';
          else if (hasMaterial) nature = 'Vente de marchandises';
        }

        return {
          id: invoice.id,
          date: paidDate,
          dateStr: formatDate(paidDate),
          reference: `${(invoice.type || 'quote') === 'invoice' ? 'F' : 'D'}${invoice.id}`,
          client: invoice.client_name || 'Client inconnu',
          nature,
          amount: invoice.total_ht || invoice.total_ttc || 0,
          amountTTC: invoice.total_ttc || invoice.total_ht || 0,
          paymentMethod: PAYMENT_METHOD_LABELS[invoice.payment_method] || invoice.payment_method || 'Non renseigné',
          title: invoice.title || ''
        };
      })
      .sort((a, b) => a.date - b.date); // Tri chronologique
  }, [filteredInvoices, recettesYear, recettesSearch]);

  // Total annuel du livre de recettes
  const recettesTotal = useMemo(() => {
    return recettesData.reduce((sum, r) => sum + r.amount, 0);
  }, [recettesData]);

  // Export CSV du livre de recettes
  const exportRecettesCSV = () => {
    if (!recettesData.length) {
      toast.error('Aucune recette à exporter');
      return;
    }

    const headers = ['Date', 'Référence', 'Client', 'Nature', 'Montant HT (€)', 'Montant TTC (€)', 'Mode de règlement'];
    const rows = recettesData.map(r => [
      r.dateStr,
      r.reference,
      `"${r.client.replace(/"/g, '""')}"`,
      `"${r.nature}"`,
      r.amount.toFixed(2).replace('.', ','),
      r.amountTTC.toFixed(2).replace('.', ','),
      r.paymentMethod
    ]);

    // Ajouter ligne de total
    rows.push([
      '', '', '', 'TOTAL',
      recettesTotal.toFixed(2).replace('.', ','),
      recettesData.reduce((s, r) => s + r.amountTTC, 0).toFixed(2).replace('.', ','),
      ''
    ]);

    const csv = [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `livre_recettes_${recettesYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Livre de recettes ${recettesYear} exporté`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const isMicroEntreprise = artisanStatus === 'micro_entreprise';

  return (
    <div className="max-w-4xl mx-auto pb-12">
      <div className="mb-6">
        <h1 className="ios-title">Comptabilité</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          Charges sociales et livre de recettes
        </p>
      </div>

      {/* Onglets */}
      <div className="flex bg-gray-100 dark:bg-gray-800 p-1 rounded-2xl mb-6">
        <button
          onClick={() => setActiveTab('charges')}
          className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-4 py-2.5 text-xs sm:text-sm leading-tight text-center font-medium rounded-lg transition-all ${
            activeTab === 'charges'
              ? 'bg-white dark:bg-gray-700 text-blue-600 shadow-sm'
              : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
          }`}
        >
          <Calculator className="w-4 h-4 shrink-0" />
          Charges URSSAF
        </button>
        <button
          onClick={() => setActiveTab('recettes')}
          className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-4 py-2.5 text-xs sm:text-sm leading-tight text-center font-medium rounded-lg transition-all ${
            activeTab === 'recettes'
              ? 'bg-white dark:bg-gray-700 text-blue-600 shadow-sm'
              : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
          }`}
        >
          <BookOpen className="w-4 h-4 shrink-0" />
          Livre de recettes
        </button>
        <button
          onClick={() => setActiveTab('conseils')}
          className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-4 py-2.5 text-xs sm:text-sm leading-tight text-center font-medium rounded-lg transition-all ${
            activeTab === 'conseils'
              ? 'bg-white dark:bg-gray-700 text-indigo-600 shadow-sm'
              : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
          }`}
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          Bilan & Conseils
        </button>
      </div>

      {/* ========== ONGLET CHARGES URSSAF ========== */}
      {activeTab === 'charges' && (
      <>
      {/* Aide débutant */}
      <DismissibleHelp storageKey="charges_intro">
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800/50 rounded-2xl px-5 py-4 pr-10 mb-6 flex gap-3 items-start">
        <span className="text-2xl leading-none mt-0.5">💡</span>
        <div>
          <p className="text-sm font-semibold text-blue-900 dark:text-blue-200 mb-1">Comment ça marche ?</p>
          <p className="text-xs text-blue-800 dark:text-blue-300 leading-relaxed">
            Chaque mois (ou trimestre), vous devez déclarer votre chiffre d'affaires à l'URSSAF et payer vos
            cotisations sociales. Cette page calcule automatiquement le montant à partir de vos factures marquées
            «&nbsp;Payé&nbsp;». Sélectionnez la période, vérifiez le montant, puis déclarez sur{' '}
            <a
              href="https://autoentrepreneur.urssaf.fr"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-medium"
            >
              autoentrepreneur.urssaf.fr
            </a>.
          </p>
        </div>
      </div>
      </DismissibleHelp>

      {/* Statut actuel */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center">
            <FileText className="w-5 h-5 mr-2 text-blue-600" />
            Votre statut
          </h3>
          <Link
            to="/app/settings?tab=entreprise"
            className="text-sm text-blue-600 hover:text-blue-700 flex items-center"
          >
            <Settings className="w-4 h-4 mr-1" />
            Modifier
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Statut juridique</p>
            <p className="font-medium text-gray-900 dark:text-white">
              {STATUS_LABELS[artisanStatus] || 'Non défini'}
            </p>
          </div>
          <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Type d'activité</p>
            <p className="font-medium text-gray-900 dark:text-white">
              {ACTIVITY_LABELS[activityType] || 'Non défini'}
            </p>
          </div>
        </div>
      </div>

      {/* Message pour les statuts non micro-entreprise */}
      {!isMicroEntreprise && (
        <DismissibleHelp storageKey="charges_non_micro">
        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-2xl p-6 pr-12 mb-6">
          <div className="flex items-start">
            <Info className="w-6 h-6 text-blue-600 dark:text-blue-400 mr-3 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="text-lg font-semibold text-blue-900 dark:text-blue-300 mb-2">
                Calcul des charges pour {STATUS_LABELS[artisanStatus]}
              </h3>
              <p className="text-blue-800 dark:text-blue-400 mb-4">
                Pour les statuts autres que micro-entreprise, le calcul des cotisations sociales est plus complexe
                et dépend de nombreux facteurs (rémunération, dividendes, régime fiscal, etc.).
              </p>
              <p className="text-blue-800 dark:text-blue-400">
                Nous vous recommandons de consulter votre expert-comptable ou de vous rendre sur le site de l'URSSAF
                pour obtenir un calcul précis de vos cotisations.
              </p>
              <a
                href="https://www.urssaf.fr/portail/home/independant.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block mt-4 text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                Accéder au site URSSAF →
              </a>
            </div>
          </div>
        </div>
        </DismissibleHelp>
      )}

      {/* Calcul des charges - uniquement pour micro-entreprise */}
      {isMicroEntreprise && (
        <>
          {/* Sélection de la période */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center mb-4">
              <Calendar className="w-5 h-5 mr-2 text-blue-600" />
              Période de déclaration
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Année</label>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(parseInt(e.target.value))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
                >
                  {availableYears.map(year => (
                    <option key={year} value={year}>{year}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Type de période</label>
                <select
                  value={selectedPeriod}
                  onChange={(e) => setSelectedPeriod(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="month">Mensuel</option>
                  <option value="quarter">Trimestriel</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {selectedPeriod === 'month' ? 'Mois' : 'Trimestre'}
                </label>
                <select
                  value={selectedPeriod === 'month' ? selectedMonth : selectedQuarter}
                  onChange={(e) => {
                    if (selectedPeriod === 'month') {
                      setSelectedMonth(parseInt(e.target.value));
                    } else {
                      setSelectedQuarter(parseInt(e.target.value));
                    }
                  }}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
                >
                  {selectedPeriod === 'month'
                    ? months.map((month, idx) => <option key={idx} value={idx}>{month}</option>)
                    : quarters.map((quarter, idx) => <option key={idx} value={idx}>{quarter}</option>)
                  }
                </select>
              </div>
            </div>

            <div className="flex items-start mt-4 gap-2">
              <input
                type="checkbox"
                id="acre"
                checked={hasAcre}
                onChange={(e) => setHasAcre(e.target.checked)}
                className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500 mt-0.5"
              />
              <div>
                <label htmlFor="acre" className="text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                  Je bénéficie de l'ACRE <span className="text-gray-400 font-normal">(taux de cotisations réduit de moitié jusqu'à la fin du 3e trimestre civil suivant le début d'activité)</span>
                </label>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                  Cochez uniquement si vous avez créé votre entreprise il y a moins d'un an et avez demandé l'ACRE à l'URSSAF.{' '}
                  <a href="https://www.urssaf.fr/portail/home/independant/je-beneficie-dexonerations/lacre-pour-les-createurs-ou-repr.html" target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:underline">En savoir plus</a>
                </p>
              </div>
            </div>
          </div>

          {/* Chiffre d'affaires et charges */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center mb-4">
              <Calculator className="w-5 h-5 mr-2 text-blue-600" />
              Calcul des charges
            </h3>

            {/* Affiche TOUJOURS le mode mixte si détection de items séparés ou si configuré comme tel */}
            {/* Mais pour simplifier, on affiche le bloc mixte si activityType est mixte OU si on a des données dans les deux colonnes */}
            {(activityType === 'mixte' || (effectiveCaService > 0 && effectiveCaVente > 0)) ? (
              <div className="space-y-4 mb-6">
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Le CA est calculé automatiquement d'après vos factures payées. Vous pouvez corriger les montants si nécessaire.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        CA Prestations de services (HT)
                      </label>
                      {periodData.detail.some(i => i.serviceAmount !== 0) && (
                        <button
                          type="button"
                          onClick={() => setDetailModal('services')}
                          className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400"
                        >
                          <List className="w-3.5 h-3.5" />
                          {periodData.detail.filter(i => i.serviceAmount !== 0).length} facture{periodData.detail.filter(i => i.serviceAmount !== 0).length > 1 ? 's' : ''}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        value={caServices}
                        onChange={(e) => setCaServices(e.target.value)}
                        className="w-full pl-3 pr-8 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
                        placeholder="0"
                      />
                      <span className="absolute right-3 top-2 text-gray-400">€</span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">Taux cotisations : {pctLabel(hasAcre ? URSSAF_RATES.micro_entreprise.services.acre : URSSAF_RATES.micro_entreprise.services.normal)}</p>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        CA Vente de marchandises (HT)
                      </label>
                      {periodData.detail.some(i => i.materialAmount !== 0) && (
                        <button
                          type="button"
                          onClick={() => setDetailModal('vente')}
                          className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400"
                        >
                          <List className="w-3.5 h-3.5" />
                          {periodData.detail.filter(i => i.materialAmount !== 0).length} facture{periodData.detail.filter(i => i.materialAmount !== 0).length > 1 ? 's' : ''}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        value={caVente}
                        onChange={(e) => setCaVente(e.target.value)}
                        className="w-full pl-3 pr-8 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
                        placeholder="0"
                      />
                      <span className="absolute right-3 top-2 text-gray-400">€</span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">Taux cotisations : {pctLabel(hasAcre ? URSSAF_RATES.micro_entreprise.vente.acre : URSSAF_RATES.micro_entreprise.vente.normal)}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 mb-6">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      Chiffre d'affaires HT de la période
                    </label>
                    {periodData.detail.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDetailModal('total')}
                        className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400"
                      >
                        <List className="w-3.5 h-3.5" />
                        {periodData.detail.length} facture{periodData.detail.length > 1 ? 's' : ''}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      value={manualCa}
                      onChange={(e) => setManualCa(e.target.value)}
                      className="w-full pl-3 pr-8 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500 text-lg"
                      placeholder={periodData.total > 0 ? periodData.total.toString() : "Saisissez votre CA"}
                    />
                    <span className="absolute right-3 top-2.5 text-gray-400">€</span>
                  </div>
                  {periodData.total > 0 && manualCa !== periodData.total.toFixed(2) && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                      Calculé: {formatCurrency(periodData.total)}
                      <button
                        type="button"
                        onClick={() => setManualCa(periodData.total.toFixed(2))}
                        className="ml-2 text-blue-600 hover:text-blue-700 underline"
                      >
                        Réinitialiser
                      </button>
                    </p>
                  )}
                  <p className="text-xs text-gray-500 mt-1">
                    Taux cotisations : {calculateCharges?.rate != null ? pctLabel(calculateCharges.rate) : '—'}
                  </p>
                </div>
              </div>
            )}

            {/* Résultat du calcul */}
            {calculateCharges && (
              <div className="space-y-3">
                <div className="bg-gradient-to-r from-blue-500 to-blue-600 rounded-2xl p-6 text-white">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-blue-100">Charges URSSAF à déclarer</p>
                    <button
                      onClick={() => setShowDetails(!showDetails)}
                      className="text-blue-200 hover:text-white flex items-center text-sm"
                    >
                      {showDetails ? 'Masquer' : 'Détails'}
                      {showDetails ? <ChevronUp className="w-4 h-4 ml-1" /> : <ChevronDown className="w-4 h-4 ml-1" />}
                    </button>
                  </div>
                  <p className="text-4xl font-bold">{formatCurrency(calculateCharges.total)}</p>

                  {showDetails && (
                    <div className="mt-4 pt-4 border-t border-blue-400">
                      {calculateCharges.details ? (
                        <>
                          <div className="flex justify-between text-sm mb-2">
                            <span>Services: {formatCurrency(calculateCharges.details.services.ca)} × {(calculateCharges.details.services.rate * 100).toFixed(1)}%</span>
                            <span>{formatCurrency(calculateCharges.details.services.charges)}</span>
                          </div>
                          <div className="flex justify-between text-sm mb-2">
                            <span>Vente: {formatCurrency(calculateCharges.details.vente.ca)} × {(calculateCharges.details.vente.rate * 100).toFixed(1)}%</span>
                            <span>{formatCurrency(calculateCharges.details.vente.charges)}</span>
                          </div>
                        </>
                      ) : (
                        <div className="flex justify-between text-sm mb-2">
                          <span>Cotisations : {formatCurrency(calculateCharges.ca)} × {(calculateCharges.rate * 100).toFixed(1)}%</span>
                          <span>{formatCurrency(calculateCharges.cotisations)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm mb-2">
                        <span>Formation pro (CFP) : {pctLabel(calculateCharges.cfpRate, 1)}</span>
                        <span>{formatCurrency(calculateCharges.cfp)}</span>
                      </div>
                      {calculateCharges.chamberLabel && (
                        <div className="flex justify-between text-sm mb-3">
                          <span>{calculateCharges.chamberLabel}</span>
                          <span>{formatCurrency(calculateCharges.chamber)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Provision mensuelle suggérée */}
                {calculateCharges.total > 0 && (
                  <DismissibleHelp storageKey="charges_provision">
                  <div className="flex items-start gap-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40 rounded-lg px-4 py-3 pr-10 text-sm">
                    <span className="text-amber-500 flex-shrink-0 mt-0.5">💡</span>
                    <p className="text-amber-800 dark:text-amber-200">
                      <strong>À mettre de côté</strong> — pour ne pas être pris au dépourvu le jour de la déclaration,
                      provisionnez{' '}
                      <strong>
                        {selectedPeriod === 'month'
                          ? `${formatCurrency(calculateCharges.total)} ce mois`
                          : `${formatCurrency(calculateCharges.total / 3)} par mois`}
                      </strong>{' '}
                      sur un compte dédié.
                    </p>
                  </div>
                  </DismissibleHelp>
                )}

                {/* Actions post-calcul */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    onClick={() => {
                      const caStr = calculateCharges.details
                        ? `Services: ${effectiveCaService.toFixed(2)} € / Vente: ${effectiveCaVente.toFixed(2)} €`
                        : effectiveCa.toFixed(2);
                      navigator.clipboard.writeText(
                        calculateCharges.details
                          ? `CA Services: ${effectiveCaService.toFixed(2)}\nCA Vente: ${effectiveCaVente.toFixed(2)}\nCharges: ${calculateCharges.total.toFixed(2)}`
                          : `CA: ${effectiveCa.toFixed(2)}\nCharges: ${calculateCharges.total.toFixed(2)}`
                      ).then(() => toast.success('Montants copiés dans le presse-papier'));
                    }}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium transition-colors"
                  >
                    <Copy className="w-4 h-4" />
                    Copier les montants
                  </button>
                  <a
                    href="https://www.autoentrepreneur.urssaf.fr/portail/accueil/declarer-et-payer.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-ios text-white rounded-lg hover:bg-ios-dark text-sm font-medium transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Déclarer sur URSSAF
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Revenu net de la période */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center">
                <Wallet className="w-5 h-5 mr-2 text-emerald-600" />
                Revenu net — {selectedPeriod === 'month' ? months[selectedMonth] : `T${selectedQuarter + 1}`} {selectedYear}
              </h3>
            </div>

            {/* Ce qui te reste vraiment */}
            <div className="bg-gradient-to-r from-emerald-500 to-emerald-600 rounded-2xl p-6 text-white mb-5">
              <p className="text-emerald-50">
                {netIncomeData.isMicro ? 'Ce qui te reste (net après charges)' : 'Marge chantier'}
              </p>
              <p className="text-4xl font-bold">
                {formatCurrency(netIncomeData.isMicro ? netIncomeData.revenuNet : netIncomeData.margeChantier)}
              </p>
              <p className="text-emerald-50 text-sm mt-1">
                Marge chantier : {formatCurrency(netIncomeData.margeChantier)}{' '}
                {netIncomeData.realCoveredCount > 0
                  ? `(main d'œuvre + marge matériel réelle sur ${netIncomeData.realCoveredCount} chantier${netIncomeData.realCoveredCount > 1 ? 's' : ''}, sinon ${(netIncomeData.materialMarginRate * 100).toFixed(0)} %)`
                  : `(main d'œuvre + ${(netIncomeData.materialMarginRate * 100).toFixed(0)} % du matériel)`}
              </p>
            </div>

            {/* Cascade détaillée */}
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-gray-600 dark:text-gray-300">
                <span>Main d'œuvre encaissée</span>
                <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(netIncomeData.caServices)}</span>
              </div>
              <div className="flex items-center justify-between text-gray-600 dark:text-gray-300">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>Marge sur matériel</span>
                  <span className="relative inline-flex">
                    <input
                      type="number"
                      value={netMarginRate}
                      onChange={(e) => setNetMarginRate(e.target.value)}
                      min="0"
                      max="100"
                      className="w-16 pl-2 pr-5 py-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-emerald-500 focus:border-emerald-500 text-sm"
                    />
                    <span className="absolute right-2 top-1.5 text-gray-400 text-xs">%</span>
                  </span>
                  <span className="text-gray-400">de {formatCurrency(netIncomeData.caMateriel)}</span>
                </div>
                <span className="font-medium text-gray-900 dark:text-white">+ {formatCurrency(netIncomeData.margeMateriel)}</span>
              </div>
              {netIncomeData.realCoveredCount > 0 && (
                <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-400 pl-4">
                  <span title="Chantiers dont les achats sont suivis dans « Matériel à commander » avec leur prix fournisseur : la marge est calculée au réel (CA matériel − coût d'achat), le taux % ne s'applique qu'au reste.">
                    dont marge réelle d'après vos achats ({netIncomeData.realCoveredCount} chantier{netIncomeData.realCoveredCount > 1 ? 's' : ''},{' '}
                    {formatCurrency(netIncomeData.caMaterielReal)} de matériel)
                  </span>
                  <span className="font-medium">{netIncomeData.margeMaterielReelle < 0 ? '− ' : '+ '}{formatCurrency(Math.abs(netIncomeData.margeMaterielReelle))}</span>
                </div>
              )}
              <div className="flex justify-between pt-2.5 border-t border-gray-100 dark:border-gray-700 font-semibold text-gray-900 dark:text-white">
                <span>= Marge chantier</span>
                <span>{formatCurrency(netIncomeData.margeChantier)}</span>
              </div>

              {netIncomeData.isMicro ? (
                <>
                  <div className="flex justify-between text-gray-600 dark:text-gray-300">
                    <span>− Cotisations URSSAF</span>
                    <span className="text-red-500">− {formatCurrency(netIncomeData.urssafCharges)}</span>
                  </div>
                  <div className="flex justify-between text-gray-600 dark:text-gray-300">
                    <span>
                      − Charges pro ({selectedPeriod === 'month' ? 'ce mois' : 'ce trimestre'})
                      {netIncomeData.proChargesAnnual > 0 && (
                        <span className="text-gray-400 text-xs block">
                          {formatCurrency(netIncomeData.proChargesAnnual)}/an —{' '}
                          <button type="button" onClick={() => setActiveTab('conseils')} className="text-emerald-600 hover:underline">gérer mes charges</button>
                        </span>
                      )}
                    </span>
                    <span className="text-red-500">− {formatCurrency(netIncomeData.proChargesForPeriod)}</span>
                  </div>
                  <div className="flex items-start justify-between text-gray-600 dark:text-gray-300">
                    <div className="flex flex-col gap-1">
                      <span>− Impôt sur le revenu (estimé)</span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <select
                          value={netTaxMethod}
                          onChange={(e) => setNetTaxMethod(e.target.value)}
                          className="text-xs border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-2 py-1"
                        >
                          <option value="versement_liberatoire">Versement libératoire</option>
                          <option value="bareme">Barème (impôt sur le revenu)</option>
                        </select>
                        {netTaxMethod === 'bareme' && (
                          <label className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                            Ma tranche&nbsp;:
                            <select
                              value={netTmi}
                              onChange={(e) => setNetTmi(parseFloat(e.target.value))}
                              className="text-xs border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-2 py-1"
                            >
                              {TMI_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        <span className="relative inline-flex">
                          <input
                            type="number"
                            value={netTaxOverride}
                            onChange={(e) => setNetTaxOverride(e.target.value)}
                            placeholder={netIncomeData.estimatedTax.toFixed(0)}
                            className="w-24 pl-2 pr-5 py-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-xs"
                          />
                          <span className="absolute right-2 top-1.5 text-gray-400 text-xs">€</span>
                        </span>
                        <span className="text-gray-400 text-xs">montant perso (facultatif)</span>
                      </div>
                    </div>
                    <span className="text-red-500">− {formatCurrency(netIncomeData.incomeTax)}</span>
                  </div>
                  <div className="flex justify-between pt-2.5 border-t border-gray-200 dark:border-gray-600 text-base font-bold text-emerald-700 dark:text-emerald-400">
                    <span>= Revenu net</span>
                    <span>{formatCurrency(netIncomeData.revenuNet)}</span>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-3">
                    <button
                      onClick={handleSaveNetPrefs}
                      disabled={savingNetPrefs}
                      className="flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60 text-sm font-medium transition-colors"
                    >
                      {savingNetPrefs ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                      Enregistrer mes réglages
                    </button>
                  </div>

                  <DismissibleHelp storageKey="net_income_help">
                    <div className="flex items-start gap-2.5 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/40 rounded-lg px-4 py-3 pr-10 text-sm mt-2">
                      <span className="text-emerald-500 flex-shrink-0 mt-0.5">💡</span>
                      <p className="text-emerald-800 dark:text-emerald-200">
                        <strong>Comment on calcule</strong> — sur le matériel encaissé, seule ta marge (par défaut 25 %) te
                        revient, le reste ressort pour l'acheter. On ajoute la main d'œuvre, puis on retire les cotisations
                        URSSAF (calculées sur ton CA total), tes charges pro et une estimation d'impôt. URSSAF et impôt sont
                        des <strong>estimations</strong>, ajustables.
                      </p>
                    </div>
                  </DismissibleHelp>
                </>
              ) : (
                <p className="text-xs text-gray-500 dark:text-gray-400 pt-2">
                  L'estimation du net après charges (URSSAF + impôt) n'est disponible que pour la micro-entreprise.
                  La marge chantier ci-dessus reste valable pour ton statut.
                </p>
              )}
            </div>
          </div>

          {/* Revenu net mois par mois */}
          <NetIncomeChart
            series={monthlyNet}
            year={selectedYear}
            isMicro={artisanStatus === 'micro_entreprise'}
            acreEndMonth={acreEndMonth}
            onAcreEndMonthChange={handleAcreEndMonthChange}
            onSelectMonth={(month) => {
              if (month == null) return;
              setSelectedPeriod('month');
              setSelectedMonth(month);
            }}
          />

          {/* Suivi annuel */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center mb-4">
              <TrendingUp className="w-5 h-5 mr-2 text-blue-600" />
              Suivi annuel {selectedYear}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">CA cumulé {selectedYear}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(thresholdRevenue)}</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">{limitStatus?.label || 'Plafond micro-entreprise'}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {formatCurrency(limitStatus?.limit || CA_LIMITS.services)}
                </p>
              </div>
            </div>

            <RevenueCarryoverField
              profile={profile}
              userId={user?.id}
              year={selectedYear}
              onSaved={invalidateProfile}
            />

            {/* Barre de progression */}
            {limitStatus && (
              <div className="mb-4">
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600 dark:text-gray-400">Progression vers le plafond</span>
                  <span className={`font-medium ${limitStatus.isOverLimit ? 'text-red-600' : limitStatus.isNearLimit ? 'text-amber-600' : 'text-gray-900 dark:text-white'}`}>
                    {limitStatus.percentage.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-3">
                  <div
                    className={`h-3 rounded-full transition-all ${limitStatus.isOverLimit ? 'bg-red-500' : limitStatus.isNearLimit ? 'bg-amber-500' : 'bg-green-500'
                      }`}
                    style={{ width: `${Math.min(limitStatus.percentage, 100)}%` }}
                  ></div>
                </div>
              </div>
            )}

            {limitStatus?.isNearLimit && !limitStatus.isOverLimit && (
              <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg flex items-start">
                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 mr-3 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm text-amber-800 dark:text-amber-300 font-medium">Attention : Approche du plafond</p>
                  <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">
                    Vous approchez du plafond de chiffre d'affaires pour le régime micro-entreprise.
                    Si vous dépassez ce seuil 2 années consécutives, vous basculerez automatiquement vers le régime réel.
                  </p>
                </div>
              </div>
            )}

            {limitStatus?.isOverLimit && (
              <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg flex items-start">
                <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 mr-3 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm text-red-800 dark:text-red-300 font-medium">Plafond dépassé</p>
                  <p className="text-sm text-red-700 dark:text-red-400 mt-1">
                    Vous avez dépassé le plafond de CA micro-entreprise.
                    Si ce dépassement se confirme une seconde année, vous devrez changer de statut.
                    Consultez un expert-comptable pour anticiper ce changement.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Suivi Franchise TVA */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center mb-4">
              <Euro className="w-5 h-5 mr-2 text-purple-600" />
              Franchise en base de TVA {selectedYear}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">CA applicable TVA</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(thresholdRevenue)}</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                <p className="text-sm text-gray-500 dark:text-gray-400">{vatLimitStatus?.label || 'Seuil TVA'}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {formatCurrency(vatLimitStatus?.limit || VAT_LIMITS.services.base)}
                </p>
                <p className="text-xs text-gray-400 mt-1">Seuil de base (franchise)</p>
              </div>
            </div>

            {/* Barre de progression TVA */}
            {vatLimitStatus && (
              <div className="mb-4">
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600 dark:text-gray-400">Progression vers le seuil TVA</span>
                  <span className={`font-medium ${vatLimitStatus.isOverLimit ? 'text-purple-600' : vatLimitStatus.isNearLimit ? 'text-purple-600' : 'text-gray-900 dark:text-white'}`}>
                    {vatLimitStatus.percentage.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-3">
                  <div
                    className={`h-3 rounded-full transition-all ${vatLimitStatus.isOverLimit ? 'bg-purple-600' : vatLimitStatus.isNearLimit ? 'bg-purple-500' : 'bg-purple-400'
                      }`}
                    style={{ width: `${Math.min(vatLimitStatus.percentage, 100)}%` }}
                  ></div>
                </div>
              </div>
            )}

            {vatLimitStatus?.isNearLimit && !vatLimitStatus.isOverLimit && (
              <div className="p-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-lg flex items-start">
                <AlertCircle className="w-5 h-5 text-purple-600 dark:text-purple-400 mr-3 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm text-purple-800 dark:text-purple-300 font-medium">Approche du seuil de TVA</p>
                  <p className="text-sm text-purple-700 dark:text-purple-400 mt-1">
                    Attention, vous approchez du seuil de franchise en base de TVA.
                    Si vous le dépassez, vous devrez facturer la TVA dès le 1er jour du mois de dépassement (si seuil majoré) ou l'année suivante (si seuil base dépassé mais &lt; majoré).
                  </p>
                </div>
              </div>
            )}

            {vatLimitStatus?.isOverLimit && (
              <div className="p-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-lg flex items-start">
                <AlertCircle className="w-5 h-5 text-purple-600 dark:text-purple-400 mr-3 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm text-purple-800 dark:text-purple-300 font-medium">Seuil de base dépassé</p>
                  <p className="text-sm text-purple-700 dark:text-purple-400 mt-1">
                    Vous avez dépassé le seuil de franchise en base de TVA.
                    Vérifiez si vous avez également dépassé le seuil majoré ({formatCurrency(VAT_LIMITS[vatLimitStatus.type]?.majore || 0)}).
                    Si c'est le cas, vous devez facturer la TVA immédiatement.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Informations utiles */}
          <div className="bg-blue-50 dark:bg-blue-900/20 rounded-2xl p-6">
            <h3 className="text-lg font-semibold text-blue-900 dark:text-blue-300 mb-4 flex items-center">
              <Info className="w-5 h-5 mr-2" />
              Informations utiles
            </h3>

            <div className="space-y-4 text-sm text-blue-800 dark:text-blue-400">
              <div className="flex items-start">
                <CheckCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 mr-2 mt-0.5 flex-shrink-0" />
                <p>
                  <strong>Déclaration mensuelle ou trimestrielle :</strong> Vous pouvez choisir de déclarer votre CA
                  chaque mois ou chaque trimestre auprès de l'URSSAF.
                </p>
              </div>
              <div className="flex items-start">
                <CheckCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 mr-2 mt-0.5 flex-shrink-0" />
                <p>
                  <strong>ACRE :</strong> L'Aide aux Créateurs et Repreneurs d'Entreprise permet une exonération
                  partielle de cotisations sociales (50 %) jusqu'à la fin du 3e trimestre civil suivant le début
                  d'activité. Pour une création à partir du 1er juillet 2026, l'exonération est ramenée à 25 %.
                </p>
              </div>
              <div className="flex items-start">
                <CheckCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 mr-2 mt-0.5 flex-shrink-0" />
                <p>
                  <strong>Versement libératoire :</strong> Option permettant de payer l'impôt sur le revenu
                  en même temps que les cotisations (+1% à 2.2% selon l'activité).
                </p>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-blue-200 dark:border-blue-800">
              <a
                href="https://www.autoentrepreneur.urssaf.fr/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                Accéder à mon compte URSSAF Auto-entrepreneur →
              </a>
            </div>
          </div>
        </>
      )}
      </>
      )}

      {/* ========== ONGLET LIVRE DE RECETTES ========== */}
      {activeTab === 'recettes' && (
      <>
        {/* En-tête avec info légale */}
        <DismissibleHelp storageKey="recettes_legal">
        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-2xl p-4 pr-12 mb-6">
          <div className="flex items-start">
            <Info className="w-5 h-5 text-blue-600 dark:text-blue-400 mr-3 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-blue-800 dark:text-blue-400">
              <p className="font-medium mb-1">Obligation légale (art. L123-28 du Code de Commerce)</p>
              <p>
                Tout micro-entrepreneur doit tenir un livre de recettes chronologique mentionnant :
                la date, la référence de la facture, le client, la nature de la prestation, le montant et le mode de règlement.
              </p>
            </div>
          </div>
        </div>
        </DismissibleHelp>

        {/* Filtres et export */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 p-6 mb-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center">
              <BookOpen className="w-5 h-5 mr-2 text-blue-600" />
              Livre de recettes {recettesYear}
            </h3>
            <button
              onClick={exportRecettesCSV}
              className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm font-medium transition-colors"
            >
              <Download className="w-4 h-4" />
              Exporter CSV
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div>
              <select
                value={recettesYear}
                onChange={(e) => setRecettesYear(parseInt(e.target.value))}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
              >
                {availableYears.map(year => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Rechercher par client, titre, n° de facture..."
                value={recettesSearch}
                onChange={(e) => setRecettesSearch(e.target.value)}
                className="w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Tableau du livre de recettes */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden mb-6">
          {recettesData.length === 0 ? (
            <EmptyState
              bare
              icon={BookOpen}
              title={`Aucune recette enregistrée pour ${recettesYear}`}
              description="Les factures payées apparaîtront automatiquement ici."
            />
          ) : (
            <>
              {/* Vue desktop */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="bg-gray-50 dark:bg-gray-700 border-b border-gray-100 dark:border-gray-600">
                      <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                      <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Référence</th>
                      <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Client</th>
                      <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Nature</th>
                      <th className="text-right px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Montant HT</th>
                      <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Règlement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {recettesData.map((recette, idx) => (
                      <tr key={recette.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                        <td className="px-4 py-3 text-sm text-gray-900 dark:text-white whitespace-nowrap">{recette.dateStr}</td>
                        <td className="px-4 py-3">
                          <Link to={`/app/devis/${recette.id}`} className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                            {recette.reference}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-900 dark:text-white">{recette.client}</td>
                        <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{recette.nature}</td>
                        <td className="px-4 py-3 text-sm text-gray-900 dark:text-white text-right font-medium">{formatCurrency(recette.amount)}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                            recette.paymentMethod === 'Non renseigné'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
                              : 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                          }`}>
                            {recette.paymentMethod}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-50 dark:bg-gray-700 border-t-2 border-gray-200 dark:border-gray-600">
                      <td colSpan="4" className="px-4 py-3 text-sm font-bold text-gray-900 dark:text-white">
                        Total {recettesYear} ({recettesData.length} recette{recettesData.length > 1 ? 's' : ''})
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-gray-900 dark:text-white text-right">
                        {formatCurrency(recettesTotal)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Vue mobile (cartes) */}
              <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-700">
                {recettesData.map((recette) => (
                  <div key={recette.id} className="p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-gray-500 dark:text-gray-400">{recette.dateStr}</span>
                      <Link to={`/app/devis/${recette.id}`} className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                        {recette.reference}
                      </Link>
                    </div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-gray-900 dark:text-white">{recette.client}</span>
                      <span className="text-sm font-bold text-gray-900 dark:text-white">{formatCurrency(recette.amount)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-gray-500 dark:text-gray-400">{recette.nature}</span>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                        recette.paymentMethod === 'Non renseigné'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
                          : 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                      }`}>
                        {recette.paymentMethod}
                      </span>
                    </div>
                  </div>
                ))}
                {/* Total mobile */}
                <div className="p-4 bg-gray-50 dark:bg-gray-700">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-gray-900 dark:text-white">
                      Total {recettesYear} ({recettesData.length} recette{recettesData.length > 1 ? 's' : ''})
                    </span>
                    <span className="text-sm font-bold text-gray-900 dark:text-white">
                      {formatCurrency(recettesTotal)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Avertissement si modes de règlement manquants */}
        {recettesData.some(r => r.paymentMethod === 'Non renseigné') && (
          <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl flex items-start mb-6">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 mr-3 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm text-amber-800 dark:text-amber-300 font-medium">Modes de règlement manquants</p>
              <p className="text-sm text-amber-700 dark:text-amber-400 mt-1">
                Certaines recettes n'ont pas de mode de règlement renseigné.
                Pour être conforme, éditez les factures concernées et renseignez le mode de paiement dans le champ prévu.
              </p>
            </div>
          </div>
        )}
      </>
      )}

      {/* ========== ONGLET BILAN & CONSEILS ========== */}
      {activeTab === 'conseils' && (
        <AccountingAdvisor invoices={filteredInvoices} profile={profile} />
      )}

      {/* Modal détail des factures */}
      {detailModal && (() => {
        const rows = periodData.detail.filter(inv =>
          detailModal === 'services' ? inv.serviceAmount !== 0 :
          detailModal === 'vente'    ? inv.materialAmount !== 0 :
          true
        ).sort((a, b) => a.date - b.date);

        const totalServices = rows.reduce((s, i) => s + i.serviceAmount, 0);
        const totalMateriel = rows.reduce((s, i) => s + i.materialAmount, 0);
        const showServices = detailModal !== 'vente';
        const showMateriel = detailModal !== 'services';

        const periodLabel = selectedPeriod === 'month'
          ? `${months[selectedMonth]} ${selectedYear}`
          : `${quarters[selectedQuarter]} ${selectedYear}`;

        const modalTitle =
          detailModal === 'services' ? 'Prestations de services' :
          detailModal === 'vente'    ? 'Vente de marchandises' :
          'Chiffre d\'affaires';

        return (
          <div
            className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4"
            onClick={(e) => { if (e.target === e.currentTarget) setDetailModal(null); }}
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col">
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-700">
                <div>
                  <h3 className="font-semibold text-gray-900 dark:text-white">{modalTitle}</h3>
                  <p className="text-sm text-gray-500 dark:text-gray-400">{periodLabel}</p>
                </div>
                <button
                  onClick={() => setDetailModal(null)}
                  className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Table */}
              <div className="overflow-y-auto flex-1">
                {rows.length === 0 ? (
                  <p className="text-center text-gray-500 dark:text-gray-400 py-10">Aucune facture pour cette période</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-gray-50 dark:bg-gray-700/80">
                      <tr className="text-xs text-gray-500 dark:text-gray-400 uppercase">
                        <th className="text-left px-4 py-3">Réf.</th>
                        <th className="text-left px-4 py-3">Date</th>
                        <th className="text-left px-4 py-3">Client</th>
                        <th className="text-left px-4 py-3">Objet</th>
                        {showServices && <th className="text-right px-4 py-3">Services HT</th>}
                        {showMateriel && <th className="text-right px-4 py-3">Matériaux HT</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50 dark:divide-gray-700">
                      {rows.map(inv => (
                        <tr key={inv.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/40">
                          <td className="px-4 py-3 font-mono text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {inv.quoteNumber || `${inv.docType === 'invoice' ? 'F' : 'D'}${inv.id}`}
                          </td>
                          <td className="px-4 py-3 text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {formatDate(inv.date)}
                          </td>
                          <td className="px-4 py-3 font-medium text-gray-900 dark:text-white max-w-[140px] truncate">
                            {inv.client}
                          </td>
                          <td className="px-4 py-3 text-gray-600 dark:text-gray-300 max-w-[180px] truncate">
                            {inv.title || <span className="text-gray-400 italic">Sans titre</span>}
                          </td>
                          {showServices && (
                            <td className="px-4 py-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                              {inv.serviceAmount !== 0 ? formatCurrency(inv.serviceAmount) : <span className="text-gray-300">—</span>}
                            </td>
                          )}
                          {showMateriel && (
                            <td className="px-4 py-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                              {inv.materialAmount !== 0 ? formatCurrency(inv.materialAmount) : <span className="text-gray-300">—</span>}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t-2 border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/50">
                      <tr className="font-semibold text-gray-900 dark:text-white">
                        <td colSpan={4} className="px-4 py-3 text-right text-gray-600 dark:text-gray-300">
                          Total ({rows.length} facture{rows.length > 1 ? 's' : ''})
                        </td>
                        {showServices && (
                          <td className="px-4 py-3 text-right">{formatCurrency(totalServices)}</td>
                        )}
                        {showMateriel && (
                          <td className="px-4 py-3 text-right">{formatCurrency(totalMateriel)}</td>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Copilot Artisan : assistant IA avec contexte comptable */}
      <CopilotChat
        context={{
          page: 'Comptabilité',
          today: formatDate(new Date(), { day: 'numeric', month: 'long', year: 'numeric' }),
          facts: [
            `Année consultée : ${selectedYear}`,
            `CA encaissé sur l'année : ${formatCurrency(thresholdRevenue)}`,
            ...(revenueCarryover > 0 ? [`Dont encaissé avant Artisan Facile (saisi par l'artisan) : ${formatCurrency(revenueCarryover)}`] : []),
            `Nombre de factures filtrées affichées : ${filteredInvoices.length}`,
          ],
        }}
        presets={[
          { label: 'Explique-moi le seuil micro-entrepreneur', prompt: 'Explique-moi simplement les seuils 2024-2025 du régime micro-entrepreneur pour les artisans, et ce que je dois surveiller.' },
          { label: 'Mes charges à payer ce trimestre',         prompt: 'D\'après mes chiffres, à combien environ s\'élèveront mes charges URSSAF ce trimestre ?' },
          { label: 'Comment optimiser ma comptabilité ?',      prompt: 'Donne-moi 3 conseils concrets pour mieux gérer ma comptabilité d\'artisan.' },
        ]}
      />
    </div>
  );
};

export default Accounting;
