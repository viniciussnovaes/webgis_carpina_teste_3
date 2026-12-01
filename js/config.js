/* ══════════════════════════════════════════════════════════
   CONFIGURAÇÃO DO SUPABASE
   Supabase → Project Settings → API:
     - Project URL           → SUPABASE_URL
     - anon / public key     → SUPABASE_ANON_KEY
   A chave "anon" é pública por definição (vai para o navegador);
   a proteção real está nas políticas RLS de supabase/setup.sql.
   NUNCA coloque aqui a chave "service_role".
   ══════════════════════════════════════════════════════════ */
window.WG_CONFIG={
  EXIGIR_LOGIN:false,            // false = mapa abre direto, camadas lidas de ./dados/camadas/ (sem Supabase)
  SUPABASE_URL:'https://hingwcyebykdbjdlpctc.supabase.co',
  SUPABASE_ANON_KEY:'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhpbmd3Y3llYnlrZGJqZGxwY3RjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMyNzcyMjcsImV4cCI6MjEwODg1MzIyN30.dF6t6e2w2mWt-P_2kt60_USJlWS01oG4xHdZfgqXZL8',
  BUCKET:'camadas',              // bucket privado com os .geojson
  INATIVIDADE_MIN:30,            // encerra a sessão após N minutos sem uso
  REVALIDAR_MIN:5                // reconsulta o status (bloqueio) a cada N minutos
};
