// 把畫面上的心智圖重新畫到 canvas，再存成圖片或 PDF。全部在瀏覽器內完成，不上傳。
import { POLYGONS, insetPolygon } from "./flow.js";

const MARGIN = 40, MAX_SIDE = 8192, MAX_AREA = 16e6; // 手機瀏覽器的 canvas 上限約 1,600 萬像素

// 匯出一律用淺色配色（style.css 第一個 :root），深色模式下存出來的圖才適合列印
function palette() {
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) if (r.selectorText === ":root") return (name) => r.style.getPropertyValue(name).trim();
  }
  throw new Error("找不到配色");
}

// 依實際排版取出每一行文字的位置，換行才會和畫面一致
function textLines(node, scale) {
  const lines = [], base = node.getBoundingClientRect(), range = document.createRange();
  const walker = document.createTreeWalker(node.querySelector(".text"), NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    let line = null, i = 0;
    for (const ch of t.data) {
      range.setStart(t, i); range.setEnd(t, i += ch.length);
      const r = range.getClientRects()[0];
      if (!r || ch === "\n") { line = null; continue; }
      const mid = (r.top + r.bottom) / 2;
      if (!line || Math.abs(mid - line.mid) > r.height / 2) lines.push(line = { mid, left: r.left, text: "" });
      line.left = Math.min(line.left, r.left);
      line.text += ch;
    }
  }
  return lines.map((l) => ({ text: l.text, x: (l.left - base.left) / scale, y: (l.mid - base.top) / scale }));
}

