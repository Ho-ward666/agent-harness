import { Box, Text } from 'ink'
import React from 'react'
import { COVER_PIXELS, COVER_WIDTH, pixelRuns } from './cover-art.js'

export interface CoverProps {
  readonly sources: number
  readonly articles: number
  readonly model: { readonly configured: boolean; readonly name: string }
}

export function Cover({ sources, articles, model }: CoverProps) {
  const rows = []
  for (let y = 0; y < COVER_PIXELS.length; y += 2) {
    const top = COVER_PIXELS[y] ?? ''
    const bottom = COVER_PIXELS[y + 1] ?? ' '.repeat(COVER_WIDTH)

    rows.push(
      <Text key={y}>
        {pixelRuns(top, bottom).map((run, index) => (
          <Text
            key={index}
            {...(run.fg ? { color: run.fg } : {})}
            {...(run.bg ? { backgroundColor: run.bg } : {})}
          >
            {run.text}
          </Text>
        ))}
      </Text>,
    )
  }

  return (
    <Box
      flexDirection="row"
      borderStyle="round"
      borderColor="#B98A3E"
      paddingX={2}
      paddingY={1}
      marginX={1}
      marginY={1}
    >
      <Box flexDirection="column">{rows}</Box>
      <Box flexDirection="column" justifyContent="center" marginLeft={4}>
        <Text bold color="#FFD95E">权威新闻 Agent</Text>
        <Text color="#7CC576">AI · 科技 · 金融</Text>
        <Box marginTop={1} flexDirection="column">
          <Text>{`${sources} 个来源已启用`}</Text>
          <Text dimColor>{`近 24 小时 ${articles} 篇`}</Text>
          <Text color={model.configured ? '#7CC576' : undefined} dimColor={!model.configured}>
            {`模型 ${model.name}`}
          </Text>
          {model.configured ? null : <Text dimColor>填写 key 后启用问答</Text>}
        </Box>
        <Box marginTop={1} flexDirection="column">
          <Text color="#FFF0BF">按任意键进入</Text>
          <Text dimColor>/help 查看命令</Text>
        </Box>
      </Box>
    </Box>
  )
}
