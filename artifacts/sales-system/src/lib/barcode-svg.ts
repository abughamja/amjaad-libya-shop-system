/**
 * Precision Barcode SVG & 203-DPI 1-Bit Monochrome Generator for Thermal Label Printers
 * Supports standard EAN-13, Code 128 Auto/C/B with exact integer pixel modules,
 * mandatory Quiet Zones, trailing-edge Bar Width Reduction (BWR), and printhead centering.
 */

// Code 128 Pattern Table (Subset A, B, C)
const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112"
];

// EAN-13 Encodings
// L-code (Left odd parity)
const EAN_L = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011"
];
// R-code (Right odd parity, bitwise invert of L)
const EAN_R = EAN_L.map((s) => s.split("").map((c) => (c === "0" ? "1" : "0")).join(""));
// G-code (Left even parity, reversed R-code)
const EAN_G = EAN_R.map((s) => s.split("").reverse().join(""));

// First digit parity map for EAN-13 (digits 2-7)
const EAN_FIRST_PARITY = [
  "LLLLLL", // 0
  "LLGLGG", // 1
  "LLGGLG", // 2
  "LLGGGL", // 3
  "LGLLGG", // 4
  "LGGLLG", // 5
  "LGGGLL", // 6
  "LGLGLG", // 7
  "LGLGGL", // 8
  "LGGLGL", // 9
];

/**
 * Computes standard GS1 / EAN-13 checksum for 12 digits.
 */
