import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * #618, #627: the shell fills its host, and the sizes inside it follow the
 * shell. There is no layout engine here, so these tests pin the declarations'
 * text, read off the stylesheet: they catch a rule changed or undone, not a
 * layout that is wrong. The browser pass (`.scratch/measure.html` and its
 * drivers) is the proof of behaviour, and the only proof for the shell's
 * observer effect (it writes `--shell-height`), which no test here can run.
 * Every rule for `.visual-shell` in a scope is read,
 * not only the first, so a later rule or a second declaration that undoes the
 * cap is caught.
 */
const styles = readFileSync(
  new URL('../src/visual-app/styles.css', import.meta.url),
  'utf8',
)
const withoutComments = styles.replace(/\/\*[\s\S]*?\*\//g, '')

/** The text between the brace at `open` and the brace that closes it. */
const blockAt = (text: string, open: number): string => {
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw new Error('unbalanced braces in styles.css')
}

/** The stacked layout's rules (#637), as the 899px block's body used to read:
 * the text between the sheet's two markers, with the scope prefix cut off each
 * selector so the rules compare as they always did. */
const stackedBlock = (): string => {
  const begin = styles.indexOf('/* stacked:begin */')
  const end = styles.indexOf('/* stacked:end */')
  expect(begin, 'no stacked:begin marker').toBeGreaterThan(-1)
  expect(end, 'no stacked:end marker').toBeGreaterThan(begin)
  expect(styles.indexOf('/* stacked:begin */', begin + 1), 'two stacked blocks').toBe(-1)
  return styles
    .slice(begin, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(':where(.visual-shell[data-layout="stacked"]) ', '')
}

/** The top level of the sheet: every at-rule block cut out. */
const topLevel = (): string => {
  let text = styles
    .replace(/\/\* stacked:begin \*\/[\s\S]*\/\* stacked:end \*\//, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  for (let at = text.indexOf('@'); at > -1; at = text.indexOf('@')) {
    const open = text.indexOf('{', at)
    const body = blockAt(text, open)
    text = text.slice(0, at) + text.slice(open + body.length + 2)
  }
  return text
}

/** The body of the one `@media <query>` block, bounded by its closing brace. */
const mediaBlock = (query: string): string => {
  const at = withoutComments.indexOf(`@media ${query} {`)
  expect(at, `no @media ${query} block`).toBeGreaterThan(-1)
  expect(
    withoutComments.indexOf(`@media ${query} {`, at + 1),
    `more than one @media ${query} block`,
  ).toBe(-1)
  return blockAt(withoutComments, withoutComments.indexOf('{', at))
}

/** Every declaration of `property` in rules whose selector is exactly `.visual-shell`. */
const shellDeclarations = (scope: string, property: string): string[] => {
  const values: string[] = []
  const rule = /(?:^|[}\s;])\.visual-shell\s*\{([^{}]*)\}/g
  for (const match of scope.matchAll(rule)) {
    for (const declaration of match[1]!.split(';')) {
      const [name, ...value] = declaration.split(':')
      if (name?.trim() === property) values.push(value.join(':').trim())
    }
  }
  return values
}

describe('the shell height declarations (#618)', () => {
  it('declares max-height: 100% exactly once at the top level, across every .visual-shell rule', () => {
    expect(shellDeclarations(topLevel(), 'max-height')).toEqual(['100%'])
  })

  it('declares height: 100dvh exactly once at the top level', () => {
    // A percentage max-height against an indefinite height is `none`, so this
    // is what a full-page mount and the session page get.
    expect(shellDeclarations(topLevel(), 'height')).toEqual(['100dvh'])
  })

  it('keeps the cap at every width: the 899px block declares no max-height for the shell (#627)', () => {
    // Until #627 the narrow block lifted the cap, because its rows were sized
    // against the viewport; they are sized against the shell now.
    expect(
      shellDeclarations(stackedBlock(), 'max-height'),
    ).toEqual([])
  })
})

/** Every `selector -> property: value` whose value matches `unit`, in sheet order. */
const declarationsUsing = (unit: RegExp): string[] => {
  const found: string[] = []
  for (const match of withoutComments.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim().replace(/\s+/g, ' ')
    for (const declaration of match[2]!.split(';')) {
      const [name, ...value] = declaration.split(':')
      const text = value.join(':').trim()
      if (unit.test(text)) found.push(`${selector} -> ${name!.trim()}: ${text}`)
    }
  }
  return found
}

describe('sizes inside the editor follow its shell (#627)', () => {
  it('measures the shell rather than containing it: no container, no container units', () => {
    // Size containment gave the shell no width of its own, and a host that
    // sizes to its content (inline-block, a table cell) an editor 0px wide.
    expect(shellDeclarations(topLevel(), 'container')).toEqual([])
    expect(shellDeclarations(topLevel(), 'container-type')).toEqual([])
    expect(withoutComments).not.toMatch(/\bcontainer(?:-type|-name)?\s*:/)
    expect(withoutComments).not.toMatch(/\dcq[hwib]\b|\dcqmin\b|\dcqmax\b/)
  })

  it('leaves no viewport height unit but the shell\'s own, the context menu\'s, and the fallback of each share', () => {
    // The shell's height is the viewport's by design (a host with no height
    // gets a full-screen editor); the context menu is a fixed overlay over the
    // window, not a part of the shell; a share falls back to the viewport
    // only where the shell has not been measured.
    expect(declarationsUsing(/\d(?:d|s|l)?vh\b/)).toEqual([
      '.visual-shell -> height: 100dvh',
      '.bottom-panel-body -> max-height: calc(var(--shell-height, 100dvh) * 0.42)',
      '.query-document -> max-height: calc(var(--shell-height, 100dvh) * 0.22)',
      ':where(.visual-shell[data-layout="stacked"]) .view-tree -> max-height: calc(var(--shell-height, 100dvh) * 0.17)',
      ':where(.visual-shell[data-layout="stacked"]) .bottom-panel-body -> max-height: calc(var(--shell-height, 100dvh) * 0.24)',
      ':where(.visual-shell[data-layout="stacked"]) .section-stack -> max-height: calc(var(--shell-height, 100dvh) * 0.55)',
      '.context-menu -> max-height: 70vh',
    ])
  })

  it('puts the narrow shares inside the 899px block, the stack as a ceiling it fills only as its sections ask', () => {
    const narrow = stackedBlock()
    expect(declarationsIn(narrow, '.view-tree', 'max-height')).toEqual(['calc(var(--shell-height, 100dvh) * 0.17)'])
    expect(declarationsIn(narrow, '.bottom-panel-body', 'max-height')).toEqual(['calc(var(--shell-height, 100dvh) * 0.24)'])
    expect(declarationsIn(narrow, '.section-stack', 'max-height')).toEqual(['calc(var(--shell-height, 100dvh) * 0.55)'])
    expect(declarationsIn(narrow, '.section-stack', 'height')).toEqual([])
    // Under a ceiling the questions ask for their content (a section asking
    // for nothing gets nothing past its floor), with no cap of their own, and
    // a shut section asks for its heading only, so nothing stretches blank.
    expect(declarationsIn(narrow, '.stack-section-questions', 'flex')).toEqual(['0 1 auto'])
    expect(declarationsIn(narrow, '.stack-section-questions', 'max-height')).toEqual(['none'])
    expect(declarationsIn(narrow, '.stack-section:has(> .section-body[hidden])', 'flex')).toEqual(['0 0 auto'])
    // None of that beside a wide diagram, whose column has a height to share.
    expect(declarationsIn(topLevel(), '.stack-section:has(> .section-body[hidden])', 'flex')).toEqual([])
  })
})

/** Every `property` declared in rules whose selector is exactly `selector`, in `scope`. */
const declarationsIn = (scope: string, selector: string, property: string): string[] => {
  const values: string[] = []
  for (const match of scope.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (match[1]!.trim().replace(/\s+/g, ' ') !== selector) continue
    for (const declaration of match[2]!.split(';')) {
      const [name, ...value] = declaration.split(':')
      if (name?.trim() === property) values.push(value.join(':').trim().replace(/\s+/g, ' '))
    }
  }
  return values
}

describe('the stack keeps the composer and every heading in reach (#627)', () => {
  it('pins the chat\'s composer to the foot of the section, over the talk', () => {
    expect(declarationsIn(topLevel(), '.stack-section-chat .composer', 'position')).toEqual(['sticky'])
    expect(declarationsIn(topLevel(), '.stack-section-chat .composer', 'bottom')).toEqual(['0'])
    // Sticky needs the talk not to be a scroll box of its own.
    expect(declarationsIn(topLevel(), '.stack-section-chat > .section-body > .talk', 'overflow')).toEqual(['visible'])
  })

  it('keeps the dragged chat height while there is room, and gives way to the other sections when not', () => {
    expect(declarationsIn(topLevel(), '.stack-section-chat', 'flex')).toEqual(['0 0 var(--chat-height, 300px)'])
    expect(declarationsIn(topLevel(), '.stack-section-chat', 'max-height')).toEqual([
      'calc(100% - var(--chat-reserve))',
    ])
  })

  it('floors the open chat at its heading, a line of talk and the composer', () => {
    expect(
      declarationsIn(topLevel(), '.stack-section-chat:not(:has(> .section-body[hidden]))', 'min-height'),
    ).toEqual(['var(--chat-floor)'])
    expect(declarationsIn(topLevel(), '.stack-section-chat', 'min-height')).toEqual([])
  })

  it('floors every section at its heading, so a squeezed section can still be opened', () => {
    expect(declarationsIn(topLevel(), '.stack-section', 'min-height')).toEqual(['var(--section-head)'])
    expect(declarationsIn(topLevel(), '.stack-rim', 'min-height')).toEqual(['var(--stack-rim)'])
    expect(declarationsIn(topLevel(), '.section-splitter', 'height')).toEqual(['var(--splitter)'])
  })

  it('lets the questions give way first in a short stack, down to their least', () => {
    // One rule, wide and narrow: a share of the stack's own height, so the
    // stack's border and the strip above it need no constant of their own.
    expect(declarationsIn(topLevel(), '.stack-section-questions', 'min-height')).toEqual([
      'clamp( var(--questions-least), 100% - var(--questions-reserve), var(--questions-floor) )',
    ])
    expect(declarationsIn(stackedBlock(), '.stack-section-questions', 'min-height')).toEqual([])
    // Their least is the heading beside a wide diagram, a row more in the
    // narrow layout, where a stack too short scrolls anyway.
    expect(declarationsIn(topLevel(), '.section-stack', '--questions-least')).toEqual(['var(--section-head)'])
    expect(declarationsIn(stackedBlock(), '.section-stack', '--questions-least')).toEqual([
      'calc(var(--section-head) + 76px)',
    ])
  })

  it('reserves the chat\'s floor for the questions only while the chat is open', () => {
    expect(declarationsIn(topLevel(), '.section-stack', '--chat-share')).toEqual(['var(--chat-floor)'])
    expect(
      declarationsIn(topLevel(), '.section-stack:has(> .stack-section-chat > .section-body[hidden])', '--chat-share'),
    ).toEqual(['var(--section-head)'])
    expect(
      declarationsIn(topLevel(), '.section-stack:not(:has(> .stack-section-chat))', '--chat-share'),
    ).toEqual(['0px'])
  })

  it('defines each floor once and builds the two reserves from them, so a changed floor cannot leave a sum stale', () => {
    const own = (property: string) => declarationsIn(topLevel(), '.section-stack', property)
    /** Every rule, anywhere in the sheet, that declares `name`. */
    const declaring = (name: string) =>
      [...withoutComments.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
        .filter((match) => match[2]!.split(';').some((d) => d.split(':')[0]!.trim() === name))
        .map((match) => match[1]!.trim().replace(/\s+/g, ' '))
    const parts = ['--stack-rim', '--section-head', '--splitter', '--questions-floor', '--chat-floor']
    for (const name of [...parts, '--chat-reserve', '--questions-reserve']) {
      expect(declaring(name), name).toEqual(['.section-stack'])
    }
    // The sums name their parts, not their values.
    const terms = (name: string) =>
      [...own(name)[0]!.matchAll(/(?:(\d+) \* )?var\((--[\w-]+)\)/g)].map(
        (match) => `${match[1] ?? 1}x${match[2]}`,
      )
    expect(terms('--chat-reserve').sort()).toEqual(
      ['1x--stack-rim', '3x--section-head', '1x--questions-floor', '2x--splitter'].sort(),
    )
    expect(terms('--questions-reserve').sort()).toEqual(
      ['1x--stack-rim', '3x--section-head', '1x--chat-share', '2x--splitter'].sort(),
    )
    // And they come to the numbers measured, for every value the chat's
    // share takes: open, shut, absent.
    const px = (name: string, overrides: Record<string, string> = {}): number => {
      const expression = (overrides[name] ?? own(name)[0]!)
        .replace(/var\((--[\w-]+)\)/g, (_, inner: string) =>
          inner === '--step' ? '8' : `(${px(inner, overrides)})`,
        )
        .replace(/calc\(/g, '(')
        .replace(/px/g, '')
      expect(expression, name).toMatch(/^[\d\s()+*.-]+$/)
      return Function(`return ${expression}`)() as number
    }
    const share = (selector: string) => declarationsIn(topLevel(), selector, '--chat-share')[0]!
    expect(px('--chat-floor')).toBe(248)
    expect(px('--chat-reserve')).toBe(264)
    expect(px('--questions-reserve')).toBe(384)
    expect(
      px('--questions-reserve', {
        '--chat-share': share('.section-stack:has(> .stack-section-chat > .section-body[hidden])'),
      }),
    ).toBe(169)
    expect(
      px('--questions-reserve', {
        '--chat-share': share('.section-stack:not(:has(> .stack-section-chat))'),
      }),
    ).toBe(136)
  })

  it('scrolls the stack below the floors rather than clipping it', () => {
    expect(declarationsIn(topLevel(), '.section-stack', 'overflow-y')).toEqual(['auto'])
    expect(declarationsIn(topLevel(), '.section-stack', 'overflow')).toEqual([])
  })
})
