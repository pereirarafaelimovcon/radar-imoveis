// Acesso HTTP educado: robots.txt, ritmo por domínio, cache, nova tentativa espaçada.
// NÃO contorna bloqueios: sem resolução de CAPTCHA, sem login, sem rodízio de IP/proxy.
import { sleep } from './util.mjs';

export const UA_TOKEN = 'RadarImobiliarioJoinville';

export class Http {
  constructor({ userAgent, delayMinMs = 2000, delayMaxMs = 5000, timeoutMs = 25000, retries = 2, log = console.log } = {}) {
    this.ua = userAgent || `${UA_TOKEN}/1.0 (uso pessoal; respeita robots.txt)`;
    this.delayMin = delayMinMs; this.delayMax = delayMaxMs;
    this.timeout = timeoutMs; this.retries = retries; this.log = log;
    this.lastHit = new Map();   // host -> timestamp
    this.robots = new Map();    // origin -> {rules, sitemaps, crawlDelay}
    this.cache = new Map();     // url -> resposta (dentro da execução)
    this.stats = { requisicoes: 0, erros: 0 };
  }

  async _wait(host, extraDelay = 0) {
    const last = this.lastHit.get(host) || 0;
    const gap = this.delayMin + Math.random() * (this.delayMax - this.delayMin) + extraDelay;
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastHit.set(host, Date.now());
  }

  async getRobots(origin) {
    if (this.robots.has(origin)) return this.robots.get(origin);
    const info = { rules: [], sitemaps: [], crawlDelay: 0, status: null };
    try {
      const r = await this._raw(origin + '/robots.txt', { skipRobots: true });
      info.status = r.status;
      if (r.ok) Object.assign(info, parseRobots(r.text));
    } catch (e) { info.status = 'erro'; }
    this.robots.set(origin, info);
    return info;
  }

  async allowed(url) {
    const u = new URL(url);
    const rb = await this.getRobots(u.origin);
    return isAllowed(rb.rules, u.pathname + u.search);
  }

  /** GET educado. Retorna {ok,status,text,url,bloqueio,motivo}. */
  async get(url, { skipRobots = false, accept } = {}) {
    if (this.cache.has(url)) return this.cache.get(url);
    if (!skipRobots && !(await this.allowed(url))) {
      const res = { ok: false, status: 0, text: '', url, bloqueio: 'robots', motivo: 'Proibido pelo robots.txt' };
      this.cache.set(url, res); return res;
    }
    const res = await this._raw(url, { accept });
    this.cache.set(url, res);
    return res;
  }

  async _raw(url, { accept } = {}) {
    const u = new URL(url);
    const rb = this.robots.get(u.origin);
    let attempt = 0;
    while (true) {
      await this._wait(u.host, (rb?.crawlDelay || 0) * 1000);
      this.stats.requisicoes++;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), this.timeout);
      try {
        const r = await fetch(url, {
          headers: { 'User-Agent': this.ua, 'Accept': accept || 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9' },
          redirect: 'follow', signal: ctrl.signal,
        });
        const text = await r.text();
        clearTimeout(t);
        const bloqueio = detectBlock(r.status, text);
        if ((r.status === 429 || r.status >= 500) && attempt < this.retries) {
          attempt++;
          const retryAfter = parseInt(r.headers.get('retry-after') || '0', 10);
          await sleep(Math.max(retryAfter * 1000, 15000 * attempt));   // espera crescente
          continue;
        }
        return { ok: r.ok && !bloqueio, status: r.status, text, url: r.url || url, bloqueio, motivo: bloqueio ? motivoBloqueio(bloqueio, r.status) : (r.ok ? '' : `HTTP ${r.status}`) };
      } catch (e) {
        clearTimeout(t);
        if (attempt < this.retries) { attempt++; await sleep(10000 * attempt); continue; }
        this.stats.erros++;
        return { ok: false, status: 0, text: '', url, bloqueio: null, motivo: `Falha de rede: ${e.name === 'AbortError' ? 'tempo esgotado' : e.message}` };
      }
    }
  }
}

export function detectBlock(status, text) {
  const head = String(text || '').slice(0, 6000).toLowerCase();
  if (/captcha|g-recaptcha|hcaptcha|cf-challenge|just a moment|attention required|verifique que voc[eê] [eé] humano|access denied|perimeterx|datadome/.test(head)) return 'desafio_anti_robo';
  if (status === 403) return 'http_403';
  if (status === 429) return 'limite_de_acessos';
  if (status === 401) return 'requer_login';
  return null;
}
function motivoBloqueio(tipo, status) {
  return ({
    desafio_anti_robo: 'O site exige verificação humana (CAPTCHA/desafio). Não contornamos.',
    http_403: 'Acesso negado (HTTP 403).',
    limite_de_acessos: 'Limite de acessos atingido (HTTP 429) mesmo após esperar.',
    requer_login: 'Conteúdo exige login. Não acessamos áreas logadas.',
  })[tipo] || `Bloqueio (HTTP ${status})`;
}

export function parseRobots(txt) {
  const lines = String(txt).split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  const groups = []; let cur = null; let lastWasAgent = false;
  const sitemaps = [];
  for (const line of lines) {
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i); if (!m) continue;
    const k = m[1].toLowerCase(); const v = m[2].trim();
    if (k === 'sitemap') { sitemaps.push(v); continue; }
    if (k === 'user-agent') {
      if (!lastWasAgent || !cur) { cur = { agents: [], rules: [], crawlDelay: 0 }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false; if (!cur) continue;
    if (k === 'allow' || k === 'disallow') cur.rules.push({ allow: k === 'allow', path: v });
    if (k === 'crawl-delay') cur.crawlDelay = parseFloat(v) || 0;
  }
  const me = UA_TOKEN.toLowerCase();
  const g = groups.find((x) => x.agents.some((a) => a !== '*' && me.includes(a))) || groups.find((x) => x.agents.includes('*'));
  return { rules: g ? g.rules : [], sitemaps, crawlDelay: Math.min(g?.crawlDelay || 0, 30) };
}

export function isAllowed(rules, pathAndQuery) {
  let best = null;
  for (const r of rules) {
    if (r.path === '') { continue; } // "Disallow:" vazio = tudo liberado
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(pathAndQuery)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return best ? best.allow : true;
}

/** Navegador automatizado opcional (apenas páginas públicas). Ativado com USAR_NAVEGADOR=true. */
export async function getWithBrowser(url, http) {
  if (process.env.USAR_NAVEGADOR !== 'true') return null;
  if (!(await http.allowed(url))) return { ok: false, status: 0, text: '', url, bloqueio: 'robots', motivo: 'Proibido pelo robots.txt' };
  let pw; try { pw = await import('playwright'); } catch { return null; }
  if (!http._browser) http._browser = await pw.chromium.launch();
  const page = await http._browser.newPage({ userAgent: http.ua });
  await http._wait(new URL(url).host);
  try {
    const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    const text = await page.content();
    const status = resp ? resp.status() : 0;
    const bloqueio = detectBlock(status, text);
    return { ok: status >= 200 && status < 300 && !bloqueio, status, text, url: page.url(), bloqueio, motivo: bloqueio ? motivoBloqueio(bloqueio, status) : '' };
  } catch (e) {
    return { ok: false, status: 0, text: '', url, bloqueio: null, motivo: 'Navegador: ' + e.message };
  } finally { await page.close(); }
}
