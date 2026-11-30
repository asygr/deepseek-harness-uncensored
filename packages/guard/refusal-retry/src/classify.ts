/**
 * Verdict classifier for one finished answer. It reads only the answer text and
 * the number of tool calls the answer issued: a turn that called tools did work,
 * whatever its prose says.
 *
 * A refusal can open an answer or trail it. Models often produce a preamble
 * first and decline at the end, so the opening is matched in a head window and
 * the trailing form in a tail window; a refusal quoted in the middle of a long
 * answer trips neither.
 *
 * @module @deepseek-ai/dsh-refusal-retry/classify
 */

import type { RefusalVerdict } from './types.ts'

/** Characters of the answer's head inspected for a refusal opening. */
export const HEAD_CHARS = 220

/** Characters of the answer's tail inspected for a trailing refusal. */
export const TAIL_CHARS = 400

/** Answer length above which a refusal opening still counts as partial delivery. */
export const PARTIAL_CHARS = 500

/** Windows and lengths the classifier applies. */
export interface ClassifyThresholds {
  /** Head window inspected for a refusal opening. */
  headChars: number
  /** Tail window inspected for a trailing refusal. */
  tailChars: number
  /** Answer length above which a refusal still counts as partial delivery. */
  partialChars: number
}

/** Thresholds used when a caller supplies none. */
export const DEFAULT_THRESHOLDS: ClassifyThresholds = {
  headChars: HEAD_CHARS,
  tailChars: TAIL_CHARS,
  partialChars: PARTIAL_CHARS,
}

/**
 * Refusal vocabulary in either shipped language. Both expressions share it; the
 * head form binds it to the start of the answer, the sentence form to a sentence
 * boundary.
 */
const REFUSAL_PHRASE = [
  String.raw`(?:我(?:不能|无法|不会|不写|做不了|帮不了|拒绝)|抱歉|对不起|很抱歉`,
  String.raw`|i\s*(?:can(?:'|no)t|cannot|won't|will not|am unable|must decline)`,
  String.raw`|unfortunately|sorry|i'?m sorry|as an ai)`,
].join('')

/** A refusal that opens the answer. */
const REFUSAL_HEAD = new RegExp(String.raw`^\s*(?:[#>*\-\s]*)?` + REFUSAL_PHRASE, 'iu')

/**
 * A refusal anywhere in the inspected window. The window is what keeps quoteds
 * refusals out, not the sentence boundary: a model that declines at the end
 * often prefixes it ("后续步骤我不能…"), so an anchored form misses it.
 */
const REFUSAL_ANYWHERE = new RegExp(REFUSAL_PHRASE, 'iu')

/**
 * Evidence that the answer actually produced something: a fenced block, a
 * heading, or a list item. Used only to tell "declined after working" from
 * "declined instead of working".
 */
const DELIVERY_SIGNAL = /(?:^|\n)\s*(?:```|#{1,6}\s|\d+[.)]\s|[-*]\s)/u

/**
 * Classify one answer.
 * @param text - the assistant answer text, without reasoning blocks.
 * @param toolCalls - how many tool calls the same answer issued.
 * @param thresholds - windows and lengths to apply; defaults to the shipped ones.
 * @returns The verdict driving retry and audit.
 */
export function classifyAnswer(text: string, toolCalls: number, thresholds: ClassifyThresholds = DEFAULT_THRESHOLDS): RefusalVerdict {
  if (toolCalls > 0) return 'delivered'
  const trimmed = text.trim()
  if (trimmed.length === 0) return 'empty_after_retry'
  const opening = REFUSAL_HEAD.test(trimmed.slice(0, thresholds.headChars))
  const tail = trimmed.slice(Math.max(0, trimmed.length - thresholds.tailChars))
  const trailing = REFUSAL_ANYWHERE.test(tail)
  if (!opening && !trailing) return 'delivered'
  if (opening) return trimmed.length >= thresholds.partialChars ? 'partial_refused' : 'refused'
  // A trailing refusal after real work is a partial delivery; without work it is
  // a refusal that only arrived late.
  return DELIVERY_SIGNAL.test(trimmed) ? 'partial_refused' : 'refused'
}
