/* CropWise dashboard — dependency-free front end. */

const FIELDS = [
  { key: "N", labelKey: "fN", badge: "N", accent: "#22c55e", unit: "kg/ha", min: 0, max: 140, step: 1 },
  { key: "P", labelKey: "fP", badge: "P", accent: "#34d399", unit: "kg/ha", min: 0, max: 145, step: 1 },
  { key: "K", labelKey: "fK", badge: "K", accent: "#94a3b8", unit: "kg/ha", min: 0, max: 205, step: 1 },
  { key: "temperature", labelKey: "fTemp", badge: "T", accent: "#f97316", unit: "°C", min: 8, max: 44, step: 0.1 },
  { key: "humidity", labelKey: "fHum", badge: "H", accent: "#38bdf8", unit: "%", min: 14, max: 100, step: 0.1 },
  { key: "ph", labelKey: "fPh", badge: "pH", accent: "#eab308", unit: "", min: 3.5, max: 10, step: 0.05 },
  { key: "rainfall", labelKey: "fRain", badge: "R", accent: "#60a5fa", unit: "mm/mo", min: 20, max: 300, step: 1 },
];

const DEFAULT_SOIL = {
  N: 92, P: 44, K: 42, temperature: 24.5, humidity: 84, ph: 6.6, rainfall: 230,
};

const DEFAULT_ADVANCED = {
  irrigation_mm: 0,
  previous_crop: "",
  market_pressure: 0,
  profit_weight: 0.5,
};

/* Round 10: Animal Farm planner defaults and slider ranges. The API always
   receives metric values (°C, sq ft, litres, ₹); only the outputs are converted
   for display when the user picks imperial units. */
const ANIMAL_TYPES = ["cow_buffalo", "poultry", "goat"];
const ANIMAL_DEFAULTS = {
  cow_buffalo: { herd_size: 4, shed_area_sqft: 160, feed_cost_per_day: 650, water_liters: 360, temperature_c: 26 },
  poultry: { herd_size: 50, shed_area_sqft: 180, feed_cost_per_day: 205, water_liters: 18, temperature_c: 25 },
  goat: { herd_size: 10, shed_area_sqft: 120, feed_cost_per_day: 160, water_liters: 50, temperature_c: 27 },
};
const ANIMAL_META = {
  cow_buffalo: { labelKey: "animalCowBuffalo", emoji: "🐄", unitKey: "animalUnitAnimals" },
  poultry: { labelKey: "animalPoultry", emoji: "🐔", unitKey: "animalUnitBirds" },
  goat: { labelKey: "animalGoat", emoji: "🐐", unitKey: "animalUnitAnimals" },
};
const ANIMAL_FIELDS = [
  {
    key: "herd_size", labelKey: "animalHerd", accent: "#f59e0b",
    ranges: {
      cow_buffalo: { min: 1, max: 50, step: 1 },
      poultry: { min: 10, max: 500, step: 5 },
      goat: { min: 1, max: 200, step: 1 },
    },
  },
  {
    key: "shed_area_sqft", labelKey: "animalShed", accent: "#22c55e",
    ranges: {
      cow_buffalo: { min: 20, max: 1000, step: 5 },
      poultry: { min: 20, max: 1000, step: 5 },
      goat: { min: 20, max: 500, step: 5 },
    },
  },
  {
    key: "feed_cost_per_day", labelKey: "animalFeedBudget", accent: "#eab308",
    ranges: {
      cow_buffalo: { min: 0, max: 3000, step: 10 },
      poultry: { min: 0, max: 1500, step: 5 },
      goat: { min: 0, max: 800, step: 5 },
    },
  },
  {
    key: "water_liters", labelKey: "animalWater", accent: "#38bdf8",
    ranges: {
      cow_buffalo: { min: 0, max: 1500, step: 10 },
      poultry: { min: 0, max: 150, step: 1 },
      goat: { min: 0, max: 500, step: 5 },
    },
  },
  {
    key: "temperature_c", labelKey: "animalTemp", accent: "#f97316",
    ranges: {
      cow_buffalo: { min: -5, max: 50, step: 0.5 },
      poultry: { min: -5, max: 50, step: 0.5 },
      goat: { min: -5, max: 50, step: 0.5 },
    },
  },
];

/* Round 12: the plot size the Economics card is computed for. It is entered in
   the currently selected area unit (ha / acre / bigha) and kept per browser. */
const PLOT_KEY = "cropwise-plot-size";
const PLOT_MIN = 0.01;
const PLOT_MAX = 100000;

const state = {
  soil: { ...DEFAULT_SOIL },
  advanced: { ...DEFAULT_ADVANCED },
  plotSize: readPlotSize(),
  econLast: null,
  econBusy: false,
  econError: "",
  econSeq: 0,
  rotLast: null,
  rotBusy: false,
  rotError: "",
  rotSeq: 0,
  rotationApplied: null,
  rotationAppliedFresh: false,
  ready: false,
  busy: false,
  pending: false,
  activePreset: null,
  crops: [],
  customCrops: [],
  customAnimals: [],
  model: "",
  metrics: null,
  last: null,
  page: null,
  comparePicks: [],
  timelinePick: "",
  view: "crop",
  animal: { type: "cow_buffalo", ...ANIMAL_DEFAULTS.cow_buffalo },
  animalLast: null,
  animalBusy: false,
  animalPending: false,
  animalDrawerOpen: false,
};

const $ = (id) => document.getElementById(id);

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ------------------------------------------------------------------ */
/* Units — display-only conversion; the API always receives metric     */
/* ------------------------------------------------------------------ */
const UNITS_KEY = "cropwise-units";     // metric | imperial (temp, rain, water)
const AREA_KEY = "cropwise-area-unit";  // ha | acre | bigha (N/P/K and money)
const MONEY_KEY = "cropwise-money";     // lakh | full
const MM_PER_IN = 25.4;

/* Land units offered in the ☰ menu. `factor` is how many of that unit make
   one hectare, so per-hectare API values are divided by it when displayed.
   Slider state and API payloads always stay metric (kg/ha, ₹/ha). */
const AREA_UNITS = {
  ha: { factor: 1, perKey: "perHectare", labelKey: "areaHa" },
  acre: { factor: 2.47, perKey: "perAcre", labelKey: "areaAcre" },
  bigha: { factor: 4, perKey: "perBigha", labelKey: "areaBigha" },
};
const MONEY_MODES = ["lakh", "full"];

function readUnits() {
  try {
    const saved = localStorage.getItem(UNITS_KEY);
    if (saved === "imperial" || saved === "metric") return saved;
  } catch {
    /* storage unavailable */
  }
  return "metric";
}

function readAreaUnit() {
  try {
    const saved = localStorage.getItem(AREA_KEY);
    if (saved && AREA_UNITS[saved]) return saved;
  } catch {
    /* storage unavailable */
  }
  return "ha";
}

function readMoneyMode() {
  try {
    const saved = localStorage.getItem(MONEY_KEY);
    if (MONEY_MODES.includes(saved)) return saved;
  } catch {
    /* storage unavailable */
  }
  return "lakh";
}

function clampPlotSize(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(PLOT_MAX, Math.max(PLOT_MIN, Math.round(n * 100) / 100));
}

function readPlotSize() {
  try {
    const saved = Number(localStorage.getItem(PLOT_KEY));
    if (Number.isFinite(saved) && saved > 0) return clampPlotSize(saved);
  } catch {
    /* storage unavailable */
  }
  return 1;
}

function writePlotSize(v) {
  try {
    localStorage.setItem(PLOT_KEY, String(v));
  } catch {
    /* storage unavailable */
  }
}

let currentUnits = readUnits();
let currentArea = readAreaUnit();
let currentMoney = readMoneyMode();

const isImperial = () => currentUnits === "imperial";
const areaFactor = () => AREA_UNITS[currentArea].factor;
const areaPerKey = () => AREA_UNITS[currentArea].perKey;
/* Localised short land-unit label ("ha", "acre", "bigha"). */
const areaShort = () => t(AREA_UNITS[currentArea].labelKey);

function fmtWater(mm) {
  const n = Number(mm) || 0;
  return isImperial() ? num(n / MM_PER_IN, 1) : num(n);
}

function initialsOf(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (!words.length) return "TH";
  return words.map((w) => Array.from(w)[0]).join("").toUpperCase();
}

/* ------------------------------------------------------------------ */
/* Translations (web/i18n.js + web/i18n-<code>.js)                     */
/* ------------------------------------------------------------------ */
const I18N = window.CropWiseI18N || {
  languages: [{ code: "en", label: "English" }],
  strings: { en: {} },
};
const LANG_KEY = "cropwise-lang";

function readLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && I18N.strings[saved]) return saved;
  } catch {
    /* storage unavailable */
  }
  return "en";
}

let currentLang = readLang();

function trOr(key, fallback) {
  const table = I18N.strings[currentLang] || {};
  return table[key] !== undefined ? table[key] : fallback;
}

function t(key, vars) {
  const base = I18N.strings.en || {};
  let text = trOr(key, base[key] !== undefined ? base[key] : key);
  if (vars) {
    text = String(text).replace(/\{(\w+)\}/g, (match, name) =>
      vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match);
  }
  return text;
}

