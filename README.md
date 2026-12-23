# OS Geladeira 🧊

🎭 O Robin Bug cria. 🤖 O Bugzinho explica. 💻 Você usa de graça.

O **OS Geladeira** é um aplicativo Android gratuito para **técnicos de refrigeração** organizarem o trabalho pelo celular: ordens de serviço, estoque de geladeiras e peças, caixa do dia/semana/mês/ano, rotas com km e combustível, e PDF da OS para enviar ao cliente.

Meu plano maligno? Você não pagar nada.

> Aprendi uma coisa! Vem que eu te mostro. — Bugzinho

## Status atual: código-fonte publicado, download em preparação 🚧

O código-fonte da versão **1.6.3** está aqui, aberto e gratuito. O **APK para baixar ainda não foi publicado**: ele vem depois do build a partir desta cópia limpa, dos testes em celular real e da assinatura com chave própria. Quando estiver pronto e testado, o download aparece na página **Releases** deste repositório — sem prometer data, para não entregar nada quebrado.

Esta é a **versão genérica**: nenhum dado de cliente ou empresa real vem no aplicativo. Os 5 atendimentos e as peças de **EXEMPLO (fictício)** servem só para aprender a usar e podem ser apagados em Configurações → Exemplos.

## 🎭 O Bug apresenta: o que o aplicativo faz

- **Atendimentos (OS):** conserto, diagnóstico, garantia, compra e venda, com status, busca, fotos, assinatura do cliente na tela e diagnóstico rápido por peças.
- **Cliente e aparelho:** nome, telefone/WhatsApp, documento, endereço com CEP, tipo/marca/modelo/nº de série da geladeira.
- **Valores:** peças, mão de obra, deslocamento, desconto, total automático, forma de pagamento e garantia em dias.
- **PDF da OS** com os dados da sua empresa (você cadastra em Configurações), peças, totais, fotos e termos de garantia — pronto para compartilhar no WhatsApp.
- **Estoque:** geladeiras por situação (com defeito, em reforma, pronta, vendida, sucata) e peças com quantidade, custo e preço de venda; usar peça do estoque baixa a quantidade sozinho.
- **Caixa:** bruto, gastos e líquido por dia, semana, mês ou ano, com gráfico e categorias (consertos, diagnósticos, vendas, sucata, combustível, despesas).
- **Rotas:** distância, tempo, km de ida e volta e custo de combustível até o endereço do cliente, mapa com a rota e medição dos km rodados pelo GPS.
- **Sem internet:** o trabalho do dia a dia funciona offline; os dados ficam no celular. Internet só para rota/mapa, CEP e a nuvem opcional.
- **Nuvem opcional (Supabase):** dois ou mais celulares da equipe com os mesmos dados. Cada empresa cria o **seu próprio** projeto gratuito — nenhum projeto vem embutido. Guia: [`docs/NUVEM-SUPABASE.md`](docs/NUVEM-SUPABASE.md).
- **Backup:** exportar e importar tudo em arquivo `.json`.

## 🤖 O Bugzinho explica: passo a passo

1. Abra o aplicativo e veja os itens marcados **EXEMPLO (fictício)** — abra cada um para entender as telas. Depois apague em **Configurações → Exemplos**.
2. Em **Configurações**, cadastre o nome da sua empresa/técnico, telefone e garantia padrão. É isso que sai no PDF.
3. Toque em **+ Novo atendimento**, escolha o tipo (conserto, diagnóstico, garantia, compra ou venda) e preencha cliente, aparelho e defeito.
4. Adicione as peças (do estoque ou avulsas) e a mão de obra: o total se calcula sozinho.
5. Se for na casa do cliente, use o botão de rota para calcular km e combustível e somar o deslocamento.
6. Ao terminar, toque em **Enviar PDF** para mandar a OS pronta no WhatsApp do cliente.
7. No fim do dia, abra a aba **Caixa** e veja quanto entrou, quanto gastou e quanto sobrou.

Sem vergonha de perguntar: ninguém nasce sabendo. 💙

## Avisos importantes

- Só para **Android**. A rota, o mapa e o CEP precisam de internet; o resto funciona sem.
- O endereço do cliente é enviado a serviços de mapa/rota (OpenStreetMap/OSRM, ou TomTom se você colar sua chave gratuita) e o CEP ao ViaCEP — veja [`PRIVACY.md`](PRIVACY.md).
- **Desinstalar o aplicativo apaga os dados do celular.** Faça backup (exportar `.json`) de vez em quando, ou ligue a nuvem no seu próprio projeto.
- Trânsito em tempo real só com chave gratuita da TomTom, que cada pessoa cria e cola nas Configurações. Sem ela, a rota vem do OpenStreetMap, sem trânsito ao vivo.
- O preço do combustível é o que você digita nas Configurações (não há fonte automática confiável no Brasil).

## Para quem quer compilar

Precisa de Node.js e Android Studio (Java e Android SDK dele):

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File .\build-apk.ps1
```

O script gera a parte web (`www/app.js` e `www/app.css`, que não ficam no repositório), sincroniza o Capacitor e compila o APK de debug em `android\app\build\outputs\apk\debug\`. Para a versão de lançamento é preciso assinar com chave própria (fora do repositório) — veja [`docs/PENDENCIAS-PUBLICACAO.md`](docs/PENDENCIAS-PUBLICACAO.md).

Estrutura: `src/` (telas, PDF, rota, mapa, sincronização), `www/` (página e estilos), `android/` (projeto Capacitor), `supabase/setup.sql` (preparação da nuvem opcional).

## Licença

O código do OS Geladeira é **MIT** — veja [`LICENSE`](LICENSE). O nome Robin Bug, o personagem e as artes não estão incluídos nessa licença. Componentes de terceiros mantêm as próprias licenças, listadas em [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Problemas e sugestões

Achou um erro ou tem uma ideia? Abra uma conversa na aba **Issues** deste repositório, contando o modelo do celular e o que aconteceu (sem dados de clientes, por favor).

🌎 Vamos fazer do mundo um BUG melhor!
