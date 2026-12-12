/**
 * Exports a Recharts SVG inside `container` to a crisp retina PNG data URL
 * without relying on html2canvas (which fails on Tailwind v4 oklch colors).
 */
export async function captureChartPng(
  container: HTMLElement | null,
  title: string,
  subtitle?: string
): Promise<string | null> {
  if (!container) return null;
  const svg = container.querySelector("svg.recharts-surface") as SVGSVGElement | null;
  if (!svg) return null;

  const rect = svg.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width || Number(svg.getAttribute("width")) || 600));
  const height = Math.max(1, Math.round(rect.height || Number(svg.getAttribute("height")) || 260));

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  if (!clone.getAttribute("viewBox")) {
    clone.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }

  // Inline text font & fill so standalone SVG rendering matches the page.
  const origTexts = svg.querySelectorAll("text");
  const cloneTexts = clone.querySelectorAll("text");
  origTexts.forEach((orig, idx) => {
    const target = cloneTexts[idx];
    if (!target) return;
    const cs = window.getComputedStyle(orig);
    target.setAttribute("font-family", cs.fontFamily || "sans-serif");
    if (!target.getAttribute("fill") && cs.fill) {
      target.setAttribute("fill", cs.fill);
    }
  });

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = blobUrl;
    });

    const scale = 2;
    const padX = 24;
    const headerH = subtitle ? 58 : 42;
    const padBottom = 20;
    const canvasW = width + padX * 2;
    const canvasH = height + headerH + padBottom;

    const canvas = document.createElement("canvas");
    canvas.width = canvasW * scale;
    canvas.height = canvasH * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.scale(scale, scale);

    // Card background
    ctx.fillStyle = "#FFFDF9";
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Subtle border
    ctx.strokeStyle = "#EBE3D7";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, canvasW - 1, canvasH - 1);

    // Title
    ctx.fillStyle = "#2A1810";
    ctx.font = "bold 15px sans-serif";
    ctx.fillText(title.toUpperCase(), padX, 26);

    if (subtitle) {
      ctx.fillStyle = "#6B574B";
      ctx.font = "11px sans-serif";
      ctx.fillText(subtitle, padX, 44);
    }

    ctx.drawImage(img, padX, headerH, width, height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function triggerFileDownload(href: string, filename: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
