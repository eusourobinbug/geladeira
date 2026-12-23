# Pendências antes do download — OS Geladeira

Estado: staging limpo genérico pronto para publicar o **código**; APK de
download ainda não.

1. Build a partir desta cópia limpa no PC (`npm ci` + `build-apk.ps1`) e
   teste em celular real: OS completa, PDF/WhatsApp, estoque, caixa, rota/
   GPS, backup/importação e exemplos fictícios.
2. Assinatura de lançamento com chave própria guardada fora do repositório
   (o APK antigo era debug). Decidir manter o `applicationId`
   `br.com.osgeladeira.app`.
3. Nuvem: a versão pública não traz projeto embutido; testar o fluxo
   "criar projeto próprio + colar URL/chave em Avançado" seguindo
   `docs/NUVEM-SUPABASE.md` e `supabase/setup.sql`.
4. Conferir licenças no build final (Capacitor, jsPDF, Leaflet, Supabase,
   Gradle Wrapper) e trocar ícone/splash padrão por arte própria, se quiser.
5. Capturas de tela só com exemplos fictícios; release com APK + SHA256 e
   notas em português; só então divulgar nas redes.