// pos：節點位置；elements、links：畫面上的節點與連線；zoom：目前縮放
export function drawMap({ pos, elements, links, tags, zoom }, background) {
  const color = palette(), boxes = [...pos].filter(([id]) => elements.has(id));
  // 連線文字的位置寫在 transform 裡，直接換算成地圖座標
  const origin = elements.get("root").getBoundingClientRect(), rootPos = pos.get("root");
  const labels = [...tags.values()].filter((t) => !t.classList.contains("empty")).map((t) => {
    const r = t.getBoundingClientRect();
    return { text: t.textContent, x: rootPos.x + (r.left - origin.left) / zoom, y: rootPos.y + (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom };
  });
  const curves = [...links.values()].map((l) => l.getBBox()).map((b) => ({ x: b.x, y: b.y, w: b.width, h: b.height }));
  const area = [...boxes.map(([, p]) => p), ...labels, ...curves];
  const x0 = Math.min(...area.map((p) => p.x)) - MARGIN, y0 = Math.min(...area.map((p) => p.y)) - MARGIN;
  const w = Math.max(...area.map((p) => p.x + p.w)) + MARGIN - x0, h = Math.max(...area.map((p) => p.y + p.h)) + MARGIN - y0;
  const scale = Math.min(3, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_AREA / (w * h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(w * scale); canvas.height = Math.floor(h * scale);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("圖太大，瀏覽器無法產生");
  if (background) { g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
  const branch = (n) => color(`--${/\bc[0-7]\b/.exec(n.getAttribute("class"))[0]}`);

  for (const path of links.values()) {
    g.strokeStyle = branch(path);
    g.lineWidth = path.classList.contains("d1") ? 3.5 : 2;
    g.setLineDash(path.classList.contains("rel") ? [8, 5] : []);
    g.stroke(new Path2D(path.getAttribute("d")));
  }
  g.setLineDash([]);
  const family = getComputedStyle(document.documentElement).fontFamily;
  for (const l of labels) {
    if (background) { g.fillStyle = background; g.fillRect(l.x, l.y, l.w, l.h); } else g.clearRect(l.x, l.y, l.w, l.h);
    g.fillStyle = color("--ink");
    g.font = `400 13px ${family}`;
    g.textAlign = "center";
    const m = g.measureText(l.text);
    g.fillText(l.text, l.x + l.w / 2, l.y + l.h / 2 + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
  }
  for (const [id, p] of boxes) {
    const n = elements.get(id), css = getComputedStyle(n), c = branch(n), has = (k) => n.classList.contains(k);
    const solid = has("d1") || has("tint") || has("s-end"), start = has("d0") && !solid;
    const b = parseFloat(css.borderTopWidth) || 1.5;
    g.beginPath();
    const poly = has("s-decide") ? POLYGONS.decide : has("s-io") ? POLYGONS.io : null;
    if (poly) {
      insetPolygon(poly, p.w, p.h, b / 2).forEach(([x, y]) => g.lineTo(p.x + x, p.y + y));
      g.closePath();
    } else g.roundRect(p.x + b / 2, p.y + b / 2, p.w - b, p.h - b, parseFloat(css.borderTopLeftRadius));
    g.fillStyle = start ? color("--ink") : solid ? c : color("--surface");
    g.fill();
    g.strokeStyle = start ? color("--ink") : c;
    g.lineWidth = b;
    g.stroke();
    g.fillStyle = start ? color("--bg") : solid ? color("--surface") : color("--ink");
    g.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    g.textAlign = "left";
    for (const l of textLines(n, zoom)) {
      const m = g.measureText(l.text);
      g.fillText(l.text, p.x + l.x, p.y + l.y + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
    }
    // 收合的分支標出隱藏的節點數
    const fold = n.querySelector(".fold");
    if (!fold.hidden && fold.textContent !== "−") {
      const f = fold.getBoundingClientRect(), o = n.getBoundingClientRect();
      const fx = p.x + (f.left - o.left) / zoom, fy = p.y + (f.top - o.top) / zoom, fw = f.width / zoom, fh = f.height / zoom;
      g.beginPath();
      g.roundRect(fx, fy, fw, fh, fh / 2);
      g.fillStyle = color("--surface"); g.fill();
      g.strokeStyle = c; g.lineWidth = 1; g.stroke();
      g.fillStyle = color("--ink");
      g.font = `400 12px ${css.fontFamily}`;
      g.textAlign = "center";
      const m = g.measureText(fold.textContent);
      g.fillText(fold.textContent, fx + fw / 2, fy + fh / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    }
  }
  return { canvas, w, h, scale };
}

const deflate = async (bytes) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());

// 單頁 PDF，頁面大小等於圖的大小。圖以無損點陣圖嵌入，中文不必附字型；去背時另附透明遮罩。
async function toPdf({ canvas, w, h }, transparent) {
  const { width, height } = canvas, px = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3), alpha = transparent && new Uint8Array(width * height);
  for (let i = 0, j = 0, k = 0; i < px.length; i += 4) {
    rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2];
    if (alpha) alpha[k++] = px[i + 3];
  }
  const unit = Math.min(0.75, 14400 / w, 14400 / h), W = (w * unit).toFixed(2), H = (h * unit).toFixed(2);
  const image = (space, extra = "") =>
    `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${space} /BitsPerComponent 8 /Filter /FlateDecode${extra}`;
  const enc = new TextEncoder(), content = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im Do Q`);
  const objects = [
    ["/Type /Catalog /Pages 2 0 R"],
    ["/Type /Pages /Kids [3 0 R] /Count 1"],
    [`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R`],
    ["", content],
    [image("DeviceRGB", alpha ? " /SMask 6 0 R" : ""), await deflate(rgb)],
  ];
  if (alpha) objects.push([image("DeviceGray"), await deflate(alpha)]);

  const parts = [], offsets = [];
  let size = 0;
  const put = (v) => { const b = typeof v === "string" ? enc.encode(v) : v; parts.push(b); size += b.length; };
  put("%PDF-1.4\n");
  objects.forEach(([dict, data], i) => {
    offsets.push(size);
    put(`${i + 1} 0 obj\n<< ${dict}${data ? ` /Length ${data.length}` : ""} >>\n`);
    if (data) { put("stream\n"); put(data); put("\nendstream\n"); }
    put("endobj\n");
  });
  const xref = size;
  put(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  put(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

// format：png | jpg | pdf。回傳是否因為圖太大而降低解析度
export async function exportMap(view, { format, transparent, title }) {
  transparent = transparent && format !== "jpg"; // JPEG 格式沒有透明
  const drawn = drawMap(view, transparent ? null : "#ffffff");
  const blob = format === "pdf" ? await toPdf(drawn, transparent)
    : await new Promise((ok) => drawn.canvas.toBlob(ok, format === "jpg" ? "image/jpeg" : "image/png", 0.93));
  if (!blob) throw new Error("圖太大，瀏覽器無法產生");
  const a = document.createElement("a"), url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 80) || "心智圖"}.${format}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { reduced: drawn.scale < 1 };
}
