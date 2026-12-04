// Draws a launcher notice (white serif text on black, 1920x1080) like the game's own images:
// lines left-aligned, the longest line centred, the block centred vertically, 64 px per line and an
// extra 40 px for an empty line. The font size is fitted so that the longest Portuguese line of the
// original image (75 characters, 1242 px wide) gets the same width.
export const NOTICE_W = 1920;
export const NOTICE_H = 1080;
export const NOTICE_FONT = 'Georgia, "Times New Roman", serif';
const LINE = 64;
const BLANK = 40;
const REFERENCE = { text: 'o contexto histórico em que o jogo foi feito e a visão original do criador.', width: 1242 };
export const NOTICE_MAX_WIDTH = 1760; // wider lines would leave the screen

let fontSize = null;
function size(ctx) {
  if (fontSize) return fontSize;
  ctx.font = `100px ${NOTICE_FONT}`;
  fontSize = Math.round((100 * REFERENCE.width) / ctx.measureText(REFERENCE.text).width);
  return fontSize;
}

const linesOf = (text) => text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');

// 'titled' (the matchmaking notice): a bold title, centred; the text 100 px to the right
// of the title's left edge, 64 px apart; the title's centre 115 px above the first text line; block centred.
// (the title size is fitted like the text: the original Portuguese title is 1279 px wide)
const TITLE_REFERENCE = { text: 'Sobre o Uso de Dados Pessoais para organizar partida', width: 1279 };
let titleSize = null;
function drawTitled(ctx, lines, body) {
  const [title, ...rest] = lines;
  if (!titleSize) { ctx.font = `bold 100px ${NOTICE_FONT}`; titleSize = Math.round((100 * TITLE_REFERENCE.width) / ctx.measureText(TITLE_REFERENCE.text).width); }
  const titleFont = `bold ${titleSize}px ${NOTICE_FONT}`, bodyFont = `${body}px ${NOTICE_FONT}`;
  ctx.font = titleFont;
  const titleW = ctx.measureText(title).width;
  ctx.font = bodyFont;
  const bodyW = Math.max(0, ...rest.map((l) => ctx.measureText(l).width));
  const titleX = Math.round((NOTICE_W - titleW) / 2);
  const bodyX = Math.min(titleX + 100, Math.round(NOTICE_W - 80 - bodyW));
  const span = 115 + LINE * Math.max(0, rest.length - 1);
  const top = Math.round(NOTICE_H / 2 - span / 2);
  ctx.font = titleFont; ctx.fillText(title, titleX, top);
  ctx.font = bodyFont;
  rest.forEach((l, i) => ctx.fillText(l, bodyX, top + 115 + LINE * i));
}

// -> canvas (for previews). layout: 'plain' | 'titled'
export function drawNotice(text, layout = 'plain') {
  const canvas = document.createElement('canvas');
  canvas.width = NOTICE_W; canvas.height = NOTICE_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, NOTICE_W, NOTICE_H);
  ctx.font = `${size(ctx)}px ${NOTICE_FONT}`;
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
  const lines = linesOf(text);
  if (layout === 'titled' && lines.length > 1) { drawTitled(ctx, lines.filter((l) => l.trim()), size(ctx)); return canvas; }
  const widths = lines.map((l) => ctx.measureText(l).width);
  const blockW = Math.max(...widths);
  // text lines LINE apart; every empty line between them adds BLANK (original: 64 + 40 = 104 px)
  const placed = [];
  let y = 0, pending = 0;
  for (const l of lines) {
    if (!l.trim()) { pending += BLANK; continue; }
    if (placed.length) y += LINE + pending;
    pending = 0;
    placed.push([l, y]);
  }
  if (!placed.length) return canvas;
  const top = NOTICE_H / 2 - y / 2;
  const x = Math.round((NOTICE_W - blockW) / 2);
  for (const [l, ly] of placed) ctx.fillText(l, x, Math.round(top + ly));
  return canvas;
}

// -> base64 of the gray pixels (w*h bytes, rows top-down), as the local service expects
export function renderNoticeGray(text, layout = 'plain') {
  const canvas = drawNotice(text, layout);
  const rgba = canvas.getContext('2d').getImageData(0, 0, NOTICE_W, NOTICE_H).data;
  const gray = new Uint8Array(NOTICE_W * NOTICE_H);
  for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4];
  let bin = '';
  for (let i = 0; i < gray.length; i += 0x8000) bin += String.fromCharCode.apply(null, gray.subarray(i, i + 0x8000));
  return btoa(bin);
}

// widest line in pixels (for the editor's warning)
export function noticeLineWidth(text) {
  if (typeof document === 'undefined') return 0;
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${size(ctx)}px ${NOTICE_FONT}`;
  return Math.max(0, ...linesOf(text).map((l) => ctx.measureText(l).width));
}
