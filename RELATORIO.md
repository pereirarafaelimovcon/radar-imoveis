# Radar Imobiliário Joinville — Arquitetura, fontes, riscos, testes e limitações
Versão 1.0 — 30/12/2026

## 1. Arquitetura escolhida e justificativa

| Camada | O que é | Por quê |
|---|---|---|
| **A — Painel** | `index.html` único (HTML, CSS e JavaScript puros, sem frameworks). Lê `data/imoveis.json`, `data/saude.json` e `fontes.json`. Guarda a última cópia no IndexedDB. | Abre em qualquer navegador (PC, celular, tablet), sem instalação. Hospedado no GitHub Pages, no mesmo endereço dos dados, o que elimina o problema de CORS. |
| **B — Coletor** | **GitHub Actions com agendamento** (`.github/workflows/coleta.yml`) executando `collector/coletor.mjs` (Node 20, **sem dependências**). | Gratuito, roda até 6 h por execução (cabe uma coleta grande), tem agendamento e disparo manual, grava o JSON no próprio repositório e pode usar navegador automatizado quando necessário. O Google Apps Script tem limite de 6 min por execução e cotas de requisições, insuficientes para dezenas de sites. O Cloudflare Workers tem limite de tempo de CPU por requisição e exigiria armazenamento à parte. |

Fluxo: **Actions (a cada 6 h ou "Atualizar agora")** → coletor lê `fontes.json` → para cada fonte: robots.txt → feed → sitemap → listagens → páginas dos imóveis → validação → verificação do link → histórico → deduplicação → geolocalização por bairro → grava `data/*.json` → **GitHub Pages** serve o painel e os dados.

Módulos do coletor:
- `http.mjs`: ritmo de 2 a 5 s por domínio, respeito ao robots.txt e ao Crawl-delay, novas tentativas espaçadas (429/5xx), detecção de CAPTCHA/403/login. **Não contorna nenhum desses bloqueios.**
- `extrair.mjs`: JSON-LD (schema.org) → meta tags → leitura do texto principal (descarta menus, rodapé e blocos de "similares"). Também lê feeds VRSync e identifica a plataforma do site.
- `coletor.mjs`: orquestração, validação/quarentena, verificação de links, histórico de preço, detecção de remoção, deduplicação e saúde das fontes.
- `calibrar.mjs`: diagnóstico de um site, que sugere a configuração da fonte.

## 2. Fontes e método previsto

Cadastro inicial (`fontes.json`): **35 fontes**, sendo 12 imobiliárias com site identificado, 14 imobiliárias sem site identificado ainda e 9 portais.

| Fonte | Método previsto | Observação |
|---|---|---|
| Anagê Imóveis (CRECI 1216-J) | sitemap → listagem → páginas | Lançamentos em subdomínio separado |
| Imobiliária Borba (4473-J) | sitemap + listagem `/imoveis/venda/joinville/` | Perfis nos portais cadastrados |
| Galeria Imóveis (1889-J) | sitemap + listagem `/imoveis/venda` | Portal do cliente indica CasaSoft |
| Otto House (2189-J) | sitemap + listagem `/imoveis/` | — |
| Imoville | sitemap + listagem `/imoveis/comprar/` | Layout parecido com Zibell, Casarão e Sobrado (possível mesma plataforma, a confirmar na calibração) |
| Zibell, Casarão, Sobrado Imóveis | sitemap → páginas | Calibrar `urls_listagem` |
| Perfil Imóveis (4513-J), Príncipe (6333-J), Joinllar, Triângulo (80-J) | sitemap → listagem → páginas | Príncipe: rodapé indica Universal Software |
| 14 imobiliárias sem site (Koncreta, Casa Nova, Visão, Vila Nova, Calema, Baoba, Piazza Itália, Impar, Realiza, Alex Bittencourt, The Office, Tem Imóveis, Murano, Conceitto) | "Não configurado" até preencher o site | Nomes vindos de diretórios públicos |
| ZAP, Viva Real, Imovelweb, Wimoveis, Chaves na Mão, Imóveis-SC, OLX, QuintoAndar, Mitula | **Link de busca direta** (sem coleta automática) | Os termos de uso dos grandes portais em geral restringem a coleta automatizada. A maior parte do estoque deles vem das próprias imobiliárias, que são coletadas diretamente. |

Endereços de busca dos portais: os de **venda** de ZAP, Viva Real, Imovelweb, Wimoveis, Chaves na Mão, Imóveis-SC e Mitula foram conferidos em resultados de busca (marcados ✓ no painel). Os de **aluguel**, OLX e QuintoAndar seguem o padrão do site, mas **não foram conferidos** (marcados ?).

