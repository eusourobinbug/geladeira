# Avisos de terceiros — OS Geladeira

O código do OS Geladeira é MIT (veja `LICENSE`). Os componentes abaixo são de
terceiros, baixados no build (`npm ci` / Gradle) e **não** fazem parte deste
repositório, salvo onde indicado. Cada um mantém a própria licença:

| Componente | Uso | Licença |
|---|---|---|
| Capacitor (core, android, cli, app, filesystem, geolocation, share) | ponte web → Android | MIT |
| jsPDF | geração do PDF da OS | MIT |
| Leaflet | mapa | BSD-2-Clause (o `www/app.css` gerado no build contém o CSS do Leaflet) |
| @supabase/supabase-js | nuvem opcional | MIT |
| esbuild | empacotamento da parte web (ferramenta de build) | MIT |
| Gradle Wrapper (`android/gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar`) | build Android | Apache-2.0 |
| Ícones/splash padrão do Capacitor/Android em `android/app/src/main/res/` | ícone e tela de abertura | Apache-2.0 (modelo gerado) |
| AndroidX (appcompat, coordinatorlayout, core-splashscreen) | base Android | Apache-2.0 |

Serviços online usados **em tempo de execução** (não são código deste
repositório): OpenStreetMap/Nominatim/OSRM (mapas e rotas, dados ©
OpenStreetMap contributors, ODbL), ViaCEP (consulta de CEP), TomTom
(opcional, com chave da própria pessoa) e Supabase (nuvem opcional, projeto
da própria empresa). Marcas citadas pertencem aos respectivos donos; projeto
independente, sem afiliação.
