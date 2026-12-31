    (() => {
      "use strict";

      const PREDICT_ENDPOINT = "/api/recommend";

      const DEFAULTS = {
        N: "90",
        P: "42",
        K: "43",
        temperature: "26",
        humidity: "72",
        ph: "6.5",
        rainfall: "120",
        irrigation_mm: "0",
        previous_crop: "",
        market_pressure: "0",
        top_k: "5",
        profit_weight: "0.5",
      };

      const form = document.getElementById("predictForm");
      const submitBtn = document.getElementById("submitBtn");
      const resetBtn = document.getElementById("resetBtn");
      const statusEl = document.getElementById("status");
      const errorBox = document.getElementById("errorBox");
      const emptyState = document.getElementById("emptyState");
      const resultsContent = document.getElementById("resultsContent");
      const topCard = document.getElementById("topCard");
      const diagnosisBox = document.getElementById("diagnosisBox");
      const recList = document.getElementById("recList");
      const modelBadge = document.getElementById("modelBadge");

      const currency = new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 0,
      });

      function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      }

      function clear(node) {
        node.replaceChildren();
      }

      function isNumber(value) {
        return typeof value === "number" && Number.isFinite(value);
      }

      function fmt(value, digits = 0) {
        return isNumber(value)
          ? value.toLocaleString("en-IN", {
              minimumFractionDigits: digits,
              maximumFractionDigits: digits,
            })
          : "\u2014";
      }

      function pct(value) {
        return isNumber(value) ? `${(value * 100).toFixed(1)}%` : "\u2014";
      }

      function money(value) {
        return isNumber(value) ? `${currency.format(value)}/ha` : "\u2014";
      }

      function fieldValue(name) {
        const input = form.elements.namedItem(name);
        return input ? input.value : "";
      }

      function buildPayload() {
        const payload = {
          N: Number(fieldValue("N")),
          P: Number(fieldValue("P")),
          K: Number(fieldValue("K")),
          temperature: Number(fieldValue("temperature")),
          humidity: Number(fieldValue("humidity")),
          ph: Number(fieldValue("ph")),
          rainfall: Number(fieldValue("rainfall")),
          irrigation_mm: Number(fieldValue("irrigation_mm")),
          market_pressure: Number(fieldValue("market_pressure")),
          top_k: Math.round(Number(fieldValue("top_k"))),
          profit_weight: Number(fieldValue("profit_weight")),
        };
        const previousCrop = fieldValue("previous_crop").trim();
        if (previousCrop) payload.previous_crop = previousCrop;
        return payload;
      }

      async function readJson(response) {
        const text = await response.text();
        if (!text) return null;
        try {
          return JSON.parse(text);
        } catch {
          return { detail: text.slice(0, 400) };
        }
      }

      function describeError(data, status) {
        if (!data) return `Request failed (HTTP ${status}).`;
        if (typeof data.detail === "string") return data.detail;
        if (Array.isArray(data.detail)) {
          const parts = data.detail.map((item) => {
            const loc = Array.isArray(item && item.loc)
              ? item.loc.filter((part) => part !== "body").join(".")
              : "";
            const msg = (item && item.msg) || "Invalid value";
            return loc ? `${loc}: ${msg}` : msg;
          });
          return parts.join(" ");
        }
        return `Request failed (HTTP ${status}).`;
      }

      function showError(message) {
        errorBox.textContent = message;
        errorBox.hidden = false;
        emptyState.hidden = true;
        resultsContent.hidden = true;
        modelBadge.hidden = true;
        statusEl.textContent = "";
      }

      function showEmpty() {
        errorBox.hidden = true;
        errorBox.textContent = "";
        resultsContent.hidden = true;
        emptyState.hidden = false;
        modelBadge.hidden = true;
      }

      function addStat(container, label, value) {
        const box = el("div", "stat");
        box.append(el("span", "", label), el("strong", "", value));
        container.append(box);
      }

      function addDiag(container, label, value) {
        const box = el("div");
        box.append(el("span", "", label), el("strong", "", value));
        container.append(box);
      }

      function renderTopCard(top) {
        const card = el("article", "top-card");
        const head = el("div", "top-head");
        const title = el("div");
        title.append(
          el("p", "eyebrow", "Top recommendation"),
          el("h3", "crop-name", top.crop || "Unknown crop")
        );
        head.append(title, el("span", "pill", top.category_label || top.category || "Crop"));
        card.append(head);

        const stats = el("div", "stats");
        addStat(stats, "Suitability", pct(top.suitability));
        addStat(stats, "Match score", fmt(top.score, 3));
        addStat(stats, "Expected profit", money(top.expected_profit));
        addStat(stats, "Duration", `${fmt(top.duration_days)} days`);
        addStat(stats, "Water need", `${fmt(top.water_need_mm)} mm`);
        addStat(stats, "Irrigation gap", `${fmt(top.irrigation_gap_mm)} mm`);
        card.append(stats);

        if (Array.isArray(top.warnings) && top.warnings.length) {
          const warn = el("div", "warnings");
          warn.append(el("strong", "", "Watch-outs"));
          const list = el("ul");
          top.warnings.forEach((warning) => list.append(el("li", "", warning)));
          warn.append(list);
          card.append(warn);
        }
        return card;
      }

      function renderDiagnosis(diagnosis) {
        if (!diagnosis || typeof diagnosis !== "object") return;
        const box = el("section", "diagnosis");
        box.append(el("h3", "", "Soil diagnosis"));

        const grid = el("div", "diag-grid");
        const fertility = isNumber(diagnosis.fertility_score)
          ? `${Math.round(diagnosis.fertility_score * 100)}%`
          : "\u2014";
        addDiag(
          grid,
          "Fertility",
          diagnosis.fertility_label
            ? `${diagnosis.fertility_label} (${fertility})`
            : fertility
        );
        addDiag(grid, "pH status", diagnosis.ph_status || "\u2014");
        addDiag(grid, "Limiting nutrient", diagnosis.limiting_nutrient || "\u2014");
        box.append(grid);

        if (Array.isArray(diagnosis.notes) && diagnosis.notes.length) {
          const list = el("ul");
          diagnosis.notes.forEach((note) => list.append(el("li", "", note)));
          box.append(list);
        }
        diagnosisBox.append(box);
      }

      function renderList(recommendations) {
        recommendations.forEach((item, index) => {
          const row = el("li", "rec-item");
          row.append(el("span", "rank", index + 1));

          const body = el("div", "rec-body");
          const heading = el("div", "rec-row");
          heading.append(
            el("strong", "rec-name", item.crop || "Unknown crop"),
            el("span", "pill small", item.category_label || item.category || "Crop")
          );
          body.append(heading);

          const bar = el("div", "bar");
          const fill = el("span");
          const share = isNumber(item.suitability)
            ? Math.max(0, Math.min(100, item.suitability * 100))
            : 0;
          fill.style.width = `${share.toFixed(1)}%`;
          bar.append(fill);
          body.append(bar);

          const meta = el("div", "rec-meta");
          meta.append(
            el("span", "", `Suitability ${pct(item.suitability)}`),
            el("span", "", `Profit ${money(item.expected_profit)}`),
            el("span", "", `${fmt(item.duration_days)} days`)
          );
          body.append(meta);
          row.append(body);
          recList.append(row);
        });
      }

      function renderResults(data) {
        clear(topCard);
        clear(diagnosisBox);
        clear(recList);

        const recommendations = Array.isArray(data && data.recommendations)
          ? data.recommendations
          : [];
        const model = data && data.model ? String(data.model) : "";

        modelBadge.textContent = model ? `Model: ${model}` : "";
        modelBadge.hidden = !model;

        if (!recommendations.length) {
          errorBox.textContent =
            "No crop passed the suitability threshold for these readings. Try adjusting the inputs.";
          errorBox.hidden = false;
          emptyState.hidden = true;
          resultsContent.hidden = true;
          statusEl.textContent = "";
          return;
        }

        errorBox.hidden = true;
        errorBox.textContent = "";
        emptyState.hidden = true;
        resultsContent.hidden = false;

        topCard.append(renderTopCard(recommendations[0]));
        renderDiagnosis(data.diagnosis);
        renderList(recommendations);
        statusEl.textContent = `Showing ${recommendations.length} ranked crop${
          recommendations.length === 1 ? "" : "s"
        } for these readings.`;
      }

      function setLoading(loading) {
        submitBtn.disabled = loading;
        submitBtn.textContent = loading ? "Analysing\u2026" : "Recommend crops";
        form.setAttribute("aria-busy", loading ? "true" : "false");
      }

      async function requestRecommendations(payload) {
        let response;
        try {
          response = await fetch(PREDICT_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify(payload),
          });
        } catch {
          throw new Error(
            "Could not reach the recommendation API. Check your connection and try again."
          );
        }
        const data = await readJson(response);
        if (!response.ok) {
          throw new Error(describeError(data, response.status));
        }
        return data;
      }

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!form.reportValidity()) return;

        setLoading(true);
        statusEl.textContent = "Analysing soil and climate readings\u2026";
        errorBox.hidden = true;
        errorBox.textContent = "";

        try {
          const data = await requestRecommendations(buildPayload());
          renderResults(data);
        } catch (error) {
          showError(error instanceof Error ? error.message : String(error));
        } finally {
          setLoading(false);
        }
      });

      resetBtn.addEventListener("click", () => {
        Object.entries(DEFAULTS).forEach(([name, value]) => {
          const input = form.elements.namedItem(name);
          if (input) input.value = value;
        });
        statusEl.textContent = "";
        showEmpty();
        const first = form.elements.namedItem("N");
        if (first && typeof first.focus === "function") first.focus();
      });
    })();
  
