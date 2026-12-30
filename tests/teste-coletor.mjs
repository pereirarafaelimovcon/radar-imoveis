// Teste de ponta a ponta do coletor contra SITES SIMULADOS servidos localmente.
// Os dados aqui são fictícios e existem apenas para testar o código — nunca vão para data/.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extrairAnuncio, parseFeedVRSync } from '../collector/extrair.mjs';
import { parseRobots, isAllowed, detectBlock } from '../collector/http.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
let ok = 0; const t = (nome, fn) => { fn(); ok++; console.log('  ✓', nome); };

console.log('Testes unitários');
t('robots: Disallow e Allow mais específico', () => {
  const r = parseRobots('User-agent: *\nDisallow: /admin\nDisallow: /*?ordem=\nAllow: /admin/publico\nSitemap: https://x/s.xml');
  assert.equal(isAllowed(r.rules, '/admin/x'), false);
  assert.equal(isAllowed(r.rules, '/admin/publico/1'), true);
  assert.equal(isAllowed(r.rules, '/imoveis?ordem=1'), false);
  assert.equal(isAllowed(r.rules, '/imovel/123'), true);
  assert.deepEqual(r.sitemaps, ['https://x/s.xml']);
});
t('detecção de CAPTCHA/bloqueio', () => {
  assert.equal(detectBlock(200, '<div class="g-recaptcha">'), 'desafio_anti_robo');
  assert.equal(detectBlock(403, 'x'), 'http_403');
  assert.equal(detectBlock(200, '<html>normal</html>'), null);
});
t('extração heurística (sem JSON-LD)', () => {
  const html = `<html><head><title>Casa à venda no Boehmerwald - Joinville</title></head><body><nav>menu R$ 9.999</nav><main>
  <h1>Casa com 3 quartos à venda, Boehmerwald - Joinville</h1><p>Código: 12375</p><p>Valor de venda R$ 550.000</p>
  <p>3 Dormitórios 2 Banheiros 2 Vagas Área construída: 132 m² Terreno: 384 m² com edícula, piscina e churrasqueira. Aceita financiamento.</p></main></body></html>`;
  const a = extrairAnuncio(html, 'https://x.com/imovel/12375/casa-boehmerwald', { id: 'f', nome: 'F' });
  assert.equal(a.preco, 550000); assert.equal(a.tipo, 'casa'); assert.equal(a.bairro, 'Boehmerwald');
  assert.equal(a.cidade, 'Joinville'); assert.equal(a.quartos, 3); assert.equal(a.vagas, 2);
  assert.equal(a.area_construida, 132); assert.equal(a.area_total, 384); assert.equal(a.codigo_anuncio, '12375');
  assert.equal(a.finalidade, 'venda'); assert.ok(a.caracteristicas.includes('edicula')); assert.equal(a.aceita_financiamento, true);
});
t('extração JSON-LD', () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Apartamento 2 quartos Saguaçu","sku":"AP-77","offers":{"@type":"Offer","price":"430000"},"image":["/f/1.jpg"]}</script><h1>Apartamento à venda Saguaçu Joinville</h1>`;
  const a = extrairAnuncio(html, 'https://x.com/imovel/ap-77', { id: 'f', nome: 'F' });
  assert.equal(a.preco, 430000); assert.equal(a.codigo_anuncio, 'AP-77'); assert.equal(a.tipo, 'apartamento');
  assert.equal(a.bairro, 'Saguaçu'); assert.equal(a.fotos[0], 'https://x.com/f/1.jpg');
});
t('aluguel por "/mês"', () => {
  const a = extrairAnuncio('<h1>Apartamento Glória, Joinville</h1><p>Ref: L101033 R$ 1.300,00 /mês 1 quarto 50 m²</p>', 'https://x.com/imovel/L101033', { id: 'f', nome: 'F' });
  assert.equal(a.finalidade, 'aluguel'); assert.equal(a.preco, 1300);
});
t('feed VRSync', () => {
  const xml = `<ListingDataFeed><Listings><Listing><ListingID>V1</ListingID><Title>Casa</Title><TransactionType>For Sale</TransactionType><DetailViewUrl>https://x.com/imovel/V1</DetailViewUrl><Details><PropertyType>Residential / Home</PropertyType><ListPrice currency="BRL">500000</ListPrice><LivingArea unit="square metres">120</LivingArea><Bedrooms>3</Bedrooms></Details><Location><City>Joinville</City><Neighborhood>América</Neighborhood></Location></Listing></Listings></ListingDataFeed>`;
  const [a] = parseFeedVRSync(xml, { id: 'f', nome: 'F' });
  assert.equal(a.preco, 500000); assert.equal(a.bairro, 'América'); assert.equal(a.quartos, 3); assert.equal(a.finalidade, 'venda');
});

