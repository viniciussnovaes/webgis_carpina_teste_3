-- ════════════════════════════════════════════════════════════════════
--  WebGIS Carpina — controle de acesso (Supabase)
--
--  Execute este arquivo inteiro no Supabase: SQL Editor → New query → Run.
--  Pode ser executado mais de uma vez (é idempotente).
--
--  Fluxo:
--    1. Pessoa preenche "Solicitar acesso" em login.html → conta criada
--       com status 'pendente'.
--    2. Administrador aprova/recusa/bloqueia em admin.html.
--    3. Só usuários 'aprovado' conseguem baixar as camadas (bucket privado
--       'camadas', protegido por RLS no próprio servidor).
-- ════════════════════════════════════════════════════════════════════

-- ── Tipos ────────────────────────────────────────────────────────────
do $$ begin
  create type public.status_acesso as enum ('pendente','aprovado','recusado','bloqueado');
exception when duplicate_object then null; end $$;

-- ── Perfis (um por usuário do Supabase Auth) ─────────────────────────
create table if not exists public.perfis (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null,
  nome          text not null,
  orgao         text,
  cargo         text,
  telefone      text,
  motivo        text,
  status        public.status_acesso not null default 'pendente',
  papel         text not null default 'usuario' check (papel in ('usuario','admin')),
  criado_em     timestamptz not null default now(),
  decidido_em   timestamptz,
  decidido_por  uuid references auth.users(id) on delete set null,
  ultimo_acesso timestamptz
);
create index if not exists perfis_status_idx on public.perfis(status);
alter table public.perfis add column if not exists mestre boolean not null default false;

-- ── Administradores mestre ──────────────────────────────────────────
-- Contas sempre aprovadas e administradoras: ninguém pelo site consegue
-- bloquear, recusar ou rebaixar. Só se altera por aqui (SQL Editor).
create table if not exists public.admins_mestre (
  email text primary key check (email = lower(email))
);
insert into public.admins_mestre (email) values ('v.viniciuspires96@gmail.com')
on conflict (email) do nothing;

create or replace function public.eh_email_mestre(p_email text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.admins_mestre where email = lower(p_email));
$$;

-- Qualquer UPDATE num perfil mestre mantém aprovado + admin.
create or replace function public.proteger_mestre()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.mestre or public.eh_email_mestre(new.email) then
    new.mestre := true;
    new.status := 'aprovado';
    new.papel  := 'admin';
  end if;
  return new;
end $$;

drop trigger if exists proteger_mestre on public.perfis;
create trigger proteger_mestre
  before update on public.perfis
  for each row execute function public.proteger_mestre();

-- ── Log de auditoria ────────────────────────────────────────────────
create table if not exists public.log_acessos (
  id         bigint generated always as identity primary key,
  usuario    uuid references auth.users(id) on delete set null,
  email      text,
  evento     text not null,
  detalhe    text,
  criado_em  timestamptz not null default now()
);
create index if not exists log_acessos_criado_idx on public.log_acessos(criado_em desc);

-- ── Funções auxiliares ──────────────────────────────────────────────
create or replace function public.eh_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.perfis
                where id = auth.uid() and papel = 'admin' and status = 'aprovado');
$$;

create or replace function public.eh_aprovado()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.perfis
                where id = auth.uid() and status = 'aprovado');
$$;

-- Cria o perfil 'pendente' quando alguém se cadastra.
-- Status e papel NUNCA vêm dos metadados enviados pelo navegador.
create or replace function public.criar_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  mestre boolean := public.eh_email_mestre(new.email);
begin
  insert into public.perfis (id, email, nome, orgao, cargo, telefone, motivo,
                             status, papel, mestre, decidido_em)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(trim(m->>'nome'), ''), split_part(new.email, '@', 1)), 120),
    left(nullif(trim(m->>'orgao'), ''), 120),
    left(nullif(trim(m->>'cargo'), ''), 120),
    left(nullif(trim(m->>'telefone'), ''), 30),
    left(nullif(trim(m->>'motivo'), ''), 1000),
    case when mestre then 'aprovado' else 'pendente' end::public.status_acesso,
    case when mestre then 'admin' else 'usuario' end,
    mestre,
    case when mestre then now() end
  )
  on conflict (id) do nothing;
  insert into public.log_acessos (usuario, email, evento)
  values (new.id, new.email, 'solicitacao');
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario
  after insert on auth.users
  for each row execute function public.criar_perfil();

-- ── RLS ─────────────────────────────────────────────────────────────
alter table public.perfis      enable row level security;
alter table public.log_acessos enable row level security;

-- Cada usuário lê o próprio perfil; admin lê todos.
-- Não há políticas de INSERT/UPDATE/DELETE: alterações só pelas funções abaixo.
drop policy if exists perfis_leitura on public.perfis;
create policy perfis_leitura on public.perfis
  for select to authenticated
  using (id = auth.uid() or public.eh_admin());

drop policy if exists log_leitura_admin on public.log_acessos;
create policy log_leitura_admin on public.log_acessos
  for select to authenticated
  using (public.eh_admin());

revoke insert, update, delete on public.perfis, public.log_acessos from anon, authenticated;
revoke all on public.perfis, public.log_acessos from anon;

-- ── RPCs usadas pelo site ───────────────────────────────────────────

