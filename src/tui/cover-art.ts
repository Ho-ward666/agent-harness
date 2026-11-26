export const COVER_WIDTH = 40

export const COVER_PALETTE: Readonly<Record<string, string>> = {
  '#': '#6B4A32',
  y: '#FFD95E',
  l: '#FFF0BF',
  g: '#7CC576',
  k: '#1B1B1B',
  w: '#FFFFFF',
  h: '#A96F45',
  H: '#7C4E2E',
  p: '#F2A07A',
}

/**
 * Pixel portrait of the thinking blob: two pixel rows per terminal row,
 * rendered with `▀` so the terminal keeps square-ish proportions.
 */
export const COVER_PIXELS: readonly string[] = [
  '                                        ',
  '                                        ',
  '                   #######              ',
  '                 ##yyyyyyy##            ',
  '                #yyyyyyyyyyy#           ',
  '               #yyyyyyyyyyyyy#          ',
  '              #yyyyyyyyyyyyyyy#         ',
  '             #yyyyyyyyyyyyyyyyy#        ',
  '             #yyyyyyyyyyyyyyyyy#        ',
  '            #yyyygggyyyyygggyyyy#       ',
  '            #yyygwgggyyygwgggyyy#       ',
  '            #yyyggkkgyyyggkkgyyy#       ',
  '            #yygggkkkgygggkkkgyy#       ',
  '           ##yyyggkkkyyyggkkkyyy#       ',
  '          #yyyyygggggyyygggggyyy#       ',
  '         #yyyyyyygggyyyyygggyyy#        ',
  '        #yyyyy####yyyyyyyyyyyypp#       ',
  '        #yyyy#hhhh#yy#yy#yyyyyyy#       ',
  '       #yyyy#hHHHhh#yy##yyyyyyyyy#      ',
  '       #yyyy#HHHHHh#yyyyyyyyyyyyy#      ',
  '       #yyyy#hhhhhhllllllyyyyyyyy#      ',
  '       #yyyyy#hhhhlllllllllyyyyyy#      ',
  '       #yyyyyy#lllllllllllllyyyyy#      ',
  '        #yyyyylllllllllllllllyyy#       ',
  '        #yyyyylllllllllllllllyyy#       ',
  '         #yyyylllllllllllllllyy#        ',
  '         #yyyyylllllllllllllyy#         ',
  '          #yyyyyllllllllllly##          ',
  '           #####yylllllll###            ',
  '                #########               ',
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
  w: 7,
  h: 6,
  H: 5,
  '#': 4,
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
