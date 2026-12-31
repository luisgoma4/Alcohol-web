// Pharmacokinetic model: port of simulate_brac() in alcohol_test3.py.
// Any change here must give the same numbers as the Python version.

const ETHANOL_DENSITY = 0.789; // g/ml

export const grams = (ml, abvPercent) => (ml * abvPercent / 100) * ETHANOL_DENSITY;

function distributionLitres(s) {
  if (s.vd_method !== "watson") return s.r_widmark * s.weight_kg;
  return s.sex === "male"
    ? 2.447 - 0.09516 * s.age_years + 0.1074 * s.height_cm + 0.3362 * s.weight_kg
    : -2.097 + 0.1069 * s.height_cm + 0.2466 * s.weight_kg;
}

/** doses: [{ t: hours, ml, abv: percent, kaScale }]. Returns { times, bac, brac, body },
 *  where body also counts the alcohol still in the stomach, in g per litre of body water. */
export function simulate(p, foodFactor, doses, durationH) {
  const dt = p.dt_h;
  const vd = distributionLitres(p);
  const gut = doses.map((d) => ({ t: d.t, left: 0, dose: grams(d.ml, d.abv), ka: p.ka_h * foodFactor * d.kaScale, loaded: false }));

  const tol = Math.min(1, Math.max(0, p.habitual_level));
  const vmax = p.Vmax_g_per_L_h * (1 + 0.6 * tol);
  const km = Math.max(1e-6, p.Km_g_per_L * (1 + 0.2 * tol));
  const beta = p.beta_g_per_L_h * (1 + 0.4 * tol);
  const bbr = Math.max(1000, p.BBR_base * (1 + p.bbr_temp_coeff_per_deg * (p.breath_temp_c - 34)));

  const n = Math.ceil(durationH / dt);
  const step = durationH / n;
  const times = new Float64Array(n), bac = new Float64Array(n), brac = new Float64Array(n), body = new Float64Array(n);
  let central = 0; // grams

  for (let i = 0; i < n; i++) {
    const t = i * step;
    let absorbed = 0;
    for (const d of gut) {
      if (!d.loaded && t >= d.t) { d.left += d.dose; d.loaded = true; }
      if (d.left > 0) {
        let rate = d.ka * d.left;
        d.left -= rate * dt;
        if (d.left < 0) { rate += d.left / dt; d.left = 0; }
        absorbed += rate;
      }
    }
    const c = central / vd;
    let out = p.elimination_mode === "mm" ? (vmax * c / (km + c)) * vd
      : p.elimination_mode === "zero" ? beta * vd
      : p.ke_h * central;
    out = central > 0 ? Math.min(out, central / dt) : 0;
    central = Math.max(0, central + (absorbed - out) * dt);
    times[i] = t;
    bac[i] = central / vd;
    brac[i] = bac[i] * 1000 / bbr;
    body[i] = bac[i] + gut.reduce((g, d) => g + d.left, 0) / vd;
  }
  return { times, bac, brac, body };
}
