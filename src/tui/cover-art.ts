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

function colorOf(char: string | undefined): string | undefined {
  return char && char !== ' ' ? COVER_PALETTE[char] : undefined
}

function cell(upper: string | undefined, lower: string | undefined): PixelRun {
  if (upper && lower) return { text: '▀', fg: upper, bg: lower }
  if (upper) return { text: '▀', fg: upper }
  if (lower) return { text: '▄', fg: lower }
  return { text: ' ' }
}
