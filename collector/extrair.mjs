// Extração de dados de anúncios: JSON-LD (schema.org) -> JSON embutido -> meta tags -> leitura do texto.
import { norm, htmlToText, parseBRNumber, decodeEntities, absUrl } from './util.mjs';
import { CIDADES, BAIRROS_JOINVILLE, TIPOS } from './referencia.mjs';

const TIPOS_LD = /(Product|Offer|Residence|SingleFamilyResidence|Apartment|House|Accommodation|RealEstateListing|Place|LandmarksOrHistoricalBuildings|Room|Suite)/i;

// ---------- JSON-LD ----------
export function jsonLdBlocks(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const j = JSON.parse(m[1].trim().replace(/[\u0000-\u001f]+/g, ' '));
      const stack = Array.isArray(j) ? [...j] : [j];
      while (stack.length) {
        const o = stack.shift(); if (!o || typeof o !== 'object') continue;
        out.push(o);
        if (Array.isArray(o['@graph'])) stack.push(...o['@graph']);
        for (const k of ['itemOffered', 'about', 'mainEntity', 'containsPlace']) if (o[k] && typeof o[k] === 'object') stack.push(...[].concat(o[k]));
      }
    } catch { /* bloco inválido: ignora */ }
  }
  return out;
}

function pickLd(blocks) {
  const rel = blocks.filter((b) => TIPOS_LD.test([].concat(b['@type'] || '').join(' ')));
  const r = {};
  for (const b of rel) {
    r.titulo ??= b.name; r.descricao ??= b.description;
    const offers = [].concat(b.offers || []).flatMap((o) => (o && o.offers ? [].concat(o.offers) : [o]));
    for (const o of offers) if (o) { r.preco ??= parseBRNumber(o.price ?? o.lowPrice); r.codigo ??= o.sku; }
    r.codigo ??= b.sku ?? b.productID ?? b.identifier?.value ?? (typeof b.identifier === 'string' ? b.identifier : undefined);
    const fs = b.floorSize?.value ?? b.floorSize;
    r.area_construida ??= parseBRNumber(fs);
    r.quartos ??= parseBRNumber(b.numberOfBedrooms ?? b.numberOfRooms);
    r.banheiros ??= parseBRNumber(b.numberOfBathroomsTotal ?? b.numberOfFullBathrooms);
    const ad = b.address || b.itemOffered?.address;
    if (ad && typeof ad === 'object') {
      r.endereco ??= ad.streetAddress; r._localidade ??= ad.addressLocality; r._regiao ??= ad.addressRegion;
    }
    const geo = b.geo || b.itemOffered?.geo;
    if (geo) { r.latitude ??= parseBRNumber(geo.latitude); r.longitude ??= parseBRNumber(geo.longitude); }
    const img = [].concat(b.image || []).map((i) => (typeof i === 'string' ? i : i?.url)).filter(Boolean);
    if (img.length && !r.fotos) r.fotos = img;
  }
  return r;
}

// ---------- meta tags ----------
function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0]; if (!tag) return null;
  return decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] || '') || null;
}

