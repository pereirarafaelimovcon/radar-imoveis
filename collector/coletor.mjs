#!/usr/bin/env node
// Radar Imobiliário Joinville — Coletor (Camada B)
// Uso: node collector/coletor.mjs [--fonte=id] [--max-detalhes=N] [--saida=data]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Http, getWithBrowser } from './http.mjs';
import { extrairAnuncio, linksDeAnuncios, proximaPagina, parseSitemap, parseFeedVRSync, detectarPlataforma, normBairro } from './extrair.mjs';
import { hash, nowISO, norm, trigramas, jaccard, absUrl } from './util.mjs';
import { CIDADES } from './referencia.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
const SAIDA = path.resolve(ROOT, args.saida || 'data');
const FONTES_ARQ = path.resolve(ROOT, args.fontes || 'fontes.json');
const MAX_DETALHES = +(args['max-detalhes'] || process.env.MAX_DETALHES || 700);
const REVALIDAR_DIAS = +(process.env.REVALIDAR_DIAS || 3);
const TEMPO_MAX_MS = +(process.env.TEMPO_MAX_MIN || 300) * 60000;
const PARALELO = +(process.env.FONTES_EM_PARALELO || 6);
const INICIO = Date.now();
const RUN_ID = nowISO();

const logLines = [];
function log(...a) { const l = `[${new Date().toISOString()}] ${a.join(' ')}`; logLines.push(l); console.log(l); }

const http = new Http({
  userAgent: process.env.USER_AGENT || `RadarImobiliarioJoinville/1.0 (+${process.env.REPO_URL || 'uso pessoal'}; respeita robots.txt)`,
  delayMinMs: +(process.env.DELAY_MIN_MS || 2000), delayMaxMs: +(process.env.DELAY_MAX_MS || 5000), log,
});

async function readJSON(f, def) { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return def; } }
const tempoEsgotado = () => Date.now() - INICIO > TEMPO_MAX_MS;

// ---------------- validação ----------------
export function validar(a) {
  const prob = [];
  if (!a.url_anuncio) prob.push('sem URL individual');
  if (!a.preco || a.preco <= 0) prob.push('preço ausente ou zero');
  if (a.finalidade === 'venda' && a.preco && (a.preco < 20000 || a.preco > 200e6)) prob.push('preço de venda implausível');
  if (a.finalidade === 'aluguel' && a.preco && (a.preco < 150 || a.preco > 2e6)) prob.push('aluguel implausível');
  if (!a.finalidade) prob.push('finalidade não identificada');
  if (!a.tipo) prob.push('tipo não identificado');
  if (!a.cidade) prob.push('cidade não identificada');
  else if (!CIDADES.includes(a.cidade)) prob.push('cidade fora da região');
  if (a.cidade === 'Joinville' && !a.bairro) prob.push('bairro não identificado');
  for (const k of ['area_construida', 'area_total']) if (a[k] != null && (a[k] < 5 || a[k] > 5e6)) prob.push(`${k} implausível`);
  if (a.quartos != null && a.quartos > 30) prob.push('quartos implausível');
  return prob;
}

/** Verificação do link: HTTP 200, não é página inicial/listagem e contém o código do imóvel. */
export function verificarLink(res, a, fonte) {
  if (!res.ok || res.status !== 200) return `HTTP ${res.status || 'sem resposta'}`;
  const u = new URL(res.url);
  if (u.pathname === '/' || u.pathname === '') return 'redireciona para a página inicial';
  if ((fonte.urls_listagem || []).some((l) => { try { return new URL(l).pathname === u.pathname; } catch { return false; } })) return 'aponta para listagem';
  if (!a.codigo_anuncio) return 'código do imóvel não encontrado na página';
  const cod = norm(a.codigo_anuncio);
  if (!norm(res.text).includes(cod) && !norm(res.url).includes(cod)) return 'código não aparece na página';
  return null;
}