// ---------- sites simulados ----------
function pagDetalhe({ cod, titulo, preco, quartos, area, extra = '', ld = false, foto }) {
  const ldb = ld ? `<script type="application/ld+json">{"@type":"Product","name":"${titulo}","sku":"${cod}","offers":{"price":"${preco}"},"image":"${foto}"}</script>` : '';
  return `<html><head><title>${titulo}</title><meta property="og:image" content="${foto}">${ldb}</head><body><header>Menu</header><main><h1>${titulo}</h1>
  <p>Código: ${cod}</p><p>Valor de venda R$ ${preco.toLocaleString('pt-BR')}</p><p>${quartos} quartos 1 vaga Área privativa: ${area} m²</p><p>${extra}</p></main><footer>Desenvolvido por SistemaTeste</footer></body></html>`;
}
const SITE_A = {
  '/robots.txt': 'User-agent: *\nDisallow: /admin\nSitemap: /sitemap.xml',
  '/': '<html><body>Imobiliária A <a href="/imoveis/venda">Venda</a></body></html>',
  '/sitemap.xml': '<urlset><url><loc>BASE/imovel/101/apartamento-saguacu</loc></url><url><loc>BASE/imovel/102/casa-gloria</loc></url><url><loc>BASE/blog/post-1</loc></url></urlset>',
  '/imoveis/venda': '<a href="/imovel/101/apartamento-saguacu">a</a><a href="/imovel/103/terreno-floresta">b</a><a href="/imovel/104/sem-preco">c</a><a href="/imovel/105/sumiu">d</a><a href="/imoveis/venda?pagina=2">2</a>',
  '/imoveis/venda?pagina=2': '<a href="/imovel/106/sobrado-iririu">e</a>',
  '/imovel/101/apartamento-saguacu': pagDetalhe({ cod: '101', titulo: 'Apartamento à venda no Saguaçu, Joinville', preco: 450000, quartos: 2, area: 64.5, extra: 'Sacada com churrasqueira, elevador.', foto: '/fotos/ap-saguacu-abc123.jpg' }),
  '/imovel/102/casa-gloria': pagDetalhe({ cod: '102', titulo: 'Casa à venda no Glória, Joinville', preco: 1350000, quartos: 3, area: 197, ld: true, foto: '/fotos/casa-gloria.jpg', extra: 'Piscina e edícula. Aceita permuta.' }),
  '/imovel/103/terreno-floresta': '<main><h1>Terreno à venda no Floresta, Joinville</h1><p>Código: 103</p><p>Valor de venda R$ 479.900</p><p>Terreno: 532 m² medindo 13,60 x 40 m, terreno plano, esquina.</p></main>',
  '/imovel/104/sem-preco': '<main><h1>Apartamento no Centro, Joinville</h1><p>Código: 104</p><p>Consulte o valor</p></main>',
  '/imovel/106/sobrado-iririu': pagDetalhe({ cod: '106', titulo: 'Sobrado geminado à venda no Iririú, Joinville', preco: 399900, quartos: 2, area: 70, foto: '/f/s.jpg' }),
};
const SITE_B = { // outra imobiliária anunciando o mesmo apartamento (deduplicação)
  '/robots.txt': 'User-agent: *\nAllow: /',
  '/': '<a href="/detalhe/AP-9001">x</a>',
  '/detalhe/AP-9001': pagDetalhe({ cod: 'AP-9001', titulo: 'Apartamento 2 dormitórios Saguaçu - Joinville', preco: 455000, quartos: 2, area: 64.46, extra: 'Sacada com churrasqueira, elevador.', foto: 'https://cdn.x/ap-saguacu-abc123.jpg' }),
};
const SITE_C = { '/robots.txt': 'User-agent: *\nAllow: /', '/': '<div class="g-recaptcha">Verifique que você é humano</div>', '/imoveis': '<div class="g-recaptcha"></div>' };
const SITE_D = { '/robots.txt': 'User-agent: *\nDisallow: /', '/': 'ok', '/imoveis': '<a href="/imovel/1">x</a>' };

