export const COVER_WIDTH = 20

export const COVER_PALETTE: Readonly<Record<string, string>> = {
  y: '#F2C24A',
  l: '#FBE3A0',
  c: '#F2D9A6',
  t: '#D6A34C',
  h: '#A07050',
  H: '#5B3A1E',
  o: '#E08A2E',
  g: '#7CC576',
  k: '#161616',
  p: '#F2A07A',
}

/**
 * Pixel portrait of the Naiwa mascot: two pixel rows per terminal row,
 * rendered with `▀` so the terminal keeps square-ish proportions.
 */
export const COVER_PIXELS: readonly string[] = [
  '       lll          ',
  '      yllllll       ',
  '     gytkyyyl       ',
  '     lyyyyyyll      ',
  '     hhyyyyyll      ',
  '     ltyyyyylll     ',
  '      ttyyyylll     ',
  '      yyyyyyllll    ',
  '      yyyyyyllll    ',
  '      yyyyyylllll   ',
  '     lyyyyyyyllll   ',
  '    llllyyyyylllll  ',
  '    lllllyyyylllll  ',
  '   cllllllyyyyllll  ',
  '  lllllllllyyyylll  ',
  ' ylllllllllyyyyyyll ',
  ' yllllllyyyyyyyylll ',
  'hhllchtyyyyyyyyyllll',
  'hHllhhttyyyyyycyllll',
  ' HccHHhtttttccyyyyll',
  ' lccHHttttttccyyyyll',
  '  ttttttttcyyyyyyyyl',
  '  tttttttyyyyyyyyyyl',
  '  ttttyyyyyyyyyyyyc ',
  '   ttttyyyyyyyyyyyc ',
  '    ttttyyyyyyyyyy  ',
  '    ttttttyyyyyyy   ',
  '     tttttttyyyy    ',
  '     ttthhltyyyy    ',
  '     ttthh tyyyy    ',
  '      tthh  tyyy    ',
  '      hhhh  ttyy    ',
  '       hhh  httt    ',
  '       lHH   hhh    ',
  '    ccchHh   lhh    ',
  '   HHHHHHH    hh    ',
  '   llllll   hhhh    ',
  '          HHHHhh    ',
  '           llll     ',
  '                    ',
]

export interface PixelRun {
  readonly text: string
  readonly fg?: string
  readonly bg?: string
}

export function pixelRuns(top: string, bottom: string): PixelRun[] {
  const runs: { text: string; fg?: string; bg?: string }[] = []

  for (let x = 0; x < top.length; x += 1) {
    const upper = colorOf(top[x])
    const lower = colorOf(bottom[x])
    const run = cell(upper, lower)
    const previous = runs.at(-1)

    if (previous && previous.fg === run.fg && previous.bg === run.bg && previous.text.at(-1) === run.text) {
      runs[runs.length - 1] = { ...previous, text: previous.text + run.text }
    } else {
      runs.push(run)
    }
  }
  return runs
}

const PRIORITY: Readonly<Record<string, number>> = {
  k: 9,
  g: 8,
  o: 7,
  H: 6,
  h: 5,
  t: 4,
  c: 3,
  p: 3,
  l: 2,
  y: 1,
  ' ': 0,
}

/**
 * Downscale the portrait for narrow terminals. Each target pixel keeps the
 * most salient source pixel in its block, so eyes and outline survive.
 */
export function resizePixels(pixels: readonly string[], width: number): string[] {
  const sourceWidth = pixels[0]?.length ?? COVER_WIDTH
  const sourceHeight = pixels.length
  const height = Math.max(2, Math.round((sourceHeight * width) / sourceWidth / 2) * 2)
  const rows: string[] = []

  for (let y = 0; y < height; y += 1) {
    let row = ''
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * sourceWidth) / width)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sourceWidth) / width))
      const y0 = Math.floor((y * sourceHeight) / height)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sourceHeight) / height))

      let best = ' '
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const char = pixels[sy]?.[sx] ?? ' '
          if ((PRIORITY[char] ?? 0) > (PRIORITY[best] ?? 0)) best = char
        }
      }
      row += best
    }
    rows.push(row)
  }
  return rows
}

function colorOf(char: string | undefined): string | undefined {
  return char && char !== ' ' ? COVER_PALETTE[char] : undefined
}

function cell(upper: string | undefined, lower: string | undefined): PixelRun {
  if (upper && lower) return { text: '▀', fg: upper, bg: lower }
  if (upper) return { text: '▀', fg: upper }
  if (lower) return { text: '▄', fg: lower }
  return { text: ' ' }
}