// ---------------- coleta por fonte ----------------
async function descobrirUrls(fonte, saude) {
  const urls = new Set(); let completa = true;
  // 1) Feed XML/JSON oficial
  if (fonte.feed_url) {
    const r = await http.get(fonte.feed_url, { accept: 'application/xml,text/xml,application/json' });
    if (r.ok) {
      const itens = parseFeedVRSync(r.text, fonte);
      if (itens.length) { saude.metodo = 'feed'; return { feedItens: itens, urls, completa: true }; }
      saude.avisos.push('Feed sem anúncios reconhecíveis');
    } else saude.avisos.push('Feed indisponível: ' + r.motivo);
  }
  const origin = new URL(fonte.site).origin;
  const rb = await http.getRobots(origin);
  const padrao = fonte.padrao_url_imovel ? new RegExp(fonte.padrao_url_imovel, 'i') : /\/(imovel|imoveis|detalhe|detalhes|propriedade|anuncio)\/[^?#]*\d{2,}/i;
  // 2) Sitemap
  const sitemaps = [...new Set([...(fonte.sitemaps || []), ...rb.sitemaps, origin + '/sitemap.xml'].map((s) => absUrl(s, origin)).filter(Boolean))];
  const vistos = new Set(); const fila = [...sitemaps]; let nSm = 0;
  while (fila.length && nSm < 40 && !tempoEsgotado()) {
    const sm = fila.shift(); if (vistos.has(sm)) continue; vistos.add(sm); nSm++;
    const r = await http.get(sm, { accept: 'application/xml,text/xml' });
    if (!r.ok || !/<(urlset|sitemapindex)/i.test(r.text)) continue;
    const { isIndex, locs } = parseSitemap(r.text);
    if (isIndex) fila.push(...locs.filter((l) => !/blog|post|categor|tag|page-sitemap|author/i.test(l)));
    else for (const l of locs) { try { const p = new URL(l); if (padrao.test(p.pathname + p.search)) urls.add(l); } catch {} }
  }
  if (urls.size) saude.metodo = 'sitemap';
  // 3) Páginas de listagem públicas (complementa o sitemap)
  for (const inicio of fonte.urls_listagem || []) {
    let url = inicio; let pag = 1; const maxPag = fonte.max_paginas || 200;
    while (url && pag <= maxPag && !tempoEsgotado()) {
      let r = await http.get(url);
      if (!r.ok && fonte.requer_js) r = (await getWithBrowser(url, http)) || r;
      if (!r.ok) { completa = false; saude.erros.push(`Listagem ${url}: ${r.motivo}`); if (r.bloqueio) saude.bloqueio = r.bloqueio; break; }
      const antes = urls.size;
      for (const l of linksDeAnuncios(r.text, r.url, fonte.padrao_url_imovel)) urls.add(l);
      if (urls.size === antes && pag > 1) break; // nada novo: fim da paginação
      if (!saude.plataforma || saude.plataforma === 'desconhecida') Object.assign(saude, pickPlat(detectarPlataforma(r.text)));
      url = proximaPagina(r.text, r.url, pag); pag++;
    }
    if (pag > maxPag) completa = false;
    if (!saude.metodo || saude.metodo === 'sitemap') saude.metodo = saude.metodo ? 'sitemap+listagem' : 'listagem';
  }
  if (tempoEsgotado()) completa = false;
  return { urls, completa };
}
const pickPlat = (p) => ({ plataforma: p.plataforma, sinais_plataforma: p.sinais.slice(0, 6) });

async function coletarFonte(fonte, anteriores) {
  const saude = { id: fonte.id, nome: fonte.nome, tipo_fonte: fonte.tipo_fonte, site: fonte.site, metodo: null, status: 'OK', anuncios: 0, novos: 0, quarentena: 0, erros: [], avisos: [], bloqueio: null, inicio: nowISO(), fim: null, pendentes: 0, plataforma: null };
  const encontrados = []; const quarentena = [];
  if (fonte.tipo_fonte === 'portal' || fonte.coleta === 'link_direto') {
    saude.status = 'Link direto'; saude.metodo = 'link de busca direta';
    saude.motivo = fonte.motivo_link_direto || 'Coleta automática desativada (termos de uso do portal). Use o link de busca direta ou a importação manual.';
    saude.fim = nowISO(); return { saude, encontrados, quarentena, completa: false };
  }
  if (!fonte.site) { saude.status = 'Não configurado'; saude.motivo = 'Site ainda não identificado'; saude.fim = nowISO(); return { saude, encontrados, quarentena, completa: false }; }
  log(`▶ ${fonte.nome}`);
  try {
    const home = await http.get(fonte.site);
    if (home.bloqueio) { saude.bloqueio = home.bloqueio; saude.erros.push('Página inicial: ' + home.motivo); }
    if (home.ok) Object.assign(saude, pickPlat(detectarPlataforma(home.text)));
    const desc = await descobrirUrls(fonte, saude);
    if (desc.feedItens) {
      for (const a of desc.feedItens) { const p = validar(a); (p.length ? quarentena : encontrados).push(p.length ? { ...a, motivos: p } : { ...a, link_verificado: false, verificacao: 'feed oficial (link verificado na próxima revalidação)' }); }
    } else {
      const prevByUrl = new Map(anteriores.filter((x) => x.fonte === fonte.id).map((x) => [x.url_anuncio, x]));
      const lista = [...desc.urls];
      // prioriza URLs novas; depois revalida as mais antigas
      lista.sort((a, b) => (prevByUrl.has(a) ? 1 : 0) - (prevByUrl.has(b) ? 1 : 0) || String(prevByUrl.get(a)?.ultima_verificacao || '').localeCompare(String(prevByUrl.get(b)?.ultima_verificacao || '')));
      let feitos = 0;
      for (const url of lista) {
        const prev = prevByUrl.get(url);
        const recente = prev && prev.link_verificado && (Date.now() - Date.parse(prev.ultima_verificacao || 0)) < REVALIDAR_DIAS * 864e5;
        if (recente) { encontrados.push({ ...prev, _visto_na_listagem: true }); continue; }
        if (feitos >= MAX_DETALHES || tempoEsgotado()) { saude.pendentes++; if (prev) encontrados.push({ ...prev, _visto_na_listagem: true }); continue; }
        feitos++;
        let r = await http.get(url);
        if ((!r.ok || r.text.length < 2000) && fonte.requer_js) r = (await getWithBrowser(url, http)) || r;
        if (r.status === 404 || r.status === 410) { if (prev) encontrados.push({ ...prev, status: 'removido', _removido_agora: true }); continue; }
        if (!r.ok) { saude.erros.push(`${url}: ${r.motivo}`); if (r.bloqueio) { saude.bloqueio = r.bloqueio; break; } if (prev) encontrados.push({ ...prev, _visto_na_listagem: true }); continue; }
        if (!saude.plataforma || saude.plataforma === 'desconhecida') Object.assign(saude, pickPlat(detectarPlataforma(r.text)));
        const a = extrairAnuncio(r.text, r.url, fonte);
        a.url_anuncio = r.url;
        const falhaLink = verificarLink(r, a, fonte);
        const p = validar(a); if (falhaLink) p.push('link não verificado: ' + falhaLink);
        if (p.length) quarentena.push({ ...a, motivos: p, detectado_em: RUN_ID });
        else encontrados.push({ ...a, link_verificado: true, ultima_verificacao: RUN_ID });
      }
    }
  } catch (e) { saude.erros.push('Erro inesperado: ' + e.message); log('  erro', fonte.id, e.stack); }
  saude.anuncios = encontrados.filter((x) => x.status !== 'removido').length;
  saude.quarentena = quarentena.length;
  saude.status = saude.bloqueio ? (saude.anuncios ? 'Parcial' : 'Bloqueado') : (saude.erros.length ? (saude.anuncios ? 'Parcial' : 'Erro') : (saude.anuncios ? (saude.pendentes ? 'Parcial' : 'OK') : 'Sem anúncios'));
  saude.acao_sugerida = acaoSugerida(saude, fonte);
  saude.fim = nowISO();
  saude.erros = saude.erros.slice(0, 30);
  log(`■ ${fonte.nome}: ${saude.status} — ${saude.anuncios} anúncios, ${saude.quarentena} em quarentena, ${saude.erros.length} erros`);
  return { saude, encontrados, quarentena, completa: saude.status === 'OK' };
}

function acaoSugerida(s, f) {
  if (s.status === 'OK') return '—';
  if (s.bloqueio === 'robots') return 'O robots.txt proíbe a coleta. Use o link de busca direta ou peça o feed XML à imobiliária.';
  if (s.bloqueio) return 'Site bloqueou o acesso automático. Use o link de busca direta, a importação manual ou peça o feed XML (modelo de e-mail no painel).';
  if (s.status === 'Sem anúncios') return 'Calibre a fonte: rode "node collector/calibrar.mjs ' + (f.site || '') + '" e ajuste padrao_url_imovel/urls_listagem.';
  if (s.pendentes) return `${s.pendentes} anúncios aguardam a próxima execução (limite por execução).`;
  return 'Verifique os erros no log; se persistirem, use o link de busca direta.';
}

// ---------------- histórico, deduplicação, geolocalização ----------------
function idUnico(a) { return a.fonte + ':' + (a.codigo_anuncio ? norm(a.codigo_anuncio) + ':' + a.finalidade : hash(a.url_anuncio)); }

function mesclarHistorico(novos, anteriores, fontesCompletas, fontesComFalha) {
  const prev = new Map(anteriores.map((x) => [x.id_unico, x]));
  const out = new Map();
  for (const a of novos) {
    const id = a.id_unico || idUnico(a);
    const p = prev.get(id);
    const r = { ...p, ...a, id_unico: id };
    r.primeira_deteccao = p?.primeira_deteccao || RUN_ID;
    r.ultima_deteccao = RUN_ID;
    r.historico_preco = p?.historico_preco ? [...p.historico_preco] : [{ data: RUN_ID, preco: a.preco }];
    const ultimo = r.historico_preco[r.historico_preco.length - 1];
    if (a.preco && ultimo && ultimo.preco !== a.preco) r.historico_preco.push({ data: RUN_ID, preco: a.preco });
    r.ausencias = 0;
    if (a._removido_agora) { r.status = 'removido'; r.removido_em = RUN_ID; }
    else if (r.historico_preco.length > 1 && r.historico_preco.at(-1).data === RUN_ID) r.status = 'preço alterado';
    else r.status = 'ativo';
    if (r.preco && (r.area_construida || r.area_total)) r.preco_m2 = Math.round(r.preco / (r.area_construida || r.area_total));
    delete r._visto_na_listagem; delete r._removido_agora;
    out.set(id, r);
  }
  for (const p of anteriores) {
    if (out.has(p.id_unico)) continue;
    if (fontesComFalha.has(p.fonte) || !fontesCompletas.has(p.fonte)) { out.set(p.id_unico, { ...p }); continue; } // fonte falhou: mantém como estava
    const aus = (p.ausencias || 0) + 1;
    const r = { ...p, ausencias: aus };
    if (aus >= 2 && p.status !== 'removido') { r.status = 'removido'; r.removido_em = RUN_ID; }
    if (r.status === 'removido' && Date.now() - Date.parse(r.removido_em || RUN_ID) > 30 * 864e5) continue; // descarta após 30 dias
    out.set(p.id_unico, r);
  }
  return [...out.values()];
}

export function deduplicar(itens) {
  const pai = new Map(itens.map((x) => [x.id_unico, x.id_unico]));
  const raiz = (x) => { while (pai.get(x) !== x) { pai.set(x, pai.get(pai.get(x))); x = pai.get(x); } return x; };
  const blocos = new Map();
  for (const a of itens) {
    if (a.status === 'removido') continue;
    const k = [a.cidade, norm(a.bairro), a.finalidade, ['casa', 'sobrado'].includes(a.tipo) ? 'casa' : a.tipo].join('|');
    if (!blocos.has(k)) blocos.set(k, []);
    blocos.get(k).push(a);
  }
  const tri = new Map();
  const T = (a) => { if (!tri.has(a.id_unico)) tri.set(a.id_unico, trigramas(a.descricao || '')); return tri.get(a.id_unico); };
  const foto = (a) => (a.fotos?.[0] || '').split('/').pop().split('?')[0].replace(/[-_]?\d{2,4}x\d{2,4}/, '');
  for (const lista of blocos.values()) {
    for (let i = 0; i < lista.length; i++) for (let j = i + 1; j < lista.length; j++) {
      const a = lista[i], b = lista[j];
      if (a.fonte === b.fonte) continue;
      let s = 0;
      const area = (x) => x.area_construida || x.area_total;
      if (area(a) && area(b) && Math.abs(area(a) - area(b)) / Math.max(area(a), area(b)) <= 0.03) s += 30;
      if (a.preco && b.preco && Math.abs(a.preco - b.preco) / Math.max(a.preco, b.preco) <= 0.05) s += 25;
      if (a.quartos != null && a.quartos === b.quartos) s += 10;
      if (a.vagas != null && a.vagas === b.vagas) s += 5;
      const fa = foto(a), fb = foto(b); if (fa && fa.length > 8 && fa === fb) s += 30;
      if (jaccard(T(a), T(b)) >= 0.5) s += 20;
      if (s >= 70) pai.set(raiz(a.id_unico), raiz(b.id_unico));
    }
  }
  for (const a of itens) a.grupo_id = 'g' + hash(raiz(a.id_unico));
  return itens;
}

async function geolocalizarBairros(itens) {
  const arq = path.join(SAIDA, 'geo_bairros.json');
  const geo = await readJSON(arq, {});
  const faltam = [...new Set(itens.filter((a) => a.bairro && a.cidade).map((a) => `${a.bairro}|${a.cidade}`))].filter((k) => !(k in geo)).slice(0, 60);
  for (const k of faltam) {
    if (tempoEsgotado()) break;
    const [b, c] = k.split('|');
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(`${b}, ${c}, Santa Catarina, Brasil`)}`;
    const r = await http.get(url, { skipRobots: true, accept: 'application/json' }); // API pública de geocodificação (política: 1 req/s, identificação)
    try { const j = JSON.parse(r.text); geo[k] = j[0] ? [+j[0].lat, +j[0].lon] : null; } catch { geo[k] = null; }
  }
  await fs.writeFile(arq, JSON.stringify(geo, null, 1));
  for (const a of itens) {
    if (a.latitude && a.longitude) { a.localizacao_aproximada = false; continue; }
    const g = geo[`${a.bairro}|${a.cidade}`];
    if (g) { a.latitude = g[0]; a.longitude = g[1]; a.localizacao_aproximada = true; }
  }
}

// ---------------- execução ----------------
async function main() {
  await fs.mkdir(SAIDA, { recursive: true });
  const cfg = await readJSON(FONTES_ARQ, null);
  if (!cfg) throw new Error('fontes.json não encontrado ou inválido');
  let fontes = cfg.fontes.filter((f) => f.ativo !== false);
  if (args.fonte) fontes = fontes.filter((f) => f.id === args.fonte);
  const anterior = await readJSON(path.join(SAIDA, 'imoveis.json'), { imoveis: [] });
  const importados = await readJSON(path.join(SAIDA, 'importados.json'), { imoveis: [] });
  const anteriores = anterior.imoveis || [];
  log(`Início — ${fontes.length} fontes, ${anteriores.length} anúncios anteriores`);

  const resultados = []; let idx = 0;
  async function worker() { while (idx < fontes.length) { const f = fontes[idx++]; resultados.push(await coletarFonte(f, anteriores)); } }
  await Promise.all(Array.from({ length: Math.min(PARALELO, fontes.length) }, worker));

  // Importações manuais enviadas pelo painel: verifica cada link antes de aceitar
  const verificadosImport = []; const quarentenaImport = [];
  for (const a of (importados.imoveis || []).slice(0, 300)) {
    if (tempoEsgotado() || !a.url_anuncio) { quarentenaImport.push({ ...a, motivos: ['sem URL individual'] }); continue; }
    const r = await http.get(a.url_anuncio);
    const fonteFake = { urls_listagem: [] };
    const falha = verificarLink(r, a, fonteFake);
    const p = validar(a); if (falha) p.push('link não verificado: ' + falha);
    (p.length ? quarentenaImport : verificadosImport).push(p.length ? { ...a, motivos: p } : { ...a, fonte: a.fonte || 'importacao', link_verificado: true, ultima_verificacao: RUN_ID });
  }

  const novos = [...resultados.flatMap((r) => r.encontrados), ...verificadosImport];
  const completas = new Set(resultados.filter((r) => r.completa).map((r) => r.saude.id));
  const falhas = new Set(resultados.filter((r) => ['Bloqueado', 'Erro'].includes(r.saude.status)).map((r) => r.saude.id));
  let itens = mesclarHistorico(novos, anteriores, completas, falhas);
  itens = deduplicar(itens);
  if (process.env.GEOCODIFICAR !== 'false') await geolocalizarBairros(itens);

  const saude = resultados.map((r) => r.saude).sort((a, b) => a.nome.localeCompare(b.nome));
  const quarentena = [...resultados.flatMap((r) => r.quarentena), ...quarentenaImport];
  const resumo = {
    gerado_em: RUN_ID, duracao_min: +((Date.now() - INICIO) / 60000).toFixed(1),
    fontes_consultadas: saude.filter((s) => !['Link direto', 'Não configurado'].includes(s.status)).length,
    fontes_ok: saude.filter((s) => s.status === 'OK').length,
    anuncios_encontrados: itens.filter((x) => x.status !== 'removido').length,
    anuncios_em_quarentena: quarentena.length, requisicoes: http.stats.requisicoes,
  };
  await fs.writeFile(path.join(SAIDA, 'imoveis.json'), JSON.stringify({ versao: 1, ...resumo, imoveis: itens }));
  await fs.writeFile(path.join(SAIDA, 'saude.json'), JSON.stringify({ ...resumo, fontes: saude }, null, 1));
  await fs.writeFile(path.join(SAIDA, 'quarentena.json'), JSON.stringify({ gerado_em: RUN_ID, itens: quarentena.slice(0, 3000) }));
  if (importados.imoveis?.length) await fs.writeFile(path.join(SAIDA, 'importados.json'), JSON.stringify({ imoveis: [] })); // processados
  log(`Fim — ${resumo.anuncios_encontrados} anúncios, ${resumo.fontes_ok}/${resumo.fontes_consultadas} fontes OK, ${resumo.duracao_min} min`);
  await fs.writeFile(path.join(SAIDA, 'log.txt'), logLines.join('\n'));
  if (http._browser) await http._browser.close();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(async (e) => { log('FALHA GERAL', e.stack); await fs.writeFile(path.join(SAIDA, 'log.txt'), logLines.join('\n')).catch(() => {}); process.exit(1); });
}
