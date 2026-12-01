-- Acerto mensal entre os sócios da Mayway (aplicada em 01/12/2026)
create table public.prem_socios(
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  pix_tipo text,
  pix_chave text,
  ativo boolean not null default true,
  ordem int not null default 0,
  created_at timestamptz not null default now()
);

create table public.prem_acerto_despesas(
  id uuid primary key default gen_random_uuid(),
  competencia date not null check (extract(day from competencia)=1),
  descricao text not null,
  categoria text,
  valor numeric(14,2) not null check (valor > 0),
  data date,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.prem_acerto_despesas(competencia);

create table public.prem_acertos(
  competencia date primary key check (extract(day from competencia)=1),
  imposto_pct numeric(6,3) not null check (imposto_pct >= 0 and imposto_pct < 100),
  receita numeric(14,2) not null,
  comissoes_ind numeric(14,2) not null default 0,
  imposto numeric(14,2) not null,
  despesas numeric(14,2) not null,
  resultado numeric(14,2) not null,
  qtd_ordens int not null default 0,
  partes jsonb not null,            -- [{socio_id,nome,pix_tipo,pix_chave,valor,pago_em,pago_por}]
  fechado_em timestamptz not null default now(),
  fechado_por uuid default auth.uid(),
  fechado_por_email text
);

alter table public.prem_config add column if not exists acerto_imposto_pct numeric(6,3) not null default 6;

-- mês fechado não aceita despesa nova, alterada ou apagada
create or replace function public.prem_acerto_despesa_trava() returns trigger
language plpgsql set search_path = public as $$
begin
  if exists(select 1 from public.prem_acertos a where a.competencia = coalesce(new.competencia, old.competencia))
     or (tg_op='UPDATE' and exists(select 1 from public.prem_acertos a where a.competencia = old.competencia)) then
    raise exception 'O acerto deste mês já foi fechado. Reabra o acerto para mexer nas despesas.';
  end if;
  return coalesce(new, old);
end $$;
create trigger prem_acerto_despesa_trava before insert or update or delete on public.prem_acerto_despesas
  for each row execute function public.prem_acerto_despesa_trava();

alter table public.prem_socios enable row level security;
alter table public.prem_acerto_despesas enable row level security;
alter table public.prem_acertos enable row level security;
create policy prem_socios_admin on public.prem_socios for all to authenticated
  using ((select prem_is_admin())) with check ((select prem_is_admin()));
create policy prem_acerto_despesas_admin on public.prem_acerto_despesas for all to authenticated
  using ((select prem_is_admin())) with check ((select prem_is_admin()));
create policy prem_acertos_admin on public.prem_acertos for all to authenticated
  using ((select prem_is_admin())) with check ((select prem_is_admin()));

insert into public.prem_socios(nome, ordem) values ('Leandro', 1), ('Mayara', 2);

-- este projeto não concede acesso automático a tabelas novas: libera para usuários logados (o RLS restringe a admin)
grant select, insert, update, delete on public.prem_socios, public.prem_acerto_despesas, public.prem_acertos to authenticated, service_role;
revoke all on public.prem_socios, public.prem_acerto_despesas, public.prem_acertos from anon;