function cropLabel(name) {
  const custom = (state.customCrops || []).find((c) => c.name === name);
  if (custom) return custom.name;
  const label = trOr(`crop_${name}`, null);
  if (label) return label;
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

function catLabel(category, fallback) {
  return trOr(`cat_${category}`, fallback || category);
}

function fitLabel(feature, fallback) {
  const keys = {
    N: "fN", P: "fP", K: "fK", temperature: "fTemp",
    humidity: "fHum", ph: "fPh", rainfall: "fRain",
  };
  return keys[feature] ? trOr(keys[feature], fallback) : fallback;
}

/* Language dropdown, grouped into 7 Indian languages and 14 global ones. */
const LANG_GROUPS = [
  { id: "indian", key: "langIndian" },
  { id: "global", key: "langGlobal" },
];

function langOptions() {
  const langs = I18N.languages || [];
  return LANG_GROUPS.map((group) => {
    const options = langs
      .filter((l) => (l.group || "global") === group.id)
      .map((l) => `<option value="${esc(l.code)}" ${l.code === currentLang ? "selected" : ""}>${esc(l.label)}</option>`)
      .join("");
    return options ? `<optgroup label="${esc(t(group.key))}">${options}</optgroup>` : "";
  }).join("");
}

function applyStaticI18n() {
  document.documentElement.lang = currentLang;
  document.title = t("metaTitle");
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
}

const INR_FULL = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/* Format an INR amount in the selected money style:
   - "lakh" (default): ₹8.77 L / ₹1.25 Cr for large sums, Indian grouping below ₹1 L
   - "full": full Indian grouping, e.g. ₹8,77,000 */
function formatMoney(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (currentMoney !== "full") {
    if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
    if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  }
  return `${sign}₹${INR_FULL.format(Math.round(a))}`;
}

/* API money values are per hectare; show them per selected land unit. */
function areaMoney(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return formatMoney(Number(v) / areaFactor());
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;

const num = (v, digits = 0) =>
  Number(v).toLocaleString("en-IN", { maximumFractionDigits: digits });

/* ------------------------------------------------------------------ */
/* Form                                                                */
/* ------------------------------------------------------------------ */
function sliderRatio(input) {
  if (!input) return 0.5;
  const min = Number(input.min);
  const max = Number(input.max);
  const value = Number(input.value);
  if (!(max > min) || !Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

function paintRange(input) {
  if (!input) return;
  input.style.setProperty("--pct", `${(sliderRatio(input) * 100).toFixed(2)}%`);
}

/* Display helpers for the soil & climate readings in the active unit system.
   N/P/K always follow the Area unit (kg/ha → kg/acre → kg/bigha); the
   Metric/Imperial switch drives temperature, rainfall and water depths. */
function fmtSoilValue(f, value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return "—";
  if (f.key === "N" || f.key === "P" || f.key === "K") return num(v / areaFactor(), 2);
  if (isImperial()) {
    if (f.key === "temperature") return num((v * 9) / 5 + 32, 1);
    if (f.key === "rainfall") return num(v / MM_PER_IN, 1);
  }
  return num(v, 2);
}

function soilUnitLabel(f) {
  if (f.key === "N" || f.key === "P" || f.key === "K") return `kg/${areaShort()}`;
  if (isImperial()) {
    if (f.key === "temperature") return t("unitF");
    if (f.key === "rainfall") return t("unitIn");
  }
  return f.unit;
}

function soilOutputHtml(f, value) {
  return `${esc(fmtSoilValue(f, value))}<span class="unit">${esc(soilUnitLabel(f))}</span>`;
}

function updateSoilOutput(f) {
  const out = $(`${f.key}_out`);
  if (out) out.innerHTML = soilOutputHtml(f, state.soil[f.key]);
}

/* During the short post-load restore window non-user events are ignored, but a
   real gesture (pointer/keyboard on a control) is always accepted immediately. */
function acceptUserInput(event) {
  if (state.ready) return true;
  if (event && event.isTrusted) {
    state.ready = true;
    if (readyTimer) clearTimeout(readyTimer);
    return true;
  }
  return false;
}

function buildForm() {
  const form = $("soilForm");
  form.innerHTML = `<div class="fields-grid">${FIELDS.map((f) => `
    <div class="field" style="--accent:${f.accent}">
      <div class="field-top">
        <span class="f-badge" aria-hidden="true">${esc(f.badge)}</span>
        <label for="${f.key}">${esc(t(f.labelKey))}</label>
        <output id="${f.key}_out">${soilOutputHtml(f, state.soil[f.key])}</output>
      </div>
      <input type="range" id="${f.key}" name="${f.key}" data-slider-sfx min="${f.min}" max="${f.max}"
             step="${f.step}" value="${state.soil[f.key]}" />
    </div>`).join("")}</div>`;

  FIELDS.forEach((f) => {
    const input = $(f.key);
    paintRange(input);
    input.addEventListener("input", (event) => {
      if (!acceptUserInput(event)) {
        syncControls();
        return;
      }
      state.soil[f.key] = Number(input.value);
      state.rotationApplied = null;
      updateSoilOutput(f);
      paintRange(input);
      markCustomPreset();
      SFX.tick(sliderRatio(input));
      scheduleRecommend();
    });
    // Soft release blip when the thumb is let go (keyboard: on each step).
    input.addEventListener("change", (event) => {
      if (!acceptUserInput(event)) return;
      SFX.select();
    });
  });
}

function setSoil(soil) {
  FIELDS.forEach((f) => {
    if (soil[f.key] === undefined) return;
    state.soil[f.key] = Number(soil[f.key]);
    const input = $(f.key);
    if (input) {
      input.value = state.soil[f.key];
      paintRange(input);
      updateSoilOutput(f);
    }
  });
  if (soil.irrigation_mm !== undefined) {
    state.advanced.irrigation_mm = Number(soil.irrigation_mm);
  }
  syncAdvanced();
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */
let presetData = [];

function renderPresets() {
  const box = $("presets");
  if (!box) return;
  box.innerHTML = presetData
    .map((p, i) => {
      const name = trOr(`preset${i}_name`, p.name);
      const desc = trOr(`preset${i}_desc`, p.description);
      const active = state.activePreset === i ? " active" : "";
      return `<button type="button" class="preset${active}" data-i="${i}" title="${esc(desc)}">${esc(name)}</button>`;
    })
    .join("");
}

async function loadPresets() {
  const res = await apiRequest("/api/presets");
  if (!res.ok || !res.data) return;
  presetData = res.data.presets || [];
  renderPresets();
}

function wirePresets() {
  const box = $("presets");
  if (!box) return;
  box.addEventListener("click", (e) => {
    const btn = e.target.closest(".preset");
    if (!btn) return;
    const idx = Number(btn.dataset.i);
    applyPreset(idx, { run: true });
    // The preset a signed-in user picks becomes their saved default preset.
    if (presetData[idx] && presetData[idx].name) {
      prefState.defaultPreset = presetData[idx].name;
      syncPrefsToServer();
    }
  });
}

function applyPreset(index, { run = false, sound = true } = {}) {
  const preset = presetData[index];
  if (!preset) return;
  if (sound) SFX.select();
  setSoil(preset.soil);
  state.activePreset = index;
  renderPresets();
  if (run) recommend();
}

function markCustomPreset() {
  if (state.activePreset === null) return;
  state.activePreset = null;
  renderPresets();
}

/* ------------------------------------------------------------------ */
/* Advanced controls (economics & rotation)                            */
/* ------------------------------------------------------------------ */
const fmtMarket = (v) =>
  v > 0.15 ? t("marketStronger", { v: v.toFixed(1) })
    : v < -0.15 ? t("marketWeaker", { v: v.toFixed(1) })
      : t("marketNeutral");
const fmtWeight = (v) =>
  v < 0.2 ? t("focusAgronomy") : v > 0.8 ? t("focusProfit") : t("focusBalanced");
const fmtIrrigation = (v) =>
  isImperial()
    ? t("irrigationOutImp", { v: fmtWater(v) })
    : t("irrigationOut", { v: num(v) });

/* Formatter for each advanced slider output, keyed by its state field. */
const ADV_FMT = {
  irrigation_mm: (v) => fmtIrrigation(Number(v)),
  market_pressure: (v) => fmtMarket(Number(v)),
  profit_weight: (v) => fmtWeight(Number(v)),
};

function activeAdvancedCount() {
  const a = state.advanced;
  return (
    (a.previous_crop ? 1 : 0) +
    (Number(a.irrigation_mm) > 0 ? 1 : 0) +
    (Math.abs(Number(a.market_pressure)) > 0.0001 ? 1 : 0) +
    (Math.abs(Number(a.profit_weight) - DEFAULT_ADVANCED.profit_weight) > 0.0001 ? 1 : 0)
  );
}

function updateAdvCount() {
  const badge = $("advCount");
  if (!badge) return;
  const n = activeAdvancedCount();
  badge.hidden = n === 0;
  badge.textContent = n ? t("advActive", { n }) : "";
}

/* ---- Previous crop: custom dark listbox --------------------------------
   The native #previous_crop select stays in the DOM as the value source
   (state, presets, tests, screen readers), but it is visually hidden and its
   native popup is never used — the dark arcade listbox below is what
   farmers click, so crop names are always readable. */
let pickerActive = -1;

/* Round 12: rotation-only crops known to the rotation planner but not to the
   22-crop ML catalogue. They can be chosen as Previous crop and appear in
   rotation plans; /api/crops and the model are unchanged. */
const EXTRA_PREV_CROPS = ["wheat", "mustard", "sugarcane", "sorghum", "groundnut"];

function prevCropOptions() {
  const opts = [{ value: "", label: t("none") }];
  const seen = new Set();
  (state.crops || []).forEach((c) => {
    seen.add(c.name);
    opts.push({ value: c.name, label: cropLabel(c.name) });
  });
  EXTRA_PREV_CROPS.forEach((name) => {
    if (seen.has(name)) return;
    seen.add(name);
    opts.push({ value: name, label: cropLabel(name), rotationOnly: true });
  });
  // Round 11: custom crops saved by the signed-in account join the built-ins.
  (state.customCrops || []).forEach((c) => {
    if (seen.has(c.name)) return;
    seen.add(c.name);
    opts.push({ value: c.name, label: cropLabel(c.name), custom: true });
  });
  // Keep a currently selected value that is no longer listed (for example a
  // saved farm that references a custom crop removed on another device).
  const current = state.advanced.previous_crop || "";
  if (current && !seen.has(current)) {
    opts.push({ value: current, label: cropLabel(current), missing: true });
  }
  return opts;
}

/* Keep the trigger label and the list's aria-selected in sync with state. */
function paintPrevCropButton() {
  const value = state.advanced.previous_crop || "";
  const opts = prevCropOptions();
  const chosen = opts.find((o) => o.value === value);
  const label = chosen ? chosen.label : t("none");
  const btnText = $("prevCropBtnText");
  if (btnText) btnText.textContent = label;
  const btn = $("prevCropBtn");
  if (btn) btn.setAttribute("aria-label", `${t("previousCrop")}: ${label}`);
  document.querySelectorAll("#prevCropList .picker-opt").forEach((li) => {
    li.setAttribute("aria-selected", String((li.dataset.value || "") === value));
  });
}

function setPickerActive(index, { scroll = false } = {}) {
  const pop = $("prevCropPop");
  const btn = $("prevCropBtn");
  if (!pop || !btn) return;
  const opts = [...pop.querySelectorAll(".picker-opt")];
  if (!opts.length) return;
  pickerActive = ((index % opts.length) + opts.length) % opts.length;
  opts.forEach((li, i) => li.classList.toggle("active", i === pickerActive));
  const active = opts[pickerActive];
  btn.setAttribute("aria-activedescendant", active.id);
  if (scroll) active.scrollIntoView({ block: "nearest" });
}

function setPrevCropOpen(open, { focus = false } = {}) {
  const picker = $("prevCropPicker");
  const pop = $("prevCropPop");
  const btn = $("prevCropBtn");
  if (!picker || !pop || !btn) return;
  const willOpen = Boolean(open);
  pop.hidden = !willOpen;
  picker.classList.toggle("open", willOpen);
  btn.setAttribute("aria-expanded", String(willOpen));
  if (willOpen) {
    const opts = [...pop.querySelectorAll(".picker-opt")];
    const selected = opts.findIndex((li) => li.getAttribute("aria-selected") === "true");
    setPickerActive(selected >= 0 ? selected : 0, { scroll: true });
    SFX.open();
  } else {
    pickerActive = -1;
    pop.querySelectorAll(".picker-opt.active").forEach((li) => li.classList.remove("active"));
    btn.removeAttribute("aria-activedescendant");
  }
  if (focus && willOpen) btn.focus({ preventScroll: true });
}

function choosePrevCrop(value) {
  const select = $("previous_crop");
  if (!select) return;
  const next = value || "";
  const changed = (state.advanced.previous_crop || "") !== next;
  if (next && ![...select.options].some((o) => o.value === next)) {
    const opt = document.createElement("option");
    opt.value = next;
    opt.textContent = cropLabel(next);
    select.appendChild(opt);
  }
  select.value = next;
  if (select.value !== next) select.value = "";
  state.advanced.previous_crop = select.value || "";
  setPrevCropOpen(false);
  syncPrevCropPreview();
  updateAdvCount();
  if (changed) {
    state.rotationApplied = null;
    markAdvancedChanged("previous_crop");
    SFX.select();
    scheduleRecommend();
  }
  const btn = $("prevCropBtn");
  if (btn) btn.focus({ preventScroll: true });
}

/* Show the chosen previous crop's pixel sprite (or a leaf when none). */
function syncPrevCropPreview() {
  const picker = $("prevCropPicker");
  if (!picker) return;
  const value = state.advanced.previous_crop || "";
  picker.classList.toggle("has-value", Boolean(value));
  paintPrevCropButton();
  const img = $("prevCropImg");
  const ghost = $("prevCropGhost");
  if (!img || !ghost) return;
  if (value && window.CropSprites && CropSprites.spriteFor) {
    img.src = CropSprites.spriteFor(value);
    img.hidden = false;
    ghost.hidden = true;
  } else {
    img.hidden = true;
    img.removeAttribute("src");
    ghost.hidden = false;
  }
}

/* Push the authoritative advanced-control state into the DOM. */
function syncAdvanced() {
  if (!$("irrigation_mm")) return;
  const write = (id, value, fmt) => {
    const input = $(id);
    if (!input) return;
    input.value = value;
    paintRange(input);
    const out = $(`${id}_out`);
    if (out) out.textContent = fmt(Number(input.value));
  };
  write("irrigation_mm", state.advanced.irrigation_mm, ADV_FMT.irrigation_mm);
  write("market_pressure", state.advanced.market_pressure, ADV_FMT.market_pressure);
  write("profit_weight", state.advanced.profit_weight, ADV_FMT.profit_weight);

  const select = $("previous_crop");
  if (select && select.options.length) {
    const wanted = state.advanced.previous_crop || "";
    if (wanted && ![...select.options].some((o) => o.value === wanted)) {
      const opt = document.createElement("option");
      opt.value = wanted;
      opt.textContent = cropLabel(wanted);
      select.appendChild(opt);
    }
    select.value = wanted;
    if (select.value !== wanted) {
      state.advanced.previous_crop = select.value || "";
    }
  }
  syncPrevCropPreview();
  updateAdvCount();
  renderEconApplied();
}

function syncControls() {
  setSoil(state.soil);
}

/* Round 12: plot size field (entered in the active area unit). */
function plotUnitLabel() {
  return t(AREA_UNITS[currentArea].labelKey);
}

function updatePlotOutput() {
  const unit = plotUnitLabel();
  const out = $("plotSizeOut");
  if (out) out.textContent = `${state.plotSize} ${unit}`;
  const suffix = $("plotSizeUnit");
  if (suffix) suffix.textContent = unit;
}

function syncPlotSize() {
  const input = $("plotSizeInput");
  if (input && document.activeElement !== input) input.value = String(state.plotSize);
  updatePlotOutput();
}

function onPlotSizeInput(input, { commit = false } = {}) {
  const raw = String(input.value == null ? "" : input.value).trim();
  const n = Number(raw);
  const valid = raw !== "" && Number.isFinite(n) && n > 0;
  if (valid) {
    state.plotSize = clampPlotSize(n);
    updatePlotOutput();
    const field = input.closest ? input.closest(".adv-plot") : null;
    if (field) {
      field.classList.remove("changed");
      void field.offsetWidth;
      field.classList.add("changed");
    }
    scheduleEconomics();
  }
  if (commit) {
    if (!valid) {
      input.value = String(state.plotSize);
      updatePlotOutput();
    } else {
      input.value = String(state.plotSize);
    }
    writePlotSize(state.plotSize);
    if (valid) scheduleEconomics({ delay: 100 });
  }
}

/* Live, plain-language summary of the economics/rotation settings that are
   applied to the ranking — shown right under the advanced controls. While a
   request is pending it says so, then settles on the applied settings + top
   pick, so every slider or picker move has visible feedback. */
function renderEconApplied(updating = false) {
  const box = $("econApplied");
  if (!box) return;
  const busy = Boolean(updating) || state.busy || debounceTimer !== null;
  const a = state.advanced;
  const irr = Number(a.irrigation_mm) || 0;
  const market = Number(a.market_pressure) || 0;
  const weight = Number(a.profit_weight);
  const changed =
    Boolean(a.previous_crop) ||
    irr > 0 ||
    Math.abs(market) > 0.0001 ||
    Math.abs(weight - DEFAULT_ADVANCED.profit_weight) > 0.0001;
  box.classList.toggle("updating", busy);

  if (!changed) {
    box.innerHTML = busy
      ? `<span class="econ-chip-label"><i class="econ-dot" aria-hidden="true"></i>${esc(t("econUpdating"))}</span>`
      : `<span class="econ-default">${esc(t("econDefault"))}</span>`;
    return;
  }

  const chips = [
    `<span class="econ-chip-label"><i class="econ-dot" aria-hidden="true"></i>${esc(busy ? t("econUpdating") : t("econActive"))}</span>`,
  ];
  if (a.previous_crop) {
    chips.push(`<span class="econ-chip prev">${esc(t("chipPrev"))}: <b>${esc(cropLabel(a.previous_crop))}</b></span>`);
  }
  if (irr > 0) {
    chips.push(`<span class="econ-chip irr">${esc(t("chipIrr"))}: <b>${esc(fmtIrrigation(irr))}</b></span>`);
  }
  if (Math.abs(market) > 0.0001) {
    chips.push(`<span class="econ-chip market">${esc(t("chipMarket"))}: <b>${esc(fmtMarket(market))}</b></span>`);
  }
  chips.push(`<span class="econ-chip focus">${esc(t("chipFocus"))}: <b>${esc(fmtWeight(weight))}</b></span>`);

  // The rotation rule is only worth spelling out once a previous crop is chosen.
  const hint = a.previous_crop
    ? `<span class="econ-hint">${esc(t("rotRule"))}</span>`
    : "";
  const top = state.last && state.last.recommendations && state.last.recommendations[0];
  const topLine = top && !busy
    ? `<span class="econ-top">${esc(t("econTopPick"))}: <b>${esc(cropLabel(top.crop))}</b></span>`
    : "";
  box.innerHTML = `${chips.join("")}${hint}${topLine}`;
}

function renderCropOptions() {
  const select = $("previous_crop");
  if (!select) return;
  const current = state.advanced.previous_crop || "";
  const opts = prevCropOptions();
  select.innerHTML = opts
    .map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`)
    .join("");
  select.value = current;
  if (select.value !== current) state.advanced.previous_crop = select.value || "";

  // Rebuild the dark listbox with the same options. Sprites are decorative
  // here; the native select remains the accessible/state source of truth.
  const list = $("prevCropList");
  if (list) {
    list.innerHTML = opts.map((o, i) => {
      const sprite = o.value && window.CropSprites && CropSprites.spriteFor
        ? `<img src="${esc(CropSprites.spriteFor(o.value))}" alt="" width="23" height="23" loading="lazy" decoding="async" />`
        : `<span class="po-ghost">${ICON_LEAF}</span>`;
      return `<li class="picker-opt" role="option" id="prevCropOpt-${i}"
                  data-value="${esc(o.value)}" aria-selected="false">
        <span class="po-sprite" aria-hidden="true">${sprite}</span>
        <span class="po-name">${esc(o.label)}</span>
        <span class="po-check" aria-hidden="true">${ICON_CHECK}</span>
      </li>`;
    }).join("");
  }
  syncPrevCropPreview();
}

/* Brief highlight on the control that just changed and on the applied strip. */
function markAdvancedChanged(key) {
  const field = document.querySelector(`.adv-field[data-adv-field="${key}"]`);
  if (field) {
    field.classList.remove("changed");
    void field.offsetWidth;
    field.classList.add("changed");
  }
  const box = $("econApplied");
  if (box) {
    box.classList.remove("pulse");
    void box.offsetWidth;
    box.classList.add("pulse");
  }
}

/* Delegated listeners on the advanced body: they survive language switches,
   preset resets and any DOM refresh, so the controls can never end up
   unwired. Built once at boot. */
function wireAdvanced() {
  const body = $("advancedBody");
  if (!body) return;

  body.addEventListener("input", (event) => {
    // Round 12: plot size (number field) scales the live Economics card only;
    // the ranking and the rotation plan do not depend on it.
    const plot = event.target.closest ? event.target.closest("#plotSizeInput") : null;
    if (plot) {
      if (!acceptUserInput(event)) {
        syncPlotSize();
        return;
      }
      onPlotSizeInput(plot, { commit: false });
      if (window.SFX) SFX.tick(0.5);
      return;
    }
    const input = event.target.closest ? event.target.closest('input[type="range"][data-adv]') : null;
    if (!input) return;
    if (!acceptUserInput(event)) {
      syncAdvanced();
      return;
    }
    const key = input.dataset.adv;
    if (!(key in ADV_FMT)) return;
    state.advanced[key] = Number(input.value);
    if (key === "irrigation_mm") state.rotationApplied = null;
    paintRange(input);
    const out = $(`${input.id}_out`);
    if (out) out.textContent = ADV_FMT[key](state.advanced[key]);
    updateAdvCount();
    markAdvancedChanged(key);
    SFX.tick(sliderRatio(input));
    scheduleRecommend();
  });

  body.addEventListener("change", (event) => {
    const plot = event.target.closest ? event.target.closest("#plotSizeInput") : null;
    if (plot) {
      if (!acceptUserInput(event)) {
        syncPlotSize();
        return;
      }
      onPlotSizeInput(plot, { commit: true });
      if (window.SFX) SFX.select();
      return;
    }
    // Range sliders in Economics & rotation: soft release blip so the three
    // bars always have a clean end-of-drag sound once the tick ticks along.
    const range = event.target.closest ? event.target.closest('input[type="range"][data-adv]') : null;
    if (range) {
      if (acceptUserInput(event)) SFX.select();
      return;
    }
    // Native select: kept wired for presets, scripts and assistive tech that
    // set .value and fire a change event directly.
    const select = event.target.closest ? event.target.closest("#previous_crop") : null;
    if (!select) return;
    if (!acceptUserInput(event)) {
      syncAdvanced();
      return;
    }
    state.advanced.previous_crop = select.value || "";
    state.rotationApplied = null;
    setPrevCropOpen(false);
    syncPrevCropPreview();
    updateAdvCount();
    markAdvancedChanged("previous_crop");
    SFX.select();
    scheduleRecommend();
  });

  // Custom dark previous-crop listbox: click trigger to toggle, click an
  // option to choose. Delegated so language/preset re-renders never unwire it.
  body.addEventListener("click", (event) => {
    if (!event.target.closest || !event.target.closest("#prevCropPicker")) return;
    const opt = event.target.closest(".picker-opt");
    if (opt) {
      if (!acceptUserInput(event)) return;
      choosePrevCrop(opt.dataset.value || "");
      return;
    }
    if (event.target.closest("#prevCropPop")) return;
    // Clicking the label (for=previous_crop) must not focus the hidden select.
    const label = event.target.closest(".picker-label");
    if (label) event.preventDefault();
    const pop = $("prevCropPop");
    const btn = $("prevCropBtn");
    if (!pop || !btn) return;
    const willOpen = pop.hidden;
    if (willOpen) btn.focus({ preventScroll: true });
    setPrevCropOpen(willOpen);
  });

  body.addEventListener("keydown", (event) => {
    const btn = event.target.closest ? event.target.closest("#prevCropBtn") : null;
    if (!btn) return;
    const pop = $("prevCropPop");
    if (!pop) return;
    const open = !pop.hidden;
    const key = event.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setPrevCropOpen(true);
        return;
      }
      setPickerActive(pickerActive + (key === "ArrowDown" ? 1 : -1), { scroll: true });
    } else if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (!open) {
        setPrevCropOpen(true);
        return;
      }
      const active = pop.querySelector(".picker-opt.active");
      if (active) choosePrevCrop(active.dataset.value || "");
    } else if (key === "Home" || key === "End") {
      if (!open) return;
      event.preventDefault();
      const count = pop.querySelectorAll(".picker-opt").length;
      if (count) setPickerActive(key === "Home" ? 0 : count - 1, { scroll: true });
    } else if (key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setPrevCropOpen(false);
    } else if (key === "Tab" && open) {
      setPrevCropOpen(false);
    }
  });

  // Click anywhere outside the picker closes the list.
  document.addEventListener("pointerdown", (event) => {
    const picker = $("prevCropPicker");
    const pop = $("prevCropPop");
    if (!picker || !pop || pop.hidden) return;
    if (!picker.contains(event.target)) setPrevCropOpen(false);
  });
}

function buildAdvanced(crops) {
  state.crops = crops || [];
  renderCropOptions();
  const select = $("previous_crop");
  if (select) select.value = state.advanced.previous_crop || "";
  syncAdvanced();
}

/* ------------------------------------------------------------------ */
/* Recommendation                                                      */
/* ------------------------------------------------------------------ */
let debounceTimer = null;
function scheduleRecommend() {
  clearTimeout(debounceTimer);
  renderEconApplied(true); // immediate "updating" feedback while the request is pending
  // Round 12: the live Economics summary and 3-season Rotation plan follow
  // every soil / economics slider move on their own debounce, in parallel
  // with the /api/recommend call.
  scheduleEconomics();
  scheduleRotation();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    recommend();
  }, 200);
}

function payload() {
  return {
    ...state.soil,
    irrigation_mm: state.advanced.irrigation_mm,
    previous_crop: state.advanced.previous_crop || null,
    market_pressure: state.advanced.market_pressure,
    profit_weight: state.advanced.profit_weight,
    top_k: 5,
  };
}

function setModelBadge(model) {
  state.model = model || "";
  // Kept in English on purpose: the header subtitle always reads
  // "Model: ExtraTrees" regardless of the selected interface language.
  $("modelBadge").innerHTML = `Model: <strong>${esc(model || "—")}</strong>`;
}

async function recommend() {
  // If a request is already in flight, remember that the inputs changed and
  // re-run with the latest values as soon as it finishes, so no adjustment
  // (economics, rotation, soil) is ever silently dropped.
  if (state.busy) {
    state.pending = true;
    return;
  }
  state.busy = true;
  state.pending = false;
  $("error").hidden = true;
  $("runBtn").disabled = true;

  // Snapshot exactly what is sent, so the exported report always matches the
  // results shown — even if the user keeps adjusting controls mid-request.
  const req = payload();
  const sentSoil = {
    N: req.N, P: req.P, K: req.K, temperature: req.temperature,
    humidity: req.humidity, ph: req.ph, rainfall: req.rainfall,
  };
  const sentAdvanced = {
    irrigation_mm: req.irrigation_mm,
    previous_crop: req.previous_crop || "",
    market_pressure: req.market_pressure,
    profit_weight: req.profit_weight,
  };
  renderEconApplied();

  try {
    const res = await apiRequest("/api/recommend", { method: "POST", body: req, timeoutMs: 20000 });
    if (!res.ok) {
      const detail = res.data && typeof res.data.detail === "string" ? res.data.detail : "";
      const fallback = res.timeout ? t("errTimeout") : res.network ? t("authErrNetwork") : t("errorGeneric");
      throw new Error(detail || fallback);
    }
    const data = res.data;
    state.last = {
      diagnosis: data.diagnosis,
      recommendations: data.recommendations,
      soil: sentSoil,
      advanced: sentAdvanced,
    };
    setModelBadge(data.model);
    renderDiagnosis(data.diagnosis);
    renderInsights(data.recommendations);
    renderCards(data.recommendations);
    // Round 12: refresh the live farm Economics (the top-ranked crop may have
    // changed) and the 3-season Rotation plan for the values just applied.
    scheduleEconomics({ delay: 0 });
    scheduleRotation({ delay: 0 });
  } catch (err) {
    SFX.error();
    $("error").textContent = err && err.message ? err.message : t("errorGeneric");
    $("error").hidden = false;
  } finally {
    state.busy = false;
    $("runBtn").disabled = false;
    if (state.pending) {
      state.pending = false;
      recommend();
    } else {
      renderEconApplied();
    }
  }
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */
const ICON_WARN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 3.5 21.5 20h-19L12 3.5Z" />
  <path d="M12 10v4.5" />
  <circle cx="12" cy="17.2" r="0.7" fill="currentColor" />
</svg>`;

const ICON_CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <circle cx="12" cy="12" r="9" />
  <path d="m8 12.4 2.8 2.8L16 9.4" />
</svg>`;

const ICON_LEAF = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M5 19c0-8 5.5-13 14-14 .5 8.5-4.5 14.5-13 14.5" />
  <path d="M5 19c2.5-4 6-7.5 10.5-10" />
</svg>`;

/* API text is generated server-side in English; map the known sentences and
   enum-like values to the active language, falling back to the original. */
function localizeNote(note) {
  const s = String(note || "");
  if (/^Acidic soil locks up/i.test(s)) return t("noteAcidic");
  if (/^Alkaline soil reduces/i.test(s)) return t("noteAlkaline");
  const limiting = s.match(/^(\w+) is the limiting nutrient/i);
  if (limiting) {
    const keys = { Nitrogen: "nutNitrogen", Phosphorus: "nutPhosphorus", Potassium: "nutPotassium" };
    const name = keys[limiting[1]] ? t(keys[limiting[1]]) : limiting[1];
    return t("noteLimiting", { nutrient: name });
  }
  if (/^Nutrient levels are imbalanced/i.test(s)) return t("noteImbalanced");
  if (/^Soil chemistry is within/i.test(s)) return t("noteHealthy");
  return s;
}

function localizeWarning(warning) {
  const s = String(warning || "");
  let match = s.match(/^Water shortfall of ([\d.]+) mm/i);
  if (match) {
    return isImperial()
      ? t("warnShortfallIn", { gap: fmtWater(Number(match[1])) })
      : t("warnShortfall", { gap: match[1] });
  }
  match = s.match(/^High price volatility \((\d+)%\)/i);
  if (match) return t("warnVolatility", { vol: match[1] });
  match = s.match(/^Long (\d+)-day cycle/i);
  if (match) return t("warnLongCycle", { days: match[1] });
  if (/^Thin margin/i.test(s)) return t("warnThinMargin");
  return s;
}

/* Actionable remedy paired with each API warning sentence. */
function warningFix(warning) {
  const s = String(warning || "");
  let match = s.match(/^Water shortfall of ([\d.]+) mm/i);
  if (match) {
    return isImperial()
      ? t("warnFixShortfallIn", { gap: fmtWater(Number(match[1])) })
      : t("warnFixShortfall", { gap: match[1] });
  }
  if (/^High price volatility/i.test(s)) return t("warnFixVolatility");
  match = s.match(/^Long (\d+)-day cycle/i);
  if (match) return t("warnFixLongCycle", { days: match[1] });
  if (/^Thin margin/i.test(s)) return t("warnFixThinMargin");
  return "";
}

const FERTILITY_KEYS = { high: "fert_high", moderate: "fert_moderate", low: "fert_low" };
const PH_KEYS = {
  "near neutral": "phNear",
  acidic: "phAcidic",
  "strongly acidic": "phStrongAcidic",
  alkaline: "phAlkaline",
  "strongly alkaline": "phStrongAlkaline",
};
const NUTRIENT_KEYS = { Nitrogen: "nutNitrogen", Phosphorus: "nutPhosphorus", Potassium: "nutPotassium" };
const NUTRIENT_ROWS = [
  { key: "N", name: "Nitrogen", max: 140 },
  { key: "P", name: "Phosphorus", max: 145 },
  { key: "K", name: "Potassium", max: 205 },
];

const ICON_SPARK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 3.5 14 9.5l6 2-6 2-2 6-2-6-6-2 6-2 2-6Z" />
</svg>`;

const labelPhStatus = (status) => (PH_KEYS[status] ? t(PH_KEYS[status]) : status);
const labelFertility = (label) => (FERTILITY_KEYS[label] ? t(FERTILITY_KEYS[label]) : label);
const labelNutrient = (name) => (NUTRIENT_KEYS[name] ? t(NUTRIENT_KEYS[name]) : name);
const fertilityTone = (label) => (label === "high" ? "high" : label === "low" ? "low" : "moderate");
const verdictKeyFor = (tone) => (tone === "high" ? "diagOverallHigh" : tone === "low" ? "diagOverallLow" : "diagOverallModerate");

/* Nutrient readings for the soil health panel, in the selected Area unit. */
function nutrientReading(key, value) {
  const v = Number(value) || 0;
  return {
    display: num(v / areaFactor(), 2),
    unit: `kg/${areaShort()}`,
  };
}

/* Soil health report: overall verdict, fertility ring, a pH gauge with a
   marked reading and N/P/K bars against the fertility-index scale, plus the
   API's actionable notes. */
function renderDiagnosis(d) {
  if (!d) return;
  const score = Math.round(Number(d.fertility_score) * 100);
  const tone = fertilityTone(d.fertility_label);
  const verdictKey = verdictKeyFor(tone);
  const verdict = t(verdictKey);
  const phOk = d.ph_status === "near neutral";
  const fertility = labelFertility(d.fertility_label);
  const phStatus = labelPhStatus(d.ph_status);
  const limitingName = d.limiting_nutrient;
  const limitingNutrient = labelNutrient(limitingName);

  const phVal = Number(state.soil.ph);
  const phLabel = phVal.toFixed(1);
  // pH gauge spans 4.0 (far left) to 9.5 (far right); neutral 7.0 sits at 54.5%.
  const phPct = Math.min(100, Math.max(0, ((phVal - 4) / 5.5) * 100));

  const nutRows = NUTRIENT_ROWS.map((n) => {
    const value = Number(state.soil[n.key]) || 0;
    const ratio = Math.min(1, Math.max(0, value / n.max));
    const limiting = limitingName === n.name;
    const { display, unit } = nutrientReading(n.key, value);
    const fullName = t(NUTRIENT_KEYS[n.name]);
    const stateLabel = limiting ? t("diagLimiting") : t("diagAdequate");
    return `<div class="nut-row ${limiting ? "lim" : "ok"}">
      <span class="nut-key" aria-hidden="true">${n.key}</span>
      <span class="nut-track" role="img"
            aria-label="${esc(fullName)} ${esc(display)} ${esc(unit)} — ${esc(stateLabel)}"
            title="${esc(fullName)}: ${esc(display)} ${esc(unit)} · ${esc(stateLabel)}">
        <i style="width:${(ratio * 100).toFixed(1)}%"></i>
      </span>
      <span class="nut-val">${esc(display)}<small>${esc(unit)}</small></span>
      ${limiting ? `<span class="nut-tag">${esc(stateLabel)}</span>` : ""}
    </div>`;
  }).join("");

  $("diagnosis").innerHTML = `
    <div class="diag-head">
      <span class="diag-head-ico" aria-hidden="true">${ICON_LEAF}</span>
      <div class="diag-head-text">
        <span class="diag-kicker">${esc(t("diagTitle"))}</span>
        <strong class="diag-verdict ${tone}">${esc(verdict)}</strong>
      </div>
      <span class="diag-index ${tone}">${esc(t("indexOf", { score }))}</span>
    </div>

    <div class="diag-grid">
      <div class="diag-card diag-fert">
        <div class="ring ${tone}" style="--p:${score}"><b>${score}</b></div>
        <div class="diag-copy">
          <div class="k">${esc(t("diagFertilityIndex"))}</div>
          <div class="v ${tone}">${esc(fertility)}</div>
          <div class="sub">${esc(t("soilFertility"))}</div>
        </div>
      </div>

      <div class="diag-card diag-ph">
        <div class="diag-card-head">
          <span class="k">${esc(t("phStatus"))}</span>
          <span class="diag-status ${phOk ? "ok" : "warn"}">${phOk ? ICON_CHECK : ICON_WARN}<b>${esc(phStatus)}</b></span>
        </div>
        <div class="ph-meter">
          <div class="ph-track" style="--ph:${phPct.toFixed(2)}%"><span class="ph-pin"></span></div>
          <div class="ph-scale" aria-hidden="true">
            <span style="left:0%">4.0</span>
            <span style="left:27.27%">5.5</span>
            <span class="mid" style="left:54.55%">7.0</span>
            <span style="left:81.82%">8.5</span>
            <span class="end" style="left:100%">9.5</span>
          </div>
        </div>
        <div class="sub">${esc(t("soilPhIs", { v: phLabel }))}${phOk ? ` · ${esc(t("phNeutral"))}` : ""}</div>
      </div>

      <div class="diag-card diag-nut">
        <div class="diag-card-head">
          <span class="k">${esc(t("diagNutrients"))}</span>
          <span class="diag-status lim" title="${esc(t("limitingNutrient"))}: ${esc(limitingNutrient)}">${ICON_LEAF}<b>${esc(limitingNutrient)}</b></span>
        </div>
        <div class="nut-bars">${nutRows}</div>
      </div>
    </div>

    <div class="diag-notes">
      <div class="diag-notes-head"><span class="diag-notes-ico" aria-hidden="true">${ICON_SPARK}</span>${esc(t("diagActions"))}</div>
      ${(d.notes || []).map((n) => `<p>${esc(localizeNote(n))}</p>`).join("")}
    </div>`;
}

function guideNote(r) {
  const gap = Number(r.irrigation_gap_mm || 0);
  if (r.water_coverage >= 0.999) {
    return isImperial()
      ? t("guideFullIn", { need: fmtWater(r.water_need_mm), days: r.duration_days })
      : t("guideFull", { need: num(r.water_need_mm), days: r.duration_days });
  }
  const shortfallMm = Math.round(gap) > 0
    ? gap
    : Math.max(0, r.water_need_mm * (1 - r.water_coverage));
  return isImperial()
    ? t("guideGapIn", { amount: fmtWater(shortfallMm), days: r.duration_days })
    : t("guideGap", { amount: num(shortfallMm), days: r.duration_days });
}

function rotationNote(r) {
  if (Number(r.rotation_penalty) <= 0.7505) return t("rotSameNote");
  if (Number(r.rotation_penalty) < 0.999) return t("rotFamilyNote");
  return state.advanced.previous_crop ? t("rotDifferentNote") : t("rotNoneNote");
}

/* Water depth in the active unit system ("1,200 mm" or "47.2 in"). */
const fmtDepth = (mm) =>
  isImperial() ? t("sgIn", { n: fmtWater(mm) }) : t("sgMm", { n: num(mm) });

function renderCards(recs) {
  const box = $("recommendations");
  if (!recs || !recs.length) {
    box.innerHTML = `<div class="empty">${esc(t("empty"))}</div>`;
    return;
  }

  const maxSuit = Math.max(...recs.map((r) => r.suitability));
  const focus = fmtWeight(Number(state.advanced.profit_weight));

  const footnote = recs.length < 5
    ? `<p class="hint" style="margin:2px 2px 0">${esc(recs.length === 1 ? t("footnoteOne") : t("footnoteMany", { n: recs.length }))}</p>`
    : "";

  box.innerHTML = recs.map((r, i) => {
    const isTop = i === 0;
    const isSoilMatch = r.suitability === maxSuit;
    const crop = cropLabel(r.crop);
    const category = catLabel(r.category, r.category_label);
    const rotated = Number(r.rotation_penalty) < 0.999;
    const rotationOff = Math.round((1 - Number(r.rotation_penalty)) * 100);
    const fitNum = (r.suitability * 100).toFixed(1);

    // Every caution is paired with its remedy; the tag's tooltip lists both.
    const warnTitle = r.warnings
      .map((w) => {
        const fix = warningFix(w);
        return fix ? `${localizeWarning(w)} → ${t("solutionLabel")}: ${fix}` : localizeWarning(w);
      })
      .join("\n");

    const tags = [
      isTop ? `<span class="tag fit">${esc(t("bestOverall"))}</span>` : "",
      isSoilMatch && !isTop ? `<span class="tag fit">${esc(t("bestSoilMatch"))}</span>` : "",
      rotated ? `<span class="tag rot" title="${esc(rotationNote(r))}">${esc(t("rotationTag", { pct: rotationOff }))}</span>` : "",
      r.warnings.length
        ? `<span class="tag warn" role="button" tabindex="0" data-warn-jump="${i}" title="${esc(warnTitle)}">${esc(r.warnings.length === 1 ? t("cautionOne") : t("cautionMany", { n: r.warnings.length }))}</span>`
        : "",
    ].join("");

    const evClass = r.expected_value < 0 ? "neg" : "gold";
    const profitClass = r.expected_profit < 0 ? "neg" : "emerald";
    const waterClass = r.water_coverage >= 0.99 ? "emerald" : r.water_coverage >= 0.6 ? "gold" : "neg";

    const fitItems = r.fit.map((f) => `
      <div class="fit-item">
        <span class="dot ${f.status}"></span>
        <span>${esc(fitLabel(f.feature, f.label))} <b>${f.value}</b><span class="rng"> · ${esc(t("ideal"))} ${f.preferred_low}–${f.preferred_high}</span></span>
      </div>`).join("");

    const warnings = r.warnings.length
      ? `<ul class="warnings">${r.warnings
          .map((w) => {
            const fix = warningFix(w);
            return `<li>
              <span class="warn-ico" aria-hidden="true">!</span>
              <div class="warn-body">
                <div class="warn-text">${esc(localizeWarning(w))}</div>
                ${fix ? `<div class="warn-fix"><span class="fix-tag">${esc(t("solutionLabel"))}</span><span>${esc(fix)}</span></div>` : ""}
              </div>
            </li>`;
          })
          .join("")}</ul>`
      : "";

    const rotLine = rotated || state.advanced.previous_crop
      ? `<div class="rot-note ${rotated ? "warn" : ""}">${esc(rotationNote(r))}</div>`
      : "";

    return `
      <article class="card ${isTop ? "top" : ""}">
        <div class="card-grid">
          <div class="crop-side">
            <div class="crop-head">
              <img class="sprite" src="${CropSprites.spriteFor(r.crop)}" alt="" width="40" height="40" loading="lazy" decoding="async" />
              <h3 class="crop-name"><span class="rank-no">${i + 1}.</span> ${esc(crop)}</h3>
            </div>
            <div class="crop-meta">${esc(t("cropMeta", { category, days: r.duration_days, fit: fitNum }))}</div>
            <div class="badges">${tags}</div>
            ${rotLine}
          </div>

          <div class="crop-main">
            <div class="figs">
              <div class="fig">
                <div class="k">${esc(t("expectedValue"))}</div>
                <div class="v ${evClass}">${areaMoney(r.expected_value)}</div>
                <div class="sub">${esc(t(areaPerKey()))}</div>
              </div>
              <div class="fig">
                <div class="k">${esc(t("netProfit"))}</div>
                <div class="v ${profitClass}">${areaMoney(r.expected_profit)}</div>
                <div class="sub">${esc(t("waterAdjusted"))} ${esc(t(areaPerKey()))}</div>
              </div>
              <div class="fig">
                <div class="k">${esc(t("waterCoverage"))}</div>
                <div class="v ${waterClass}">${pct(r.water_coverage)}</div>
                <div class="sub">${esc(isImperial() ? t("neededIn", { n: fmtWater(r.water_need_mm) }) : t("neededMm", { n: num(r.water_need_mm) }))}</div>
              </div>
              <div class="fig">
                <div class="k">${esc(t("inputCost"))}</div>
                <div class="v">${areaMoney(r.input_cost)}</div>
                <div class="sub">${esc(t(areaPerKey()))}</div>
              </div>
            </div>

            <div class="rank-line">
              <span class="rank-dot ${rotated ? "rot" : ""}" aria-hidden="true"></span>
              <span>${esc(t("scoreSummary", { score: Number(r.score).toFixed(3), fit: fitNum, rot: Number(r.rotation_penalty).toFixed(2), focus }))}</span>
            </div>

            ${warnings}

            <div class="card-actions">
              <button type="button" class="ghost-btn" data-toggle="guide-${i}" aria-expanded="false">${esc(t("viewGuide"))}</button>
              <button type="button" class="ghost-btn" data-toggle="fit-${i}" aria-expanded="false">${esc(t("whyCrop"))}</button>
            </div>

            <div class="card-details" id="guide-${i}" hidden>
              <h4>${esc(t("sowGuideTitle", { crop }))}</h4>
              <ul class="guide-list">
                <li><span>${esc(t("sgSeason"))}</span><b>${esc(t("sgDays", { n: r.duration_days }))}</b></li>
                <li><span>${esc(t("sgWater"))}</span><b>${esc(fmtDepth(r.water_need_mm))}</b></li>
                <li><span>${esc(t("sgRain"))}</span><b>${esc(fmtDepth(r.seasonal_rainfall_mm))}</b></li>
                <li><span>${esc(t("sgCoverage"))}</span><b>${pct(r.water_coverage)}</b></li>
                <li><span>${esc(t("sgCost"))}</span><b>${esc(t("sgPerUnit", { v: areaMoney(r.input_cost), unit: areaShort() }))}</b></li>
                <li><span>${esc(t("sgFit"))}</span><b>${pct(r.suitability)}</b></li>
                <li><span>${esc(t("sgRotation"))}</span><b>×${Number(r.rotation_penalty).toFixed(2)} · ${esc(rotationNote(r))}</b></li>
              </ul>
              <p class="guide-note">${esc(guideNote(r))}</p>
            </div>

            <div class="card-details" id="fit-${i}" hidden>
              <h4>${esc(t("whyTitle"))}</h4>
              <div class="fit-grid">${fitItems}</div>
            </div>
          </div>
        </div>
      </article>`;
  }).join("") + footnote;
}

/* ------------------------------------------------------------------ */
/* Round 9 insights: side-by-side crop comparison + sowing/irrigation  */
/* timeline (both derived from the current ranking and its snapshot)   */
/* ------------------------------------------------------------------ */
const ICON_COMPARE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="3.5" y="5" width="7" height="14" rx="1.6" />
  <rect x="13.5" y="5" width="7" height="14" rx="1.6" />
  <path d="M6 9.2h2M6 12.2h2M16 9.2h2M16 12.2h2" />
</svg>`;

const ICON_TIMELINE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M7 3.5v3M17 3.5v3" />
  <rect x="4" y="5.5" width="16" height="15" rx="2.6" />
  <path d="M4 10h16" />
  <path d="M12 12.3c-1.6 1-2.6 2.2-2.6 3.7 0 1.4 1.1 2.6 2.6 2.6s2.6-1.2 2.6-2.6c0-1.5-1-2.7-2.6-3.7Z" />
</svg>`;

/* Selected comparison crops, deduped and kept in ranking order. Defaults to
   the top three; never fewer than two when at least two recommendations exist. */
function normalizeComparePicks(recs) {
  const names = recs.map((r) => r.crop);
  const valid = new Set(names);
  let picks = Array.from(new Set(state.comparePicks || [])).filter((c) => valid.has(c));
  if (picks.length < Math.min(2, names.length)) picks = names.slice(0, Math.min(3, names.length));
  state.comparePicks = names.filter((n) => picks.includes(n));
  return state.comparePicks;
}

/* Toggle one comparison crop: at most three (a fourth replaces the lowest-ranked
   selected crop); at least two stay selected. Returns true when state changed. */
function toggleComparePick(crop) {
  const recs = (state.last && state.last.recommendations) || [];
  const names = recs.map((r) => r.crop);
  if (!names.includes(crop)) return false;
  const min = Math.min(2, names.length);
  let picks = normalizeComparePicks(recs).slice();
  if (picks.includes(crop)) {
    if (picks.length <= min) return false;
    picks = picks.filter((c) => c !== crop);
  } else {
    if (picks.length >= 3) picks = picks.slice(0, picks.length - 1); // drop lowest-ranked pick
    picks.push(crop);
  }
  state.comparePicks = names.filter((n) => picks.includes(n));
  return true;
}

function renderComparePanel(box, recs) {
  if (!box) return;
  const picks = normalizeComparePicks(recs);
  const chosen = recs.filter((r) => picks.includes(r.crop));
  const minPicks = Math.min(2, recs.length);
  const rows = [
    {
      label: t("cmpScore"), get: (r) => Number(r.score), higher: true,
      fmt: (v) => v.toFixed(3), cls: () => "",
    },
    {
      label: t("cmpSuitability"), get: (r) => Number(r.suitability), higher: true,
      fmt: (v) => pct(v), cls: () => "good",
    },
    {
      label: t("cmpEv"), get: (r) => Number(r.expected_value), higher: true,
      fmt: (v) => areaMoney(v), cls: (v) => (v < 0 ? "neg" : ""),
    },
    {
      label: t("cmpProfit"), get: (r) => Number(r.expected_profit), higher: true,
      fmt: (v) => areaMoney(v), cls: (v) => (v < 0 ? "neg" : ""),
    },
    {
      label: t("cmpCost"), get: (r) => Number(r.input_cost), higher: false,
      fmt: (v) => areaMoney(v), cls: () => "",
    },
    {
      label: t("cmpCoverage"), get: (r) => Number(r.water_coverage), higher: true,
      fmt: (v) => pct(v), cls: (v) => (v >= 0.99 ? "good" : v >= 0.6 ? "warn" : "neg"),
    },
    {
      label: t("cmpWater"), get: (r) => Number(r.water_need_mm), higher: false,
      fmt: (v) => fmtDepth(v), cls: () => "",
    },
    {
      label: t("cmpDays"), get: (r) => Number(r.duration_days), higher: false,
      fmt: (v) => t("sgDays", { n: Math.round(v) }), cls: () => "",
    },
    {
      label: t("cmpRotation"), get: (r) => Number(r.rotation_penalty), higher: true,
      fmt: (v) => `×${v.toFixed(2)}`, cls: (v) => (v < 0.999 ? "warn" : ""),
    },
  ];

  const chips = recs.map((r, i) => {
    const on = picks.includes(r.crop);
    const locked = on && picks.length <= minPicks;
    const title = locked ? ` title="${esc(t("cmpMinHint"))}"` : "";
    return `<button type="button" class="cmp-chip ${on ? "on" : ""}" data-cmp-pick="${esc(r.crop)}"
        aria-pressed="${on}"${title}>
        <img src="${CropSprites.spriteFor(r.crop)}" alt="" width="18" height="18" loading="lazy" decoding="async" />
        <span class="cmp-chip-rank">#${i + 1}</span>
        <span>${esc(cropLabel(r.crop))}</span>
      </button>`;
  }).join("");

  const headCells = chosen.map((r) => {
    const rank = recs.indexOf(r) + 1;
    return `<th scope="col"><div class="cmp-col-head">
        <img src="${CropSprites.spriteFor(r.crop)}" alt="" width="27" height="27" loading="lazy" decoding="async" />
        <span class="cmp-col-name">${esc(cropLabel(r.crop))}</span>
        <span class="cmp-col-rank">${esc(t("cmpRank", { n: rank }))}</span>
      </div></th>`;
  }).join("");

  const bodyRows = rows.map((row) => {
    const vals = chosen.map((r) => row.get(r));
    const best = row.higher ? Math.max(...vals) : Math.min(...vals);
    const worst = row.higher ? Math.min(...vals) : Math.max(...vals);
    const varied = best !== worst;
    const cells = chosen.map((r, j) => {
      const v = vals[j];
      const isBest = varied && v === best;
      const cls = row.cls(v);
      return `<td class="${isBest ? "cmp-best" : ""}"><span class="cmp-val ${cls}">${esc(row.fmt(v, r))}</span></td>`;
    }).join("");
    return `<tr><th class="cmp-metric" scope="row">${esc(row.label)}</th>${cells}</tr>`;
  }).join("");

  box.innerHTML = `
    <div class="ip-head">
      <span class="ip-ico" aria-hidden="true">${ICON_COMPARE}</span>
      <div class="ip-titles">
        <div class="ip-kicker">${esc(t("cmpKicker"))}</div>
        <h3 class="ip-title" id="compareTitle">${esc(t("cmpTitle"))}</h3>
        <p class="ip-hint">${esc(t("cmpHint"))}</p>
      </div>
    </div>
    <div class="compare-chips" role="group" aria-label="${esc(t("cmpTitle"))}">${chips}</div>
    <div class="compare-scroll">
      <table class="compare-table">
        <thead><tr><th class="cmp-metric" scope="col">${esc(t("cmpMetric"))}</th>${headCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    <p class="compare-foot">${esc(t("cmpFoot"))}</p>`;
}

function renderTimelinePanel(box, recs) {
  if (!box) return;
  const pick = recs.some((r) => r.crop === state.timelinePick) ? state.timelinePick : recs[0].crop;
  state.timelinePick = pick;
  const r = recs.find((x) => x.crop === pick) || recs[0];
  const n = Math.max(1, Math.round(Number(r.duration_days) || 1));
  const need = Math.max(0, Number(r.water_need_mm) || 0);
  const rain = Math.max(0, Number(r.seasonal_rainfall_mm) || 0);
  const snapAdv = (state.last && state.last.advanced) || state.advanced || {};
  const planned = Math.max(0, Number(snapAdv.irrigation_mm) || 0);
  const coverage = Math.min(1, Math.max(0, Number(r.water_coverage) || 0));
  const gap = Math.max(0, Number(r.irrigation_gap_mm) || Math.max(0, need - rain - planned));
  const supply = rain + planned;

  // Typical shares of the growing cycle: land prep & sowing → vegetative →
  // flowering → maturity & harvest. Clearly labelled as indicative.
  const defs = [
    { cls: "prep", name: t("tlStagePrep"), share: 0.1 },
    { cls: "veg", name: t("tlStageVeg"), share: 0.4 },
    { cls: "flower", name: t("tlStageFlower"), share: 0.3 },
    { cls: "ripe", name: t("tlStageRipe"), share: 0.2 },
  ];
  let acc = 0;
  let prevEnd = 0;
  const stages = defs.map((d, i) => {
    acc += d.share;
    const end = i === defs.length - 1 ? n : Math.min(n, Math.max(prevEnd + 1, Math.round(acc * n)));
    const startDay = prevEnd + 1;
    const days = Math.max(1, end - prevEnd);
    prevEnd = end;
    return { ...d, startDay, endDay: Math.max(startDay, end), days };
  });

  const options = recs.map((x, i) =>
    `<option value="${esc(x.crop)}" ${x.crop === pick ? "selected" : ""}>#${i + 1} · ${esc(cropLabel(x.crop))}</option>`
  ).join("");

  const segments = stages.map((st) =>
    `<span class="tl-seg ${st.cls}" style="width:${((st.days / n) * 100).toFixed(2)}%">${Math.round(st.share * 100)}%</span>`
  ).join("");

  const stageRows = stages.map((st) => `
    <div class="tl-stage">
      <span class="tl-dot ${st.cls}" aria-hidden="true"></span>
      <span class="tl-stage-name">${esc(st.name)}</span>
      <span class="tl-stage-days">${esc(t("tlDayRange", { a: st.startDay, b: st.endDay }))}</span>
      <span class="tl-stage-water" title="${esc(t("tlStageWaterTitle"))}">${esc(fmtDepth(st.share * need))}</span>
    </div>`).join("");

  // Budget bar: rain + planned irrigation + remaining gap, scaled to the larger
  // of crop need and total supply so a surplus fills the bar.
  const denom = Math.max(need, supply, 1);
  const rainW = (rain / denom) * 100;
  const irrW = (planned / denom) * 100;
  const gapW = (gap / denom) * 100;

  let planCls = "ok";
  let planText = t("tlPlanOk");
  if (gap > 0.5) {
    planCls = "gap";
    planText = t("tlPlanGap", { gap: fmtDepth(gap) });
  } else if (supply > need * 1.12) {
    planCls = "surplus";
    planText = t("tlPlanSurplus");
  }

  box.innerHTML = `
    <div class="ip-head">
      <span class="ip-ico" aria-hidden="true">${ICON_TIMELINE}</span>
      <div class="ip-titles">
        <div class="ip-kicker">${esc(t("tlKicker"))}</div>
        <h3 class="ip-title" id="timelineTitle">${esc(t("tlTitle"))}</h3>
        <p class="ip-hint">${esc(t("tlHint"))}</p>
      </div>
    </div>
    <div class="tl-pick-row">
      <label class="tl-pick-label" for="tlCropSelect">${esc(t("tlPick"))}</label>
      <span class="tl-select-wrap">
        <select id="tlCropSelect" class="tl-select">${options}</select>
      </span>
    </div>
    <div class="tl-meta">
      <span class="tl-meta-chip">${esc(t("tlSowMeta"))}</span>
      <span class="tl-meta-chip">${esc(t("tlHarvestMeta", { n }))}</span>
      <span class="tl-meta-chip">${esc(t("tlNeedMeta", { v: fmtDepth(need) }))}</span>
    </div>
    <div class="tl-track" role="img" aria-label="${esc(t("tlTrackAria", { crop: cropLabel(r.crop), n }))}">${segments}</div>
    <div class="tl-axis"><span>${esc(t("tlAxisSow"))}</span><span>${esc(t("tlAxisHarvest", { n }))}</span></div>
    <div class="tl-stages">${stageRows}</div>
    <div class="tl-water">
      <div class="tl-water-head">
        <span class="tl-water-title">${esc(t("tlWaterTitle"))}</span>
        <span class="tl-coverage ${coverage >= 0.99 ? "" : "warn"}">${esc(t("tlCoverage", { v: pct(coverage) }))}</span>
      </div>
      <div class="tl-budget" role="img" aria-label="${esc(t("tlWaterTitle"))}">
        ${rainW > 0 ? `<i class="rain" style="width:${rainW.toFixed(2)}%"></i>` : ""}
        ${irrW > 0 ? `<i class="irr" style="width:${irrW.toFixed(2)}%"></i>` : ""}
        ${gapW > 0 ? `<i class="gap" style="width:${gapW.toFixed(2)}%"></i>` : ""}
      </div>
      <div class="tl-legend">
        <span><i class="rain"></i>${esc(t("tlLegendRain"))} <b>${esc(fmtDepth(rain))}</b></span>
        <span><i class="irr"></i>${esc(t("tlLegendIrr"))} <b>${esc(fmtDepth(planned))}</b></span>
        <span><i class="gap"></i>${esc(t("tlLegendGap"))} <b>${esc(fmtDepth(gap))}</b></span>
      </div>
      <p class="tl-plan ${planCls}">${esc(planText)}</p>
    </div>
    <p class="tl-note">${esc(t("tlNote"))}</p>`;
}

function renderInsights(recs) {
  const cmp = $("comparePanel");
  const tl = $("timelinePanel");
  if (!cmp || !tl) return;
  if (!recs || !recs.length) {
    cmp.innerHTML = "";
    tl.innerHTML = "";
    return;
  }
  renderComparePanel(cmp, recs);
  renderTimelinePanel(tl, recs);
}

/* Delegated clicks/changes for the insight deck, wired once at boot. */
function wireInsights() {
  const deck = $("insightDeck");
  if (!deck) return;
  const refresh = () => renderInsights(state.last && state.last.recommendations);
  deck.addEventListener("click", (event) => {
    const chip = event.target.closest ? event.target.closest("[data-cmp-pick]") : null;
    if (!chip) return;
    if (!acceptUserInput(event)) return;
    const crop = chip.dataset.cmpPick || "";
    if (toggleComparePick(crop)) {
      SFX.click();
      refresh();
      const again = deck.querySelector(`[data-cmp-pick="${CSS.escape ? CSS.escape(crop) : crop}"]`);
      if (again) again.focus({ preventScroll: true });
    } else {
      // Already at the two-crop minimum: nothing to remove.
      SFX.tick(0.3);
    }
  });
  deck.addEventListener("change", (event) => {
    const sel = event.target.closest ? event.target.closest("#tlCropSelect") : null;
    if (!sel) return;
    if (!acceptUserInput(event)) return;
    state.timelinePick = sel.value || "";
    SFX.select();
    refresh();
    const again = deck.querySelector("#tlCropSelect");
    if (again) again.focus({ preventScroll: true });
  });
}

/* ================================================================== */
/* Round 12: live farm Economics + 3-season Crop Rotation planner      */
/* ================================================================== */
const ROT_BENEFIT_KEYS = {
  nitrogen_fixation: "rotBenefitNitrogen",
  pest_cycle_break: "rotBenefitPest",
  deep_root_moisture: "rotBenefitDeepRoots",
  organic_matter: "rotBenefitOrganic",
  residue_biomass: "rotBenefitResidue",
};
const ROT_NOTE_KEYS = {
  low_n: "rotNoteLowN",
  low_p: "rotNoteLowP",
  low_k: "rotNoteLowK",
  amendment_lime: "rotNoteLime",
  amendment_gypsum: "rotNoteGypsum",
  low_rain: "rotNoteLowRain",
  high_rain: "rotNoteHighRain",
};
const ROT_SEASON_KEYS = { kharif: "seasonKharif", rabi: "seasonRabi", zaid: "seasonZaid" };
const ROT_MONTH_KEYS = { kharif: "rotMonthsKharif", rabi: "rotMonthsRabi", zaid: "rotMonthsZaid" };
const ROT_WATER_KEYS = { low: "rotWaterLow", medium: "rotWaterMedium", high: "rotWaterHigh" };
const ROT_STATUS_KEYS = {
  low: "statusLow", medium: "statusMedium", high: "statusHigh",
  acidic: "statusAcidic", alkaline: "statusAlkaline", neutral: "statusNeutral",
};

const ICON_ECON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <circle cx="12" cy="12" r="9" />
  <path d="M12 7v10" />
  <path d="M15 9.2c-.6-.9-1.7-1.4-3-1.4-1.7 0-3 .9-3 2.2 0 1.4 1.2 1.9 3 2.3 1.8.4 3 .9 3 2.3 0 1.3-1.3 2.2-3 2.2-1.3 0-2.4-.5-3-1.4" />
</svg>`;

const ICON_ROT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
  <path d="M4 4v4h4" />
  <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
  <path d="M20 20v-4h-4" />
</svg>`;

let econTimer = null;
let rotTimer = null;
let econInFlight = false;
let rotInFlight = false;
let econQueued = false;
let rotQueued = false;

function econPendingNow() {
  return econInFlight || econQueued || econTimer !== null;
}
function rotPendingNow() {
  return rotInFlight || rotQueued || rotTimer !== null;
}

function topCropForEconomics() {
  const recs = state.last && state.last.recommendations;
  return recs && recs.length ? recs[0].crop : null;
}

function economicsIncludeAnimal() {
  return animalSignedIn() && Boolean(state.animalLast && state.animalLast.data);
}

/* Everything the Economics card needs: soil + crop + area/plot/currency +
   the signed-in livestock plan (when one has been run). */
function economicsPayload() {
  const req = {
    N: state.soil.N,
    P: state.soil.P,
    K: state.soil.K,
    temperature: state.soil.temperature,
    humidity: state.soil.humidity,
    ph: state.soil.ph,
    rainfall: state.soil.rainfall,
    irrigation_mm: Number(state.advanced.irrigation_mm) || 0,
    previous_crop: state.advanced.previous_crop || null,
    market_pressure: Number(state.advanced.market_pressure) || 0,
    crop: topCropForEconomics(),
    area_unit: currentArea,
    plot_size: clampPlotSize(state.plotSize),
    money_format: currentMoney,
    include_animal: economicsIncludeAnimal(),
  };
  if (req.include_animal) req.animal = animalPayload();
  return req;
}

/* Rotation only depends on the previous crop, soil and planned irrigation. */
function rotationPayload() {
  return {
    previous_crop: state.advanced.previous_crop || null,
    N: state.soil.N,
    P: state.soil.P,
    K: state.soil.K,
    ph: state.soil.ph,
    rainfall: state.soil.rainfall,
    irrigation_mm: Number(state.advanced.irrigation_mm) || 0,
  };
}

function setDeckBusy(id, busy) {
  const box = $(id);
  if (!box) return;
  box.classList.toggle("updating", Boolean(busy));
  box.setAttribute("aria-busy", String(Boolean(busy)));
}

function scheduleEconomics({ delay = 200 } = {}) {
  if (!$("economicsPanel")) return;
  clearTimeout(econTimer);
  setDeckBusy("economicsPanel", true);
  econTimer = setTimeout(() => {
    econTimer = null;
    refreshEconomics();
  }, delay);
}

function scheduleRotation({ delay = 200 } = {}) {
  if (!$("rotationPanel")) return;
  clearTimeout(rotTimer);
  setDeckBusy("rotationPanel", true);
  rotTimer = setTimeout(() => {
    rotTimer = null;
    refreshRotation();
  }, delay);
}

/* One request in flight at a time; changes made meanwhile set the queued flag
   and re-run as soon as the answer lands. A response is only applied when its
   key still matches the current controls, so stale figures never stick. */
async function refreshEconomics() {
  if (!$("economicsPanel")) return false;
  if (econInFlight) {
    econQueued = true;
    return false;
  }
  const req = economicsPayload();
  const key = JSON.stringify(req);
  if (state.econLast && state.econLast.key === key && !state.econError) {
    renderEconomicsPanel();
    return false;
  }
  econInFlight = true;
  econQueued = false;
  const seq = ++state.econSeq;
  state.econBusy = true;
  renderEconomicsPanel();
  const res = await apiRequest("/api/economics/summary", { method: "POST", body: req });
  if (seq !== state.econSeq) {
    econInFlight = false;
    state.econBusy = false;
    if (econQueued) {
      econQueued = false;
      refreshEconomics();
    }
    return false;
  }
  econInFlight = false;
  state.econBusy = false;
  const curKey = JSON.stringify(economicsPayload());
  let applied = false;
  if (key === curKey) {
    if (res.ok && res.data) {
      state.econLast = { data: res.data, req, key };
      state.econError = "";
      applied = true;
    } else {
      const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
      state.econError = detail || (res.timeout ? t("errTimeout") : res.network ? t("authErrNetwork") : t("errorGeneric"));
    }
  } else {
    econQueued = true;
  }
  renderEconomicsPanel();
  if (econQueued) {
    econQueued = false;
    refreshEconomics();
  }
  return applied;
}

async function refreshRotation() {
  if (!$("rotationPanel")) return false;
  if (rotInFlight) {
    rotQueued = true;
    return false;
  }
  const req = rotationPayload();
  const key = JSON.stringify(req);
  if (state.rotLast && state.rotLast.key === key && !state.rotError) {
    renderRotationPanel();
    return false;
  }
  rotInFlight = true;
  rotQueued = false;
  const seq = ++state.rotSeq;
  state.rotBusy = true;
  renderRotationPanel();
  const res = await apiRequest("/api/rotation/plan", { method: "POST", body: req });
  if (seq !== state.rotSeq) {
    rotInFlight = false;
    state.rotBusy = false;
    if (rotQueued) {
      rotQueued = false;
      refreshRotation();
    }
    return false;
  }
  rotInFlight = false;
  state.rotBusy = false;
  const curKey = JSON.stringify(rotationPayload());
  let applied = false;
  if (key === curKey) {
    if (res.ok && res.data) {
      const prevKey = state.rotLast ? state.rotLast.key : null;
      state.rotLast = { data: res.data, req, key };
      state.rotError = "";
      // An "Applied" highlight only belongs to the plan it was applied from —
      // unless this refresh was triggered by Click to Apply itself, in which
      // case the highlight carries over to the freshly computed plan.
      if (prevKey && prevKey !== key && !state.rotationAppliedFresh) state.rotationApplied = null;
      state.rotationAppliedFresh = false;
      applied = true;
    } else {
      const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
      state.rotError = detail || (res.timeout ? t("errTimeout") : res.network ? t("authErrNetwork") : t("errorGeneric"));
    }
  } else {
    rotQueued = true;
  }
  renderRotationPanel();
  if (rotQueued) {
    rotQueued = false;
    refreshRotation();
  }
  return applied;
}

/* ---- Economics card rendering --------------------------------------- */
function moneyFromFormatted(data, key, raw) {
  const f = data && data.formatted ? data.formatted : {};
  if (f[key] !== undefined && f[key] !== null) return String(f[key]);
  return formatMoney(Number(raw) || 0);
}

function renderEconomicsPanel() {
  const box = $("economicsPanel");
  if (!box) return;
  const snap = state.econLast;
  const data = snap && snap.data;
  const inFlight = econPendingNow() || state.econBusy;
  const stale = Boolean(data) && !state.econError && snap.key !== JSON.stringify(economicsPayload());
  const busy = inFlight || stale;
  box.classList.toggle("updating", busy);
  box.setAttribute("aria-busy", String(busy));

  const head = `
    <div class="ip-head">
      <span class="ip-ico" aria-hidden="true">${ICON_ECON}</span>
      <div class="ip-titles">
        <div class="ip-kicker">${esc(t("econPanelKicker"))}</div>
        <h3 class="ip-title" id="economicsTitle">${esc(t("econPanelTitle"))}</h3>
        <p class="ip-hint">${esc(t("econPanelHint"))}</p>
      </div>
      <span class="econ-live${busy ? " busy" : ""}" aria-hidden="true"><i></i>${esc(busy ? t("econCalc") : t("econLive"))}</span>
    </div>`;

  if (!data) {
    box.innerHTML = head + `<p class="ip-empty">${esc(state.econError || t("econLoading"))}</p>`;
    return;
  }

  const ce = data.crop_economics || {};
  const f = data.formatted || {};
  const total = ce.total || {};
  const costs = ce.cost_split || {};
  const comb = data.combined || {};
  const syn = data.synergy || {};
  const hasAnimal = Boolean(comb.has_animal && data.animal);
  const moneyOf = (key, raw) => moneyFromFormatted(data, key, raw);
  const unitLabel = plotUnitLabel();
  const plotNum = Number(data.area && data.area.plot_size);
  const areaLabel = `${num(Number.isFinite(plotNum) && plotNum > 0 ? plotNum : clampPlotSize(state.plotSize), 2)} ${unitLabel}`;
  const moneyLabel = t(data.money_format === "full" ? "moneyFull" : "moneyLakh");
  const cropName = cropLabel(data.crop);

  const rev = Number(total.gross_revenue) || 0;
  const cost = Number(total.input_cost) || 0;
  const net = Number(total.net_profit) || 0;
  const maxBar = Math.max(Math.abs(rev), Math.abs(cost), Math.abs(net), 1);
  const barW = (v) => `${Math.max(0, Math.min(100, (Math.abs(v) / maxBar) * 100)).toFixed(1)}%`;
  const barRows = [
    { metric: "gross_revenue", cls: "rev", labelKey: "econRevenue", val: rev, txt: moneyOf("gross_revenue", rev), sub: "" },
    { metric: "input_cost", cls: "cost", labelKey: "econInputCost", val: cost, txt: moneyOf("input_cost", cost), sub: "" },
    {
      metric: "net_profit", cls: net < 0 ? "profit neg" : "profit", labelKey: "econNet", val: net,
      txt: moneyOf("net_profit", net),
      sub: t("econPerHaNet", { v: moneyOf("per_ha_net_profit", ce.per_hectare && ce.per_hectare.net_profit) }),
    },
  ].map((b) => `
    <div class="econ-bar-row ${b.cls}" data-econ-metric="${b.metric}">
      <span class="econ-bar-label">${esc(t(b.labelKey))}</span>
      <span class="econ-bar-track"><i style="width:${barW(b.val)}"></i></span>
      <span class="econ-bar-val"><b>${esc(b.txt)}</b>${b.sub ? `<small>${esc(b.sub)}</small>` : ""}</span>
    </div>`).join("");

  const roiTxt = f.roi_pct !== undefined && f.roi_pct !== null ? String(f.roi_pct) : `${num(Number(ce.roi_pct) || 0, 1)}%`;
  const tiles = `
    <div class="econ-tiles">
      <div class="econ-tile roi" data-econ-metric="roi_pct">
        <span class="econ-tile-label">${esc(t("econRoi"))}</span>
        <strong>${esc(roiTxt)}</strong>
        <small>${esc(t("econRoiSub"))}</small>
      </div>
      <div class="econ-tile" data-econ-metric="break_even">
        <span class="econ-tile-label">${esc(t("econBreakEven"))}</span>
        <strong>${esc(String(f.break_even_yield || "—"))}</strong>
        <small>${esc(t("econTotal", { v: String(f.break_even_yield_total || "—") }))}</small>
      </div>
      <div class="econ-tile" data-econ-metric="expected_yield">
        <span class="econ-tile-label">${esc(t("econExpectedYield"))}</span>
        <strong>${esc(String(f.expected_yield || "—"))}</strong>
        <small>${esc(t("econTotal", { v: String(f.expected_yield_total || "—") }))}</small>
      </div>
    </div>`;

  const splitRows = [
    ["seeds", "econSeeds", "#f59e0b"],
    ["fertilizer", "econFertilizer", "#22c55e"],
    ["irrigation", "econIrrigation", "#38bdf8"],
    ["labour", "econLabour", "#a78bfa"],
  ].map(([key, labelKey, color]) => {
    const item = costs[key] || {};
    const share = Number(item.share);
    const sharePct = Number.isFinite(share) && share > 0
      ? Math.max(0, Math.min(100, share * 100))
      : Math.max(0, Math.min(100, Number(item.pct) || 0));
    const pctTxt = num(Number(item.pct) || sharePct, 0);
    return `<div class="econ-split-row" data-econ-split="${key}">
      <div class="econ-split-top">
        <span class="econ-split-name"><i style="background:${color}"></i>${esc(t(labelKey))}</span>
        <span class="econ-split-val"><b>${esc(moneyOf(key, item.total))}</b><small>${esc(pctTxt)}%</small></span>
      </div>
      <span class="econ-split-track"><i style="width:${sharePct.toFixed(1)}%;background:${color}"></i></span>
    </div>`;
  }).join("");

  const plRow = (labelKey, value, { cls = "", metric = "", sub = "" } = {}) => `
    <div class="econ-pl-row${cls ? ` ${cls}` : ""}"${metric ? ` data-econ-metric="${metric}"` : ""}>
      <span class="econ-pl-label">${esc(t(labelKey))}${sub ? `<small>${esc(sub)}</small>` : ""}</span>
      <b class="econ-pl-val">${esc(value)}</b>
    </div>`;

  let animalBlock = "";
  if (hasAnimal) {
    const animal = data.animal || {};
    const residue = syn.residue || {};
    const manure = syn.manure || {};
    const npk = manure.npk_kg || {};
    animalBlock = [
      plRow("econAnimalNet", moneyOf("animal_net_profit", comb.animal_net_profit), {
        metric: "animal_net_profit",
        sub: t("animalPerMonth", { v: moneyOf("animal_monthly_profit", animal.monthly_net_profit) }),
      }),
      plRow("econSynergyTotal", moneyOf("synergy_total", comb.synergy_savings), { cls: "syn", metric: "synergy_savings" }),
      `<div class="econ-synergy-grid">
        <div class="econ-synergy-card" data-econ-synergy="residue">
          <span class="econ-syn-label">${esc(t("econResidueSaving"))}</span>
          <b>${esc(moneyOf("residue_feed_saving", syn.residue_feed_saving))}</b>
          <small>${esc(t("econResidueDetail", { v: num(Number(residue.usable_tonnes) || 0, 2) }))}</small>
        </div>
        <div class="econ-synergy-card" data-econ-synergy="manure">
          <span class="econ-syn-label">${esc(t("econManureSaving"))}</span>
          <b>${esc(moneyOf("manure_fertilizer_saving", syn.manure_fertilizer_saving))}</b>
          <small>${esc(t("econManureDetail", { n: num(Number(npk.N) || 0, 1), p: num(Number(npk.P) || 0, 1), k: num(Number(npk.K) || 0, 1) }))}</small>
        </div>
      </div>`,
    ].join("");
  } else {
    animalBlock = `<p class="econ-hint-line">${esc(t("econAddAnimal"))}</p>`;
  }

  const combined = `
    <div class="econ-combined" data-econ-combined>
      <div class="econ-sub-head">
        <span>${esc(t("econCombinedTitle"))}</span>
        <span class="econ-pill${hasAnimal ? " on" : ""}">${esc(hasAnimal ? t("animalChipType") + ": " + animalTypeLabel(data.animal.type) : t("econCropOnly"))}</span>
      </div>
      ${plRow("econCropNet", moneyOf("crop_net_profit", comb.crop_net_profit), { metric: "crop_net_profit" })}
      ${animalBlock}
      ${plRow("econFarmNet", moneyOf("combined_net_profit", comb.total_net_profit), { cls: (Number(comb.total_net_profit) || 0) < 0 ? "total neg" : "total", metric: "combined_net_profit" })}
      ${plRow("econFarmRoi", String(f.combined_roi_pct !== undefined ? f.combined_roi_pct : `${num(Number(comb.roi_pct) || 0, 1)}%`), { cls: "roi", metric: "combined_roi_pct" })}
    </div>`;

  const errNote = state.econError
    ? `<p class="econ-hint-line econ-error" role="alert">${esc(state.econError)}</p>`
    : "";
  box.innerHTML = `
    ${head}
    ${errNote}
    <div class="econ-scope">
      <span class="econ-chip">${esc(t("econScope", { crop: cropName, area: areaLabel }))}</span>
      <span class="econ-chip money">${esc(moneyLabel)}</span>
    </div>
    <div class="econ-bars" role="group" aria-label="${esc(t("econBarsAria"))}">${barRows}</div>
    ${tiles}
    <div class="econ-split" data-econ-split-wrap>
      <div class="econ-sub-head"><span>${esc(t("econSplitTitle"))}</span></div>
      ${splitRows}
    </div>
    ${combined}`;
}

/* ---- Rotation card rendering ---------------------------------------- */
function rotSeasonName(s) {
  return trOr(ROT_SEASON_KEYS[s.season] || "", s.season_label || s.season || "");
}
function rotMonths(s) {
  return trOr(ROT_MONTH_KEYS[s.season] || "", s.months || "");
}
function rotBenefitLabel(b) {
  const key = ROT_BENEFIT_KEYS[b.key];
  return key ? trOr(key, b.label || b.key) : (b.label || b.key);
}
function rotWaterLabel(load, fallback) {
  const key = ROT_WATER_KEYS[load];
  return key ? trOr(key, fallback || load || "") : (fallback || load || "");
}
function rotStatusLabel(status) {
  const key = ROT_STATUS_KEYS[status];
  return key ? trOr(key, status) : status;
}
function rotationPrevLabel(data) {
  if (!data || !data.previous_crop) return t("rotNoPrevious");
  if (data.previous_known) return cropLabel(data.previous_crop);
  return data.previous_label || cropLabel(data.previous_crop);
}

function renderRotationPanel() {
  const box = $("rotationPanel");
  if (!box) return;
  const snap = state.rotLast;
  const data = snap && snap.data;
  const inFlight = rotPendingNow() || state.rotBusy;
  const stale = Boolean(data) && !state.rotError && snap.key !== JSON.stringify(rotationPayload());
  const busy = inFlight || stale;
  box.classList.toggle("updating", busy);
  box.setAttribute("aria-busy", String(busy));

  const head = `
    <div class="ip-head">
      <span class="ip-ico" aria-hidden="true">${ICON_ROT}</span>
      <div class="ip-titles">
        <div class="ip-kicker">${esc(t("rotPanelKicker"))}</div>
        <h3 class="ip-title" id="rotationTitle">${esc(t("rotPanelTitle"))}</h3>
        <p class="ip-hint">${esc(t("rotPanelHint"))}</p>
      </div>
      <span class="econ-live${busy ? " busy" : ""}" aria-hidden="true"><i></i>${esc(busy ? t("econCalc") : t("econLive"))}</span>
    </div>`;

  if (!data) {
    box.innerHTML = head + `<p class="ip-empty">${esc(state.rotError || t("rotLoading"))}</p>`;
    return;
  }

  const seasons = Array.isArray(data.seasons) ? data.seasons.slice(0, 3) : [];
  const sum = data.summary || {};
  const ctx = data.context || {};
  const prevLabel = rotationPrevLabel(data);
  const names = seasons.map((s) => cropLabel(s.crop));
  const headline = data.previous_crop
    ? t("rotHeadline", { prev: prevLabel, a: names[0] || "", b: names[1] || "", c: names[2] || "" })
    : t("rotHeadlineNone", { a: names[0] || "", b: names[1] || "", c: names[2] || "" });

  const cards = seasons.map((s, i) => {
    const name = cropLabel(s.crop);
    const seasonName = rotSeasonName(s);
    const sprite = window.CropSprites && CropSprites.spriteFor ? CropSprites.spriteFor(s.crop) : "";
    const flags = (s.soil_benefits || [])
      .map((b) => `<span class="rot-flag">${esc(rotBenefitLabel(b))}</span>`).join("");
    const waterKey = ROT_WATER_KEYS[s.water_load] ? s.water_load : "medium";
    const applied = state.rotationApplied === i;
    const save = Math.round(Number(s.input_saving_pct) || 0);
    return `<article class="rot-season${s.recommended_next ? " is-next" : ""}${applied ? " applied" : ""}" data-rot-season="${esc(s.season || i)}" data-rot-crop="${esc(s.crop || "")}">
      <header class="rot-season-head">
        <span class="rot-step" aria-hidden="true">${i + 1}</span>
        <span class="rot-season-name">${esc(seasonName)}</span>
        <span class="rot-season-months">${esc(rotMonths(s))}</span>
      </header>
      <div class="rot-crop">
        <span class="rot-sprite" aria-hidden="true">${sprite ? `<img src="${esc(sprite)}" alt="" width="40" height="40" loading="lazy" decoding="async" />` : ICON_LEAF}</span>
        <span class="rot-crop-text">
          <b class="rot-crop-name">${esc(name)}</b>
          <small class="rot-crop-cat">${esc(catLabel(s.category || "", s.category || ""))}${s.is_legume ? ` · ${esc(t("rotLegumeTag"))}` : ""}</small>
        </span>
      </div>
      ${s.recommended_next ? `<span class="rot-next-badge">${esc(t("rotRecommendedNext"))}</span>` : ""}
      <div class="rot-flags">${flags}</div>
      <div class="rot-meta">
        <span class="rot-chip save">${esc(t("rotInputSaving", { v: save }))}</span>
        <span class="rot-chip water ${esc(waterKey)}">${esc(t("rotWaterLoad", { v: rotWaterLabel(s.water_load, s.water_load_label) }))}</span>
      </div>
      <p class="rot-why">${esc(t("rotWhy", { prev: prevLabel, crop: name, save }))}</p>
      <button type="button" class="rot-apply${applied ? " done" : ""}" data-rot-apply="${i}"
              aria-label="${esc(t("rotApplyAria", { crop: name, season: seasonName }))}">${esc(applied ? t("rotApplied") : t("rotApply"))}</button>
    </article>`;
  });
  const arrow = `<span class="rot-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg></span>`;

  const summary = `
    <div class="rot-summary">
      <p class="rot-headline" data-rot-headline>${esc(headline)}</p>
      <div class="rot-sum-chips">
        <span class="rot-chip">${esc(t("rotLegumeCount", { n: Number(sum.legume_count) || 0 }))}</span>
        <span class="rot-chip">${esc(t("rotAvgSaving", { v: num(Number(sum.average_input_saving_pct) || 0, 1) }))}</span>
        <span class="rot-chip water ${esc(ROT_WATER_KEYS[sum.water_load] ? sum.water_load : "medium")}">${esc(t("rotWaterLoad", { v: rotWaterLabel(sum.water_load, sum.water_load) }))}</span>
      </div>
    </div>`;

  const ctxChip = (labelKey, status) => (status
    ? `<span class="rot-ctx-chip"><span>${esc(t(labelKey))}</span><b class="st-${esc(status)}">${esc(rotStatusLabel(status))}</b></span>`
    : "");
  const ctxChips = [
    ctxChip("fN", ctx.N_status), ctxChip("fP", ctx.P_status), ctxChip("fK", ctx.K_status),
    ctxChip("fPh", ctx.ph_status), ctxChip("fRain", ctx.rainfall_status),
  ].join("");
  const notes = (ctx.notes || []).map((n) => {
    const key = ROT_NOTE_KEYS[n.key];
    return `<li>${esc(key ? trOr(key, n.text || "") : (n.text || ""))}</li>`;
  }).join("");
  const fallbackNote = data.previous_crop && !data.previous_known
    ? `<p class="rot-fallback-note">${esc(t("rotUnlistedPrev"))}</p>`
    : "";
  const context = `<div class="rot-context">
      <div class="rot-ctx-chips">${ctxChips}</div>
      ${notes ? `<ul class="rot-notes">${notes}</ul>` : ""}
      ${fallbackNote}
    </div>`;

  const errNote = state.rotError
    ? `<p class="econ-hint-line econ-error" role="alert">${esc(state.rotError)}</p>`
    : "";
  box.innerHTML = `
    ${head}
    ${errNote}
    ${summary}
    <div class="rot-timeline" role="list" aria-label="${esc(t("rotPanelTitle"))}">${cards.join(arrow)}</div>
    ${context}`;
}

/* Apply one season's soil targets, previous crop and irrigation, then refresh
   the ranking, the rotation plan and the economics summary immediately. */
function applyRotationSeason(index) {
  const snap = state.rotLast;
  const data = snap && snap.data;
  const season = data && Array.isArray(data.seasons) ? data.seasons[index] : null;
  const target = season && season.apply;
  if (!target) return false;
  const ranges = {};
  FIELDS.forEach((f) => { ranges[f.key] = f; });
  ["N", "P", "K", "ph", "rainfall"].forEach((key) => {
    const v = Number(target[key]);
    if (!Number.isFinite(v)) return;
    const f = ranges[key];
    state.soil[key] = f ? Math.min(f.max, Math.max(f.min, v)) : v;
  });
  state.advanced.previous_crop = target.previous_crop || "";
  const irr = Number(target.irrigation_mm);
  state.advanced.irrigation_mm = Number.isFinite(irr) ? Math.min(600, Math.max(0, irr)) : 0;
  state.rotationApplied = index;
  state.rotationAppliedFresh = true;
  markCustomPreset();
  syncControls();
  syncAdvanced();
  if (window.SFX) SFX.select();
  showTourToast(t("rotAppliedToast", { crop: cropLabel(season.crop) }));
  recommend();
  scheduleRotation({ delay: 0 });
  scheduleEconomics({ delay: 0 });
  return true;
}

function wireFarmDeck() {
  const deck = $("farmDeck");
  if (!deck) return;
  deck.addEventListener("click", (event) => {
    const btn = event.target.closest ? event.target.closest("[data-rot-apply]") : null;
    if (!btn) return;
    if (!acceptUserInput(event)) return;
    const idx = Number(btn.dataset.rotApply);
    if (!Number.isInteger(idx)) return;
    applyRotationSeason(idx);
  });
}

/* ------------------------------------------------------------------ */
/* Footer metrics                                                      */
/* ------------------------------------------------------------------ */
function renderMetrics(m) {
  if (!m) return;
  const h = m.holdout || {};
  $("metrics").innerHTML = [
    [t("mModel"), esc(m.best_model || "—")],
    [t("mAcc"), h.accuracy !== undefined ? pct(h.accuracy) : "—"],
    [t("mF1"), h.macro_f1 !== undefined ? h.macro_f1.toFixed(4) : "—"],
    [t("mTop3"), h.top3_accuracy !== undefined ? pct(h.top3_accuracy) : "—"],
    [t("mCrops"), m.dataset?.crops ?? "—"],
    [t("mRows"), m.dataset?.rows?.toLocaleString?.("en-IN") ?? "—"],
  ].map(([k, v]) => `<span class="m">${esc(k)} <b>${v}</b></span>`).join("");
}

async function loadMetrics() {
  try {
    const res = await apiRequest("/api/metrics");
    if (!res.ok || !res.data) return;
    state.metrics = res.data;
    renderMetrics(res.data);
  } catch { /* metrics are decorative */ }
}

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */
function wireAudio() {
  $("runBtn").addEventListener("click", () => SFX.click());

  // Clicking a "1 caution" tag scrolls the card's warning list into view and
  // flashes it so the solution lines are impossible to miss.
  const revealWarnings = (tag) => {
    const card = tag.closest(".card");
    if (!card) return;
    const list = card.querySelector(".warnings");
    if (!list) return;
    list.classList.remove("flash");
    void list.offsetWidth;
    list.classList.add("flash");
    if (list.scrollIntoView) list.scrollIntoView({ block: "nearest", behavior: "smooth" });
    SFX.click();
  };

  // "View Sowing Guide" / "Why this crop?" buttons and caution tags in cards.
  $("recommendations").addEventListener("click", (event) => {
    const warnTag = event.target.closest("[data-warn-jump]");
    if (warnTag) {
      revealWarnings(warnTag);
      return;
    }
    const btn = event.target.closest("[data-toggle]");
    if (!btn) return;
    const panel = document.getElementById(btn.dataset.toggle);
    if (!panel) return;
    const willOpen = panel.hidden;
    panel.hidden = !willOpen;
    btn.classList.toggle("active", willOpen);
    btn.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) SFX.open();
    else SFX.click();
  });

  $("recommendations").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const warnTag = event.target.closest ? event.target.closest("[data-warn-jump]") : null;
    if (!warnTag) return;
    event.preventDefault();
    revealWarnings(warnTag);
  });

  // Sound and music toggles live in the ☰ menu, not in the banner or Settings.
  syncSfxToggle();
}

/* ------------------------------------------------------------------ */
/* Background video                                                    */
/* ------------------------------------------------------------------ */
function videoPrefOn() {
  try {
    return localStorage.getItem(STORE_KEYS.video) !== "off";
  } catch {
    return true;
  }
}

function setVideoPref(on) {
  try {
    localStorage.setItem(STORE_KEYS.video, on ? "on" : "off");
  } catch {
    /* storage unavailable */
  }
}

function wireBackground() {
  const video = $("bgVideo");
  if (!video) return;

  // The clip has no audio stream; keep the property forced mute regardless.
  video.muted = true;

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sync = () => {
    const playable = videoPrefOn() && !reduce.matches;
    document.body.classList.toggle("video-off", !videoPrefOn());
    if (!playable) {
      video.pause();
      return;
    }
    video.play().catch(() => {});
  };

  sync();
  if (reduce.addEventListener) reduce.addEventListener("change", sync);
  else if (reduce.addListener) reduce.addListener(sync);
  window.addEventListener("cropwise:videopref", sync);
}

/* ------------------------------------------------------------------ */
/* App menu (profile, prefs, report, settings, help, about)            */
/* ------------------------------------------------------------------ */
const SUPPORT_EMAIL = "support@terraherd.app";
const SUPPORT_PHONE = "+91 98765 43210";

const STORE_KEYS = {
  account: "cropwise-account",
  // Round 13: no `token` key — the legacy "cropwise-token" JWT is purged on
  // load and sessions live in HttpOnly cookies instead.
  rating: "cropwise-rating",
  messages: "cropwise-messages",
  video: "cropwise-video",
  lang: LANG_KEY,
  units: UNITS_KEY,
  area: AREA_KEY,
  money: MONEY_KEY,
  sfxVolume: "cropwise-sfx-volume",
  musicVolume: "cropwise-music-volume",
};

function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const ICON_ATTRS =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

const ICONS = {
  user: `<svg ${ICON_ATTRS}><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.8-3.6 3.8-5.6 7.5-5.6s6.7 2 7.5 5.6"/></svg>`,
  settings: `<svg ${ICON_ATTRS}><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>`,
  speaker: `<svg ${ICON_ATTRS}><path d="M4 9.5v5h3.5L13 19V5L7.5 9.5H4Z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19.2 6a8.5 8.5 0 0 1 0 12"/></svg>`,
  music: `<svg ${ICON_ATTRS}><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>`,
  help: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.6 2.6 0 1 1 4.1 2.1c-.9.6-1.7 1.2-1.7 2.3"/><circle cx="12" cy="17.2" r=".9" fill="currentColor" stroke="none"/></svg>`,
  info: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor" stroke="none"/></svg>`,
  globe: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 3 2.6 15 0 18M12 3c-2.6 3-2.6 15 0 18"/></svg>`,
  chevron: `<svg ${ICON_ATTRS}><path d="m9 6 6 6-6 6"/></svg>`,
  message: `<svg ${ICON_ATTRS}><path d="M4 5.5h16v11H9.5L4.5 20V5.5Z"/><path d="M8 9.5h8M8 12.8h5"/></svg>`,
  phone: `<svg ${ICON_ATTRS}><path d="M6.6 3.8 9.2 8l-1.7 2c1.1 2.3 2.8 4 5 5l2-1.7 4.2 2.6-.7 2.9c-.2.8-.9 1.3-1.7 1.2C9.6 19.4 4.6 14.4 3.8 7.5c-.1-.8.4-1.5 1.2-1.7l1.6-2Z"/></svg>`,
  star: `<svg ${ICON_ATTRS}><path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.6Z"/></svg>`,
  doc: `<svg ${ICON_ATTRS}><path d="M6.5 3.5h7l4 4V20.5h-11V3.5Z"/><path d="M13.5 3.5v4h4M9 12h6M9 15.5h6"/></svg>`,
  shield: `<svg ${ICON_ATTRS}><path d="M12 3.2 19 6v5.4c0 4.3-2.8 7.6-7 9.4-4.2-1.8-7-5.1-7-9.4V6l7-2.8Z"/><path d="m9 12 2.2 2.2L15.2 10"/></svg>`,
  licences: `<svg ${ICON_ATTRS}><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 12.5h8M8 16h5"/></svg>`,
  units: `<svg ${ICON_ATTRS}><rect x="2.5" y="7" width="19" height="10" rx="2.4"/><path d="M7 7v3.2M11 7v4.6M15 7v3.2M19 7v4.6"/></svg>`,
  area: `<svg ${ICON_ATTRS}><path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2v-13Z"/><path d="M9 4.5v13M15 6.5v13"/></svg>`,
  rupee: `<svg ${ICON_ATTRS}><path d="M7 4.8h10M7 9h10M7 4.8c5 0 7.2 1.8 7.2 4.6S11.8 14 8.4 14l7 5.2"/></svg>`,
  share: `<svg ${ICON_ATTRS}><circle cx="6" cy="12" r="2.4"/><circle cx="17.5" cy="6" r="2.4"/><circle cx="17.5" cy="18" r="2.4"/><path d="m8.2 10.8 7.1-3.6M8.2 13.2l7.1 3.6"/></svg>`,
  download: `<svg ${ICON_ATTRS}><path d="M12 4v11"/><path d="m7.5 11 4.5 4.5L16.5 11"/><path d="M5 19.5h14"/></svg>`,
  copy: `<svg ${ICON_ATTRS}><rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8"/></svg>`,
  refresh: `<svg ${ICON_ATTRS}><path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/><path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15"/><path d="M4.5 19.5V15H9"/></svg>`,
  trash: `<svg ${ICON_ATTRS}><path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="m6.5 7 .9 12.2h9.2L17.5 7"/><path d="M10 10.7v5.6M14 10.7v5.6"/></svg>`,
  logout: `<svg ${ICON_ATTRS}><path d="M10 4.5H6.5v15H10"/><path d="m14.5 8.5 3.5 3.5-3.5 3.5"/><path d="M18 12H9.5"/></svg>`,
  back: `<svg ${ICON_ATTRS}><path d="m14.5 6-6 6 6 6"/></svg>`,
  video: `<svg ${ICON_ATTRS}><rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="m10.2 9.4 4.6 2.6-4.6 2.6V9.4Z"/></svg>`,
  guide: `<svg ${ICON_ATTRS}><path d="M12 6.5C10.3 5.2 8 4.6 4.5 4.8v13c3.5-.2 5.8.4 7.5 1.7 1.7-1.3 4-1.9 7.5-1.7v-13C16 4.6 13.7 5.2 12 6.5Z"/><path d="M12 6.5v13"/></svg>`,
  tutorial: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="9"/><path d="m10 8.3 5.5 3.7-5.5 3.7V8.3Z"/></svg>`,
  sprout: `<svg ${ICON_ATTRS}><path d="M12 20v-8"/><path d="M12 12c0-3.6 2.6-6.2 7.2-6.2 0 4.3-2.9 6.8-7.2 6.8Z"/><path d="M12 16c0-3-2-5-6-5 0 3.6 2.2 5.6 6 5.6Z"/></svg>`,
  paw: `<svg ${ICON_ATTRS}><circle cx="6.8" cy="9.4" r="1.7"/><circle cx="12" cy="6.8" r="1.7"/><circle cx="17.2" cy="9.4" r="1.7"/><path d="M12 11.2c-2.5 0-4.9 2.1-4.9 4.4 0 1.7 1.3 2.8 3.1 2.8.7 0 1.2-.3 1.8-.3s1.1.3 1.8.3c1.8 0 3.1-1.1 3.1-2.8 0-2.3-2.4-4.4-4.9-4.4Z"/></svg>`,
};

/* Multi-colour Google "G" kept only to render legacy local demo profiles that
   were saved in this browser before Google-demo sign-in was removed. */
const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
  <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
  <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
  <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
</svg>`;

/* ☰ menu entries. `group` controls the section heading/divider layout:
   prefs → Sound, Music, Units, Language, Area unit, Money format and
   Animated background; tools → report, settings and reset; more → heading
   "TerraHerd" with the User Guide, Tutorial, Help and About. The profile card
   is rendered separately. */
const MENU = [
  { id: "sound", icon: "speaker", toggle: "sfx", group: "prefs" },
  { id: "music", icon: "music", toggle: "music", group: "prefs" },
  { id: "units", icon: "units", group: "prefs" },
  { id: "language", icon: "globe", group: "prefs" },
  { id: "area", icon: "area", group: "prefs" },
  { id: "money", icon: "rupee", group: "prefs" },
  { id: "background", icon: "video", group: "prefs" },
  { id: "report", icon: "share", group: "tools" },
  { id: "settings", icon: "settings", group: "tools" },
  { id: "reset", icon: "refresh", group: "tools" },
  { id: "guide", icon: "guide", group: "more" },
  { id: "tutorial", icon: "tutorial", group: "more" },
  {
    id: "help",
    icon: "help",
    group: "more",
    children: [
      { id: "message", icon: "message" },
      { id: "call", icon: "phone" },
    ],
  },
  {
    id: "about",
    icon: "info",
    group: "more",
    children: [
      { id: "rate", icon: "star" },
      { id: "terms", icon: "doc" },
      { id: "privacy", icon: "shield" },
      { id: "licences", icon: "licences" },
    ],
  },
];

/* Keep the menu switch, a Settings row and any other sound toggle in
   agreement, whichever one was clicked. */
function syncSfxToggle() {
  const on = window.SFX ? SFX.isEnabled() : true;
  document.querySelectorAll("[data-sfx-toggle]").forEach((el) => {
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });
}

function syncMenuToggles() {
  syncSfxToggle();
  const musicOn = window.Music ? Music.isPlaying() : false;
  document.querySelectorAll("[data-music-toggle]").forEach((el) => {
    el.classList.toggle("on", musicOn);
    el.setAttribute("aria-checked", String(musicOn));
  });
  syncVideoToggle();
  syncVolumes();
  syncUnits();
  syncArea();
  syncMoney();
}

/* Reflect the active unit system in every Metric / Imperial segmented control. */
function syncUnits() {
  const imperial = isImperial();
  document.querySelectorAll("[data-units-set]").forEach((btn) => {
    const on = (btn.dataset.unitsSet === "imperial") === imperial;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

/* Reflect the selected Area unit (ha / acre / bigha) in its pill row. */
function syncArea() {
  document.querySelectorAll("[data-area-set]").forEach((btn) => {
    const on = btn.dataset.areaSet === currentArea;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

/* Reflect the selected Money format (₹ Lakh / ₹ Full) in its pill row. */
function syncMoney() {
  document.querySelectorAll("[data-money-set]").forEach((btn) => {
    const on = btn.dataset.moneySet === currentMoney;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
}

/* Segmented Metric / Imperial switch used in the ☰ menu. */
function unitsSegHtml(label) {
  const imperial = isImperial();
  const opt = (value, text, on) =>
    `<button type="button" class="seg-btn ${on ? "on" : ""}" data-units-set="${value}"
             aria-pressed="${on}">${esc(text)}</button>`;
  return `<div class="seg" role="group" aria-label="${esc(label)}">${opt("metric", t("unitsMetric"), !imperial)}${opt("imperial", t("unitsImperial"), imperial)}</div>`;
}

/* [ ha ] [ acre ] [ bigha ] pills — drives N/P/K units and all money figures. */
function areaSegHtml(label) {
  const opt = (value) => {
    const on = currentArea === value;
    return `<button type="button" class="seg-btn ${on ? "on" : ""}" data-area-set="${value}"
             aria-pressed="${on}">${esc(t(AREA_UNITS[value].labelKey))}</button>`;
  };
  return `<div class="seg" role="group" aria-label="${esc(label)}">${opt("ha")}${opt("acre")}${opt("bigha")}</div>`;
}

/* [ ₹ Lakh ] [ ₹ Full ] pills — compact lakh/crore vs full Indian grouping. */
function moneySegHtml(label) {
  const opt = (value, key) => {
    const on = currentMoney === value;
    return `<button type="button" class="seg-btn ${on ? "on" : ""}" data-money-set="${value}"
             aria-pressed="${on}">${esc(t(key))}</button>`;
  };
  return `<div class="seg" role="group" aria-label="${esc(label)}">${opt("lakh", "moneyLakh")}${opt("full", "moneyFull")}</div>`;
}

/* Normalise any stored account (old local profile, guest, demo Google or a
   server account backed by HttpOnly session cookies; no token is stored). */
function accountProvider(acc) {
  if (!acc) return null;
  if (acc.provider === "server" || acc.provider === "google" || acc.provider === "guest" || acc.provider === "local") {
    return acc.provider;
  }
  return "local";
}

function profileInfo(acc) {
  const provider = accountProvider(acc);
  if (!provider) {
    return {
      provider: null, name: t("guestFarmer"), sub: t("profileNoneSub"),
      badge: t("accBadgeGuest"), tone: "none", initials: "?",
    };
  }
  if (provider === "server") {
    // Round 9: accounts are name + password only — never show an email.
    const raw = acc.name || "";
    return {
      provider, name: raw || t("guestFarmer"), sub: t("profileServerSub"),
      badge: t("accBadgeServer"), tone: "server", initials: initialsOf(raw),
    };
  }
  if (provider === "google") {
    const raw = acc.name || (acc.email ? String(acc.email).split("@")[0] : "");
    return {
      provider, name: raw || t("guestFarmer"), sub: acc.email || t("profileGoogleSub"),
      badge: t("accBadgeGoogle"), tone: "google", initials: initialsOf(raw),
    };
  }
  if (provider === "guest") {
    return {
      provider, name: acc.name || t("guestFarmer"), sub: acc.village || t("profileGuestSub"),
      badge: t("accBadgeGuest"), tone: "guest", initials: initialsOf(acc.name),
    };
  }
  const details = [acc.village, acc.phone].filter(Boolean);
  return {
    provider, name: acc.name || t("guestFarmer"),
    sub: details.length ? details.join(" · ") : t("profileLocalSub"),
    badge: t("localProfile"), tone: "local", initials: initialsOf(acc.name),
  };
}

const audioVolume = (kind) => {
  if (kind === "sfx") return window.SFX && SFX.getVolume ? SFX.getVolume() : 85;
  return window.Music && Music.getVolume ? Music.getVolume() : 85;
};

/* Reflect the stored SFX / music volume in every volume bar on the page.
   While Sound or Music is OFF its volume row is dimmed and inert (opacity .4,
   pointer-events none, disabled input). */
function syncVolumes() {
  const states = [
    ["sfx", "[data-sfx-volume]", window.SFX ? SFX.isEnabled() : true],
    ["music", "[data-music-volume]", window.Music ? Music.isPlaying() : false],
  ];
  states.forEach(([kind, selector, on]) => {
    const value = audioVolume(kind);
    document.querySelectorAll(selector).forEach((input) => {
      input.value = String(value);
      input.style.setProperty("--pct", `${value}%`);
      input.disabled = !on;
      const row = input.closest(".vol-row");
      if (row) {
        row.classList.toggle("off", !on);
        row.setAttribute("aria-disabled", String(!on));
      }
      const out = row ? row.querySelector(".vol-out") : null;
      if (out) out.textContent = `${value}%`;
    });
  });
}

function handleVolumeInput(input) {
  const value = Number(input.value);
  input.style.setProperty("--pct", `${value}%`);
  const row = input.closest(".vol-row");
  const out = row ? row.querySelector(".vol-out") : null;
  if (out) out.textContent = `${value}%`;
  if (input.hasAttribute("data-sfx-volume")) {
    if (window.SFX && SFX.setVolume) SFX.setVolume(value);
  } else if (input.hasAttribute("data-music-volume")) {
    if (window.Music && Music.setVolume) Music.setVolume(value);
  }
}

/* A compact volume bar used under Sound / Music in the ☰ menu. */
function volumeRow(kind, label, idPrefix) {
  const value = audioVolume(kind);
  const on = kind === "sfx"
    ? (window.SFX ? SFX.isEnabled() : true)
    : (window.Music ? Music.isPlaying() : false);
  const attr = kind === "sfx" ? "data-sfx-volume" : "data-music-volume";
  const accent = kind === "sfx" ? "#22c55e" : "#eab308";
  const id = `${idPrefix}-${kind}-vol`;
  return `<div class="vol-row ${on ? "" : "off"}" data-vol="${kind}" style="--accent:${accent}" aria-disabled="${!on}">
    <label for="${id}">${esc(label)}</label>
    <div class="vol-inline">
      <input type="range" id="${id}" min="0" max="100" step="1" value="${value}"
             ${attr} aria-label="${esc(label)}" ${on ? "" : "disabled"} />
      <output class="vol-out" for="${id}">${value}%</output>
    </div>
  </div>`;
}

/* Sync both the Settings switch and the menu's On / Static pill row. */
function syncVideoToggle() {
  const on = videoPrefOn();
  document.querySelectorAll("[data-video-toggle]").forEach((el) => {
    el.classList.toggle("on", on);
    el.setAttribute("aria-checked", String(on));
  });
  document.querySelectorAll("[data-video-set]").forEach((btn) => {
    const pressed = (btn.dataset.videoSet === "on") === on;
    btn.classList.toggle("on", pressed);
    btn.setAttribute("aria-pressed", String(pressed));
  });
}

/* Store and apply the Animated background (On) / Static preference. */
function setAnimatedBackground(on, { sound = true } = {}) {
  const next = Boolean(on);
  if (next === videoPrefOn()) return;
  setVideoPref(next);
  window.dispatchEvent(new CustomEvent("cropwise:videopref"));
  syncVideoToggle();
  if (sound && window.SFX) SFX.click();
  syncPrefsToServer();
}

/* Reset every preference to its factory default. Profile, rating, messages
   and the soil/economics sliders are left untouched. */
let menuFlash = "";
function resetDefaults() {
  // Audio: sound on, music on (round 9 default), both volumes back to 85%.
  if (window.Music) {
    if (!Music.isPlaying() && Music.start) Music.start(); // default is ON
    if (Music.resetVolume) Music.resetVolume();
  }
  if (window.SFX) {
    if (!SFX.isEnabled()) SFX.toggle(); // back to default on
    if (SFX.resetVolume) SFX.resetVolume();
  }
  // Background: animated again (remove the stored override so default applies).
  try {
    localStorage.removeItem(STORE_KEYS.video);
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new CustomEvent("cropwise:videopref"));

  // Units, area, money and language back to defaults.
  currentUnits = "metric";
  currentArea = "ha";
  currentMoney = "lakh";
  currentLang = "en";
  try {
    [UNITS_KEY, AREA_KEY, MONEY_KEY, LANG_KEY].forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage unavailable */
  }
  syncVideoToggle();
  // Reset keeps the soil sliders/preset untouched, so the saved default preset
  // follows whatever preset is still applied. With custom sliders a signed-in
  // account falls back to the database default; guests use the first preset.
  prefState.defaultPreset = activePresetName() || (serverAccount() ? DEFAULT_PRESET_NAME : "");
  menuFlash = t("resetDone");
  applyI18n(); // rebuilds menu, cards, diagnosis and any open dialog
  syncPrefsToServer();
  if (window.SFX && SFX.isEnabled()) SFX.coin();
  document.dispatchEvent(new CustomEvent("cropwise:resetdefaults"));
}

function buildMenu() {
  const menu = $("appMenu");
  if (!menu) return;

  const acc = readStore(STORE_KEYS.account, null);
  const p = profileInfo(acc);
  const avatar =
    p.provider === "google" ? GOOGLE_G
      : p.provider ? esc(p.initials)
        : ICONS.user;
  const profile = `<button type="button" class="menu-profile ${p.tone}" data-action="account" role="menuitem">
    <span class="avatar" aria-hidden="true">${avatar}</span>
    <span class="profile-copy"><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></span>
    <span class="menu-pill ${p.tone}">${esc(p.badge)}</span>
  </button>${p.provider === "server"
    ? `<button type="button" class="menu-item menu-logout" role="menuitem" data-action="logout">
        <span class="menu-ico">${ICONS.logout}</span>
        <span class="menu-label">${esc(t("authLogout"))}</span>
      </button>`
    : ""}`;

  const render = (entry, sub = false) => {
    const label = entry.id === "units" ? t("unitsTitle") : t(`menu_${entry.id}`);
    if (entry.children) {
      const subItems = entry.children.map((c) => render(c, true)).join("");
      return `<div class="menu-group" data-group="${entry.id}">
        <button type="button" class="menu-item" role="menuitem" aria-haspopup="true"
                aria-expanded="false" data-group-toggle="${entry.id}">
          <span class="menu-ico">${ICONS[entry.icon]}</span>
          <span class="menu-label">${esc(label)}</span>
          <span class="menu-caret">${ICONS.chevron}</span>
        </button>
        <div class="submenu" role="menu" aria-label="${esc(label)}" hidden>${subItems}</div>
      </div>`;
    }
    if (entry.toggle) {
      const isSfx = entry.toggle === "sfx";
      const on = isSfx
        ? (window.SFX ? SFX.isEnabled() : true)
        : (window.Music ? Music.isPlaying() : false);
      const attr = isSfx ? "data-sfx-toggle" : "data-music-toggle";
      return `<button type="button" class="menu-item ${on ? "on" : ""}" role="menuitemcheckbox"
                      aria-checked="${on}" ${attr}>
        <span class="menu-ico">${ICONS[entry.icon]}</span>
        <span class="menu-label">${esc(label)}</span>
        <span class="menu-switch" aria-hidden="true"></span>
      </button>${volumeRow(entry.toggle, t(isSfx ? "volSfx" : "volMusic"), "menu")}`;
    }
    if (entry.id === "units") {
      return `<div class="menu-row menu-units-row">
        <span class="menu-ico">${ICONS.units}</span>
        <span class="menu-label">${esc(label)}</span>
        ${unitsSegHtml(label)}
      </div>`;
    }
    if (entry.id === "language") {
      return `<div class="menu-lang-row">
        <span class="menu-ico">${ICONS.globe}</span>
        <label class="menu-label" for="menuLang">${esc(label)}</label>
        <select id="menuLang" class="menu-lang-select" data-lang-select aria-label="${esc(label)}">${langOptions()}</select>
      </div>`;
    }
    if (entry.id === "area") {
      return `<div class="menu-row menu-area-row">
        <span class="menu-ico">${ICONS.area}</span>
        <span class="menu-label">${esc(label)}</span>
        ${areaSegHtml(label)}
      </div>
      <p class="menu-sub">${esc(t("areaHint"))}</p>`;
    }
    if (entry.id === "money") {
      // Preview uses the same ₹8.77 L / ₹8,77,000 example in both modes.
      const previewLead = t("moneyPreview", { v: "" });
      return `<div class="menu-row menu-money-row">
        <span class="menu-ico">${ICONS.rupee}</span>
        <span class="menu-label">${esc(label)}</span>
        ${moneySegHtml(label)}
      </div>
      <p class="menu-sub">${esc(previewLead)}<b class="menu-readout">${esc(formatMoney(877000))}</b></p>`;
    }
    if (entry.id === "background") {
      const bgOn = videoPrefOn();
      const opt = (value, key) => {
        const on = (value === "on") === bgOn;
        return `<button type="button" class="seg-btn ${on ? "on" : ""}" data-video-set="${value}"
                 aria-pressed="${on}">${esc(t(key))}</button>`;
      };
      return `<div class="menu-row menu-bg-row">
        <span class="menu-ico">${ICONS.video}</span>
        <span class="menu-label">${esc(label)}</span>
        <div class="seg" role="group" aria-label="${esc(label)}">${opt("on", "bgOn")}${opt("off", "bgStatic")}</div>
      </div>`;
    }
    if (entry.id === "reset") {
      return `<button type="button" class="menu-item menu-reset" role="menuitem" data-action="reset">
        <span class="menu-ico">${ICONS.refresh}</span>
        <span class="menu-label">${esc(label)}</span>
      </button>`;
    }
    if (entry.id === "report") {
      return `<button type="button" class="menu-item menu-report" role="menuitem" data-action="report">
        <span class="menu-ico report">${ICONS.share}</span>
        <span class="menu-label"><span class="menu-report-title">${esc(label)}</span><small>${esc(t("menuReportDesc"))}</small></span>
        <span class="menu-caret">${ICONS.chevron}</span>
      </button>`;
    }
    return `<button type="button" class="menu-item" role="menuitem" data-action="${entry.id}">
      <span class="menu-ico">${ICONS[entry.icon]}</span>
      <span class="menu-label">${esc(label)}</span>
    </button>`;
  };

  const groups = [
    { id: "prefs", title: t("menuPrefs") },
    { id: "tools", title: "" },
    { id: "more", title: t("menuGeneral") },
  ];
  let html = profile;
  groups.forEach((g) => {
    const entries = MENU.filter((e) => e.group === g.id);
    if (!entries.length) return;
    html += `<div class="menu-sep" role="separator"></div>`;
    if (g.title) html += `<div class="menu-section-title">${esc(g.title)}</div>`;
    html += entries.map((e) => render(e)).join("");
  });
  if (menuFlash) {
    // One-shot confirmation (e.g. "Defaults restored.") after Reset to defaults.
    html += `<p class="menu-flash" role="status">${esc(menuFlash)}</p>`;
    menuFlash = "";
  }
  menu.innerHTML = html;
  syncUnits();
  syncArea();
  syncMoney();
}

function updateMenuButton() {
  const menu = $("appMenu");
  const btn = $("menuBtn");
  if (!menu || !btn) return;
  const label = menu.hidden ? t("openMenu") : t("closeMenu");
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

function wireMenu() {
  const menu = $("appMenu");
  const btn = $("menuBtn");
  if (!menu || !btn) return;

  buildMenu();

  const setOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    btn.classList.toggle("active", open);
    updateMenuButton();
    if (open) {
      // Rebuild on every open so the profile card, units and language always
      // reflect the latest account / preferences.
      buildMenu();
      syncMenuToggles();
      const first = menu.querySelector(".menu-item");
      if (first) first.focus({ preventScroll: true });
    }
  };

  btn.addEventListener("click", () => {
    const willOpen = menu.hidden;
    setOpen(willOpen);
    if (willOpen) SFX.open();
    else SFX.click();
  });

  menu.addEventListener("click", (event) => {
    const unitBtn = event.target.closest("[data-units-set]");
    if (unitBtn) {
      setUnits(unitBtn.dataset.unitsSet);
      return;
    }
    const areaBtn = event.target.closest("[data-area-set]");
    if (areaBtn) {
      setArea(areaBtn.dataset.areaSet);
      return;
    }
    const moneyBtn = event.target.closest("[data-money-set]");
    if (moneyBtn) {
      setMoney(moneyBtn.dataset.moneySet);
      return;
    }
    const bgBtn = event.target.closest("[data-video-set]");
    if (bgBtn) {
      setAnimatedBackground(bgBtn.dataset.videoSet === "on");
      return;
    }

    const groupToggle = event.target.closest("[data-group-toggle]");
    if (groupToggle) {
      const group = groupToggle.closest(".menu-group");
      const sub = group.querySelector(".submenu");
      const willOpen = sub.hidden;
      sub.hidden = !willOpen;
      group.classList.toggle("open", willOpen);
      groupToggle.setAttribute("aria-expanded", String(willOpen));
      SFX.click();
      return;
    }

    if (event.target.closest("[data-sfx-toggle]")) {
      const on = SFX.toggle();
      syncMenuToggles();
      if (on) SFX.coin();
      syncPrefsToServer();
      return;
    }

    // Music switches are handled (and kept in sync) by music.js itself.
    if (event.target.closest("[data-music-toggle]")) return;

    const action = event.target.closest("[data-action]");
    if (!action) return;
    // Reset to defaults keeps the menu open so its confirmation is visible.
    if (action.dataset.action === "reset") {
      resetDefaults();
      return;
    }
    // Logout sits right under the profile card of a signed-in account.
    if (action.dataset.action === "logout") {
      logoutAccount({ flash: t("accSignedOut") });
      setOpen(false);
      SFX.click();
      return;
    }
    setOpen(false);
    SFX.click();
    openPage(action.dataset.action);
  });

  // Volume bars inside the menu (Sound / Music rows).
  menu.addEventListener("input", (event) => {
    const input = event.target.closest && event.target.closest("[data-sfx-volume], [data-music-volume]");
    if (input) handleVolumeInput(input);
  });

  menu.addEventListener("change", (event) => {
    const select = event.target.closest && event.target.closest("[data-lang-select]");
    if (select) {
      setLanguage(select.value);
      return;
    }
    // Play a short blip at the chosen loudness when the SFX slider is released.
    if (event.target.matches && event.target.matches("[data-sfx-volume]")) SFX.click();
  });

  document.addEventListener("pointerdown", (event) => {
    if (menu.hidden) return;
    if (menu.contains(event.target) || btn.contains(event.target)) return;
    setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden && !($("infoDialog") && $("infoDialog").open)) {
      setOpen(false);
      btn.focus({ preventScroll: true });
    }
  });

  document.addEventListener("cropwise:musicchange", () => {
    syncMenuToggles();
    syncVolumes();
    syncPrefsToServer();
  });
  document.addEventListener("cropwise:sfxchange", () => {
    syncSfxToggle();
    syncVolumes();
    syncPrefsToServer();
  });
  syncMenuToggles();
}

/* ------------------------------------------------------------------ */
/* Accounts API (SQLite + HttpOnly cookie sessions) and pref sync      */
/* Round 13: the access JWT lives in an HttpOnly cookie (never in JS /  */
/* localStorage); unsafe requests echo the readable cw_csrf cookie in   */
/* the X-CSRF-Token header. An expired access cookie is refreshed once  */
/* via POST /api/auth/refresh (rotating refresh token) and retried.     */
/* ------------------------------------------------------------------ */
const PREFS_SYNC_DELAY = 600;
const DEFAULT_PRESET_NAME = "Horticulture orchard";
const CSRF_COOKIE = "cw_csrf";
const CSRF_HEADER = "X-CSRF-Token";
const API_TIMEOUT_MS = 12000;
let sessionEpoch = 0;
let refreshInFlight = null;
/* Name of the account's saved default preset. Empty for guests, who fall back
   to the first preset (Reset sliders / payload fallback use the DB default). */
const prefState = { defaultPreset: "" };
let applyingRemote = false;
let prefsSyncTimer = null;

/* Purge the legacy localStorage token left behind by older builds. */
function purgeLegacyToken() {
  try {
    localStorage.removeItem("cropwise-token");
  } catch {
    /* storage unavailable */
  }
}
purgeLegacyToken();

function readCookie(name) {
  try {
    const parts = String(document.cookie || "").split(";");
    for (const part of parts) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
    }
  } catch {
    /* cookie access blocked */
  }
  return "";
}

function serverAccount() {
  const acc = readStore(STORE_KEYS.account, null);
  return acc && accountProvider(acc) === "server" ? acc : null;
}

function serverSignedIn() {
  return Boolean(serverAccount());
}

/* Bumped whenever the signed-in identity changes so in-flight responses for
   a previous session can be dropped. */
function bumpSessionEpoch() {
  sessionEpoch += 1;
}

function isAuthEndpoint(path) {
  return /^\/api\/auth\/(login|register|refresh)(\?|$)/.test(String(path));
}

/* Single HTTP round-trip: never throws. Cookies always travel with the
   request; unsafe methods carry the CSRF double-submit header. */
async function requestOnce(path, { method = "GET", body, timeoutMs = API_TIMEOUT_MS } = {}) {
  const verb = String(method).toUpperCase();
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (verb !== "GET" && verb !== "HEAD" && verb !== "OPTIONS") {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers[CSRF_HEADER] = csrf;
  }
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(path, {
      method: verb,
      headers,
      credentials: "include",
      cache: "no-store",
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data: data || {} };
  } catch (err) {
    const timedOut = Boolean(err && err.name === "AbortError");
    return { ok: false, status: 0, data: {}, network: true, timeout: timedOut };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isCsrfFailure(res) {
  return Boolean(
    res && res.status === 403 && res.data && res.data.detail === "Invalid or missing CSRF token."
  );
}

/* Rotate the refresh token once (single-flight across concurrent callers).
   The server answers with fresh cw_access / cw_refresh / cw_csrf cookies. */
function refreshSessionOnce(timeoutMs = API_TIMEOUT_MS) {
  if (!refreshInFlight) {
    refreshInFlight = requestOnce("/api/auth/refresh", { method: "POST", timeoutMs })
      .then((res) => {
        if (res.ok && res.data && res.data.user && serverAccount()) stashServerUser(res.data.user);
        return res;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

/* JSON fetch wrapper used by every API call; never throws. Handles the CSRF
   header, transparent refresh-and-retry when the access cookie expired, and
   one retry after a CSRF cookie rotation. */
async function apiRequest(path, options = {}) {
  const {
    method = "GET", body, timeoutMs = API_TIMEOUT_MS,
    skipAuthRefresh = false, _csrfRetried = false, _authRetried = false,
  } = options;
  const verb = String(method).toUpperCase();
  const unsafe = verb !== "GET" && verb !== "HEAD" && verb !== "OPTIONS";
  // Signed in but the JS-readable CSRF cookie is missing (partial cleanup):
  // GET /api/auth/me re-issues the session's own token before we write.
  if (unsafe && serverSignedIn() && !readCookie(CSRF_COOKIE) && !_csrfRetried) {
    await requestOnce("/api/auth/me", { method: "GET", timeoutMs });
  }
  let res = await requestOnce(path, { method: verb, body, timeoutMs });
  if (unsafe && isCsrfFailure(res) && !_csrfRetried) {
    return apiRequest(path, { ...options, _csrfRetried: true });
  }
  if (res.status === 401 && !skipAuthRefresh && !isAuthEndpoint(path) && serverSignedIn() && !_authRetried) {
    const refreshed = await refreshSessionOnce(timeoutMs);
    if (refreshed.ok) {
      return apiRequest(path, { ...options, _authRetried: true, _csrfRetried: false });
    }
    if (refreshed.network) {
      // Transient outage while rotating: surface a retryable network error
      // instead of signing the user out.
      return { ok: false, status: 0, data: {}, network: true, timeout: Boolean(refreshed.timeout) };
    }
  }
  return res;
}

/* Error text for an API response: timeout / network failures get a friendly,
   retry-oriented message; everything else prefers the server's `detail`. */
function authResponseError(res, fallback) {
  if (res && res.timeout) return t("errTimeout");
  if (!res || res.network || res.status === 0) return t("authErrNetwork");
  if (res.data && typeof res.data.detail === "string" && res.data.detail) return res.data.detail;
  return fallback;
}

/* Name of the soil preset currently applied, or "" when sliders are custom. */
function activePresetName() {
  return state.activePreset !== null && presetData[state.activePreset]
    ? presetData[state.activePreset].name
    : "";
}

/* The preferences payload stored in SQLite (mirrors the guest localStorage).
   The default preset follows the preset currently applied to the soil, so a
   guest who registers keeps the preset they were looking at. */
function currentPrefsPayload() {
  return {
    language: currentLang,
    units: currentUnits,
    area_unit: currentArea,
    money_format: currentMoney,
    default_preset: activePresetName() || prefState.defaultPreset || DEFAULT_PRESET_NAME,
    sound_enabled: window.SFX ? SFX.isEnabled() : true,
    // Music is ON by default on every load; a session mute is not persisted
    // as an account-level "music off" preference.
    music_enabled: true,
    animated_background: videoPrefOn(),
  };
}

/* Save the cached profile only; tokens stay in HttpOnly cookies. */
function stashServerUser(user) {
  const existing = readStore(STORE_KEYS.account, null);
  const prev = existing && existing.provider === "server" ? existing : {};
  const acc = {
    ...prev,
    ...user,
    provider: "server",
    signedInAt: prev.signedInAt || new Date().toISOString(),
    syncedAt: new Date().toISOString(),
  };
  delete acc.access_token;
  delete acc.token;
  writeStore(STORE_KEYS.account, acc);
  return acc;
}

function clearServerSession() {
  purgeLegacyToken();
  bumpSessionEpoch();
  try {
    const acc = readStore(STORE_KEYS.account, null);
    if (acc && acc.provider === "server") localStorage.removeItem(STORE_KEYS.account);
  } catch {
    /* storage unavailable */
  }
}

function cancelPrefsSync() {
  if (prefsSyncTimer) clearTimeout(prefsSyncTimer);
  prefsSyncTimer = null;
}

/* Apply a user profile's saved preferences to the live dashboard without
   echoing them back to the server. With `applyPreset`, the account's default
   preset also becomes the active soil preset (login and boot). */
function applyServerPreferences(user, { applyPreset: withPreset = false } = {}) {
  if (!user) return false;
  let presetApplied = false;
  applyingRemote = true;
  try {
    if (typeof user.default_preset === "string" && user.default_preset) {
      prefState.defaultPreset = user.default_preset;
    }
    if (user.language && I18N.strings[user.language] && user.language !== currentLang) {
      setLanguage(user.language, { sound: false });
    }
    if ((user.units === "metric" || user.units === "imperial") && user.units !== currentUnits) {
      setUnits(user.units, { sound: false });
    }
    if (AREA_UNITS[user.area_unit] && user.area_unit !== currentArea) {
      setArea(user.area_unit, { sound: false });
    }
    if (MONEY_MODES.includes(user.money_format) && user.money_format !== currentMoney) {
      setMoney(user.money_format, { sound: false });
    }
    if (typeof user.animated_background === "boolean" && user.animated_background !== videoPrefOn()) {
      setAnimatedBackground(user.animated_background, { sound: false });
    }
    if (window.SFX && typeof user.sound_enabled === "boolean" && SFX.isEnabled() !== user.sound_enabled) {
      SFX.toggle();
    }
    // Music is ON by default on every page load (round 9), so a stored
    // `music_enabled: false` from an older session never mutes it on restore.
    if (withPreset && prefState.defaultPreset) {
      const idx = presetData.findIndex((p) => p && p.name === prefState.defaultPreset);
      if (idx >= 0) {
        applyPreset(idx, { sound: false });
        presetApplied = true;
      }
    }
  } finally {
    applyingRemote = false;
  }
  syncMenuToggles();
  syncVolumes();
  return presetApplied;
}

/* Debounced PUT /api/user/preferences when a signed-in user changes a pref. */
function syncPrefsToServer() {
  if (applyingRemote) return;
  if (!serverSignedIn()) return;
  clearTimeout(prefsSyncTimer);
  prefsSyncTimer = setTimeout(pushPrefsToServer, PREFS_SYNC_DELAY);
}

async function pushPrefsToServer() {
  prefsSyncTimer = null;
  const acc = serverAccount();
  if (!acc) return;
  const epoch = sessionEpoch;
  const res = await apiRequest("/api/user/preferences", {
    method: "PUT",
    body: currentPrefsPayload(),
  });
  if (res.ok && res.data && res.data.user) {
    // Only update the local profile if the same session is still active.
    if (serverAccount() && sessionEpoch === epoch) {
      writeStore(STORE_KEYS.account, {
        ...acc,
        ...res.data.user,
        provider: "server",
        signedInAt: acc.signedInAt,
        syncedAt: new Date().toISOString(),
      });
      buildMenu();
    }
  } else if (res.status === 401 && sessionEpoch === epoch) {
    expireServerSession();
  }
}

/* The session expired or was revoked: drop the session but keep local prefs. */
function expireServerSession() {
  cancelPrefsSync();
  clearServerSession();
  resetCustomData();
  accountFlash = t("authErrExpired");
  buildMenu();
  clearAnimalResults();
  if (state.page === "account" && $("infoDialog") && $("infoDialog").open) openPage("account");
}

/* Log out this device: revoke the session server-side (best effort — local
   state is always cleared even when offline) and drop the cached profile. */
function finishLocalSignOut(flash) {
  clearServerSession();
  resetCustomData();
  authTab = "login";
  accountFlash = flash;
  buildMenu();
  clearAnimalResults();
}

function logoutAccount({ flash = "" } = {}) {
  cancelPrefsSync();
  // Start the server-side revoke first (cookies + CSRF header are attached
  // synchronously), then clear local state immediately so sign-out feels instant.
  const revoke = apiRequest("/api/auth/logout", { method: "POST" });
  finishLocalSignOut(flash || t("accSignedOut"));
  return revoke;
}

/* "Log out all devices": revoke every server-side session of the account. */
function logoutAllAccount({ flash = "" } = {}) {
  cancelPrefsSync();
  const revoke = apiRequest("/api/auth/logout-all", { method: "POST" });
  finishLocalSignOut(flash || t("accSignedOutAll"));
  return revoke;
}

/* Restore a signed-in session at boot via GET /api/auth/me (the wrapper
   refreshes an expired access cookie with the rotating refresh cookie) and
   apply its saved preferences. Returns true when a default preset was applied. */
async function restoreSession() {
  const acc = serverAccount();
  if (!acc) return false;
  const res = await apiRequest("/api/auth/me");
  if (res.ok && res.data && res.data.user) {
    stashServerUser(res.data.user);
    const presetApplied = applyServerPreferences(res.data.user, { applyPreset: true });
    await loadCustomData();
    buildMenu();
    renderAnimalView();
    if (state.view === "animal") recommendAnimal();
    return presetApplied;
  }
  if (res.status === 401) {
    clearServerSession();
    resetCustomData();
    buildMenu();
    clearAnimalResults();
  }
  // Network failure: keep the cached profile and local preferences for offline use.
  return false;
}

/* ------------------------------------------------------------------ */
/* Language switching                                                  */
/* ------------------------------------------------------------------ */
function applyI18n() {
  applyStaticI18n();
  if (state.crops.length || state.customCrops.length) renderCropOptions();
  buildForm();
  syncControls();
  renderPresets();
  buildMenu();
  syncMenuToggles();
  syncVolumes();
  syncUnits();
  syncArea();
  syncMoney();
  updateMenuButton();
  if (state.model) setModelBadge(state.model);
  if (state.last) {
    renderDiagnosis(state.last.diagnosis);
    renderInsights(state.last.recommendations);
    renderCards(state.last.recommendations);
  }
  if (state.metrics) renderMetrics(state.metrics);
  // Round 10: rebuild the livestock sliders/cards/drawer in the new language.
  buildAnimalForm();
  renderAnimalPicker();
  syncAnimal();
  renderAnimalView();
  if (state.animalDrawerOpen) renderAnimalDrawer();
  const dlg = $("infoDialog");
  if (state.page && dlg && dlg.open) openPage(state.page);
  if ($("error") && !$("error").hidden) $("error").textContent = t("errorGeneric");
  if ($("animalError") && !$("animalError").hidden) $("animalError").textContent = t("animalErrorGeneric");
  // Round 12: re-render the plot size field, the live Economics card and the
  // Rotation timeline in the new language (from cached responses).
  syncPlotSize();
  renderEconomicsPanel();
  renderRotationPanel();
  setAnimalRunBusy(state.animalBusy);
}

function setLanguage(code, { sound = true } = {}) {
  if (!code || !I18N.strings[code] || code === currentLang) return;
  currentLang = code;
  try {
    localStorage.setItem(LANG_KEY, currentLang);
  } catch {
    /* storage unavailable */
  }
  if (sound) SFX.click();
  applyI18n();
  syncPrefsToServer();
  document.dispatchEvent(new CustomEvent("cropwise:langchange", { detail: { lang: currentLang } }));
}

/* Display-only unit switch (metric ↔ imperial). The API always receives the
   metric values in `state`; only labels and formatted outputs change. */
function setUnits(units, { sound = true } = {}) {
  if (units !== "imperial" && units !== "metric") return;
  if (units === currentUnits) return;
  currentUnits = units;
  try {
    localStorage.setItem(UNITS_KEY, units);
  } catch {
    /* storage unavailable */
  }
  if (sound && window.SFX) SFX.click();
  applyI18n();
  if (state.page === "settings") {
    const msg = $("infoBody") && $("infoBody").querySelector("#setMsg");
    if (msg) msg.textContent = t("unitsSaved");
  }
  syncPrefsToServer();
  document.dispatchEvent(new CustomEvent("cropwise:unitschange", { detail: { units } }));
}

/* Display-only Area unit switch (ha → acre → bigha). N/P/K and every crop
   money figure are re-rendered per the selected land unit; the API still
   receives the metric values in `state`. */
function setArea(area, { sound = true } = {}) {
  if (!AREA_UNITS[area] || area === currentArea) return;
  currentArea = area;
  try {
    localStorage.setItem(AREA_KEY, area);
  } catch {
    /* storage unavailable */
  }
  if (sound && window.SFX) SFX.click();
  applyI18n();
  // Round 12: the Economics card is calculated in the selected area unit, so
  // fetch fresh figures immediately (the cached ones are flagged stale).
  scheduleEconomics({ delay: 0 });
  syncPrefsToServer();
  document.dispatchEvent(new CustomEvent("cropwise:areachange", { detail: { area } }));
}

/* Money style switch: "lakh" (₹8.77 L) or "full" (₹8,77,000, Indian grouping). */
function setMoney(mode, { sound = true } = {}) {
  if (!MONEY_MODES.includes(mode) || mode === currentMoney) return;
  currentMoney = mode;
  try {
    localStorage.setItem(MONEY_KEY, mode);
  } catch {
    /* storage unavailable */
  }
  if (sound && window.SFX) SFX.click();
  applyI18n();
  // Round 12: money format is applied server-side, so refresh the Economics card.
  scheduleEconomics({ delay: 0 });
  syncPrefsToServer();
  document.dispatchEvent(new CustomEvent("cropwise:moneychange", { detail: { mode } }));
}

/* ------------------------------------------------------------------ */
/* Shared dialog for menu pages                                        */
/* ------------------------------------------------------------------ */
function closeDialog() {
  const dlg = $("infoDialog");
  if (!dlg) return;
  if (typeof dlg.close === "function") {
    if (dlg.open) dlg.close();
  } else {
    dlg.removeAttribute("open");
  }
}

function openDialog({ title, kicker = "", icon = "info", body, onMount, page = "" }) {
  const dlg = $("infoDialog");
  if (!dlg) return;
  if (page) dlg.dataset.page = page;
  else delete dlg.dataset.page;
  $("infoTitle").textContent = title;
  $("infoKicker").textContent = kicker;
  $("infoIcon").innerHTML = ICONS[icon] || ICONS.info;
  const bodyEl = $("infoBody");
  bodyEl.innerHTML = body;
  bodyEl.scrollTop = 0;
  if (typeof dlg.showModal === "function") {
    // When refreshing an already-open page (e.g. after a language change) just
    // swap the content in place instead of closing and re-opening the modal.
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute("open", "");
  }
  if (onMount) onMount(bodyEl);
}

function wireDialog() {
  const dlg = $("infoDialog");
  if (!dlg) return;
  $("infoClose").addEventListener("click", closeDialog);
  dlg.addEventListener("close", () => {
    if (!dlg.open) {
      state.page = null;
      delete dlg.dataset.page;
    }
  });
  dlg.addEventListener("click", (event) => {
    if (event.target === dlg) {
      closeDialog();
      return;
    }
    const unitBtn = event.target.closest("[data-units-set]");
    if (unitBtn) {
      setUnits(unitBtn.dataset.unitsSet);
      return;
    }
    // Music switches are toggled by music.js's own document listener.
    if (event.target.closest("[data-music-toggle]")) return;
    const videoRow = event.target.closest("[data-video-toggle]");
    if (videoRow) setAnimatedBackground(!videoPrefOn());
  });

  // Volume bars and the language picker inside Settings (and any page).
  dlg.addEventListener("input", (event) => {
    const vol = event.target.closest && event.target.closest("[data-sfx-volume], [data-music-volume]");
    if (vol) handleVolumeInput(vol);
  });
  dlg.addEventListener("change", (event) => {
    const select = event.target.closest && event.target.closest("[data-lang-select]");
    if (select) {
      setLanguage(select.value);
      return;
    }
    if (event.target.matches && event.target.matches("[data-sfx-volume]")) SFX.click();
  });
}

/* ------------------------------------------------------------------ */
/* Menu pages: Account, Settings, Help, About                          */
/* ------------------------------------------------------------------ */
const TERMS_DATE = "29 December 2026";

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      // Some browsers leave writeText pending without focus/permission; don't
      // let that swallow the click — fall through to the legacy path instead.
      const ok = await Promise.race([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), 300)),
      ]);
      if (ok) return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function profileCard(acc) {
  const p = profileInfo(acc);
  const avatar = p.provider === "google" ? GOOGLE_G : p.provider ? esc(p.initials) : ICONS.user;
  return `<div class="profile-card ${p.tone}">
    <span class="avatar" aria-hidden="true">${avatar}</span>
    <span class="profile-copy"><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></span>
    <span class="tag pbadge ${p.tone}">${esc(p.badge)}</span>
  </div>`;
}

/* Short message carried across an in-place Account re-render (e.g. after
   signing in or out). Consumed once by accountPage(). */
let accountFlash = "";
let authTab = "login";

/* One saved-farm row inside the signed-in Account page. */
function farmRowHtml(f) {
  // The API returns N / P / K capitalised (matching the soil form fields).
  const bits = [`N ${num(f.N ?? f.n)}`, `P ${num(f.P ?? f.p)}`, `K ${num(f.K ?? f.k)}`, `pH ${Number(f.ph).toFixed(1)}`];
  if (f.previous_crop) bits.push(cropLabel(f.previous_crop));
  return `<div class="farm-item">
    <div class="farm-item-copy">
      <b>${esc(f.name || "My farm")}</b>
      <small>${esc(bits.join(" · "))}</small>
    </div>
    <button type="button" class="ghost-btn danger" data-farm-delete="${esc(f.id)}">${esc(t("farmDelete"))}</button>
  </div>`;
}

/* Round 13: the saved-item list endpoints are paginated (limit/offset, default
   50). Render the loaded page and a "Load more" button while rows remain. */
const SAVED_PAGE_SIZE = 50;
function savedListHtml(items, rowFn, total, emptyKey) {
  if (!items.length) return `<p class="auth-empty">${esc(t(emptyKey))}</p>`;
  const more = Number(total) > items.length
    ? `<button type="button" class="ghost-btn farm-more" data-load-more>${esc(t("farmLoadMore"))}</button>`
    : "";
  return items.map(rowFn).join("") + more;
}

/* Dark-glass auth card: Login / Register / Guest tabs with inline validation.
   Round 9: accounts are name + password only — no email field, no OTP step;
   both Login and Register issue a JWT immediately. */
function authCardHtml({ withGuest = false } = {}) {
  let tab = authTab === "register" ? "register" : authTab === "guest" ? "guest" : "login";
  if (tab === "guest" && !withGuest) tab = "login";
  const tabs = `<div class="auth-tabs" role="tablist" aria-label="${esc(t("authLoginOrRegister"))}">
      <button type="button" class="auth-tab ${tab === "login" ? "on" : ""}" role="tab" id="authTabLogin"
              aria-selected="${tab === "login"}" aria-controls="authLoginForm" data-auth-tab="login">${esc(t("authLogin"))}</button>
      <button type="button" class="auth-tab ${tab === "register" ? "on" : ""}" role="tab" id="authTabRegister"
              aria-selected="${tab === "register"}" aria-controls="authRegisterForm" data-auth-tab="register">${esc(t("authRegister"))}</button>
      ${withGuest ? `<button type="button" class="auth-tab ${tab === "guest" ? "on" : ""}" role="tab" id="authTabGuest"
              aria-selected="${tab === "guest"}" aria-controls="authGuestPanel" data-auth-tab="guest">${esc(t("authGuest"))}</button>` : ""}
    </div>`;
  const loginForm = `<form id="authLoginForm" class="dlg-form auth-form" data-auth-form="login" role="tabpanel"
        aria-labelledby="authTabLogin" novalidate ${tab === "login" ? "" : "hidden"}>
      <div class="dlg-field">
        <label for="authIdentifier">${esc(t("authIdentifier"))}</label>
        <input id="authIdentifier" name="identifier" maxlength="40" autocomplete="username"
               placeholder="${esc(t("accNamePh"))}" />
        <p class="auth-field-err" id="authIdentifierErr" role="alert"></p>
      </div>
      <div class="dlg-field">
        <label for="authLoginPass">${esc(t("authPassword"))}</label>
        <input id="authLoginPass" name="password" type="password" maxlength="72" autocomplete="current-password"
               placeholder="${esc(t("authPasswordPh"))}" />
        <p class="auth-field-err" id="authLoginPassErr" role="alert"></p>
      </div>
      <p class="auth-field-err" data-auth-general role="alert"></p>
      <button type="submit" class="dlg-btn" id="authLoginSubmit">${ICONS.user} <span>${esc(t("authLoginBtn"))}</span></button>
    </form>`;
  const registerForm = `<form id="authRegisterForm" class="dlg-form auth-form" data-auth-form="register" role="tabpanel"
        aria-labelledby="authTabRegister" novalidate ${tab === "register" ? "" : "hidden"}>
      <div class="dlg-field">
        <label for="authName">${esc(t("authName"))}</label>
        <input id="authName" name="name" maxlength="40" autocomplete="name" placeholder="${esc(t("accNamePh"))}" />
        <p class="auth-field-err" id="authNameErr" role="alert"></p>
      </div>
      <div class="dlg-grid2">
        <div class="dlg-field">
          <label for="authPassword">${esc(t("authPassword"))}</label>
          <input id="authPassword" name="new-password" type="password" maxlength="72" autocomplete="new-password"
                 placeholder="${esc(t("authPasswordPh"))}" />
          <p class="auth-field-err" id="authPasswordErr" role="alert"></p>
        </div>
        <div class="dlg-field">
          <label for="authConfirm">${esc(t("authConfirm"))}</label>
          <input id="authConfirm" name="confirm-password" type="password" maxlength="72" autocomplete="new-password"
                 placeholder="${esc(t("authPasswordPh"))}" />
          <p class="auth-field-err" id="authConfirmErr" role="alert"></p>
        </div>
      </div>
      <p class="auth-field-err" data-auth-general role="alert"></p>
      <button type="submit" class="dlg-btn" id="authRegisterSubmit">${ICONS.user} <span>${esc(t("authRegisterBtn"))}</span></button>
    </form>`;
  const guestPanel = withGuest
    ? `<div id="authGuestPanel" class="auth-guest-panel" data-auth-form="guest" role="tabpanel"
        aria-labelledby="authTabGuest" ${tab === "guest" ? "" : "hidden"}>
      <div class="auth-options" id="authOptions">
        <button type="button" class="auth-btn guest" id="accGuest">
          <span class="auth-ico" aria-hidden="true">${ICONS.user}</span>
          <span class="auth-copy"><b>${esc(t("accGuestBtn"))}</b><small>${esc(t("accGuestHint"))}</small></span>
          <span class="menu-caret" aria-hidden="true">${ICONS.chevron}</span>
        </button>
      </div>
    </div>`
    : "";
  return `<div id="authCard">
    <div class="auth-panel">${tabs}${loginForm}${registerForm}${guestPanel}</div>
  </div>`;
}

function accountPage() {
  const acc = readStore(STORE_KEYS.account, null);
  const info = profileInfo(acc);
  const isServer = info.provider === "server";

  /* ---- Signed in to a CropWise account (SQLite + JWT) ---- */
  if (isServer) {
    const body = `
      <div id="accSummary">${profileCard(acc)}</div>
      <div class="dialog-note">${esc(t("authSyncNote"))}</div>
      <h3 class="set-heading">${esc(t("farmListTitle"))}</h3>
      <div class="farm-list" id="farmList"><p class="auth-empty">${esc(t("farmSaving"))}</p></div>
      <p class="rate-msg" id="farmListMsg" role="status"></p>
      <div class="dlg-actions auth-actions">
        <button type="button" class="ghost-btn danger" id="accLogout">${ICONS.logout} ${esc(t("authLogout"))}</button>
        <button type="button" class="ghost-btn" id="accLogoutAll">${ICONS.shield || ICONS.logout} ${esc(t("accLogoutAll"))}</button>
      </div>
      <p class="rate-msg" id="accMsg" role="status"></p>`;

    return {
      title: t("accTitle"),
      kicker: t("accKickerServer"),
      icon: "user",
      body,
      onMount(el) {
        const msg = el.querySelector("#accMsg");
        if (msg && accountFlash) {
          msg.textContent = accountFlash;
          accountFlash = "";
        }
        const listEl = el.querySelector("#farmList");
        const listMsg = el.querySelector("#farmListMsg");

        let farms = [];
        let farmsTotal = 0;
        const paintFarms = () => {
          listEl.innerHTML = savedListHtml(farms, farmRowHtml, farmsTotal, "farmEmpty");
        };
        const loadFarms = async ({ append = false } = {}) => {
          const offset = append ? farms.length : 0;
          const res = await apiRequest(`/api/user/farms?limit=${SAVED_PAGE_SIZE}&offset=${offset}`);
          if (!el.isConnected) return;
          if (res.ok && res.data) {
            const page = Array.isArray(res.data.farms) ? res.data.farms : [];
            farms = append ? farms.concat(page) : page;
            farmsTotal = Number.isFinite(Number(res.data.total)) ? Number(res.data.total) : farms.length;
            paintFarms();
          } else if (res.status === 401) {
            expireServerSession();
          } else if (!append || !farms.length) {
            listEl.innerHTML = `<p class="auth-empty">${esc(authResponseError(res, t("authErrNetwork")))}</p>`;
          }
        };
        loadFarms();

        listEl.addEventListener("click", async (event) => {
          const more = event.target.closest("[data-load-more]");
          if (more) {
            more.disabled = true;
            await loadFarms({ append: true });
            return;
          }
          const del = event.target.closest("[data-farm-delete]");
          if (!del) return;
          del.disabled = true;
          const res = await apiRequest(`/api/user/farms/${encodeURIComponent(del.dataset.farmDelete)}`, { method: "DELETE" });
          if (!el.isConnected) return;
          if (res.ok) {
            SFX.click();
            listMsg.classList.remove("err");
            listMsg.textContent = t("farmDeletedMsg");
            await loadFarms();
          } else if (res.status === 401) {
            expireServerSession();
          } else {
            del.disabled = false;
            listMsg.classList.add("err");
            listMsg.textContent = authResponseError(res, t("farmSaveFail"));
            SFX.error();
          }
        });

        el.querySelector("#accLogout").addEventListener("click", () => {
          SFX.click();
          logoutAccount({ flash: t("accSignedOut") });
          openPage("account");
        });
        const logoutAllBtn = el.querySelector("#accLogoutAll");
        if (logoutAllBtn) {
          logoutAllBtn.addEventListener("click", () => {
            SFX.click();
            logoutAllAccount({ flash: t("accSignedOutAll") });
            openPage("account");
          });
        }
      },
    };
  }

  /* ---- Guest / local views with Login / Register / Guest tabs ---- */
  const signIn = (data, message) => {
    writeStore(STORE_KEYS.account, data);
    accountFlash = message;
    openPage("account");
  };

  const existingProfileForm = acc ? `
    <form id="accountForm" class="dlg-form" novalidate>
      <div class="dlg-grid2">
        <div class="dlg-field">
          <label for="accName">${esc(t("accFullName"))}</label>
          <input id="accName" maxlength="60" placeholder="${esc(t("accNamePh"))}" value="${esc(acc.name || "")}" />
        </div>
        <div class="dlg-field">
          <label for="accPhone">${esc(t("accPhone"))}</label>
          <input id="accPhone" type="tel" maxlength="20" placeholder="${esc(t("accPhonePh"))}" value="${esc(acc.phone || "")}" />
        </div>
      </div>
      <div class="dlg-field">
        <label for="accVillage">${esc(t("accVillage"))}</label>
        <input id="accVillage" maxlength="80" placeholder="${esc(t("accVillagePh"))}" value="${esc(acc.village || "")}" />
      </div>
      <div class="dlg-actions">
        <button type="submit" class="dlg-btn">${ICONS.user} ${esc(t("accSave"))}</button>
        <button type="button" class="ghost-btn" id="accSignOut">${ICONS.logout} ${esc(t("accSignOut"))}</button>
      </div>
      <p class="rate-msg" id="accMsg" role="status"></p>
    </form>` : "";

  const body = !acc
    ? `
      <div class="auth-hero">
        <span class="auth-mark" aria-hidden="true">${ICONS.user}</span>
        <h3>${esc(t("accWelcomeTitle"))}</h3>
        <p>${esc(t("accWelcomeSub"))}</p>
      </div>
      ${authCardHtml({ withGuest: true })}
      <div class="dialog-note">${t("accNote")}</div>
      <p class="rate-msg" id="accMsg" role="status"></p>`
    : `
      <div id="accSummary">${profileCard(acc)}</div>
      ${existingProfileForm}
      <div class="auth-divider"><span>${esc(t("authLoginOrRegister"))}</span></div>
      ${authCardHtml({ withGuest: false })}
      <div class="dialog-note">${t("accNote")}</div>`;

  return {
    title: t("accTitle"),
    kicker: acc ? t("accKickerSignedIn") : t("accKicker"),
    icon: "user",
    body,
    onMount(el) {
      const msg = el.querySelector("#accMsg");
      if (msg && accountFlash) {
        msg.textContent = accountFlash;
        accountFlash = "";
      }
      const card = el.querySelector("#authCard");

      const clearErrors = () => {
        el.querySelectorAll(".auth-field-err").forEach((p) => { p.textContent = ""; });
        if (card) card.querySelectorAll("input").forEach((i) => i.classList.remove("invalid"));
      };
      /* Show one panel of the auth card: "login" | "register" | "guest". */
      const showPanel = (panel) => {
        let target = panel === "register" ? "register" : panel === "guest" ? "guest" : "login";
        if (target === "guest" && !(card && card.querySelector("#authGuestPanel"))) target = "login";
        authTab = target;
        if (!card) return;
        card.querySelectorAll("[data-auth-tab]").forEach((b) => {
          const on = b.dataset.authTab === target;
          b.classList.toggle("on", on);
          b.setAttribute("aria-selected", String(on));
        });
        card.querySelectorAll("[data-auth-form]").forEach((f) => { f.hidden = f.dataset.authForm !== target; });
      };
      const failField = (input, errEl, text) => {
        if (input) input.classList.add("invalid");
        if (errEl) errEl.textContent = text;
      };

      // Cache the profile (tokens arrive only as HttpOnly cookies) and switch
      // the dashboard to the account's saved preferences.
      const completeAuth = (data) => {
        authTab = "login";
        stashServerUser(data.user);
        bumpSessionEpoch();
        SFX.coin();
        // Saved preferences load right away; the account's default preset
        // becomes the active soil preset and refreshes the recommendations.
        const presetApplied = applyServerPreferences(data.user, { applyPreset: true });
        if (presetApplied) recommend();
        // Round 10: unlock the animal planner and refresh it if that view is open.
        renderAnimalView();
        if (state.view === "animal") recommendAnimal();
        if (state.animalDrawerOpen) renderAnimalDrawer();
        // Round 11: load the account's custom crops and animals.
        loadCustomData();
        accountFlash = t("authWelcome", { name: data.user.name });
        openPage("account");
      };

      if (card) {
        showPanel(authTab);
        card.addEventListener("click", (event) => {
          const tabBtn = event.target.closest("[data-auth-tab]");
          if (!tabBtn) return;
          SFX.click();
          clearErrors();
          showPanel(tabBtn.dataset.authTab);
        });
        // Typing clears the inline error on that field.
        card.addEventListener("input", (event) => {
          const input = event.target.closest ? event.target.closest("input") : null;
          if (!input) return;
          input.classList.remove("invalid");
          const err = input.parentElement ? input.parentElement.querySelector(".auth-field-err") : null;
          if (err) err.textContent = "";
        });

        const loginForm = card.querySelector("#authLoginForm");
        loginForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (loginForm.dataset.busy === "1") return;
          clearErrors();
          const idEl = card.querySelector("#authIdentifier");
          const passEl = card.querySelector("#authLoginPass");
          const idErr = card.querySelector("#authIdentifierErr");
          const passErr = card.querySelector("#authLoginPassErr");
          const genErr = loginForm.querySelector("[data-auth-general]");
          const identifier = idEl.value.trim();
          const password = passEl.value;
          let firstBad = null;
          if (!identifier) {
            failField(idEl, idErr, t("authErrIdentifier"));
            firstBad = firstBad || idEl;
          }
          if (!password) {
            failField(passEl, passErr, t("authErrPassRequired"));
            firstBad = firstBad || passEl;
          }
          if (firstBad) {
            SFX.error();
            firstBad.focus();
            return;
          }
          loginForm.dataset.busy = "1";
          const btn = loginForm.querySelector('button[type="submit"]');
          const label = btn.querySelector("span");
          btn.disabled = true;
          label.textContent = t("authSigningIn");
          const res = await apiRequest("/api/auth/login", { method: "POST", body: { identifier, password }, skipAuthRefresh: true });
          if (!el.isConnected) return;
          delete loginForm.dataset.busy;
          btn.disabled = false;
          label.textContent = t("authLoginBtn");
          if (res.ok && res.data && res.data.user) {
            completeAuth(res.data);
            return;
          }
          SFX.error();
          genErr.textContent = res.status === 401
            ? t("authErrCredentials")
            : authResponseError(res, t("authErrCredentials"));
          passEl.focus();
        });

        const regForm = card.querySelector("#authRegisterForm");
        regForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (regForm.dataset.busy === "1") return;
          clearErrors();
          const nameEl = card.querySelector("#authName");
          const passEl = card.querySelector("#authPassword");
          const confEl = card.querySelector("#authConfirm");
          const nameErr = card.querySelector("#authNameErr");
          const passErr = card.querySelector("#authPasswordErr");
          const confErr = card.querySelector("#authConfirmErr");
          const genErr = regForm.querySelector("[data-auth-general]");
          const name = nameEl.value.trim();
          const password = passEl.value;
          const confirm = confEl.value;
          let firstBad = null;
          const mark = (input, errEl, text) => {
            failField(input, errEl, text);
            firstBad = firstBad || input;
          };
          if (name.length < 2 || name.length > 40) mark(nameEl, nameErr, t("authErrName"));
          // Round 13 strong-password policy (mirrors the server): 8..72 chars
          // with at least one letter and one number.
          if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
            mark(passEl, passErr, t("authErrPass"));
          }
          if (!confirm || confirm !== password) mark(confEl, confErr, t("authErrMatch"));
          if (firstBad) {
            SFX.error();
            firstBad.focus();
            return;
          }
          regForm.dataset.busy = "1";
          const btn = regForm.querySelector('button[type="submit"]');
          const label = btn.querySelector("span");
          btn.disabled = true;
          label.textContent = t("authCreating");
          const res = await apiRequest("/api/auth/register", {
            method: "POST",
            // Carry the guest's current preferences into the new account.
            body: { name, password, ...currentPrefsPayload() },
            skipAuthRefresh: true,
          });
          if (!el.isConnected) return;
          delete regForm.dataset.busy;
          btn.disabled = false;
          label.textContent = t("authRegisterBtn");
          if (res.ok && res.data && res.data.user) {
            // Session cookies are set by the response — no email/OTP step.
            regForm.reset();
            completeAuth(res.data);
            return;
          }
          SFX.error();
          const detail = res.data && typeof res.data.detail === "string" ? res.data.detail : "";
          const low = detail.toLowerCase();
          if (/name/.test(low) && /taken|characters/.test(low)) {
            failField(nameEl, nameErr, detail);
            nameEl.focus();
          } else if (/password/.test(low)) {
            failField(passEl, passErr, detail);
            passEl.focus();
          } else if (res.status === 422 && Array.isArray(res.data && res.data.detail)) {
            // Pydantic payload errors: route to the matching field.
            const locs = res.data.detail.map((d) => ((d && d.loc) || []).join("."));
            if (locs.some((l) => l.endsWith("name"))) {
              failField(nameEl, nameErr, t("authErrName"));
              nameEl.focus();
            } else if (locs.some((l) => l.endsWith("password"))) {
              failField(passEl, passErr, t("authErrPass"));
              passEl.focus();
            } else {
              genErr.textContent = t("authErrNetwork");
            }
          } else {
            genErr.textContent = authResponseError(res, t("authErrNetwork"));
          }
        });

        const guestBtn = card.querySelector("#accGuest");
        if (guestBtn) {
          guestBtn.addEventListener("click", () => {
            SFX.coin();
            signIn({
              name: "", phone: "", village: "",
              provider: "guest", signedInAt: new Date().toISOString(),
            }, t("accSignedIn"));
          });
        }
      }

      if (!acc) return;

      // Local / guest profile editing (stays on this device); old Google-demo
      // profiles saved in this browser still render and remain editable.
      const form = el.querySelector("#accountForm");
      const fields = {
        name: el.querySelector("#accName"),
        phone: el.querySelector("#accPhone"),
        village: el.querySelector("#accVillage"),
      };
      const isGoogle = info.provider === "google";

      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const data = {
          ...acc,
          name: fields.name.value.trim(),
          phone: fields.phone.value.trim(),
          village: fields.village.value.trim(),
          provider: info.provider,
        };
        if (!data.name && !data.phone && !data.village && !isGoogle) {
          msg.textContent = t("accNeedName");
          SFX.error();
          fields.name.focus();
          return;
        }
        if (data.name.length > 60 || data.phone.length > 20 || data.village.length > 80) {
          msg.textContent = t("accTooLong");
          SFX.error();
          return;
        }
        writeStore(STORE_KEYS.account, data);
        const summary = el.querySelector("#accSummary");
        if (summary) summary.innerHTML = profileCard(data);
        SFX.coin();
        msg.textContent = t("accSaved");
      });

      el.querySelector("#accSignOut").addEventListener("click", () => {
        try {
          localStorage.removeItem(STORE_KEYS.account);
        } catch {
          /* storage unavailable */
        }
        SFX.click();
        accountFlash = t("accSignedOut");
        openPage("account");
      });
    },
  };
}

/* Put every soil & economics slider back to the starting preset. */
function resetSliders() {
  const wantedIdx = presetData.findIndex((p) => p && p.name === prefState.defaultPreset);
  const start = presetData[wantedIdx >= 0 ? wantedIdx : 0];
  state.plotSize = 1;
  writePlotSize(1);
  state.rotationApplied = null;
  syncPlotSize();
  state.advanced = {
    ...DEFAULT_ADVANCED,
    irrigation_mm: start && start.soil && start.soil.irrigation_mm !== undefined
      ? Number(start.soil.irrigation_mm)
      : 0,
  };
  if (start) {
    setSoil(start.soil);
    state.activePreset = wantedIdx >= 0 ? wantedIdx : 0;
    renderPresets();
  } else {
    setSoil(DEFAULT_SOIL);
  }
  syncAdvanced();
  recommend();
  // Round 10: livestock sliders go back to the current animal type's defaults.
  resetAnimalSliders({ run: false });
  if (state.view === "animal" && animalSignedIn()) recommendAnimal();
}

/* Settings: animated background, sliders reset and local data. Language,
   units, area unit, money format, sound and music all live in the ☰ menu. */
function settingsPage() {
  const videoOn = videoPrefOn();
  const videoRow = `
    <button type="button" class="setting-row ${videoOn ? "on" : ""}" data-video-toggle
            role="switch" aria-checked="${videoOn}">
      <span class="set-ico" aria-hidden="true">${ICONS.video}</span>
      <span class="set-copy"><b>${esc(t("setVideo"))}</b><small>${esc(t("setVideoDesc"))}</small></span>
      <span class="menu-switch" aria-hidden="true"></span>
    </button>`;

  const body = `
    <h3 class="set-heading">${esc(t("setExperience"))}</h3>
    ${videoRow}
    <h3 class="set-heading">${esc(t("setDataTitle"))}</h3>
    <div class="set-card">
      <span class="set-ico" aria-hidden="true">${ICONS.refresh}</span>
      <span class="set-copy"><b>${esc(t("setResetSliders"))}</b><small>${esc(t("setResetSlidersDesc"))}</small></span>
      <button type="button" class="ghost-btn" data-reset-sliders>${esc(t("setResetBtn"))}</button>
    </div>
    <div class="set-card">
      <span class="set-ico danger" aria-hidden="true">${ICONS.trash}</span>
      <span class="set-copy"><b>${esc(t("setLocalTitle"))}</b><small>${esc(t("setClearDesc"))}</small></span>
      <button type="button" class="ghost-btn danger" data-clear-data>${esc(t("setClear"))}</button>
    </div>
    <p class="rate-msg" id="setMsg" role="status"></p>
    <p class="set-note">${esc(t("setLocalP"))}</p>
    <div class="dialog-note">${t("setNote")}</div>`;

  return {
    title: t("setTitle"),
    kicker: t("setKicker"),
    icon: "settings",
    body,
    onMount(el) {
      syncMenuToggles();
      syncVideoToggle();
      syncUnits();

      el.querySelector("[data-reset-sliders]").addEventListener("click", () => {
        resetSliders();
        SFX.coin();
        const liveMsg = $("infoBody") ? $("infoBody").querySelector("#setMsg") : null;
        if (liveMsg) liveMsg.textContent = t("setSlidersReset");
      });

      el.querySelector("[data-clear-data]").addEventListener("click", () => {
        // Round 13: clearing local data also signs out — revoke the server
        // session (best effort) and drop the cached profile/cookies state.
        if (serverSignedIn()) {
          logoutAccount();
          accountFlash = "";
        }
        // Reset audio + video preferences to their defaults (music is ON).
        if (window.Music) {
          if (!Music.isPlaying() && Music.start) Music.start();
          if (Music.resetVolume) Music.resetVolume();
        }
        if (window.SFX) {
          if (!SFX.isEnabled()) SFX.toggle(); // back to default on
          if (SFX.resetVolume) SFX.resetVolume();
        }
        if (!videoPrefOn()) {
          setVideoPref(true);
          window.dispatchEvent(new CustomEvent("cropwise:videopref"));
        }
        currentUnits = "metric";
        currentArea = "ha";
        currentMoney = "lakh";
        prefState.defaultPreset = "";
        cancelPrefsSync();
        try {
          Object.keys(localStorage)
            .filter((k) => k.startsWith("cropwise-"))
            .forEach((k) => localStorage.removeItem(k));
        } catch {
          /* storage unavailable */
        }
        // Language, units, area and money were cleared too — rebuild the page
        // (and the open dialog) so every label reflects the defaults again.
        currentLang = "en";
        resetCustomData();
        resetAnimalSliders({ run: false });
        clearAnimalResults();
        applyI18n();
        syncMenuToggles();
        syncVideoToggle();
        syncUnits();
        syncArea();
        syncMoney();
        const liveMsg = $("infoBody") ? $("infoBody").querySelector("#setMsg") : null;
        if (liveMsg) liveMsg.textContent = t("setCleared");
        SFX.coin();
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Export / share report                                               */
/* ------------------------------------------------------------------ */
function reportDate() {
  const d = new Date();
  try {
    return d.toLocaleString(currentLang === "en" ? "en-IN" : currentLang, {
      dateStyle: "medium", timeStyle: "short",
    });
  } catch {
    return d.toLocaleString();
  }
}

/* Plain-text snapshot of the last recommendation run (inputs are the exact
   values that were sent to the API, in the currently selected display units). */
function buildReportText() {
  // Round 10: the ☰ Report entry exports the active view's latest results.
  if (state.view === "animal") return buildAnimalReportText();
  const snap = state.last;
  if (!snap || !snap.recommendations || !snap.recommendations.length) return "";
  const d = snap.diagnosis || {};
  const soil = snap.soil || state.soil;
  const adv = snap.advanced || state.advanced;
  const recs = snap.recommendations;
  const focus = fmtWeight(Number(adv.profit_weight));

  const L = [];
  L.push(t("metaTitle"));
  L.push(`${t("reportGenerated")}: ${reportDate()}`);
  L.push("");
  L.push(`== ${t("reportInputs")} ==`);
  FIELDS.forEach((f) => {
    L.push(`${t(f.labelKey)}: ${fmtSoilValue(f, soil[f.key])} ${soilUnitLabel(f)}`.trim());
  });
  L.push(`${t("plannedIrrigation")}: ${fmtIrrigation(Number(adv.irrigation_mm) || 0)}`);
  L.push(`${t("previousCrop")}: ${adv.previous_crop ? cropLabel(adv.previous_crop) : t("none")}`);
  L.push(`${t("marketOutlook")}: ${fmtMarket(Number(adv.market_pressure) || 0)}`);
  L.push(`${t("rankingFocus")}: ${focus}`);
  L.push("");
  L.push(`== ${t("diagTitle")} ==`);
  const score = Math.round(Number(d.fertility_score) * 100);
  const tone = fertilityTone(d.fertility_label);
  L.push(`${t("diagFertilityIndex")}: ${labelFertility(d.fertility_label)} (${t("indexOf", { score })}) — ${t(verdictKeyFor(tone))}`);
  L.push(`${t("phStatus")}: ${labelPhStatus(d.ph_status)} (${t("soilPhIs", { v: Number(soil.ph).toFixed(1) })})`);
  L.push(`${t("limitingNutrient")}: ${labelNutrient(d.limiting_nutrient)}`);
  (d.notes || []).forEach((n) => L.push(`- ${localizeNote(n)}`));
  L.push("");
  L.push(`== ${t("reportRecs")} ==`);
  recs.forEach((r, i) => {
    L.push(`${i + 1}. ${cropLabel(r.crop)} — ${t("scoreSummary", {
      score: Number(r.score).toFixed(3),
      fit: (r.suitability * 100).toFixed(1),
      rot: Number(r.rotation_penalty).toFixed(2),
      focus,
    })}`);
    L.push(`   ${t("expectedValue")}: ${areaMoney(r.expected_value)} ${t(areaPerKey())} · ${t("netProfit")}: ${areaMoney(r.expected_profit)} ${t(areaPerKey())} · ${t("inputCost")}: ${areaMoney(r.input_cost)} ${t(areaPerKey())}`);
    const water = isImperial()
      ? t("neededIn", { n: fmtWater(r.water_need_mm) })
      : t("neededMm", { n: num(r.water_need_mm) });
    L.push(`   ${t("waterCoverage")}: ${pct(r.water_coverage)} ${water}`);
    (r.warnings || []).forEach((w) => {
      const fix = warningFix(w);
      L.push(`   ! ${localizeWarning(w)}${fix ? ` → ${t("solutionLabel")}: ${fix}` : ""}`);
    });
  });
  L.push("");
  L.push(t("reportNote"));
  return L.join("\n");
}

/* Standalone, self-contained HTML document for the downloaded report. */
function buildReportHtml(text) {
  const lines = text.split("\n").slice(1);
  const rows = lines.map((line) => {
    const heading = line.match(/^== (.+) ==$/);
    if (heading) return `<h2>${esc(heading[1])}</h2>`;
    if (!line) return "";
    return `<p>${esc(line)}</p>`;
  }).join("\n");
  return `<!DOCTYPE html>
<html lang="${esc(currentLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(t("metaTitle"))}</title>
<style>
  body { font-family: Poppins, "Segoe UI", system-ui, sans-serif; max-width: 780px; margin: 32px auto; padding: 0 20px; color: #0f172a; line-height: 1.55; }
  h1 { margin: 0 0 4px; font-size: 22px; color: #14532d; }
  h2 { margin: 24px 0 8px; font-size: 12px; letter-spacing: 0.1em; text-transform: uppercase; color: #15803d; border-bottom: 1px solid #bbf7d0; padding-bottom: 4px; }
  p { margin: 3px 0; font-size: 12.5px; white-space: pre-wrap; }
  @media print { body { margin: 12mm auto; } }
</style>
</head>
<body>
<h1>${esc(t("metaTitle"))}</h1>
${rows}
</body>
</html>
`;
}

function downloadReport() {
  const text = buildReportText();
  if (!text) return false;
  try {
    const blob = new Blob([buildReportHtml(text)], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const a = document.createElement("a");
    a.href = url;
    a.download = `cropwise-report-${stamp}.html`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  } catch {
    return false;
  }
}

/* Web Share API when the browser/device offers it, otherwise copy instead. */
async function shareReport() {
  const text = buildReportText();
  if (!text) return "nodata";
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: t("metaTitle"), text });
      return "shared";
    } catch (err) {
      if (err && err.name === "AbortError") return "cancelled";
      /* fall through to copy */
    }
  }
  const ok = await copyText(text);
  return ok ? "copied" : "failed";
}

function reportPage() {
  const text = buildReportText();
  if (!text) {
    return {
      title: t("menu_report"),
      kicker: t("reportKicker"),
      icon: "share",
      body: `<div class="dialog-note warn">${esc(t("reportNoData"))}</div>`,
    };
  }
  const body = `
    <p>${esc(t("reportIntro"))}</p>
    <div class="report-preview-wrap">
      <div class="report-preview-head">
        <span>${esc(t("reportPreview"))}</span>
        <span class="report-stamp">${esc(t("reportGenerated"))}: ${esc(reportDate())}</span>
      </div>
      <pre class="report-preview" id="reportPreview" tabindex="0">${esc(text)}</pre>
    </div>
    <div class="dlg-actions report-actions">
      <button type="button" class="dlg-btn" id="reportCopy">${ICONS.copy} ${esc(t("reportCopy"))}</button>
      <button type="button" class="ghost-btn" id="reportShare">${ICONS.share} ${esc(t("reportShare"))}</button>
      <button type="button" class="ghost-btn" id="reportDownload">${ICONS.download} ${esc(t("reportDownload"))}</button>
    </div>
    <p class="rate-msg" id="reportMsg" role="status"></p>
    <div class="dialog-note">${esc(t("reportNote"))}</div>`;

  return {
    title: t("menu_report"),
    kicker: t("reportKicker"),
    icon: "share",
    body,
    onMount(el) {
      const msg = el.querySelector("#reportMsg");
      const say = (text, ok = true) => {
        msg.textContent = text;
        msg.classList.toggle("err", !ok);
      };

      el.querySelector("#reportCopy").addEventListener("click", async () => {
        const ok = await copyText(buildReportText());
        say(ok ? t("reportCopied") : t("reportCopyFail"), ok);
        if (ok) SFX.coin();
        else SFX.error();
      });

      el.querySelector("#reportShare").addEventListener("click", async () => {
        const res = await shareReport();
        if (res === "cancelled") return;
        if (res === "shared") { say(t("reportShared")); SFX.coin(); }
        else if (res === "copied") { say(t("reportSharedCopy")); SFX.coin(); }
        else if (res === "failed") { say(t("reportShareFail"), false); SFX.error(); }
        else { say(t("reportNoData"), false); SFX.error(); }
      });

      el.querySelector("#reportDownload").addEventListener("click", () => {
        const ok = downloadReport();
        say(ok ? t("reportDownloaded") : t("reportShareFail"), ok);
        if (ok) SFX.coin();
        else SFX.error();
      });
    },
  };
}

function messagePage() {
  const acc = readStore(STORE_KEYS.account, {}) || {};
  const topics = ["topic_general", "topic_bug", "topic_feedback", "topic_partner", "topic_other"]
    .map((key) => t(key));
  const body = `
    <p>${esc(t("msgIntro"))}</p>
    <form id="msgForm" class="dlg-form" novalidate>
      <div class="dlg-grid2">
        <div class="dlg-field">
          <label for="msgName">${esc(t("msgName"))}</label>
          <input id="msgName" maxlength="60" placeholder="${esc(t("msgNamePh"))}" value="${esc(acc.name || "")}" />
        </div>
        <div class="dlg-field">
          <label for="msgEmail">${esc(t("msgEmail"))}</label>
          <input id="msgEmail" type="email" maxlength="120" placeholder="${esc(t("msgEmailPh"))}" />
        </div>
      </div>
      <div class="dlg-field">
        <label for="msgTopic">${esc(t("msgTopic"))}</label>
        <select id="msgTopic">${topics.map((topic) => `<option>${esc(topic)}</option>`).join("")}</select>
      </div>
      <div class="dlg-field">
        <label for="msgText">${esc(t("msgText"))}</label>
        <textarea id="msgText" maxlength="2000" placeholder="${esc(t("msgTextPh"))}"></textarea>
      </div>
      <div class="dlg-actions">
        <button type="submit" class="dlg-btn">${ICONS.message} ${esc(t("msgSend"))}</button>
        <a class="ghost-btn" href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
      </div>
      <p class="rate-msg" id="msgStatus" role="status"></p>
    </form>
    <div class="dialog-note">${t("msgNote", { email: SUPPORT_EMAIL })}</div>`;

  return {
    title: t("msgTitle"),
    kicker: t("msgKicker"),
    icon: "message",
    body,
    onMount(el) {
      const form = el.querySelector("#msgForm");
      const status = el.querySelector("#msgStatus");
      const nameEl = el.querySelector("#msgName");
      const emailEl = el.querySelector("#msgEmail");
      const topicEl = el.querySelector("#msgTopic");
      const textEl = el.querySelector("#msgText");

      const fail = (text, focusEl) => {
        status.style.color = "var(--amber)";
        status.textContent = text;
        SFX.error();
        if (focusEl) focusEl.focus();
      };

      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const name = nameEl.value.trim();
        const email = emailEl.value.trim();
        const topic = topicEl.value;
        const text = textEl.value.trim();

        if (!text) return fail(t("msgErrEmpty"), textEl);
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return fail(t("msgErrEmail"), emailEl);
        }

        const entry = { name, email, topic, message: text, at: new Date().toISOString() };
        const saved = readStore(STORE_KEYS.messages, []);
        const list = Array.isArray(saved) ? saved : [];
        list.push(entry);
        writeStore(STORE_KEYS.messages, list.slice(-20));

        const subject = `[TerraHerd] ${topic}`;
        const lines = [text, "", `— ${name || "TerraHerd"}${email ? ` (${email})` : ""}`];
        const href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
        status.style.color = "";
        status.innerHTML = `${esc(t("msgSavedPre"))} <a href="${href}">${esc(t("msgDraftLink"))}</a> ${esc(t("msgSavedPost"))}`;
        SFX.coin();
      });
    },
  };
}

function callPage() {
  const tel = SUPPORT_PHONE.replace(/[^\d+]/g, "");
  const body = `
    <p>${esc(t("callIntro"))}</p>
    <div class="call-card">
      <span class="call-ico">${ICONS.phone}</span>
      <div>
        <div class="call-num">${SUPPORT_PHONE}</div>
        <div class="call-sub">${esc(t("callHours"))}</div>
      </div>
    </div>
    <div class="dlg-actions">
      <a class="dlg-btn" href="tel:${tel}">${ICONS.phone} ${esc(t("callNow"))}</a>
      <button type="button" class="ghost-btn" id="copyPhone">${esc(t("callCopy"))}</button>
      <span class="rate-msg" id="callMsg" role="status"></span>
    </div>
    <div class="dialog-note">${t("callNote")}</div>`;

  return {
    title: t("callTitle"),
    kicker: t("callKicker"),
    icon: "phone",
    body,
    onMount(el) {
      const msg = el.querySelector("#callMsg");
      el.querySelector("#copyPhone").addEventListener("click", async () => {
        const ok = await copyText(SUPPORT_PHONE);
        msg.textContent = ok ? t("callCopied") : t("callCopyFail");
        if (ok) SFX.coin();
        else SFX.error();
      });
    },
  };
}

function ratePage() {
  const saved = Number(readStore(STORE_KEYS.rating, 0)) || 0;
  const starLabel = (n) => (n === 1 ? t("starOne") : t("starMany", { n }));
  const stars = [1, 2, 3, 4, 5]
    .map((n) => `<button type="button" class="rate-star" data-star="${n}"
        aria-label="${esc(starLabel(n))}" title="${esc(starLabel(n))}">${ICONS.star}</button>`)
    .join("");
  const body = `
    <p>${esc(t("rateIntro"))}</p>
    <div class="rate-stars" role="group" aria-label="${esc(t("rateAria"))}">${stars}</div>
    <div class="rate-msg" id="rateMsg" role="status"></div>
    <div class="dialog-note">${t("rateNote")}</div>`;

  return {
    title: t("rateTitle"),
    kicker: t("rateKicker"),
    icon: "star",
    body,
    onMount(el) {
      const buttons = [...el.querySelectorAll(".rate-star")];
      const msg = el.querySelector("#rateMsg");
      let rating = saved;
      const paint = () => buttons.forEach((b) => b.classList.toggle("on", Number(b.dataset.star) <= rating));
      paint();
      if (rating) msg.textContent = t("rateSaved", { n: rating });

      buttons.forEach((btn) => {
        btn.addEventListener("click", () => {
          rating = Number(btn.dataset.star);
          writeStore(STORE_KEYS.rating, rating);
          paint();
          SFX.coin();
          msg.textContent =
            rating === 5
              ? t("rate5")
              : rating >= 4
                ? t("rate4")
                : t("rateLow");
        });
      });
    },
  };
}

/* Legal documents stay in English; show a short note in the active language. */
function legalNoteHtml() {
  return currentLang === "en"
    ? ""
    : `<div class="dialog-note legal-note">${esc(t("legalEnglishNote"))}</div>`;
}

function termsPage() {
  const body = `${legalNoteHtml()}
    <p><b>Last updated:</b> ${TERMS_DATE}</p>
    <p>Welcome to TerraHerd. By using this app you agree to these terms. If you do not agree, please do not use it.</p>
    <h3>1. What TerraHerd is</h3>
    <p>TerraHerd is a decision-support demo that pairs a machine-learning crop suitability model with an economic layer — expected value, net profit, water balance and crop rotation — and a simple livestock planner with yield, feed ration, vaccination timeline and profit estimates. It was built for the Doomsnight 2026 ML Sprint as a practice project.</p>
    <h3>2. Not professional advice</h3>
    <p>Recommendations, yields, prices, water needs and profits are estimates generated from a public dataset, indicative Indian reference values and the per-unit figures you enter for custom animals. They are not agronomic, financial, veterinary or legal advice. Always confirm soil tests, seed choice, input prices and local mandi rates with your agriculture extension officer before acting.</p>
    <h3>3. Acceptable use</h3>
    <ul>
      <li>Use TerraHerd for personal, educational or research purposes.</li>
      <li>Do not disrupt the service, probe it for vulnerabilities without permission, or present it as your own work.</li>
      <li>Do not rely on it as the only basis for financial, crop or livestock decisions — the animal-farm estimates are indicative planning figures and the vaccination timeline is not veterinary advice. Confirm vaccination and treatment schedules with a qualified local veterinarian.</li>
    </ul>
    <h3>4. Accounts &amp; your data</h3>
    <p>No account is required for the Crop Farm planner. You may optionally create a TerraHerd account (name and password only — we do not ask for an email address) to sync preferences and save crop farms, animal farms, custom crops and custom animals; passwords are stored only as bcrypt hashes, and preferences, saved crop farms, saved animal farms and custom entries are kept in the app's local SQLite database. Using the Animal Farm planner or adding custom entries requires an account. Guest profiles, ratings and help messages stay in your browser. See the Privacy Policy for details.</p>
    <h3>5. Intellectual property</h3>
    <p>The TerraHerd code is released under the MIT License. Third-party libraries, the dataset, the Poppins typeface and the placeholder background footage are listed under About → Licences.</p>
    <h3>6. Disclaimer &amp; liability</h3>
    <p>The app is provided “as is”, without warranties of any kind. To the fullest extent permitted by law, TerraHerd's authors are not liable for any loss, crop failure or lost profit arising from use of the app or reliance on its numbers.</p>
    <h3>7. Changes</h3>
    <p>These terms may be updated as the app evolves; the “last updated” date above will change. Continued use after a change means you accept the revised terms.</p>
    <h3>8. Contact</h3>
    <p>Questions about these terms? Write to <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> or use Help → Message.</p>`;

  return { title: t("menu_terms"), kicker: t("kickerTerms"), icon: "doc", body };
}

function privacyPage() {
  const body = `${legalNoteHtml()}
    <p><b>Last updated:</b> ${TERMS_DATE}</p>
    <p>TerraHerd is designed to collect as little as possible. This policy explains what stays on your device and what leaves it.</p>
    <h3>What we do not collect</h3>
    <ul>
      <li>No analytics, advertising SDKs or tracking pixels. The only cookies are the strictly necessary TerraHerd session cookies described below.</li>
      <li>No third-party sign-in or tracking. Creating an account is optional — you can keep using TerraHerd as a guest.</li>
      <li>Without an account, your soil and climate readings are sent to the TerraHerd API that serves this page only to compute crop recommendations and are not stored.</li>
      <li>The Animal Farm planner needs a signed-in account: its livestock inputs are sent to the authenticated TerraHerd API only to compute the yield, feed-ration, vaccination and profit estimates, and are not stored unless you save the animal farm.</li>
    </ul>
    <h3>If you create an account (optional)</h3>
    <ul>
      <li><b>Account record</b> — your name and a bcrypt hash of your password (never the password itself). No email address is collected.</li>
      <li><b>No email or verification codes</b> — registration asks only for a name and a password. The account record stores an internal placeholder identifier (not a mailbox) in the legacy address column, and we never send verification codes or account emails.</li>
      <li><b>Preferences</b> — language, unit system, area unit, money format, default preset, sound, music and animated-background choices, so they follow you across devices.</li>
      <li><b>Saved crop farms</b> — the farms you save with <i>Save Current Farm</i>: soil N, P, K, pH, temperature, humidity, rainfall, previous crop and planned irrigation.</li>
      <li><b>Saved animal farms</b> — the livestock plans you save with <i>Save / Load Animal Farm</i>: farm name, animal type, herd size, shed area, daily feed budget, water supply, temperature and the estimated monthly profit.</li>
      <li><b>Custom crops</b> — the entries you add with <i>+ Add Crop</i>: name, category, water need, cycle length, ideal pH range and estimated profit per hectare.</li>
      <li><b>Custom animals</b> — the entries you add with <i>+ Add Animal</i>: name, category, daily feed cost, daily water need, shed area per unit and estimated monthly profit per unit.</li>
      <li>Signing in creates a server-side session: a short-lived signed access token in an HttpOnly cookie, a rotating refresh token (stored server-side only as a SHA-256 hash) in an HttpOnly cookie, and a readable anti-forgery (CSRF) cookie that is echoed in a request header on changes. No token is ever kept in localStorage.</li>
      <li>These are stored in the app's local SQLite database (<code>cropwise.db</code>) and are used only to sign you in, sync preferences and show your saved crop farms, animal farms, custom crops and custom animals. Logging out revokes the session on the server, and “Log out all devices” revokes every session of your account.</li>
    </ul>
    <h3>Stored in your browser</h3>
    <ul>
      <li><b>cropwise-account</b> — your profile (name, phone, village or district) or the cached profile of a signed-in account (never a token).</li>
      <li><b>cw_access</b>, <b>cw_refresh</b>, <b>cw_csrf</b> — session cookies: the HttpOnly access and refresh cookies and the readable CSRF cookie. They are removed when you log out, and older builds' <b>cropwise-token</b> localStorage entry is deleted automatically.</li>
      <li><b>cropwise-rating</b> — the star rating you give under About → Rate us.</li>
      <li><b>cropwise-messages</b> — copies of notes you write under Help → Message (last 20).</li>
      <li><b>cropwise-sfx</b>, <b>cropwise-music</b>, <b>cropwise-video</b>, <b>cropwise-lang</b> — your Sound, Music, Animated background (On / Static) and Language preferences.</li>
      <li><b>cropwise-units</b>, <b>cropwise-area-unit</b>, <b>cropwise-money</b> — your Metric / Imperial choice, land unit (ha / acre / bigha) and money format (₹ Lakh / ₹ Full).</li>
      <li><b>cropwise-sfx-volume</b>, <b>cropwise-music-volume</b> — the volume levels (0–100) you choose for sound effects and music.</li>
    </ul>
    <p>These live in your browser's localStorage on this device only. Erase them at any time with Reset to defaults in the ☰ menu, Clear cache &amp; local data in Settings, or your browser's site-data controls.</p>
    <h3>Messages and calls</h3>
    <p>Help → Message only prepares an email draft; nothing is transmitted until you send it from your own mail app. If you email or call us, we receive your details and use them only to respond.</p>
    <h3>Third parties</h3>
    <ul>
      <li><b>Google Fonts</b> — the Poppins and Silkscreen typefaces and the Noto Sans script fallbacks (Devanagari, Bengali, Tamil, Telugu, Gujarati, Kannada, Arabic) are loaded from fonts.googleapis.com, which receives your IP address and browser details. Offline, TerraHerd falls back to system fonts.</li>
      <li><b>Background video, sprites and audio</b> — served or generated by this site; they make no external requests.</li>
      <li>No other third-party requests are made.</li>
    </ul>
    <h3>Children</h3>
    <p>TerraHerd is intended for farmers, students and researchers and is not directed at children under 13.</p>
    <h3>Your choices</h3>
    <p>Use the ☰ menu to switch the animated background to Static, turn sound effects or music on/off, change their volumes, pick the interface language, land unit or money format, and to reset preferences to their defaults. Settings → Reset sliders restores the soil inputs, and Settings → Clear cache &amp; local data erases everything TerraHerd has stored locally.</p>
    <h3>Changes</h3>
    <p>If this policy changes, the “last updated” date above will change and material changes will be noted in the app.</p>
    <h3>Contact</h3>
    <p>Privacy questions: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>`;

  return { title: t("menu_privacy"), kicker: t("kickerPrivacy"), icon: "shield", body };
}

function licencesPage() {
  const body = `${legalNoteHtml()}
    <p>TerraHerd is built with open-source software, a public dataset and a few hand-made assets. Here is everything that goes into it.</p>
    <h3>TerraHerd</h3>
    <ul>
      <li><b>Application code, interface, pixel crop sprites, music and sound effects</b> — MIT License © 2026 TerraHerd (see <code>LICENSE</code>). Music, SFX and sprites are generated in code; no third-party audio or image assets are used for them.</li>
    </ul>
    <h3>Machine learning &amp; API</h3>
    <ul>
      <li><b>scikit-learn, NumPy, pandas, SciPy, joblib</b> — BSD-3-Clause</li>
      <li><b>FastAPI, Pydantic</b> — MIT</li>
      <li><b>Uvicorn</b> — BSD-3-Clause</li>
      <li><b>PyJWT</b> — MIT; <b>passlib</b> — BSD-3-Clause; <b>bcrypt</b> — Apache-2.0 (account tokens and password hashing)</li>
      <li><b>SQLite</b> — public domain (local accounts, preferences and saved farms)</li>
      <li><b>python-dotenv</b> — BSD-3-Clause (loads <code>SECRET_KEY</code> and optional settings from <code>.env</code>)</li>
      <li><b>pytest, HTTPX</b> — MIT / BSD-3-Clause (development and testing only)</li>
    </ul>
    <h3>Dataset</h3>
    <ul>
      <li><b>Crop Recommendation Dataset</b> — 2,200 rows, 22 crops, 7 features. Downloaded by <code>scripts/fetch_data.py</code> from public mirrors of the dataset published by Atharva Ingle on Kaggle, where it is listed under Apache 2.0. Check the upstream page for the current terms.</li>
    </ul>
    <h3>Typeface</h3>
    <ul>
      <li><b>Poppins</b> by Indian Type Foundry — SIL Open Font License 1.1, loaded from Google Fonts with a system-font fallback.</li>
      <li><b>Silkscreen</b> by Jason Kottke — SIL Open Font License 1.1, loaded from Google Fonts for the pixel wordmark and menu micro-labels, with a monospace fallback.</li>
      <li><b>Noto Sans Devanagari, Bengali, Tamil, Telugu, Gujarati, Kannada and Arabic</b> — SIL Open Font License 1.1, loaded from Google Fonts as script fallbacks for the Indian and global language interface.</li>
    </ul>
    <h3>Languages</h3>
    <ul>
      <li><b>Interface translations</b> — 7 Indian languages (हिन्दी, বাংলা, मराठी, తెలుగు, தமிழ், ગુજરાતી, ಕನ್ನಡ) and 14 global languages (English, Español, Français, Deutsch, Português, Italiano, Nederlands, Русский, العربية, 简体中文, 日本語, 한국어, Türkçe, Bahasa Indonesia) live in <code>web/i18n*.js</code> (MIT). Legal documents are shown in English only.</li>
    </ul>
    <h3>Icons &amp; illustrations</h3>
    <ul>
      <li><b>Interface icons</b>, the pixel logo emblem and the header pixel-farm HUD strip — hand-authored SVG in this project (MIT).</li>
      <li><b>Crop sprites</b> — procedural 32×32 pixel art painted in <code>web/sprites.js</code> (MIT).</li>
    </ul>
    <h3>Background footage</h3>
    <p>The sample <code>farm.mp4</code> backdrop is cut from <i>Kynseed</i> gameplay by SharkyGames and was supplied for this local demo. It remains the property of its copyright owner and is <b>not</b> covered by TerraHerd's MIT licence.</p>
    <div class="dialog-note warn"><b>Before publishing:</b> replace <code>web/assets/farm.mp4</code> with a licensed or self-made clip.</div>`;

  return { title: t("menu_licences"), kicker: t("kickerLicences"), icon: "licences", body };
}

const PAGE_BUILDERS = {
  account: accountPage,
  settings: settingsPage,
  report: reportPage,
  message: messagePage,
  call: callPage,
  rate: ratePage,
  terms: termsPage,
  privacy: privacyPage,
  licences: licencesPage,
  guide: guidePage,
  tutorial: tutorialPage,
  customCrop: customCropPage,
  customAnimal: customAnimalPage,
};

function openPage(id) {
  const build = PAGE_BUILDERS[id];
  if (!build) return;
  state.page = id;
  openDialog({ ...build(), page: id });
}

/* ------------------------------------------------------------------ */
/* Save Current Farm (soil + climate + previous crop) to the account   */
/* ------------------------------------------------------------------ */
function wireFarmSave() {
  const btn = $("saveFarmBtn");
  const msg = $("farmMsg");
  if (!btn) return;
  const label = btn.querySelector("span");
  const setLabel = (text) => {
    if (label) label.textContent = text;
    else btn.textContent = text;
  };

  btn.addEventListener("click", async () => {
    if (!serverSignedIn()) {
      SFX.error();
      if (msg) {
        msg.classList.add("err");
        msg.textContent = t("farmNeedLogin");
      }
      openPage("account");
      return;
    }
    if (msg) {
      msg.classList.remove("err");
      msg.textContent = "";
    }
    btn.disabled = true;
    setLabel(t("farmSaving"));
    const today = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    const res = await apiRequest("/api/user/farms", {
      method: "POST",
      body: {
        name: `Farm ${today}`,
        N: state.soil.N,
        P: state.soil.P,
        K: state.soil.K,
        ph: state.soil.ph,
        temperature: state.soil.temperature,
        humidity: state.soil.humidity,
        rainfall: state.soil.rainfall,
        previous_crop: state.advanced.previous_crop || null,
        irrigation_mm: Number(state.advanced.irrigation_mm) || 0,
      },
    });
    btn.disabled = false;
    setLabel(t("farmSaveBtn"));
    if (res.ok) {
      SFX.coin();
      if (msg) {
        msg.classList.remove("err");
        msg.textContent = t("farmSavedMsg");
      }
      if (state.page === "account" && $("infoDialog") && $("infoDialog").open) openPage("account");
    } else if (res.status === 401) {
      SFX.error();
      if (msg) {
        msg.classList.add("err");
        msg.textContent = t("authErrExpired");
      }
      expireServerSession();
    } else {
      SFX.error();
      if (msg) {
        msg.classList.add("err");
        msg.textContent = (res.data && typeof res.data.detail === "string" && res.data.detail) || t("farmSaveFail");
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/* Round 10: Animal Farm mode — view switch, sliders, glass cards,     */
/* save/load drawer and report. All animal API calls need the JWT.     */
/* ------------------------------------------------------------------ */
let animalDebounceTimer = null;
let animalFarmsCache = null;
let animalFarmsTotal = 0;
let animalDrawerLoadSeq = 0;

const ICON_LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
  <path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7" />
  <circle cx="12" cy="15.3" r="1.2" fill="currentColor" />
</svg>`;

const animalSignedIn = () => Boolean(serverAccount());

/* Round 11: custom animals use `custom:<id>` type refs resolved from the
   signed-in account's saved list. Their slider defaults, ranges and labels are
   derived from the record instead of the built-in ANIMAL_* tables. */
function parseCustomAnimalType(type) {
  const m = /^custom:(\d+)$/.exec(String(type || ""));
  return m ? Number(m[1]) : null;
}
function customAnimalForType(type) {
  const id = parseCustomAnimalType(type);
  if (id === null) return null;
  return (state.customAnimals || []).find((a) => Number(a.id) === id) || null;
}
const CUSTOM_DEFAULT_HERD = 10;
const round2 = (v) => Math.round(Number(v) * 100) / 100;
function customAnimalDefaults(rec) {
  const herd = CUSTOM_DEFAULT_HERD;
  return {
    herd_size: herd,
    shed_area_sqft: round2((Number(rec.shed_area_per_unit_sqft) || 0) * herd),
    feed_cost_per_day: round2((Number(rec.daily_feed_cost) || 0) * herd),
    water_liters: round2((Number(rec.daily_water_l) || 0) * herd),
    temperature_c: 26,
  };
}
function animalDefaultsFor(type) {
  const custom = customAnimalForType(type);
  if (custom) return customAnimalDefaults(custom);
  return ANIMAL_DEFAULTS[type] || ANIMAL_DEFAULTS.cow_buffalo;
}
function isAnimalType(type) {
  return ANIMAL_TYPES.includes(type) || Boolean(customAnimalForType(type));
}
function customAnimalEmoji(rec) {
  const text = `${(rec && rec.name) || ""} ${(rec && rec.category) || ""}`.toLowerCase();
  if (/fish|aqua|pond|shrimp|prawn/.test(text)) return "🐟";
  if (/bee|honey|apiary/.test(text)) return "🐝";
  if (/pig|hog|swine|pork/.test(text)) return "🐖";
  if (/sheep|wool|lamb|ram/.test(text)) return "🐑";
  if (/duck/.test(text)) return "🦆";
  if (/horse|pony|donkey|mule/.test(text)) return "🐴";
  if (/rabbit|bunny/.test(text)) return "🐇";
  if (/camel/.test(text)) return "🐪";
  if (/yak|buffalo/.test(text)) return "🐃";
  if (/dog/.test(text)) return "🐕";
  if (/cat/.test(text)) return "🐈";
  return "🐾";
}
const animalMetaFor = (type) => {
  const custom = customAnimalForType(type);
  if (custom) {
    return { label: custom.name, emoji: customAnimalEmoji(custom), unitKey: "animalUnitAnimals", custom: true };
  }
  if (parseCustomAnimalType(type) !== null) {
    return { label: t("customAnimalFallback"), emoji: "🐾", unitKey: "animalUnitAnimals", custom: true };
  }
  return ANIMAL_META[type] || ANIMAL_META.cow_buffalo;
};
const animalTypeLabel = (type) => {
  const meta = animalMetaFor(type);
  return meta.label || t(meta.labelKey);
};
const animalHerdUnit = (type) => t(animalMetaFor(type).unitKey);

function animalRangesFor(field, type) {
  const base = field.ranges[type];
  if (base) return base;
  if (!customAnimalForType(type)) return field.ranges.cow_buffalo;
  const d = animalDefaultsFor(type);
  switch (field.key) {
    case "herd_size":
      return { min: 1, max: 200, step: 1 };
    case "shed_area_sqft":
      return { min: 0, max: Math.min(200000, Math.max(10000, Math.ceil((d.shed_area_sqft * 1.5) / 100) * 100)), step: 5 };
    case "feed_cost_per_day":
      return { min: 0, max: Math.min(1000000, Math.max(20000, Math.ceil((d.feed_cost_per_day * 2) / 10) * 10)), step: 5 };
    case "water_liters":
      return { min: 0, max: Math.min(500000, Math.max(20000, Math.ceil((d.water_liters * 2) / 10) * 10)), step: 1 };
    case "temperature_c":
      return { min: -5, max: 50, step: 0.5 };
    default:
      return field.ranges.cow_buffalo;
  }
}

/* Add/refresh the custom animal buttons after the three built-in types. */
function renderAnimalPicker() {
  const picker = $("animalTypePicker");
  if (!picker) return;
  picker.querySelectorAll(".animal-type-btn.custom").forEach((btn) => btn.remove());
  (state.customAnimals || []).forEach((rec) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "animal-type-btn custom";
    btn.dataset.animalType = `custom:${rec.id}`;
    btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = `<span class="at-emoji" aria-hidden="true">${customAnimalEmoji(rec)}</span>
      <span class="at-name"></span>
      <span class="at-sub"></span>`;
    btn.querySelector(".at-name").textContent = rec.name;
    btn.querySelector(".at-sub").textContent = rec.category || t("customAnimalSub");
    picker.appendChild(btn);
  });
}

function fmtAnimalTemp(c) {
  const v = Number(c);
  if (!Number.isFinite(v)) return "—";
  return isImperial() ? `${num((v * 9) / 5 + 32, 1)} ${t("unitF")}` : `${num(v, 1)} °C`;
}

function animalOutputHtml(field, value) {
  const type = state.animal.type;
  const v = Number(value);
  const unit = (text) => `<span class="unit">${esc(text)}</span>`;
  switch (field.key) {
    case "herd_size":
      return `${esc(num(v))} ${unit(animalHerdUnit(type))}`;
    case "shed_area_sqft":
      return `${esc(num(v))} ${unit(t("animalUnitSqft"))}`;
    case "feed_cost_per_day":
      return esc(t("animalPerDay", { v: formatMoney(v) }));
    case "water_liters":
      return `${esc(num(v))} ${unit(t("animalUnitLiters"))}`;
    case "temperature_c":
      return esc(fmtAnimalTemp(v));
    default:
      return esc(num(v, 1));
  }
}

function buildAnimalForm() {
  const form = $("animalForm");
  if (!form) return;
  const type = isAnimalType(state.animal.type) ? state.animal.type : "cow_buffalo";
  form.innerHTML = `<div class="fields-grid animal-fields">${ANIMAL_FIELDS.map((f) => {
    const r = animalRangesFor(f, type);
    return `<div class="field" style="--accent:${f.accent}">
      <div class="field-top">
        <label for="animal_${f.key}">${esc(t(f.labelKey))}</label>
        <output id="animal_${f.key}_out">${animalOutputHtml(f, state.animal[f.key])}</output>
      </div>
      <input type="range" id="animal_${f.key}" name="animal_${f.key}" data-animal="${f.key}" data-slider-sfx
             min="${r.min}" max="${r.max}" step="${r.step}" value="${state.animal[f.key]}" />
    </div>`;
  }).join("")}</div>`;
  ANIMAL_FIELDS.forEach((f) => {
    const input = $(`animal_${f.key}`);
    if (input) paintRange(input);
  });
}

/* Push state.animal into the picker, sliders and range outputs. */
function syncAnimal() {
  const type = isAnimalType(state.animal.type) ? state.animal.type : "cow_buffalo";
  state.animal.type = type;
  document.querySelectorAll(".animal-type-btn").forEach((btn) => {
    const on = btn.dataset.animalType === type;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  const defaults = animalDefaultsFor(type);
  ANIMAL_FIELDS.forEach((f) => {
    const input = $(`animal_${f.key}`);
    if (!input) return;
    const r = animalRangesFor(f, type);
    let value = Number(state.animal[f.key]);
    if (!Number.isFinite(value)) value = defaults[f.key];
    value = Math.min(Number(r.max), Math.max(Number(r.min), value));
    state.animal[f.key] = value;
    input.min = String(r.min);
    input.max = String(r.max);
    input.step = String(r.step);
    input.value = String(value);
    paintRange(input);
    const out = $(`animal_${f.key}_out`);
    if (out) out.innerHTML = animalOutputHtml(f, value);
  });
  renderAnimalApplied();
}

/* Round 12: busy state for the livestock run button — disabled, aria-busy and
   a translated in-flight label that is restored in every exit path. */
function setAnimalRunBusy(busy) {
  const btn = $("animalRunBtn");
  if (!btn) return;
  const on = Boolean(busy);
  btn.disabled = on;
  btn.classList.toggle("busy", on);
  btn.setAttribute("aria-busy", String(on));
  btn.textContent = on ? t("animalRunning") : t("animalRunBtn");
}

function renderAnimalApplied(updating = false) {
  const box = $("animalApplied");
  if (!box) return;
  const busy = Boolean(updating) || state.animalBusy || animalDebounceTimer !== null;
  box.classList.toggle("updating", busy);
  const a = state.animal;
  const lead = `<span class="econ-chip-label"><i class="econ-dot" aria-hidden="true"></i>${esc(busy ? t("econUpdating") : t("econActive"))}</span>`;
  const chips = [
    `<span class="econ-chip">${esc(t("animalChipType"))}: <b>${esc(animalTypeLabel(a.type))}</b></span>`,
    `<span class="econ-chip">${esc(t("animalChipHerd"))}: <b>${esc(num(a.herd_size))}</b></span>`,
    `<span class="econ-chip">${esc(t("animalChipFeed"))}: <b>${esc(formatMoney(a.feed_cost_per_day))}</b></span>`,
    `<span class="econ-chip shed">${esc(t("animalChipShed"))}: <b>${esc(num(a.shed_area_sqft))} ${esc(t("animalUnitSqft"))}</b></span>`,
    `<span class="econ-chip water">${esc(t("animalChipWater"))}: <b>${esc(num(a.water_liters))} ${esc(t("animalUnitLiters"))}</b></span>`,
    `<span class="econ-chip temp">${esc(t("animalChipTemp"))}: <b>${esc(fmtAnimalTemp(a.temperature_c))}</b></span>`,
  ];
  // Round 12: once the planner has answered for the signed-in account, show
  // the live monthly profit right in the applied strip.
  const snap = state.animalLast;
  const profit = snap && snap.data && snap.data.net_profit ? Number(snap.data.net_profit.monthly) : NaN;
  if (!busy && Number.isFinite(profit)) {
    chips.push(`<span class="econ-chip profit${profit < 0 ? " neg" : ""}">${esc(t("animalChipProfit"))}: <b>${esc(t("animalPerMonth", { v: formatMoney(profit) }))}</b></span>`);
  }
  box.innerHTML = lead + chips.join("");
}

function setAnimalType(type, { run = true, sound = true } = {}) {
  if (!isAnimalType(type)) return;
  if (type === state.animal.type) {
    if (sound && window.SFX) SFX.click();
    return;
  }
  state.animal = { type, ...animalDefaultsFor(type) };
  if (sound && window.SFX) SFX.select();
  buildAnimalForm();
  renderAnimalPicker();
  syncAnimal();
  markAnimalCardsChanged();
  if (run) scheduleAnimalRecommend();
}

function resetAnimalSliders({ run = false } = {}) {
  const type = isAnimalType(state.animal.type) ? state.animal.type : "cow_buffalo";
  state.animal = { type, ...animalDefaultsFor(type) };
  buildAnimalForm();
  syncAnimal();
  if (run) scheduleAnimalRecommend();
}

function markAnimalCardsChanged() {
  const cards = $("animalCards");
  if (!cards) return;
  cards.classList.remove("pulse");
  void cards.offsetWidth;
  cards.classList.add("pulse");
}

function animalPayload() {
  const a = state.animal;
  return {
    animal_type: a.type,
    herd_size: Number(a.herd_size),
    shed_area_sqft: Number(a.shed_area_sqft),
    feed_cost_per_day: Number(a.feed_cost_per_day),
    water_liters: Number(a.water_liters),
    temperature_c: Number(a.temperature_c),
  };
}

function showAnimalError(text) {
  const el = $("animalError");
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

function clearAnimalError() {
  const el = $("animalError");
  if (!el) return;
  el.textContent = "";
  el.hidden = true;
}

function setAnimalMsg(text, isError = false) {
  const el = $("animalMsg");
  if (!el) return;
  el.classList.toggle("err", Boolean(isError));
  el.textContent = text || "";
}

function scheduleAnimalRecommend() {
  clearTimeout(animalDebounceTimer);
  if (!animalSignedIn()) {
    renderAnimalApplied();
    renderAnimalView();
    return;
  }
  renderAnimalApplied(true);
  animalDebounceTimer = setTimeout(() => {
    animalDebounceTimer = null;
    recommendAnimal();
  }, 200);
}

async function recommendAnimal() {
  if (!animalSignedIn()) {
    state.animalLast = null;
    state.animalBusy = false;
    state.animalPending = false;
    setAnimalRunBusy(false);
    renderAnimalView();
    renderAnimalApplied();
    return;
  }
  if (state.animalBusy) {
    state.animalPending = true;
    return;
  }
  const epoch = sessionEpoch;
  state.animalBusy = true;
  state.animalPending = false;
  clearAnimalError();
  setAnimalRunBusy(true);
  const req = animalPayload();
  renderAnimalApplied();

  const res = await apiRequest("/api/animal-recommend", { method: "POST", body: req });
  // A logout / account switch while the request was in flight: drop the result.
  if (sessionEpoch !== epoch || !animalSignedIn()) {
    state.animalBusy = false;
    setAnimalRunBusy(false);
    return;
  }
  state.animalBusy = false;
  setAnimalRunBusy(false);

  if (res.ok && res.data) {
    state.animalLast = { data: res.data, input: req };
    renderAnimalView();
    renderAnimalApplied();
    // Round 12: subtle success pulse on the applied strip + refresh the
    // combined crop + livestock Economics card with the new plan.
    const box = $("animalApplied");
    if (box) {
      box.classList.remove("pulse");
      void box.offsetWidth;
      box.classList.add("pulse");
    }
    scheduleEconomics({ delay: 0 });
  } else if (res.status === 401) {
    SFX.error();
    expireServerSession();
  } else {
    SFX.error();
    const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
    showAnimalError(detail || (res.network ? t("authErrNetwork") : t("animalErrorGeneric")));
    renderAnimalApplied();
  }

  if (state.animalPending) {
    state.animalPending = false;
    recommendAnimal();
  }
}

/* ---- View switcher (Crop Farm | Animal Farm) ----------------------- */
function setView(view, { sound = true } = {}) {
  const next = view === "animal" ? "animal" : "crop";
  if (next === state.view) return;
  if (sound && window.SFX) SFX.click();
  state.view = next;

  const cropView = $("cropView");
  const animalView = $("animalView");
  if (cropView) cropView.hidden = next !== "crop";
  if (animalView) animalView.hidden = next !== "animal";
  document.body.classList.toggle("animal-mode", next === "animal");
  document.querySelectorAll(".view-tab").forEach((btn) => {
    const on = btn.dataset.view === next;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-selected", String(on));
    btn.tabIndex = on ? 0 : -1;
  });

  if (next === "animal") {
    buildAnimalForm();
    syncAnimal();
    clearAnimalError();
    renderAnimalView();
    if (animalSignedIn()) {
      if (state.animalLast) renderAnimalCards(state.animalLast.data);
      recommendAnimal();
    }
  } else {
    clearTimeout(animalDebounceTimer);
    animalDebounceTimer = null;
    renderAnimalApplied();
    if (state.last) renderEconApplied();
    if (state.animalLast) renderAnimalCards(state.animalLast.data);
  }
}

function wireViewSwitch() {
  const sw = $("viewSwitch");
  if (!sw) return;
  sw.addEventListener("click", (event) => {
    const tab = event.target.closest(".view-tab");
    if (!tab) return;
    if (!acceptUserInput(event)) return;
    setView(tab.dataset.view);
  });
  sw.addEventListener("keydown", (event) => {
    const tab = event.target.closest(".view-tab");
    if (!tab) return;
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const tabs = [...sw.querySelectorAll(".view-tab")];
    const idx = tabs.indexOf(tab);
    let nextIdx = idx;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") nextIdx = 0;
    if (event.key === "End") nextIdx = tabs.length - 1;
    if (!tabs[nextIdx]) return;
    setView(tabs[nextIdx].dataset.view);
    tabs[nextIdx].focus({ preventScroll: true });
  });
}

/* ---- Guest lock / signed-in visibility ----------------------------- */
function renderAnimalLock() {
  const box = $("animalLock");
  if (!box) return;
  box.innerHTML = `<div class="animal-lock-card">
    <span class="lock-ico" aria-hidden="true">${ICON_LOCK}</span>
    <span class="lock-emoji" aria-hidden="true">🐄</span>
    <h3>${esc(t("animalLockTitle"))}</h3>
    <p>${esc(t("animalLockText"))}</p>
    <button type="button" class="primary" id="animalLockBtn">${esc(t("animalLockBtn"))}</button>
  </div>`;
  const btn = $("animalLockBtn");
  if (btn) {
    btn.addEventListener("click", () => {
      authTab = "login";
      if (window.SFX) SFX.click();
      openPage("account");
    });
  }
}

function renderAnimalView() {
  const lock = $("animalLock");
  const cards = $("animalCards");
  if (!lock || !cards) return;
  if (!animalSignedIn()) {
    state.animalLast = null;
    renderAnimalLock();
    lock.hidden = false;
    cards.hidden = true;
    return;
  }
  lock.hidden = true;
  if (state.animalLast && state.animalLast.data) {
    renderAnimalCards(state.animalLast.data);
    cards.hidden = false;
  } else {
    cards.hidden = true;
  }
}

/* Drop every piece of animal state when a session ends or local data clears. */
function clearAnimalResults() {
  const hadAnimal = Boolean(
    state.econLast && state.econLast.data && state.econLast.data.combined && state.econLast.data.combined.has_animal
  );
  clearTimeout(animalDebounceTimer);
  animalDebounceTimer = null;
  animalDrawerLoadSeq++;
  state.animalPending = false;
  state.animalLast = null;
  animalFarmsCache = null;
  closeAnimalDrawer();
  setAnimalMsg("");
  clearAnimalError();
  renderAnimalView();
  renderAnimalApplied();
  setAnimalRunBusy(false);
  // Round 12: drop livestock from the combined P&L as soon as the session ends.
  if (hadAnimal) scheduleEconomics({ delay: 0 });
}

/* ---- Result cards --------------------------------------------------- */
function animalYieldInfo(y) {
  const map = {
    milk: { labelKey: "animalYieldMilk", unitKey: "animalUnitLiter" },
    eggs: { labelKey: "animalYieldEggs", unitKey: "animalUnitEggs" },
    weight_gain: { labelKey: "animalYieldWeight", unitKey: "animalUnitKg" },
  };
  const found = (y && map[y.metric]) || null;
  const unit = found ? t(found.unitKey) : (y && y.unit) || "";
  return {
    label: found ? t(found.labelKey) : (y && y.label) || "",
    unit,
    // "Price per egg" reads better than "Price per eggs" in the footer.
    priceUnit: y && y.metric === "eggs" ? t("animalUnitEgg") : unit,
  };
}

function animalAlertText(alert) {
  const p = (alert && alert.params) || {};
  switch (alert && alert.key) {
    case "feed_deficit":
      return t("animalAlertFeedDeficit", { pct: p.pct, loss: p.loss });
    case "feed_surplus":
      return t("animalAlertFeedSurplus", { amount: formatMoney(p.amount) });
    case "water_short":
      return t("animalAlertWater", { have: num(p.have, 1), need: num(p.need, 1), pct: p.pct });
    case "heat_stress":
      return t("animalAlertHeat", { temp: num(p.temp, 1), max: num(p.max, 1) });
    case "cold_stress":
      return t("animalAlertCold", { temp: num(p.temp, 1), min: num(p.min, 1) });
    case "shed_cramped":
      return t("animalAlertShed", { have: num(p.have), need: num(p.need) });
    default:
      return (alert && alert.key) || "";
  }
}

function animalCardHead(titleId, kickerKey, icon, extra = "") {
  return `<div class="ac-head">
    <div class="ac-kicker">
      <span class="ac-ico" aria-hidden="true">${icon}</span>
      <h3 id="${titleId}">${esc(t(kickerKey))}</h3>
    </div>
    ${extra}
  </div>`;
}

function renderAnimalCards(data) {
  if (!data) return;
  const profitBox = $("animalProfitCard");
  const feedBox = $("animalFeedCard");
  const vaxBox = $("animalVaxCard");
  if (profitBox) renderAnimalProfitCard(profitBox, data);
  if (feedBox) renderAnimalFeedCard(feedBox, data);
  if (vaxBox) renderAnimalVaxCard(vaxBox, data);
}

function renderAnimalProfitCard(box, data) {
  const y = data.yield || {};
  const p = data.net_profit || {};
  const yi = animalYieldInfo(y);
  const isCustom = data.custom === true || y.metric === "custom";
  const alerts = Array.isArray(data.alerts) ? data.alerts : [];
  const good = data.status !== "attention";
  const type = (data.input && data.input.animal_type) || data.animal_type || state.animal.type;
  const herd = (data.input && data.input.herd_size) || state.animal.herd_size;
  const meta = animalMetaFor(type);
  const typeName = isCustom ? (data.animal_label || meta.label || animalTypeLabel(type)) : animalTypeLabel(type);
  const statusPill = `<span class="ac-pill ${good ? "ok" : "warn"}">${esc(t(good ? "animalStatusGood" : "animalStatusAttention"))}</span>`;
  const unitProfit = p.est_profit_per_unit != null ? p.est_profit_per_unit : y.price_per_unit;
  const perUnitPrice = isCustom
    ? (unitProfit != null ? formatMoney(unitProfit) : "—")
    : (y.price_per_unit != null ? `${formatMoney(y.price_per_unit)} / ${yi.priceUnit}` : "—");
  const priceLine = isCustom
    ? `${t("customAnimalProfitPerUnit")}: <b>${esc(perUnitPrice)}</b>`
    : `${t("animalPricePerUnit", { unit: yi.priceUnit })}: <b>${esc(perUnitPrice)}</b>`;
  const heroSide = isCustom
    ? `<span class="ac-label">${esc(t("customAnimalEfficiency"))}</span>
       <b class="ac-side-val">${esc(t("animalEfficiency", { v: num((y.efficiency || 0) * 100, 1) }))}</b>
       <span class="ac-sub">${esc(t("customAnimalProfitEst", { v: perUnitPrice }))}</span>`
    : `<span class="ac-label">${esc(yi.label)}</span>
       <b class="ac-side-val">${esc(t("animalDailyPerAnimal", { v: num(y.daily_per_animal, 2), unit: yi.unit }))}</b>
       <span class="ac-sub">${esc(t("animalMonthlyYield", { v: num(y.monthly_total, 1), unit: yi.unit }))} · ${esc(t("animalEfficiency", { v: num((y.efficiency || 0) * 100, 1) }))}</span>`;
  const alertsHtml = alerts.length
    ? `<div class="ac-alerts">${alerts.map((a) => `<div class="ac-alert ${a.level === "warn" ? "warn" : "info"}">
        <span class="ac-alert-dot" aria-hidden="true"></span>
        <span>${esc(animalAlertText(a))}</span>
      </div>`).join("")}</div>`
    : "";
  box.innerHTML = `
    ${animalCardHead("animalProfitTitle", "animalProfitKicker", meta.emoji, statusPill)}
    <div class="ac-hero">
      <div class="ac-hero-main">
        <span class="ac-label">${esc(t("animalMonthlyProfit"))}</span>
        <strong class="ac-big" data-animal-profit="monthly">${esc(formatMoney(p.monthly))}</strong>
        <span class="ac-sub">${esc(t("animalAnnualNet"))}: <b>${esc(formatMoney(p.annual))}</b> · ${esc(t("animalMargin", { v: num(p.margin_pct, 1) }))}</span>
      </div>
      <div class="ac-hero-side">
        ${heroSide}
      </div>
    </div>
    <div class="ac-stats">
      <div class="ac-stat"><span>${esc(t("animalRevenue"))}</span><b>${esc(formatMoney(p.monthly_revenue))}</b></div>
      <div class="ac-stat"><span>${esc(t("animalFeedCost"))}</span><b>${esc(formatMoney(p.monthly_feed_cost))}</b></div>
      <div class="ac-stat"><span>${esc(t("animalOtherCosts"))}</span><b>${esc(formatMoney(p.monthly_other_cost))}</b></div>
      <div class="ac-stat"><span>${esc(t("animalByproduct"))}</span><b>${esc(formatMoney(y.byproduct_per_month))}</b></div>
    </div>
    <div class="ac-foot">
      <span>${priceLine}</span>
      <span>${meta.emoji} ${esc(typeName)} · ${esc(num(herd))} ${esc(animalHerdUnit(type))}</span>
    </div>
    ${alertsHtml}`;
}

function renderAnimalFeedCard(box, data) {
  const r = data.daily_feed_ration || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const water = r.water || {};
  const space = r.space || {};
  const isCustom = data.custom === true || (data.yield && data.yield.metric === "custom");
  const status = r.status || "adequate";
  const statusKey = status === "deficit" ? "animalFeedStatusDeficit"
    : status === "tight" ? "animalFeedStatusTight" : "animalFeedStatusAdequate";
  const statusPill = `<span class="ac-pill ${status === "adequate" ? "ok" : "warn"}">${esc(t(statusKey))}</span>`;
  const clampPct = (ratio) => Math.max(0, Math.min(100, (Number(ratio) || 0) * 100)).toFixed(1);

  const itemRows = items.map((it) => {
    const share = Math.max(0, Math.min(100, (Number(it.share) || 0) * 100));
    const meta = isCustom
      ? t("customAnimalFeedItemMeta", { v: formatMoney(it.per_animal_cost != null ? it.per_animal_cost : 0) })
      : t("animalFeedItemMeta", { per: num(it.per_animal_kg, 3), total: num(it.total_kg, 2) });
    return `<div class="feed-item">
      <div class="feed-item-top">
        <b>${esc(trOr(`animal_${it.key}`, it.name))}</b>
        <span class="feed-item-cost">${esc(formatMoney(it.daily_cost))}</span>
      </div>
      <div class="feed-item-meta">${esc(meta)}</div>
      <div class="ac-bar"><i style="width:${share.toFixed(1)}%"></i></div>
    </div>`;
  }).join("");

  const waterOk = water.status === "ok";
  const spaceOk = space.status === "ok";
  const mainLabel = isCustom
    ? t("customAnimalFeedDailyLabel")
    : t("animalFeedTotalKg", { v: num(r.total_kg, 2) });
  const sideSub = isCustom
    ? t("customAnimalFeedItemMeta", { v: formatMoney(r.daily_per_animal_cost != null ? r.daily_per_animal_cost : 0) })
    : t("animalFeedPerAnimal", { v: num(r.per_animal_kg, 2) });
  box.innerHTML = `
    ${animalCardHead("animalFeedTitle", "animalFeedKicker", "🌾", statusPill)}
    <div class="ac-hero">
      <div class="ac-hero-main">
        <span class="ac-label">${esc(mainLabel)}</span>
        <strong class="ac-big ac-big-sm">${esc(formatMoney(r.daily_cost))}</strong>
        <span class="ac-sub">${esc(t("animalFeedSpend", {
          spend: formatMoney(r.daily_cost), budget: formatMoney(r.budget),
        }))}</span>
      </div>
      <div class="ac-hero-side">
        <span class="ac-label">${esc(t("animalFeedRequiredLabel"))}</span>
        <b class="ac-side-val">${esc(formatMoney(r.required_daily_cost))}</b>
        <span class="ac-sub">${esc(sideSub)}</span>
      </div>
    </div>
    <h4 class="ac-subhead">${esc(t("animalFeedItemsHeading"))}</h4>
    <div class="feed-items">${itemRows || `<p class="ac-note">${esc(t("animalFeedItemsHeading"))}</p>`}</div>
    <div class="feed-resources">
      <div class="feed-resource">
        <div class="feed-resource-top">
          <b>${esc(t("animalWaterHeading"))}</b>
          <span class="ac-mini ${waterOk ? "ok" : "warn"}">${esc(t(waterOk ? "animalOk" : "animalShort"))}</span>
        </div>
        <div class="feed-item-meta">${esc(t("animalWaterMeta", {
          have: num(water.available_liters, 1), need: num(water.need_liters, 1),
        }))}</div>
        <div class="ac-bar water"><i style="width:${clampPct(water.ratio)}%"></i></div>
      </div>
      <div class="feed-resource">
        <div class="feed-resource-top">
          <b>${esc(t("animalSpaceHeading"))}</b>
          <span class="ac-mini ${spaceOk ? "ok" : "warn"}">${esc(t(spaceOk ? "animalOk" : "animalCramped"))}</span>
        </div>
        <div class="feed-item-meta">${esc(t("animalSpaceMeta", {
          have: num(space.available_sqft, 1), need: num(space.required_sqft, 1),
        }))}</div>
        <div class="ac-bar space"><i style="width:${clampPct(space.ratio)}%"></i></div>
      </div>
    </div>`;
}

function renderAnimalVaxCard(box, data) {
  const list = Array.isArray(data.vaccines)
    ? data.vaccines.slice().sort((a, b) => Number(a.day) - Number(b.day))
    : [];
  const isCustom = data.custom === true || (data.yield && data.yield.metric === "custom");
  const rows = list.map((v) => `<li class="vax-item">
      <span class="vax-dot" aria-hidden="true"></span>
      <span class="vax-day">${esc(t("animalDayN", { n: v.day }))}</span>
      <div class="vax-body">
        <b>${esc(trOr(`animal_${v.key}`, v.name))}</b>
        <span>${esc(trOr(`animal_${v.key}_note`, v.note))}</span>
      </div>
    </li>`).join("");
  box.innerHTML = `
    ${animalCardHead("animalVaxTitle", "animalVaxKicker", "💉", `<span class="ac-mini ok">${esc(t("animalDoses", { n: list.length }))}</span>`)}
    <ol class="vax-list">${rows}</ol>
    <p class="ac-note">${esc(t(isCustom && !list.length ? "animalVaxNone" : "animalVaxNote"))}</p>`;
}

/* ---- Save / Load Animal Farm drawer --------------------------------- */
function setAnimalDrawerHidden(hidden) {
  const drawer = $("animalDrawer");
  const backdrop = $("animalDrawerBackdrop");
  if (drawer) drawer.hidden = hidden;
  if (backdrop) backdrop.hidden = hidden;
  document.body.classList.toggle("drawer-open", !hidden);
}

function openAnimalDrawer() {
  state.animalDrawerOpen = true;
  animalFarmsCache = null;
  setAnimalDrawerHidden(false);
  renderAnimalDrawer();
  const closeBtn = $("animalDrawerClose");
  if (closeBtn) closeBtn.focus({ preventScroll: true });
}

function closeAnimalDrawer() {
  if (!state.animalDrawerOpen) return;
  state.animalDrawerOpen = false;
  setAnimalDrawerHidden(true);
}

function animalFarmRowHtml(f) {
  const type = isAnimalType(f.animal_type) ? f.animal_type : "cow_buffalo";
  const meta = t("animalFarmRowMeta", {
    type: animalTypeLabel(type),
    herd: num(f.herd_size),
    unit: animalHerdUnit(type),
    feed: formatMoney(f.feed_cost_per_day),
    profit: formatMoney(f.monthly_profit_est),
  });
  return `<div class="farm-item animal-farm-item" data-animal-farm="${esc(f.id)}">
    <div class="farm-item-copy">
      <b><span aria-hidden="true">${animalMetaFor(type).emoji}</span> ${esc(f.farm_name || t("animalFarmUntitled"))}</b>
      <small>${esc(meta)}</small>
    </div>
    <div class="animal-farm-actions">
      <button type="button" class="ghost-btn" data-animal-load="${esc(f.id)}">${esc(t("animalLoadBtn"))}</button>
      <button type="button" class="ghost-btn danger" data-animal-delete="${esc(f.id)}">${esc(t("animalDeleteBtn"))}</button>
    </div>
  </div>`;
}

function animalFarmListHtml() {
  const farms = Array.isArray(animalFarmsCache) ? animalFarmsCache : [];
  return savedListHtml(farms, animalFarmRowHtml, animalFarmsTotal, "animalDrawerEmpty");
}

function renderAnimalDrawer() {
  const body = $("animalDrawerContent");
  if (!body) return;
  if (!animalSignedIn()) {
    animalFarmsCache = null;
    animalFarmsTotal = 0;
    body.innerHTML = `<div class="drawer-guest">
      <span class="lock-ico" aria-hidden="true">${ICON_LOCK}</span>
      <h3>${esc(t("animalDrawerGuestTitle"))}</h3>
      <p>${esc(t("animalDrawerGuestText"))}</p>
      <button type="button" class="dlg-btn" id="animalDrawerSignIn">${esc(t("animalLockBtn"))}</button>
    </div>`;
    const signIn = $("animalDrawerSignIn");
    if (signIn) {
      signIn.addEventListener("click", () => {
        authTab = "login";
        closeAnimalDrawer();
        if (window.SFX) SFX.click();
        openPage("account");
      });
    }
    return;
  }

  const type = state.animal.type;
  body.innerHTML = `
    <form class="drawer-save" id="animalDrawerForm" novalidate>
      <h3 class="drawer-h">${esc(t("animalDrawerSaveHeading"))}</h3>
      <div class="dlg-field">
        <label for="animalFarmName">${esc(t("animalFarmName"))}</label>
        <input id="animalFarmName" maxlength="80" autocomplete="off"
               placeholder="${esc(t("animalFarmNamePh"))}" />
      </div>
      <div class="drawer-now">
        <span>${animalMetaFor(type).emoji} ${esc(animalTypeLabel(type))}</span>
        <span>${esc(num(state.animal.herd_size))} ${esc(animalHerdUnit(type))}</span>
        <span>${esc(formatMoney(state.animal.feed_cost_per_day))}/${esc(t("animalDayShort"))}</span>
      </div>
      <button type="submit" class="dlg-btn" id="animalFarmSave">${esc(t("animalFarmSaveBtn"))}</button>
    </form>
    <div class="drawer-sep" role="separator"></div>
    <h3 class="drawer-h">${esc(t("animalDrawerListHeading"))}</h3>
    <div class="farm-list animal-farm-list" id="animalFarmList">${
      animalFarmsCache === null
        ? `<p class="auth-empty">${esc(t("animalDrawerLoading"))}</p>`
        : animalFarmListHtml()
    }</div>
    <p class="rate-msg" id="animalDrawerMsg" role="status"></p>`;
  wireAnimalDrawerContent(body);
  if (animalFarmsCache === null) loadAnimalFarms();
}

async function loadAnimalFarms({ append = false } = {}) {
  if (!animalSignedIn()) {
    renderAnimalDrawer();
    return;
  }
  const epoch = sessionEpoch;
  const seq = ++animalDrawerLoadSeq;
  const offset = append ? (animalFarmsCache || []).length : 0;
  const res = await apiRequest(`/api/animal-farms?limit=${SAVED_PAGE_SIZE}&offset=${offset}`);
  if (seq !== animalDrawerLoadSeq) return;
  if (!animalSignedIn() || sessionEpoch !== epoch) return;
  let failed = false;
  if (res.ok && res.data) {
    const page = Array.isArray(res.data.farms) ? res.data.farms : [];
    animalFarmsCache = append ? (animalFarmsCache || []).concat(page) : page;
    animalFarmsTotal = Number.isFinite(Number(res.data.total)) ? Number(res.data.total) : animalFarmsCache.length;
  } else if (res.status === 401) {
    expireServerSession();
    return;
  } else {
    failed = true;
  }
  const list = $("animalFarmList");
  if (!list) return;
  list.innerHTML = failed
    ? `<p class="auth-empty">${esc(authResponseError(res, t("animalFarmListFail")))}</p>`
    : animalFarmListHtml();
}

function wireAnimalDrawerContent(body) {
  const form = body.querySelector("#animalDrawerForm");
  const list = body.querySelector("#animalFarmList");
  const msg = () => body.querySelector("#animalDrawerMsg");
  const say = (text, ok = true) => {
    const el = msg();
    if (!el) return;
    el.classList.toggle("err", !ok);
    el.textContent = text;
  };

  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.busy === "1") return;
      if (!animalSignedIn()) {
        renderAnimalDrawer();
        return;
      }
      form.dataset.busy = "1";
      const btn = form.querySelector("#animalFarmSave");
      if (btn) btn.disabled = true;
      const input = form.querySelector("#animalFarmName");
      const name = (input && input.value.trim())
        || t("animalFarmNameDefault", { type: animalTypeLabel(state.animal.type) });
      const a = state.animal;
      const payloadBody = {
        farm_name: name,
        animal_type: a.type,
        herd_size: a.herd_size,
        shed_area_sqft: a.shed_area_sqft,
        feed_cost_per_day: a.feed_cost_per_day,
        water_liters: a.water_liters,
        temperature_c: a.temperature_c,
      };
      const lastProfit = state.animalLast && state.animalLast.data
        ? Number(state.animalLast.data.monthly_profit_est) : NaN;
      if (Number.isFinite(lastProfit)) payloadBody.monthly_profit_est = lastProfit;

      const res = await apiRequest("/api/animal-farms", { method: "POST", body: payloadBody });
      if (!body.isConnected) return;
      delete form.dataset.busy;
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.farm) {
        SFX.coin();
        if (input) input.value = "";
        if (Array.isArray(animalFarmsCache)) animalFarmsCache.unshift(res.data.farm);
        else {
          animalFarmsCache = [res.data.farm];
          animalFarmsTotal = 1;
        }
        animalFarmsTotal = Math.max(animalFarmsTotal, animalFarmsCache.length);
        if (list) list.innerHTML = animalFarmListHtml();
        say(t("animalFarmSavedMsg"));
      } else if (res.status === 401) {
        SFX.error();
        expireServerSession();
      } else {
        SFX.error();
        const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
        say(detail || t("animalFarmSaveFail"), false);
      }
    });
  }

  if (list) {
    list.addEventListener("click", async (event) => {
      const moreBtn = event.target.closest("[data-load-more]");
      if (moreBtn) {
        moreBtn.disabled = true;
        await loadAnimalFarms({ append: true });
        return;
      }
      const loadBtn = event.target.closest("[data-animal-load]");
      const delBtn = event.target.closest("[data-animal-delete]");
      if (!loadBtn && !delBtn) return;
      if (!animalSignedIn()) {
        renderAnimalDrawer();
        return;
      }
      if (loadBtn) {
        const id = Number(loadBtn.dataset.animalLoad);
        const farm = (animalFarmsCache || []).find((f) => Number(f.id) === id);
        if (!farm) {
          SFX.error();
          say(t("animalFarmLoadFail"), false);
          return;
        }
        loadAnimalFarm(farm);
        return;
      }
      delBtn.disabled = true;
      const id = delBtn.dataset.animalDelete;
      const res = await apiRequest(`/api/animal-farms/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!body.isConnected) return;
      if (res.ok) {
        SFX.click();
        animalFarmsCache = (animalFarmsCache || []).filter((f) => String(f.id) !== String(id));
        animalFarmsTotal = Math.max(0, animalFarmsTotal - 1);
        if (list) list.innerHTML = animalFarmListHtml();
        say(t("animalFarmDeletedMsg"));
      } else if (res.status === 401) {
        SFX.error();
        expireServerSession();
      } else {
        delBtn.disabled = false;
        SFX.error();
        say(t("animalFarmDeleteFail"), false);
      }
    });
  }
}

function loadAnimalFarm(farm) {
  const wanted = farm.animal_type;
  const type = isAnimalType(wanted) ? wanted : "cow_buffalo";
  const missingCustom = parseCustomAnimalType(wanted) !== null && !isAnimalType(wanted);
  const base = animalDefaultsFor(type);
  const pickNum = (value, fallback) => {
    const n = Number(value);
    return value !== null && value !== undefined && value !== "" && Number.isFinite(n) ? n : fallback;
  };
  state.animal = {
    type,
    herd_size: pickNum(farm.herd_size, base.herd_size),
    shed_area_sqft: pickNum(farm.shed_area_sqft, base.shed_area_sqft),
    feed_cost_per_day: pickNum(farm.feed_cost_per_day, base.feed_cost_per_day),
    water_liters: pickNum(farm.water_liters, base.water_liters),
    temperature_c: pickNum(farm.temperature_c, base.temperature_c),
  };
  buildAnimalForm();
  renderAnimalPicker();
  syncAnimal();
  closeAnimalDrawer();
  if (state.view !== "animal") setView("animal", { sound: false });
  SFX.coin();
  clearAnimalError();
  setAnimalMsg(
    missingCustom
      ? t("animalFarmCustomMissing")
      : t("animalFarmLoadedMsg", { name: farm.farm_name || t("animalFarmUntitled") }),
    missingCustom
  );
  markAnimalCardsChanged();
  recommendAnimal();
}

function wireAnimalDrawer() {
  const closeBtn = $("animalDrawerClose");
  const backdrop = $("animalDrawerBackdrop");
  if (closeBtn) {
    closeBtn.addEventListener("click", () => {
      if (window.SFX) SFX.click();
      closeAnimalDrawer();
      const opener = $("animalDrawerBtn");
      if (opener) opener.focus({ preventScroll: true });
    });
  }
  if (backdrop) {
    backdrop.addEventListener("click", () => closeAnimalDrawer());
  }
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !state.animalDrawerOpen) return;
    const dlg = $("infoDialog");
    if (dlg && dlg.open) return;
    closeAnimalDrawer();
    const opener = $("animalDrawerBtn");
    if (opener) opener.focus({ preventScroll: true });
  });
}

function wireAnimal() {
  const picker = $("animalTypePicker");
  if (picker) {
    picker.addEventListener("click", (event) => {
      const btn = event.target.closest(".animal-type-btn");
      if (!btn) return;
      if (!acceptUserInput(event)) return;
      setAnimalType(btn.dataset.animalType);
    });
  }

  const form = $("animalForm");
  if (form) {
    form.addEventListener("input", (event) => {
      const input = event.target.closest ? event.target.closest('input[type="range"][data-animal]') : null;
      if (!input) return;
      if (!acceptUserInput(event)) {
        syncAnimal();
        return;
      }
      const key = input.dataset.animal;
      const field = ANIMAL_FIELDS.find((f) => f.key === key);
      if (!field) return;
      state.animal[key] = Number(input.value);
      paintRange(input);
      const out = $(`animal_${key}_out`);
      if (out) out.innerHTML = animalOutputHtml(field, state.animal[key]);
      if (window.SFX) SFX.tick(sliderRatio(input));
      scheduleAnimalRecommend();
    });
    form.addEventListener("change", (event) => {
      const input = event.target.closest ? event.target.closest('input[type="range"][data-animal]') : null;
      if (!input) return;
      if (acceptUserInput(event) && window.SFX) SFX.select();
    });
  }

  const runBtn = $("animalRunBtn");
  if (runBtn) {
    runBtn.addEventListener("click", (event) => {
      if (!acceptUserInput(event)) return;
      if (!animalSignedIn()) {
        if (window.SFX) SFX.error();
        setAnimalMsg(t("animalNeedLogin"), true);
        renderAnimalView();
        return;
      }
      if (window.SFX) SFX.select();
      setAnimalMsg("");
      clearAnimalError();
      recommendAnimal();
    });
  }

  const drawerBtn = $("animalDrawerBtn");
  if (drawerBtn) {
    drawerBtn.addEventListener("click", (event) => {
      if (!acceptUserInput(event)) return;
      if (window.SFX) SFX.open();
      openAnimalDrawer();
    });
  }
}

/* ---- Report text for the Animal Farm view --------------------------- */
function buildAnimalReportText() {
  const snap = state.animalLast;
  if (!animalSignedIn() || !snap || !snap.data) return "";
  const d = snap.data;
  const y = d.yield || {};
  const r = d.daily_feed_ration || {};
  const p = d.net_profit || {};
  const input = d.input || animalPayload();
  const type = input.animal_type || state.animal.type;
  const yi = animalYieldInfo(y);
  const isCustom = d.custom === true || y.metric === "custom";
  const typeName = isCustom ? (d.animal_label || animalTypeLabel(type)) : animalTypeLabel(type);
  const water = r.water || {};
  const space = r.space || {};

  const L = [];
  L.push(t("metaTitle"));
  L.push(`${t("reportGenerated")}: ${reportDate()}`);
  L.push("");
  L.push(`== ${t("animalReportHeading")} ==`);
  L.push(`${t("animalChipType")}: ${typeName}`);
  L.push(`${t("animalHerd")}: ${num(input.herd_size)} ${animalHerdUnit(type)}`);
  L.push(`${t("animalShed")}: ${num(input.shed_area_sqft)} ${t("animalUnitSqft")}`);
  L.push(`${t("animalFeedBudget")}: ${t("animalPerDay", { v: formatMoney(input.feed_cost_per_day) })}`);
  L.push(`${t("animalWater")}: ${num(input.water_liters, 1)} ${t("animalUnitLiters")}`);
  L.push(`${t("animalTemp")}: ${fmtAnimalTemp(input.temperature_c)}`);
  L.push("");
  L.push(`== ${t("animalProfitKicker")} ==`);
  if (isCustom) {
    L.push(`${t("customAnimalEfficiency")}: ${t("animalEfficiency", { v: num((y.efficiency || 0) * 100, 1) })}`);
    const unitProfit = p.est_profit_per_unit != null ? p.est_profit_per_unit : y.price_per_unit;
    L.push(`${t("customAnimalProfitPerUnit")}: ${formatMoney(unitProfit)}`);
  } else {
    L.push(`${yi.label}: ${t("animalDailyPerAnimal", { v: num(y.daily_per_animal, 2), unit: yi.unit })} · ${t("animalMonthlyYield", { v: num(y.monthly_total, 1), unit: yi.unit })} · ${t("animalEfficiency", { v: num((y.efficiency || 0) * 100, 1) })}`);
  }
  L.push(`${t("animalMonthlyProfit")}: ${formatMoney(p.monthly)}`);
  L.push(`${t("animalAnnualNet")}: ${formatMoney(p.annual)} · ${t("animalMargin", { v: num(p.margin_pct, 1) })}`);
  L.push(`${t("animalRevenue")}: ${formatMoney(p.monthly_revenue)}`);
  L.push(`${t("animalFeedCost")}: ${formatMoney(p.monthly_feed_cost)}`);
  L.push(`${t("animalOtherCosts")}: ${formatMoney(p.monthly_other_cost)}`);
  (d.alerts || []).forEach((a) => L.push(`! ${animalAlertText(a)}`));
  L.push("");
  L.push(`== ${t("animalFeedKicker")} ==`);
  if (isCustom) {
    L.push(`${t("customAnimalFeedDailyLabel")}: ${formatMoney(r.daily_cost)} · ${t("animalFeedSpend", {
      spend: formatMoney(r.daily_cost), budget: formatMoney(r.budget),
    })}`);
  } else {
    L.push(`${t("animalFeedTotalKg", { v: num(r.total_kg, 2) })} · ${t("animalFeedSpend", {
      spend: formatMoney(r.daily_cost), budget: formatMoney(r.budget),
    })}`);
  }
  L.push(`${t("animalFeedRequiredLabel")}: ${formatMoney(r.required_daily_cost)}`);
  (r.items || []).forEach((it) => {
    const label = trOr(`animal_${it.key}`, it.name);
    if (isCustom) {
      const perAnimal = it.per_animal_cost != null ? it.per_animal_cost : r.daily_per_animal_cost;
      const meta = perAnimal != null ? ` (${t("customAnimalFeedItemMeta", { v: formatMoney(perAnimal) })})` : "";
      L.push(`- ${label}: ${formatMoney(it.daily_cost)}${meta}`);
    } else L.push(`- ${label}: ${num(it.total_kg, 2)} kg/day (${formatMoney(it.daily_cost)})`);
  });
  L.push(`${t("animalWaterHeading")}: ${t("animalWaterMeta", {
    have: num(water.available_liters, 1), need: num(water.need_liters, 1),
  })}`);
  L.push(`${t("animalSpaceHeading")}: ${t("animalSpaceMeta", {
    have: num(space.available_sqft, 1), need: num(space.required_sqft, 1),
  })}`);
  L.push("");
  L.push(`== ${t("animalVaxKicker")} ==`);
  if (isCustom && !(d.vaccines || []).length) L.push(t("animalVaxNone"));
  (d.vaccines || []).forEach((v) => {
    L.push(`${t("animalDayN", { n: v.day })} — ${trOr(`animal_${v.key}`, v.name)}: ${trOr(`animal_${v.key}_note`, v.note)}`);
  });
  L.push("");
  L.push(t("reportNote"));
  return L.join("\n");
}

/* ------------------------------------------------------------------ */
/* Round 11: custom crops, custom animals, user guide & tutorial       */
/* ------------------------------------------------------------------ */
let customLoaded = false;
let customLoadPromise = null;

/* Keep an open custom-entry dialog in sync when the account's lists change. */
function refreshCustomModal() {
  if (state.page !== "customCrop" && state.page !== "customAnimal") return;
  const dlg = $("infoDialog");
  if (dlg && dlg.open) openPage(state.page);
}

function setCustomCrops(list) {
  state.customCrops = Array.isArray(list) ? list : [];
  renderCropOptions();
  refreshCustomModal();
}

function setCustomAnimals(list) {
  state.customAnimals = Array.isArray(list) ? list : [];
  renderAnimalPicker();
  if (parseCustomAnimalType(state.animal.type) !== null && !isAnimalType(state.animal.type)) {
    state.animal = { type: "cow_buffalo", ...ANIMAL_DEFAULTS.cow_buffalo };
    buildAnimalForm();
  }
  syncAnimal();
  if (state.animalDrawerOpen) renderAnimalDrawer();
  refreshCustomModal();
}

/* Drop the signed-in account's custom entries (logout, expiry, local clear). */
function resetCustomData() {
  customLoaded = false;
  customLoadPromise = null;
  state.customCrops = [];
  state.customAnimals = [];
  renderCropOptions();
  renderAnimalPicker();
  if (parseCustomAnimalType(state.animal.type) !== null) {
    state.animal = { type: "cow_buffalo", ...ANIMAL_DEFAULTS.cow_buffalo };
    buildAnimalForm();
  }
  syncAnimal();
}

/* Load the account's custom crops and custom animals (JWT). Safe to call more
   than once: concurrent callers share the in-flight promise. */
function loadCustomData({ force = false } = {}) {
  if (!serverSignedIn()) {
    state.customCrops = [];
    state.customAnimals = [];
    customLoaded = false;
    return Promise.resolve();
  }
  if (customLoaded && !force) return Promise.resolve();
  if (customLoadPromise && !force) return customLoadPromise;
  const epoch = sessionEpoch;
  // The list endpoints are paginated (limit/offset, max 100). The pickers need
  // every entry, so walk the pages (bounded) until total is reached.
  const fetchAll = async (base, key) => {
    const items = [];
    let last = { ok: false, status: 0, data: {} };
    for (let page = 0; page < 20; page++) {
      const res = await apiRequest(`${base}?limit=100&offset=${items.length}`);
      last = res;
      if (!res.ok || !res.data) break;
      const rows = Array.isArray(res.data[key]) ? res.data[key] : [];
      items.push(...rows);
      const total = Number.isFinite(Number(res.data.total)) ? Number(res.data.total) : items.length;
      if (!rows.length || items.length >= total) break;
    }
    return { res: last, items };
  };
  const run = (async () => {
    const [cropAll, animalAll] = await Promise.all([
      fetchAll("/api/custom-crops", "crops"),
      fetchAll("/api/custom-animals", "animals"),
    ]);
    if (sessionEpoch !== epoch || !serverSignedIn()) return;
    const cropRes = cropAll.res;
    const animalRes = animalAll.res;
    if (cropRes.status === 401 || animalRes.status === 401) {
      expireServerSession();
      return;
    }
    if (cropRes.ok) state.customCrops = cropAll.items;
    if (animalRes.ok) state.customAnimals = animalAll.items;
    if (cropRes.ok || animalRes.ok) customLoaded = true;
    renderCropOptions();
    renderAnimalPicker();
    if (parseCustomAnimalType(state.animal.type) !== null && !isAnimalType(state.animal.type)) {
      state.animal = { type: "cow_buffalo", ...ANIMAL_DEFAULTS.cow_buffalo };
      buildAnimalForm();
    }
    syncAnimal();
    if (state.animalDrawerOpen) renderAnimalDrawer();
    refreshCustomModal();
  })();
  customLoadPromise = run.finally(() => { customLoadPromise = null; });
  return customLoadPromise;
}

function wireCustomEntry() {
  const addCrop = $("addCropBtn");
  if (addCrop) {
    addCrop.addEventListener("click", () => {
      setPrevCropOpen(false);
      if (window.SFX) SFX.open();
      openPage("customCrop");
    });
  }
  const addAnimal = $("addAnimalBtn");
  if (addAnimal) {
    addAnimal.addEventListener("click", () => {
      if (window.SFX) SFX.open();
      openPage("customAnimal");
    });
  }
}

/* ---- Custom entry dialogs ------------------------------------------ */
function customGuestBody(titleKey, textKey) {
  return `<div class="custom-guest">
    <h3>${esc(t(titleKey))}</h3>
    <p>${esc(t(textKey))}</p>
    <button type="button" class="dlg-btn" data-custom-signin>${esc(t("animalLockBtn"))}</button>
  </div>`;
}

function wireCustomSignIn(el) {
  const btn = el.querySelector("[data-custom-signin]");
  if (btn) {
    btn.addEventListener("click", () => {
      authTab = "login";
      if (window.SFX) SFX.click();
      openPage("account");
    });
  }
}

function formFieldNum(fd, key) {
  const raw = fd.get(key);
  if (raw === null || String(raw).trim() === "") return NaN;
  return Number(raw);
}

function customCropListHtml() {
  const crops = state.customCrops || [];
  if (!crops.length) return `<p class="auth-empty">${esc(t("customCropEmpty"))}</p>`;
  return crops.map((c) => `<div class="custom-item" data-custom-crop="${esc(c.id)}">
    <div class="custom-item-copy">
      <b>${esc(c.name)}</b>
      <small>${esc(t("customCropMeta", {
        // Categories are stored lower-case; show the first letter capitalised.
        cat: c.category ? String(c.category).replace(/^./, (ch) => ch.toUpperCase()) : "",
        days: num(c.duration_days),
        phMin: num(c.ideal_ph_min, 1),
        phMax: num(c.ideal_ph_max, 1),
        water: num(c.water_need),
      }))}</small>
    </div>
    <div class="custom-item-side">
      <span class="custom-profit">${esc(areaMoney(c.est_profit_per_ha))} ${esc(t(areaPerKey()))}</span>
      <button type="button" class="ghost-btn danger" data-custom-crop-delete="${esc(c.id)}">${esc(t("animalDeleteBtn"))}</button>
    </div>
  </div>`).join("");
}

function customCropPage() {
  const title = t("customCropTitle");
  const kicker = t("customCropKicker");
  if (!animalSignedIn()) {
    return {
      title, kicker, icon: "sprout",
      body: customGuestBody("customCropGuestTitle", "customCropGuestText"),
      onMount(el) { wireCustomSignIn(el); },
    };
  }
  const body = `
    <p class="custom-intro">${esc(t("customCropIntro"))}</p>
    <div class="custom-section-head">
      <h3>${esc(t("customSavedHeading"))}</h3>
      <span class="custom-count" id="customCropCount"></span>
    </div>
    <div class="custom-list" id="customCropList">${customCropListHtml()}</div>
    <div class="custom-section-head"><h3>${esc(t("customCropFormHeading"))}</h3></div>
    <form class="dlg-form custom-form" id="customCropForm" novalidate autocomplete="off">
      <div class="custom-grid">
        <div class="dlg-field">
          <label for="ccName">${esc(t("customName"))}</label>
          <input id="ccName" name="name" maxlength="40" placeholder="${esc(t("customCropNamePh"))}" />
        </div>
        <div class="dlg-field">
          <label for="ccCategory">${esc(t("customCategory"))}</label>
          <input id="ccCategory" name="category" maxlength="30" placeholder="${esc(t("customCropCategoryPh"))}" />
        </div>
        <div class="dlg-field">
          <label for="ccWater">${esc(t("customCropWater"))}</label>
          <input id="ccWater" name="water_need" type="number" min="0" max="5000" step="1" inputmode="decimal" placeholder="450" />
        </div>
        <div class="dlg-field">
          <label for="ccDays">${esc(t("customCropDays"))}</label>
          <input id="ccDays" name="duration_days" type="number" min="1" max="1095" step="1" inputmode="numeric" placeholder="120" />
        </div>
        <div class="dlg-field">
          <label for="ccPhMin">${esc(t("customCropPhMin"))}</label>
          <input id="ccPhMin" name="ideal_ph_min" type="number" min="0" max="14" step="0.1" inputmode="decimal" placeholder="6.0" />
        </div>
        <div class="dlg-field">
          <label for="ccPhMax">${esc(t("customCropPhMax"))}</label>
          <input id="ccPhMax" name="ideal_ph_max" type="number" min="0" max="14" step="0.1" inputmode="decimal" placeholder="7.5" />
        </div>
        <div class="dlg-field">
          <label for="ccProfit">${esc(t("customCropProfit", { area: areaShort() }))}</label>
          <input id="ccProfit" name="est_profit" type="number" step="any" inputmode="decimal" placeholder="50000" />
        </div>
      </div>
      <p class="custom-note">${esc(t("customCropFormNote", { area: areaShort() }))}</p>
      <p class="rate-msg" id="customCropMsg" role="status"></p>
      <div class="dlg-actions">
        <button type="submit" class="dlg-btn" id="customCropSave">${esc(t("customSaveBtn"))}</button>
      </div>
    </form>`;

  return {
    title, kicker, icon: "sprout", body,
    onMount(el) {
      const form = el.querySelector("#customCropForm");
      const listEl = el.querySelector("#customCropList");
      const msg = () => el.querySelector("#customCropMsg");
      const say = (text, ok = true) => {
        const m = msg();
        if (!m) return;
        m.classList.toggle("err", !ok);
        m.textContent = text;
      };
      const paintList = () => {
        const count = el.querySelector("#customCropCount");
        if (listEl) listEl.innerHTML = customCropListHtml();
        if (count) count.textContent = t("customCount", { n: (state.customCrops || []).length });
      };
      paintList();
      if (!customLoaded && !customLoadPromise) loadCustomData();

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (form.dataset.busy === "1") return;
        const fd = new FormData(form);
        const name = String(fd.get("name") || "").trim().replace(/\s+/g, " ");
        const category = String(fd.get("category") || "").trim().replace(/\s+/g, " ");
        if (!name || !category) {
          if (window.SFX) SFX.error();
          say(t("customErrRequired"), false);
          return;
        }
        const water = formFieldNum(fd, "water_need");
        const days = formFieldNum(fd, "duration_days");
        const phMin = formFieldNum(fd, "ideal_ph_min");
        const phMax = formFieldNum(fd, "ideal_ph_max");
        const profit = formFieldNum(fd, "est_profit");
        if (![water, days, phMin, phMax, profit].every(Number.isFinite)) {
          if (window.SFX) SFX.error();
          say(t("customErrNumber"), false);
          return;
        }
        if (phMin > phMax) {
          if (window.SFX) SFX.error();
          say(t("customCropPhErr"), false);
          return;
        }
        const okRange = water >= 0 && water <= 5000
          && Number.isInteger(days) && days >= 1 && days <= 1095
          && phMin >= 0 && phMax <= 14
          && profit >= -10000000 && profit <= 100000000;
        if (!okRange) {
          if (window.SFX) SFX.error();
          say(t("customErrRange"), false);
          return;
        }
        form.dataset.busy = "1";
        const saveBtn = el.querySelector("#customCropSave");
        if (saveBtn) saveBtn.disabled = true;
        const res = await apiRequest("/api/custom-crops", {
          method: "POST",
          body: {
            name,
            category,
            water_need: water,
            duration_days: days,
            ideal_ph_min: phMin,
            ideal_ph_max: phMax,
            // Round to paise so acre/bigha conversions do not store float noise.
            est_profit_per_ha: Math.round(profit * areaFactor() * 100) / 100,
          },
        });
        if (!el.isConnected) return;
        delete form.dataset.busy;
        if (saveBtn) saveBtn.disabled = false;
        if (res.ok && res.data && res.data.crop) {
          state.customCrops = [res.data.crop, ...(state.customCrops || [])];
          renderCropOptions();
          paintList();
          form.reset();
          if (window.SFX) SFX.coin();
          say(t("customCropSaved"));
        } else if (res.status === 401) {
          if (window.SFX) SFX.error();
          expireServerSession();
        } else {
          if (window.SFX) SFX.error();
          const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
          say(detail || (res.network ? t("authErrNetwork") : t("customSaveFail")), false);
        }
      });

      if (listEl) {
        listEl.addEventListener("click", async (event) => {
          const btn = event.target.closest("[data-custom-crop-delete]");
          if (!btn || btn.disabled) return;
          btn.disabled = true;
          const id = btn.dataset.customCropDelete;
          const rec = (state.customCrops || []).find((c) => String(c.id) === String(id));
          const res = await apiRequest(`/api/custom-crops/${encodeURIComponent(id)}`, { method: "DELETE" });
          if (!el.isConnected) return;
          if (res.ok || res.status === 404) {
            state.customCrops = (state.customCrops || []).filter((c) => String(c.id) !== String(id));
            const wasSelected = Boolean(rec && state.advanced.previous_crop === rec.name);
            if (wasSelected) state.advanced.previous_crop = "";
            renderCropOptions();
            if (wasSelected) {
              updateAdvCount();
              markAdvancedChanged("previous_crop");
              scheduleRecommend();
            }
            paintList();
            if (window.SFX) SFX.click();
            say(t("customCropDeleted"));
          } else if (res.status === 401) {
            if (window.SFX) SFX.error();
            expireServerSession();
          } else {
            btn.disabled = false;
            if (window.SFX) SFX.error();
            const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
            say(detail || t("customDeleteFail"), false);
          }
        });
      }
    },
  };
}

