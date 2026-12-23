# Privacidade — OS Geladeira

- **Dados no aparelho:** atendimentos, clientes, estoque, caixa, fotos e
  assinaturas ficam no armazenamento do próprio celular (IndexedDB). O
  Robin Bug não recebe esses dados.
- **Exemplos fictícios:** os itens marcados EXEMPLO (fictício) são inventados
  para aprender a usar e não sobem para a nuvem.
- **Rota e mapa (com internet):** ao calcular rota, o endereço de saída e o
  do cliente são enviados ao OpenStreetMap (Nominatim/OSRM) ou, se você
  colar sua chave, à TomTom. O CEP digitado é consultado no ViaCEP. A
  posição do GPS é usada no aparelho para medir km e mostrar no mapa.
- **Nuvem opcional:** só funciona se você criar **seu próprio** projeto no
  Supabase e conectar com seu e-mail/senha (guia em
  `docs/NUVEM-SUPABASE.md`). Nenhum projeto vem embutido nesta versão. Quem
  tem a senha da conta vê os dados sincronizados — use senha forte.
- **Backup:** o arquivo `.json` exportado contém todos os dados; guarde em
  lugar seguro. Desinstalar o aplicativo apaga os dados do celular.
- **WhatsApp/PDF:** o compartilhamento acontece pelo Android, para o destino
  que você escolher.