function servir(mapa) {
  return new Promise((res) => {
    const s = http.createServer((req, resp) => {
      const base = `http://127.0.0.1:${s.address().port}`;
      let body = mapa[req.url];
      if (body == null) { resp.writeHead(404); return resp.end('nao encontrado'); }
      body = body.replaceAll('BASE', base);
      resp.writeHead(200, { 'Content-Type': req.url.endsWith('.xml') ? 'application/xml' : 'text/html; charset=utf-8' });
      resp.end(body);
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

console.log('\nTeste de ponta a ponta (sites simulados)');
const [A, B, C, D] = await Promise.all([servir(SITE_A), servir(SITE_B), servir(SITE_C), servir(SITE_D)]);
const u = (s) => `http://127.0.0.1:${s.address().port}`;
const OUT = path.join(DIR, 'saida-teste');
await fs.rm(OUT, { recursive: true, force: true }); await fs.mkdir(OUT, { recursive: true });
// execução anterior simulada: o imóvel 105 existia e o 101 custava mais (para testar histórico e redução de preço)
await fs.writeFile(path.join(OUT, 'imoveis.json'), JSON.stringify({ imoveis: [
  { id_unico: 'a:101:venda', fonte: 'a', codigo_anuncio: '101', finalidade: 'venda', url_anuncio: u(A) + '/imovel/101/apartamento-saguacu', preco: 470000, primeira_deteccao: '2026-12-01T00:00:00.000Z', historico_preco: [{ data: '2026-12-01T00:00:00.000Z', preco: 470000 }], status: 'ativo', link_verificado: true, ultima_verificacao: '2026-12-01T00:00:00.000Z' },
  { id_unico: 'a:105:venda', fonte: 'a', codigo_anuncio: '105', finalidade: 'venda', url_anuncio: u(A) + '/imovel/105/sumiu', preco: 300000, status: 'ativo', link_verificado: true, ultima_verificacao: '2026-12-01T00:00:00.000Z' },
] }));
const fontesTeste = { fontes: [
  { id: 'a', nome: 'Imobiliária A (simulada)', tipo_fonte: 'imobiliaria', site: u(A) + '/', urls_listagem: [u(A) + '/imoveis/venda'], padrao_url_imovel: '^/imovel/\\d+' },
  { id: 'b', nome: 'Imobiliária B (simulada)', tipo_fonte: 'imobiliaria', site: u(B) + '/', urls_listagem: [u(B) + '/'], padrao_url_imovel: '^/detalhe/' },
  { id: 'c', nome: 'Imobiliária C (CAPTCHA)', tipo_fonte: 'imobiliaria', site: u(C) + '/', urls_listagem: [u(C) + '/imoveis'] },
  { id: 'd', nome: 'Imobiliária D (robots proíbe)', tipo_fonte: 'imobiliaria', site: u(D) + '/', urls_listagem: [u(D) + '/imoveis'] },
  { id: 'p', nome: 'Portal (link direto)', tipo_fonte: 'portal', coleta: 'link_direto', site: 'https://exemplo', busca: { venda: 'https://exemplo/venda' } },
] };
await fs.writeFile(path.join(OUT, 'fontes-teste.json'), JSON.stringify(fontesTeste));
await new Promise((res, rej) => execFile('node', [path.join(ROOT, 'collector/coletor.mjs'), `--saida=${path.relative(ROOT, OUT)}`, `--fontes=${path.relative(ROOT, path.join(OUT, 'fontes-teste.json'))}`],
  { cwd: ROOT, env: { ...process.env, DELAY_MIN_MS: '5', DELAY_MAX_MS: '10', GEOCODIFICAR: 'false', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } },
  (e, so, se) => { if (e) { console.log(so, se); rej(e); } else res(); }));
[A, B, C, D].forEach((s) => s.close());

const dados = JSON.parse(await fs.readFile(path.join(OUT, 'imoveis.json'), 'utf8'));
const saude = JSON.parse(await fs.readFile(path.join(OUT, 'saude.json'), 'utf8'));
const quar = JSON.parse(await fs.readFile(path.join(OUT, 'quarentena.json'), 'utf8'));
const porCod = Object.fromEntries(dados.imoveis.map((x) => [x.fonte + ':' + x.codigo_anuncio, x]));
const S = Object.fromEntries(saude.fontes.map((f) => [f.id, f]));
t('sitemap + listagem + paginação encontraram 101,102,103,106', () => ['a:101', 'a:102', 'a:103', 'a:106'].forEach((k) => assert.ok(porCod[k], k)));
t('anúncio sem preço vai para a quarentena', () => assert.ok(quar.itens.some((q) => q.codigo_anuncio === '104' && q.motivos.some((m) => /preço/.test(m)))));
t('link 404 marcado como removido', () => assert.equal(porCod['a:105'].status, 'removido'));
t('todos os anúncios ativos têm link verificado', () => dados.imoveis.filter((x) => x.status !== 'removido').forEach((x) => assert.equal(x.link_verificado, true)));
t('histórico de preço e status "preço alterado"', () => { assert.equal(porCod['a:101'].status, 'preço alterado'); assert.equal(porCod['a:101'].historico_preco.length, 2); assert.equal(porCod['a:101'].primeira_deteccao, '2026-12-01T00:00:00.000Z'); });
t('deduplicação entre imobiliárias (mesmo apartamento)', () => assert.equal(porCod['a:101'].grupo_id, porCod['b:AP-9001'].grupo_id));
t('sem agrupamento indevido', () => assert.notEqual(porCod['a:102'].grupo_id, porCod['a:101'].grupo_id));
t('terreno: dimensões, esquina, plano', () => { assert.deepEqual(porCod['a:103'].dimensoes_terreno, { frente: 13.6, fundo: 40 }); assert.ok(porCod['a:103'].caracteristicas.includes('esquina')); });
t('CAPTCHA => Bloqueado, sem contorno', () => { assert.equal(S.c.status, 'Bloqueado'); assert.equal(S.c.bloqueio, 'desafio_anti_robo'); });
t('robots.txt respeitado => Bloqueado (robots)', () => { assert.equal(S.d.bloqueio, 'robots'); assert.equal(dados.imoveis.filter((x) => x.fonte === 'd').length, 0); });
t('portal em modo link direto', () => assert.equal(S.p.status, 'Link direto'));
t('plataforma detectada pelo rodapé', () => assert.match(S.a.plataforma || '', /SistemaTeste/));
console.log(`\n${ok} testes passaram.`);
