-- ──────────────────────────────────────────────────────────────────────────────
-- Pilote automatique : prise de nouvelles d'un ancien client.
--
-- Six mois (ou un an) après son dernier chantier, l'appli propose un message
-- pour savoir si tout va bien et rester en tête pour le prochain projet.
-- Désactivé par défaut : l'artisan l'active dans les réglages du pilote
-- (autopilot_settings.checkins, checkin_months = 6 ou 12 ; modèle du message
-- dans checkin_subject / checkin_body). Soumis au feu vert comme les relances
-- en mode « après vérification ». Trois par jour au plus.
--
-- Le journal du pilote accepte ce nouveau type d'action. Tant que cette
-- migration n'est pas passée, l'Edge Function ne peut pas poser son verrou
-- pour ce type : aucune prise de nouvelles ne part.
-- ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.autopilot_actions DROP CONSTRAINT IF EXISTS autopilot_actions_kind_check;
ALTER TABLE public.autopilot_actions
    ADD CONSTRAINT autopilot_actions_kind_check
    CHECK (kind IN ('quote_followup', 'invoice_reminder', 'review_request', 'client_checkin', 'summary'));
