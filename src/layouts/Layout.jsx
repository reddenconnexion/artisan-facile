import React, { useState, useEffect, useCallback } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, FileText, Users, Calendar, LogOut, Menu, X, Save, Box, ClipboardList, FlaskConical, Inbox, Calculator, Crown, Zap, ChevronDown, ChevronRight, Plus, MessageSquare, MessageSquarePlus, Search, Sun, Moon, ShoppingCart, PanelLeftClose, PanelLeftOpen, Timer, Kanban, Truck, Bot, LayoutGrid, Lightbulb } from 'lucide-react';
import { USE_CASES_PATH } from '../content/useCases';
import VoiceRecorderButton from '../components/VoiceRecorderButton';
import QuickCreateMenu from '../components/QuickCreateMenu';
import SearchPalette from '../components/SearchPalette';
import { ConfirmProvider, useConfirm } from '../context/ConfirmContext';
import { Toaster, toast } from 'sonner';
import TestModePanel from '../components/TestModePanel';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useTestMode } from '../context/TestModeContext';
import { setAnalyticsUser, trackEvent, trackPageView } from '../utils/analytics';
import { OPEN_FEEDBACK_EVENT } from '../utils/weakSignals';
import { usePlanLimits } from '../hooks/usePlanLimits';
import { isAdmin } from '../constants/admin';

import { JOB_LIBRARIES } from '../constants/jobLibraries';
import { importTradeLibraryIfEmpty, TRADE_LIBRARY_LABELS } from '../utils/tradeLibrary';
import { resetDemoProfile } from '../utils/demoCleanup';
import { useSignatureNotifications } from '../hooks/useSignatureNotifications';
import { useAchievements } from '../hooks/useAchievements';
import { usePendingCounts, useInvalidateCache, useUserProfile, useNewReceivedInvoicesCount, useUnreadPortalMessagesCount, useNewFeedbackCount } from '../hooks/useDataCache';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useTrackUsage } from '../hooks/useUsageTracking';
import { useFirstSteps } from '../hooks/useFirstSteps';
import KeyboardShortcutsHelp from '../components/KeyboardShortcutsHelp';
import NotificationCenter from '../components/NotificationCenter';
import FeedbackModal from '../components/FeedbackModal';

// Déconnexion isolée du reste des actions, avec confirmation : un appui raté
// à côté du mode sombre ne doit pas fermer la session sur chantier.
const LogoutButton = ({ onLogout, collapsed }) => {
  const confirm = useConfirm();
  const handleClick = async () => {
    const ok = await confirm({
      title: 'Se déconnecter ?',
      message: 'Les modifications non enregistrées seront perdues.',
      confirmLabel: 'Se déconnecter',
      cancelLabel: 'Rester connecté',
      danger: true,
    });
    if (ok) onLogout();
  };
  return (
    <button
      onClick={handleClick}
      className={`tap-target mt-2 flex items-center gap-3 w-full px-3 py-2.5 text-[15px] font-medium rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors ${collapsed ? 'nav:justify-center nav:px-2' : ''}`}
      title="Se déconnecter"
      aria-label="Se déconnecter"
    >
      <LogOut className="w-5 h-5 flex-shrink-0" />
      <span className={collapsed ? 'nav:hidden' : ''}>Se déconnecter</span>
    </button>
  );
};

