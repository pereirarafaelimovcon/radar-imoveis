#!/usr/bin/env node
// Ferramenta de calibração: analisa um site de imobiliária e sugere a configuração para o fontes.json.
// Uso: node collector/calibrar.mjs https://www.exemplo.com.br [url_de_listagem]
import { Http } from './http.mjs';
import { detectarPlataforma, parseSitemap, linksDeAnuncios, extrairAnuncio, jsonLdBlocks } from './extrair.mjs';

const [site, listagemArg] = process.argv.slice(2);
const listagem = listagemArg && listagemArg.trim() ? listagemArg.trim() : null;
if (!site) { console.log('Uso: node collector/calibrar.mjs <site> [url_listagem]'); process.exit(1); }
const http = new Http({ delayMinMs: 1500, delayMaxMs: 2500 });
const origin = new URL(site).origin;
const rb = await http.getRobots(origin);
console.log('robots.txt:', rb.status, '| regras:', rb.rules.length, '| sitemaps:', rb.sitemaps.join(', ') || '—', '| crawl-delay:', rb.crawlDelay);
const home = await http.get(site);
console.log('Página inicial:', home.status, home.motivo || 'ok', '| tamanho:', home.text.length);
if (home.ok) console.log('Plataforma:', JSON.stringify(detectarPlataforma(home.text)));
let candidatos = [];
for (const sm of [...rb.sitemaps, origin + '/sitemap.xml'].map((x) => new URL(x, origin).href)) {
  const r = await http.get(sm); if (!r.ok) continue;
  const { isIndex, locs } = parseSitemap(r.text);
  console.log(`Sitemap ${sm}: ${isIndex ? 'índice' : 'urls'} (${locs.length})`);
  if (!isIndex) candidatos.push(...locs);
  else for (const l of locs.slice(0, 8)) { const r2 = await http.get(l); if (r2.ok) candidatos.push(...parseSitemap(r2.text).locs); }
  break;
}
const pag = listagem ? await http.get(listagem) : home;
const links = pag.ok ? linksDeAnuncios(pag.text, pag.url, '.') : [];
const comNumero = [...new Set([...candidatos, ...links])].filter((u) => /\d{3,}/.test(new URL(u).pathname));
const prefixos = {};
for (const u of comNumero) { const p = new URL(u).pathname.split('/').filter(Boolean)[0] || '/'; prefixos[p] = (prefixos[p] || 0) + 1; }
console.log('Prefixos de URL com números (candidatos a página de imóvel):', prefixos);
const top = Object.entries(prefixos).sort((a, b) => b[1] - a[1])[0];
if (top) {
  console.log(`Sugestão: "padrao_url_imovel": "^/${top[0]}/.*\\\\d{3,}"`);
  const ex = comNumero.find((u) => new URL(u).pathname.startsWith('/' + top[0]));
  const r = await http.get(ex);
  if (r.ok) {
    console.log('Exemplo analisado:', ex, '| JSON-LD:', jsonLdBlocks(r.text).length, 'blocos');
    const a = extrairAnuncio(r.text, r.url, { id: 'teste', nome: 'teste' });
    console.log(JSON.stringify({ ...a, descricao: a.descricao.slice(0, 120) + '…' }, null, 2));
  } else console.log('Não foi possível abrir o exemplo:', r.motivo);
}
