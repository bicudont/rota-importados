// Loja Rota Importados (visual novo). Lê os mesmos dados do painel: loja.json, site.json e banner.json.
(async () => {
  const S = window.STORE;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "outros";
  const money = (v, cur) => v.toLocaleString("pt-BR", { style: "currency", currency: cur });

  /* ---------- Dados: loja.json do Catálogo Pro, ou produtos do config.js ---------- */
  // MOEDA: moeda exibida. Se a base estiver em US$ e houver cotação, converte para R$.
  let PRODUTOS, CATS, MOEDA = "BRL", COTACAO = null;
  let proximaVirada = Infinity; // próximo início de oferta agendada (ms)

  // Os arquivos já começam a baixar no <head> do index.html
  const pegar = (n) => (window.__dados && window.__dados[n]) || fetch(`data/${n}.json`, { cache: "no-cache" });

  async function carregarLoja() {
    try {
      const r = await pegar("loja");
      if (!r.ok) return null;
      const d = await r.json();
      return d && d.type === "catalogo-pro-site" && Array.isArray(d.products) ? d : null;
    } catch {
      return null;
    }
  }

  // Dados da loja editados no painel /admin (site.json) têm prioridade sobre o config.js
  async function carregarSite() {
    try {
      const r = await pegar("site");
      return r.ok ? await r.json() : {};
    } catch {
      return {};
    }
  }

  // Banners do topo da página inicial (aba Banner do painel)
  async function carregarBanner() {
    try {
      const r = await pegar("banner");
      return r.ok ? await r.json() : {};
    } catch {
      return {};
    }
  }

  const [loja, site, banner] = await Promise.all([carregarLoja(), carregarSite(), carregarBanner()]);

  // Google Analytics 4: ativo só quando o ID (G-XXXX) estiver salvo no painel (aba Loja).
  // O site navega por "#/…", então cada troca de página é enviada como page_view com o caminho real.
  const GA = site && typeof site.ga === "string" && /^G-[A-Z0-9]{4,15}$/.test(site.ga) ? site.ga : "";
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  const ga = (...a) => { if (GA) gtag(...a); };
  if (GA) {
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + GA;
    document.head.appendChild(s);
    gtag("js", new Date());
    gtag("config", GA, { send_page_view: false });
    let ultimaPagina = "";
    const paginaVista = () => {
      const rota = (location.hash.replace(/^#/, "") || "/").split("?")[0];
      const caminho = rota === "/" ? "/" : rota;
      const completo = caminho + (location.hash.includes("?") ? "?" + location.hash.split("?")[1] : "");
      if (completo === ultimaPagina) return;
      ultimaPagina = completo;
      // Espera o título da página ser atualizado pela renderização
      setTimeout(() => gtag("event", "page_view", { page_location: location.origin + completo, page_path: caminho, page_title: document.title }), 300);
    };
    window.addEventListener("hashchange", paginaVista);
    paginaVista();
  }
  for (const k of ["nome", "slogan", "whatsapp", "instagram", "cidade", "horario"]) {
    if (site && typeof site[k] === "string" && site[k].trim()) S[k] = site[k].trim();
  }
  if (loja) {
    const base = (loja.currency || "USD").toUpperCase();
    const rates = loja.rates || {};
    const pix = rates.pix && rates.pix.rate > 0 ? rates.pix : null;
    const efetivo = rates.efetivo && rates.efetivo.rate > 0 ? rates.efetivo : null;
    // O dólar é só a base interna de preço: o cliente vê apenas reais (Pix e cartão).
    // Sem cotação, um preço em US$ vira "Sob consulta" em vez de aparecer em dólar.
    const principal = base === "USD" ? pix || efetivo : null;
    MOEDA = base === "USD" ? "BRL" : base;
    COTACAO = base === "USD" && (pix || efetivo) ? { pix, efetivo, principal: principal === pix ? "pix" : "efetivo" } : null;

    const agora = Date.now();
    const recente = agora - 30 * 864e5;
    const conv = (v) => (v == null ? null : principal ? Math.round(v * principal.rate * 100) / 100 : base === "USD" ? null : v);
    // Varejo: mesmo preço em US$, convertido pelo câmbio de varejo (aba Loja). Sem câmbio de varejo = igual ao atacado.
    const rv = loja.ratesVarejo || {};
    const chave = principal === pix ? "pix" : "efetivo";
    const taxaV = principal ? (rv[chave] && rv[chave].rate > 0 ? rv[chave].rate : principal.rate) : null;
    const convV = (v) => (v == null ? null : taxaV ? Math.round(v * taxaV * 100) / 100 : base === "USD" ? null : v);
    PRODUTOS = loja.products
      .filter((p) => p.active !== false && p.name)
      .map((p, i) => {
        const normal = typeof p.price === "number" && p.price > 0 ? p.price : null;
        // Oferta do painel: vale só entre o início e o fim, e só se for menor que o preço normal
        const o = p.promo && typeof p.promo === "object" ? p.promo : null;
        const fim = o ? Date.parse(o.end) : NaN;
        // Oferta em R$ é fixa (não muda com o dólar); em US$ é convertida pela cotação, como o preço normal
        const emReal = !!o && o.currency === "BRL";
        const normalSite = conv(normal);
        const noPrazo = !!o && o.price > 0 && fim > agora && !(o.start && Date.parse(o.start) > agora);
        const emOferta = noPrazo && normal != null && (emReal ? MOEDA === "BRL" && normalSite != null && o.price < normalSite : o.price < normal);
        const usd = emOferta && !emReal ? o.price : normal;
        const preco = emOferta ? (emReal ? o.price : conv(o.price)) : normalSite;
        const precoAntigo = emOferta && preco != null ? normalSite : null;
        // Varejo: usa a oferta própria do varejo (priceVarejo) quando houver e for menor que o varejo normal
        const ofV = emOferta && o.priceVarejo > 0 ? (emReal ? o.priceVarejo : convV(o.priceVarejo)) : null;
        const precoVarejo = emOferta ? (ofV != null && ofV < convV(normal) ? ofV : emReal ? o.price : convV(o.price)) : convV(normal);
        const precoVarejoAntigo = emOferta && precoVarejo != null ? convV(normal) : null;
        // Oferta agendada: recarrega os preços quando ela começar (se a página ficar aberta)
        // e quando uma oferta terminar, para o preço voltar ao normal
        if (o && !emOferta && o.start && Date.parse(o.start) > agora) proximaVirada = Math.min(proximaVirada, Date.parse(o.start));
        if (emOferta) proximaVirada = Math.min(proximaVirada, fim);
        const tags = String(p.tags || "").split(/[,;|]/).map((t) => t.trim()).filter(Boolean);
        const novo = p.added && Date.parse(p.added) > recente;
        return {
          id: String(p.sku || slug(p.name) + "-" + i),
          sku: p.sku || "",
          nome: p.name,
          categoria: slug(p.sector || "Outros"),
          setor: p.sector || "Outros",
          sub: p.subsector || "",
          marca: p.brand || "",
          tipo: p.tipo || "",
          notas: p.notes || "",
          volume: p.volume,
          estoque: typeof p.stock === "number" ? p.stock : null,
          descricao: p.description || "",
          preco,
          precoAntigo,
          precoVarejo,
          precoVarejoAntigo,
          fimOferta: precoAntigo ? fim : 0,
          usd: base === "USD" ? usd : null,
          tag: tags[0] || (novo ? "Novo" : ""),
          tags,
          adicionado: p.added ? Date.parse(p.added) || 0 : 0,
          // Tolerante a formatos inesperados (texto em vez de lista) para um campo ruim não derrubar o site
          imagens: (Array.isArray(p.photos) ? p.photos : [p.photos])
            .filter((id) => (typeof id === "string" && id.trim()) || typeof id === "number")
            .map((id) => `data/fotos/${encodeURIComponent(id)}.jpg`),
        };
      });

    const usados = new Set(PRODUTOS.map((p) => p.categoria));
    const vistos = new Set();
    CATS = (loja.sectors || [])
      .map((s) => ({ id: slug(s.name), nome: s.name }))
      .concat(PRODUTOS.map((p) => ({ id: p.categoria, nome: p.setor })))
      .filter((c) => usados.has(c.id) && !vistos.has(c.id) && vistos.add(c.id));
    // Ordem definida no painel (aba Loja); departamentos que não estão na lista vêm depois, na ordem original
    const ordem = (site && Array.isArray(site.ordemSetores) ? site.ordemSetores : []).map(slug);
    if (ordem.length) {
      const pos = (c) => { const i = ordem.indexOf(c.id); return i < 0 ? ordem.length : i; };
      CATS = CATS.map((c, i) => ({ c, i })).sort((a, b) => pos(a.c) - pos(b.c) || a.i - b.i).map((x) => x.c);
    }

    const b = loja.brand || {};
    // O WhatsApp do painel/config.js tem prioridade; o do Catálogo Pro só é usado se ambos estiverem vazios
    const waSite = String(S.whatsapp || "").replace(/\D/g, "");
    const waCatalogo = String(b.whatsapp || "").replace(/\D/g, "");
    if (waSite.length < 10 && waCatalogo.length >= 10) S.whatsapp = waCatalogo;
    if (b.slogan && !(site && site.slogan)) S.slogan = b.slogan;
  } else {
    PRODUTOS = window.PRODUTOS;
    CATS = window.CATEGORIAS;
  }

  const fmt = (v) => money(v, MOEDA);
  // Cartão: preço do Pix + acréscimo (padrão 35%), em até N parcelas (padrão 12) — definidos na aba Loja do painel
  const CARTAO = {
    pct: site && site.cartao && site.cartao.acrescimo >= 0 ? site.cartao.acrescimo : 35,
    n: site && site.cartao && site.cartao.parcelas >= 1 ? site.cartao.parcelas : 12,
  };
  const noCartao = (v) => Math.round(v * (1 + CARTAO.pct / 100) * 100) / 100;
  const parcela = (v) => Math.round((noCartao(v) / CARTAO.n) * 100) / 100;
  const cartaoResumo = (v) => `${fmt(noCartao(v))}${CARTAO.n > 1 ? ` em até ${CARTAO.n}x de ${fmt(parcela(v))}` : ""}`;
  const cartaoTxt = (v) => (CARTAO.n > 1 ? `ou ${CARTAO.n}x de ${fmt(parcela(v))} no cartão` : `ou ${fmt(noCartao(v))} no cartão`);
  // Preço de varejo (sem câmbio de varejo configurado, igual ao atacado)
  // Orçamento: valor unitário sempre; com mais de 1 unidade, também o total da linha
  const unTotal = (v, q) => `${fmt(v)} un.${q > 1 ? ` · total ${fmt(v * q)}` : ""}`;
  const varejo = (p) => (p.precoVarejo != null ? p.precoVarejo : p.preco);
  const catName = (id) => (CATS.find((c) => c.id === id) || {}).nome || "";
  // Subcategorias na ordem criada no painel
  const SUBS_SITE = (site && site.subcategorias) || {};
  const POS_CAT = new Map(CATS.map((c, i) => [c.id, i]));
  const posCat = (id) => (POS_CAT.has(id) ? POS_CAT.get(id) : CATS.length);
  // Códigos "EPIC-" passaram a ser "ADM1-": links e carrinhos antigos continuam encontrando o produto
  const byId = (id) => PRODUTOS.find((p) => p.id === id) || (/^EPIC-/i.test(id) ? PRODUTOS.find((p) => p.id === id.replace(/^EPIC-/i, "ADM1-")) : undefined);
  const esgotado = (p) => p.estoque === 0;
  const waLink = (text) => `https://wa.me/${S.whatsapp}${text ? "?text=" + encodeURIComponent(text) : ""}`;
  const skuTxt = (p) => (p.sku ? ` [${p.sku}]` : "");
  const marcas = [...new Set(PRODUTOS.map((p) => p.marca).filter(Boolean))].sort((a, b) => a.localeCompare(b));


  /* ======================================================================
     Daqui para baixo: visual novo. Os dados acima são os mesmos do site.
     ====================================================================== */
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const ic = (n, s = "") => `<svg class="i" ${s} aria-hidden="true"><use href="#${n}"/></svg>`;
  const mil = (n) => n.toLocaleString("pt-BR");
  const qtdTxt = (n) => (n === 1 ? "1 produto" : mil(n) + " produtos");
  const calmo = matchMedia("(prefers-reduced-motion:reduce)");
  const TOQUE = matchMedia("(pointer:coarse)").matches;
  const hello = `Olá, ${S.nome}! Vim pelo catálogo e gostaria de mais informações.`;
  const curto = (s, n = 58) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");
  const dataBR = (t) => new Date(t).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
  const daInicial = (p) => p.preco != null && p.imagens.length && !esgotado(p) && !ruim.has(p.imagens[0]);

  /* ---------- Ofertas, mais vendidos e grupos ---------- */
  const ehOferta = (p) => !!(p.preco && p.precoAntigo && p.preco < p.precoAntigo);
  const ehMaisVendido = (p) => (p.tags || []).some((t) => /^mais\s+vendid/i.test(t));
  const off = (p) => (ehOferta(p) ? Math.round((1 - p.preco / p.precoAntigo) * 100) : 0);
  const POR_DEPTO = new Map(CATS.map((c) => [c.id, []]));
  PRODUTOS.forEach((p) => { const l = POR_DEPTO.get(p.categoria); if (l) l.push(p); });
  const nDepto = (id) => (POR_DEPTO.get(id) || []).length;
  const OFERTAS = PRODUTOS.filter((p) => ehOferta(p) && !esgotado(p)).sort((a, b) => a.preco / a.precoAntigo - b.preco / b.precoAntigo);
  const MAIS_VENDIDOS = PRODUTOS.filter(ehMaisVendido).sort((a, b) => esgotado(a) - esgotado(b) || !a.imagens.length - !b.imagens.length);
  const temEsgotado = PRODUTOS.some(esgotado);
  // Vitrines montadas sozinhas (banner automático, "Quero gastar até", novidades e a lista misturada) não usam
  // estes departamentos; eles aparecem no menu, na busca, nas categorias e no que for marcado no painel.
  const SO_NO_DEPTO = new Set(["saude", "tabacaria"]);
  const GRUPOS = {
    Perfumes: ["perfumes-arabes", "perfumes-importados", "perfumes-de-nicho", "perfumes", "perfumes-de-bolso"],
    Beleza: ["cabelos", "skincare-coreano", "skincare", "body-splash-e-cremes", "maquiagem", "banho-e-corpo", "cuidados-pessoais", "beleza-e-saude", "suplementos"],
    Tech: ["celulares", "eletronicos", "informatica", "relogios"],
    Casa: ["casa-e-cozinha", "mobilidade-eletrica", "outros"],
  };

  /* ---------- Endereços: os mesmos do site atual (links já enviados continuam valendo) ---------- */
  const PAGE = 24, AUTO = 96; // carrega sozinho até 96 e depois mostra um botão, para o rodapé ser alcançável
  const ORDENS = ["destaque", "recentes", "menor", "maior", "nome"];
  const FAIXAS = [["", "Qualquer preço"], ["0-50", "Até R$ 50"], ["50-150", "R$ 50 a R$ 150"], ["150-500", "R$ 150 a R$ 500"], ["500-1500", "R$ 500 a R$ 1.500"], ["1500-", "Acima de R$ 1.500"]];
  const VAZIO = { cat: "todos", sub: "", marca: "", q: "", sort: "destaque", disp: false, oferta: false, mv: false, faixa: "" };
  let state = { ...VAZIO }, VIEW = "home", produtoAtual = null;
  const TITULO = document.title;
  const prodHref = (p) => "#/produto/" + encodeURIComponent(p.id);
  function catalogHref(o = {}) {
    const st = { ...VAZIO, ...o }, prm = new URLSearchParams();
    if (st.oferta) prm.set("ofertas", "1");
    if (st.mv) prm.set("maisvendidos", "1");
    if (st.cat !== "todos") prm.set("cat", st.cat);
    if (st.cat !== "todos" && st.sub) prm.set("sub", st.sub);
    if (st.marca) prm.set("marca", st.marca);
    if (st.q) prm.set("q", st.q);
    if (st.faixa) prm.set("preco", st.faixa);
    if (st.sort !== "destaque") prm.set("ordem", st.sort);
    if (st.disp) prm.set("disp", "1");
    const s = prm.toString();
    return "#/catalogo" + (s ? "?" + s : "");
  }

  /* ---------- Fotos: fundo na cor do produto, e plano B quando a foto falha ---------- */
  const cores = new Map(), ruim = new Set();
  const tela8 = document.createElement("canvas");
  tela8.width = tela8.height = 24;
  const ctx8 = tela8.getContext("2d", { willReadFrequently: true });
  // Lê a foto em 24x24: cantos brancos = produto recortado (fundo colorido); senão, é foto com cenário (moldura branca)
  function lerCor(img) {
    ctx8.fillStyle = "#fff";
    ctx8.fillRect(0, 0, 24, 24);
    ctx8.drawImage(img, 0, 0, 24, 24);
    const d = ctx8.getImageData(0, 0, 24, 24).data;
    const claro = (x, y) => { const i = (y * 24 + x) * 4; return Math.min(d[i], d[i + 1], d[i + 2]); };
    const cantos = [claro(0, 0), claro(23, 0), claro(0, 23), claro(23, 23)];
    let borda = 0;
    for (let k = 0; k < 24; k++) borda += (claro(k, 0) > 232) + (claro(k, 23) > 232) + (claro(0, k) > 232) + (claro(23, k) > 232);
    const nc = cantos.filter((v) => v > 232).length;
    if (nc < 3 || borda < (nc === 4 ? 36 : 58)) return "q";
    // fundo quase branco: clareia um pouco para não aparecer um quadrado atrás do produto
    const cinza = cantos.some((v) => v > 232 && v < 251) ? ",1" : "";
    const H = new Float32Array(36), lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    let soma = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = lin(d[i]), g = lin(d[i + 1]), b = lin(d[i + 2]);
      const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
      const A = 1.978 * l - 2.4286 * m + 0.4506 * s, B = 0.0259 * l + 0.7828 * m - 0.8087 * s, c = Math.hypot(A, B);
      if (c > 0.045) { H[Math.floor((((Math.atan2(B, A) * 180) / Math.PI + 360) % 360) / 10)] += c; soma += c; }
    }
    if (soma / 576 < 0.008) return "265,.18" + cinza;
    let melhor = 0, topo = -1;
    for (let k = 0; k < 36; k++) { const v = H[k] + H[(k + 1) % 36] + H[(k + 35) % 36]; if (v > topo) { topo = v; melhor = k; } }
    return melhor * 10 + 5 + ",1" + cinza;
  }
  const pintar = (el, c) => {
    if (!el) return;
    if (c === "q") return el.classList.add("q");
    const [h, s, claro] = c.split(",");
    if (claro) el.classList.add("cl");
    el.style.setProperty("--h", h);
    el.style.setProperty("--s", s);
  };
  const fila = [];
  let lendo = false;
  const ocioso = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 600 }) : (f) => setTimeout(() => f({ timeRemaining: () => 6 }), 30);
  function lerFila() {
    const t0 = performance.now(); // no máximo ~5 ms por vez, para não atrapalhar a rolagem
    do {
      const img = fila.shift();
      if (!img) break;
      const u = img.getAttribute("src");
      if (!cores.has(u)) { try { cores.set(u, lerCor(img)); } catch { cores.set(u, "265,.18"); } }
      if (img.isConnected) pintar(img.closest("[data-t]"), cores.get(u));
    } while (fila.length && performance.now() - t0 < 5);
    if (fila.length) setTimeout(lerFila, 24); else lendo = false;
  }
  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img.tagName !== "IMG" || !img.closest("[data-t]")) return;
    img.classList.add("ok");
    if (cores.has(img.getAttribute("src"))) return pintar(img.closest("[data-t]"), cores.get(img.getAttribute("src")));
    fila.push(img);
    if (!lendo) { lendo = true; setTimeout(lerFila, 24); }
  }, true);
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (img.tagName !== "IMG" || !img.closest("[data-t]")) return;
    ruim.add(img.getAttribute("src"));
    const outras = (img.dataset.alt || "").split("|").filter(Boolean);
    if (outras.length) { img.src = outras.shift(); img.dataset.alt = outras.join("|"); return; }
    const li = img.closest(".rail > li");
    if (li && li.parentNode.children.length > 5) return li.remove(); // vitrine: sai da fila
    const t = img.closest("[data-t]");
    if (t.dataset.nome != null) img.outerHTML = semFoto(t.dataset.nome); else img.remove();
  }, true);

  const clsCor = (u) => { const c = cores.get(u) || ""; return c === "q" ? " q" : /,1$/.test(c) && c.split(",").length > 2 ? " cl" : ""; };
  const estilo = (u) => { const c = cores.get(u); return !c || c === "q" ? "" : ` style="--h:${c.split(",")[0]};--s:${c.split(",")[1]}"`; };
  const semFoto = (n) => `<span class="sem">${esc(n)}<small>Foto em breve</small></span>`;
  const rotulo = (p) => p.marca || p.setor || catName(p.categoria);
  function fotoHTML(p, extra = "", src = p.imagens[0], preguica = true) {
    const tem = src && !ruim.has(src);
    return `<span class="ft fundo${tem ? clsCor(src) : ""}" data-t data-nome="${esc(rotulo(p))}"${tem ? estilo(src) : ""} ${extra}>${
      tem ? `<img src="${esc(src)}" class="${cores.has(src) ? "ok" : ""}" alt=""${preguica ? ' loading="lazy"' : ' fetchpriority="high"'} decoding="async">` : semFoto(rotulo(p))}</span>`;
  }

  /* ---------- Peças ---------- */
  const precoHTML = (p) =>
    p.preco == null
      ? `<p class="ata">Atacado e varejo</p><p class="pr">Sob consulta</p><p class="var">Pergunte no WhatsApp</p>`
      : `<p class="ata">Atacado no Pix</p><p class="pr">${fmt(p.preco)}</p><p class="var">Varejo ${fmt(varejo(p))}</p>`;
  const meta = (p) => [p.marca, p.volume ? `${p.volume} ml` : ""].filter(Boolean).join(", ") || catName(p.categoria);
  const naSacola = (id) => cart.reduce((s, i) => s + (i.id === id ? i.q : 0), 0);
  const bola = (p) => {
    if (esgotado(p)) return "";
    const n = naSacola(p.id);
    return `<button class="mais${n ? " tem" : ""}" data-add="${esc(p.id)}" aria-label="Colocar ${esc(p.nome)} na sacola${n ? `, já tem ${n}` : ""}">${n || ic("mais")}</button>`;
  };
  // Depois de uma importação grande, quase tudo é "novo": aí o selo não diz nada e some
  const poucosNovos = PRODUTOS.filter((p) => p.tag === "Novo").length < PRODUTOS.length * 0.1;
  const selo = (p) => (esgotado(p) ? `<span class="off">Esgotado</span>` : off(p) ? `<span class="off">−${off(p)}%</span>` : p.tag === "Novo" && poucosNovos ? `<span class="off nv">Novo</span>` : "");
  const card = (p) =>
    `<li class="pd"><a href="${prodHref(p)}" data-p="${esc(p.id)}">${fotoHTML(p)}${precoHTML(p)}<h3>${esc(p.nome)}</h3><p class="mc">${esc(meta(p))}</p></a><div class="cx">${selo(p)}${bola(p)}</div></li>`;
  const setas = `<div class="set"><button data-rol="-1" aria-label="Voltar">${ic("esq")}</button><button data-rol="1" aria-label="Avançar">${ic("dir")}</button></div>`;
  const rail = (l, id = "") => `<ul class="rail"${id ? ` id="${id}"` : ""}>${l.map(card).join("")}</ul>`;
  const vitrine = (t, l, h) => (l.length ? `<section class="sec"><div class="cab"><h2>${esc(t)}</h2><div class="dr">${h ? `<a href="${h}">Ver tudo</a>` : ""}${setas}</div></div>${rail(l)}</section>` : "");
  function deptoHTML(c, conta) {
    // capa: a 1ª foto do departamento; as outras são reservas, tiradas de pontos diferentes da lista, se ela falhar
    const f = (POR_DEPTO.get(c.id) || []).filter((p) => p.imagens.length && !ruim.has(p.imagens[0])), capas = [];
    for (let i = 0, passo = Math.max(1, Math.floor(f.length / 14)); i < f.length && capas.length < 14; i += passo) capas.push(f[i].imagens[0]);
    return `<a class="dep" href="${catalogHref({ cat: c.id })}"><span class="fundo${capas[0] ? clsCor(capas[0]) : ""}" data-t${estilo(capas[0])}>${capas[0] ? `<img src="${esc(capas[0])}" data-alt="${esc(capas.slice(1).join("|"))}" alt="" loading="lazy" decoding="async">` : ""}</span>${esc(c.nome)}${conta ? `<small>${qtdTxt(nDepto(c.id))}</small>` : ""}</a>`;
  }

  /* ---------- Listas da página inicial ---------- */
  // Um produto de cada departamento por vez, para nenhum tomar conta da vitrine
  function misturar(lista, max = Infinity) {
    const g = new Map();
    for (const p of lista) { if (!g.has(p.categoria)) g.set(p.categoria, []); g.get(p.categoria).push(p); }
    const f = [...g.values()], r = [];
    for (let k = 0; r.length < max && f.some((l) => k < l.length); k++) for (const l of f) if (k < l.length && r.length < max) r.push(l[k]);
    return r;
  }
  const FEED = {};
  function feed(g) {
    if (FEED[g]) return FEED[g];
    const ids = g === "Tudo" ? CATS.map((c) => c.id).filter((id) => !SO_NO_DEPTO.has(id)) : GRUPOS[g];
    const l = [];
    // até 60 de cada departamento: o resto está em "Ver tudo" de cada um
    ids.forEach((id) => { let n = 0; for (const p of POR_DEPTO.get(id) || []) { if (daInicial(p)) { l.push(p); if (++n >= 60) break; } } });
    return (FEED[g] = misturar(l));
  }
  let feedG = "Tudo", feedN = 20, gasto = 100, PORPRECO = null;
  function cabem() {
    if (!PORPRECO) PORPRECO = PRODUTOS.filter((p) => daInicial(p) && !SO_NO_DEPTO.has(p.categoria)).sort((a, b) => a.preco - b.preco);
    const ate = (v) => { let a = 0, b = PORPRECO.length; while (a < b) { const m = (a + b) >> 1; if (PORPRECO[m].preco <= v) a = m + 1; else b = m; } return a - 1; };
    // 12 produtos com preços espalhados, do valor escolhido até metade dele, no máximo 2 por departamento
    const r = [], vistos = new Set(), dep = {};
    for (let k = 0; k < 12; k++) {
      let i = ate(gasto * (1 - k * 0.045)), n = 0;
      while (i >= 0 && n < 250 && (vistos.has(PORPRECO[i]) || (dep[PORPRECO[i].categoria] || 0) > 1)) { i--; n++; }
      if (i < 0 || vistos.has(PORPRECO[i])) continue;
      const p = PORPRECO[i];
      vistos.add(p); dep[p.categoria] = (dep[p.categoria] || 0) + 1; r.push(p);
    }
    return r.sort((x, y) => y.preco - x.preco);
  }
  let NOVIDADES = null;
  const novidades = () => NOVIDADES || (NOVIDADES = misturar(PRODUTOS.filter((p) => p.adicionado && daInicial(p) && !SO_NO_DEPTO.has(p.categoria)).sort((a, b) => b.adicionado - a.adicionado).slice(0, 120), 12));

  /* ---------- Destaque principal: banners do painel ou, sem banner ativo, produtos reais ---------- */
  function hrefBanner(l) {
    if (!l) return null;
    switch (l.tipo) {
      case "catalogo": return { href: "#/catalogo" };
      case "departamento": return l.valor ? { href: catalogHref({ cat: slug(l.valor) }) } : null;
      case "marca": return l.valor ? { href: catalogHref({ marca: l.valor }) } : null;
      case "produto": return l.valor ? { href: "#/produto/" + encodeURIComponent(l.valor) } : null;
      case "whatsapp": return { href: waLink(l.valor || hello), ext: true };
      case "url": return /^https?:\/\//i.test(l.valor || "") ? { href: l.valor, ext: true } : null;
    }
    return null;
  }
  const attrsLink = (h) => `href="${esc(h.href)}"${h.ext ? ' target="_blank" rel="noopener"' : ""}`;
  const BANNERS = (banner && Array.isArray(banner.slides) ? banner.slides : []).filter((s) => s.ativo !== false && (s.layout === "lado" ? s.titulo : s.imagem));
  function slidesPainel() {
    const url = (a) => "data/banners/" + encodeURIComponent(a);
    return BANNERS.map((s, i) => {
      const T = i ? "h2" : "h1";
      const pic = (c) => (s.imagem ? `<picture>${s.imagemCelular ? `<source media="(max-width:768px)" srcset="${url(s.imagemCelular)}">` : ""}<img class="${c}" src="${url(s.imagem)}" alt="${esc(s.alt || "")}"${i ? ' loading="lazy"' : ' fetchpriority="high"'} decoding="async"></picture>` : "");
      const botoes = [[s.btn1, "btn lar"], [s.btn2, "btn"]].map(([b, c]) => { const h = b && b.texto && hrefBanner(b.link); return h ? `<a class="${c}" ${attrsLink(h)}>${esc(b.texto)}</a>` : ""; }).join("");
      const txt = `<div class="tx">${s.etiqueta ? `<span class="eti">${esc(s.etiqueta)}</span>` : ""}<${T}>${esc(s.titulo)}</${T}>${s.subtitulo ? `<p>${esc(s.subtitulo)}</p>` : ""}${botoes ? `<div class="bts">${botoes}</div>` : ""}</div>`;
      if (s.layout === "imagem") { const h = hrefBanner(s.link); return `<div class="sl arte">${i ? "" : `<h1 class="vh">${esc(s.alt || S.nome)}</h1>`}${h ? `<a ${attrsLink(h)}>${pic("")}</a>` : pic("")}</div>`; }
      if (s.layout === "fundo") return `<div class="sl capa">${pic("bg")}${txt}</div>`;
      return `<div class="sl">${txt}${s.imagem ? `<span class="ft">${pic("")}</span>` : ""}</div>`;
    });
  }
  function slidesAuto() {
    const bom = (p) => daInicial(p) && !SO_NO_DEPTO.has(p.categoria);
    const precos = (p) => `${esc(curto(p.nome))}: <b>${fmt(p.preco)} no atacado</b> ou ${fmt(varejo(p))} no varejo.`;
    const r = [], usados = new Set();
    const por = (p, t, txt, href, btn) => {
      if (!p || usados.has(p.id)) return;
      usados.add(p.id);
      const T = r.length ? "h2" : "h1";
      r.push(`<div class="sl${clsCor(p.imagens[0])}" data-t${estilo(p.imagens[0])}><div class="tx"><${T}>${t}</${T}><p>${txt}</p><a class="btn" href="${href}">${btn}</a></div><a class="ft" href="${prodHref(p)}" aria-label="Ver ${esc(p.nome)}"><img src="${esc(p.imagens[0])}" alt=""${r.length ? ' loading="lazy"' : ' fetchpriority="high"'} decoding="async"></a></div>`);
    };
    const mv = MAIS_VENDIDOS.filter(bom), of = OFERTAS.filter(bom), nv = novidades();
    const depto = CATS.filter((c) => !SO_NO_DEPTO.has(c.id) && nDepto(c.id) >= 100 && c.id !== (mv[0] || {}).categoria);
    const dia = Math.floor(Date.now() / 864e5), d = depto[dia % (depto.length || 1)];
    // o mais vendido do topo muda a cada dia
    const p1 = mv.length ? mv[dia % mv.length] : feed("Tudo")[0];
    if (p1) por(p1, "Importado bom,<br>preço de atacado", precos(p1), mv.length ? catalogHref({ mv: true }) : catalogHref(), mv.length ? "Ver mais vendidos" : "Ver produtos");
    const p2 = of.find((p) => !usados.has(p.id));
    if (p2) por(p2, `${off(p2)}% a menos<br>até ${dataBR(p2.fimOferta)}`, precos(p2), prodHref(p2), "Aproveitar");
    const p3 = nv.find((p) => !usados.has(p.id));
    if (p3) por(p3, "Acabou de chegar", precos(p3), catalogHref({ sort: "recentes" }), "Ver novidades");
    if (d) { const p4 = POR_DEPTO.get(d.id).find((p) => bom(p) && !usados.has(p.id)); if (p4) por(p4, esc(d.nome), precos(p4), catalogHref({ cat: d.id }), "Ver " + mil(nDepto(d.id)) + " produtos"); }
    return r;
  }

  function vInicio() {
    const sl = BANNERS.length ? slidesPainel() : slidesAuto();
    const of = OFERTAS.find((p) => daInicial(p) && !SO_NO_DEPTO.has(p.categoria)) || OFERTAS.find(daInicial);
    const marcasTop = (() => {
      const n = {};
      PRODUTOS.forEach((p) => { if (p.marca && !SO_NO_DEPTO.has(p.categoria)) n[p.marca] = (n[p.marca] || 0) + 1; });
      return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 14);
    })();
    const grupos = Object.keys(GRUPOS).filter((g) => feed(g).length);
    return `<div class="top"><section class="hero" aria-label="Destaques"><div class="trilho" id="tr" tabindex="0">${sl.join("")}</div>${sl.length > 1 ? `<div class="pts" aria-hidden="true">${sl.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>${setas}` : ""}</section>
      <div class="lado">${of ? `<a class="of${clsCor(of.imagens[0])}" href="${catalogHref({ oferta: true })}" data-t${estilo(of.imagens[0])}><b>Ofertas com data para acabar</b><img src="${esc(of.imagens[0])}" alt="" decoding="async"></a>` : `<a class="of" href="${catalogHref({ sort: "recentes" })}"><b>Veja o que chegou</b></a>`}<a class="cal" href="/calculadora"><b>Calculadora de doses</b><span>Veja até qual marca da seringa aspirar.</span></a></div></div>
      <nav class="sec deps" aria-label="Departamentos">${CATS.slice(0, 7).map((c) => deptoHTML(c)).join("")}<a class="dep" href="#/categorias"><span class="fundo">${ic("cat", 'style="width:32%;height:32%"')}</span>Todas</a></nav>
      ${vitrine("Mais vendidos", MAIS_VENDIDOS.slice(0, 15), catalogHref({ mv: true }))}
      ${vitrine("Ofertas", OFERTAS.slice(0, 15), catalogHref({ oferta: true }))}
      ${cabem().length ? `<section class="gasta"><div class="sec"><div class="gl"><h2>Quero gastar até <output id="go"></output><small class="mut">no preço de atacado</small></h2><input type="range" id="gr" min="20" max="600" step="10" value="${gasto}" aria-label="Quanto quer gastar"></div>${rail(cabem(), "gc")}</div></section>` : ""}
      ${vitrine("Acabou de chegar", novidades(), catalogHref({ sort: "recentes" }))}
      ${marcasTop.length > 3 ? `<section class="sec"><div class="cab"><h2>Compre pela marca</h2><div class="dr"><button class="lk" data-marcas>Ver todas</button></div></div><div class="marcas">${marcasTop.map((m) => `<a href="${catalogHref({ marca: m })}">${esc(m)}</a>`).join("")}</div></section>` : ""}
      <section class="sec"><div class="cab col"><h2>Para olhar com calma</h2><div class="seg" id="fs">${["Tudo", ...grupos].map((g) => `<button data-g="${g}" aria-pressed="${g === feedG}">${g}</button>`).join("")}</div></div><ul class="grade" id="fd">${feed(feedG).slice(0, feedN).map(card).join("")}</ul><div id="fx" style="height:1px"></div><p class="mm" id="fb" hidden><button class="btn cl" data-feed>Mostrar mais</button></p></section>
      <section class="sec fim"><div class="zap"><h2>Você fecha a compra no WhatsApp</h2><ol><li>Coloque na sacola o que gostou.</li><li>Envie o pedido com um toque.</li><li>Combine a entrega e o pagamento, no Pix ou no cartão${CARTAO.n > 1 ? ` em até ${CARTAO.n} vezes` : ""}.</li></ol></div><div class="vip"><div><h2>Grupo VIP</h2><p>Receba as ofertas do dia no WhatsApp. A entrada é gratuita.</p></div><a class="btn" href="/grupo-vip">Entrar no grupo</a></div></section>`;
  }

  /* ---------- Busca ---------- */
  const input = $("#q");
  const textoBusca = (p) => p._busca || ((p._nome = norm(p.nome + " " + p.marca)), (p._busca = `${p._nome} ${norm(`${p.sku} ${p.tipo} ${p.sub} ${catName(p.categoria)} ${String(p.descricao || "").slice(0, 300)}`)}`));
  let qCache = [null, ""];
  const qNorm = (t) => (t === qCache[0] ? qCache[1] : (qCache = [t, norm(t)])[1]);
  // Resultado calculado uma vez por termo; se o termo novo continua o anterior, procura só entre os que já casaram
  let qAtual = null, qPool = [];
  function poolBusca(q) {
    if (q === qAtual) return qPool;
    const base = qAtual && q.startsWith(qAtual) ? qPool : PRODUTOS;
    const pal = q.split(/\s+/).filter(Boolean);
    qPool = base.filter((p) => { const t = textoBusca(p); return pal.every((w) => t.includes(w)); });
    qAtual = q;
    return qPool;
  }
  (function prepararIndice(i = 0) {
    ocioso((d) => {
      while (i < PRODUTOS.length && d.timeRemaining() > 2) for (const fim = Math.min(i + 100, PRODUTOS.length); i < fim; i++) textoBusca(PRODUTOS[i]);
      if (i < PRODUTOS.length) prepararIndice(i);
    });
  })();

  /* ---------- Listagem ---------- */
  const naFaixa = (p, f) => { if (!f) return true; if (p.preco == null) return false; const [a, b] = f.split("-"); return p.preco > +a && (!b || p.preco <= +b); };
  function base() {
    const q = qNorm(state.q);
    if (q) return poolBusca(q);
    return state.cat !== "todos" ? POR_DEPTO.get(state.cat) || [] : PRODUTOS;
  }
  const casa = (p, ign) =>
    (ign === "cat" || state.cat === "todos" || p.categoria === state.cat) &&
    (ign === "cat" || ign === "sub" || !state.sub || p.sub === state.sub) &&
    (ign === "marca" || !state.marca || p.marca === state.marca) &&
    (!state.disp || !esgotado(p)) &&
    (!state.oferta || ehOferta(p)) &&
    (!state.mv || ehMaisVendido(p)) &&
    naFaixa(p, state.faixa);
  function filtrar() {
    const l = base().filter((p) => casa(p)), s = state.sort, q = qNorm(state.q);
    if (s === "menor") l.sort((a, b) => (a.preco ?? Infinity) - (b.preco ?? Infinity));
    else if (s === "maior") l.sort((a, b) => (b.preco ?? -1) - (a.preco ?? -1));
    else if (s === "nome") l.sort((a, b) => a.nome.localeCompare(b.nome));
    else if (s === "recentes") l.sort((a, b) => b.adicionado - a.adicionado);
    else if (state.oferta) l.sort((a, b) => a.preco / a.precoAntigo - b.preco / b.precoAntigo);
    else {
      // Destaques: quem tem o termo no nome, depois quem tem foto e preço, na ordem dos departamentos do painel
      const pal = q.split(/\s+/).filter(Boolean);
      const nota = new Map(l.map((p) => [p, (q && !pal.every((w) => p._nome.includes(w)) ? 1e4 : 0) + (p.imagens.length ? 0 : 1000) + (p.preco == null ? 500 : 0) + posCat(p.categoria)]));
      l.sort((a, b) => nota.get(a) - nota.get(b));
    }
    if (temEsgotado) l.sort((a, b) => esgotado(a) - esgotado(b));
    return l;
  }
  // Quantos produtos cada opção de um filtro teria
  function contar(ign, chave) {
    const n = new Map(), b = ign === "cat" ? (state.q ? poolBusca(qNorm(state.q)) : PRODUTOS) : base();
    for (const p of b) if (casa(p, ign)) { const k = chave(p); n.set(k, (n.get(k) || 0) + 1); }
    return n;
  }
  function titulo() {
    const c = state.cat !== "todos" ? catName(state.cat) : "";
    if (state.q) return `“${state.q}”`;
    if (state.mv) return c ? `Mais vendidos em ${c}` : "Mais vendidos";
    if (state.oferta) return c ? `Ofertas em ${c}` : state.marca ? `Ofertas ${state.marca}` : "Ofertas";
    if (c) return state.sub ? `${c}: ${state.sub}` : c;
    if (state.marca) return state.marca;
    return state.sort === "recentes" ? "Novidades" : "Todos os produtos";
  }
  let lista = [], limite = PAGE;
  const sel = (k, nome, ops) => `<label class="sl-${k}"><span class="vh">${nome}</span><select data-f="${k}"${state[k] && state[k] !== VAZIO[k] ? ' class="on"' : ""}>${ops.map(([v, t]) => `<option value="${esc(v)}"${state[k] === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>${ic("baixo")}</label>`;
  function filtrosHTML() {
    const nc = contar("cat", (p) => p.categoria), r = [];
    const cs = CATS.filter((c) => nc.get(c.id) || c.id === state.cat);
    if (cs.length > 1) r.push(sel("cat", "Categoria", [["todos", "Categoria"], ...cs.map((c) => [c.id, `${c.nome} (${mil(nc.get(c.id) || 0)})`])]));
    if (state.cat !== "todos") {
      const ns = contar("sub", (p) => p.sub), ordem = SUBS_SITE[catName(state.cat)] || [];
      const ss = [...ns.keys()].filter(Boolean).sort((a, b) => (ordem.indexOf(a) + 1 || 1e4) - (ordem.indexOf(b) + 1 || 1e4) || a.localeCompare(b));
      if (ss.length > 1 || state.sub) r.push(sel("sub", "Tipo", [["", "Tipo"], ...ss.map((s) => [s, `${s} (${mil(ns.get(s))})`])]));
    }
    r.push(`<button class="fb${state.marca ? " on" : ""}" data-marcas>${esc(state.marca || "Marca")}${ic("baixo")}</button>`);
    r.push(sel("faixa", "Preço", FAIXAS.map((f, i) => (i ? f : ["", "Preço"]))));
    if (temEsgotado) r.push(`<label class="ck"><input type="checkbox" data-f="disp"${state.disp ? " checked" : ""}> Só disponíveis</label>`);
    return r.join("");
  }
  const ORD = [["destaque", "Destaques"], ["recentes", "Mais recentes"], ["menor", "Menor preço"], ["maior", "Maior preço"], ["nome", "Nome de A a Z"]];
  const nFiltros = () => ["sub", "marca", "faixa", "disp"].filter((k) => state[k]).length + (state.cat !== "todos" && (state.q || state.mv || state.oferta || state.marca) ? 1 : 0);
  const barraFiltros = () => { const n = nFiltros(); return `<div class="fd">${filtrosHTML()}</div><button class="fb fm${n ? " on" : ""}" data-filtros>${ic("fil")}Filtros${n ? ` (${n})` : ""}</button>${sel("sort", "Ordenar", ORD)}${n ? `<button class="lk" data-limpa>Limpar</button>` : ""}`; };
  const nadaHTML = () => {
    const f = nFiltros() > 0;
    return `<div class="vaz"><h2>Nenhum produto encontrado</h2><p class="mut">${f ? "Tire algum filtro para ver mais opções." : "Confira a escrita ou tente uma palavra só, como a marca."} Se preferir, pergunte no WhatsApp: a loja pode ter ou trazer.</p><div class="bts">${f ? `<button class="btn" data-limpa>Limpar filtros</button>` : ""}<a class="btn zp" href="${waLink(state.q ? `Olá! Procurei por *${state.q}* no site e não encontrei. Vocês têm?` : hello)}" target="_blank" rel="noopener">Perguntar no WhatsApp</a></div></div>`;
  };
  function vLista() {
    lista = filtrar();
    return `<section class="sec pl"><div class="cab"><h1 id="lt">${esc(titulo())}</h1><span class="mut" id="lq" aria-live="polite">${qtdTxt(lista.length)}</span></div><div class="fil" id="fil">${barraFiltros()}</div><div id="lc">${corpoLista()}</div></section>`;
  }
  const corpoLista = () => (lista.length ? `<ul class="grade" id="lg">${lista.slice(0, limite).map(card).join("")}</ul><div id="lx" style="height:1px"></div><p class="mm" id="lb" hidden><button class="btn cl" data-mais>Mostrar mais</button></p>` : nadaHTML());
  // Atualiza só a lista (filtros, ordem e letras da busca), sem refazer a página
  function refazer() {
    limite = PAGE;
    lista = filtrar();
    $("#lt").textContent = titulo();
    $("#lq").textContent = qtdTxt(lista.length);
    $("#fil").innerHTML = barraFiltros();
    $("#lc").innerHTML = corpoLista();
    vigiarLista();
    document.title = `${titulo()} · ${S.nome}`;
    marcarNav();
    const h = catalogHref(state);
    pilha[pilha.length - 1] = atual = h;
    history.replaceState(null, "", h);
  }
  function setFiltro(m) {
    if (m.cat != null) m.sub = "";
    Object.assign(state, m);
    refazer();
    if (scrollY > 260) scrollTo({ top: 0, behavior: "instant" });
  }
  const limpar = () => setFiltro({ sub: "", marca: "", faixa: "", disp: false, ...(state.q || state.mv || state.oferta || state.marca ? { cat: "todos" } : {}) });

  // Carrega mais ao chegar perto do fim; a cada 96 produtos, espera um toque no botão
  let obL, obF;
  function vigiar(marca, avancar) {
    const o = new IntersectionObserver((e) => { if (e[0].isIntersecting && marca.isConnected && avancar()) { o.unobserve(marca); o.observe(marca); } }, { rootMargin: "1200px" });
    o.observe(marca);
    return o;
  }
  function maisLista(toque) {
    if (limite >= lista.length) return false;
    if (!toque && limite % AUTO === 0) { $("#lb").hidden = false; return false; }
    $("#lb").hidden = true;
    $("#lg").insertAdjacentHTML("beforeend", lista.slice(limite, limite + 12).map(card).join(""));
    limite += 12;
    return true;
  }
  function vigiarLista() { if (obL) obL.disconnect(); obL = $("#lx") ? vigiar($("#lx"), () => maisLista()) : null; }
  function maisFeed(toque) {
    const l = feed(feedG);
    if (feedN >= l.length) return false;
    if (!toque && feedN % 100 === 0) { $("#fb").hidden = false; return false; }
    $("#fb").hidden = true;
    $("#fd").insertAdjacentHTML("beforeend", l.slice(feedN, feedN + 10).map(card).join(""));
    feedN += 10;
    return true;
  }

  function vCategorias() {
    return `<section class="sec pl"><div class="cab"><h1>Categorias</h1><span class="mut">${qtdTxt(PRODUTOS.length)}</span></div><div class="todas">${CATS.map((c) => deptoHTML(c, true)).join("")}</div><p class="mm"><a class="btn cl" href="#/catalogo">Ver todos os produtos</a></p></section>`;
  }

  /* ---------- Página do produto ---------- */
  const z2 = (n) => String(n).padStart(2, "0");
  function faltam(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d ? `${d} dia${d > 1 ? "s" : ""}, ${h}h ${z2(m)}min` : `${z2(h)}:${z2(m)}:${z2(s % 60)}`;
  }
  if (proximaVirada < Infinity) setInterval(() => {
    const agora = Date.now();
    if (agora >= proximaVirada) return location.reload(); // uma oferta começou ou terminou: preços certos
    $$("[data-fim] b").forEach((b) => { b.textContent = faltam(+b.parentNode.dataset.fim - agora); });
  }, 1000);
  let qn = 1, vr = "";
  const duploHTML = (p) =>
    p.preco == null
      ? `<p class="pr big">Sob consulta</p><p class="mut">Pergunte no WhatsApp e a loja responde com os preços de atacado e varejo.</p>`
      : `<div class="duplo"><div class="a"><p class="ata">Atacado no Pix</p><p class="pr big">${fmt(p.preco)}</p>${ehOferta(p) ? `<p>Era <s>${fmt(p.precoAntigo)}</s></p><p data-fim="${p.fimOferta}">A oferta termina em <b>${faltam(p.fimOferta - Date.now())}</b></p>` : ""}</div><div class="v"><p>Varejo no Pix</p><p class="pr">${fmt(varejo(p))}</p><p>${esc(cartaoTxt(varejo(p), true))}</p></div></div>`;
  const comprarHref = (p) =>
    waLink(
      esgotado(p)
        ? `Olá! O produto *${p.nome}*${skuTxt(p)} vai voltar ao estoque?`
        : `Olá, ${S.nome}! Quero comprar:\n\n• ${qn}x *${p.nome}*${vr ? ` (${vr})` : ""}${skuTxt(p)}${p.preco ? `\n   Atacado: ${unTotal(p.preco, qn)} no Pix\n   Varejo: ${unTotal(varejo(p), qn)} no Pix (cartão: ${cartaoResumo(varejo(p) * qn)})` : ""}\n\nPodemos combinar pagamento e entrega?`
    );
  function vProduto(p) {
    qn = 1;
    vr = (p.variacoes || [])[0] || "";
    const fora = esgotado(p), imgs = p.imagens;
    const mesmos = (POR_DEPTO.get(p.categoria) || []).filter((x) => x !== p && !esgotado(x));
    const nota = (x) => (x.marca && x.marca === p.marca ? 0 : 4) + (p.sub && x.sub === p.sub ? 0 : 2) + (x.imagens.length && x.preco != null ? 0 : 8);
    const rel = mesmos.map((x) => [nota(x), x]).sort((a, b) => a[0] - b[0]).slice(0, 12).map((x) => x[1]);
    const desc = String(p.descricao || "").trim(), temDesc = desc && norm(desc) !== norm(p.nome).trim();
    const specs = [["Código", p.sku], ["Tipo", p.tipo || p.sub], ["Volume", p.volume ? `${p.volume} ml` : ""], ["Notas", p.notas]].filter((s) => s[1]);
    const estoque = fora ? "Esgotado no momento" : p.estoque == null ? "" : p.estoque <= 3 ? (p.estoque === 1 ? "Última unidade" : `Últimas ${p.estoque} unidades`) : "Em estoque";
    return `<section class="sec pp"><button class="vol" data-volta>${ic("esq")}Voltar</button><div class="pg"><div class="gal">${fotoHTML(p, 'id="fg"', imgs[0], false)}${imgs.length > 1 ? `<div class="mini" role="group" aria-label="Fotos do produto">${imgs.slice(0, 8).map((u, i) => `<button data-foto="${esc(u)}" aria-label="Foto ${i + 1}"${i ? "" : ' aria-current="true"'}><img src="${esc(u)}" alt="" loading="lazy" onerror="this.parentNode.remove()"></button>`).join("")}</div>` : ""}</div>
      <div class="inf"><p class="mig">${p.marca ? `<a href="${catalogHref({ marca: p.marca })}">${esc(p.marca)}</a>` : ""}<a href="${catalogHref({ cat: p.categoria })}">${esc(catName(p.categoria))}</a></p><h1 class="${p.nome.length > 45 ? "g" : ""}">${esc(p.nome)}</h1>${estoque ? `<p class="est${fora ? " no" : ""}">${estoque}</p>` : ""}${duploHTML(p)}
      ${p.variacoes && p.variacoes.length ? `<div class="seg vrs">${p.variacoes.map((o, i) => `<button data-vr="${esc(o)}" aria-pressed="${!i}">${esc(o)}</button>`).join("")}</div>` : ""}
      ${fora ? "" : `<div class="comp"><div class="qt"><button data-qn="-1" aria-label="Menos um">−</button><span id="qn" aria-live="polite">1</span><button data-qn="1" aria-label="Mais um">+</button></div><button class="btn lar" data-compra="${esc(p.id)}">Colocar na sacola</button></div>`}
      <a class="btn zp w" id="pz" href="${comprarHref(p)}" target="_blank" rel="noopener"><svg class="iw"><use href="#ico-whats"/></svg>${fora ? "Avise-me quando chegar" : p.preco == null ? "Perguntar o preço" : "Comprar no WhatsApp"}</a>
      <p class="mut nt">Pagamento e entrega são combinados pelo WhatsApp.</p></div></div>
      <div class="det">${temDesc ? `<div><h2>Sobre o produto</h2><p class="ds">${esc(desc)}</p></div>` : ""}${specs.length ? `<div><h2>Detalhes</h2><dl>${specs.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl></div>` : ""}</div></section>${vitrine("Veja também", rel, catalogHref({ cat: p.categoria }))}`;
  }

  /* ---------- Sacola: mesma chave do carrinho atual (quem já tem itens não perde nada) ---------- */
  const KEY = "rota_cart_v1";
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem(KEY)) || []; } catch { cart = []; }
  if (!Array.isArray(cart)) cart = [];
  cart = cart.filter((i) => i && byId(i.id) && !esgotado(byId(i.id))).map((i) => ({ ...i, id: byId(i.id).id }));
  const salvar = () => { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch {} };
  const total = () => cart.reduce((s, i) => s + (byId(i.id).preco || 0) * i.q, 0);
  const totalV = () => cart.reduce((s, i) => { const p = byId(i.id); return s + (p.preco == null ? 0 : varejo(p)) * i.q; }, 0);
  const temConsulta = () => cart.some((i) => byId(i.id).preco == null);
  function contador(pula) {
    const t = cart.reduce((s, i) => s + i.q, 0);
    $$("[data-n]").forEach((e) => { e.textContent = t; e.hidden = !t; if (pula) { e.classList.remove("pula"); void e.offsetWidth; e.classList.add("pula"); } });
  }
  function marcarCards(id) {
    const n = naSacola(id);
    $$(".mais[data-add]").forEach((b) => { if (b.dataset.add === id) { b.classList.toggle("tem", n > 0); b.innerHTML = n || ic("mais"); } });
  }
  function addSacola(id, v, q) {
    const p = byId(id), antes = naSacola(id), ex = cart.find((i) => i.id === id && i.v === v);
    if (ex) ex.q += q; else cart.push({ id, v, q });
    if (p.estoque > 0) cart.forEach((i) => { if (i.id === id) i.q = Math.min(i.q, p.estoque); });
    salvar();
    contador(true);
    marcarCards(id);
    if (naSacola(id) === antes) return aviso(`Só temos ${p.estoque} em estoque`);
    ga("event", "add_to_cart", { currency: MOEDA === "USD" ? "USD" : "BRL", value: p.preco ? p.preco * q : 0, items: [{ item_id: p.sku, item_name: p.nome, item_brand: p.marca || undefined, item_variant: v || undefined, price: p.preco || undefined, quantity: q }] });
    $("#fala").textContent = p.nome + " está na sacola";
  }
  const dlg = $("#s");
  const abrir = (h, cls) => { dlg.className = cls || ""; dlg.innerHTML = h; if (!dlg.open) dlg.showModal(); };
  const cabDlg = (t) => `<div class="sh"><h2 id="st">${t}</h2><button data-fecha aria-label="Fechar">${ic("x")}</button></div>`;
  let cliente = { nome: "", cidade: "" };
  function sacola() {
    const linhas = cart.map((i, k) => {
      const p = byId(i.id);
      return `<div class="it"><a href="${prodHref(p)}">${fotoHTML(p)}</a><div><p>${esc(p.nome)}${i.v ? ` (${esc(i.v)})` : ""}</p>${p.preco == null ? "<b>Sob consulta</b>" : `<b>${fmt(p.preco)}</b> <span class="var">varejo ${fmt(varejo(p))}</span>`}</div><div class="qt"><button data-q="${k},-1" aria-label="${i.q > 1 ? "Tirar um" : "Remover"}">${i.q > 1 ? "−" : ic("lixo")}</button><span>${i.q}</span><button data-q="${k},1" aria-label="Mais um">+</button></div></div>`;
    }).join("");
    abrir(`${cabDlg("Sua sacola")}<div class="its">${linhas || `<p class="mut vz">Ainda está vazia. Toque no + de um produto para guardar aqui.</p><button class="btn" data-fecha>Continuar olhando</button>`}${cart.length ? `<button class="lk esv" data-esvazia>Esvaziar sacola</button>` : ""}</div>${
      cart.length
        ? `<form class="pe" id="fp"><div><div class="tt"><span>Total atacado</span><span>${total() ? fmt(total()) : "Sob consulta"}</span></div>${total() ? `<div class="tt vv"><span>Total varejo</span><span>${fmt(totalV())}</span></div><p class="var">Varejo no cartão: ${esc(cartaoResumo(totalV()))}</p>` : ""}${temConsulta() && total() ? `<p class="var">Mais os itens sob consulta.</p>` : ""}</div><div class="cp"><input name="nome" placeholder="Nome (opcional)" aria-label="Nome (opcional)" autocomplete="name" maxlength="120" value="${esc(cliente.nome)}"><input name="cidade" placeholder="Cidade (opcional)" aria-label="Cidade (opcional)" autocomplete="address-level2" maxlength="100" value="${esc(cliente.cidade)}"></div><button class="btn lar">Enviar pelo WhatsApp</button></form>`
        : ""}`);
  }
  function mensagemPedido() {
    const linhas = cart.map((i) => {
      const p = byId(i.id);
      return `• ${i.q}x *${p.nome}*${i.v ? ` (${i.v})` : ""}${skuTxt(p)}${p.preco == null ? " — sob consulta" : `\n   Atacado: ${unTotal(p.preco, i.q)}\n   Varejo: ${unTotal(varejo(p), i.q)}`}`;
    });
    return [
      `🛒 *Novo pedido — ${S.nome}*`, "", ...linhas, "",
      `*Total atacado (Pix):* ${fmt(total())}${temConsulta() ? " + itens sob consulta" : ""}`,
      total() > 0 ? `*Total varejo (Pix):* ${fmt(totalV())}` : "",
      total() > 0 ? `*Varejo no cartão:* ${cartaoResumo(totalV())}` : "",
      "", cliente.nome ? `*Nome:* ${cliente.nome}` : "", cliente.cidade ? `*Cidade:* ${cliente.cidade}` : "", "",
      "Aguardo confirmação de disponibilidade, pagamento e entrega. Obrigado!",
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  }
  // Guarda uma cópia do pedido para o painel /admin (igual ao site atual)
  function registrarPedido() {
    if (!loja) return;
    const dados = JSON.stringify({
      cliente,
      itens: cart.map((i) => { const p = byId(i.id); return { sku: p.sku, nome: p.nome, v: i.v || "", q: i.q, preco: p.preco, precoVarejo: p.preco == null ? null : varejo(p) }; }),
      total: total(),
      moeda: MOEDA,
    });
    try {
      if (!navigator.sendBeacon || !navigator.sendBeacon("api/pedido", new Blob([dados], { type: "application/json" })))
        fetch("api/pedido", { method: "POST", headers: { "Content-Type": "application/json" }, body: dados, keepalive: true }).catch(() => {});
    } catch {}
  }
  function enviarPedido(form) {
    const f = new FormData(form);
    cliente = { nome: String(f.get("nome") || "").trim(), cidade: String(f.get("cidade") || "").trim() };
    registrarPedido();
    ga("event", "begin_checkout", { currency: MOEDA === "USD" ? "USD" : "BRL", value: total(), items: cart.map((i) => { const p = byId(i.id); return { item_id: p.sku, item_name: p.nome, item_variant: i.v || undefined, price: p.preco || undefined, quantity: i.q }; }) });
    window.open(waLink(mensagemPedido()), "_blank", "noopener");
  }
  let tAviso;
  function aviso(t) {
    const el = $("#av");
    el.textContent = t;
    el.classList.add("on");
    clearTimeout(tAviso);
    tAviso = setTimeout(() => el.classList.remove("on"), 2400);
  }

  /* ---------- Painéis de filtros e de marcas ---------- */
  function painelFiltros() {
    abrir(`${cabDlg("Filtros")}<div class="its ff">${filtrosHTML()}</div><div class="pe">${nFiltros() ? `<button class="btn cl" data-limpa>Limpar filtros</button>` : ""}<button class="btn lar" data-fecha>Ver ${qtdTxt(lista.length)}</button></div>`, "f");
  }
  function painelMarcas() {
    const nl = VIEW !== "catalogo", n = nl ? null : contar("marca", (p) => p.marca);
    const m = nl ? marcas : marcas.filter((x) => n.get(x));
    abrir(`${cabDlg("Marcas")}<div class="bm"><input type="search" id="bm" placeholder="Buscar marca" aria-label="Buscar marca" autocomplete="off"></div><div class="its ml">${state.marca && !nl ? `<button data-marca="">Todas as marcas</button>` : ""}${m.map((x) => `<button data-marca="${esc(x)}"${!nl && x === state.marca ? ' aria-current="true"' : ""}><span>${esc(x)}</span>${n ? `<small>${mil(n.get(x))}</small>` : ""}</button>`).join("")}</div>`, "f");
  }

  /* ---------- Rotas ---------- */
  history.scrollRestoration = "manual";
  let tq, atual = location.hash || "#/", pilha = [atual], pos = {}, clicada = null;
  const limpaHash = () => location.hash || "#/";
  function lerRota() {
    const [path, qs = ""] = location.hash.replace(/^#\/?/, "").split("?"), [view, ...rest] = path.split("/");
    if (view === "produto") {
      let id = rest.join("/");
      try { id = decodeURIComponent(id); } catch {}
      const p = byId(id);
      if (p) return { v: "produto", p };
      return { v: "sumiu" };
    }
    if (view === "categorias") return { v: "categorias" };
    if (view === "catalogo") {
      const prm = new URLSearchParams(qs), cat = POR_DEPTO.has(prm.get("cat")) ? prm.get("cat") : "todos", g = (k) => prm.get(k) || "";
      state = {
        cat, sub: cat !== "todos" && POR_DEPTO.get(cat).some((p) => p.sub === g("sub")) ? g("sub") : "",
        marca: marcas.includes(g("marca")) ? g("marca") : "", q: g("q").trim(),
        sort: ORDENS.includes(g("ordem")) ? g("ordem") : "destaque", faixa: FAIXAS.some((f) => f[0] === g("preco")) ? g("preco") : "",
        disp: g("disp") === "1", oferta: g("ofertas") === "1", mv: g("maisvendidos") === "1",
      };
      return { v: "catalogo" };
    }
    return { v: "home" };
  }
  function tela(volta) {
    const r = lerRota(), g = volta && pos[limpaHash()];
    VIEW = r.v;
    produtoAtual = r.p || null;
    document.body.classList.toggle("prod", r.v === "produto" && !esgotado(r.p));
    let h, t = "";
    if (r.v === "produto") { h = vProduto(r.p); t = r.p.nome; }
    else if (r.v === "catalogo") { limite = (g && g.l) || PAGE; h = vLista(); t = titulo(); if (!g || !g.l) limite = PAGE; }
    else if (r.v === "categorias") { h = vCategorias(); t = "Categorias"; }
    else if (r.v === "sumiu") { h = `<section class="sec pl"><div class="vaz"><h1>Este produto saiu do catálogo</h1><p class="mut">Veja outros produtos ou pergunte no WhatsApp se ainda dá para conseguir.</p><div class="bts"><a class="btn" href="#/catalogo">Ver todos os produtos</a><a class="btn zp" href="${waLink(hello)}" target="_blank" rel="noopener">Perguntar no WhatsApp</a></div></div></section>`; t = "Produto não encontrado"; }
    else h = vInicio();
    $("#m").innerHTML = h;
    $("#m").removeAttribute("aria-busy");
    document.title = t ? `${t} · ${S.nome}` : TITULO;
    marcarNav();
    if (r.v === "home") inicio();
    if (r.v === "catalogo") vigiarLista();
  }
  function marcarNav() {
    const h = limpaHash(), eu = VIEW === "catalogo" ? (state.mv ? catalogHref({ mv: true }) : state.oferta ? catalogHref({ oferta: true }) : state.cat !== "todos" ? catalogHref({ cat: state.cat }) : h) : VIEW === "produto" ? catalogHref({ cat: produtoAtual.categoria }) : h;
    $$("#nav a,#aba a").forEach((e) => (e.getAttribute("href") === eu ? e.setAttribute("aria-current", "page") : e.removeAttribute("aria-current")));
  }
  function inicio() {
    const tr = $("#tr"), pt = $$(".pts i"), n = pt.length;
    let mexeu = false, ag = 0;
    tr.addEventListener("scroll", () => { if (!ag) ag = requestAnimationFrame(() => { ag = 0; const k = Math.round(tr.scrollLeft / tr.clientWidth); pt.forEach((e, i) => e.classList.toggle("on", i === k)); }); }, { passive: true });
    ["pointerdown", "wheel", "keydown", "focusin"].forEach((e) => $(".hero").addEventListener(e, () => (mexeu = true), { passive: true }));
    clearInterval(inicio.t);
    if (n > 1 && !calmo.matches) inicio.t = setInterval(() => {
      if (!tr.isConnected || mexeu) return clearInterval(inicio.t);
      if (document.hidden || dlg.open || tr.getBoundingClientRect().bottom < 200) return;
      tr.scrollTo({ left: ((Math.round(tr.scrollLeft / tr.clientWidth) + 1) % n) * tr.clientWidth, behavior: "smooth" });
    }, Math.min(15, Math.max(4, (banner && banner.intervalo) || 6)) * 1000);
    if ($("#gr")) regua();
    if (obF) obF.disconnect();
    obF = vigiar($("#fx"), () => maisFeed());
  }
  function regua() { const g = $("#gr"); g.style.setProperty("--v", ((g.value - g.min) / (g.max - g.min)) * 100 + "%"); $("#go").textContent = "R$ " + gasto; }

  // A foto do card cresce até a página do produto (navegadores sem o recurso só trocam de página)
  function troca(fn) {
    if (!document.startViewTransition || calmo.matches || document.hidden) return fn();
    const v = document.startViewTransition(fn);
    v.ready.catch(() => {});
    return v;
  }
  window.addEventListener("hashchange", () => {
    const novo = limpaHash();
    if (novo === atual) return;
    const volta = pilha.length > 1 && pilha[pilha.length - 2] === novo, antes = atual;
    pos[antes] = { y: scrollY, l: limite };
    atual = novo;
    volta ? pilha.pop() : pilha.push(novo);
    clearTimeout(tq);
    const q = /^#\/catalogo\?/.test(novo) ? new URLSearchParams(novo.split("?")[1]).get("q") || "" : "";
    if (document.activeElement !== input || input.value.trim() !== q) input.value = q;
    $("#limpa").hidden = !input.value;
    if (dlg.open) dlg.close();
    if (clicada && clicada.isConnected && novo.startsWith("#/produto/")) {
      const g = $("#fg");
      if (g) g.style.viewTransitionName = "none";
      clicada.style.viewTransitionName = "foto";
    }
    clicada = null;
    let alvo;
    const fn = () => {
      tela(volta);
      scrollTo({ top: volta && pos[novo] ? pos[novo].y : 0, behavior: "instant" });
      if (volta && antes.startsWith("#/produto/") && !novo.startsWith("#/produto/")) {
        let id = antes.slice(10);
        try { id = decodeURIComponent(id); } catch {}
        alvo = $$("[data-p]").filter((a) => a.dataset.p === id).map((a) => $(".ft", a)).find((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; });
        if (alvo) alvo.style.viewTransitionName = "foto";
      }
    };
    if (q && document.activeElement === input) return fn(); // digitando: sem animação
    const v = troca(fn), fim = () => { if (alvo) alvo.style.viewTransitionName = ""; };
    v && v.finished ? v.finished.finally(fim) : fim();
  });

  /* ---------- Menu do topo: uma linha só, do tamanho da tela ---------- */
  $("#nav").innerHTML = [["#/categorias", ic("cat", 'style="width:18px;height:18px"') + "Categorias"], MAIS_VENDIDOS.length ? [catalogHref({ mv: true }), "Mais vendidos"] : 0, OFERTAS.length ? [catalogHref({ oferta: true }), "Ofertas"] : 0, ...CATS.map((c) => [catalogHref({ cat: c.id }), esc(c.nome)]), ["/calculadora", "Calculadora de doses"]]
    .filter(Boolean).map(([h, t]) => `<a href="${h}">${t}</a>`).join("");
  function ajustarNav() {
    const nav = $("#nav"), a = [...nav.children];
    a.forEach((e) => (e.hidden = false));
    if (!nav.clientWidth) return;
    const w = a.map((e) => e.offsetWidth), vao = 26;
    let soma = w[0] + w[w.length - 1] + vao;
    for (let i = 1; i < a.length - 1; i++) { soma += w[i] + vao; if (soma > nav.clientWidth) { for (let k = i; k < a.length - 1; k++) a[k].hidden = true; break; } }
  }
  const dica = () => (input.placeholder = innerWidth < 360 ? "Buscar" : innerWidth <= 860 ? "Buscar produto" : "Buscar produto ou marca");
  let tr2;
  const medir = () => { dica(); ajustarNav(); };
  medir();
  window.addEventListener("resize", () => { clearTimeout(tr2); tr2 = setTimeout(medir, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ajustarNav);

  /* ---------- Cliques, digitação e formulários ---------- */
  document.addEventListener("click", (e) => {
    const g = (s) => e.target.closest(s);
    let b;
    if (e.target === dlg) return dlg.close();
    if (g("[data-fecha]")) return dlg.close();
    if ((b = g("a[data-p]"))) clicada = $(".ft", b);
    if ((b = g("[data-add]"))) { const p = byId(b.dataset.add); return p.variacoes && p.variacoes.length > 1 ? void (location.hash = prodHref(p)) : addSacola(p.id, (p.variacoes || [])[0] || "", 1); }
    if ((b = g("[data-compra]"))) { addSacola(b.dataset.compra, vr, qn); return sacola(); }
    if ((b = g("[data-qn]"))) {
      const p = produtoAtual, antes = qn;
      qn = Math.max(1, qn + Number(b.dataset.qn));
      if (p.estoque > 0 && qn > p.estoque) { qn = p.estoque; if (antes === qn) aviso(`Só temos ${p.estoque} em estoque`); }
      $("#qn").textContent = qn;
      $("#pz").href = comprarHref(p);
      return;
    }
    if ((b = g("[data-vr]"))) { vr = b.dataset.vr; $$("[data-vr]").forEach((x) => x.setAttribute("aria-pressed", x === b)); $("#pz").href = comprarHref(produtoAtual); return; }
    if ((b = g("[data-foto]"))) {
      $("#fg").outerHTML = fotoHTML(produtoAtual, 'id="fg"', b.dataset.foto, false);
      $$("[data-foto]").forEach((x) => (x === b ? x.setAttribute("aria-current", "true") : x.removeAttribute("aria-current")));
      return;
    }
    if ((b = g("[data-q]"))) {
      const [k, d] = b.dataset.q.split(",").map(Number), it = cart[k], p = byId(it.id), y = $(".its").scrollTop, f = $("#fp");
      if (f) cliente = { nome: f.nome.value, cidade: f.cidade.value };
      it.q += d;
      if (p.estoque > 0 && it.q > p.estoque) { it.q = p.estoque; aviso(`Só temos ${p.estoque} em estoque`); }
      if (it.q < 1) cart.splice(k, 1);
      salvar(); contador(true); marcarCards(p.id); sacola();
      $(".its").scrollTop = y;
      return;
    }
    if (g("[data-esvazia]")) { const ids = cart.map((i) => i.id); cart = []; salvar(); contador(); ids.forEach(marcarCards); return sacola(); }
    if (g("[data-sac]")) return sacola();
    if (g("[data-volta]")) return pilha.length > 1 ? history.back() : void (location.hash = catalogHref({ cat: produtoAtual.categoria }));
    if (g("[data-filtros]")) return painelFiltros();
    if (g("[data-marcas]")) return painelMarcas();
    if ((b = g("[data-marca]"))) { dlg.close(); return VIEW === "catalogo" ? setFiltro({ marca: b.dataset.marca }) : void (location.hash = catalogHref({ marca: b.dataset.marca })); }
    if (g("[data-limpa]")) { limpar(); if (dlg.open) dlg.close(); return; }
    if (g("[data-mais]")) { if (maisLista(true)) { obL.unobserve($("#lx")); obL.observe($("#lx")); } return; }
    if (g("[data-feed]")) { if (maisFeed(true)) { obF.unobserve($("#fx")); obF.observe($("#fx")); } return; }
    if ((b = g("[data-rol]"))) { const h = b.closest(".hero"), r = h ? $("#tr") : $(".rail", b.closest(".sec")); return r.scrollBy({ left: b.dataset.rol * r.clientWidth * (h ? 1 : 0.8), behavior: "smooth" }); }
    if ((b = g("#fs [data-g]"))) {
      feedG = b.dataset.g; feedN = 20;
      $$("#fs button").forEach((x) => x.setAttribute("aria-pressed", x === b));
      $("#fd").innerHTML = feed(feedG).slice(0, 20).map(card).join("");
      $("#fb").hidden = true;
      obF.unobserve($("#fx")); obF.observe($("#fx"));
      return;
    }
    if (g("#limpa")) { input.value = ""; $("#limpa").hidden = true; input.focus(); if (VIEW === "catalogo" && state.q) { clearTimeout(tq); location.hash = "#/"; } }
  });
  function buscar() {
    clearTimeout(tq);
    const v = input.value.trim();
    if (!v) { if (VIEW === "catalogo" && state.q) location.hash = "#/"; return; }
    if (norm(v).length < 2) return;
    if (VIEW === "catalogo" && state.q) { if (v === state.q) return; Object.assign(state, VAZIO, { q: v }); refazer(); scrollTo({ top: 0, behavior: "instant" }); }
    else location.hash = catalogHref({ q: v });
  }
  let rq;
  document.addEventListener("input", (e) => {
    const x = e.target;
    if (x.id === "gr") {
      gasto = +x.value;
      regua();
      cancelAnimationFrame(rq);
      rq = requestAnimationFrame(() => { const c = $("#gc"), l = cabem(), k = l.map((p) => p.id).join(); if (c.dataset.k !== k) { c.dataset.k = k; c.innerHTML = l.map(card).join(""); c.scrollLeft = 0; } });
    }
    if (x === input) { $("#limpa").hidden = !x.value; clearTimeout(tq); tq = setTimeout(buscar, TOQUE ? 280 : 160); }
    if (x.id === "bm") { const q = norm(x.value.trim()); $$(".ml button").forEach((b) => (b.hidden = !norm(b.dataset.marca).includes(q))); }
  });
  document.addEventListener("change", (e) => {
    const k = e.target.dataset.f;
    if (!k) return;
    setFiltro({ [k]: k === "disp" ? e.target.checked : e.target.value });
    if (dlg.open) painelFiltros();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "fp") return enviarPedido(e.target);
    buscar();
    input.blur();
  });
  $("#pula").addEventListener("click", () => { const h = $("#m h1") || $("#m"); h.setAttribute("tabindex", "-1"); h.focus(); });

  /* ---------- Topo e rodapé ---------- */
  $("#wa").href = waLink(hello);
  $("#ro").innerHTML = `<div class="rl"><a href="#/catalogo">Todos os produtos</a><a href="#/categorias">Categorias</a><a href="/calculadora">Calculadora de doses</a><a href="/grupo-vip">Grupo VIP</a><a href="${waLink(hello)}" target="_blank" rel="noopener">WhatsApp</a>${S.instagram ? `<a href="${esc(S.instagram)}" target="_blank" rel="noopener">Instagram</a>` : ""}</div><p>${esc([S.slogan, S.cidade, S.horario].filter(Boolean).join(". "))}</p><p>© ${new Date().getFullYear()} ${esc(S.nome)}. Todos os direitos reservados.</p>`;

  /* Frases do topo: o aviso do painel primeiro, as fixas o ano todo, e a da época entra e sai sozinha pela data */
  const MV = MAIS_VENDIDOS.length ? catalogHref({ mv: true }) : "#/catalogo", OF = OFERTAS.length ? catalogHref({ oferta: true }) : "#/catalogo", NV = catalogHref({ sort: "recentes" }), TD = "#/categorias";
  const PF = POR_DEPTO.has("perfumes-arabes") ? catalogHref({ cat: "perfumes-arabes" }) : "#/catalogo";
  const FIXAS=[["Entrega Rápida",TD],["Importado a preço de atacado",MV],[CARTAO.n > 1 ? `Varejo em até ${CARTAO.n}x no cartão` : "Atacado e varejo",TD],["Ofertas com data para acabar",OF]];
  function epoca(h){
   const a=h.getFullYear(),d=(m,x,y=a)=>new Date(y,m-1,x),mais=(q,n)=>new Date(q.getFullYear(),q.getMonth(),q.getDate()+n),dom=(m,n)=>{const p=d(m,1);return d(m,1+(7-p.getDay())%7+7*(n-1))};
   const g=a%19,c=a/100|0,k=(c-(c/4|0)-((8*c+13)/25|0)+19*g+15)%30,i=k-(k/28|0)*(1-(29/(k+1)|0)*((21-g)/11|0)),j=(a+(a/4|0)+i+2-c+(c/4|0))%7,l=i-j,mp=3+((l+40)/44|0),pas=d(mp,l+28-31*(mp/4|0));
   const bf=mais(d(11,1),(11-d(11,1).getDay())%7+22),hj=d(h.getMonth()+1,h.getDate());
   const E=[[d(1,1),d(1,6),"Ano novo, achados novos",NV],[mais(pas,-57),mais(pas,-47),"Carnaval pronto pra brilhar",PF],[d(3,1),d(3,8),"Presentes no Dia da Mulher",PF],[mais(pas,-10),pas,"Páscoa com presente importado",MV],[mais(dom(5,2),-20),dom(5,2),"Mãe merece importado",PF],[d(5,25),d(6,12),"Presente para os namorados",PF],[mais(dom(8,2),-20),dom(8,2),"Pai também gosta de importado",PF],[d(9,22),d(10,3),"Primavera de perfume novo",PF],[mais(bf,-18),mais(bf,-1),"Esquenta Black Friday",OF],[bf,mais(bf,3),"Black Friday Rota",OF],[d(12,1),d(12,25),"Natal a preço de atacado",MV],[d(12,26),d(12,31),"Vire o ano de perfume novo",PF]];
   const r=E.find(e=>hj>=e[0]&&hj<=e[1]);return r?[r[2],r[3]]:null}
  {
   const so = (t) => norm(t).replace(/[^a-z0-9]+/g, " ").trim(), fx = banner && banner.faixa && banner.faixa.texto ? banner.faixa : null;
   const h = fx && hrefBanner(fx.link), aviso1 = fx ? [[esc(fx.texto), h ? h.href : TD, h && h.ext]] : [];
   const s = epoca(new Date()), fixas = FIXAS.filter((f) => (!fx || so(f[0]) !== so(fx.texto)) && (OFERTAS.length || f[1] !== OF));
   const L = [...aviso1, ...(s ? [s, fixas[0], s, ...fixas.slice(1)] : fixas)], f = $("#frase");
   let n = 0;
   const por = () => { f.innerHTML = `<a href="${esc(L[n][1])}"${L[n][2] ? ' target="_blank" rel="noopener"' : ""}>${L[n][0]}</a>`; };
   por();
   setInterval(() => { if (document.hidden || f.matches(":hover,:focus-within")) return; n = (n + 1) % L.length; por(); }, 4500);
  }

  contador();
  tela();
})();