const Layout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [showTestPanel, setShowTestPanel] = useState(false);
  const { isTestMode, capturedEmails } = useTestMode();
  const { user, signOut } = useAuth(); // Added user here
  const { total: pendingCount } = usePendingCounts();
  useAchievements({ notify: false }); // jalons visibles dans le profil, sans interrompre le travail
  const newReceivedCount = useNewReceivedInvoicesCount();
  // Retours artisans non lus (administrateur) : pastille sur l'icône Réglages,
  // où se trouve désormais la section Administration.
  const newFeedbackCount = useNewFeedbackCount();
  const unreadPortalMessages = useUnreadPortalMessagesCount();
  const { isPro, isOwner } = usePlanLimits();
  const { data: profile } = useUserProfile();
  const { invalidateProfile } = useInvalidateCache();
  const profileBannerKey = `profile_banner_dismissed_${user?.id}`;
  const [profileBannerDismissed, setProfileBannerDismissed] = useState(
    () => sessionStorage.getItem(profileBannerKey) === '1'
  );
  const profileIncomplete = profile && (!profile.company_name || !profile.siret);

  const [expandedGroups, setExpandedGroups] = useState(() => {
    try {
      const saved = localStorage.getItem('nav_expanded_groups');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleGroup = useCallback((groupName) => {
    setExpandedGroups(prev => {
      const next = { ...prev, [groupName]: !prev[groupName] };
      localStorage.setItem('nav_expanded_groups', JSON.stringify(next));
      return next;
    });
  }, []);

  // Périphérique avec un vrai pointeur (souris/trackpad) — sur PC on ouvre
  // les sous-menus au survol; sur tactile on garde le toggle au tap.
  const isHoverDevice = React.useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover)').matches,
    []
  );
  const [hoveredGroup, setHoveredGroup] = useState(null);
  const hoverTimerRef = React.useRef(null);
  const handleGroupEnter = useCallback((name) => {
    if (!isHoverDevice) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    setHoveredGroup(name);
  }, [isHoverDevice]);
  const handleGroupLeave = useCallback(() => {
    if (!isHoverDevice) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => setHoveredGroup(null), 120);
  }, [isHoverDevice]);

  // Écouter les signatures de devis en temps réel
  useSignatureNotifications();

  // Apprentissage de l'usage pour le widget « Actions rapides » du tableau de bord
  useTrackUsage();

  // Dark Mode State
  const [isDarkMode, setIsDarkMode] = React.useState(() => {
    // Check local storage or system preference
    if (typeof window !== 'undefined') {
      return localStorage.getItem('theme') === 'dark' ||
        (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
    return false;
  });

  React.useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  // Suivi de navigation : une page vue par changement de route, rattachée
  // à l'utilisateur connecté (rien pour un visiteur anonyme en démo).
  React.useEffect(() => { setAnalyticsUser(user); }, [user]);
  React.useEffect(() => { trackPageView(location.pathname); }, [location.pathname]);

  // Sollicitations dans l'appli : le QCM « artisan actif », le sondage après
  // le premier PDF et les propositions d'aide sur signaux faibles ont tous été
  // fermés sans réponse (0 sur 11, rapport du 19 déc.). On n'interrompt plus :
  // une seule porte d'entrée discrète (« Un souci ? Dites-le nous » sous le PDF
  // généré, et le menu) ouvre le formulaire de retour ; la collecte active se
  // fait par e-mail (J+2, J+7).
  React.useEffect(() => {
    const onOpenFeedback = (event) => {
      trackEvent('retour_ouvert', { source: event?.detail?.source || 'inconnue' });
      setShowFeedback(true);
    };
    window.addEventListener(OPEN_FEEDBACK_EVENT, onOpenFeedback);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, onOpenFeedback);
  }, []);

  // Job Library Hydration Logic
  React.useEffect(() => {
    const initLibrary = async () => {
      if (!user) return;

      const jobType = user.user_metadata?.job_type;
      // Simple localstorage check to avoid unneccessary DB calls
      const hasImported = localStorage.getItem(`library_imported_${user.id}`);

      if (jobType && !hasImported && JOB_LIBRARIES[jobType]) {
        try {
          const { status, count } = await importTradeLibraryIfEmpty(user.id, jobType);
          if (status === 'imported') {
            const label = TRADE_LIBRARY_LABELS[jobType] || jobType;
            toast.success(`📚 Bibliothèque ${label} chargée`, {
              description: `${count} références prêtes à utiliser dans vos devis.`,
              duration: 6000,
              action: { label: 'Voir', onClick: () => navigate('/app/library') },
            });
          }
          // Déjà remplie (ou tout juste remplie) : plus besoin de vérifier.
          if (status === 'imported' || status === 'not_empty') {
            localStorage.setItem(`library_imported_${user.id}`, 'true');
          }
        } catch (err) {
          console.error("Error hydrating library:", err);
        }
      }
    };

    initLibrary();
  }, [user]);

  // Premiers pas : tant que le nouvel inscrit n'a pas fait son premier devis,
  // le menu se limite à l'essentiel (voir utils/firstSteps.js).
  const firstSteps = useFirstSteps();

  const navigationGroups = React.useMemo(() => {
    if (firstSteps.active) {
      return [
        { name: "Aujourd'hui", href: '/app', icon: LayoutDashboard },
        { name: 'Devis', href: '/app/devis', icon: FileText },
        { name: 'Clients', href: '/app/clients', icon: Users },
      ];
    }

    const userSettings = user?.user_metadata?.activity_settings || {};

    // Smart defaults equivalent to ActivitySettings.jsx to avoid flickering empty nav
    const settings = {
      enable_agenda: userSettings.enable_agenda ?? true,
      enable_inventory: userSettings.enable_inventory ?? true,
      enable_intervention_reports: userSettings.enable_intervention_reports ?? true,
    };

    const activiteChildren = [
      ...(settings.enable_intervention_reports ? [{ name: 'Rapports', href: '/app/interventions', icon: ClipboardList }] : []),
      { name: 'Heures & rentabilité', href: '/app/heures', icon: Timer },
      { name: 'À commander', href: '/app/procurement', icon: ShoppingCart },
      { name: 'Commandes fournisseurs', href: '/app/commandes', icon: Truck },
      ...(settings.enable_inventory ? [{ name: 'Stock', href: '/app/inventory', icon: Box }] : []),
    ];

    // Skill level filtering — 'debutant' | 'intermediaire' | 'confirme'
    const skillLevel = userSettings.skill_level ?? 'debutant';
    const showInter = skillLevel === 'intermediaire' || skillLevel === 'confirme';
    const showConfirme = skillLevel === 'confirme';

    return [
      { name: "Aujourd'hui", href: '/app', icon: LayoutDashboard },
      { name: 'Clients', href: '/app/clients', icon: Users },
      { name: 'Chantiers', href: '/app/chantiers', icon: Kanban },
      { name: 'Pilote automatique', href: '/app/pilote', icon: Bot },
      // L'agenda est le pendant du pilotage chantiers (le planning y puise ses
      // RDV) : on le garde voisin, en premier niveau et visible pour tous les
      // profils — planifier ses interventions est une action quotidienne.
      ...(settings.enable_agenda ? [{ name: 'Agenda', href: '/app/agenda', icon: Calendar }] : []),
      {
        name: 'Devis & Factures',
        icon: FileText,
        children: [
          { name: 'Tous les devis', href: '/app/devis', icon: FileText },
          { name: 'Factures reçues', href: '/app/received-invoices', icon: Inbox },
          { name: 'Comptabilité', href: '/app/accounting', icon: Calculator },
        ],
      },
      ...(showInter && activiteChildren.length > 0 ? [{
        name: 'Mon activité',
        icon: Calendar,
        children: showConfirme
          ? activiteChildren
          : activiteChildren.filter(c =>
              ['/app/interventions', '/app/heures', '/app/procurement', '/app/commandes'].includes(c.href)
            ),
      }] : []),
      // Les outils métier (bibliothèque de prix, étiquettes de tableau, mémos
      // vocaux…) servent dès le premier jour : visibles quel que soit le niveau.
      { name: 'Outils', href: '/app/ressources', icon: Zap },
    ];
  }, [user, firstSteps.active]);

  // Barre de navigation mobile : Accueil + Devis + Clients + Agenda (si activé)
  // + Menu. L'ordre est fixe pour que chaque onglet reste à sa place.
  const mobileNavItems = React.useMemo(() => {
    const agendaEnabled = navigationGroups.some(g => g.name === 'Agenda' || g.children?.some(c => c.name === 'Agenda'));
    return [
      { id: 'home', name: "Aujourd'hui", href: '/app', icon: LayoutDashboard },
      { id: 'devis', name: 'Devis', href: '/app/devis', icon: FileText },
      { id: 'clients', name: 'Clients', href: '/app/clients', icon: Users },
      ...(agendaEnabled ? [{ id: 'agenda', name: 'Agenda', href: '/app/agenda', icon: Calendar }] : []),
    ];
  }, [navigationGroups]);

  const handleLogout = async () => {
    try {
      await signOut();
      toast.success('Vous avez été déconnecté');
      navigate('/login');
    } catch (error) {
      toast.error('Erreur lors de la déconnexion');
    }
  };

  // Keyboard shortcuts
  const [showShortcuts, setShowShortcuts] = React.useState(false);
  const [showSearch, setShowSearch] = React.useState(false);
  const [showFeedback, setShowFeedback] = React.useState(false);

  const focusSearchInput = useCallback(() => {
    const input = document.querySelector(
      'input[type="search"], input[placeholder*="echerch" i], input[aria-label*="echerch" i]'
    );
    if (input) {
      input.focus();
      if (typeof input.select === 'function') input.select();
    }
  }, []);

  const newOnCurrentPage = useCallback(() => {
    const path = location.pathname;
    if (path.startsWith('/app/devis')) navigate('/app/devis/new');
    else if (path.startsWith('/app/clients')) navigate('/app/clients/new');
    else if (path.startsWith('/app/interventions')) navigate('/app/interventions/new');
    else if (path.startsWith('/app/agenda')) navigate('/app/agenda?new=1');
    else navigate('/app/devis/new');
  }, [location.pathname, navigate]);

  useKeyboardShortcuts({
    // Cmd+K / Ctrl+K : palette de recherche globale (fonctionne aussi dans
    // les inputs — c'est le standard universel pour les command palettes).
    'meta+k': (e) => { e.preventDefault(); setShowSearch((v) => !v); },
    'ctrl+k': (e) => { e.preventDefault(); setShowSearch((v) => !v); },
    'alt+d': () => navigate('/app/devis/new'),
    'alt+c': () => navigate('/app/clients/new'),
    'alt+r': () => navigate('/app/agenda?new=1'),
    'alt+i': () => navigate('/app/interventions/new'),
    'alt+h': () => navigate('/app'),
    'g h': () => navigate('/app'),
    'g d': () => navigate('/app/devis'),
    'g c': () => navigate('/app/clients'),
    'g w': () => navigate('/app/chantiers'),
    'g a': () => navigate('/app/agenda'),
    n: newOnCurrentPage,
    '/': (e) => {
      e.preventDefault();
      focusSearchInput();
    },
    '?': () => setShowShortcuts((v) => !v),
    Escape: () => setShowShortcuts(false),
  });

  // Allow Profile/Settings page to control theme & shortcuts modal via window events
  useEffect(() => {
    const onToggleTheme = () => setIsDarkMode(prev => !prev);
    const onOpenShortcuts = () => setShowShortcuts(true);
    const onOpenFeedback = () => setShowFeedback(true);
    window.addEventListener('artisan:toggle-theme', onToggleTheme);
    window.addEventListener('artisan:open-shortcuts', onOpenShortcuts);
    window.addEventListener('artisan:open-feedback', onOpenFeedback);
    return () => {
      window.removeEventListener('artisan:toggle-theme', onToggleTheme);
      window.removeEventListener('artisan:open-shortcuts', onOpenShortcuts);
      window.removeEventListener('artisan:open-feedback', onOpenFeedback);
    };
  }, []);

  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);

  // Repli de la barre latérale (desktop uniquement) : réduite à une colonne
  // d'icônes. Le choix est mémorisé ; au survol, on déplie temporairement
  // pour laisser lire les libellés sans changer la préférence.
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(() => {
    try {
      return localStorage.getItem('sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [railHovered, setRailHovered] = React.useState(false);
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem('sidebar_collapsed', next ? '1' : '0'); } catch { /* stockage indisponible */ }
      return next;
    });
  }, []);
  // État visuel « réduit » : replié ET non survolé. Toutes les classes
  // ci-dessous l'appliquent via le préfixe `nav:` pour ne toucher que le
  // desktop (sur mobile, le tiroir reste pleine largeur avec ses libellés).
  const railCollapsed = sidebarCollapsed && !railHovered;

  // Track which bottom nav item is bouncing
  const [bouncingHref, setBouncingHref] = React.useState(null);
  const prevPathnameRef = React.useRef(location.pathname);
  React.useEffect(() => {
    if (prevPathnameRef.current !== location.pathname) {
      setBouncingHref(location.pathname);
      prevPathnameRef.current = location.pathname;
      const t = setTimeout(() => setBouncingHref(null), 500);
      return () => clearTimeout(t);
    }
  }, [location.pathname]);

  // Close mobile menu on navigation
  React.useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  const [isDemo, setIsDemo] = React.useState(false);
  const [showConvertModal, setShowConvertModal] = React.useState(false);

  React.useEffect(() => {
    // Supabase anonymous auth sets is_anonymous = true
    // Fallback: detect local demo user by id
    const anonymous = user?.is_anonymous === true;
    setIsDemo(!!anonymous);
  }, [user]);

  const handleConvertAccount = async (e) => {
    e.preventDefault();
    const email = e.target.email.value;
    const password = e.target.password.value;

    try {
      const { error } = await supabase.auth.updateUser({ email, password });
      if (error) throw error;

      // Comme à l'inscription (Register) : le profil fictif de la démo
      // (Électricité Moreau, SIRET et IBAN) suivait l'artisan sur ses vrais
      // devis quand il créait son compte depuis cette fenêtre (vu le 17/12).
      try {
        const { reset } = await resetDemoProfile(user.id);
        if (reset.length > 0) invalidateProfile();
        trackEvent('demo_convertie_en_compte', { via: 'fenetre_sauvegarde', profil_nettoye: reset.length });
      } catch (cleanupError) {
        console.error('Demo profile reset failed:', cleanupError);
      }

      toast.success("Compte sauvegardé ! Veuillez confirmer votre nouvel email.");
      setShowConvertModal(false);
      // Ideally we should logout or just wait? If email changes, session might be invalid until confirm.
      // But usually we can keep using the session until expiry.
      // Let's just update the state to reflect it's not "demo" anymore (visually) or just say "Done".
      // Actually, `user` object might update via the subscription.
    } catch (err) {
      toast.error("Erreur lors de la sauvegarde : " + err.message);
    }
  };

  // Nom & initiales affichés dans la barre latérale (cellule profil iOS)
  const displayName =
    profile?.company_name ||
    user?.user_metadata?.full_name ||
    (user?.email ? user.email.split('@')[0] : 'Artisan');
  const initials =
    displayName.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || 'AF';

  // Couleur d'accent système iOS
  const IOS_BLUE = '#007AFF';

  // Retours des artisans (avis, réponses) : un seul menu repliable en bas de
  // la navigation. L'administrateur, qui recevrait ses propres avis, n'a
  // pas ce menu : le pilotage de la plateforme est dans Réglages › Application.
  const admin = isAdmin(user);
  const secondaryGroup = admin ? null : {
    name: 'Retours & suivi',
    icon: MessageSquare,
    children: [
      { name: 'Donner mon avis', icon: MessageSquarePlus, onClick: () => setShowFeedback(true), title: 'Signaler un bug ou proposer une amélioration' },
      { name: 'Mes retours', href: '/app/mes-retours', icon: MessageSquare, title: 'Vos retours envoyés et nos réponses' },
    ],
  };

  // Rendu d'une entrée de la barre latérale : lien simple ou groupe repliable.
  // Un enfant peut être un lien (href) ou une action (onClick), avec badge.
  const renderNavGroup = (group) => {
    const hasChildren = !!group.children;

    if (!hasChildren) {
      const isActive = group.href === '/app'
        ? location.pathname === '/app'
        : location.pathname === group.href || location.pathname.startsWith(group.href + '/');
      return (
        <Link
          key={group.name}
          to={group.href}
          title={group.name}
          className={`flex items-center gap-3 px-3 py-2.5 text-[15px] font-medium rounded-xl transition-colors whitespace-nowrap ${railCollapsed ? 'nav:justify-center nav:px-2' : ''} ${
            isActive
              ? 'bg-[#007AFF] text-white shadow-sm'
              : 'text-gray-800 dark:text-gray-200 hover:bg-black/5 dark:hover:bg-white/10'
          }`}
        >
          <group.icon
            className="w-[22px] h-[22px] flex-shrink-0"
            style={{ color: isActive ? '#fff' : IOS_BLUE }}
          />
          <span className={`flex-1 ${railCollapsed ? 'nav:hidden' : ''}`}>{group.name}</span>
        </Link>
      );
    }

    const isChildActive = (child) => !!child.href && (
      location.pathname === child.href ||
      (!child.exact && location.pathname.startsWith(child.href + '/'))
    );
    const groupActive = group.children.some(isChildActive);
    const groupHovered = hoveredGroup === group.name;
    const groupExpanded = isHoverDevice
      ? (groupActive || groupHovered)
      : (groupActive || (expandedGroups[group.name] ?? false));
    const badgeCount = group.name === 'Devis & Factures' ? pendingCount : (group.badge || 0);
    const showBadge = badgeCount > 0;

    return (
      <div
        key={group.name}
        onMouseEnter={() => handleGroupEnter(group.name)}
        onMouseLeave={handleGroupLeave}
      >
        <button
          onClick={() => { if (!isHoverDevice) toggleGroup(group.name); }}
          title={group.name}
          className={`flex items-center gap-3 w-full px-3 py-2.5 text-[15px] font-medium rounded-xl transition-colors whitespace-nowrap ${railCollapsed ? 'nav:justify-center nav:px-2' : ''} ${
            groupActive
              ? 'bg-[#007AFF]/10 text-[#007AFF] dark:text-[#0A84FF]'
              : 'text-gray-800 dark:text-gray-200 hover:bg-black/5 dark:hover:bg-white/10'
          }`}
        >
          <span className="relative flex-shrink-0">
            <group.icon
              className="w-[22px] h-[22px]"
              style={{ color: IOS_BLUE }}
            />
            {/* Pastille de rappel quand le menu est réduit : le badge
                textuel étant masqué, on garde un point rouge visible. */}
            {showBadge && railCollapsed && (
              <span className="hidden nav:block absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-red-500 ring-2 ring-gray-100 dark:ring-[#1c1c1e]" />
            )}
          </span>
          <span className={`flex-1 text-left flex items-center gap-2 ${railCollapsed ? 'nav:hidden' : ''}`}>
            {group.name}
            {showBadge && (
              <span className="bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                {badgeCount > 9 ? '9+' : badgeCount}
              </span>
            )}
          </span>
          {groupExpanded
            ? <ChevronDown className={`w-4 h-4 text-gray-400 dark:text-gray-500 flex-shrink-0 ${railCollapsed ? 'nav:hidden' : ''}`} />
            : <ChevronRight className={`w-4 h-4 text-gray-400 dark:text-gray-500 flex-shrink-0 ${railCollapsed ? 'nav:hidden' : ''}`} />
          }
        </button>
        {groupExpanded && (
          <div className={`mt-0.5 mb-1 space-y-0.5 pl-[2.35rem] pr-1 ${railCollapsed ? 'nav:hidden' : ''}`}>
            {group.children.map(child => {
              const childActive = isChildActive(child);
              const isReceivedInvoices = child.href === '/app/received-invoices';
              const childBadge = isReceivedInvoices ? newReceivedCount : (child.badge || 0);
              const ChildTag = child.onClick ? 'button' : Link;
              const tagProps = child.onClick
                ? { type: 'button', onClick: child.onClick, title: child.title }
                : { to: child.href, title: child.title };
              return (
                <ChildTag
                  key={child.name}
                  {...tagProps}
                  className={`flex items-center gap-2.5 w-full text-left px-3 py-2 text-[14px] rounded-lg transition-colors whitespace-nowrap ${
                    childActive
                      ? 'bg-[#007AFF]/10 text-[#007AFF] dark:text-[#0A84FF] font-semibold'
                      : 'text-gray-600 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <child.icon className="w-4 h-4 flex-shrink-0" style={{ color: childActive ? IOS_BLUE : undefined }} />
                  <span className="flex-1">{child.name}</span>
                  {childBadge > 0 && (
                    <span className="ml-1.5 bg-indigo-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                      {childBadge > 9 ? '9+' : childBadge}
                    </span>
                  )}
                </ChildTag>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <ConfirmProvider>
    <div className="flex flex-col h-screen bg-gray-100 dark:bg-black overflow-hidden transition-colors duration-200 phone-rail:pl-[var(--phone-rail)] phone-rail:pr-[env(safe-area-inset-right,0px)]">
      <Toaster
        position="top-right"
        richColors
        theme={isDarkMode ? 'dark' : 'light'}
        mobileOffset={{ top: '12px', right: '12px', left: '12px' }}
        toastOptions={{
          style: {
            maxWidth: 'calc(100vw - 24px)',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          },
        }}
      />

      {/* Demo Banner */}
      {isDemo && (
        <div className="bg-gradient-to-r from-indigo-600 to-violet-600 text-white flex-shrink-0 z-[60] flex items-center justify-center gap-3 text-sm px-4 py-2 shadow-md flex-wrap">
          <span className="font-medium">🧪 Mode démo — compte <strong>Électricité Moreau</strong>, données fictives</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowConvertModal(true)}
              className="bg-white text-indigo-600 px-3 py-1 rounded-full text-xs font-bold hover:bg-gray-100 transition-colors flex items-center gap-1"
            >
              <Save className="w-3 h-3" />
              Créer mon vrai compte
            </button>
          </div>
        </div>
      )}

      {/* Convert Demo → Real Account Modal */}
      {showConvertModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-md w-full p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-900/40 rounded-xl flex items-center justify-center">
                <Save className="w-5 h-5 text-indigo-600" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">Créer votre vrai compte</h2>
                <p className="text-xs text-gray-500 dark:text-gray-400">Gratuit · Sans CB · Vos données démo seront conservées</p>
              </div>
              <button
                onClick={() => setShowConvertModal(false)}
                className="ml-auto p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label="Fermer la modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-gray-600 dark:text-gray-300 mb-5">
              Entrez un email et un mot de passe pour transformer cette session démo en compte permanent.
              Tous les devis et clients créés durant la démo seront conservés.
            </p>

            <form onSubmit={handleConvertAccount} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email professionnel</label>
                <input
                  type="email" name="email" required
                  className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-white rounded-lg px-3 py-2 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  placeholder="jean@electricite-moreau.fr"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Mot de passe (8 caractères min.)</label>
                <input
                  type="password" name="password" required minLength={8}
                  className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-800 dark:text-white rounded-lg px-3 py-2 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  placeholder="••••••••"
                />
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Un email de confirmation vous sera envoyé. Gratuit pour toujours sur l'essentiel.
              </p>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowConvertModal(false)} className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg">
                  Annuler
                </button>
                <button type="submit" className="px-5 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors">
                  Créer mon compte
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Main Container */}
      <div className="flex flex-1 overflow-hidden relative">

        {/* Overlay du menu latéral (mobile) */}
        {isMobileMenuOpen && (
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40 nav:hidden"
            onClick={() => setIsMobileMenuOpen(false)}
          />
        )}

        {/* ===== Barre latérale — style iPadOS ===== */}
        <aside
          onMouseEnter={() => { if (sidebarCollapsed) setRailHovered(true); }}
          onMouseLeave={() => setRailHovered(false)}
          className={`fixed nav:relative inset-y-0 left-0 z-[65] nav:z-50 transform ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
            } nav:translate-x-0 transition-all duration-300 ease-in-out bg-gray-100/90 dark:bg-[#1c1c1e]/90 backdrop-blur-2xl border-r border-gray-200/80 dark:border-white/10 flex flex-col w-72 max-w-[85vw] phone-rail:overflow-y-auto phone-rail:pl-[env(safe-area-inset-left,0px)] ${railCollapsed ? 'nav:w-[4.5rem]' : 'nav:w-64'}`}
        >
          {/* En-tête : logo */}
          <div className={`px-4 pt-5 pb-2 flex items-center justify-between ${railCollapsed ? 'nav:px-0 nav:justify-center' : ''}`}>
            <Link
              to="/app"
              onClick={() => setIsMobileMenuOpen(false)}
              className="flex items-center gap-2.5"
            >
              <img src="/logo-bleu.svg" alt="Logo Artisan Facile" className="w-9 h-9 rounded-xl shadow-sm flex-shrink-0" />
              <span className={`text-[22px] font-bold tracking-tight text-gray-900 dark:text-white ${railCollapsed ? 'nav:hidden' : ''}`}>Artisan Facile</span>
            </Link>
            <button
              onClick={() => setIsMobileMenuOpen(false)}
              className="nav:hidden tap-target flex items-center justify-center p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-full hover:bg-gray-200/60 dark:hover:bg-white/10"
              aria-label="Fermer le menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Recherche (champ style iOS) */}
          <div className="px-4 pt-1 pb-2">
            <button
              onClick={() => setShowSearch(true)}
              className={`flex items-center gap-2 w-full h-9 px-3 rounded-xl bg-gray-200/70 dark:bg-white/10 text-gray-500 dark:text-gray-400 text-sm hover:bg-gray-200 dark:hover:bg-white/15 transition-colors ${railCollapsed ? 'nav:justify-center nav:px-0' : ''}`}
              title="Rechercher (Ctrl+K)"
            >
              <Search className="w-4 h-4 flex-shrink-0" />
              <span className={railCollapsed ? 'nav:hidden' : ''}>Rechercher…</span>
            </button>
          </div>

          {/* Liste de navigation */}
          {/* Téléphone à l'horizontale : le pied (profil, déconnexion) ne
              laisserait que deux lignes à la liste ; tout le menu défile. */}
          <nav className="flex-1 px-3 space-y-0.5 mt-1 overflow-y-auto phone-rail:flex-none phone-rail:overflow-visible">
            {navigationGroups.map(renderNavGroup)}

            {firstSteps.active && (
              <button
                type="button"
                onClick={firstSteps.showAll}
                title="Afficher toutes les fonctions"
                className={`flex items-center gap-3 w-full px-3 py-2.5 text-[15px] font-medium rounded-xl text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10 transition-colors whitespace-nowrap ${railCollapsed ? 'nav:justify-center nav:px-2' : ''}`}
              >
                <LayoutGrid className="w-[22px] h-[22px] flex-shrink-0" />
                <span className={railCollapsed ? 'nav:hidden' : ''}>Toutes les fonctions</span>
              </button>
            )}

            {secondaryGroup && renderNavGroup(secondaryGroup)}
          </nav>

          {/* Pied : cellule profil + actions (style iOS Réglages) */}
          <div className="p-3 border-t border-gray-200/70 dark:border-white/10 space-y-2">
            {/* Réduire / agrandir la barre — desktop uniquement */}
            <button
              onClick={toggleSidebarCollapsed}
              className={`hidden nav:flex items-center gap-3 w-full px-3 py-2 text-[13px] font-medium rounded-xl text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10 transition-colors ${railCollapsed ? 'nav:justify-center nav:px-2' : ''}`}
              title={sidebarCollapsed ? 'Agrandir le menu' : 'Réduire le menu'}
            >
              {sidebarCollapsed
                ? <PanelLeftOpen className="w-5 h-5 flex-shrink-0" />
                : <PanelLeftClose className="w-5 h-5 flex-shrink-0" />
              }
              <span className={`flex-1 text-left ${railCollapsed ? 'nav:hidden' : ''}`}>
                {sidebarCollapsed ? 'Agrandir le menu' : 'Réduire le menu'}
              </span>
            </button>

            <button
              onClick={() => navigate('/app/settings')}
              className={`flex items-center gap-3 w-full p-2 rounded-2xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors text-left ${railCollapsed ? 'nav:justify-center' : ''}`}
              title="Réglages"
            >
              <div
                className="relative w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-bold flex-shrink-0 shadow-sm"
                style={{ backgroundColor: IOS_BLUE }}
              >
                {initials}
                {/* Retours artisans non lus (administrateur) : la section
                    Administration est dans les réglages. */}
                {newFeedbackCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-gray-100 dark:ring-[#1c1c1e]" />
                )}
              </div>
              <div className={`flex-1 min-w-0 ${railCollapsed ? 'nav:hidden' : ''}`}>
                <div className="text-[15px] font-semibold text-gray-900 dark:text-white truncate">{displayName}</div>
                <div className="flex items-center gap-1 text-xs">
                  <Crown className={`w-3 h-3 ${isOwner ? 'text-violet-500' : isPro ? 'text-blue-500' : 'text-gray-400'}`} />
                  <span className="text-gray-500 dark:text-gray-400">
                    Réglages · {isOwner ? 'Owner' : isPro ? 'Pro' : 'Gratuit'}
                  </span>
                </div>
              </div>
              <ChevronRight className={`w-4 h-4 text-gray-400 flex-shrink-0 ${railCollapsed ? 'nav:hidden' : ''}`} />
            </button>

            {/* Rangée d'actions rapides */}
            <div className={`flex items-center justify-around bg-gray-200/50 dark:bg-white/5 rounded-2xl p-1 ${railCollapsed ? 'nav:flex-col nav:gap-1' : ''}`}>
              <button
                onClick={() => navigate('/app/portal-messages')}
                className={`tap-target relative flex items-center justify-center p-2.5 rounded-xl transition-colors ${
                  location.pathname.startsWith('/app/portal-messages')
                    ? 'text-[#007AFF] bg-white dark:bg-white/10'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-white dark:hover:bg-white/10'
                }`}
                title="Messages clients"
                aria-label="Messages clients"
              >
                <MessageSquare className="w-5 h-5" />
                {unreadPortalMessages > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center font-bold">
                    {unreadPortalMessages > 9 ? '9+' : unreadPortalMessages}
                  </span>
                )}
              </button>
              <button
                onClick={() => navigate(USE_CASES_PATH)}
                className={`tap-target flex items-center justify-center p-2.5 rounded-xl transition-colors ${
                  location.pathname === USE_CASES_PATH
                    ? 'text-[#007AFF] bg-white dark:bg-white/10'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-white dark:hover:bg-white/10'
                }`}
                title="Que faire quand… ?"
                aria-label="Que faire quand… ?"
              >
                <Lightbulb className="w-5 h-5" />
              </button>
              <NotificationCenter />
              <button
                onClick={() => setIsDarkMode(prev => !prev)}
                className="tap-target flex items-center justify-center p-2.5 text-gray-500 dark:text-gray-400 rounded-xl hover:bg-white dark:hover:bg-white/10 transition-colors"
                title={isDarkMode ? 'Passer en mode clair' : 'Passer en mode sombre'}
                aria-label={isDarkMode ? 'Passer en mode clair' : 'Passer en mode sombre'}
              >
                {isDarkMode ? <Sun className="w-5 h-5 text-amber-400" /> : <Moon className="w-5 h-5" />}
              </button>
            </div>
            <LogoutButton onLogout={handleLogout} collapsed={railCollapsed} />
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden nav:pt-0">
          <main className="flex-1 overflow-y-auto">
            {/* En-tête mobile translucide (style iOS) */}
            <div className="sticky top-0 z-30 h-14 phone-rail:h-11 bg-gray-100/80 dark:bg-black/70 backdrop-blur-xl border-b border-gray-200/70 dark:border-white/10 flex items-center justify-between px-3 nav:hidden">
              <button
                onClick={() => setIsMobileMenuOpen(true)}
                className="p-2 text-[#007AFF] rounded-full active:bg-black/5 dark:active:bg-white/10"
                aria-label="Ouvrir le menu"
              >
                <Menu className="w-6 h-6" />
              </button>
              <h1 className="text-[17px] font-semibold text-gray-900 dark:text-white">Artisan Facile</h1>
              <div className="flex items-center gap-0.5">
                <NotificationCenter />
                <button
                  onClick={() => setShowSearch(true)}
                  className="p-2 text-[#007AFF] rounded-full active:bg-black/5 dark:active:bg-white/10"
                  title="Recherche"
                  aria-label="Recherche globale"
                >
                  <Search className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Bannière profil incomplet */}
            {profileIncomplete && !profileBannerDismissed && (
              <div className="mx-4 nav:mx-8 mt-4 flex items-center gap-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/50 rounded-xl px-4 py-3 text-sm">
                <span className="text-amber-500 text-lg flex-shrink-0">⚠️</span>
                <p className="text-amber-800 dark:text-amber-300 flex-1">
                  <span className="font-semibold">Profil incomplet —</span> vos devis n'auront pas les mentions légales obligatoires (nom d'entreprise, SIRET).{' '}
                  <Link to="/app/settings" className="underline font-semibold hover:text-amber-900 dark:hover:text-amber-200">
                    Compléter mon profil →
                  </Link>
                </p>
                <button
                  onClick={() => {
                    sessionStorage.setItem(profileBannerKey, '1');
                    setProfileBannerDismissed(true);
                  }}
                  className="tap-target flex items-center justify-center p-2 -mr-2 text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 rounded flex-shrink-0"
                  title="Masquer pour cette session"
                  aria-label="Masquer ce bandeau"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            )}

            {/* pb-36 : le dernier bouton de la page doit pouvoir remonter
                au-dessus du micro flottant (téléphone). À l'horizontale, les
                onglets sont sur le côté : le micro est plus bas, pb-24 suffit. */}
            <div className="p-4 nav:p-8 pb-36 phone-rail:pb-24 nav:pb-8">
              <Outlet />
            </div>
          </main>

          {showTestPanel && <TestModePanel onClose={() => setShowTestPanel(false)} />}

          {/* Bannière mode test en bas de l'écran */}
          {isTestMode && !showTestPanel && (
            <button
              onClick={() => setShowTestPanel(true)}
              className="fixed bottom-20 phone-rail:bottom-4 nav:bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold rounded-full shadow-lg transition-colors"
            >
              <FlaskConical className="w-4 h-4" />
              MODE TEST ACTIF
              {capturedEmails.length > 0 && (
                <span className="bg-white text-amber-600 text-xs font-bold px-1.5 py-0.5 rounded-full">
                  {capturedEmails.length}
                </span>
              )}
            </button>
          )}


          {/* Micro flottant — absent de l'accueil, qui a déjà son gros bouton
              « Dicter » (même pipeline vocal). */}
          {/* Premiers pas : masqué, il recouvrait le choix du client sur
              téléphone (le devis a son propre bouton « Dicter une ligne »). */}
          {location.pathname !== '/app' && !firstSteps.active && <VoiceRecorderButton />}

          {/* Accueil : menu « Créer » (devis, client, RDV, rapport), aussi sur
              ordinateur — l'accueil n'a pas d'autre bouton de création. */}
          {/* Premiers pas : l'accueil a déjà ses deux boutons, et celui-ci
              recouvrait « Essayer avec un exemple » sur téléphone. */}
          {location.pathname === '/app' && !firstSteps.active && <QuickCreateMenu />}

          {/* Contextual FAB — mobile only, action principale de la page courante */}
          {(() => {
            const FAB_ACTIONS = {
              '/app/clients':       { label: 'Nouveau client',  to: '/app/clients/new' },
              '/app/devis':         { label: 'Nouveau devis',   to: '/app/devis/new' },
              '/app/interventions': { label: 'Nouveau rapport', to: '/app/interventions/new' },
              '/app/agenda':        { label: 'Nouveau RDV',     to: '/app/agenda?new=1' },
              '/app/inventory':     { label: 'Nouvel article',  to: '/app/inventory?new=1' },
              '/app/procurement':   { label: 'Ajouter un article', to: '/app/procurement?new=1' },
            };
            const fab = FAB_ACTIONS[location.pathname];
            if (!fab) return null;
            return (
              <button
                onClick={() => navigate(fab.to)}
                className="fixed bottom-[4.5rem] phone-rail:bottom-4 left-4 phone-rail:left-[calc(var(--phone-rail)+1rem)] z-40 nav:hidden flex items-center gap-2 pl-3 pr-4 py-3 text-white rounded-full shadow-lg transition-all active:scale-95 bg-[#007AFF] hover:bg-[#0066d6]"
                aria-label={fab.label}
              >
                <Plus className="w-5 h-5 shrink-0" />
                <span className="text-sm font-semibold">{fab.label}</span>
              </button>
            );
          })()}
        </div>
      </div>

      {/* Palette de recherche globale (Cmd+K / Ctrl+K) */}
      <SearchPalette isOpen={showSearch} onClose={() => setShowSearch(false)} />

      {/* Keyboard Shortcuts Help Modal */}
      <KeyboardShortcutsHelp open={showShortcuts} onClose={() => setShowShortcuts(false)} />

      {/* Donner mon avis — recueil des retours artisans */}
      <FeedbackModal isOpen={showFeedback} onClose={() => setShowFeedback(false)} />

      {/* Barre d'onglets mobile — translucide style iOS. Téléphone à
          l'horizontale (phone-rail) : colonne à gauche, pour ne pas prendre
          64 px sur les ~390 px de hauteur. */}
      <div className="fixed bottom-0 left-0 right-0 bg-white/80 dark:bg-[#1c1c1e]/80 backdrop-blur-xl border-t border-gray-200/70 dark:border-white/10 z-50 nav:hidden flex justify-around items-center h-16 pb-safe safe-area-bottom phone-rail:top-0 phone-rail:right-auto phone-rail:h-auto phone-rail:w-[var(--phone-rail)] phone-rail:flex-col phone-rail:border-t-0 phone-rail:border-r phone-rail:pl-[env(safe-area-inset-left,0px)]">
        {mobileNavItems.map((item) => {
          const isActive = item.href === '/app'
            ? location.pathname === '/app'
            : location.pathname === item.href || location.pathname.startsWith(item.href + '/');
          return (
            <Link
              key={item.id}
              to={item.href}
              className={`flex flex-col items-center justify-center w-full h-full gap-0.5 ${isActive ? 'text-[#007AFF]' : 'text-gray-500 dark:text-gray-400'
                }`}
            >
              <item.icon className={`w-6 h-6 ${bouncingHref === item.href ? 'animate-nav-bounce' : ''}`} />
              <span className={`text-[11px] min-[380px]:text-xs phone-rail:text-[10px] max-w-full truncate px-0.5 ${isActive ? 'font-semibold' : 'font-medium'}`}>{item.name}</span>
            </Link>
          );
        })}

        <button
          onClick={() => setIsMobileMenuOpen(true)}
          className={`flex flex-col items-center justify-center w-full h-full gap-0.5 ${isMobileMenuOpen ? 'text-[#007AFF]' : 'text-gray-500 dark:text-gray-400'
            }`}
        >
          <Menu className="w-6 h-6" />
          <span className="text-[11px] min-[380px]:text-xs phone-rail:text-[10px] font-medium">Plus</span>
        </button>
      </div>
    </div>
    </ConfirmProvider>
  );
};

export default Layout;
