-- ──────────────────────────────────────────────────────────────────────────────
-- Origine des clients : par quel canal le client a connu l'artisan.
--
-- Renseignée d'un appui à la création du client (fiche complète ou création
-- rapide depuis un devis), elle alimente le tableau « D'où viennent vos
-- clients » de la page Clients : nombre de clients, clients qui ont signé et
-- chiffre signé par canal. L'artisan voit ainsi quel canal (Google, site,
-- réseaux sociaux, bouche-à-oreille…) lui rapporte vraiment des chantiers.
--
-- NULL : origine non renseignée (tous les clients créés avant cette colonne,
-- imports, création par dictée). Les valeurs sont celles de
-- src/utils/acquisitionSource.js.
-- ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS acquisition_source text;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'clients_acquisition_source_check'
          AND conrelid = 'public.clients'::regclass
    ) THEN
        ALTER TABLE public.clients
            ADD CONSTRAINT clients_acquisition_source_check
            CHECK (acquisition_source IS NULL OR acquisition_source IN (
                'google', 'website', 'social', 'referral', 'partner', 'directory', 'signage', 'other'
            ));
    END IF;
END $$;

COMMENT ON COLUMN public.clients.acquisition_source IS
    'Canal par lequel le client a connu l''artisan (google, website, social, referral, partner, directory, signage, other). NULL = non renseigné.';