// ---------- texto principal (remove menus, rodapé e blocos de "similares") ----------
export function mainText(html) {
  let h = String(html)
    .replace(/<(nav|footer|header|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(section|div)[^>]+(class|id)=["'][^"']*(simil|relacionad|destaque|recomend|carousel-outros|outros-imoveis|veja-tambem)[^"']*["'][\s\S]*?<\/\1>/gi, ' ');
  const main = h.match(/<main\b[\s\S]*?<\/main>/i)?.[0] || h.match(/<article\b[\s\S]*?<\/article>/i)?.[0];
  return htmlToText(main || h);
}

const RX = {
  preco: /(?:valor(?:\s+de)?\s*(?:venda|loca[cç][aã]o|aluguel)?|venda|loca[cç][aã]o|aluguel|pre[cç]o|por)\s*:?\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i,
  precoSolto: /R\$\s*([\d.]{4,}(?:,\d{1,2})?)/,
  cond: /condom[ií]nio\s*:?\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i,
  iptu: /iptu\s*:?\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i,
  areaPriv: /(?:[áa]rea\s+(?:privativa|[úu]til|constru[ií]da|interna))\s*:?\s*([\d.]+(?:,\d+)?)\s*m(?:²|2)/i,
  areaTot: /(?:[áa]rea\s+(?:total|do\s+terreno)|terreno)\s*:?\s*([\d.]+(?:,\d+)?)\s*m(?:²|2)/i,
  areaSolta: /([\d.]+(?:,\d+)?)\s*m(?:²|2)\b/i,
  quartos: /(\d{1,2})\s*(?:quartos?|dormit[óo]rios?|dorms?\.?)\b/i,
  suites: /(\d{1,2})\s*su[ií]tes?\b/i,
  banheiros: /(\d{1,2})\s*(?:banheiros?|bwc|ban\.)/i,
  vagas: /(\d{1,2})\s*vagas?\b/i,
  codigo: /(?:c[óo]d(?:igo)?\.?|ref(?:er[êe]ncia)?\.?)\s*(?:do\s+im[óo]vel)?\s*[:#º°]?\s*([A-Z0-9][A-Z0-9.\-_/]{1,24})/i,
  dimensoes: /(\d{1,3}(?:,\d+)?)\s*(?:m\s*)?x\s*(\d{1,3}(?:,\d+)?)\s*m?\b/i,
};

function first(rx, t) { const m = t.match(rx); return m ? m[1] : null; }

export function detectTipo(t) {
  const n = ' ' + norm(t) + ' ';
  for (const [tipo, termos] of TIPOS) if (termos.some((x) => n.includes(norm(x)))) return tipo;
  return null;
}
export function detectCidade(t) {
  const n = norm(t);
  // cidades com nome composto primeiro
  const ord = [...CIDADES].sort((a, b) => b.length - a.length);
  for (const c of ord) if (new RegExp(`\\b${norm(c)}\\b`).test(n)) return c;
  return null;
}
export function normBairro(b) {
  if (!b) return null;
  const n = norm(b).replace(/\(.*?\)/g, '').trim();
  for (const ref of BAIRROS_JOINVILLE) if (norm(ref) === n) return ref;
  return b.trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bE\b/g, 'e').replace(/\bDo\b/g, 'do').replace(/\bDa\b/g, 'da');
}
export function detectBairro(t) {
  const n = norm(t);
  const ord = [...BAIRROS_JOINVILLE].sort((a, b) => b.length - a.length);
  for (const b of ord) if (new RegExp(`\\b${norm(b)}\\b`).test(n) && !(b === 'Santa Catarina' && /santa catarina\s*$|-\s*santa catarina|\bsc\b/.test(n) && !/bairro santa catarina/.test(n))) return b;
  return null;
}

export function detectFinalidade(url, text) {
  const u = norm(url);
  if (/alug|locac|locaca|aluguel|\/rent/.test(u)) return 'aluguel';
  if (/venda|comprar|\/sale|\/buy/.test(u)) return 'venda';
  const t = norm(text).slice(0, 3000);
  if (/\/\s*mes|para alugar|locacao|aluguel/.test(t) && !/a venda|para venda|valor de venda/.test(t)) return 'aluguel';
  if (/a venda|para venda|valor de venda|comprar/.test(t)) return 'venda';
  return null;
}

/** Extrai um anúncio de uma página de detalhe. Retorna objeto parcial do modelo. */
export function extrairAnuncio(html, url, fonte) {
  const ld = pickLd(jsonLdBlocks(html));
  const ogTitle = meta(html, 'og:title') || decodeEntities(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const h1 = htmlToText(html.match(/<h1\b[\s\S]*?<\/h1>/i)?.[0] || '');
  const ogDesc = meta(html, 'og:description') || meta(html, 'description');
  const ogImg = meta(html, 'og:image');
  const texto = mainText(html);
  const titulo = (ld.titulo || h1 || ogTitle || '').trim();
  const contexto = [titulo, ogTitle, url.replace(/[-_/]/g, ' '), texto.slice(0, 4000)].join(' \n ');

  const a = {
    fonte: fonte.id, imobiliaria: fonte.nome, creci: fonte.creci || null,
    url_anuncio: url, titulo,
    codigo_anuncio: ld.codigo ? String(ld.codigo) : (first(RX.codigo, texto) || null),
    finalidade: detectFinalidade(url, contexto),
    tipo: detectTipo(titulo + ' ' + ogTitle + ' ' + url.replace(/[-_/]/g, ' ')) || detectTipo(texto.slice(0, 1500)),
    cidade: detectCidade(ld._localidade || '') || detectCidade(titulo + ' ' + ogTitle) || detectCidade(contexto),
    bairro: null,
    endereco: ld.endereco || null,
    latitude: ld.latitude ?? null, longitude: ld.longitude ?? null,
    preco: ld.preco ?? parseBRNumber(first(RX.preco, texto)) ?? parseBRNumber(first(RX.precoSolto, texto)),
    condominio: parseBRNumber(first(RX.cond, texto)),
    iptu: parseBRNumber(first(RX.iptu, texto)),
    area_construida: ld.area_construida ?? parseBRNumber(first(RX.areaPriv, texto)),
    area_total: parseBRNumber(first(RX.areaTot, texto)),
    dimensoes_terreno: null,
    quartos: ld.quartos ?? parseBRNumber(first(RX.quartos, texto)),
    suites: parseBRNumber(first(RX.suites, texto)),
    banheiros: ld.banheiros ?? parseBRNumber(first(RX.banheiros, texto)),
    vagas: parseBRNumber(first(RX.vagas, texto)),
    descricao: (ld.descricao || ogDesc || '').trim().slice(0, 1200),
    fotos: (ld.fotos || (ogImg ? [ogImg] : [])).map((f) => absUrl(f, url)).filter(Boolean).slice(0, 12),
  };
  if (a.area_construida == null && a.area_total == null) a.area_construida = parseBRNumber(first(RX.areaSolta, texto));
  const dm = texto.match(RX.dimensoes);
  if (dm && /terreno|lote|frente|medindo|dimens/i.test(texto.slice(Math.max(0, dm.index - 60), dm.index + 40))) {
    a.dimensoes_terreno = { frente: parseBRNumber(dm[1]), fundo: parseBRNumber(dm[2]) };
  }
  // bairro: JSON-LD > título > URL > texto
  a.bairro = normBairro(
    (ld._localidade && detectCidade(ld._localidade) == null ? ld._localidade : null) ||
    detectBairro(titulo) || detectBairro(ogTitle) || detectBairro(url.replace(/[-_/]/g, ' ')) || detectBairro(texto.slice(0, 2500))
  );
  const nt = norm(texto + ' ' + a.descricao);
  a.mobiliado = /semi\s*-?\s*mobiliad/.test(nt) ? 'semimobiliado' : (/\bmobiliad/.test(nt) ? 'mobiliado' : null);
  a.aceita_financiamento = /aceita financiamento|financiavel|aceita fgts|averbad/.test(nt) ? true : (/nao aceita financiamento|nao (e|eh) averbad|nao averbad/.test(nt) ? false : null);
  a.aceita_permuta = /permuta|aceita troca/.test(nt) ? true : null;
  const carac = ['piscina', 'churrasqueira', 'edicula', 'sacada', 'elevador', 'academia', 'portaria 24', 'playground', 'salao de festas', 'condominio fechado', 'esquina', 'aclive', 'declive', 'terreno plano', 'vista mar', 'ar condicionado', 'lavabo', 'escritorio', 'jardim', 'quintal'];
  a.caracteristicas = carac.filter((c) => nt.includes(c));
  if (a.codigo_anuncio) a.codigo_anuncio = a.codigo_anuncio.replace(/[.\-_/]+$/, '');
  return a;
}

/** Links de anúncios numa página de listagem. */
export function linksDeAnuncios(html, baseUrl, padrao) {
  const re = padrao ? new RegExp(padrao, 'i') : /\/(imovel|imoveis|detalhe|detalhes|propriedade|anuncio)\/[^?#]*\d{2,}/i;
  const host = new URL(baseUrl).host;
  const set = new Set();
  const aRe = /<a\b[^>]*href=["']([^"'#]+)["']/gi; let m;
  while ((m = aRe.exec(html))) {
    const u = absUrl(m[1], baseUrl); if (!u) continue;
    let p; try { p = new URL(u); } catch { continue; }
    if (p.host !== host) continue;
    if (re.test(p.pathname + p.search)) set.add(u);
  }
  return [...set];
}

/** Próxima página de uma listagem (rel=next, ?pagina=, /pagina/N). */
export function proximaPagina(html, baseUrl, paginaAtual) {
  const rel = html.match(/<(?:a|link)[^>]+rel=["']next["'][^>]*href=["']([^"']+)["']/i) || html.match(/<(?:a|link)[^>]+href=["']([^"']+)["'][^>]*rel=["']next["']/i);
  if (rel) return absUrl(rel[1], baseUrl);
  const n = paginaAtual + 1;
  const cand = html.match(new RegExp(`href=["']([^"']*(?:[?&](?:pagina|page|pag|p)=${n}|/pagina/${n}|/page/${n})(?:[&"'/][^"']*)?)["']`, 'i'));
  return cand ? absUrl(cand[1].replace(/["']$/, ''), baseUrl) : null;
}

/** URLs de um sitemap (ou índice de sitemaps). */
export function parseSitemap(xml) {
  const locs = [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]));
  const isIndex = /<sitemapindex/i.test(xml);
  return { isIndex, locs };
}

/** Feed XML no padrão VRSync (usado na integração imobiliária → portais). Leitura tolerante. */
export function parseFeedVRSync(xml, fonte) {
  const tag = (s, t) => { const m = s.match(new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i')); return m ? decodeEntities(m[1].replace(/<!\[CDATA\[|\]\]>/g, '')).trim() : null; };
  const out = [];
  for (const m of String(xml).matchAll(/<Listing\b[^>]*>([\s\S]*?)<\/Listing>/gi)) {
    const s = m[1];
    const tt = norm(tag(s, 'TransactionType') || '');
    const venda = parseBRNumber(tag(s, 'ListPrice')); const aluguel = parseBRNumber(tag(s, 'RentalPrice'));
    const base = {
      fonte: fonte.id, imobiliaria: fonte.nome, creci: fonte.creci || null,
      codigo_anuncio: tag(s, 'ListingID'), titulo: tag(s, 'Title') || '',
      url_anuncio: tag(s, 'DetailViewUrl'),
      tipo: detectTipo((tag(s, 'PropertyType') || '') + ' ' + (tag(s, 'Title') || '')),
      cidade: detectCidade(tag(s, 'City') || ''), bairro: normBairro(tag(s, 'Neighborhood')),
      endereco: tag(s, 'Address'),
      latitude: parseBRNumber(tag(s, 'Latitude')), longitude: parseBRNumber(tag(s, 'Longitude')),
      area_construida: parseBRNumber(tag(s, 'LivingArea')), area_total: parseBRNumber(tag(s, 'LotArea')),
      quartos: parseBRNumber(tag(s, 'Bedrooms')), suites: parseBRNumber(tag(s, 'Suites')),
      banheiros: parseBRNumber(tag(s, 'Bathrooms')), vagas: parseBRNumber(tag(s, 'Garage')),
      condominio: parseBRNumber(tag(s, 'PropertyAdministrationFee')), iptu: parseBRNumber(tag(s, 'YearlyTax')),
      descricao: (tag(s, 'Description') || '').slice(0, 1200),
      fotos: [...s.matchAll(/<Item\b[^>]*medium=["']image["'][^>]*>([\s\S]*?)<\/Item>/gi)].map((x) => x[1].trim()).slice(0, 12),
      caracteristicas: [],
    };
    if ((/sale/.test(tt) || !tt) && venda) out.push({ ...base, finalidade: 'venda', preco: venda });
    if ((/rent/.test(tt)) && aluguel) out.push({ ...base, finalidade: 'aluguel', preco: aluguel });
  }
  return out;
}

/** Identificação heurística da plataforma do site (sistema/CRM de imobiliária). */
export function detectarPlataforma(html) {
  const h = String(html);
  const sinais = [];
  const gen = meta(h, 'generator'); if (gen) sinais.push('generator:' + gen);
  const dev = htmlToText(h.slice(-20000)).match(/(?:desenvolvido por|powered by|sistema|criado por|site por)\s*:?\s*([A-Za-zÀ-ú0-9 .&-]{2,40})/i);
  if (dev) sinais.push('rodape:' + dev[1].trim());
  const conhecidas = { jetimob: 'Jetimob', kenlo: 'Kenlo', ingaia: 'Kenlo/InGaia', vistasoft: 'Vista', vistahost: 'Vista', imobibrasil: 'ImobiBrasil', tecimob: 'Tecimob', 'universal software': 'Universal Software', casasoft: 'CasaSoft', 'wp-content': 'WordPress', '__next_data__': 'Next.js', 'nuxt': 'Nuxt', 'imoview': 'Imoview', 'superlogica': 'Superlógica', 'smartimob': 'SmartImob', 'apresenta.me': 'Apresenta.me' };
  const lh = h.toLowerCase();
  for (const [k, v] of Object.entries(conhecidas)) if (lh.includes(k)) sinais.push('assinatura:' + v);
  const nome = sinais.find((s) => s.startsWith('assinatura:') && !/WordPress|Next|Nuxt/.test(s))?.split(':')[1]
    || sinais.find((s) => s.startsWith('rodape:'))?.split(':')[1]
    || sinais.find((s) => s.startsWith('assinatura:'))?.split(':')[1] || 'desconhecida';
  return { plataforma: nome.trim(), sinais, temJsonLd: /application\/ld\+json/i.test(h), requerJs: htmlToText(h).length < 400 && /<script/i.test(h) };
}
