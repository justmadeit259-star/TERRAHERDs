/* CropWise pixel sprites for the recommendation cards.
 *
 * Every crop is painted on a 32x32 pixel grid from a handful of shaded pixel
 * primitives (ellipses, leaves, stems, polygons) and exported as a data URL —
 * no image assets. Each shape is rendered on its own layer and gets a 1 px
 * dark outline before it is composited, which keeps overlapping fruit, leaves
 * and seeds readable at card size. Sprites are built once and cached.
 */
(function () {
  "use strict";

  const S = 32;
  const cache = new Map();

  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

  function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function shade(hex, f) {
    const [r, g, b] = rgb(hex);
    return "#" + [clamp(r * f), clamp(g * f), clamp(b * f)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
  }

  /* Tone set: light, main, dark, optional highlight. */
  function tones(l, m, d, h) {
    return { l, m, d, h: h || null };
  }

  function outlineOf(pal) {
    return shade(pal.d, 0.42);
  }

  function newCanvas() {
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    return c;
  }

  function rot(x, y, cx, cy, deg) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
  }

  function inEllipse(cx, cy, rx, ry, x, y) {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return dx * dx + dy * dy <= 1;
  }

  function brush(ctx) {
    const px = (x, y, color) => {
      x = Math.round(x);
      y = Math.round(y);
      if (x < 0 || y < 0 || x >= S || y >= S) return;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    };

    const rect = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x), Math.round(y), w, h);
    };

    const disc = (cx, cy, r, color) => {
      const r2 = r * r;
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y += 1) {
        for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x += 1) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          if (dx * dx + dy * dy <= r2) px(x, y, color);
        }
      }
    };

    /* Shaded ellipse. Light comes from the top-left of the shape's own
     * local frame; opts.angle rotates the shape (degrees). */
    const ellipse = (cx, cy, rx, ry, pal, opts) => {
      opts = opts || {};
      const a = ((opts.angle || 0) * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const R = Math.ceil(Math.max(rx, ry)) + 1;
      const hl =
        opts.hl === false || !pal.h
          ? null
          : opts.hl || [-rx * 0.34, -ry * 0.38, Math.max(0.9, Math.min(rx, ry) * 0.32)];
      for (let y = Math.floor(cy - R); y <= Math.ceil(cy + R); y += 1) {
        for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x += 1) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const u = dx * cos + dy * sin;
          const v = -dx * sin + dy * cos;
          const q = (u * u) / (rx * rx) + (v * v) / (ry * ry);
          if (q > 1) continue;
          let color = pal.m;
          if (!opts.flat) {
            const t = -(u / rx) * 0.55 - (v / ry) * 0.8;
            color = t > 0.36 ? pal.l : t < -0.32 ? pal.d : pal.m;
            if (hl) {
              const hx = u - hl[0];
              const hy = v - hl[1];
              if (hx * hx + hy * hy <= hl[2] * hl[2]) color = pal.h;
            }
          }
          px(x, y, color);
        }
      }
    };

    const line = (x0, y0, x1, y1, color, thick) => {
      thick = thick || 1;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.max(Math.abs(dx), Math.abs(dy));
      const steps = Math.max(1, Math.ceil(len * 2));
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const x = x0 + dx * t;
        const y = y0 + dy * t;
        if (thick <= 1) px(Math.floor(x), Math.floor(y), color);
        else disc(x, y, thick / 2, color);
      }
    };

    const quad = (p0, c, p1, thick, color) => {
      const N = 30;
      for (let i = 0; i <= N; i += 1) {
        const t = i / N;
        const mt = 1 - t;
        const x = mt * mt * p0[0] + 2 * mt * t * c[0] + t * t * p1[0];
        const y = mt * mt * p0[1] + 2 * mt * t * c[1] + t * t * p1[1];
        disc(x, y, thick / 2, color);
      }
    };

    const poly = (points, pal, opts) => {
      opts = opts || {};
      let minX = S;
      let minY = S;
      let maxX = 0;
      let maxY = 0;
      points.forEach(([x, y]) => {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      });
      for (let y = Math.floor(minY); y <= Math.ceil(maxY); y += 1) {
        for (let x = Math.floor(minX); x <= Math.ceil(maxX); x += 1) {
          const cx = x + 0.5;
          const cy = y + 0.5;
          let inside = false;
          for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
            const [xi, yi] = points[i];
            const [xj, yj] = points[j];
            if ((yi > cy) !== (yj > cy) && cx < ((xj - xi) * (cy - yi)) / (yj - yi) + xi) {
              inside = !inside;
            }
          }
          if (!inside) continue;
          let color = pal.m;
          if (!opts.flat) {
            const t = (cy - minY) / Math.max(1, maxY - minY);
            color = t < 0.3 ? pal.l : t > 0.72 ? pal.d : pal.m;
          }
          px(x, y, color);
        }
      }
    };

    return { px, rect, disc, ellipse, line, quad, poly };
  }

  /* Draw one shape layer, outline its silhouette, then composite it. */
  function stamp(target, outline, draw) {
    const layer = newCanvas();
    const lctx = layer.getContext("2d");
    draw(brush(lctx));

    if (outline) {
      const img = lctx.getImageData(0, 0, S, S);
      const d = img.data;
      const [r, g, b] = rgb(outline);
      const solid = (x, y) =>
        x >= 0 && y >= 0 && x < S && y < S && d[(y * S + x) * 4 + 3] > 0;
      const edge = [];
      for (let y = 0; y < S; y += 1) {
        for (let x = 0; x < S; x += 1) {
          if (solid(x, y)) continue;
          if (
            solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1) ||
            solid(x - 1, y - 1) || solid(x + 1, y - 1) || solid(x - 1, y + 1) || solid(x + 1, y + 1)
          ) {
            edge.push(x, y);
          }
        }
      }
      for (let i = 0; i < edge.length; i += 2) {
        const j = (edge[i + 1] * S + edge[i]) * 4;
        d[j] = r;
        d[j + 1] = g;
        d[j + 2] = b;
        d[j + 3] = 255;
      }
      lctx.putImageData(img, 0, 0);
    }

    target.getContext("2d").drawImage(layer, 0, 0);
  }

  /* Leaf from (x, y) pointing along `angle` (degrees, 0 = right, 90 = down). */
  function leaf(main, x, y, len, wid, angle, pal) {
    const a = (angle * Math.PI) / 180;
    const cx = x + (Math.cos(a) * len) / 2;
    const cy = y + (Math.sin(a) * len) / 2;
    stamp(main, outlineOf(pal), (b) => {
      b.ellipse(cx, cy, len / 2, wid / 2, pal, { angle, hl: false });
      const sx = x + Math.cos(a) * len * 0.14;
      const sy = y + Math.sin(a) * len * 0.14;
      const ex = x + Math.cos(a) * len * 0.84;
      const ey = y + Math.sin(a) * len * 0.84;
      b.line(sx, sy, ex, ey, pal.d, 1);
    });
  }

  function bean(main, x, y, rx, ry, angle, pal, crease) {
    stamp(main, outlineOf(pal), (b) => {
      b.ellipse(x, y, rx, ry, pal, { angle, hl: [-rx * 0.36, -ry * 0.36, Math.max(0.9, ry * 0.4)] });
      if (crease !== false) {
        const [x1, y1] = rot(x - rx * 0.55, y + ry * 0.25, x, y, angle);
        const [x2, y2] = rot(x + rx * 0.55, y + ry * 0.05, x, y, angle);
        b.line(x1, y1, x2, y2, pal.d, 1);
      }
    });
  }

  /* Shared foliage tones. */
  const LEAF = tones("#7cc04a", "#4a9434", "#286020");
  const LEAF_LIGHT = tones("#a6d45c", "#6fae3a", "#3f7424");
  const STEM = tones("#b98a55", "#8a5f33", "#57391c");
  const STEM_GREEN = tones("#9bbf55", "#6f9435", "#3f5c1e");

  const CROPS = {
    /* ------------------------------------------------------------ grains */
    rice() {
      const main = newCanvas();
      const leafDark = tones("#86c24e", "#4f9434", "#2c6322");
      const stalk = tones("#f0d06a", "#c49a32", "#86631f");
      const grain = tones("#f7e488", "#e0b93a", "#a37a20", "#fff8cf");

      leaf(main, 15, 30, 17, 5, -132, LEAF);
      leaf(main, 16, 30, 15, 4.6, -48, LEAF_LIGHT);
      leaf(main, 13, 29, 11, 3.8, -168, leafDark);

      stamp(main, outlineOf(stalk), (b) => {
        b.quad([15, 31], [13.6, 22], [15.6, 13], 2.4, stalk.m);
        b.quad([15.1, 29], [14, 22], [15.8, 14], 0.8, stalk.l);
      });

      stamp(main, outlineOf(grain), (b) => {
        b.ellipse(15.8, 9, 4.6, 8.2, grain, { hl: [-1.7, -3.4, 1.5] });
      });

      /* Kernel chevrons + awns, drawn un-outlined on top of the ear. */
      const b = brush(main.getContext("2d"));
      const seam = shade(grain.d, 1.02);
      for (let i = 0; i < 7; i += 1) {
        const y = 2.6 + i * 1.95;
        const t = (y + 0.5 - 9) / 8.2;
        const half = Math.sqrt(Math.max(0, 1 - t * t)) * 4.2;
        if (half < 1.4) continue;
        b.line(15.8 - half + 0.9, y, 15.8, y + 1.25, seam, 1);
        b.line(15.8 + half - 0.9, y, 15.8, y + 1.25, seam, 1);
      }
      b.px(14, 1, grain.m);
      b.px(16, 0, grain.l);
      b.px(17, 1, grain.m);
      b.px(13, 2, grain.d);
      b.px(18, 2, grain.m);
      return main;
    },

    maize() {
      const main = newCanvas();
      const cob = tones("#ffe066", "#f2bf3a", "#b9821f", "#fff6c2");
      const husk = tones("#a6d45c", "#6aa83a", "#3c6e22");
      const silk = tones("#f2d98a", "#d9b45a", "#a37f33");

      leaf(main, 15, 30, 22, 7.5, -120, husk);
      leaf(main, 16, 30, 22, 7.5, -60, husk);

      stamp(main, outlineOf(cob), (b) => {
        b.ellipse(15.8, 15, 5.4, 9.6, cob, { hl: [-2, -4, 1.6] });
      });

      const b = brush(main.getContext("2d"));
      const seam = shade(cob.d, 1.06);
      for (let row = 0; row < 9; row += 1) {
        const y = 6.8 + row * 1.95;
        const t = (y + 0.5 - 15) / 9.6;
        const half = Math.sqrt(Math.max(0, 1 - t * t)) * 4.9;
        if (half < 1.6) continue;
        b.line(15.8 - half + 0.4, y, 15.8 + half - 0.4, y, seam, 1);
      }
      b.line(13.4, 7.6, 13.4, 22.6, seam, 1);
      b.line(18.2, 7.6, 18.2, 22.6, seam, 1);

      stamp(main, outlineOf(silk), (b) => {
        b.line(15.6, 5.8, 15.2, 1.2, silk.m, 1.3);
        b.line(16.4, 5.8, 19, 1.6, silk.l, 1.2);
        b.line(17, 5.8, 20.6, 3.6, silk.m, 1.1);
      });

      leaf(main, 15.6, 31, 19, 5.6, -112, husk);
      leaf(main, 16.2, 31, 18, 5.2, -68, husk);
      return main;
    },

    /* ------------------------------------------------------------- pulses */
    chickpea() {
      const main = newCanvas();
      const pod = tones("#c7d670", "#93ad46", "#5f7826");
      const pea = tones("#f6e2b4", "#d9b382", "#a67c4e", "#fff3d8");

      leaf(main, 19, 8, 13, 4.8, -38, LEAF);
      leaf(main, 12, 7, 10, 4, 150, LEAF_LIGHT);

      stamp(main, outlineOf(pod), (b) => {
        b.ellipse(15.5, 16.5, 7.2, 10.8, pod, { angle: 30, hl: false });
        const [x1, y1] = rot(15.5 - 5.6, 16.5, 15.5, 16.5, 30);
        const [x2, y2] = rot(15.5 + 5.6, 16.5, 15.5, 16.5, 30);
        b.line(x1, y1, x2, y2, pod.d, 1);
      });

      [
        [11.6, 11.8],
        [15.6, 16.2],
        [19.6, 20.6],
      ].forEach(([x, y]) => {
        stamp(main, outlineOf(pea), (b) => {
          b.ellipse(x, y, 3.25, 3.45, pea, { hl: [-1.1, -1.2, 1.15] });
          b.px(x - 1.2, y + 1.6, pea.d);
          b.px(x - 0.8, y + 2, pea.d);
        });
      });
      return main;
    },

    kidneybeans() {
      const main = newCanvas();
      const red = tones("#e0785c", "#b5543a", "#7d3324", "#ffc0a6");

      leaf(main, 21.5, 8, 12, 4.8, 38, LEAF);
      leaf(main, 8, 8, 11, 4.4, 150, LEAF_LIGHT);

      bean(main, 11.4, 12.4, 5.6, 3.6, -22, red);
      bean(main, 19.8, 16.8, 5.8, 3.7, 22, red);
      bean(main, 12.6, 21.8, 5.6, 3.6, 8, red);

      const b = brush(main.getContext("2d"));
      b.px(9, 11, "#ffe4d4");
      b.px(18, 15, "#ffe4d4");
      b.px(10, 20, "#ffe4d4");
      return main;
    },

    pigeonpeas() {
      const main = newCanvas();
      const pod = tones("#b9cf62", "#86a53c", "#557220");
      const pea = tones("#d6e884", "#a5c24c", "#6b8a2c", "#f0f8be");

      leaf(main, 8, 9, 12, 4.6, 145, LEAF);
      stamp(main, outlineOf(STEM_GREEN), (b) => {
        b.quad([21.5, 10], [23.5, 7], [25, 4], 1.8, STEM_GREEN.m);
      });
      stamp(main, outlineOf(pod), (b) => {
        b.ellipse(15.5, 16.5, 5.8, 11.6, pod, { angle: 32, hl: false });
        const [x1, y1] = rot(12, 16.5, 15.5, 16.5, 32);
        const [x2, y2] = rot(19, 16.5, 15.5, 16.5, 32);
        b.line(x1, y1, x2, y2, pod.d, 1);
      });

      [
        [10.4, 11.4],
        [15.2, 16.2],
        [19.8, 21],
      ].forEach(([x, y]) => {
        stamp(main, outlineOf(pea), (b) => {
          b.ellipse(x, y, 3.05, 3.25, pea, { angle: 20, hl: [-1, -1.1, 1.05] });
          b.px(x - 0.8, y + 1.5, pea.d);
        });
      });
      stamp(main, outlineOf(pod), (b) => b.line(21, 25.4, 23.2, 28.4, pod.d, 1.8));
      return main;
    },

    mothbeans() {
      const main = newCanvas();
      const beanPal = tones("#c2ae68", "#9c8a4a", "#6b5d2f", "#efe2ad");
      const pod = tones("#a9b85a", "#7d8c3a", "#526022");

      leaf(main, 22.5, 8, 12, 4.6, 40, LEAF);
      stamp(main, outlineOf(pod), (b) => {
        b.quad([8, 6], [19, 9], [25.5, 21], 3.2, pod.m);
        b.quad([8, 6], [19, 9], [25.5, 21], 1, pod.l);
      });

      bean(main, 10, 13.5, 3.9, 2.8, -16, beanPal);
      bean(main, 19, 11.6, 4, 2.8, 20, beanPal);
      bean(main, 14, 20.6, 4, 2.9, 8, beanPal);
      bean(main, 22.6, 22.6, 3.8, 2.7, -32, beanPal);
      return main;
    },

    mungbean() {
      const main = newCanvas();
      const pod = tones("#a8d268", "#6fae3a", "#47771f");
      const beanPal = tones("#b4e070", "#7fbe46", "#4c8222", "#ddf49c");

      leaf(main, 9, 8, 12, 4.6, 140, LEAF_LIGHT);
      leaf(main, 22, 28, 12, 4.4, -38, LEAF);

      stamp(main, outlineOf(pod), (b) => {
        b.ellipse(16.2, 15, 5.4, 10.8, pod, { angle: -28, hl: false });
        const [x1, y1] = rot(16.2, 8, 16.2, 15, -28);
        const [x2, y2] = rot(16.2, 22, 16.2, 15, -28);
        b.line(x1, y1, x2, y2, pod.d, 1);
      });

      [
        [20.6, 9],
        [17.8, 12.4],
        [14.8, 16],
        [11.8, 19.4],
      ].forEach(([x, y]) => {
        stamp(main, outlineOf(beanPal), (b) => {
          b.ellipse(x, y, 2.6, 2.9, beanPal, { angle: -28, hl: [-0.8, -1, 0.9] });
        });
      });
      return main;
    },

    blackgram() {
      const main = newCanvas();
      const beanPal = tones("#5e4c3a", "#3a2e23", "#1c1610", "#b29a7c");
      const pod = tones("#7d674c", "#564430", "#2f2418");

      leaf(main, 9, 8, 12, 4.6, 140, LEAF);
      leaf(main, 23, 9, 11, 4.4, 35, LEAF_LIGHT);

      stamp(main, outlineOf(pod), (b) => {
        b.ellipse(15.6, 16, 6.2, 11, pod, { angle: 18, hl: false });
        const [x1, y1] = rot(15.6, 7.5, 15.6, 16, 18);
        const [x2, y2] = rot(15.6, 24.5, 15.6, 16, 18);
        b.line(x1, y1, x2, y2, pod.d, 1);
      });

      [
        [11.6, 11.4],
        [16, 15.4],
        [19.4, 20.4],
      ].forEach(([x, y]) => {
        stamp(main, outlineOf(beanPal), (b) => {
          b.ellipse(x, y, 3.2, 3.5, beanPal, { angle: 15, hl: [-1, -1.2, 1.15] });
          b.line(x - 1.3, y + 0.7, x + 1.1, y + 0.7, "#cbb594", 1);
        });
      });
      return main;
    },

    lentil() {
      const main = newCanvas();
      const seed = tones("#f6b862", "#d98a3a", "#9c5c20", "#ffe6b0");

      leaf(main, 22, 8, 11, 4.2, 42, LEAF);
      stamp(main, outlineOf(STEM_GREEN), (b) => {
        b.quad([13.5, 11], [18, 6.5], [23, 5], 1.7, STEM_GREEN.m);
      });

      [
        [10.2, 12, -25],
        [20.4, 13.2, 25],
        [12.2, 20.6, 12],
        [21.6, 22, -18],
        [16.4, 16.8, -5],
      ].forEach(([x, y, a]) => {
        stamp(main, outlineOf(seed), (b) => {
          b.ellipse(x, y, 4.3, 2.9, seed, { angle: a, hl: [-1.5, -1, 1] });
          const [x1, y1] = rot(x - 2.2, y, x, y, a);
          const [x2, y2] = rot(x + 2.2, y, x, y, a);
          b.line(x1, y1, x2, y2, seed.d, 1);
        });
      });
      return main;
    },

    /* ------------------------------------------------- fruit & plantation */
    pomegranate() {
      const main = newCanvas();
      const fruit = tones("#f26a5a", "#c93a3a", "#7e1f26", "#ffb8a0");
      const crown = tones("#e85a4c", "#a82c30", "#6e1a20");

      leaf(main, 20, 9, 12, 5, -35, LEAF_LIGHT);
      leaf(main, 11, 8, 10, 4.2, 155, LEAF);

      stamp(main, outlineOf(crown), (b) => {
        b.poly([[12, 8], [10.5, 2.6], [14, 5.6]], crown);
        b.poly([[13.6, 6], [15.4, 1], [17.4, 5.6]], crown);
        b.poly([[16.8, 5.6], [20.2, 2.4], [19.6, 8]], crown);
        b.rect(12, 6, 8, 4.4, crown.m);
      });

      stamp(main, outlineOf(fruit), (b) => {
        b.ellipse(15.8, 18, 8.4, 8.8, fruit, { hl: [-3.6, -4, 2.1] });
      });

      const b = brush(main.getContext("2d"));
      b.px(12, 23, fruit.d);
      b.px(20, 22, fruit.d);
      b.px(16, 25, fruit.d);
      b.px(10.5, 18.5, fruit.l);
      b.px(11.5, 17.4, fruit.h);
      return main;
    },

    banana() {
      const main = newCanvas();
      const peel = tones("#ffe36a", "#f2c73a", "#b98a22", "#fff6b8");
      const tip = tones("#a07c46", "#6e5228", "#3f2d14");

      leaf(main, 17, 8, 13, 5.4, -55, LEAF);

      stamp(main, outlineOf(STEM), (b) => {
        b.rect(14.4, 4, 3.4, 4.4, STEM.m);
        b.rect(15, 4, 1, 3, STEM.l);
      });

      const sx = 16.1;
      const sy = 7.2;
      [
        [116, 8.2],
        [64, 8.4],
        [90, 9.6],
      ].forEach(([deg, half]) => {
        const a = (deg * Math.PI) / 180;
        const cx = sx + Math.cos(a) * (half - 0.9);
        const cy = sy + Math.sin(a) * (half - 0.9);
        stamp(main, outlineOf(peel), (b) => {
          b.ellipse(cx, cy, 3.2, half, peel, {
            angle: deg - 90,
            hl: [-0.9, -half * 0.3, 1.2],
          });
          const tx = sx + Math.cos(a) * (2 * half - 1.8);
          const ty = sy + Math.sin(a) * (2 * half - 1.8);
          b.disc(tx, ty, 1.15, tip.d);
          b.disc(sx + Math.cos(a) * 1.2, sy + Math.sin(a) * 1.2, 1.3, peel.d);
        });
      });
      return main;
    },

    mango() {
      const main = newCanvas();
      const fruit = tones("#ffd166", "#f2a03a", "#c96a1e", "#fff0b0");
      const blush = tones("#f2836a", "#e2684a", "#b34a36");

      leaf(main, 19.5, 7.5, 12, 4.8, -32, LEAF);
      leaf(main, 13, 8, 9, 3.8, 155, LEAF_LIGHT);

      stamp(main, outlineOf(STEM), (b) => {
        b.quad([16.4, 12], [16.8, 7.5], [19.2, 4.6], 2, STEM.m);
      });

      stamp(main, outlineOf(fruit), (b) => {
        b.ellipse(15, 18.6, 7.4, 9.6, fruit, { angle: 18, hl: [-2.7, -4.4, 1.9] });
      });

      stamp(main, outlineOf(blush), (b) => {
        b.ellipse(18, 14.4, 2.6, 3.2, blush, { angle: 22, hl: false });
      });

      const b = brush(main.getContext("2d"));
      b.px(11, 22, fruit.d);
      b.px(17.5, 25, fruit.d);
      b.px(12, 15, fruit.d);
      return main;
    },

    grapes() {
      const main = newCanvas();
      const berry = tones("#b07ee8", "#7c4bbd", "#522d86", "#e2c6fa");

      leaf(main, 14.5, 9.5, 12, 6.4, -152, LEAF);
      leaf(main, 17, 9.5, 11, 5.6, -28, LEAF_LIGHT);

      stamp(main, outlineOf(STEM), (b) => {
        b.quad([17, 8], [22, 4], [25, 8], 1.4, STEM.m);
        b.quad([25, 8], [26, 11], [23.6, 11], 1.2, STEM.m);
        b.rect(15.2, 5.5, 2.4, 4.6, STEM.m);
      });

      const berries = [
        [11, 11, 2.5],
        [16, 10.5, 2.5],
        [21, 11, 2.5],
        [8.8, 15.2, 2.7],
        [13.8, 15.2, 2.8],
        [18.8, 15.2, 2.8],
        [23.2, 15.2, 2.6],
        [11.2, 19.6, 2.9],
        [16.2, 19.8, 2.9],
        [21.2, 19.4, 2.8],
        [13.8, 24, 2.8],
        [18.8, 24, 2.8],
        [16.2, 27.6, 2.4],
      ];
      berries.forEach(([x, y, r]) => {
        stamp(main, outlineOf(berry), (b) => {
          b.ellipse(x, y, r, r, berry, {
            hl: [-r * 0.3, -r * 0.35, Math.max(0.9, r * 0.34)],
          });
        });
      });
      return main;
    },

    watermelon() {
      const main = newCanvas();
      const rind = tones("#a4de6e", "#4f9e3a", "#2c6528", "#d6f3a4");
      const stripe = "#1f5226";

      stamp(main, outlineOf(rind), (b) => {
        b.ellipse(15.5, 17.6, 10.2, 8.8, rind, { hl: [-4.6, -4.6, 2.2] });
      });

      const b = brush(main.getContext("2d"));
      for (let y = 9; y <= 26; y += 1) {
        const t = (y + 0.5 - 17.6) / 8.8;
        const half = Math.sqrt(Math.max(0, 1 - t * t)) * 10.2;
        const wave = Math.sin((y - 9) * 0.62) * 1.05;
        [-6.4, -2.2, 2.2, 6.4].forEach((off) => {
          const x = 15.5 + off * (1 - 0.1 * t) + wave * (off > 0 ? 1 : -1);
          if (Math.abs(x - 15.5) > half - 1.6) return;
          b.px(x - 0.8, y, stripe);
          b.px(x, y, stripe);
          b.px(x + 0.6, y, stripe);
        });
      }

      stamp(main, outlineOf(STEM_GREEN), (b2) => {
        b2.quad([19.5, 9.6], [21.4, 6.2], [24.4, 6.4], 1.9, STEM_GREEN.m);
      });
      return main;
    },

    muskmelon() {
      const main = newCanvas();
      const rind = tones("#ede0a6", "#cfc07a", "#93854e", "#fbf4d2");

      stamp(main, outlineOf(rind), (b) => {
        b.ellipse(15.5, 17.5, 9, 8.8, rind, { hl: [-4, -4.4, 2.1] });
      });

      /* Netted flesh: curved ribs clipped to the melon body. */
      const b = brush(main.getContext("2d"));
      const put = (x, y, col) => {
        if (inEllipse(15.5, 17.5, 7.4, 7.2, x + 0.5, y + 0.5)) b.px(x, y, col);
      };
      for (let k = -3; k <= 3; k += 1) {
        const x0 = 15.5 + k * 2.5;
        for (let y = 9; y <= 26; y += 1) {
          const t = (y + 0.5 - 17.5) / 7.2;
          const x = x0 + k * 1.05 * t * t;
          put(Math.floor(x), y, k % 2 === 0 ? "#9a8c56" : "#f6efc8");
        }
      }
      for (let k = -2; k <= 2; k += 1) {
        const y0 = 17.5 + k * 2.5;
        for (let x = 7; x <= 24; x += 1) {
          const t = (x + 0.5 - 15.5) / 7.4;
          const y = y0 + k * 1.05 * t * t;
          put(x, Math.floor(y), k % 2 === 0 ? "#b09f68" : "#fbf6dc");
        }
      }

      stamp(main, outlineOf(STEM), (b2) => {
        b2.quad([16.8, 9.4], [16.4, 6.6], [18.6, 4.8], 2, STEM.m);
      });
      leaf(main, 17.6, 6.2, 8, 3.4, -30, LEAF_LIGHT);
      return main;
    },

    apple() {
      const main = newCanvas();
      const skin = tones("#f47a66", "#d93b3b", "#8f2020", "#ffc6b4");

      stamp(main, outlineOf(skin), (b) => {
        b.ellipse(12.4, 18.2, 6.1, 7.5, skin, { hl: false });
        b.ellipse(19.6, 18.2, 6.1, 7.5, skin, { hl: false });
        b.ellipse(16, 19.4, 6.7, 7.3, skin, { hl: [-3, -3.6, 1.7] });
      });

      const b = brush(main.getContext("2d"));
      b.px(15, 12, skin.d);
      b.px(16, 12, skin.d);
      b.px(17, 13, skin.d);
      b.px(10.4, 17.2, skin.l);
      b.px(11.2, 16.2, skin.h);

      stamp(main, outlineOf(STEM), (b2) => {
        b2.quad([16, 13], [15.4, 8.6], [17.4, 4.8], 2, STEM.m);
      });
      leaf(main, 17.4, 6.8, 10.5, 4.4, -32, LEAF_LIGHT);
      return main;
    },

    orange() {
      const main = newCanvas();
      const skin = tones("#ffc857", "#f2913a", "#b85a18", "#ffe9a8");

      leaf(main, 16.6, 9, 12, 4.8, -35, LEAF);
      stamp(main, outlineOf(STEM), (b) => {
        b.quad([16, 12.4], [16.4, 8.2], [18.4, 5.6], 1.9, STEM.m);
      });
      stamp(main, outlineOf(skin), (b) => {
        b.ellipse(15.5, 18, 8.8, 8.4, skin, { hl: [-3.6, -4, 2] });
      });

      const b = brush(main.getContext("2d"));
      [
        [9.5, 15.4],
        [21, 19],
        [12.2, 24],
        [18.4, 23.6],
        [19.6, 13.6],
        [15.4, 25.2],
      ].forEach(([x, y]) => b.px(x, y, skin.d));
      b.px(15, 10.4, skin.d);
      b.px(16, 10.4, skin.d);
      return main;
    },

    papaya() {
      const main = newCanvas();
      const skin = tones("#9cd466", "#4f9a3a", "#2c6528");
      const flesh = tones("#ffd27a", "#f6a23e", "#d97a2e", "#ffe9b8");
      const cavity = "#c96a2e";
      const seed = "#2a1a12";

      leaf(main, 21.5, 10.5, 12, 5.6, -30, LEAF);
      leaf(main, 9, 12, 10.5, 4.8, 160, LEAF_LIGHT);

      stamp(main, outlineOf(skin), (b) => {
        b.ellipse(15.5, 12, 4.9, 5.2, skin, { hl: [-1.4, -1.8, 1.2] });
        b.ellipse(15.5, 18.6, 6.8, 8.2, skin, { hl: false });
      });

      stamp(main, outlineOf(flesh), (b) => {
        b.ellipse(15.5, 17.6, 4.5, 7.7, flesh, { hl: [-1.6, -3.4, 1.4] });
      });

      const b = brush(main.getContext("2d"));
      for (let y = 14; y <= 21; y += 1) {
        for (let x = 13; x <= 18; x += 1) {
          if (inEllipse(15.5, 17.8, 1.7, 4, x + 0.5, y + 0.5)) b.px(x, y, cavity);
        }
      }
      [
        [15, 15],
        [16, 16],
        [15, 17],
        [16, 18],
        [15, 19],
        [16, 20],
        [14, 16],
        [17, 17],
        [14, 18],
        [17, 19],
      ].forEach(([x, y]) => b.px(x, y, seed));
      return main;
    },

    coconut() {
      const main = newCanvas();
      const frond = tones("#7cc04a", "#3f8a2e", "#205020");
      const frond2 = tones("#9bd45c", "#5aa63a", "#2f6b24");
      const trunk = tones("#c08f58", "#8a5f33", "#543619");
      const nut = tones("#c49a5a", "#8a5f2e", "#5a3a18", "#e6c084");

      const cx = 15.5;
      const cy = 12.5;
      [
        [168, 11, 3.2],
        [12, 11, 3.2],
        [-170, 10.5, 3],
        [-10, 10.5, 3],
        [-140, 10, 2.9],
        [-40, 10, 2.9],
        [-112, 9, 2.8],
        [-68, 9, 2.8],
      ].forEach(([deg, len, wid], i) => {
        const a = (deg * Math.PI) / 180;
        const px0 = cx + Math.cos(a) * len * 0.54;
        const py0 = cy + Math.sin(a) * len * 0.54;
        const pal = i % 2 ? frond2 : frond;
        stamp(main, outlineOf(pal), (b) => {
          b.ellipse(px0, py0, len / 2, wid / 2, pal, { angle: deg, hl: false });
          b.line(
            cx,
            cy,
            cx + Math.cos(a) * len * 0.95,
            cy + Math.sin(a) * len * 0.95,
            pal.d,
            1
          );
        });
      });

      stamp(main, outlineOf(trunk), (b) => {
        b.quad([10.5, 31], [12.8, 25], [15, 14.5], 3, trunk.m);
        b.quad([10.9, 30], [13.2, 25], [15.4, 16.4], 0.9, trunk.l);
      });

      const b = brush(main.getContext("2d"));
      for (let i = 0; i < 6; i += 1) {
        const t = 0.14 + i * 0.14;
        const mt = 1 - t;
        const x = mt * mt * 10.5 + 2 * mt * t * 12.8 + t * t * 15;
        const y = mt * mt * 31 + 2 * mt * t * 25 + t * t * 14.5;
        b.line(x - 1.6, y, x + 1.5, y - 0.4, trunk.d, 1);
      }

      [
        [12.4, 15.8, 2.6],
        [16.8, 16.4, 2.6],
        [14.4, 18.8, 2.6],
      ].forEach(([x, y, r]) => {
        stamp(main, outlineOf(nut), (b2) => {
          b2.ellipse(x, y, r, r, nut, { hl: [-0.8, -0.9, 0.9] });
        });
      });
      return main;
    },

    cotton() {
      const main = newCanvas();
      const boll = tones("#ffffff", "#f2ecd9", "#c9bda0", "#ffffff");
      const branch = tones("#b08a58", "#6e4e2c", "#442d15");
      const calyx = tones("#9c8c46", "#5f5226", "#3f3518");
      const bollLeaf = tones("#a9b85a", "#7d8c3a", "#526022");

      leaf(main, 9, 30, 13, 4.8, -140, bollLeaf);
      leaf(main, 22, 30, 13, 4.8, -40, bollLeaf);

      stamp(main, outlineOf(branch), (b) => {
        b.quad([15.5, 31], [15.5, 24], [15.5, 15], 2.6, branch.m);
        b.quad([15.5, 25], [11, 21], [8, 13], 2.2, branch.m);
        b.quad([15.5, 25], [20, 21], [23, 13], 2.2, branch.m);
      });

      [
        [8, 11.5, 5.2],
        [23, 11.5, 5.2],
        [15.5, 17.5, 6.4],
      ].forEach(([x, y, r]) => {
        stamp(main, outlineOf(calyx), (b) => {
          b.poly([[x - r + 1, y + 0.6], [x - r - 1.4, y + 3.8], [x - 1.6, y + r - 1]], calyx);
          b.poly([[x + r - 1, y + 0.6], [x + r + 1.4, y + 3.8], [x + 1.6, y + r - 1]], calyx);
          b.poly([[x, y + r - 2.6], [x - 2.5, y + r + 1.8], [x + 2.5, y + r + 1.8]], calyx);
          b.rect(x - 2, y + r - 1.4, 4, 1.8, calyx.d);
        });
        stamp(main, shade(boll.d, 0.5), (b) => {
          b.ellipse(x - r * 0.4, y - 0.6, r * 0.56, r * 0.5, boll, { hl: false });
          b.ellipse(x + r * 0.4, y - 0.4, r * 0.56, r * 0.5, boll, { hl: false });
          b.ellipse(x, y - r * 0.5, r * 0.56, r * 0.5, boll, { hl: false });
          b.ellipse(x, y + r * 0.16, r * 0.64, r * 0.56, boll, { hl: [-1.4, -1.4, 1.4] });
        });
      });
      return main;
    },

    jute() {
      const main = newCanvas();
      const stalk = tones("#c2d070", "#7d9a3a", "#4a6520");
      const leafA = tones("#b6d86a", "#7fae3c", "#4c7524");
      const leafB = tones("#d0e486", "#9cc24e", "#648a2c");
      const pod = tones("#e6c48e", "#b08a50", "#7a5a2c");
      const flower = tones("#ffe36a", "#f2c73a", "#b98a22", "#fff6b8");

      stamp(main, outlineOf(stalk), (b) => {
        b.quad([15, 31], [15.5, 20], [16, 6], 2.6, stalk.m);
        b.quad([15.2, 30], [15.6, 20], [16.3, 7], 0.8, stalk.l);
      });

      leaf(main, 15.5, 12.4, 12, 5.6, 150, leafA);
      leaf(main, 15.8, 17.4, 12, 5.6, 25, leafB);
      leaf(main, 15.4, 23.4, 11, 5.2, 148, leafB);
      leaf(main, 15.6, 27.4, 11, 5.2, 28, leafA);

      stamp(main, outlineOf(pod), (b) => {
        b.ellipse(17.6, 5.6, 2.5, 3.4, pod, { angle: 30 });
      });
      stamp(main, outlineOf(flower), (b) => {
        b.ellipse(15.4, 2.8, 2.3, 1.8, flower, { hl: false });
      });

      const b = brush(main.getContext("2d"));
      b.px(15, 2, flower.h);
      b.px(16, 3, flower.d);
      b.px(17.2, 6, pod.d);
      b.px(18, 5, pod.d);
      return main;
    },

    coffee() {
      const main = newCanvas();
      const leafA = tones("#9bd46a", "#3f8a3a", "#1f5226");
      const leafB = tones("#bbdf82", "#5aa64a", "#2f6b2e");
      const branch = tones("#c09060", "#8a5f36", "#57381c");
      const cherry = tones("#f4705e", "#c93a2e", "#8a2220", "#ffb8a4");

      leaf(main, 12, 19.5, 13, 6.2, -150, leafA);
      leaf(main, 17, 15, 12, 5.8, -25, leafB);
      leaf(main, 21, 14, 11, 5.6, 35, leafA);
      leaf(main, 8, 26, 10, 5, 15, leafB);

      stamp(main, outlineOf(branch), (b) => {
        b.quad([4.5, 28.5], [15, 19], [27, 8], 2.4, branch.m);
        b.quad([5.2, 27.8], [15, 18.5], [26.5, 8], 0.8, branch.l);
      });

      [
        [9.4, 20.4, 3],
        [14, 20.8, 3.1],
        [17.4, 16.4, 3],
        [21.6, 17.8, 3],
        [24.6, 12.6, 2.7],
        [12.4, 13.6, 2.7],
      ].forEach(([x, y, r]) => {
        stamp(main, outlineOf(cherry), (b) => {
          b.ellipse(x, y, r, r, cherry, { hl: [-r * 0.3, -r * 0.34, 1] });
        });
      });

      const b = brush(main.getContext("2d"));
      b.px(23.8, 15.4, branch.m);
      b.px(15.2, 16.2, branch.m);
      return main;
    },
  };

  function fallback() {
    const main = newCanvas();
    const pal = tones("#a6d45c", "#4a9434", "#286020");
    leaf(main, 15.5, 27, 20, 9, -90, pal);
    stamp(main, outlineOf(STEM_GREEN), (b) => {
      b.quad([15.5, 31], [14.5, 24], [15.5, 10], 2.2, STEM_GREEN.m);
    });
    return main;
  }

  function spriteFor(crop) {
    const key = String(crop || "").toLowerCase();
    if (cache.has(key)) return cache.get(key);

    const paint = CROPS[key] || fallback;
    const url = paint().toDataURL();
    cache.set(key, url);
    return url;
  }

  window.CropSprites = { spriteFor };
})();