export function calculateEan13Check(digits12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = parseInt(digits12[i] || "0", 10);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Encodes text into EAN-13 binary module string (95 modules).
 */
export function encodeEan13(rawText: string): { digits: string; binary: string } {
  let digits = String(rawText || "").replace(/\D/g, "");
  if (digits.length < 12) {
    digits = digits.padStart(12, "0");
  }
  if (digits.length === 12) {
    digits += String(calculateEan13Check(digits));
  } else if (digits.length >= 13) {
    const base12 = digits.slice(0, 12);
    const expectedCheck = calculateEan13Check(base12);
    digits = base12 + expectedCheck;
  }

  const d1 = parseInt(digits[0], 10);
  const parity = EAN_FIRST_PARITY[d1] || "LLLLLL";

  let binary = "101"; // Left guard (3 modules)

  // Left 6 digits (42 modules)
  for (let i = 0; i < 6; i++) {
    const d = parseInt(digits[i + 1], 10);
    binary += parity[i] === "L" ? EAN_L[d] : EAN_G[d];
  }

  binary += "01010"; // Center guard (5 modules)

  // Right 6 digits (42 modules)
  for (let i = 6; i < 12; i++) {
    const d = parseInt(digits[i + 1], 10);
    binary += EAN_R[d];
  }

  binary += "101"; // Right guard (3 modules)

  return { digits, binary };
}

/**
 * Encodes text into Code 128 (Subset C for paired digits, Subset B for alphanumeric).
 */
export function encodeCode128(
  rawText: string,
  mode: "auto" | "b" | "c" = "auto"
): { codes: number[]; pattern: string; text: string } {
  const text = String(rawText || "00000000").trim();
  const isAllDigits = /^\d+$/.test(text);
  const useC = mode === "c" || (mode === "auto" && isAllDigits && text.length >= 4);

  const codes: number[] = [];
  let checksum = 0;

  if (useC) {
    codes.push(105); // Start C
    checksum = 105;
    let i = 0;
    let weight = 1;
    while (i < text.length) {
      if (i + 1 < text.length) {
        const val = parseInt(text.slice(i, i + 2), 10);
        codes.push(val);
        checksum += val * weight;
        weight++;
        i += 2;
      } else {
        // Odd trailing digit: switch to Subset B
        codes.push(100); // Code B
        checksum += 100 * weight;
        weight++;
        const val = text.charCodeAt(i) - 32;
        codes.push(val);
        checksum += val * weight;
        weight++;
        i++;
      }
    }
  } else {
    codes.push(104); // Start B
    checksum = 104;
    for (let i = 0; i < text.length; i++) {
      const val = text.charCodeAt(i) - 32;
      const code = val >= 0 && val <= 95 ? val : 0;
      codes.push(code);
      checksum += code * (i + 1);
    }
  }

  codes.push(checksum % 103);
  codes.push(106); // Stop

  let pattern = "";
  for (const c of codes) {
    pattern += CODE128_PATTERNS[c] || "";
  }

  return { codes, pattern, text };
}

export interface BarcodeSvgOptions {
  symbology?: "auto" | "ean13" | "code128" | "code128c" | "code128b";
  moduleWidth?: number; // Integer pixel width per module (1, 2, or 3), default: 2 (0.25mm)
  height?: number; // Bar height in pixels, default: 45
  showText?: boolean; // Whether to render human readable text underneath, default: true
  quietZone?: number; // Quiet zone in modules, default: 15
  bwr?: number; // Bar Width Reduction (pixel shaving to counter thermal bleed), default: 1 for moduleWidth>=2, else 0
  width?: number; // Backward compatibility option
  unit?: "px" | "mm"; // Output dimension unit: "px" for 203-DPI 1:1 screen/render (default), "mm" for A4 physical print
}

/**
 * Generate a standalone, pixel-perfect SVG string for optical scanner readability.
 * Guaranteed 1:1 integer module dots, mandatory Quiet Zones, trailing-edge Bar Width Reduction (BWR),
 * and crispEdges rendering to eliminate thermal head dot-gain bloom.
 */
export function generateBarcodeSvg(
  text: string,
  options: BarcodeSvgOptions = {}
): string {
  const safeText = String(text || "00000000").trim();
  const rawDigits = safeText.replace(/\D/g, "");
  const height = Math.max(20, options.height || 45);
  const showText = options.showText !== false;
  const moduleWidth = Math.max(1, Math.min(3, Math.round(options.moduleWidth || 2)));
  const quietZoneModules = options.quietZone !== undefined ? options.quietZone : 15;

  // Strict BWR math: only shave when moduleWidth >= 2, and shave at most moduleWidth - 1
  const bwrOption = options.bwr !== undefined ? options.bwr : (moduleWidth >= 2 ? 1 : 0);
  const effectiveBwr = moduleWidth >= 2 ? Math.min(Math.max(0, bwrOption), moduleWidth - 1) : 0;

  let symbology = options.symbology || "auto";
  if (symbology === "auto") {
    // If text has 12 or 13 digits (common in retail), default to EAN-13
    if (rawDigits.length === 12 || rawDigits.length === 13) {
      symbology = "ean13";
    } else if (rawDigits.length >= 4 && rawDigits.length === safeText.length) {
      symbology = "code128c";
    } else {
      symbology = "code128";
    }
  }

  let rects = "";
  let totalModules = 0;
  let displayText = safeText;

  if (symbology === "ean13") {
    const { digits, binary } = encodeEan13(safeText);
    totalModules = quietZoneModules + binary.length + quietZoneModules;

    // Run-length encode binary string with trailing-edge BWR
    // Crucial: keep rising edge x = currentX intact so pitch matches ISO/IEC 15420
    let currentX = quietZoneModules * moduleWidth;
    let i = 0;
    while (i < binary.length) {
      const bit = binary[i];
      let run = 1;
      while (i + run < binary.length && binary[i + run] === bit) {
        run++;
      }
      if (bit === "1") {
        const fullBarWidth = run * moduleWidth;
        const shavedWidth = effectiveBwr > 0 ? Math.max(1, fullBarWidth - effectiveBwr) : fullBarWidth;
        rects += `<rect x="${currentX}" y="0" width="${shavedWidth}" height="${height}" fill="#000" shape-rendering="crispEdges" />`;
      }
      currentX += run * moduleWidth;
      i += run;
    }

    // Format human-readable EAN-13 text: "2  004041  585104"
    displayText = `${digits[0]}  ${digits.slice(1, 7)}  ${digits.slice(7, 13)}`;
  } else {
    // Code 128
    const mode = symbology === "code128c" ? "c" : symbology === "code128b" ? "b" : "auto";
    const { pattern, text } = encodeCode128(safeText, mode);

    let patternModules = 0;
    for (let i = 0; i < pattern.length; i++) {
      patternModules += parseInt(pattern[i], 10);
    }
    totalModules = quietZoneModules + patternModules + quietZoneModules;

    let currentX = quietZoneModules * moduleWidth;
    for (let i = 0; i < pattern.length; i++) {
      const run = parseInt(pattern[i], 10);
      const isBar = i % 2 === 0;
      if (isBar) {
        const fullBarWidth = run * moduleWidth;
        const shavedWidth = effectiveBwr > 0 ? Math.max(1, fullBarWidth - effectiveBwr) : fullBarWidth;
        rects += `<rect x="${currentX}" y="0" width="${shavedWidth}" height="${height}" fill="#000" shape-rendering="crispEdges" />`;
      }
      currentX += run * moduleWidth;
    }
    displayText = text;
  }

  const svgPixelWidth = totalModules * moduleWidth;
  const totalSvgHeight = showText ? height + 16 : height;
  const textX = svgPixelWidth / 2;
  const textY = height + 13;

  const unit = options.unit || "px";
  let widthAttr = "";
  let heightAttr = "";
  let styleAttr = "";

  if (unit === "mm") {
    const mmPerModule = moduleWidth === 1 ? 0.18 : moduleWidth === 2 ? 0.26 : 0.35;
    const widthMm = Number((totalModules * mmPerModule).toFixed(1));
    const heightMm = Number((totalSvgHeight * 0.22).toFixed(1));
    widthAttr = `${widthMm}mm`;
    heightAttr = `${heightMm}mm`;
    styleAttr = `background:#fff;display:block;margin:0 auto;width:${widthMm}mm;height:${heightMm}mm;max-width:100%;`;
  } else {
    // unit === "px" (1:1 with 203 DPI printer dots / screen pixels)
    widthAttr = `${svgPixelWidth}px`;
    heightAttr = `${totalSvgHeight}px`;
    styleAttr = `background:#fff;display:block;margin:0 auto;width:${svgPixelWidth}px;height:${totalSvgHeight}px;max-width:100%;`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgPixelWidth} ${totalSvgHeight}" width="${widthAttr}" height="${heightAttr}" shape-rendering="crispEdges" style="${styleAttr}">
    <rect x="0" y="0" width="${svgPixelWidth}" height="${totalSvgHeight}" fill="#fff" shape-rendering="crispEdges" />
    ${rects}
    ${
      showText
        ? `<text x="${textX}" y="${textY}" text-anchor="middle" direction="ltr" font-family="'Courier New', Courier, monospace" font-size="12" font-weight="bold" fill="#000" letter-spacing="1.5">${displayText}</text>`
        : ""
    }
  </svg>`;
}

export interface RenderBarcodeLabelOptions {
  widthMm?: number; // Label width in mm, default: 40
  heightMm?: number; // Label height in mm, default: 30
  storeName?: string;
  productName: string;
  barcode: string;
  priceText?: string;
  symbology?: "auto" | "ean13" | "code128" | "code128c" | "code128b";
  moduleWidth?: number; // 1, 2, or 3, default: 2
  bwr?: number; // default: 1 if moduleWidth >= 2 else 0
  thermalHeat?: "low" | "normal" | "high";
}

/**
 * Direct 203-DPI (8 dots/mm) 1-Bit Monochrome Label Rasterizer.
 * Renders bold high-contrast Arabic typography for Store Name, Product Name, and Price,
 * while vertically centering the entire stack and drawing the barcode with pure integer bit math.
 * Returns { monoBytes: Uint8Array, wDots, hDots, widthBytes } where 1 = black, 0 = white.
 */
export function renderBarcodeLabelMono(options: RenderBarcodeLabelOptions): {
  monoBytes: Uint8Array;
  wDots: number;
  hDots: number;
  widthBytes: number;
} {
  const lw = Math.max(20, Math.round(options.widthMm || 40));
  const lh = Math.max(15, Math.round(options.heightMm || 30));
  const wDots = lw * 8; // e.g. 320 dots for 40mm
  const hDots = lh * 8; // e.g. 240 dots for 30mm
  const widthBytes = Math.ceil(wDots / 8);
  const monoBytes = new Uint8Array(widthBytes * hDots);

  const cleanBarcode = String(options.barcode || "").trim();
  const rawDigits = cleanBarcode.replace(/\D/g, "");
  const isEan13 =
    options.symbology === "ean13" ||
    (options.symbology !== "code128" &&
      options.symbology !== "code128b" &&
      options.symbology !== "code128c" &&
      (rawDigits.length === 12 || rawDigits.length === 13));

  let binary = "";
  let displayText = cleanBarcode;

  if (isEan13) {
    const enc = encodeEan13(cleanBarcode);
    binary = enc.binary;
    const d = enc.digits;
    displayText = `${d[0]}  ${d.slice(1, 7)}  ${d.slice(7, 13)}`;
  } else {
    const mode =
      options.symbology === "code128c"
        ? "c"
        : options.symbology === "code128b"
        ? "b"
        : "auto";
    const enc = encodeCode128(cleanBarcode, mode);
    displayText = enc.text;
    for (let i = 0; i < enc.pattern.length; i++) {
      const len = parseInt(enc.pattern[i], 10);
      const bit = i % 2 === 0 ? "1" : "0";
      binary += bit.repeat(len);
    }
  }

  // Determine effective module width (1, 2, or 3)
  const reqModuleWidth = Math.max(1, Math.min(3, Math.round(options.moduleWidth || 2)));
  let effModuleWidth = reqModuleWidth;
  // Step down module width if it exceeds printable width with at least 20 dots quiet margin
  while (effModuleWidth > 1 && binary.length * effModuleWidth > wDots - 20) {
    effModuleWidth--;
  }

  const reqBwr = options.bwr !== undefined ? options.bwr : (effModuleWidth >= 2 ? 1 : 0);
  const effBwr = effModuleWidth >= 2 ? Math.min(Math.max(0, reqBwr), effModuleWidth - 1) : 0;

  // Determine enabled text elements and their heights
  const hasStore = Boolean(options.storeName && options.storeName.trim());
  const hasPrice = Boolean(options.priceText && options.priceText.trim());

  const storeH = hasStore ? 22 : 0;
  const productH = 28;
  const digitsH = 24;
  const priceH = hasPrice ? 28 : 0;
  const guardDrop = isEan13 ? 6 : 0;

  // Calculate dynamic barcode height to fill the label generously without blank bottom gaps
  const fixedTextH = storeH + productH + digitsH + priceH;
  const targetGaps = (hasStore ? 4 : 0) + 6 + 4 + (hasPrice ? 4 : 0);
  const availableForBarcode = hDots - fixedTextH - guardDrop - targetGaps - 12;
  const barcodeHeight = Math.max(50, Math.min(144, availableForBarcode));

  // Compute total stack height and center vertically so top margin === bottom margin
  const stackHeight = fixedTextH + barcodeHeight + guardDrop + targetGaps;
  const topY = Math.max(4, Math.floor((hDots - stackHeight) / 2));

  let currentY = topY;
  let storeY = 0;
  if (hasStore) {
    storeY = currentY + Math.floor(storeH / 2);
    currentY += storeH + 4;
  }
  const productY = currentY + Math.floor(productH / 2);
  currentY += productH + 6;

  const barcodeY = currentY;
  currentY += barcodeHeight + guardDrop + 4;

  const digitsY = currentY + Math.floor(digitsH / 2);
  currentY += digitsH;

  let priceY = 0;
  if (hasPrice) {
    currentY += 4;
    priceY = currentY + Math.floor(priceH / 2);
    currentY += priceH;
  }

  // 1. Render Arabic & Text bands via Canvas with crisp high-contrast thresholding (r < 175)
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = wDots;
      canvas.height = hDots;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, wDots, hDots);

        // Store Name (bold 19px)
        if (hasStore) {
          ctx.fillStyle = "#000000";
          ctx.font = "bold 19px 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.direction = "rtl";
          ctx.fillText(options.storeName!.trim(), wDots / 2, storeY, wDots - 16);
        }

        // Product Name (900 24px)
        ctx.fillStyle = "#000000";
        ctx.font = "900 24px 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.direction = "rtl";
        ctx.fillText(options.productName, wDots / 2, productY, wDots - 16);

        // Human-readable barcode text (bold 21px)
        ctx.fillStyle = "#000000";
        ctx.font = "bold 21px 'Courier New', Consolas, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.direction = "ltr";
        ctx.fillText(displayText, wDots / 2, digitsY);

        // Price text (900 24px)
        if (hasPrice) {
          ctx.fillStyle = "#000000";
          ctx.font = "900 24px 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.direction = "rtl";
          ctx.fillText(options.priceText!.trim(), wDots / 2, priceY, wDots - 16);
        }

        // Convert canvas pixels to 1-bit monochrome, thresholding at r < 175 for solid strokes
        const imgData = ctx.getImageData(0, 0, wDots, hDots);
        const data = imgData.data;
        const barcodeBandEnd = barcodeY + barcodeHeight + guardDrop + 2;
        for (let y = 0; y < hDots; y++) {
          if (y >= barcodeY && y < barcodeBandEnd) {
            continue; // Keep barcode band purely white for bit-exact integer drawing
          }
          for (let x = 0; x < wDots; x++) {
            const idx = (y * wDots + x) * 4;
            const r = data[idx];
            const a = data[idx + 3];
            if (r < 175 && a > 100) {
              const byteIdx = y * widthBytes + Math.floor(x / 8);
              const bitIdx = 7 - (x % 8);
              monoBytes[byteIdx] |= 1 << bitIdx;
            }
          }
        }
      }
    } catch {
      // In headless environments, text bands remain empty and barcode band is still bit-exact
    }
  }

  // 2. Pure integer bit math for barcode bars
  const totalBarDots = binary.length * effModuleWidth;
  const startX = Math.max(8, Math.floor((wDots - totalBarDots) / 2));

  // Ensure barcode band is cleared to white
  const bandEndY = Math.min(hDots, barcodeY + barcodeHeight + guardDrop + 2);
  for (let y = barcodeY; y < bandEndY; y++) {
    for (let x = 0; x < wDots; x++) {
      const byteIdx = y * widthBytes + Math.floor(x / 8);
      const bitIdx = 7 - (x % 8);
      monoBytes[byteIdx] &= ~(1 << bitIdx);
    }
  }

  // Draw bars bit-by-bit directly into monoBytes
  let modIdx = 0;
  while (modIdx < binary.length) {
    const bit = binary[modIdx];
    let run = 1;
    while (modIdx + run < binary.length && binary[modIdx + run] === bit) {
      run++;
    }
    if (bit === "1") {
      const fullBarDots = run * effModuleWidth;
      const shavedDots = effBwr > 0 ? Math.max(1, fullBarDots - effBwr) : fullBarDots;
      const barX = startX + modIdx * effModuleWidth;

      // EAN-13 guard extension down by 6 dots
      const isGuard =
        isEan13 &&
        ((modIdx >= 0 && modIdx <= 2) ||
          (modIdx >= 45 && modIdx <= 49) ||
          (modIdx >= 92 && modIdx <= 94));
      const currentBarH = isGuard ? barcodeHeight + guardDrop : barcodeHeight;

      for (let y = barcodeY; y < barcodeY + currentBarH; y++) {
        if (y >= hDots) break;
        for (let x = barX; x < barX + shavedDots; x++) {
          if (x >= wDots) break;
          const byteIdx = y * widthBytes + Math.floor(x / 8);
          const bitIdx = 7 - (x % 8);
          monoBytes[byteIdx] |= 1 << bitIdx;
        }
      }
    }
    modIdx += run;
  }

  return { monoBytes, wDots, hDots, widthBytes };
}

export interface BuildBarcodePayloadOptions {
  protocol: "cpcl" | "tspl" | "escpos";
  labelWidthMm?: number;
  labelHeightMm?: number;
  copies?: number;
  thermalHeat?: "low" | "normal" | "high";
  tone?: number;
  density?: number;
  speed?: number;
  printMode?: "graphics" | "firmware";
  paperAlignment?: "center" | "left" | "right";
  offsetMm?: number;
  monoBytes: Uint8Array;
  wDots: number;
  hDots: number;
  cleanBarcode: string;
  productName?: string;
  priceText?: string;
  storeName?: string;
  moduleWidth?: number;
}

/**
 * The printed parts of a picture as EG commands: bands of lines with ink, without the white around them. White
 * was half of every label, and the printer's Bluetooth is slow.
 */
function inkBands(bytes: Uint8Array, widthBytes: number, rows: number, xOffset: number): string {
  let out = "";
  let band: { top: number; from: number; to: number } | null = null;
  for (let y = 0; y <= rows; y++) {
    let from = widthBytes;
    let to = -1;
    for (let x = 0; y < rows && x < widthBytes; x++) {
      if (bytes[y * widthBytes + x]) {
        from = Math.min(from, x);
        to = x;
      }
    }
    if (to >= 0) {
      band = band ? { top: band.top, from: Math.min(band.from, from), to: Math.max(band.to, to) } : { top: y, from, to };
    } else if (band) {
      let hex = "";
      for (let r = band.top; r < y; r++) {
        for (let x = band.from; x <= band.to; x++) hex += bytes[r * widthBytes + x].toString(16).padStart(2, "0").toUpperCase();
      }
      out += `EG ${band.to - band.from + 1} ${y - band.top} ${xOffset + band.from * 8} ${band.top} ${hex}\r\n`;
      band = null;
    }
  }
  return out;
}

/**
 * Builds the exact raw hardware command payload for thermal label printers.
 * Supports CPCL Expanded Graphics (EG) with printhead centering, TSPL BITMAP
 * (with TSPL2 mode 0 bit inversion), ESC/POS raster bit image (GS v 0), and firmware commands.
 */
export function buildBarcodeRawPayload(options: BuildBarcodePayloadOptions): Uint8Array {
  const protocol = options.protocol || "cpcl";
  const lw = options.labelWidthMm || 40;
  const lh = options.labelHeightMm || 30;
  const wDots = options.wDots || Math.round(lw * 8);
  const hDots = options.hDots || Math.round(lh * 8);
  const widthBytes = Math.ceil(wDots / 8);
  const copies = Math.max(1, options.copies || 1);
  const printMode = options.printMode || "graphics";
  const heat = options.thermalHeat || "normal";
  const toneVal =
    options.tone !== undefined
      ? options.tone
      : heat === "high"
      ? 18
      : heat === "low"
      ? -5
      : 8; // default "normal" -> +8 for deep rich contrast
  const densityVal =
    options.density !== undefined
      ? options.density
      : heat === "high"
      ? 12
      : heat === "low"
      ? 6
      : 9; // default "normal" -> 9
  // CPCL speeds go from 0 to 5. The printer itself slows down when its battery is low.
  const speed = options.speed ?? 4;
  const encoder = new TextEncoder();

  if (protocol === "cpcl") {
    // PT-260 and 58mm mobile printers have a 384-dot (48mm) printhead.
    // When printing a 40mm (320-dot) roll centered in the holder, offset by 32 dots so it is centered on the paper.
    const headDots = 384;
    const align = options.paperAlignment || (wDots < headDots ? "center" : "left");
    let baseOffset = 0;
    if (wDots < headDots) {
      if (align === "center") {
        baseOffset = Math.floor((headDots - wDots) / 2); // 32 dots for 320 wDots (40mm)
      } else if (align === "right") {
        baseOffset = headDots - wDots; // 64 dots
      } else {
        baseOffset = 0;
      }
    }
    const offsetDots = Math.round((options.offsetMm || 0) * 8);
    const xOffset = Math.max(0, baseOffset + offsetDots);
    const pageWidth = Math.max(headDots, wDots + xOffset);

    if (printMode === "firmware") {
      const cleanBarcode = String(options.cleanBarcode || "").trim();
      const isEan13 = cleanBarcode.length === 13 && /^\d+$/.test(cleanBarcode);
      const bType = isEan13 ? "EAN13" : "128";
      // CPCL firmware automatically calculates check digit for EAN13: pass first 12 digits
      const bData = isEan13 ? cleanBarcode.slice(0, 12) : cleanBarcode;
      const bWidth = options.moduleWidth || 2;
      const bHeight = Math.min(120, Math.max(60, hDots - 80));
      const symbolDots = isEan13 ? 95 * bWidth : cleanBarcode.length * 8 * bWidth;
      const bX = Math.max(0, Math.floor((wDots - symbolDots) / 2)) + xOffset;
      const bY = 30;

      const cpcl =
        `! 0 200 200 ${hDots} ${copies}\r\n` +
        `PAGE-WIDTH ${pageWidth}\r\n` +
        `PW ${pageWidth}\r\n` +
        `TONE ${toneVal}\r\n` +
        `SPEED ${speed}\r\n` +
        `BARCODE-TEXT 7 0 5\r\n` +
        `BARCODE ${bType} ${bWidth} 1 ${bHeight} ${bX} ${bY} ${bData}\r\n` +
        `FORM\r\n` +
        `PRINT\r\n`;
      return encoder.encode(cpcl);
    } else {
      // Graphics mode: Expanded Graphics (EG) with horizontal printhead centering
      const cpcl =
        `! 0 200 200 ${hDots} ${copies}\r\n` +
        `PAGE-WIDTH ${pageWidth}\r\n` +
        `PW ${pageWidth}\r\n` +
        `TONE ${toneVal}\r\n` +
        `SPEED ${speed}\r\n` +
        inkBands(options.monoBytes, widthBytes, hDots, xOffset) +
        `FORM\r\n` +
        `PRINT\r\n`;
      return encoder.encode(cpcl);
    }
  } else if (protocol === "tspl") {
    if (printMode === "firmware") {
      const cleanBarcode = String(options.cleanBarcode || "").trim();
      const isEan13 = cleanBarcode.length === 13 && /^\d+$/.test(cleanBarcode);
      const bType = isEan13 ? "EAN13" : "128";
      // TSPL2 firmware automatically calculates and appends check digit for EAN13: pass first 12 digits
      const bData = isEan13 ? cleanBarcode.slice(0, 12) : cleanBarcode;
      const bWidth = options.moduleWidth || 2;
      const bHeight = Math.min(120, Math.max(60, hDots - 80));
      const symbolDots = isEan13 ? 95 * bWidth : cleanBarcode.length * 8 * bWidth;
      const bX = Math.max(16, Math.floor((wDots - symbolDots) / 2));
      const bY = 30;

      const tspl =
        `SIZE ${lw} mm, ${lh} mm\r\n` +
        `GAP 2 mm, 0 mm\r\n` +
        `DENSITY ${densityVal}\r\n` +
        `DIRECTION 1\r\n` +
        `REFERENCE 0,0\r\n` +
        `CLS\r\n` +
        `BARCODE ${bX},${bY},"${bType}",${bHeight},1,0,${bWidth},${bWidth},"${bData}"\r\n` +
        `PRINT ${copies},1\r\n`;
      return encoder.encode(tspl);
    } else {
      // Graphics mode: TSPL BITMAP
      // In TSPL2 BITMAP mode 0: bit 0 = black printed dot, bit 1 = white unprinted space
      const tsplBytes = new Uint8Array(options.monoBytes.length);
      for (let i = 0; i < options.monoBytes.length; i++) {
        tsplBytes[i] = ~options.monoBytes[i] & 0xff;
      }
      const header = encoder.encode(
        `SIZE ${lw} mm, ${lh} mm\r\n` +
        `GAP 2 mm, 0 mm\r\n` +
        `DENSITY ${densityVal}\r\n` +
        `DIRECTION 1\r\n` +
        `REFERENCE 0,0\r\n` +
        `CLS\r\n` +
        `BITMAP 0,0,${widthBytes},${hDots},0,`
      );
      const footer = encoder.encode(`\r\nPRINT ${copies},1\r\n`);
      const result = new Uint8Array(header.length + tsplBytes.length + footer.length);
      result.set(header, 0);
      result.set(tsplBytes, header.length);
      result.set(footer, header.length + tsplBytes.length);
      return result;
    }
  } else {
    // ESC/POS (80mm / raster)
    const xL = widthBytes & 0xff;
    const xH = (widthBytes >> 8) & 0xff;
    const yL = hDots & 0xff;
    const yH = (hDots >> 8) & 0xff;
    const init = new Uint8Array([0x1b, 0x40]);
    const gsV0 = new Uint8Array([0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
    const cut = new Uint8Array([0x1b, 0x64, 0x03, 0x1d, 0x56, 0x42, 0x00]);
    const totalLen = init.length + (gsV0.length + options.monoBytes.length) * copies + cut.length;
    const result = new Uint8Array(totalLen);
    let offset = 0;
    result.set(init, offset);
    offset += init.length;
    for (let c = 0; c < copies; c++) {
      result.set(gsV0, offset);
      offset += gsV0.length;
      result.set(options.monoBytes, offset);
      offset += options.monoBytes.length;
    }
    result.set(cut, offset);
    return result;
  }
}

/**
 * Converts a Uint8Array into a standard Base64 string safely across browser and Node.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
