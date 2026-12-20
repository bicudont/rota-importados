(async () => {
  const S = window.STORE;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "outros";
  const money = (v, cur) => v.toLocaleString("pt-BR", { style: "currency", currency: cur });

  // Imagem reserva caso o link falhe ou o produto não tenha foto
  const fallback = (nome) =>
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eef4ff"/><stop offset="1" stop-color="#dce8fb"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><text x="200" y="225" font-family="Arial" font-weight="700" font-size="120" text-anchor="middle" fill="#0055cc">${esc(String(nome).charAt(0))}</text></svg>`
    );
  window.__imgErr = (img) => { img.onerror = null; img.src = fallback(img.alt || "R"); };

  /* ---------- Dados: loja.json do Catálogo Pro, ou produtos do config.js ---------- */
  // MOEDA: moeda exibida. Se a base estiver em US$ e houver cotação, converte para R$.
  let PRODUTOS, CATS, MOEDA = "BRL", COTACAO = null;
  let proximaVirada = Infinity; // próximo início de oferta agendada (ms)

  async function carregarLoja() {
    try {
      const r = await fetch("data/loja.json", { cache: "no-cache" });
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
      const r = await fetch("data/site.json", { cache: "no-cache" });
      return r.ok ? await r.json() : {};
    } catch {
      return {};
    }
  }

  // Banners do topo da página inicial (aba Banner do painel)
  async function carregarBanner() {
    try {
      const r = await fetch("data/banner.json", { cache: "no-cache" });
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
  const cartaoTxt = (v, curto) =>
    CARTAO.n > 1
      ? curto ? `ou ${CARTAO.n}x de ${fmt(parcela(v))} no cartão` : `ou ${fmt(noCartao(v))} no cartão em até ${CARTAO.n}x de ${fmt(parcela(v))}`
      : `ou ${fmt(noCartao(v))} no cartão`;
  // Preço de varejo (sem câmbio de varejo configurado, igual ao atacado)
  // Orçamento: valor unitário sempre; com mais de 1 unidade, também o total da linha
  const unTotal = (v, q) => `${fmt(v)} un.${q > 1 ? ` · total ${fmt(v * q)}` : ""}`;
  const varejo = (p) => (p.precoVarejo != null ? p.precoVarejo : p.preco);
  const catName = (id) => (CATS.find((c) => c.id === id) || {}).nome || "";
  // Subcategorias de um departamento: as que têm produtos, na ordem criada no painel
  const SUBS_SITE = (site && site.subcategorias) || {};
  const subsDoDepto = (catId) => {
    if (catId === "todos") return [];
    const usadas = new Set(PRODUTOS.filter((p) => p.categoria === catId && p.sub).map((p) => p.sub));
    const ordem = SUBS_SITE[catName(catId)] || [];
    return [...usadas].sort((a, b) => ((ordem.indexOf(a) + 1) || 1e4) - ((ordem.indexOf(b) + 1) || 1e4) || a.localeCompare(b));
  };
  const POS_CAT = new Map(CATS.map((c, i) => [c.id, i]));
  const posCat = (id) => (POS_CAT.has(id) ? POS_CAT.get(id) : CATS.length);
  // Códigos "EPIC-" passaram a ser "ADM1-": links e carrinhos antigos continuam encontrando o produto
  const byId = (id) => PRODUTOS.find((p) => p.id === id) || (/^EPIC-/i.test(id) ? PRODUTOS.find((p) => p.id === id.replace(/^EPIC-/i, "ADM1-")) : undefined);
  const foto = (p) => p.imagens[0] || fallback(p.nome);
  const esgotado = (p) => p.estoque === 0;
  const waLink = (text) => `https://wa.me/${S.whatsapp}${text ? "?text=" + encodeURIComponent(text) : ""}`;
  const skuTxt = (p) => (p.sku ? ` [${p.sku}]` : "");
  const marcas = [...new Set(PRODUTOS.map((p) => p.marca).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const temEstoque = PRODUTOS.some((p) => p.estoque != null);

  /* ---------- Endereços (rotas com #, sem mudar o servidor) ---------- */
  const PAGE = 24;
  const ORDENS = ["destaque", "recentes", "menor", "maior", "nome"];
  let state = { cat: "todos", sub: "", marca: "", q: "", sort: "destaque", disp: false, oferta: false, mv: false, limite: PAGE };
  // Em oferta agora (preço anterior maior que o atual)
  const ehOferta = (p) => !!(p.preco && p.precoAntigo && p.preco < p.precoAntigo);
  // Mais vendidos: escolhidos no painel (etiqueta "Mais vendido")
  const ehMaisVendido = (p) => (p.tags || []).some((t) => /^mais\s+vendid/i.test(t));
  let VIEW = "home";
  const TITULO = document.title;

  const prodHref = (p) => "#/produto/" + encodeURIComponent(p.id);
  function catalogHref(o = {}) {
    const st = { cat: "todos", sub: "", marca: "", q: "", sort: "destaque", disp: false, oferta: false, mv: false, ...o };
    const prm = new URLSearchParams();
    if (st.oferta) prm.set("ofertas", "1");
    if (st.mv) prm.set("maisvendidos", "1");
    if (st.cat !== "todos") prm.set("cat", st.cat);
    if (st.cat !== "todos" && st.sub) prm.set("sub", st.sub);
    if (st.marca) prm.set("marca", st.marca);
    if (st.q) prm.set("q", st.q);
    if (st.sort !== "destaque") prm.set("ordem", st.sort);
    if (st.disp) prm.set("disp", "1");
    const s = prm.toString();
    return "#/catalogo" + (s ? "?" + s : "");
  }
  // Atualiza o endereço sem criar novo item no histórico (filtros dentro da listagem)
  const syncURL = () => { if (VIEW === "catalogo") history.replaceState(null, "", catalogHref(state)); };

  /* ---------- Textos gerais ---------- */
  $("#heroSlogan").textContent = S.slogan;
  $("#footerInfo").textContent = [S.slogan, S.cidade, S.horario].filter(Boolean).join(" · ");
  $("#year").textContent = new Date().getFullYear();
  if (S.instagram) $("#footerInsta").href = S.instagram;
  else $("#footerInsta").remove();
  const hello = `Olá, ${S.nome}! Vim pelo catálogo e gostaria de mais informações.`;
  ["#heroWhats", "#floatWhats", "#footerWhats", "#emptyWhats", "#headWhats", "#menuWhats"].forEach((s) => {
    const a = $(s);
    a.href = waLink(hello);
    a.target = "_blank";
    a.rel = "noopener";
  });

  /* ---------- Destaque principal: só dados reais ---------- */
  // Fotos: os produtos mais recentes que têm foto (o bloco some se não houver 3 fotos reais)
  const comFoto = PRODUTOS.filter((p) => p.imagens.length && !esgotado(p)).sort((a, b) => (b.adicionado || 0) - (a.adicionado || 0)).slice(0, 3);
  if (loja && comFoto.length === 3) {
    $("#heroVisual").innerHTML = comFoto
      .map(
        (p, i) => `<a href="${prodHref(p)}" class="hero__card hero__card--${"abc"[i]}" aria-label="Ver ${esc(p.nome)}">
          <img src="${esc(p.imagens[0])}" alt="" onerror="__imgErr(this)" />
          <span class="hero__tag"><b>${esc(p.nome)}</b>${p.preco == null ? "" : `<span>${esc(fmt(p.preco))}</span>`}</span>
        </a>`
      )
      .join("");
    $("#heroVisual").hidden = false;
  }
  // Atalhos para os departamentos com mais produtos
  const qtd = PRODUTOS.reduce((m, p) => ((m[p.categoria] = (m[p.categoria] || 0) + 1), m), {});
  {
    // os 4 primeiros na ordem do painel (antes: os 4 com mais produtos)
    const top = CATS.filter((c) => qtd[c.id]).slice(0, 4);
    if (top.length > 1) {
      $("#heroCats").innerHTML = `<span>Explore:</span>` + top.map((c) => `<a href="${catalogHref({ cat: c.id })}">${esc(c.nome)}</a>`).join("");
      $("#heroCats").hidden = false;
    }
  }
  if (loja && loja.generated && !isNaN(Date.parse(loja.generated))) {
    $("#heroPill").textContent = `Catálogo atualizado em ${new Date(loja.generated).toLocaleDateString("pt-BR")}`;
    $("#heroPill").hidden = false;
  }
  {
    const stats = [[PRODUTOS.length, PRODUTOS.length === 1 ? "produto" : "produtos"], [CATS.length, CATS.length === 1 ? "departamento" : "departamentos"]];
    if (marcas.length) stats.splice(1, 0, [marcas.length, marcas.length === 1 ? "marca" : "marcas"]);
    $("#heroStats").innerHTML = stats.map(([n, t]) => `<li><b>${n.toLocaleString("pt-BR")}</b><span>${t}</span></li>`).join("");
  }

  /* ---------- Banners do painel (substituem o destaque automático quando houver algum ativo) ---------- */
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
  {
    const lista = (banner && Array.isArray(banner.slides) ? banner.slides : []).filter((s) => s.ativo !== false && (s.layout === "lado" ? s.titulo : s.imagem));
    if (lista.length) {
      const hero = $(".hero");
      const url = (arq) => "data/banners/" + encodeURIComponent(arq);
      const html = lista.map((s, i) => {
        const carga = i === 0 ? ' fetchpriority="high"' : ' loading="lazy"';
        const pic = (cls) => (s.imagem ? `<picture>${s.imagemCelular ? `<source media="(max-width: 768px)" srcset="${url(s.imagemCelular)}">` : ""}<img class="${cls}" src="${url(s.imagem)}" alt="${esc(s.alt || "")}"${carga} decoding="async"></picture>` : "");
        const tag = i === 0 ? "h1" : "h2";
        const botoes = [[s.btn1, "btn--primary"], [s.btn2, "btn--ghost"]].map(([b, cls]) => { const h = b && b.texto && hrefBanner(b.link); return h ? `<a class="btn ${cls}" ${attrsLink(h)}>${esc(b.texto)}</a>` : ""; }).join("");
        const texto = `<div class="bn__txt">${s.etiqueta ? `<span class="pill">${esc(s.etiqueta)}</span>` : ""}<${tag} class="bn__titulo">${esc(s.titulo)}</${tag}>${s.subtitulo ? `<p class="hero__sub">${esc(s.subtitulo)}</p>` : ""}${botoes ? `<div class="hero__actions">${botoes}</div>` : ""}</div>`;
        let corpo;
        if (s.layout === "imagem") {
          const h = hrefBanner(s.link);
          const titulo = i === 0 ? `<h1 class="vh">${esc(s.alt || S.nome)}</h1>` : ""; // a página continua com um título principal
          corpo = titulo + (h ? `<a class="bn__link" ${attrsLink(h)}>${pic("bn__arte")}</a>` : pic("bn__arte"));
        } else if (s.layout === "fundo") corpo = `${pic("bn__bg")}<div class="container bn__inner">${texto}</div>`;
        else corpo = `<div class="container bn__inner bn__inner--lado">${texto}${s.imagem ? `<div class="bn__visual">${pic("bn__img")}</div>` : ""}</div>`;
        return `<div class="bn__slide bn--${s.layout}${i ? "" : " is-on"}" role="group" aria-roledescription="slide" aria-label="${i + 1} de ${lista.length}"${i ? ' aria-hidden="true" inert' : ""}>${corpo}</div>`;
      }).join("");
      const controles = lista.length > 1
        ? `<div class="bn__ctrl"><button type="button" data-bn="-1" aria-label="Banner anterior">‹</button><div class="bn__dots">${lista.map((_, i) => `<button type="button" class="bn__dot" data-bn-ir="${i}" aria-label="Ir para o banner ${i + 1}"${i ? "" : ' aria-current="true"'}></button>`).join("")}</div><button type="button" data-bn="1" aria-label="Próximo banner">›</button><button type="button" class="bn__pausa" aria-label="Pausar a troca automática">❚❚</button></div>`
        : "";
      hero.classList.add("hero--bn");
      hero.innerHTML = `<div class="bn" aria-roledescription="carrossel" aria-label="Destaques">${`<div class="bn__track">${html}</div>`}${controles}</div>`;

      if (lista.length > 1) {
        const slides = [...hero.querySelectorAll(".bn__slide")], dots = [...hero.querySelectorAll(".bn__dot")];
        const espera = Math.min(15, Math.max(4, banner.intervalo || 6)) * 1000;
        let atual = 0, timer = null, sobre = false;
        let pausado = matchMedia("(prefers-reduced-motion: reduce)").matches;
        const pausa = hero.querySelector(".bn__pausa");
        const marcarPausa = () => { pausa.textContent = pausado ? "▶" : "❚❚"; pausa.setAttribute("aria-label", pausado ? "Retomar a troca automática" : "Pausar a troca automática"); };
        const agendar = () => { clearTimeout(timer); if (!pausado && !sobre && !document.hidden) timer = setTimeout(() => ir(atual + 1), espera); };
        function ir(n) {
          atual = (n + slides.length) % slides.length;
          slides.forEach((el, i) => {
            const on = i === atual;
            el.classList.toggle("is-on", on);
            el.toggleAttribute("inert", !on);
            on ? el.removeAttribute("aria-hidden") : el.setAttribute("aria-hidden", "true");
          });
          dots.forEach((d, i) => (i === atual ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")));
          agendar();
        }
        hero.addEventListener("click", (e) => {
          const b = e.target.closest("[data-bn]"), d = e.target.closest("[data-bn-ir]");
          if (b) ir(atual + Number(b.dataset.bn));
          if (d) ir(Number(d.dataset.bnIr));
          if (e.target.closest(".bn__pausa")) { pausado = !pausado; marcarPausa(); agendar(); }
        });
        hero.addEventListener("mouseenter", () => { sobre = true; clearTimeout(timer); });
        hero.addEventListener("mouseleave", () => { sobre = false; agendar(); });
        hero.addEventListener("focusin", () => { sobre = true; clearTimeout(timer); });
        hero.addEventListener("focusout", (e) => { if (!hero.contains(e.relatedTarget)) { sobre = false; agendar(); } });
        document.addEventListener("visibilitychange", agendar);
        // Deslizar com o dedo no celular
        let x0 = null;
        hero.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
        hero.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) ir(atual + (dx < 0 ? 1 : -1)); x0 = null; }, { passive: true });
        marcarPausa();
        agendar();
      }
    }
  }

  // Diferenciais: descrevem como a loja funciona hoje (nada de garantias ou prazos não confirmados)
  {
    const perks = [
      ["💬", "Atendimento pelo WhatsApp", "Tire dúvidas sobre qualquer produto"],
      ["🛒", "Pedido em poucos cliques", "Monte o carrinho e envie pelo WhatsApp"],
    ];
    if (PRODUTOS.some((p) => p.preco != null)) perks.push(["💳", CARTAO.n > 1 ? `Pix ou cartão em até ${CARTAO.n}x` : "Pix ou cartão", "Pague como preferir"]);
    if (temEstoque) perks.push(["📦", "Estoque atualizado", "Disponibilidade de cada produto"]);
    $("#perks").innerHTML = perks.map(([i, b, s]) => `<div class="perk"><span aria-hidden="true">${i}</span><div><b>${b}</b><small>${s}</small></div></div>`).join("");
    $("#perks").style.setProperty("--cols", perks.length);
  }

  // Faixa superior: aviso do painel, formas de pagamento e atendimento pelo WhatsApp (a cotação do dólar é interna)
  {
    // Palavras-chave em branco (<b>), o restante no tom mais suave da faixa
    const itens = [`<a href="${waLink(hello)}" target="_blank" rel="noopener" class="topbar__wa">Atendimento pelo <b>WhatsApp</b></a>`];
    if (PRODUTOS.some((p) => p.preco != null)) itens.unshift(`<span class="topbar__pag"><b>Pix</b> ou <b>cartão</b>${CARTAO.n > 1 ? ` em até <b>${CARTAO.n}x</b>` : ""}</span>`);
    itens.unshift(`<a href="/calculadora" class="topbar__calc">🧮 <b>Calculadora de Doses</b></a>`);
    // Aviso definido no painel (aba Banner)
    const fx = banner && banner.faixa;
    if (fx && fx.texto) {
      const h = hrefBanner(fx.link);
      itens.unshift(h ? `<a ${attrsLink(h)}><b>${esc(fx.texto)}</b></a>` : `<span><b>${esc(fx.texto)}</b></span>`);
    }
    $("#topbar").innerHTML = itens.join('<span class="topbar__sep" aria-hidden="true"></span>');
  }

  /* ---------- Navegação de departamentos (só os setores cadastrados) ---------- */
  // Barra de departamentos em uma linha só, do tamanho da tela: mostra Ofertas, Mais vendidos e os
  // departamentos principais (na ordem do painel) que couberem; o resto fica no botão "Departamentos".
  function ajustarNav() {
    const ul = $("#navLinks");
    if (!ul) return;
    const itens = [...ul.children];
    itens.forEach((li) => (li.hidden = false));
    if (!ul.clientWidth) return; // barra escondida
    for (let i = itens.length - 1; i >= 0 && ul.scrollWidth > ul.clientWidth + 1; i--) {
      if (itens[i].querySelector(".nav__link--promo, .nav__link--mv") && i > 0) continue; // Ofertas/Mais vendidos ficam por último
      itens[i].hidden = true;
    }
    for (let i = itens.length - 1; i >= 0 && ul.scrollWidth > ul.clientWidth + 1; i--) itens[i].hidden = true;
  }
  let navT;
  window.addEventListener("resize", () => { clearTimeout(navT); navT = setTimeout(ajustarNav, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ajustarNav);
  const deptos = [{ id: "todos", nome: "Todos os produtos" }, ...CATS];
  const deptBtn = $("#deptBtn"), deptMenu = $("#deptMenu");
  const nDept = (id) => (id === "todos" ? PRODUTOS.length : qtd[id] || 0);

  // "Ofertas" é sempre o primeiro item dos menus (só aparece quando há produto em oferta)
  const nOfertas = PRODUTOS.filter((p) => ehOferta(p) && !esgotado(p)).length;
  const hrefOfertas = catalogHref({ oferta: true });
  // "Mais vendidos" logo depois de Ofertas (só aparece quando há produto marcado no painel)
  const nMv = PRODUTOS.filter(ehMaisVendido).length;
  const hrefMv = catalogHref({ mv: true });
  const navMv = nMv ? `<li><a href="${hrefMv}" class="nav__link nav__link--mv" data-cat="__maisvendidos">Mais vendidos</a></li>` : "";
  const itMv = (cls) => (nMv ? `<li><a href="${hrefMv}" class="${cls} ${cls}--mv" data-cat="__maisvendidos"><span><i class="mv-star" aria-hidden="true">★</i>Mais vendidos</span><small>${nMv}</small></a></li>` : "");
  $("#navLinks").innerHTML = (nOfertas ? `<li><a href="${hrefOfertas}" class="nav__link nav__link--promo" data-cat="__ofertas">Ofertas</a></li>` : "") + navMv +
    CATS.map((c) => `<li><a href="${catalogHref({ cat: c.id })}" class="nav__link" data-cat="${esc(c.id)}">${esc(c.nome)}</a></li>`).join("");
  ajustarNav();
  deptMenu.innerHTML = `<ul>${nOfertas ? `<li><a href="${hrefOfertas}" class="dept__item dept__item--promo" data-cat="__ofertas"><span><i class="promo-dot" aria-hidden="true"></i>Ofertas</span><small>${nOfertas}</small></a></li>` : ""}${itMv("dept__item")}${deptos
    .map((c) => `<li><a href="${catalogHref({ cat: c.id })}" class="dept__item" data-cat="${esc(c.id)}"><span>${esc(c.nome)}</span><small>${nDept(c.id)}</small></a></li>`)
    .join("")}</ul>`;
  $("#menuList").innerHTML = (nOfertas ? `<li><a href="${hrefOfertas}" class="menu__item menu__item--promo" data-cat="__ofertas"><span><i class="promo-dot" aria-hidden="true"></i>Ofertas</span><small>${nOfertas}</small></a></li>` : "") + itMv("menu__item") + deptos
    .map((c) => `<li><a href="${catalogHref({ cat: c.id })}" class="menu__item" data-cat="${esc(c.id)}"><span>${esc(c.nome)}</span><small>${nDept(c.id)}</small></a></li>`)
    .join("") + `<li><a href="/calculadora" class="menu__item"><span>🧮 Calculadora de doses</span></a></li>`;

  const setDept = (open) => {
    deptMenu.hidden = !open;
    deptBtn.setAttribute("aria-expanded", String(open));
  };
  deptBtn.addEventListener("click", () => setDept(deptMenu.hidden));
  document.addEventListener("click", (e) => { if (!e.target.closest("#dept")) setDept(false); });
  $("#dept").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { setDept(false); deptBtn.focus(); }
  });
  $("#openMenu").addEventListener("click", () => show($("#menu")));

  // Marca o departamento atual em todos os menus
  function marcarDepartamento() {
    const atual = VIEW === "catalogo" ? (state.mv && state.cat === "todos" ? "__maisvendidos" : state.oferta && state.cat === "todos" ? "__ofertas" : state.cat) : VIEW === "produto" && produtoAtual ? produtoAtual.categoria : null;
    document.querySelectorAll(".nav__link, .dept__item, .menu__item").forEach((el) => {
      const on = el.dataset.cat === atual;
      el.classList.toggle("active", on);
      if (on) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    });
  }

  /* ---------- Busca: mesmo filtro do catálogo + sugestões ---------- */
  const input = $("#search"), suggest = $("#suggest");
  let sugIdx = -1, sugList = [];
  // Texto de busca (só o começo da descrição: o nome já diz o essencial e o índice fica leve no celular)
  const textoBusca = (p) => p._busca || (p._busca = norm(`${p.nome} ${p.marca} ${p.sku} ${p.tipo} ${p.sub} ${catName(p.categoria)} ${String(p.descricao || "").slice(0, 300)}`));
  // Termo normalizado com cache (o mesmo termo é comparado com todos os produtos)
  let qCache = [null, ""];
  const qNorm = (t) => (t === qCache[0] ? qCache[1] : (qCache = [t, norm(t)])[1]);
  // Resultado da busca calculado uma vez por termo (e não a cada filtro/contagem).
  // Se o termo novo continua o anterior ("sab" → "saba"), procura só entre os que já casaram.
  let qAtual = null, qPool = [], qGen = 0;
  function poolBusca(q) {
    if (q === qAtual) return qPool;
    const base = qAtual && q.startsWith(qAtual) ? qPool : PRODUTOS;
    // Cada palavra pode estar em qualquer parte ("sabah lattafa" acha "Lattafa ... Sabah")
    const pal = q.split(/\s+/).filter(Boolean);
    qPool = base.filter((p) => { const t = textoBusca(p); return pal.every((w) => t.includes(w)); });
    qGen++;
    for (const p of qPool) p._qg = qGen;
    qAtual = q;
    return qPool;
  }
  // Prepara o índice de busca aos poucos, quando o navegador está livre (a 1ª busca no celular não trava)
  (function prepararIndice(i = 0) {
    const ocioso = window.requestIdleCallback || ((f) => setTimeout(() => f({ timeRemaining: () => 8 }), 50));
    ocioso((d) => {
      while (i < PRODUTOS.length && d.timeRemaining() > 2) for (const fim = Math.min(i + 200, PRODUTOS.length); i < fim; i++) textoBusca(PRODUTOS[i]);
      if (i < PRODUTOS.length) prepararIndice(i);
    });
  })();

  function fecharSugestoes() {
    suggest.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    sugIdx = -1;
  }

  function mostrarSugestoes() {
    const termo = input.value.trim();
    const q = qNorm(termo);
    if (q.length < 2) return fecharSugestoes();
    const todos = poolBusca(q);
    sugList = todos.slice(0, 6);
    sugIdx = -1;
    suggest.innerHTML = todos.length
      ? sugList
          .map(
            (p, i) => `<a href="${prodHref(p)}" class="sug" id="sug-${i}" role="option" aria-selected="false">
          <img src="${esc(foto(p))}" alt="" loading="lazy" onerror="__imgErr(this)" />
          <span class="sug__txt"><b>${esc(p.nome)}</b><small>${esc([p.marca, p.sku ? "Cód. " + p.sku : ""].filter(Boolean).join(" · ") || catName(p.categoria))}</small></span>
          <span class="sug__price">${p.preco == null ? "Consultar" : esc(fmt(p.preco))}</span>
        </a>`
          )
          .join("") + `<button type="submit" form="searchForm" class="sug__all">Ver todos os ${todos.length} resultados</button>`
      : `<p class="sug__none">Nenhum produto encontrado para “${esc(termo)}”.</p>`;
    suggest.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function marcarSugestao(i) {
    const itens = suggest.querySelectorAll(".sug");
    if (!itens.length) return;
    sugIdx = (i + itens.length) % itens.length;
    itens.forEach((el, k) => el.setAttribute("aria-selected", String(k === sugIdx)));
    input.setAttribute("aria-activedescendant", "sug-" + sugIdx);
  }

  let tBusca = 0;
  const TOQUE = window.matchMedia && matchMedia("(pointer: coarse)").matches; // celular: espera um pouco mais entre as letras
  input.addEventListener("input", () => {
    // Espera uma pausa curta na digitação antes de filtrar (evita travar no celular)
    clearTimeout(tBusca);
    tBusca = setTimeout(() => {
      // Na listagem, a busca filtra a lista; nas outras páginas, só mostra sugestões
      if (VIEW === "catalogo" && state.q !== input.value.trim()) {
        state.q = input.value.trim();
        state.limite = PAGE;
        render();
        syncURL();
      }
      mostrarSugestoes();
    }, TOQUE ? 320 : 220);
  });
  input.addEventListener("focus", mostrarSugestoes);
  input.addEventListener("keydown", (e) => {
    if (suggest.hidden) return;
    if (e.key === "ArrowDown") { e.preventDefault(); marcarSugestao(sugIdx + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); marcarSugestao(sugIdx - 1); }
    else if (e.key === "Escape") fecharSugestoes();
    else if (e.key === "Enter" && sugIdx >= 0) { e.preventDefault(); location.hash = prodHref(sugList[sugIdx]); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest("#searchWrap")) fecharSugestoes(); });

  // Enviar a busca mostra todos os resultados, sem filtro de departamento ou marca
  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    fecharSugestoes();
    input.blur();
    location.hash = catalogHref({ q: input.value.trim(), sort: state.sort });
  });

  /* ---------- Listagem: filtros, ordenação e contagem ---------- */
  const matches = (p, o, ignorar) => {
    const q = qNorm(o.q);
    return (
      (ignorar === "cat" || o.cat === "todos" || p.categoria === o.cat) &&
      (ignorar === "cat" || ignorar === "sub" || !o.sub || p.sub === o.sub) &&
      (ignorar === "marca" || !o.marca || p.marca === o.marca) &&
      (ignorar === "disp" || !o.disp || !esgotado(p)) &&
      (ignorar === "oferta" || !o.oferta || ehOferta(p)) &&
      (ignorar === "mv" || !o.mv || ehMaisVendido(p)) &&
      (!q || (poolBusca(q), p._qg === qGen))
    );
  };
  // Com busca, as varreduras partem só dos produtos que casaram com o termo
  const baseLista = () => { const q = qNorm(state.q); return q ? poolBusca(q) : PRODUTOS; };

  function filtered() {
    let list = baseLista().filter((p) => matches(p, state));
    const price = (p) => (p.preco == null ? Infinity : p.preco);
    if (state.sort === "menor") list = [...list].sort((a, b) => price(a) - price(b));
    if (state.sort === "maior") list = [...list].sort((a, b) => (b.preco ?? -1) - (a.preco ?? -1));
    if (state.sort === "nome") list = [...list].sort((a, b) => a.nome.localeCompare(b.nome));
    if (state.sort === "recentes") list = [...list].sort((a, b) => (b.adicionado || 0) - (a.adicionado || 0));
    // "Destaques" em todos os departamentos: segue a ordem dos departamentos definida no painel
    if (state.sort === "destaque" && state.oferta) list = [...list].sort((a, b) => a.preco / a.precoAntigo - b.preco / b.precoAntigo); // maior desconto primeiro
    else if (state.sort === "destaque" && state.cat === "todos") list = [...list].sort((a, b) => posCat(a.categoria) - posCat(b.categoria));
    // esgotados sempre por último
    return [...list].sort((a, b) => esgotado(a) - esgotado(b));
  }

  function setFiltro(changes) {
    Object.assign(state, changes, { limite: PAGE });
    render();
    syncURL();
  }

  function renderFiltros() {
    // Conta por grupo numa passada só: { total, por: Map(chave -> quantidade) }
    const cache = {};
    const grupo = (ign, chave) => {
      if (cache[ign]) return cache[ign];
      const por = new Map();
      let total = 0;
      for (const p of baseLista()) if (matches(p, state, ign)) { total++; const k = chave(p); por.set(k, (por.get(k) || 0) + 1); }
      return (cache[ign] = { total, por });
    };
    const gCat = grupo("cat", (p) => p.categoria), gSub = grupo("sub", (p) => p.sub), gMarca = grupo("marca", (p) => p.marca);
    const conta = (ign, f) => {
      // Compatível com as chamadas abaixo: f é "todos" ou uma chave do grupo
      if (ign === "cat") return f === true ? gCat.total : gCat.por.get(f) || 0;
      if (ign === "sub") return f === true ? gSub.total : gSub.por.get(f) || 0;
      if (ign === "marca") return f === true ? gMarca.total : gMarca.por.get(f) || 0;
      return grupo("disp", (p) => !esgotado(p)).por.get(true) || 0;
    };
    const opcao = (name, value, label, n, on) =>
      `<label class="fopt${n ? "" : " fopt--zero"}"><input type="radio" name="${name}" value="${esc(value)}"${on ? " checked" : ""} /><span>${esc(label)}</span><small>${n}</small></label>`;

    // Só troca o HTML quando mudou (redesenhar 1.000+ marcas a cada letra travava o celular)
    const html = (sel, h) => { const el = $(sel); if (el._h !== h) { el.innerHTML = h; el._h = h; } };
    $("#fCats").innerHTML = deptos.map((c) => opcao("fcat", c.id, c.nome, conta("cat", c.id === "todos" ? true : c.id), state.cat === c.id)).join("");
    // Subcategorias: só dentro de um departamento que tenha produtos com subcategoria
    const subs = subsDoDepto(state.cat);
    $("#fSubsBox").hidden = !subs.length;
    $("#fSubs").innerHTML = subs.length
      ? opcao("fsub", "", "Todas", conta("sub", true), !state.sub) + subs.map((s) => opcao("fsub", s, s, conta("sub", s), state.sub === s)).join("")
      : "";
    $("#fMarcasBox").hidden = marcas.length < 2;
    // Com busca, lista só as marcas que têm resultado (e a marcada)
    const marcasVis = state.q ? marcas.filter((m) => state.marca === m || conta("marca", m) > 0) : marcas;
    html("#fMarcas",
      opcao("fmarca", "", "Todas as marcas", conta("marca", true), !state.marca) +
      marcasVis.map((m) => opcao("fmarca", m, m, conta("marca", m), state.marca === m)).join(""));
    aplicarBuscaMarca();
    $("#fDispBox").hidden = !temEstoque;
    $("#fDisp").checked = state.disp;
    $("#fDispN").textContent = conta("disp");

    // Filtros ativos (com botão para remover cada um)
    const ativos = [];
    if (state.cat !== "todos") ativos.push(["cat", catName(state.cat)]);
    if (state.sub) ativos.push(["sub", state.sub]);
    if (state.marca) ativos.push(["marca", state.marca]);
    if (state.q) ativos.push(["q", `“${state.q}”`]);
    if (state.disp) ativos.push(["disp", "Somente disponíveis"]);
    if (state.oferta) ativos.push(["oferta", "Em oferta"]);
    if (state.mv) ativos.push(["mv", "Mais vendidos"]);
    $("#activeFilters").innerHTML = ativos.length
      ? ativos.map(([k, t]) => `<button class="af" data-rm-filter="${k}" aria-label="Remover filtro ${esc(t)}">${esc(t)} <span aria-hidden="true">✕</span></button>`).join("") +
        `<button class="link-btn af__clear" data-rm-filter="all">Limpar tudo</button>`
      : "";
    const n = ativos.filter(([k]) => k !== "q").length;
    $("#filtersN").textContent = n;
    $("#filtersN").hidden = !n;
  }

  // Busca dentro do filtro de marcas (só esconde opções; "Todas" e a marca marcada continuam visíveis)
  function aplicarBuscaMarca() {
    const q = norm($("#fMarcaBusca").value.trim());
    let visiveis = 0;
    $("#fMarcas").querySelectorAll(".fopt").forEach((l) => {
      const inp = l.querySelector("input");
      const ok = !q || inp.value === "" || inp.checked || (inp._n || (inp._n = norm(inp.value))).includes(q);
      l.hidden = !ok;
      if (ok && inp.value) visiveis++;
    });
    $("#fMarcasNone").hidden = !q || visiveis > 0;
  }
  $("#fMarcaBusca").addEventListener("input", aplicarBuscaMarca);
  // Enter na busca de marca não deve enviar nada
  $("#fMarcaBusca").addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });

  $("#filters").addEventListener("change", (e) => {
    const t = e.target;
    if (t.name === "fcat") setFiltro({ cat: t.value, sub: "" });
    else if (t.name === "fsub") setFiltro({ sub: t.value });
    else if (t.name === "fmarca") setFiltro({ marca: t.value });
    else if (t.id === "fDisp") setFiltro({ disp: t.checked });
    else return; // digitar na busca de marca não refaz a listagem
  });
  const limparFiltros = () => {
    input.value = "";
    $("#fMarcaBusca").value = "";
    setFiltro({ cat: "todos", sub: "", marca: "", q: "", disp: false, oferta: false, mv: false });
  };
  $("#activeFilters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rm-filter]");
    if (!b) return;
    const k = b.dataset.rmFilter;
    if (k === "all") return limparFiltros();
    if (k === "q") input.value = "";
    setFiltro(k === "cat" ? { cat: "todos", sub: "" } : k === "disp" || k === "oferta" || k === "mv" ? { [k]: false } : { [k]: "" });
  });
  $("#clearFilters").addEventListener("click", limparFiltros);
  $("#emptyClear").addEventListener("click", limparFiltros);
  $("#sort").addEventListener("change", (e) => setFiltro({ sort: e.target.value }));
  $("#more").addEventListener("click", () => { state.limite += PAGE; render(); });

  // Painel de filtros no celular
  const filtersEl = $("#filters");
  $("#openFilters").addEventListener("click", () => {
    abrirPainel(filtersEl);
    filtersEl.classList.add("open");
  });
  $("#closeFilters").addEventListener("click", closeAll);
  $("#applyFilters").addEventListener("click", () => { closeAll(); $("#catalogo").scrollIntoView(); });

  // Preço para o cliente: Pix em destaque e cartão embaixo (curto nos cards, completo na página do produto)
  function priceHTML(p, completo) {
    if (p.preco == null) return `<div class="price"><b>Sob consulta</b></div>`;
    // Atacado em destaque ("A partir de"); varejo embaixo; cartão sempre sobre o varejo
    // Fora da página do produto, só o preço de atacado (o mais barato)
    const pv = varejo(p);
    const base = `<div class="price"><small class="price-de">A partir de</small><b>${fmt(p.preco)}</b>${p.precoAntigo ? `<s>${fmt(p.precoAntigo)}</s>` : ""}<small>no Pix${completo ? " (atacado)" : ""}</small></div>`;
    if (!completo) return base;
    return base +
      `<div class="price-alt">Varejo: <b>${fmt(pv)}</b> no Pix</div>` +
      `<div class="price-alt">${esc(cartaoTxt(pv, !completo))}</div>`;
  }

  const off = (p) => (p.preco && p.precoAntigo ? Math.round((1 - p.preco / p.precoAntigo) * 100) : 0);

  // Contagem regressiva das ofertas com prazo (página do produto)
  const z2 = (n) => String(n).padStart(2, "0");
  function faltam(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d ? `${d} dia${d > 1 ? "s" : ""}, ${h}h ${z2(m)}min` : `${z2(h)}:${z2(m)}:${z2(s % 60)}`;
  }
  const ateQuando = (t) => { const d = new Date(t); return `${z2(d.getDate())}/${z2(d.getMonth() + 1)} às ${z2(d.getHours())}:${z2(d.getMinutes())}`; };
  const promoHTML = (p) =>
    p.fimOferta ? `<div class="promo-timer" data-fim="${p.fimOferta}"><span>Oferta termina em</span> <b>${faltam(p.fimOferta - Date.now())}</b><small>Válida até ${ateQuando(p.fimOferta)}</small></div>` : "";
  if (proximaVirada < Infinity) {
    setInterval(() => {
      const agora = Date.now();
      // Uma oferta começou ou terminou com a página aberta: recarrega para os preços ficarem certos
      if (agora >= proximaVirada) return location.reload();
      document.querySelectorAll("[data-fim] b").forEach((b) => { b.textContent = faltam(+b.parentNode.dataset.fim - agora); });
    }, 1000);
  }
  const meta = (p) => [p.marca, p.volume ? `${p.volume} ml` : ""].filter(Boolean).join(" · ") || catName(p.categoria);
  // Disponibilidade real (só quando o Catálogo Pro informa o estoque)
  const dispHTML = (p) =>
    p.estoque == null ? "" : esgotado(p) ? `<span class="avail avail--out">Esgotado</span>` : p.estoque <= 3 ? `<span class="avail avail--low">Últimas ${p.estoque} unidades</span>` : `<span class="avail">Em estoque</span>`;

  function tituloListagem() {
    if (state.q) return `Resultados para “${state.q}”`;
    if (state.mv) return state.cat !== "todos" ? `Mais vendidos em ${catName(state.cat)}` : state.marca ? `Mais vendidos ${state.marca}` : "Mais vendidos";
    if (state.oferta) return state.cat !== "todos" ? `Ofertas em ${catName(state.cat)}` : state.marca ? `Ofertas ${state.marca}` : "Ofertas";
    if (state.cat !== "todos" && state.sub) return `${catName(state.cat)} › ${state.sub}`;
    if (state.cat !== "todos") return catName(state.cat);
    if (state.marca) return state.marca;
    if (state.sort === "recentes") return "Lançamentos";
    return "Todos os produtos";
  }

  function crumbs(itens) {
    return `<ol>${itens
      .map(([t, href], i) => (i === itens.length - 1 ? `<li aria-current="page">${esc(t)}</li>` : `<li><a href="${href}">${esc(t)}</a></li>`))
      .join("")}</ol>`;
  }

  function render() {
    const all = filtered();
    const list = all.slice(0, state.limite);
    const titulo = tituloListagem();
    $("#catTitle").textContent = titulo;
    const migalhas = [["Início", "#/"], ["Produtos", catalogHref()]];
    if (state.oferta) migalhas.push(["Ofertas", catalogHref({ oferta: true })]);
    if (state.mv) migalhas.push(["Mais vendidos", catalogHref({ mv: true })]);
    if (state.cat !== "todos") migalhas.push([catName(state.cat), catalogHref({ cat: state.cat })]);
    if (state.cat !== "todos" && state.sub) migalhas.push([state.sub, catalogHref({ cat: state.cat, sub: state.sub })]);
    if (state.marca) migalhas.push([state.marca, catalogHref({ cat: state.cat, sub: state.sub, marca: state.marca })]);
    if (state.q) migalhas.push([`Busca: ${state.q}`, ""]);
    $("#crumbs").innerHTML = crumbs(migalhas);
    $("#resultInfo").textContent = `${all.length.toLocaleString("pt-BR")} produto${all.length === 1 ? "" : "s"} encontrado${all.length === 1 ? "" : "s"}`;
    $("#sort").value = state.sort;
    $("#empty").hidden = all.length > 0;
    $("#more").hidden = all.length <= state.limite;
    $("#grid").removeAttribute("aria-busy");
    $("#grid").innerHTML = list.map((p, i) => cardHTML(p, Math.min(i % PAGE, 12) * 30)).join("");
    renderFiltros();
    if (VIEW === "catalogo") document.title = `${titulo} · ${S.nome}`;
  }

  // Card de produto: usado na listagem, nas vitrines e nos relacionados
  function cardHTML(p, delay = 0) {
    return `
      <article class="card${esgotado(p) ? " card--out" : ""}" style="animation-delay:${delay}ms">
        <a class="card__media" href="${prodHref(p)}" tabindex="-1" aria-hidden="true">
          <img src="${esc(foto(p))}" alt="" loading="lazy" decoding="async" onerror="__imgErr(this)" />
          ${esgotado(p) ? `<span class="badge badge--out">Esgotado</span>` : p.tag ? `<span class="badge">${esc(p.tag)}</span>` : ""}
          ${off(p) ? `<span class="badge badge--off">-${off(p)}%</span>` : ""}
        </a>
        <div class="card__body">
          <span class="card__cat">${esc(meta(p))}</span>
          <h3 class="card__name"><a href="${prodHref(p)}" title="${esc(p.nome)}">${esc(p.nome)}</a></h3>
          ${p.sku ? `<span class="card__sku">Cód. ${esc(p.sku)}</span>` : ""}
          ${priceHTML(p)}
          ${esgotado(p) ? "" : dispHTML(p)}
          <div class="card__actions">
            ${esgotado(p)
              ? `<a class="btn btn--ghost btn--wide" href="${waLink(`Olá! O produto *${p.nome}*${skuTxt(p)} vai voltar ao estoque?`)}" target="_blank" rel="noopener">Avise-me</a>`
              : `<button class="btn btn--primary" data-add="${esc(p.id)}">Adicionar</button>
            <a class="btn btn--ghost" href="${waLink(`Olá! Tenho interesse no produto: *${p.nome}*${skuTxt(p)}`)}" target="_blank" rel="noopener" aria-label="Perguntar no WhatsApp sobre ${esc(p.nome)}">
              <svg viewBox="0 0 24 24"><use href="#ico-whats"/></svg>
            </a>`}
          </div>
        </div>
      </article>`;
  }

  // "Adicionar" em qualquer card (listagem, vitrines, relacionados)
  document.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    if (!add) return;
    const p = byId(add.dataset.add);
    if (p.variacoes && p.variacoes.length > 1) location.hash = prodHref(p);
    else addToCart(p.id, (p.variacoes || [])[0] || "", 1);
  });

  /* ---------- Vitrines (carrosséis) ---------- */
  const MAX_VITRINE = 12;
  const shelfHTML = (titulo, lista, acao, tipo) =>
    lista.length
      ? `<section class="shelf${tipo ? " shelf--" + tipo : ""}" aria-label="${esc(titulo)}">
        <div class="shelf__head"><h2>${esc(titulo)}</h2>${acao || ""}</div>
        <div class="shelf__wrap">
          <button class="shelf__nav shelf__nav--prev" data-dir="-1" aria-label="Anterior" hidden>‹</button>
          <div class="shelf__track">${lista.slice(0, MAX_VITRINE).map((p) => cardHTML(p)).join("")}</div>
          <button class="shelf__nav shelf__nav--next" data-dir="1" aria-label="Próximo" hidden>›</button>
        </div>
      </section>`
      : "";

  function atualizarSetas(track) {
    const wrap = track.parentElement;
    const max = track.scrollWidth - track.clientWidth - 2;
    wrap.querySelector(".shelf__nav--prev").hidden = track.scrollLeft <= 2;
    wrap.querySelector(".shelf__nav--next").hidden = track.scrollLeft >= max;
  }
  function iniciarVitrines(root) {
    root.querySelectorAll(".shelf__track").forEach((tr) => {
      atualizarSetas(tr);
      tr.addEventListener("scroll", () => atualizarSetas(tr), { passive: true });
    });
  }
  window.addEventListener("resize", () => document.querySelectorAll(".shelf__track").forEach(atualizarSetas));
  document.addEventListener("click", (e) => {
    const nav = e.target.closest(".shelf__nav");
    if (!nav) return;
    const tr = nav.parentElement.querySelector(".shelf__track");
    tr.scrollBy({ left: Number(nav.dataset.dir) * tr.clientWidth * 0.9, behavior: "smooth" });
  });

  /* ---------- Página inicial: vitrines geradas só com dados reais ---------- */
  function buildHome() {
    // Vitrines: disponíveis primeiro e, entre eles, os que têm foto (catálogo grande tem muitos itens sem foto)
    const disponiveisPrimeiro = (a, b) => esgotado(a) - esgotado(b) || !a.imagens.length - !b.imagens.length;
    const verTodos = (href, n) => `<a href="${href}" class="shelf__all">Ver todos${n ? ` (${n})` : ""}</a>`;
    const html = [];

    // Ofertas: sempre a primeira vitrine (produtos com preço anterior maior que o atual, maior desconto primeiro)
    const ofertas = PRODUTOS.filter((p) => off(p) > 0 && !esgotado(p)).sort((a, b) => off(b) - off(a));
    if (ofertas.length >= 1) html.push(shelfHTML("Ofertas", ofertas, verTodos(catalogHref({ oferta: true }), ofertas.length), "promo"));
    const maisVendidos = PRODUTOS.filter(ehMaisVendido).sort(disponiveisPrimeiro);
    if (maisVendidos.length) html.push(shelfHTML("Mais vendidos", maisVendidos, verTodos(catalogHref({ mv: true }), maisVendidos.length), "destaque"));

    // Departamentos (imagem = foto real de um produto do departamento)
    if (CATS.length) {
      html.push(`<section class="depts" aria-label="Departamentos"><div class="shelf__head"><h2>Departamentos</h2></div><div class="depts__grid">${CATS.map((c) => {
        const ps = PRODUTOS.filter((p) => p.categoria === c.id);
        const capa = ps.find((p) => p.imagens.length);
        return `<a href="${catalogHref({ cat: c.id })}" class="dept-card">
          <span class="dept-card__img">${capa ? `<img src="${esc(capa.imagens[0])}" alt="" loading="lazy" onerror="__imgErr(this)" />` : `<span class="dept-card__ini">${esc(c.nome.charAt(0))}</span>`}</span>
          <b>${esc(c.nome)}</b><small>${ps.length} produto${ps.length === 1 ? "" : "s"}</small>
        </a>`;
      }).join("")}</div></section>`);
    }

    // Lançamentos: pela data de cadastro no Catálogo Pro
    // (entre os 48 mais recentes, os que têm foto aparecem primeiro)
    const lancamentos = PRODUTOS.filter((p) => p.adicionado && !esgotado(p))
      .sort((a, b) => b.adicionado - a.adicionado)
      .slice(0, 48)
      .sort((a, b) => !a.imagens.length - !b.imagens.length);
    if (lancamentos.length >= 4) html.push(shelfHTML("Lançamentos", lancamentos, verTodos(catalogHref({ sort: "recentes" })), "novo"));

    // Vitrines pelas tags cadastradas (ex.: "Mais vendido"), sem inventar classificações.
    // Ordenadas pela ordem dos departamentos do painel (o departamento da maioria dos produtos da tag).
    const porTag = {};
    PRODUTOS.forEach((p) => (p.tags || []).slice(0, 1).filter((t) => !/^mais\s+vendid/i.test(t)).forEach((t) => (porTag[t] = porTag[t] || []).push(p)));
    const depDaTag = (ps) => {
      const n = {};
      ps.forEach((p) => (n[p.categoria] = (n[p.categoria] || 0) + 1));
      return posCat(Object.keys(n).sort((a, b) => n[b] - n[a] || posCat(a) - posCat(b))[0]);
    };
    Object.entries(porTag)
      .filter(([, ps]) => ps.length >= 2)
      .map(([t, ps], i) => ({ t, ps, i, pos: depDaTag(ps) }))
      .sort((a, b) => a.pos - b.pos || a.i - b.i)
      .forEach(({ t, ps }) => html.push(shelfHTML(t, ps.sort(disponiveisPrimeiro), "", "destaque")));

    // Marcas: as com mais produtos disponíveis primeiro; o restante aparece em "Ver todas"
    if (marcas.length > 1) {
      const TOP_MARCAS = 24;
      const conta = {};
      PRODUTOS.forEach((p) => { if (p.marca) conta[p.marca] = (conta[p.marca] || 0) + (esgotado(p) ? 0 : 1); });
      const total = (m) => PRODUTOS.filter((p) => p.marca === m).length;
      const chip = (m) => `<a href="${catalogHref({ marca: m })}" class="brand-chip">${esc(m)}<small>${total(m)}</small></a>`;
      const top = [...marcas].sort((a, b) => conta[b] - conta[a] || a.localeCompare(b)).slice(0, TOP_MARCAS);
      const resto = marcas.filter((m) => !top.includes(m));
      html.push(`<section class="brands" aria-label="Marcas"><div class="shelf__head"><h2>Marcas</h2>${
        resto.length ? `<button class="shelf__all" id="brandsMore" aria-expanded="false" aria-controls="brandsRest">Ver todas (${marcas.length})</button>` : ""
      }</div><div class="brands__list">${top.map(chip).join("")}</div>${
        resto.length ? `<div class="brands__list brands__rest" id="brandsRest" hidden></div>` : ""
      }</section>`);
      buildHome.marcasResto = resto.map(chip).join("");
    }

    // Uma vitrine por departamento
    CATS.forEach((c) => {
      const ps = PRODUTOS.filter((p) => p.categoria === c.id).sort(disponiveisPrimeiro);
      html.push(shelfHTML(c.nome, ps, verTodos(catalogHref({ cat: c.id }), ps.length)));
    });

    $("#home").innerHTML = html.join("");
    iniciarVitrines($("#home"));
    // "Ver todas" as marcas: só monta a lista completa quando o cliente pede
    const more = $("#brandsMore");
    if (more) more.addEventListener("click", () => {
      const rest = $("#brandsRest");
      if (!rest.innerHTML) rest.innerHTML = buildHome.marcasResto;
      rest.hidden = !rest.hidden;
      more.setAttribute("aria-expanded", String(!rest.hidden));
      more.textContent = rest.hidden ? `Ver todas (${marcas.length})` : "Mostrar menos";
    });
  }

  /* ---------- Página de produto ---------- */
  let produtoAtual = null;

  function renderProduto(p) {
    produtoAtual = p;
    const imgs = p.imagens.length ? p.imagens : [fallback(p.nome)];
    const out = esgotado(p);
    let v = (p.variacoes || [])[0] || "", q = 1;
    const specs = [
      ["Marca", p.marca],
      ["Código", p.sku],
      ["Departamento", catName(p.categoria)],
      ["Subcategoria", p.sub],
      ["Tipo", p.tipo],
      ["Volume", p.volume ? `${p.volume} ml` : ""],
      ["Notas", p.notas],
    ].filter((s) => s[1]);
    // Relacionados: mesmo departamento, primeiro os da mesma marca e os disponíveis
    const rel = PRODUTOS.filter((x) => x.categoria === p.categoria && x.id !== p.id).sort(
      (a, b) => (b.marca === p.marca) - (a.marca === p.marca) || esgotado(a) - esgotado(b)
    );
    const migalhas = [["Início", "#/"], ["Produtos", catalogHref()], [catName(p.categoria), catalogHref({ cat: p.categoria })]]
      .concat(p.sub ? [[p.sub, catalogHref({ cat: p.categoria, sub: p.sub })]] : [], [[p.nome, ""]]);

    $("#produto").innerHTML = `
      <nav class="crumbs" aria-label="Você está aqui">${crumbs(migalhas)}</nav>
      <div class="pdp">
        <div class="pdp__gallery">
          <div class="pdp__main"><img id="pImg" src="${esc(imgs[0])}" alt="${esc(p.nome)}" onerror="__imgErr(this)" />
            ${!out && off(p) ? `<span class="badge badge--off">-${off(p)}%</span>` : ""}
          </div>
          ${imgs.length > 1 ? `<div class="pdp__thumbs" role="group" aria-label="Fotos do produto">${imgs.map((src, i) => `<button class="pdp__thumb${i ? "" : " active"}" data-src="${esc(src)}" aria-label="Foto ${i + 1}"${i ? "" : ' aria-current="true"'}><img src="${esc(src)}" alt="" loading="lazy" onerror="__imgErr(this)" /></button>`).join("")}</div>` : ""}
        </div>
        <div class="pdp__info">
          <div class="pdp__meta">
            ${p.marca ? `<a href="${catalogHref({ marca: p.marca })}" class="pdp__brand">${esc(p.marca)}</a>` : ""}
            ${p.sku ? `<span>Cód. ${esc(p.sku)}</span>` : ""}
            ${p.tag && !out ? `<span class="badge badge--inline">${esc(p.tag)}</span>` : ""}
          </div>
          <h1 class="pdp__title">${esc(p.nome)}</h1>
          ${dispHTML(p)}
          <div class="pdp__price">${priceHTML(p, true)}</div>
          ${out ? "" : promoHTML(p)}
          ${p.variacoes && p.variacoes.length ? `<div class="pdp__block"><span class="label">Opção</span><div class="opts">${p.variacoes.map((o, i) => `<button class="opt${i ? "" : " active"}" data-v="${esc(o)}">${esc(o)}</button>`).join("")}</div></div>` : ""}
          ${out ? "" : `<div class="pdp__block"><span class="label">Quantidade</span>
            <div class="qty"><button data-q="-1" aria-label="Diminuir">−</button><span id="pQty" aria-live="polite">1</span><button data-q="1" aria-label="Aumentar">+</button></div></div>`}
          <div class="pdp__btns">
            ${out ? "" : `<button class="btn btn--primary btn--block" id="pAdd">Adicionar ao carrinho</button>`}
            <a class="btn btn--whats btn--block" id="pBuy" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#ico-whats"/></svg>${out ? "Avise-me quando chegar" : "Comprar agora no WhatsApp"}</a>
          </div>
          <p class="pdp__note">Pagamento e entrega são combinados pelo WhatsApp.</p>
        </div>
      </div>
      <div class="pdp__extra">
        ${p.descricao ? `<section class="pdp__section"><h2>Descrição</h2><p>${esc(p.descricao)}</p></section>` : ""}
        ${specs.length ? `<section class="pdp__section"><h2>Especificações</h2><dl class="specs">${specs.map(([k, val]) => `<dt>${k}</dt><dd>${esc(val)}</dd>`).join("")}</dl></section>` : ""}
        <section class="pdp__section"><h2>Informações de compra</h2><ul class="pdp__facts">${infoCompra(p).map(([i, t]) => `<li><span aria-hidden="true">${i}</span><span>${t}</span></li>`).join("")}</ul></section>
      </div>
      ${out ? "" : `<div class="pdp__bar" id="pBar" hidden>
        <div class="pdp__bar-price"><small>${esc(p.nome)}</small><b>${p.preco == null ? "Sob consulta" : "A partir de " + esc(fmt(p.preco))}</b></div>
        <button class="btn btn--primary" data-bar-add>Adicionar</button>
      </div>`}
      ${rel.length ? `<div class="pdp__related">${shelfHTML(`Mais em ${catName(p.categoria)}`, rel, `<a href="${catalogHref({ cat: p.categoria })}" class="shelf__all">Ver todos</a>`)}</div>` : ""}`;

    const updBuy = () => {
      $("#pBuy").href = waLink(
        out
          ? `Olá! O produto *${p.nome}*${skuTxt(p)} vai voltar ao estoque?`
          : `Olá, ${S.nome}! Quero comprar:\n\n• ${q}x *${p.nome}*${v ? ` (${v})` : ""}${skuTxt(p)}${p.preco ? `
   Atacado: ${unTotal(p.preco, q)} no Pix
   Varejo: ${unTotal(varejo(p), q)} no Pix (cartão: ${cartaoResumo(varejo(p) * q)})` : ""}\n\nPodemos combinar pagamento e entrega?`
      );
    };
    updBuy();
    $("#produto").onclick = (e) => {
      const o = e.target.closest(".opt");
      const qb = e.target.closest("[data-q]");
      const th = e.target.closest(".pdp__thumb");
      if (o) {
        v = o.dataset.v;
        $("#produto").querySelectorAll(".opt").forEach((x) => x.classList.toggle("active", x === o));
      }
      if (qb) {
        q = Math.max(1, q + Number(qb.dataset.q));
        if (p.estoque > 0) q = Math.min(q, p.estoque);
        $("#pQty").textContent = q;
      }
      if (th) {
        $("#pImg").src = th.dataset.src;
        $("#produto").querySelectorAll(".pdp__thumb").forEach((x) => {
          x.classList.toggle("active", x === th);
          if (x === th) x.setAttribute("aria-current", "true");
          else x.removeAttribute("aria-current");
        });
      }
      if (e.target.closest("#pAdd") || e.target.closest("[data-bar-add]")) addToCart(p.id, v, q);
      updBuy();
    };
    iniciarVitrines($("#produto"));
    observarBarra();
    document.title = `${p.nome} · ${S.nome}`;
  }

  // Informações complementares: só fatos do sistema (cotação, data do catálogo, fluxo do pedido)
  function infoCompra(p) {
    const itens = [["💬", "Pedido pelo WhatsApp: adicione ao carrinho ou use “Comprar agora” e a mensagem chega pronta para a loja."]];
    if (p.preco != null) itens.push(["💳", `Atacado: ${esc(fmt(p.preco))} no Pix. Varejo: ${esc(fmt(varejo(p)))} no Pix ou ${esc(cartaoResumo(varejo(p)))} no cartão.`]);
    if (p.estoque != null && loja && loja.generated && !isNaN(Date.parse(loja.generated))) {
      itens.push(["📦", `Estoque conforme a atualização do catálogo em ${new Date(loja.generated).toLocaleDateString("pt-BR")}.`]);
    }
    if (temEstoque && p.estoque > 0) itens.push(["🔢", `A quantidade do pedido é limitada ao estoque disponível (${p.estoque} ${p.estoque === 1 ? "unidade" : "unidades"}).`]);
    return itens;
  }

  // Barra fixa de compra (celular): aparece quando os botões principais saem da tela
  function atualizarBarra() {
    const bar = $("#pBar"), alvo = $("#produto .pdp__btns");
    const mostrar = VIEW === "produto" && !!bar && !!alvo && alvo.getBoundingClientRect().bottom < 0;
    if (bar) bar.hidden = !mostrar;
    document.body.classList.toggle("has-bar", mostrar);
  }
  const observarBarra = atualizarBarra;
  window.addEventListener("scroll", atualizarBarra, { passive: true });

  /* ---------- Roteador ---------- */
  function showView(v) {
    VIEW = v;
    if (v !== "produto") document.body.classList.remove("has-bar");
    document.querySelectorAll("[data-view]").forEach((el) => (el.hidden = el.dataset.view !== v));
  }

  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, qs = ""] = h.split("?");
    const [view, ...rest] = path.split("/");
    closeAll();
    setDept(false);
    fecharSugestoes();

    if (view === "produto") {
      const p = byId(decodeURIComponent(rest.join("/")));
      if (p) {
        showView("produto");
        renderProduto(p);
        marcarDepartamento();
        window.scrollTo(0, 0);
        return;
      }
    }
    if (view === "catalogo") {
      const prm = new URLSearchParams(qs);
      const cat = CATS.some((c) => c.id === prm.get("cat")) ? prm.get("cat") : "todos";
      state = {
        cat,
        sub: subsDoDepto(cat).includes(prm.get("sub")) ? prm.get("sub") : "",
        marca: marcas.includes(prm.get("marca")) ? prm.get("marca") : "",
        q: (prm.get("q") || "").trim(),
        sort: ORDENS.includes(prm.get("ordem")) ? prm.get("ordem") : "destaque",
        disp: prm.get("disp") === "1",
        oferta: prm.get("ofertas") === "1",
        mv: prm.get("maisvendidos") === "1",
        limite: PAGE,
      };
      input.value = state.q;
      showView("catalogo");
      render();
      marcarDepartamento();
      window.scrollTo(0, 0);
      return;
    }
    produtoAtual = null;
    showView("home");
    marcarDepartamento();
    document.title = TITULO;
    if (h) window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);

  /* ---------- Overlay / painéis laterais ---------- */
  const overlay = $("#overlay"), drawer = $("#drawer"), menu = $("#menu");
  const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
  let painel = null, abridor = null;

  function closeAll() {
    [overlay, drawer, menu].forEach((el) => (el.hidden = true));
    filtersEl.classList.remove("open");
    document.body.style.overflow = "";
    // Devolve o foco para quem abriu o painel (teclado)
    if (painel && abridor && document.contains(abridor)) abridor.focus({ preventScroll: true });
    painel = abridor = null;
  }
  function abrirPainel(el) {
    closeAll();
    abridor = document.activeElement;
    painel = el;
    overlay.hidden = false;
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => { const f = el.querySelector(FOCAVEIS); if (f) f.focus({ preventScroll: true }); });
  }
  function show(el) {
    abrirPainel(el);
    el.hidden = false;
  }
  overlay.addEventListener("click", closeAll);
  document.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeAll(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
    // Mantém o Tab dentro do painel aberto
    if (e.key === "Tab" && painel) {
      const itens = [...painel.querySelectorAll(FOCAVEIS)].filter((x) => x.offsetParent !== null);
      if (!itens.length) return;
      const primeiro = itens[0], ultimo = itens[itens.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro.focus(); }
    }
  });
  $("#skip").addEventListener("click", () => {
    const alvo = VIEW === "catalogo" ? $("#catTitle") : VIEW === "produto" ? $("#produto h1") : $("#main");
    if (alvo) { alvo.setAttribute("tabindex", "-1"); alvo.focus(); }
  });

  /* ---------- Carrinho ---------- */
  const KEY = "rota_cart_v1";
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem(KEY)) || []; } catch { cart = []; }
  cart = cart.filter((i) => byId(i.id) && !esgotado(byId(i.id))).map((i) => ({ ...i, id: byId(i.id).id })); // atualiza códigos antigos (EPIC- → ADM1-)
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch {} };

  function addToCart(id, v, q) {
    const p = byId(id);
    const ex = cart.find((i) => i.id === id && i.v === v);
    if (ex) ex.q += q;
    else cart.push({ id, v, q });
    if (p.estoque > 0) cart.forEach((i) => { if (i.id === id) i.q = Math.min(i.q, p.estoque); });
    save();
    renderCart();
    ga("event", "add_to_cart", { currency: MOEDA === "USD" ? "USD" : "BRL", value: p.preco ? p.preco * q : 0, items: [{ item_id: p.sku, item_name: p.nome, item_brand: p.marca || undefined, item_variant: v || undefined, price: p.preco || undefined, quantity: q }] });
    toast(`✓ ${p.nome} adicionado`);
    const b = $("#openCart");
    b.classList.remove("bump");
    void b.offsetWidth;
    b.classList.add("bump");
  }

  const total = () => cart.reduce((s, i) => s + (byId(i.id).preco || 0) * i.q, 0);
  const totalV = () => cart.reduce((s, i) => { const p = byId(i.id); return s + (p.preco == null ? 0 : varejo(p)) * i.q; }, 0);
  const temConsulta = () => cart.some((i) => byId(i.id).preco == null);

  function renderCart() {
    const count = cart.reduce((s, i) => s + i.q, 0);
    $("#cartCount").textContent = count;
    $("#cartFoot").hidden = !cart.length;
    if (!cart.length) {
      $("#cartItems").innerHTML = `<div class="drawer__empty"><span>🛍️</span><p>Seu carrinho está vazio.</p><button class="btn btn--primary" data-close>Ver produtos</button></div>`;
      return;
    }
    $("#cartItems").innerHTML = cart
      .map((i, idx) => {
        const p = byId(i.id);
        return `<div class="item">
          <img src="${esc(foto(p))}" alt="${esc(p.nome)}" onerror="__imgErr(this)" />
          <div><b>${esc(p.nome)}</b>${i.v ? `<small>${esc(i.v)}</small>` : ""}<small>${p.preco == null ? "Sob consulta" : `Atacado ${fmt(p.preco)} · Varejo ${fmt(varejo(p))}`}</small></div>
          <div class="item__right">
            <div class="qty"><button data-ci="${idx}" data-d="-1" aria-label="Diminuir">−</button><span>${i.q}</span><button data-ci="${idx}" data-d="1" aria-label="Aumentar">+</button></div>
            <button class="item__rm" data-rm="${idx}">Remover</button>
          </div>
        </div>`;
      })
      .join("");
    $("#cartTotal").textContent = fmt(total()) + (temConsulta() ? " +" : "");
    $("#cartNote").textContent = total() > 0 ? `Total no Pix (atacado). Varejo: ${fmt(totalV())} no Pix ou ${cartaoResumo(totalV())} no cartão.` : "";
  }

  $("#cartItems").addEventListener("click", (e) => {
    const d = e.target.closest("[data-d]");
    const rm = e.target.closest("[data-rm]");
    if (d) {
      const it = cart[d.dataset.ci];
      const p = byId(it.id);
      it.q += Number(d.dataset.d);
      if (p.estoque > 0 && it.q > p.estoque) { it.q = p.estoque; toast(`Só temos ${p.estoque} em estoque`); }
      if (it.q < 1) cart.splice(d.dataset.ci, 1);
    }
    if (rm) cart.splice(rm.dataset.rm, 1);
    if (d || rm) { save(); renderCart(); }
  });
  $("#clearCart").addEventListener("click", () => { cart = []; save(); renderCart(); });
  $("#openCart").addEventListener("click", () => show(drawer));

  // Dados do cliente no carrinho: só nome e cidade, ambos opcionais
  $("#checkout").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const cli = { nome: String(f.get("nome") || "").trim(), cidade: String(f.get("cidade") || "").trim() };
    const lines = cart.map((i) => {
      const p = byId(i.id);
      return `• ${i.q}x *${p.nome}*${i.v ? ` (${i.v})` : ""}${skuTxt(p)}${p.preco == null ? " — sob consulta" : `
   Atacado: ${unTotal(p.preco, i.q)}
   Varejo: ${unTotal(varejo(p), i.q)}`}`;
    });
    const msg = [
      `🛒 *Novo pedido — ${S.nome}*`,
      "",
      ...lines,
      "",
      `*Total atacado (Pix):* ${fmt(total())}${temConsulta() ? " + itens sob consulta" : ""}`,
      total() > 0 ? `*Total varejo (Pix):* ${fmt(totalV())}` : "",
      total() > 0 ? `*Varejo no cartão:* ${cartaoResumo(totalV())}` : "",
      "",
      cli.nome ? `*Nome:* ${cli.nome}` : "",
      cli.cidade ? `*Cidade:* ${cli.cidade}` : "",
      "",
      "Aguardo confirmação de disponibilidade, pagamento e entrega. Obrigado!",
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
    registrarPedido(cli);
    // Pedido enviado ao WhatsApp = "begin_checkout" no Analytics (a venda é confirmada fora do site)
    ga("event", "begin_checkout", { currency: MOEDA === "USD" ? "USD" : "BRL", value: total(), items: cart.map((i) => { const p = byId(i.id); return { item_id: p.sku, item_name: p.nome, item_variant: i.v || undefined, price: p.preco || undefined, quantity: i.q }; }) });
    window.open(waLink(msg), "_blank", "noopener");
  });

  // Guarda uma cópia do pedido para o painel /admin (não interfere no envio pelo WhatsApp)
  function registrarPedido(cliente) {
    if (!loja) return; // só com o servidor da loja (produtos do Catálogo Pro)
    const dados = JSON.stringify({
      cliente,
      itens: cart.map((i) => { const p = byId(i.id); return { sku: p.sku, nome: p.nome, v: i.v || "", q: i.q, preco: p.preco, precoVarejo: p.preco == null ? null : varejo(p) }; }),
      total: total(),
      moeda: MOEDA,
    });
    try {
      if (!navigator.sendBeacon || !navigator.sendBeacon("api/pedido", new Blob([dados], { type: "application/json" }))) {
        fetch("api/pedido", { method: "POST", headers: { "Content-Type": "application/json" }, body: dados, keepalive: true }).catch(() => {});
      }
    } catch {}
  }

  /* ---------- Misc ---------- */
  let tt;
  function toast(t) {
    const el = $("#toast");
    el.textContent = t;
    el.classList.add("show");
    clearTimeout(tt);
    tt = setTimeout(() => el.classList.remove("show"), 2200);
  }
  window.addEventListener("scroll", () => $("#header").classList.toggle("scrolled", scrollY > 10), { passive: true });

  buildHome();
  renderCart();
  route();
})();
