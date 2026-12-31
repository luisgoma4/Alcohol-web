import { ADVANCED, CHOICES, DEFAULTS, DRINKS, FOOD, LIMITS, RANGES } from "./config.js";
import { TEXTS } from "./i18n.js";
import { grams, simulate } from "./model.js";

// localStorage is per domain: keep everyone on one address
if (location.hostname.startsWith("www.")) location.replace(location.href.replace("//www.", "//"));

const KEY = "brac_profile_v1";
const SCREENS = ["profile", "drinks", "result", "advanced"];
const PROFILE = ["sex", "age_years", "weight_kg", "height_cm"];
const $ = (sel, root = document) => root.querySelector(sel);
const HOUR = 3600e3, DAY = 24 * HOUR;

// ---------- State ----------
const S = {}; // profile + advanced values, drinks, locked (null = never decided)
const ui = { screen: 0, when: "now", time: null, undo: null, bac: false, entered: false, open: new Set(), edit: null };
let nextId = 0;

const browserLang = () => ((navigator.language || "es").toLowerCase().startsWith("es") ? "es" : "en");

function reset() {
  Object.assign(S, DEFAULTS, ADVANCED, { lang: browserLang(), drinks: [], locked: null });
  Object.assign(ui, { undo: null, entered: false });
}

const valid = (k, v) => (CHOICES[k] ? CHOICES[k].includes(v)
  : RANGES[k] ? Number.isFinite(v) && v >= RANGES[k][0] && v <= RANGES[k][1] : false);
const validTime = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

function load() {
  reset();
  let data;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch { /* blocked or damaged: use the defaults */ }
  if (!data || typeof data !== "object") return;
  for (const k in DEFAULTS) if (valid(k, data[k])) S[k] = data[k];
  for (const k in ADVANCED) if (valid(k, data.advanced?.[k])) S[k] = data.advanced[k];
  if (Array.isArray(data.drinks)) {
    S.drinks = data.drinks
      .filter((d) => d && Object.hasOwn(DRINKS, d.drink) && validTime(d.time) && valid("ml", d.ml) && valid("abv", d.abv))
      .map((d) => ({
        id: ++nextId, drink: d.drink, ml: d.ml, abv: d.abv, added: Number.isFinite(d.added) ? d.added : 0,
        // Lists saved before the date existed only have the time
        at: Number.isFinite(d.at) && Math.abs(d.at - Date.now()) < 7 * DAY ? d.at : resolveTime(d.time),
      }));
    sortDrinks();
  }
  if (typeof data.locked === "boolean") S.locked = data.locked;
  ui.entered = PROFILE.some((k) => S[k] !== DEFAULTS[k]);
}

function save() {
  const data = { drinks: S.drinks.map(({ at, added, drink, ml, abv }) => ({ at, added, time: hhmm(new Date(at)), drink, ml, abv })), advanced: {} };
  for (const k in DEFAULTS) data[k] = S[k];
  // Only what differs, so a better standard value reaches whoever never changed it
  for (const k in ADVANCED) if (S[k] !== ADVANCED[k]) data.advanced[k] = S[k];
  if (S.locked !== null) data.locked = S.locked;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage blocked: keep working without it */ }
}