function customAnimalListHtml() {
  const animals = state.customAnimals || [];
  if (!animals.length) return `<p class="auth-empty">${esc(t("customAnimalEmpty"))}</p>`;
  return animals.map((a) => `<div class="custom-item" data-custom-animal="${esc(a.id)}">
    <div class="custom-item-copy">
      <b><span aria-hidden="true">${customAnimalEmoji(a)}</span> ${esc(a.name)}</b>
      <small>${esc(t("customAnimalMeta", {
        cat: a.category,
        feed: formatMoney(a.daily_feed_cost),
        water: num(a.daily_water_l, 1),
        shed: num(a.shed_area_per_unit_sqft, 1),
      }))}</small>
    </div>
    <div class="custom-item-side">
      <span class="custom-profit">${esc(t("customAnimalProfitBadge", { v: formatMoney(a.est_monthly_profit_per_unit) }))}</span>
      <button type="button" class="ghost-btn danger" data-custom-animal-delete="${esc(a.id)}">${esc(t("animalDeleteBtn"))}</button>
    </div>
  </div>`).join("");
}

function customAnimalPage() {
  const title = t("customAnimalTitle");
  const kicker = t("customAnimalKicker");
  if (!animalSignedIn()) {
    return {
      title, kicker, icon: "paw",
      body: customGuestBody("customAnimalGuestTitle", "customAnimalGuestText"),
      onMount(el) { wireCustomSignIn(el); },
    };
  }
  const body = `
    <p class="custom-intro">${esc(t("customAnimalIntro"))}</p>
    <div class="custom-section-head">
      <h3>${esc(t("customSavedHeading"))}</h3>
      <span class="custom-count" id="customAnimalCount"></span>
    </div>
    <div class="custom-list" id="customAnimalList">${customAnimalListHtml()}</div>
    <div class="custom-section-head"><h3>${esc(t("customAnimalFormHeading"))}</h3></div>
    <form class="dlg-form custom-form" id="customAnimalForm" novalidate autocomplete="off">
      <div class="custom-grid">
        <div class="dlg-field">
          <label for="caName">${esc(t("customName"))}</label>
          <input id="caName" name="name" maxlength="40" placeholder="${esc(t("customAnimalNamePh"))}" />
        </div>
        <div class="dlg-field">
          <label for="caCategory">${esc(t("customCategory"))}</label>
          <input id="caCategory" name="category" maxlength="30" placeholder="${esc(t("customAnimalCategoryPh"))}" />
        </div>
        <div class="dlg-field">
          <label for="caFeed">${esc(t("customAnimalFeed"))}</label>
          <input id="caFeed" name="daily_feed_cost" type="number" min="0" max="100000" step="any" inputmode="decimal" placeholder="60" />
        </div>
        <div class="dlg-field">
          <label for="caWater">${esc(t("customAnimalWater"))}</label>
          <input id="caWater" name="daily_water_l" type="number" min="0" max="10000" step="any" inputmode="decimal" placeholder="8" />
        </div>
        <div class="dlg-field">
          <label for="caShed">${esc(t("customAnimalShed"))}</label>
          <input id="caShed" name="shed_area_per_unit_sqft" type="number" min="0" max="10000" step="any" inputmode="decimal" placeholder="12" />
        </div>
        <div class="dlg-field">
          <label for="caProfit">${esc(t("customAnimalProfit"))}</label>
          <input id="caProfit" name="est_monthly_profit_per_unit" type="number" step="any" inputmode="decimal" placeholder="900" />
        </div>
      </div>
      <p class="custom-note">${esc(t("customAnimalFormNote"))}</p>
      <p class="rate-msg" id="customAnimalMsg" role="status"></p>
      <div class="dlg-actions">
        <button type="submit" class="dlg-btn" id="customAnimalSave">${esc(t("customSaveBtn"))}</button>
      </div>
    </form>`;

  return {
    title, kicker, icon: "paw", body,
    onMount(el) {
      const form = el.querySelector("#customAnimalForm");
      const listEl = el.querySelector("#customAnimalList");
      const msg = () => el.querySelector("#customAnimalMsg");
      const say = (text, ok = true) => {
        const m = msg();
        if (!m) return;
        m.classList.toggle("err", !ok);
        m.textContent = text;
      };
      const paintList = () => {
        const count = el.querySelector("#customAnimalCount");
        if (listEl) listEl.innerHTML = customAnimalListHtml();
        if (count) count.textContent = t("customCount", { n: (state.customAnimals || []).length });
      };
      paintList();
      if (!customLoaded && !customLoadPromise) loadCustomData();

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (form.dataset.busy === "1") return;
        const fd = new FormData(form);
        const name = String(fd.get("name") || "").trim().replace(/\s+/g, " ");
        const category = String(fd.get("category") || "").trim().replace(/\s+/g, " ");
        if (!name || !category) {
          if (window.SFX) SFX.error();
          say(t("customErrRequired"), false);
          return;
        }
        const feed = formFieldNum(fd, "daily_feed_cost");
        const water = formFieldNum(fd, "daily_water_l");
        const shed = formFieldNum(fd, "shed_area_per_unit_sqft");
        const profit = formFieldNum(fd, "est_monthly_profit_per_unit");
        if (![feed, water, shed, profit].every(Number.isFinite)) {
          if (window.SFX) SFX.error();
          say(t("customErrNumber"), false);
          return;
        }
        const okRange = feed >= 0 && feed <= 100000 && water >= 0 && water <= 10000
          && shed >= 0 && shed <= 10000 && profit >= -10000000 && profit <= 10000000;
        if (!okRange) {
          if (window.SFX) SFX.error();
          say(t("customAnimalErrRange"), false);
          return;
        }
        form.dataset.busy = "1";
        const saveBtn = el.querySelector("#customAnimalSave");
        if (saveBtn) saveBtn.disabled = true;
        const res = await apiRequest("/api/custom-animals", {
          method: "POST",
          body: {
            name,
            category,
            daily_feed_cost: feed,
            daily_water_l: water,
            shed_area_per_unit_sqft: shed,
            est_monthly_profit_per_unit: profit,
          },
        });
        if (!el.isConnected) return;
        delete form.dataset.busy;
        if (saveBtn) saveBtn.disabled = false;
        if (res.ok && res.data && res.data.animal) {
          state.customAnimals = [res.data.animal, ...(state.customAnimals || [])];
          renderAnimalPicker();
          syncAnimal();
          paintList();
          form.reset();
          if (window.SFX) SFX.coin();
          say(t("customAnimalSaved"));
        } else if (res.status === 401) {
          if (window.SFX) SFX.error();
          expireServerSession();
        } else {
          if (window.SFX) SFX.error();
          const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
          say(detail || (res.network ? t("authErrNetwork") : t("customSaveFail")), false);
        }
      });

      if (listEl) {
        listEl.addEventListener("click", async (event) => {
          const btn = event.target.closest("[data-custom-animal-delete]");
          if (!btn || btn.disabled) return;
          btn.disabled = true;
          const id = btn.dataset.customAnimalDelete;
          const res = await apiRequest(`/api/custom-animals/${encodeURIComponent(id)}`, { method: "DELETE" });
          if (!el.isConnected) return;
          if (res.ok || res.status === 404) {
            state.customAnimals = (state.customAnimals || []).filter((a) => String(a.id) !== String(id));
            renderAnimalPicker();
            if (state.animal.type === `custom:${id}`) {
              const keepRun = state.view === "animal" && animalSignedIn();
              setAnimalType("cow_buffalo", { run: keepRun, sound: false });
              state.animalLast = null;
              renderAnimalView();
            } else {
              syncAnimal();
            }
            paintList();
            if (window.SFX) SFX.click();
            say(t("customAnimalDeleted"));
          } else if (res.status === 401) {
            if (window.SFX) SFX.error();
            expireServerSession();
          } else {
            btn.disabled = false;
            if (window.SFX) SFX.error();
            const detail = res.data && typeof res.data.detail === "string" && res.data.detail;
            say(detail || t("customDeleteFail"), false);
          }
        });
      }
    },
  };
}