## 3. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Site muda o layout | Fonte para de render anúncios | Falha isolada por fonte; status "Sem anúncios" + calibração por workflow; testes de regressão |
| Bloqueio (WAF, CAPTCHA, 403, robots.txt) | Fonte indisponível | Plano de contingência (a–f): outro método → perfil da imobiliária no portal → link direto → importação → e-mail pedindo feed → "Indisponível" com motivo |
| Leitura heurística erra um campo (ex.: preço de imóvel "similar") | Dado incorreto | Extração prioriza JSON-LD; descarta blocos de similares; validação de plausibilidade; quarentena; verificação do código na página |
| Termos de uso | Questão legal | Portais apenas por link direto; robots.txt respeitado; ritmo baixo; User-Agent identificado |
| GitHub pausa agendamentos após longo período sem atividade no repositório | Coleta para | Os commits da própria coleta geram atividade. Se pausar, reative em Actions |
| Repositório público | Dados visíveis | São anúncios públicos; o token fica só no aparelho, nunca no repositório |
| Token no navegador | Acesso ao repositório | Token "fine-grained", restrito a um repositório e duas permissões; botão "Remover token" |

## 4. Relatório de testes

### Validado com dados reais
- **Cadastro de fontes**: sites, CRECIs e perfis em portais vieram de pesquisa na web em 30/12/2026.
- **Coletor**: **não foi testado com sites reais.** O ambiente onde a ferramenta foi construída bloqueia o acesso externo (todos os sites responderam 403 vindo do próprio ambiente, não das imobiliárias). A primeira execução no GitHub Actions será o primeiro teste real. Confira a aba Saúde das fontes depois dela.

### Validado com dados simulados (claramente fictícios, só na pasta `tests/`)
**Coletor: 18 testes automatizados, todos aprovados** (`node tests/teste-coletor.mjs`, também executados antes de cada coleta no Actions).
- Unitários (6): regras do robots.txt, detecção de CAPTCHA/403, extração heurística, extração JSON-LD, aluguel por "/mês" e feed VRSync.
- Ponta a ponta (12) contra 4 sites simulados servidos localmente:
  - sitemap + listagem + paginação;
  - quarentena de anúncio sem preço;
  - link 404 → removido;
  - 100% dos ativos com link verificado;
  - histórico e "preço alterado";
  - deduplicação entre imobiliárias, sem agrupamento indevido;
  - terreno com dimensões e esquina;
  - CAPTCHA → Bloqueado, sem contorno;
  - robots.txt → Bloqueado;
  - portal em link direto;
  - detecção de plataforma.

**Painel** (Chromium automatizado, 260 anúncios simulados, telas de 1366 px e 390 px):
- Filtros conferidos contra a contagem esperada calculada à parte: venda + apartamento + até R\$ 600 mil = 9/9; + "financiável" = 1/1; + 3 quartos = 1/1.
- Exportação CSV e XLSX (o XLSX foi aberto por um leitor de Excel independente).
- Importação de CSV: 1 aceito, 1 descartado por falta de URL.
- Favoritos, tema escuro e modo offline (sem servidor, usa a cópia do IndexedDB).
- Sem rolagem horizontal no celular e nenhum erro de JavaScript.
- **Mapa**: a biblioteca Leaflet é carregada da internet e estava bloqueada no ambiente de teste. A lógica de agrupamento e o filtro de raio foram testados com uma imitação da biblioteca (raio de 3 km retornou 140 de 259 imóveis), mas o **desenho real do mapa não foi testado**.

### Depende do navegador ou de acesso externo (não testado)
- Execução no GitHub Actions e GitHub Pages.
- API do GitHub ("Atualizar agora" com token, envio de fontes e de importados).
- Geocodificação de bairros (Nominatim/OpenStreetMap).
- Modo navegador automatizado (Playwright).
- Exibição de fotos hospedadas nos sites.
- Mapa Leaflet real.
- Importação de XLSX (exige navegador com `DecompressionStream`: Chrome/Edge 80+, Safari 16.4+, Firefox 113+).

## 5. Limitações conhecidas
1. **Hash perceptual de fotos não implementado.** A deduplicação compara o nome do arquivo da primeira foto, além de bairro, área (±3%), preço (±5%), quartos, vagas e texto. Um hash perceptual exigiria baixar e decodificar imagens (biblioteca externa).
2. Portais não são coletados automaticamente. Os links diretos aplicam só cidade e finalidade.
3. Até 700 páginas de imóvel por fonte por execução (`MAX_DETALHES`). O excedente fica para a execução seguinte (status "Parcial").
4. "Tempo de anúncio" conta a partir da primeira detecção pelo radar, não da publicação original.
5. Localização no mapa e filtro de raio usam o centro do bairro quando o site não informa coordenadas (marcadas como aproximadas).
6. A lista de bairros é de referência. Confira com a Prefeitura de Joinville.
7. Campos como esquina, plano/aclive e frente do terreno dependem de o anúncio mencionar isso no texto.
8. Os padrões de URL (`padrao_url_imovel`) das imobiliárias ainda não foram calibrados (dependem de acesso real).

## 6. Próximos passos
1. Rodar a primeira coleta e calibrar as fontes "Sem anúncios" com o workflow **Calibrar fonte**.
2. Enviar o e-mail-modelo (aba Saúde) pedindo o feed XML às imobiliárias. Com o feed, a fonte passa a ser lida pelo método mais estável.
3. Encontrar os sites das 14 imobiliárias "Não configurado" e ampliar o cadastro (diretórios do CRECI-SC e buscadores).
4. Criar adaptadores dedicados por plataforma depois da calibração (um adaptador atende várias imobiliárias).
5. Implementar o hash perceptual de fotos e alertas (e-mail/Telegram) para buscas salvas.
