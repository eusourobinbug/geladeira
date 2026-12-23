-- OS Geladeira: preparação do Supabase para sincronizar vários celulares.
-- Cole tudo no SQL Editor do Supabase e clique em "Run". Pode rodar mais de uma vez sem problema.

-- 1) Tabela onde cada OS, peça e a configuração ficam guardadas
create table if not exists public.registros (
  conta uuid not null default auth.uid(),
  tipo text not null,                 -- 'os', 'peca' ou 'config'
  id text not null,
  dados jsonb,
  apagado boolean not null default false,
  atualizado_em timestamptz not null default clock_timestamp(),
  primary key (conta, tipo, id)
);
create index if not exists registros_conta_atualizado on public.registros (conta, atualizado_em);

-- hora da última mudança sempre marcada pelo servidor
create or replace function public.tocar_atualizado() returns trigger
language plpgsql as $$
begin
  new.atualizado_em := clock_timestamp();
  return new;
end $$;
drop trigger if exists registros_tocar on public.registros;
create trigger registros_tocar before insert or update on public.registros
  for each row execute function public.tocar_atualizado();

-- só quem entrou com a conta vê e mexe nos dados dela
alter table public.registros enable row level security;
drop policy if exists "registros da conta" on public.registros;
create policy "registros da conta" on public.registros
  for all to authenticated
  using (conta = auth.uid())
  with check (conta = auth.uid());

-- permissão explícita para usuários logados (alguns projetos novos não dão por padrão)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.registros to authenticated;

-- 2) Contador para o número da OS não repetir entre os celulares
create table if not exists public.contadores (
  conta uuid primary key default auth.uid(),
  ultimo integer not null default 0
);
alter table public.contadores enable row level security;
drop policy if exists "contador da conta" on public.contadores;
create policy "contador da conta" on public.contadores
  for all to authenticated
  using (conta = auth.uid())
  with check (conta = auth.uid());

grant select, insert, update, delete on public.contadores to authenticated;

create or replace function public.proximo_numero(minimo integer) returns integer
language plpgsql security invoker as $$
declare n integer;
begin
  insert into public.contadores (conta, ultimo) values (auth.uid(), greatest(minimo, 1))
  on conflict (conta) do update set ultimo = greatest(public.contadores.ultimo + 1, minimo)
  returning ultimo into n;
  return n;
end $$;
grant execute on function public.proximo_numero(integer) to authenticated;

-- 3) Avisar os celulares na hora quando algo muda (tempo real)
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'registros') then
    alter publication supabase_realtime add table public.registros;
  end if;
end $$;

-- 4) Pasta privada para fotos, assinaturas e logo
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false)
on conflict (id) do nothing;

drop policy if exists "fotos ler" on storage.objects;
drop policy if exists "fotos enviar" on storage.objects;
drop policy if exists "fotos trocar" on storage.objects;
drop policy if exists "fotos apagar" on storage.objects;
create policy "fotos ler" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos trocar" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