/* ---- User guide ----------------------------------------------------- */
function guidePage() {
  const sec = (titleKey, ...keys) => `<section class="guide-sec">
    <h3>${esc(t(titleKey))}</h3>
    ${keys.map((k) => `<p>${esc(t(k))}</p>`).join("")}
  </section>`;
  const body = `
    <div class="guide-hero">
      <p>${esc(t("guideIntro"))}</p>
      <div class="guide-hero-actions">
        <button type="button" class="dlg-btn" data-guide-tutorial>${esc(t("guideStartTut"))}</button>
        <button type="button" class="ghost-btn" data-guide-crop>${esc(t("guideOpenCropModal"))}</button>
        <button type="button" class="ghost-btn" data-guide-animal>${esc(t("guideOpenAnimalModal"))}</button>
      </div>
    </div>
    ${sec("guideSecStartTitle", "guideStartP1", "guideStartP2")}
    ${sec("guideSecCropTitle", "guideCropP1", "guideCropP2", "guideCropP3", "guideCropP4")}
    ${sec("guideSecRotationTitle", "guideRotationP1", "guideRotationP2", "guideRotationP3")}
    ${sec("guideSecAnimalTitle", "guideAnimalP1", "guideAnimalP2", "guideAnimalP3", "guideAnimalCustom")}
    ${sec("guideSecCustomTitle", "guideCustomP1", "guideCustomP2")}
    ${sec("guideSecViewTitle", "guideViewP1", "guideViewP2")}
    ${sec("guideSecAccountTitle", "guideAccountP1", "guideAccountP2")}
    ${sec("guideSecTipsTitle", "guideTipsP1")}
    <div class="dlg-actions">
      <button type="button" class="dlg-btn" data-guide-tutorial>${esc(t("guideStartTut"))}</button>
      <button type="button" class="ghost-btn" data-guide-close>${esc(t("guideClose"))}</button>
    </div>`;

  return {
    title: t("guideTitle"),
    kicker: t("guideKicker"),
    icon: "guide",
    body,
    onMount(el) {
      el.querySelectorAll("[data-guide-tutorial]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (window.SFX) SFX.click();
          if (tutorialStep >= TUTORIAL_STEPS.length) tutorialStep = 0;
          openPage("tutorial");
        });
      });
      const cropBtn = el.querySelector("[data-guide-crop]");
      if (cropBtn) cropBtn.addEventListener("click", () => { if (window.SFX) SFX.click(); openPage("customCrop"); });
      const animalBtn = el.querySelector("[data-guide-animal]");
      if (animalBtn) animalBtn.addEventListener("click", () => { if (window.SFX) SFX.click(); openPage("customAnimal"); });
      const closeBtn = el.querySelector("[data-guide-close]");
      if (closeBtn) closeBtn.addEventListener("click", () => { if (window.SFX) SFX.click(); closeDialog(); });
    },
  };
}

