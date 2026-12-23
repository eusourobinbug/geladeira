# Ligar a nuvem: a equipe com os mesmos dados

Com a nuvem ligada, tudo que um celular salva (atendimentos, estoque de geladeiras, peças, configurações, fotos e assinaturas)
aparece no outro em poucos segundos. Sem internet o app continua funcionando e envia tudo quando a internet voltar.

Usa o **Supabase**, que tem plano grátis sem cartão de crédito (500 MB de dados e 1 GB de fotos).
Faça uma vez só, uns 10 minutos, de preferência no computador.

## 1. Criar a conta e o projeto

1. Entre em **https://supabase.com** e clique em **Start your project**. Dá para entrar com uma conta do GitHub ou com e-mail.
2. Clique em **New project**:
   - **Name:** `os-geladeira`
   - **Database Password:** crie uma senha forte e **guarde** (o app não usa essa senha, mas o Supabase pode pedir depois).
   - **Region:** *South America (São Paulo)*.
   - Plano: **Free**.
3. Espere uns 2 minutos até o projeto ficar pronto.

## 2. Preparar o banco (copiar e colar)

1. No menu da esquerda, abra **SQL Editor** e depois **New query**.
2. Abra o arquivo `supabase/setup.sql` deste repositório (no Bloco de Notas), copie **tudo** e cole no editor.
3. Clique em **Run**. Tem que aparecer "Success. No rows returned".

## 3. Criar o login da empresa (um só para a equipe)

1. Menu **Authentication** → **Users** → **Add user** → **Create new user**.
2. Coloque um e-mail (pode ser o da oficina) e uma senha.
3. Marque **Auto Confirm User** e clique em **Create user**.

Todos os celulares da equipe vão entrar com **esse mesmo e-mail e senha**.

## 4. Pegar o endereço e a chave do projeto

1. Clique em **Connect** no topo do projeto, ou vá em **Project Settings** → **API Keys** / **Data API**.
2. Copie:
   - **Project URL**: algo como `https://abcdxyz.supabase.co`
   - **anon public key** (começa com `eyJ...`) ou **publishable key** (começa com `sb_publishable_...`). Qualquer uma das duas serve.
   - **Nunca use a `service_role` / `secret key`** no app.

Dica: mande esses dois textos para você mesmo no WhatsApp, assim fica fácil colar no celular.

## 5. Conectar os celulares

A versão pública **não traz nenhum projeto embutido**: cada empresa usa o seu.
Em cada celular: **Configurações (⚙) → Nuvem** → abra **Avançado**, cole o **Project URL** e a **chave anon/publishable** do passo 4, digite o e-mail e a senha do passo 3 → **Conectar**.

- Comece pelo celular que **já tem mais dados**. O que estiver nele sobe para a nuvem.
- Depois conecte o outro. Ele recebe tudo da nuvem e manda o que tiver só nele. Nada é apagado.
- O ícone ☁ no topo mostra a situação: verde é em dia, azul é sincronizando, laranja é problema (toque para ver).

## Bom saber

- **Quem tem a senha vê tudo.** Use uma senha boa e não espalhe.
- Se os dois mexerem **no mesmo atendimento ao mesmo tempo**, fica a última versão salva. Em atendimentos diferentes não tem problema.
- Os números de OS não se repetem entre os celulares quando há internet. Sem internet, o número vem do próprio celular; se der repetido, troque na ficha.
- Os **exemplos** (9001 a 9005) ficam só em cada celular e não sobem.
- No plano grátis, o Supabase **pausa o projeto após 7 dias sem nenhum uso**. Usando todo dia isso não acontece. Se pausar, entre em supabase.com e clique em **Restore**.
- Para desligar a nuvem num celular: Configurações → Nuvem → **Desconectar** (os dados continuam no celular).
