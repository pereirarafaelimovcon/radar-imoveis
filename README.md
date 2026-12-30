# Radar Imobiliário Joinville — Guia de implantação (10 passos)

Você vai publicar a ferramenta no **GitHub** (gratuito). O GitHub faz duas coisas: roda a coleta automaticamente a cada 6 horas e hospeda o painel, que abre no computador, no celular e no tablet por um endereço do tipo `https://SEU-USUARIO.github.io/radar-imoveis/`. A implantação é feita uma vez, toda pelo navegador, sem instalar nada.

> **Importante:** os arquivos `data/*.json` começam **vazios**. A ferramenta não traz anúncios de exemplo: tudo o que aparece no painel vem de uma coleta real.

---

**1. Crie uma conta no GitHub**
Acesse github.com → **Sign up**. *Tela: formulário com e-mail, senha e nome de usuário. Anote o nome de usuário escolhido.*

**2. Crie o repositório**
Canto superior direito, botão **+** → **New repository**. Nome: `radar-imoveis`. Marque **Public** (no plano gratuito, o site só é publicado em repositório público; os dados são anúncios públicos). Clique em **Create repository**.
*Tela: página do repositório vazio, com o link "uploading an existing file".*

**3. Envie os arquivos**
Descompacte o ZIP no computador. No repositório, clique em **uploading an existing file** (ou **Add file → Upload files**) e arraste **todo o conteúdo** da pasta descompactada: `index.html`, `fontes.json`, `README.md` e as pastas `collector`, `data` e `tests`. Clique em **Commit changes**.
*Tela: lista de arquivos com barra verde de progresso.*

**4. Crie os dois arquivos de automação**
A pasta `.github` costuma ficar oculta no computador e às vezes não é enviada no passo 3. Crie os arquivos à mão: **Add file → Create new file**. No nome, digite exatamente `.github/workflows/coleta.yml`, cole o conteúdo do arquivo de mesmo nome do ZIP (abra no Bloco de Notas) e clique em **Commit changes**. Repita para `.github/workflows/calibrar.yml`.
*Tela: editor de texto do GitHub; ao digitar "/", o nome vira pasta.*

**5. Dê permissão de escrita à automação**
**Settings → Actions → General**. Em *Workflow permissions*, marque **Read and write permissions** e clique em **Save**.
*Tela: duas opções de rádio no fim da página.*

**6. Publique o painel**
**Settings → Pages**. Em *Build and deployment*, escolha **Source: Deploy from a branch**, **Branch: main** e a pasta **/ (root)**. Clique em **Save**. Em 1 ou 2 minutos aparece o endereço do site.
*Tela: faixa no topo com "Your site is live at https://…".*

**7. Rode a primeira coleta**
Aba **Actions → Coleta de imóveis → Run workflow → Run workflow**. A primeira execução é a mais longa (pode passar de 1 hora). As seguintes são incrementais e rodam sozinhas a cada 6 horas.
*Tela: execução com ícone amarelo (rodando), que fica verde (sucesso) ou vermelho (falha).*

**8. Abra o painel**
Acesse `https://SEU-USUARIO.github.io/radar-imoveis/`. No celular, use **Compartilhar → Adicionar à Tela de Início** (iPhone) ou **⋮ → Adicionar à tela inicial** (Android) para abrir como um aplicativo.
*Tela: painel com contadores no topo, filtros à esquerda (no celular, botão "☰ Filtros") e abas Cards, Tabela, Mapa, Indicadores, Saúde das fontes, Busca direta e Importados.*

**9. (Opcional) Ative o botão "Atualizar agora" direto do painel**
Sem token, o botão abre a página do GitHub, e você clica em "Run workflow". Para disparar a coleta direto do painel, crie um token: foto do perfil → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Em *Repository access*, escolha **Only select repositories → radar-imoveis**. Em *Permissions*, defina **Actions: Read and write** e **Contents: Read and write**. Copie o token e cole em **⚙ Configurações** no painel. O token fica salvo **só naquele aparelho**.

**10. Calibre as fontes que vierem "Sem anúncios"**
Na aba **Saúde das fontes**, imobiliárias com status *Sem anúncios* precisam de calibração. Vá em **Actions → Calibrar fonte → Run workflow**, informe o site e clique em executar. O resumo mostra a plataforma detectada e sugere o `padrao_url_imovel`. Copie a sugestão para a fonte em `fontes.json` (clique no arquivo → ícone de lápis → editar → **Commit changes**).

---

## Uso diário
- **Filtros** são aplicados de verdade. Por padrão, um anúncio sem a informação filtrada (por exemplo, sem área quando há filtro de área) **não aparece**. Marque "Incluir imóveis sem a informação filtrada" se quiser vê-los.
- **Cards com "N anúncios"**: o mesmo imóvel anunciado por várias imobiliárias, com todos os preços e links.
- **✓ ao lado de "Abrir anúncio"**: link conferido pelo coletor (HTTP 200 e código do imóvel presente na página).
- **Busca direta**: links para a busca dos portais e sites das imobiliárias, usados quando a fonte não pode ser lida automaticamente.
- **Importar**: plano de contingência (JSON, CSV, XLSX). Os importados ficam separados até o coletor verificar os links.
- **Saúde das fontes**: status de cada fonte, motivo de falhas, ação sugerida, log e quarentena.

## Adicionar imobiliárias
Pelo painel (**⚙ → Imobiliárias e fontes → Adicionar → Enviar ao repositório**, requer token) ou editando o `fontes.json` no GitHub.

## Ajustes avançados (variáveis em Settings → Secrets and variables → Actions → Variables)
- `USAR_NAVEGADOR` = `true`: usa um navegador automatizado em fontes com `"requer_js": true` (sites que só mostram os imóveis com JavaScript). Vale apenas para páginas públicas.