/* ---- Interactive tutorial ------------------------------------------- */
let tutorialStep = 0;
const tutorialSeen = new Set();
let tourToastTimer = null;

const TUTORIAL_STEPS = [
  { icon: "🌾", titleKey: "tut_s0_t", textKey: "tut_s0_x" },
  { icon: "🔀", titleKey: "tut_s1_t", textKey: "tut_s1_x", view: "crop", targets: ["#viewSwitch"] },
  { icon: "🎚️", titleKey: "tut_s2_t", textKey: "tut_s2_x", view: "crop", targets: ["#soilForm"] },
  { icon: "⚡", titleKey: "tut_s3_t", textKey: "tut_s3_x", view: "crop", targets: ["#presets"] },
  { icon: "🧮", titleKey: "tut_s4_t", textKey: "tut_s4_x", view: "crop", targets: ["#advancedBody"] },
  { icon: "🌱", titleKey: "tut_s5_t", textKey: "tut_s5_x", view: "crop", targets: ["#prevCropPicker", "#addCropBtn"] },
  { icon: "📊", titleKey: "tut_s6_t", textKey: "tut_s6_x", view: "crop", targets: ["#recommendations"] },
  { icon: "🐄", titleKey: "tut_s7_t", textKey: "tut_s7_x", view: "animal", targets: ["#animalTypePicker", "#animalForm"] },
  { icon: "🐾", titleKey: "tut_s8_t", textKey: "tut_s8_x", view: "animal", targets: ["#addAnimalBtn"] },
  { icon: "🩺", titleKey: "tut_s9_t", textKey: "tut_s9_x", view: "animal", targets: ["#animalCards", "#animalLock"] },
  { icon: "☰", titleKey: "tut_s10_t", textKey: "tut_s10_x", targets: ["#menuBtn"] },
];

