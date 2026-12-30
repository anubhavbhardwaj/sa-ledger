// The text of a PDF page in reading order. pdf.js gives text pieces in the order the file draws them, which on many
// tickets isn't the order you read them: a departure time can come out after the arrival, or a seat number far from
// its "SEAT" label. Pieces go in lines by their height on the page, top to bottom, left to right within a line; a wide
// gap between two pieces on one line (another column) becomes " | ".
export function pageText(items){
  const it = (items || []).filter(i => i && typeof i.str === 'string' && i.str.trim() && Array.isArray(i.transform))
    .map(i => ({ s: i.str.replace(/\s+/g, ' ').trim(), x: +i.transform[4] || 0, y: +i.transform[5] || 0, w: +i.width || 0, h: Math.abs(+i.height || +i.transform[3] || 10) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const p of it){
    const l = lines.find(l => Math.abs(l.y - p.y) <= Math.max(2, Math.min(l.h, p.h) * 0.5));
    if (l) l.p.push(p); else lines.push({ y: p.y, h: p.h, p: [p] });
  }
  return lines.sort((a, b) => b.y - a.y).map(l => {
    let out = '', end = null;
    for (const p of l.p.sort((a, b) => a.x - b.x)){
      if (end !== null) out += p.x - end > Math.max(24, p.h * 2.5) ? ' | ' : ' ';
      out += p.s; end = p.x + p.w;
    }
    return out;
  }).join('\n');
}