// ---------- Text helpers ----------
const t = (key, vars = {}) => (TEXTS[S.lang][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (v, dec = 2) => (S.lang === "es" ? v.toFixed(dec).replace(".", ",") : v.toFixed(dec));
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const drinkLabel = (k) => `${DRINKS[k].emoji} ${t(`drink_${k}`)}`;
const dayTime = (d, now) => hhmm(d) + (d.toDateString() === now.toDateString() ? "" : ` (${pad(d.getDate())}/${pad(d.getMonth() + 1)})`);
function span(ms) {
  const mins = Math.round(ms / 60e3), h = Math.floor(mins / 60);
  return h ? `${h} h ${pad(mins % 60)} min` : `${mins} min`;
}

// ---------- Calculation ----------
const sortDrinks = () => S.drinks.sort((a, b) => a.at - b.at);
const doseList = (start) => S.drinks.map((d) => ({ t: (d.at - start) / HOUR, ml: d.ml, abv: d.abv, kaScale: DRINKS[d.drink].gas ? S.carbonation_factor : 1 }));

/** The moment a clock time refers to: the last 18 hours or the next 6. If later
 *  drinks are already planned, up to 6 hours after the last of them. */
function resolveTime(text, now = Date.now()) {
  const d = new Date(now);
  d.setHours(Number(text.slice(0, 2)), Number(text.slice(3)), 0, 0);
  if (d - now > 6 * HOUR) d.setDate(d.getDate() - 1);
  else if (now - d >= 18 * HOUR) d.setDate(d.getDate() + 1);
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  const planned = Math.max(...S.drinks.map((x) => x.at));
  return planned > now && next - planned <= 6 * HOUR ? next.getTime() : d.getTime();
}

// Blood-equivalent g/L left in the body (stomach included) that no longer matters:
// 2 % of the general limit, less than a breathalyzer can show
const NEGLIGIBLE = 0.01;

/** Drop the drinks whose alcohol is practically gone, now or before a later drink. */
function purge() {
  const now = Date.now(), all = S.drinks;
  const past = all.filter((d) => d.at <= now).length;
  if (!past) return false;
  const start = all[0].at;
  const { times, body } = simulate(S, FOOD[S.food], doseList(start), (now - start) / HOUR + 0.02);
  const step = times[1];
  for (let k = past; k > 0; k--) {
    const until = k === past ? now : all[k].at;
    if (until - all[k - 1].at < HOUR / 2) continue; // not absorbed yet
    if (body[Math.max(0, Math.ceil((until - start) / HOUR / step) - 1)] >= NEGLIGIBLE) continue;
    // Just typed in: last night's drinks are entered one by one and only add up at the end
    if (all.slice(0, k).some((d) => now - d.added < HOUR)) continue;
    S.drinks = all.slice(k);
    ui.undo = null;
    save();
    toast(`🧹 ${t("purged_toast")}`);
    return true;
  }
  return false;
}

const limits = () => (S.limit_profile === "custom" ? [S.limit_brac, S.limit_bac] : LIMITS[S.limit_profile]);

function compute() {
  if (!S.drinks.length) return null;
  const [limBrac, limBac] = limits();
  const now = new Date(), startAt = new Date(S.drinks[0].at); // drinks are kept sorted
  const doses = doseList(S.drinks[0].at), hours = doses.map((d) => d.t);
  const last = Math.max(...hours);
  const main = simulate(S, FOOD[S.food], doses, last + 24);
  const alt = simulate(S, FOOD[S.food], doses.slice(0, -1), last + 24);

  // Trim the flat tail once the alcohol is gone
  let present = main.bac.length - 1;
  while (present >= 0 && main.bac[present] <= 1e-4) present--;
  let end = present < 0 ? main.bac.length : Math.min(main.bac.length, present + Math.trunc(0.5 / S.dt_h));
  end = Math.max(end, main.times.findIndex((h) => h >= last + 1));
  const at = (i) => new Date(startAt.getTime() + main.times[i] * HOUR);

  const summary = ({ brac, bac }) => {
    let peak = 0, over = -1;
    for (let i = 0; i < end; i++) {
      if (brac[i] > brac[peak]) peak = i;
      if (brac[i] > limBrac || bac[i] > limBac) over = i;
    }
    const kind = over < 0 ? "never" : over >= end - 1 ? "later" : "at";
    return { peak, kind, at: kind === "at" ? at(over + 1) : null };
  };
  return { now, startAt, hours, end, at, main, alt, sum: summary(main), sumAlt: summary(alt), limBrac, limBac };
}

const belowText = (s, now) => (s.kind === "never" ? t("m_below_never") : s.kind === "later" ? t("m_below_later") : dayTime(s.at, now));

// ---------- Building blocks ----------
const hero = (kind, step, emoji, title, { sub, badge, big } = {}) => `
  <header class="hero hero-${kind}"><span class="step">${step} / 4</span><span class="emoji" aria-hidden="true">${emoji}</span>
  <h1>${esc(title)}</h1>${big ? `<span class="big">${esc(big).replace(/ (\(.+\))/, " <small>$1</small>")}</span>` : ""}${sub ? `<p>${esc(sub)}</p>` : ""}${badge ? `<span class="badge">${esc(badge)}</span>` : ""}</header>`;

const segmented = (name, options, current, label, text, off = false) => `
  <div class="seg" role="group" aria-label="${esc(label)}">${options.map((o) => `
    <button type="button" data-seg="${name}" data-v="${o}" id="${name}-${o}" aria-pressed="${o === current}"${off ? " disabled" : ""}>${esc(text(o))}</button>`).join("")}</div>`;

function stepper(key, label, value, off = false) {
  const [lo, , , dec] = RANGES[key];
  const mode = lo < 0 ? "text" : dec ? "decimal" : "numeric"; // phone decimal pads have no minus sign
  const dis = off ? " disabled" : "";
  return `<div class="num"><label for="f-${key}">${esc(label)}</label><div class="stepper">
    <button type="button" data-step="-1" data-k="${key}" aria-label="− ${esc(label)}"${dis}>−</button>
    <input id="f-${key}" data-num="${key}" inputmode="${mode}" autocomplete="off" value="${num(value, dec)}"${dis}>
    <button type="button" data-step="1" data-k="${key}" aria-label="+ ${esc(label)}"${dis}>+</button></div></div>`;
}

function slider(key, label, off) {
  const [lo, hi, step, dec] = RANGES[key];
  return `<div class="slider" data-slider="${key}"><label for="f-${key}">${esc(label)}</label><output>${num(S[key], dec)}</output>
    <input type="range" id="f-${key}" data-range="${key}" min="${lo}" max="${hi}" step="${step}" value="${S[key]}"${off ? " disabled" : ""}></div>`;
}

const nextButton = (i) => `<button type="button" class="primary next" id="next" data-go="${i}">${esc(t("next", { screen: t(`nav_${SCREENS[i]}`).replace("\n", " ") }))}</button>`;

// ---------- Screens ----------
function profileScreen() {
  const off = !!S.locked;
  return `${hero("profile", 1, "👤", t("profile_title"), { sub: t("profile_sub") })}
  <section class="card row">${`<span class="label">${esc(t("language"))}</span>`}${segmented("lang", CHOICES.lang, S.lang, t("language"), (o) => (o === "es" ? "🇪🇸 Español" : "🇬🇧 English"))}</section>
  <section class="card grow body">
    <div class="row"><span class="label">${esc(t("sex"))}</span>${segmented("sex", CHOICES.sex, S.sex, t("sex"), (o) => t(`sex_${o}`), off)}</div>
    ${stepper("age_years", t("age"), S.age_years, off)}${stepper("weight_kg", t("weight"), S.weight_kg, off)}${stepper("height_cm", t("height"), S.height_cm, off)}
  </section>
  <button type="button" id="lock" data-act="lock" aria-pressed="${off}">${off ? "🔒" : "🔓"} ${esc(t(off ? "lock_on" : "lock_off"))}</button>
  ${nextButton(1)}`;
}

function drinksScreen(res) {
  const badge = !res ? t("badge_empty") : res.sum.kind === "never" ? t("badge_ok") : t("badge_over", { time: belowText(res.sum, res.now) });
  const total = S.drinks.reduce((g, d) => g + grams(d.ml, d.abv), 0);
  return `${hero("drinks", 2, "🍺", t("drinks_title"), { badge })}
  <section class="card">
    <div class="row"><span class="label">${esc(t("add_when"))}</span>${segmented("when", ["now", "custom"], ui.when, t("add_when"), (o) => t(`add_when_${o}`))}</div>
    ${ui.when === "custom" ? `<input type="time" id="add-time" aria-label="${esc(t("add_time"))}" value="${ui.time}">` : ""}
    <span class="label">${esc(t("add_tap"))}</span>
    <div class="tiles">${Object.entries(DRINKS).map(([k, d]) => `
      <button type="button" data-add="${k}" id="add-${k}"><span class="em" aria-hidden="true">${d.emoji}</span><b>${esc(t(`tile_${k}`))}</b><small>${d.ml} ml</small></button>`).join("")}</div>
  </section>
  <section class="card row"><span class="label">${esc(t("food"))}</span>${segmented("food", CHOICES.food, S.food, t("food"), (o) => t(`food_${o}`))}</section>
  <section class="card grow list">
    <div class="list-head"><span class="label">${esc(S.drinks.length ? t("your_drinks", { n: S.drinks.length, g: total.toFixed(0) }) : t("your_drinks_none"))}</span>
      ${ui.undo ? `<button type="button" data-act="undo" id="undo">${esc(t("undo"))}</button>` : ""}
      ${S.drinks.length ? `<button type="button" class="plain" data-act="clear" id="clear">${esc(t("clear_drinks"))}</button>` : ""}</div>
    <ul id="list">${[...S.drinks].reverse().map((d) => {
      const name = t(`drink_${d.drink}`), time = dayTime(new Date(d.at), new Date()), who = `${esc(name)} ${time}`;
      return `<li><span class="em" aria-hidden="true">${DRINKS[d.drink].emoji}</span><span class="txt"><b>${esc(name)}</b><small>${time} · ${num(d.ml, 0)} ml</small></span>
        <button type="button" data-edit="${d.id}" id="edit-${d.id}" aria-label="${esc(t("edit_help"))}: ${who}">${ICONS.edit}</button>
        <button type="button" data-repeat="${d.id}" id="rep-${d.id}" aria-label="${esc(t("repeat_help"))}: ${who}">${ICONS.add}</button>
        <button type="button" data-remove="${d.id}" id="del-${d.id}" aria-label="${esc(t("remove_help"))}: ${who}">${ICONS.del}</button></li>`;
    }).join("") || `<li class="empty"><span aria-hidden="true">🥤</span>${esc(t("drinks_empty"))}</li>`}</ul>
  </section>
  ${nextButton(2)}`;
}

const icon = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = { edit: icon("M4 20h4L19 9l-4-4L4 16zM13 7l4 4"), add: icon("M12 5v14M5 12h14"), del: icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5") };

function resultTop(res) {
  const { sum, sumAlt, now, main } = res;
  const head = sum.kind === "never" ? hero("ok", 3, "✅", t("result_ok"), { sub: t("result_ok_sub") })
    : hero(sum.kind === "later" ? "bad" : "warn", 3, sum.kind === "later" ? "⛔" : "⏱️", t("result_below_at"), { sub: t("result_over_sub"), big: belowText(sum, now) });
  const stat = (k, v, unit = "") => `<div><dt>${esc(t(k))}</dt><dd>${v} <small>${unit}</small></dd></div>`;
  const total = S.drinks.reduce((g, d) => g + grams(d.ml, d.abv), 0);
  return `${head}<dl class="stats">${stat("m_peak_short", num(main.brac[sum.peak]), "mg/L")}${stat("m_peak_time_short", hhmm(res.at(sum.peak)))}${stat("m_bac_short", num(main.bac[sum.peak]), "g/L")}${stat("m_total_short", total.toFixed(0), "g")}</dl>
  <section class="card grow chart-card"><span class="label">${esc(t(ui.bac ? "chart_title_bac" : "chart_title"))}</span>
    <div class="legend"><span class="${ui.bac ? "k-bac" : "k-brac"}">${esc(t("chart_all"))}</span><span class="k-alt">${esc(t("chart_without_last"))}</span></div>
    <div id="chart"></div>
    <div class="tools"><label class="switch"><input type="checkbox" id="show-bac"${ui.bac ? " checked" : ""}><span></span>${esc(t("show_bac"))}</label>
    <button type="button" data-act="csv" id="csv" aria-label="${esc(t("export"))}">⬇ ${esc(t("export_short"))}</button></div></section>
  ${whatIf(res, sum, sumAlt)}`;
}

function whatIf(res, sum, alt) {
  const last = S.drinks.at(-1);
  let body, sub;
  if (S.drinks.length === 1) [body, sub] = [t("whatif_none"), t("whatif_only_one")];
  else if (alt.kind === "never") [body, sub] = [t("whatif_ok_big"), t(sum.kind === "never" ? "whatif_both_ok" : "whatif_never_short")];
  else {
    const earlier = sum.kind === "at" && alt.kind === "at" ? sum.at - alt.at : 0;
    body = belowText(alt, res.now);
    sub = earlier > 30e3 ? t("whatif_earlier_short", { span: span(earlier) }) : t("whatif_same_short");
  }
  return `<section class="whatif"><h2>🤔 ${esc(t("whatif_title_short", { drink: drinkLabel(last.drink) }))}</h2><b>${esc(body)}</b><p>${esc(sub)}</p></section>`;
}

function resultScreen(res) {
  if (!res) return `${hero("result", 3, "📈", t("result_title"), { sub: t("add_drinks_first") })}<button type="button" class="primary" data-go="1" id="go-drinks">${esc(t("go_drinks"))}</button>`;
  const custom = S.limit_profile === "custom";
  return `<div id="result-top">${resultTop(res)}</div>
  <section class="card"><div class="row"><span class="label">${esc(t("limit_short"))}</span>${segmented("limit_profile", CHOICES.limit_profile, S.limit_profile, t("limit"), (o) => t(`limit_${o}_short`))}</div>
  ${custom ? `<div class="two">${stepper("limit_brac", t("limit_brac"), S.limit_brac)}${stepper("limit_bac", t("limit_bac"), S.limit_bac)}</div>` : `<small class="note">${esc(t(`limit_${S.limit_profile}`))}</small>`}</section>
  <small class="note">${esc(t("disclaimer"))}</small>`;
}

function advancedScreen() {
  const off = !!S.locked;
  const f = (key, text) => stepper(key, t(text), S[key], off);
  const fold = (id, title, body) => `<details data-fold="${id}"${ui.open.has(id) ? " open" : ""}><summary id="fold-${id}">${esc(title)}</summary><div>${body}</div></details>`;
  const notes = esc(t("notes_body").trim()).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^- (.+)$/gm, "<li>$1</li>");
  return `${hero("advanced", 4, "⚙️", t("advanced_title"), { sub: t(off ? "advanced_locked" : "advanced_intro") })}
  ${fold("body", t("adv_body"), f("habitual_level", "tolerance") + `<small class="note">${esc(t("tolerance_help"))}</small>` + f("carbonation_factor", "carbonation") + f("breath_temp_c", "breath_temp"))}
  ${fold("model", t("adv_model"), `
    <fieldset${off ? " disabled" : ""}><legend>${esc(t("vd_method"))}</legend>${CHOICES.vd_method.map((o) => `<label class="radio"><input type="radio" name="vd" data-pick="vd_method" value="${o}"${S.vd_method === o ? " checked" : ""}>${esc(t(`vd_${o}`))}</label>`).join("")}</fieldset>
    ${slider("r_widmark", t("r_widmark"), off || S.vd_method !== "fixed_r")}${f("ka_h", "ka")}
    <label class="select">${esc(t("elim_mode"))}<select data-pick="elimination_mode"${off ? " disabled" : ""}>${CHOICES.elimination_mode.map((o) => `<option value="${o}"${S.elimination_mode === o ? " selected" : ""}>${esc(t(`elim_${o}`))}</option>`).join("")}</select></label>
    <div class="two">${f("Vmax_g_per_L_h", "vmax")}${f("Km_g_per_L", "km")}${f("beta_g_per_L_h", "beta")}${f("ke_h", "ke")}${f("BBR_base", "bbr_base")}${f("bbr_temp_coeff_per_deg", "bbr_coeff")}</div>
    ${slider("dt_h", t("dt"), off)}<small class="note">${esc(t("dt_help"))}</small>
    <button type="button" data-act="reset" id="reset"${off ? " disabled" : ""}>🔄 ${esc(t("reset_advanced"))}</button>`)}
  ${fold("table", t("drinks_table"), `<table><thead><tr>${["drink", "ml", "abv", "gas"].map((c) => `<th scope="col">${esc(t(`tbl_${c}`))}</th>`).join("")}</tr></thead><tbody>${Object.entries(DRINKS).map(([k, d]) => `<tr><td>${esc(drinkLabel(k))}</td><td>${d.ml}</td><td>${num(d.abv, d.abv % 1 ? 1 : 0)} %</td><td>${esc(t(d.gas ? "yes" : "no"))}</td></tr>`).join("")}</tbody></table>`)}
  ${fold("notes", t("notes"), `<ul>${notes}</ul>`)}
  <section class="card bottom"><span class="label">${esc(t("privacy_title"))}</span><small class="note">${esc(t("privacy"))}</small>
  <button type="button" data-act="forget" id="forget">${esc(t("forget"))}</button></section>`;
}

// ---------- Chart ----------
let chartRes = null;
function drawChart() {
  const box = $("#chart");
  if (!box || !chartRes) return;
  const W = box.clientWidth, H = box.clientHeight;
  if (W < 50 || H < 50) return;
  const { main, alt, end, startAt, now } = chartRes;
  const kind = ui.bac ? "bac" : "brac", limit = ui.bac ? chartRes.limBac : chartRes.limBrac;
  const L = 34, R = 8, T = 16, B = 20, maxH = main.times[end - 1];
  let top = limit;
  for (let i = 0; i < end; i++) top = Math.max(top, main[kind][i]);
  top = top * 1.12 || 0.1;
  const x = (h) => L + (h / maxH) * (W - L - R), y = (v) => H - B - (v / top) * (H - T - B);
  const path = (arr) => {
    const k = Math.max(1, Math.floor(end / 400));
    let d = "";
    for (let i = 0; i < end; i += k) d += `${d ? "L" : "M"}${x(main.times[i]).toFixed(1)} ${y(arr[i]).toFixed(1)}`;
    return d;
  };
  const unit = 10 ** Math.floor(Math.log10(top / 3));
  const yStep = [1, 2, 5, 10].map((m) => m * unit).find((s) => top / s <= 4.5);
  let g = "";
  for (let v = 0; v <= top; v += yStep) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 5}" y="${y(v) + 4}" text-anchor="end">${num(v, yStep < 0.1 ? 2 : 1)}</text>`;
  const xStep = [1, 2, 3, 4, 6, 12].find((s) => maxH / s <= 6) ?? 12;
  const tick = new Date(startAt); tick.setMinutes(0, 0, 0);
  for (; ; tick.setHours(tick.getHours() + 1)) {
    const h = (tick - startAt) / HOUR;
    if (h > maxH) break;
    if (h >= 0 && tick.getHours() % xStep === 0 && x(h) < W - 18) g += `<text x="${x(h)}" y="${H - 5}" text-anchor="middle">${hhmm(tick)}</text>`;
  }
  const line = path(main[kind]), nowH = (now - startAt) / HOUR;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t(ui.bac ? "chart_title_bac" : "chart_title"))}" class="${kind}">${g}
    <path class="area" d="${line}L${x(main.times[end - 1])} ${y(0)}L${x(0)} ${y(0)}Z"/><path class="alt" d="${path(alt[kind])}"/><path class="line" d="${line}"/>
    <line class="limit" x1="${L}" x2="${W - R}" y1="${y(limit)}" y2="${y(limit)}"/><text class="limit-t" x="${W - R}" y="${y(limit) - 5}" text-anchor="end">${esc(t("chart_limit", { v: num(limit) }))}</text>
    ${nowH >= 0 && nowH <= maxH ? `<line class="now" x1="${x(nowH)}" x2="${x(nowH)}" y1="${T}" y2="${H - B}"/><text x="${Math.max(x(nowH), L + 14)}" y="${T - 4}" text-anchor="middle">${esc(t("chart_now"))}</text>` : ""}
    ${S.drinks.map((d, i) => `<text class="em" x="${x(chartRes.hours[i])}" y="${y(0) - 3}" text-anchor="middle">${DRINKS[d.drink].emoji}</text>`).join("")}
    <g id="cursor" visibility="hidden"><line class="now" y1="${T}" y2="${H - B}"/><circle r="5"/></g></svg><output id="tip" hidden></output>`;
  const move = (e) => {
    const px = e.clientX - box.getBoundingClientRect().left;
    const i = Math.min(end - 1, Math.max(0, Math.round(((px - L) / (W - L - R)) * (end - 1))));
    const cx = x(main.times[i]), cur = $("#cursor", box), tip = $("#tip", box);
    cur.setAttribute("visibility", "visible");
    cur.firstChild.setAttribute("x1", cx); cur.firstChild.setAttribute("x2", cx);
    cur.lastChild.setAttribute("cx", cx); cur.lastChild.setAttribute("cy", y(main[kind][i]));
    tip.hidden = false;
    tip.textContent = `${hhmm(chartRes.at(i))} · ${num(main[kind][i])} ${ui.bac ? "g/L" : "mg/L"}`;
    tip.className = cx > W / 2 ? "left" : "";
  };
  box.onpointermove = box.onpointerdown = move;
  box.onpointerleave = () => { $("#cursor", box)?.setAttribute("visibility", "hidden"); const tip = $("#tip", box); if (tip) tip.hidden = true; };
}

// ---------- Rendering ----------
const app = $("#app"), nav = $("#nav"), dialog = $("#edit");

function render() {
  const focus = document.activeElement?.id, scroll = $("#list")?.scrollTop;
  const name = SCREENS[ui.screen];
  document.documentElement.lang = S.lang;
  document.title = t("page_title");
  chartRes = name === "drinks" || name === "result" ? compute() : null;
  app.className = name;
  app.innerHTML = { profile: profileScreen, drinks: drinksScreen, result: resultScreen, advanced: advancedScreen }[name](chartRes);
  nav.innerHTML = SCREENS.map((s, i) => {
    const [emoji, text] = t(`nav_${s}`).split("\n");
    return `<button type="button" data-go="${i}" id="nav-${s}"${i === ui.screen ? ' aria-current="page"' : ""}><span aria-hidden="true">${emoji}</span>${esc(text)}</button>`;
  }).join("");
  if (scroll && $("#list")) $("#list").scrollTop = scroll;
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  drawChart();
}

/** New limits or blood/breath: redraw the result without touching the fields being used. */
function refreshResult() {
  chartRes = compute();
  const focus = document.activeElement?.id;
  $("#result-top").innerHTML = resultTop(chartRes);
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  drawChart();
}

function go(i) {
  if (i < 0 || i >= SCREENS.length || i === ui.screen) return;
  document.activeElement?.blur?.(); // commits a number being typed
  ui.screen = i;
  if (S.locked === null && ui.entered && i !== 0) { S.locked = true; save(); toast(`🔒 ${t("locked_toast")}`); }
  render();
  scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 3500);
}

// ---------- Actions ----------
function round5Now() {
  const n = new Date();
  n.setMinutes(n.getMinutes() - (n.getMinutes() % 5));
  return n.setSeconds(0, 0);
}

function addDrink(drink, ml = DRINKS[drink].ml, abv = DRINKS[drink].abv) {
  const d = { id: ++nextId, drink, ml, abv, added: Date.now(), at: ui.when === "custom" ? resolveTime(ui.time) : round5Now() };
  S.drinks.push(d);
  sortDrinks();
  ui.undo = null;
  toast(`✅ ${t("added_toast", { drink: drinkLabel(drink), time: dayTime(new Date(d.at), new Date()) })}`);
}

const ACTIONS = {
  lock() { S.locked = !S.locked; },
  clear() { ui.undo = S.drinks; S.drinks = []; toast(`🗑️ ${t("cleared_toast")}`); },
  undo() { S.drinks = ui.undo; ui.undo = null; },
  reset() { if (!S.locked) Object.assign(S, ADVANCED); },
  csv() {
    const { main, alt, end, at } = chartRes;
    const rows = ["time,t_h,BAC_g_per_L,BrAC_mg_per_L,BAC_without_last_g_per_L,BrAC_without_last_mg_per_L"];
    for (let i = 0; i < end; i++) {
      const d = at(i);
      rows.push([`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm(d)}:${pad(d.getSeconds())}`, main.times[i], main.bac[i], main.brac[i], alt.bac[i], alt.brac[i]].join(","));
    }
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" })), download: "brac_bac_simulation.csv" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
};

function setValue(key, value) {
  if (key === "ml" || key === "abv") Object.assign(ui.edit, { [key]: value, added: Date.now() });
  else {
    if (S.locked && (key in ADVANCED || PROFILE.includes(key))) return;
    S[key] = value;
    if (PROFILE.includes(key)) ui.entered = true;
  }
  save();
}
const getValue = (key) => (key === "ml" || key === "abv" ? ui.edit[key] : S[key]);

function commitNumber(key, raw, input) {
  const [lo, hi, , dec] = RANGES[key];
  const typed = typeof raw === "number" ? raw : raw.trim() === "" ? NaN : Number(raw.trim().replace(",", "."));
  // Unreadable or empty: keep the previous value. Out of range: nearest limit.
  const value = Number.isFinite(typed) ? Number(Math.min(hi, Math.max(lo, typed)).toFixed(dec)) : getValue(key);
  const changed = value !== getValue(key);
  if (changed) setValue(key, value);
  input.value = num(value, dec);
  if (!changed) return;
  if (key.startsWith("limit_")) refreshResult();
  if (key === "ml" || key === "abv") render();
}

function openEdit(id) {
  ui.edit = S.drinks.find((d) => d.id === id);
  ui.edit.added = Date.now(); // being corrected: not cleaned up for a while
  drawEdit();
  dialog.showModal();
}
function drawEdit() {
  const d = ui.edit;
  dialog.innerHTML = `<h2>${esc(t("edit_help"))}</h2>
    <label class="select">${esc(t("col_drink"))}<select id="ed-drink">${Object.keys(DRINKS).map((k) => `<option value="${k}"${k === d.drink ? " selected" : ""}>${esc(drinkLabel(k))}</option>`).join("")}</select></label>
    <label class="select">${esc(t("col_time"))}<input type="time" id="ed-time" value="${hhmm(new Date(d.at))}"></label>
    ${stepper("ml", t("col_ml"), d.ml)}<small class="note">${esc(t("col_ml_help"))}</small>${stepper("abv", t("col_abv"), d.abv)}
    <button type="button" class="primary" data-act-close id="ed-done">${esc(t("done"))}</button>`;
}

// ---------- Events ----------
document.addEventListener("click", (e) => {
  if (e.target === dialog) return dialog.close(); // tap outside
  const b = e.target.closest("button");
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.go) return go(Number(d.go));
  if (d.step) {
    const input = b.parentElement.querySelector("input");
    commitNumber(d.k, input.value, input); // include what is being typed
    return commitNumber(d.k, getValue(d.k) + Number(d.step) * RANGES[d.k][2], input);
  }
  if ("actClose" in d) return dialog.close();
  if (d.edit) return openEdit(Number(d.edit));
  if (d.act === "csv") return ACTIONS.csv();
  if (d.act === "forget") {
    reset();
    try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
    toast(t("forgotten"));
    return render();
  }
  if (d.seg === "when") { ui.when = d.v; if (d.v === "custom") ui.time ??= hhmm(new Date(round5Now())); }
  else if (d.seg) setValue(d.seg, d.v);
  else if (d.add) addDrink(d.add);
  else if (d.repeat) { const x = S.drinks.find((q) => q.id === Number(d.repeat)); addDrink(x.drink, x.ml, x.abv); }
  else if (d.remove) { ui.undo = [...S.drinks]; S.drinks = S.drinks.filter((q) => q.id !== Number(d.remove)); toast(`🗑️ ${t("removed_toast")}`); }
  else if (d.act) ACTIONS[d.act]();
  else return;
  save();
  render();
});

document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.dataset.num) commitNumber(el.dataset.num, el.value, el);
  else if (el.dataset.pick) {
    setValue(el.dataset.pick, el.value);
    if (el.dataset.pick === "vd_method") $("#f-r_widmark").disabled = el.value !== "fixed_r";
  } else if (el.id === "show-bac") { ui.bac = el.checked; refreshResult(); }
  else if (el.id === "add-time") { if (validTime(el.value)) ui.time = el.value; else el.value = ui.time; }
  else if (el.id === "ed-time" && validTime(el.value)) { ui.edit.at = resolveTime(el.value); sortDrinks(); save(); render(); }
  else if (el.id === "ed-drink") {
    Object.assign(ui.edit, { drink: el.value, ml: DRINKS[el.value].ml, abv: DRINKS[el.value].abv });
    save(); render(); drawEdit(); $("#ed-drink").focus();
  }
});
document.addEventListener("input", (e) => {
  const key = e.target.dataset.range;
  if (!key) return;
  setValue(key, Number(e.target.value));
  e.target.parentElement.querySelector("output").textContent = num(S[key], RANGES[key][3]);
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset?.num) commitNumber(e.target.dataset.num, e.target.value, e.target); });
document.addEventListener("toggle", (e) => {
  const id = e.target.dataset?.fold;
  if (id) ui.open[e.target.open ? "add" : "delete"](id);
}, true);

// Swipe between screens
let from = null;
app.addEventListener("touchstart", (e) => {
  const p = e.touches[0];
  from = e.touches.length > 1 || e.target.closest("input, select, #chart, .stepper") ? null : [p.clientX, p.clientY];
}, { passive: true });
app.addEventListener("touchend", (e) => {
  if (!from) return;
  const p = e.changedTouches[0], dx = p.clientX - from[0], dy = p.clientY - from[1];
  from = null;
  if (Math.abs(dx) >= 70 && Math.abs(dx) > Math.abs(dy) * 1.6) go(ui.screen + (dx < 0 ? 1 : -1));
}, { passive: true });

// "Now" moves on: keep the estimate current, but never while a field is in use
const tickNow = () => {
  if (document.hidden || dialog.open || document.activeElement?.matches("input, select")) return;
  if (purge() || ui.screen === 1 || ui.screen === 2) render();
};
setInterval(tickNow, 60e3);
document.addEventListener("visibilitychange", tickNow);
new ResizeObserver(drawChart).observe(app);

load();
purge();
render();
