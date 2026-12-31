// Standard values: same as config.py
export const DEFAULTS = {
  lang: "es", sex: "male", age_years: 35, weight_kg: 70, height_cm: 175,
  food: "light", limit_profile: "general", limit_brac: 0.25, limit_bac: 0.5,
};

export const ADVANCED = {
  habitual_level: 0, breath_temp_c: 34, vd_method: "watson", r_widmark: 0.6, ka_h: 2.4,
  carbonation_factor: 1.1, elimination_mode: "mm", Vmax_g_per_L_h: 0.2, Km_g_per_L: 0.15,
  beta_g_per_L_h: 0.18, ke_h: 0.15, BBR_base: 2100, bbr_temp_coeff_per_deg: 0, dt_h: 0.0025,
};

// ml = alcoholic part only; abv in percent
export const DRINKS = {
  cana: { emoji: "🍺", ml: 200, abv: 5, gas: true },
  tercio: { emoji: "🍺", ml: 330, abv: 5, gas: true },
  pinta: { emoji: "🍺", ml: 500, abv: 5, gas: true },
  vino: { emoji: "🍷", ml: 150, abv: 12, gas: false },
  cava: { emoji: "🥂", ml: 120, abv: 11.5, gas: true },
  copa: { emoji: "🍸", ml: 50, abv: 40, gas: true },
  chupito: { emoji: "🥃", ml: 40, abv: 30, gas: false },
};

export const FOOD = { fasting: 1, light: 0.8, heavy: 0.6 };

// Spain: [breath mg/L, blood g/L]
export const LIMITS = { general: [0.25, 0.5], novice: [0.15, 0.3] };

// Allowed values: a list of choices, or [min, max, step, decimals]
export const CHOICES = {
  lang: ["es", "en"], sex: ["male", "female"], food: Object.keys(FOOD),
  limit_profile: ["general", "novice", "custom"],
  vd_method: ["watson", "fixed_r"], elimination_mode: ["mm", "zero", "ke"],
};
export const RANGES = {
  age_years: [18, 100, 1, 0], weight_kg: [35, 200, 1, 0], height_cm: [130, 220, 1, 0],
  limit_brac: [0, 1.5, 0.01, 2], limit_bac: [0, 3, 0.05, 2],
  habitual_level: [0, 1, 0.05, 2], carbonation_factor: [0.7, 1.5, 0.05, 2], breath_temp_c: [31, 37, 0.1, 1],
  r_widmark: [0.45, 0.8, 0.01, 2], ka_h: [0.1, 8, 0.1, 2],
  Vmax_g_per_L_h: [0.05, 0.6, 0.01, 2], Km_g_per_L: [0.02, 0.6, 0.01, 2],
  beta_g_per_L_h: [0.05, 0.6, 0.01, 2], ke_h: [0.05, 0.6, 0.01, 2],
  BBR_base: [1500, 3000, 50, 0], bbr_temp_coeff_per_deg: [-0.2, 0.2, 0.005, 3], dt_h: [0.001, 0.01, 0.0005, 4],
  ml: [1, 3000, 5, 0], abv: [0.5, 96, 0.5, 1],
};
