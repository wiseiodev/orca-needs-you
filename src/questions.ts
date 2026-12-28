import type { AskContent } from './protocol.ts'

// The agents' own question tools: Claude Code, Antigravity and Codex. All three send `questions`.
const TOOLS = ['AskUserQuestion', 'ask_question', 'request_user_input']
const MARK = /\s*\(recommended\)\s*/i

export const isQuestionTool = (tool: string) => TOOLS.includes(tool)

type Option = string | { label?: string; description?: string }
type Question = { question?: string; multiSelect?: boolean; is_multi_select?: boolean; options?: Option[] }

/** The question as Needs You shows it, or null when the input has another shape. */
export function readQuestions(input: unknown): Omit<AskContent, 'task'> | null {
  const questions = (input as { questions?: Question[] } | null)?.questions
  if (!Array.isArray(questions) || !questions.length) return null
  let recommended: string[] | null = []
  const proposals = questions.map(({ question, options, multiSelect, is_multi_select }, index) => {
    const choices = (Array.isArray(options) ? options : []).map((option) => {
      const { label = '', description = '' } = typeof option === 'string' ? { label: option } : option
      return { text: label.replace(MARK, ' ').trim(), result: description, marked: MARK.test(label) }
    })
    // The screens show `a` as the recommendation.
    choices.sort((one, two) => Number(two.marked) - Number(one.marked))
    if (choices[0]?.marked) recommended?.push(choices[0].text)
    else recommended = null
    return {
      n: index + 1,
      text: question?.trim() || 'The agent asks for a choice',
      ...(multiSelect || is_multi_select ? { multiple: true } : {}),
      alternatives: choices.map(({ text, result }, at) => ({ id: String.fromCharCode(97 + at), text, result }))
    }
  })
  if (proposals.some(({ alternatives }) => !alternatives.length)) return null
  return {
    title: proposals[0].text,
    // Without a mark, the agent recommends nothing, and the person must pick.
    recommended: (recommended as string[] | null)?.join('. ') ?? '',
    waiting: 'The agent stands still until you answer.',
    blocking: true,
    proposals
  }
}