-- Chamada a cada abertura do sistema (index/admin). Registra o acesso e devolve o perfil.
create or replace function public.registrar_acesso()
returns public.perfis language plpgsql security definer set search_path = public as $$
declare p public.perfis;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select * into p from public.perfis where id = auth.uid();
  if not found then raise exception 'perfil inexistente'; end if;
  if p.status = 'aprovado' then
    update public.perfis set ultimo_acesso = now() where id = p.id returning * into p;
    insert into public.log_acessos (usuario, email, evento) values (p.id, p.email, 'acesso');
  else
    insert into public.log_acessos (usuario, email, evento, detalhe)
    values (p.id, p.email, 'acesso_negado', p.status::text);
  end if;
  return p;
end $$;

create or replace function public.registrar_saida(p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.log_acessos (usuario, email, evento, detalhe)
  select id, email, 'logout', left(p_motivo, 60) from public.perfis where id = auth.uid();
end $$;

-- Lista completa para o painel administrativo (inclui dados do Auth).
create or replace function public.admin_listar_usuarios()
returns table (
  id uuid, email text, nome text, orgao text, cargo text, telefone text, motivo text,
  status public.status_acesso, papel text, criado_em timestamptz, decidido_em timestamptz,
  decidido_por_email text, ultimo_acesso timestamptz, email_confirmado boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'acesso negado'; end if;
  return query
    select p.id, p.email, p.nome, p.orgao, p.cargo, p.telefone, p.motivo,
           p.status, p.papel, p.criado_em, p.decidido_em,
           d.email, p.ultimo_acesso, (u.email_confirmed_at is not null)
    from public.perfis p
    join auth.users u on u.id = p.id
    left join public.perfis d on d.id = p.decidido_por
    order by (p.status = 'pendente') desc, p.criado_em desc;
end $$;

create or replace function public.admin_definir_status(p_usuario uuid, p_status public.status_acesso)
returns void language plpgsql security definer set search_path = public as $$
declare alvo text;
begin
  if not public.eh_admin() then raise exception 'acesso negado'; end if;
  if p_usuario = auth.uid() then raise exception 'você não pode alterar o próprio status'; end if;
  if exists(select 1 from public.perfis where id = p_usuario and mestre) then
    raise exception 'o administrador mestre não pode ser alterado';
  end if;
  update public.perfis
     set status = p_status, decidido_em = now(), decidido_por = auth.uid()
   where id = p_usuario
  returning email into alvo;
  if alvo is null then raise exception 'usuário não encontrado'; end if;
  insert into public.log_acessos (usuario, email, evento, detalhe)
  values (auth.uid(), (select email from public.perfis where id = auth.uid()),
          'status_' || p_status::text, alvo);
end $$;

create or replace function public.admin_definir_papel(p_usuario uuid, p_papel text)
returns void language plpgsql security definer set search_path = public as $$
declare alvo text;
begin
  if not public.eh_admin() then raise exception 'acesso negado'; end if;
  if p_usuario = auth.uid() then raise exception 'você não pode alterar o próprio papel'; end if;
  if p_papel not in ('usuario','admin') then raise exception 'papel inválido'; end if;
  if exists(select 1 from public.perfis where id = p_usuario and mestre) then
    raise exception 'o administrador mestre não pode ser alterado';
  end if;
  update public.perfis set papel = p_papel where id = p_usuario and status = 'aprovado'
  returning email into alvo;
  if alvo is null then raise exception 'só usuários aprovados podem virar administradores'; end if;
  insert into public.log_acessos (usuario, email, evento, detalhe)
  values (auth.uid(), (select email from public.perfis where id = auth.uid()),
          'papel_' || p_papel, alvo);
end $$;

-- Funções: ninguém anônimo executa; usuários logados só as RPCs.
revoke all on public.admins_mestre from anon, authenticated;
alter table public.admins_mestre enable row level security;
revoke execute on function public.eh_email_mestre(text), public.proteger_mestre()
  from public, anon, authenticated;
revoke execute on function public.eh_admin(), public.eh_aprovado(), public.criar_perfil(),
  public.registrar_acesso(), public.registrar_saida(text), public.admin_listar_usuarios(),
  public.admin_definir_status(uuid, public.status_acesso), public.admin_definir_papel(uuid, text)
  from public, anon;
grant execute on function public.eh_admin(), public.eh_aprovado(),
  public.registrar_acesso(), public.registrar_saida(text), public.admin_listar_usuarios(),
  public.admin_definir_status(uuid, public.status_acesso), public.admin_definir_papel(uuid, text)
  to authenticated;

-- ── Storage: bucket PRIVADO com as camadas ──────────────────────────
insert into storage.buckets (id, name, public)
values ('camadas', 'camadas', false)
on conflict (id) do update set public = false;

drop policy if exists "camadas: leitura por aprovados" on storage.objects;
create policy "camadas: leitura por aprovados" on storage.objects
  for select to authenticated
  using (bucket_id = 'camadas' and public.eh_aprovado());

-- Upload/alteração dos arquivos: apenas pelo painel do Supabase (service role).

-- ── Aplica a regra de mestre a contas que já existem ────────────────
update public.perfis
   set mestre = true, status = 'aprovado', papel = 'admin',
       decidido_em = coalesce(decidido_em, now())
 where public.eh_email_mestre(email);

-- ════════════════════════════════════════════════════════════════════
--  PRIMEIRO ADMINISTRADOR — rode DEPOIS de solicitar acesso em login.html
--  e confirmar o e-mail (troque o endereço se necessário):
--
--  update public.perfis set status = 'aprovado', papel = 'admin',
--         decidido_em = now()
--   where email = 'vinicius.pires@tpfe.com.br';
-- ════════════════════════════════════════════════════════════════════