function showTourToast(text) {
  const el = $("tourToast");
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(tourToastTimer);
  tourToastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

function pulseTour(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  const details = el.closest("details.advanced");
  if (details && !details.open) details.open = true;
  el.classList.remove("tour-pulse");
  void el.offsetWidth;
  el.classList.add("tour-pulse");
  setTimeout(() => el.classList.remove("tour-pulse"), 2800);
  return el;
}

function tutorialTry(step) {
  if (!step) return;
  closeDialog();
  if (step.view) setView(step.view, { sound: false });
  setTimeout(() => {
    const els = (step.targets || []).map(pulseTour).filter(Boolean);
    const visible = els.filter((el) => el.getClientRects().length > 0);
    const first = visible[0] || els[0];
    if (first) {
      try { first.scrollIntoView({ behavior: "smooth", block: "center" }); } catch { first.scrollIntoView(); }
      if (first.matches && first.matches("button, [href], input, select, textarea, [tabindex]")) {
        first.focus({ preventScroll: true });
      }
    }
    showTourToast(t("tutTryToast", { title: t(step.titleKey) }));
  }, 170);
  if (window.SFX) SFX.coin();
}

function tutorialPage() {
  const total = TUTORIAL_STEPS.length;
  const done = tutorialStep >= total;
  const stepIdx = done ? total - 1 : Math.max(0, tutorialStep);
  const pctDone = done ? 100 : Math.round(((stepIdx + 1) / total) * 100);
  if (!done) tutorialSeen.add(stepIdx);
  const rail = TUTORIAL_STEPS.map((s, i) => {
    const current = !done && i === stepIdx;
    const seen = tutorialSeen.has(i) || i < stepIdx || done;
    return `<button type="button" class="tut-rail-btn ${current ? "current" : ""} ${seen ? "done" : ""}"
      data-tut-go="${i}" aria-label="${esc(t("tutStepOf", { i: i + 1, n: total }))}"
      ${current ? 'aria-current="step"' : ""}>${i + 1}</button>`;
  }).join("");
  const progress = `<div class="tut-progress">
    <div class="tut-progress-top">
      <span>${esc(t("tutStepOf", { i: stepIdx + 1, n: total }))}</span>
      <span>${esc(t("tutProgress", { p: pctDone }))}</span>
    </div>
    <div class="tut-bar"><i style="width:${pctDone}%"></i></div>
  </div>`;
  const head = `${progress}<div class="tut-rail" role="group" aria-label="${esc(t("tutRailAria"))}">${rail}</div>`;
  const guideBtn = `<button type="button" class="ghost-btn" data-tut-guide>${esc(t("tutDoneGuide"))}</button>`;
  const closeBtn = `<button type="button" class="ghost-btn" data-tut-close>${esc(t("tutClose"))}</button>`;

  let body;
  if (done) {
    body = `${head}
      <div class="tut-complete">
        <span class="tut-step-ico" aria-hidden="true">🏆</span>
        <h3>${esc(t("tutDoneTitle"))}</h3>
        <p>${esc(t("tutDoneText"))}</p>
        <div class="tut-complete-actions">
          <button type="button" class="dlg-btn" data-tut-guide>${esc(t("tutDoneGuide"))}</button>
          <button type="button" class="ghost-btn" data-tut-restart>${esc(t("tutRestart"))}</button>
          <button type="button" class="ghost-btn" data-tut-close>${esc(t("tutClose"))}</button>
        </div>
      </div>`;
  } else {
    const step = TUTORIAL_STEPS[stepIdx];
    body = `${head}
      <div class="tut-card">
        <div class="tut-step-top">
          <span class="tut-step-ico" aria-hidden="true">${step.icon}</span>
          <div>
            <span class="tut-step-num">${esc(t("tutStepOf", { i: stepIdx + 1, n: total }))}</span>
            <h3>${esc(t(step.titleKey))}</h3>
          </div>
        </div>
        <p class="tut-step-text">${esc(t(step.textKey))}</p>
        <div class="tut-actions">
          ${step.targets ? `<button type="button" class="ghost-btn tut-try" data-tut-try="${stepIdx}">${esc(t("tutTry"))}</button>` : ""}
          <span class="spacer"></span>
          <button type="button" class="ghost-btn" data-tut-prev ${stepIdx === 0 ? "disabled" : ""}>${esc(t("tutBack"))}</button>
          <button type="button" class="dlg-btn" data-tut-next>${esc(t("tutNext"))}</button>
        </div>
      </div>
      <div class="tut-actions">
        ${guideBtn}
        <span class="spacer"></span>
        ${closeBtn}
      </div>`;
  }

  return {
    title: t("tutTitle"),
    kicker: t("tutKicker"),
    icon: "tutorial",
    // The wrapper is rebuilt with the body on every step, so the delegated
    // click listener below is attached to a fresh element each time instead of
    // stacking duplicate listeners on the persistent #infoBody container.
    body: `<div class="tut-wrap">${body}</div>`,
    onMount(el) {
      const root = el.querySelector(".tut-wrap");
      if (!root) return;
      root.addEventListener("click", (event) => {
        const go = event.target.closest("[data-tut-go]");
        if (go) {
          tutorialStep = Number(go.dataset.tutGo) || 0;
          tutorialSeen.add(tutorialStep);
          if (window.SFX) SFX.click();
          openPage("tutorial");
          return;
        }
        if (event.target.closest("[data-tut-prev]")) {
          if (tutorialStep > 0) tutorialStep -= 1;
          if (window.SFX) SFX.click();
          openPage("tutorial");
          return;
        }
        if (event.target.closest("[data-tut-next]")) {
          tutorialSeen.add(tutorialStep);
          tutorialStep = Math.min(TUTORIAL_STEPS.length, tutorialStep + 1);
          if (window.SFX) SFX.select();
          openPage("tutorial");
          return;
        }
        if (event.target.closest("[data-tut-restart]")) {
          tutorialStep = 0;
          tutorialSeen.clear();
          if (window.SFX) SFX.click();
          openPage("tutorial");
          return;
        }
        const tryBtn = event.target.closest("[data-tut-try]");
        if (tryBtn) {
          tutorialTry(TUTORIAL_STEPS[Number(tryBtn.dataset.tutTry)]);
          return;
        }
        if (event.target.closest("[data-tut-guide]")) {
          if (window.SFX) SFX.click();
          openPage("guide");
          return;
        }
        if (event.target.closest("[data-tut-close]")) {
          if (window.SFX) SFX.click();
          closeDialog();
        }
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
(async function init() {
  applyStaticI18n();
  wireBackground();
  buildForm();
  try {
    const cropsRes = await apiRequest("/api/crops");
    const crops = (cropsRes.ok && cropsRes.data && cropsRes.data.crops) || [];
    buildAdvanced(crops);
  } catch {
    buildAdvanced([]);
  }
  wireAudio();
  wireAdvanced();
  wireInsights();
  // Round 12: plot size field + Click to Apply on the rotation timeline.
  wireFarmDeck();
  syncPlotSize();
  wireMenu();
  wireDialog();
  wirePresets();
  wireFarmSave();
  // Round 10: Crop / Animal switcher, livestock sliders, cards and drawer.
  buildAnimalForm();
  syncAnimal();
  wireViewSwitch();
  wireAnimal();
  wireAnimalDrawer();
  wireCustomEntry();
  renderAnimalView();
  await loadPresets().catch(() => {});
  // Restore a server session (GET /api/auth/me) and apply its saved preferences
  // and default preset before the first recommendation run.
  const presetRestored = await restoreSession().catch(() => false);
  if (!presetRestored) applyPreset(0, { sound: false });
  loadMetrics();
  recommend();
  armReady();
})();

// Chromium restores form control values (and can replay input events) around
// pageshow, which would silently overwrite the preset or desync the sliders
// from `state`. Keep non-user input listeners inert while restoration settles,
// re-assert our authoritative state briefly, then let everything through.
// Real user gestures are accepted immediately (see acceptUserInput).
let readyTimer = null;
function armReady() {
  state.ready = false;
  clearTimeout(readyTimer);
  syncControls();
  requestAnimationFrame(() => { if (!state.ready) syncControls(); });
  setTimeout(() => { if (!state.ready) syncControls(); }, 140);
  readyTimer = setTimeout(() => {
    if (state.ready) return;
    syncControls();
    state.ready = true;
  }, 400);
}

window.addEventListener("pageshow", (event) => {
  if (event.persisted) armReady();
  else syncControls();
});
requestAnimationFrame(syncControls);
