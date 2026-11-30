-- ───────────────────────────────────────────────────────────────────────────
-- Segurança: RLS habilitado em TODAS as tabelas sem políticas permissivas.
-- Resultado: as chaves públicas do Supabase (anon/authenticated via PostgREST)
-- não conseguem ler nem escrever nada. Todo acesso passa pelo servidor Next.js,
-- que conecta diretamente ao Postgres com credenciais privadas e aplica
-- autenticação/autorização na aplicação.
-- ───────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;
--> statement-breakpoint

-- Configurações da agência são linha única.
ALTER TABLE "agency_settings" ADD CONSTRAINT "agency_settings_singleton" CHECK ("id" = 1);
--> statement-breakpoint
INSERT INTO "agency_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- updated_at automático.
CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%1$s_updated_at ON public.%1$I', r.table_name);
    EXECUTE format('CREATE TRIGGER trg_%1$s_updated_at BEFORE UPDATE ON public.%1$I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', r.table_name);
  END LOOP;
END $$;
