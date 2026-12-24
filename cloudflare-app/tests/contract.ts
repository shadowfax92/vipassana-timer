import { readdirSync, readFileSync } from 'node:fs'
import type { NativeBoot, NativeEvent, NativeRequest } from '../src/host/contract'

type Message = NativeRequest | NativeEvent
type Start = Extract<NativeRequest, { type: 'session.start' }>

/** Every v1 message has a file named for its type. Starts are split by planner choice. */
export type Examples = { boot: NativeBoot } & {
  [K in Exclude<Message['type'], 'session.start'>]: Extract<Message, { type: K }>
} & Record<`session.start.${string}`, Start>

export const directory = '../ios/contract'

// The contract test compares the entire directory with typed values before the
// same JSON can serve as the fake shell's input and expected outbound requests.
export function readExamples(): Examples {
  return Object.fromEntries(readdirSync(directory).filter(name => name.endsWith('.json')).map(name =>
    [name.slice(0, -5), JSON.parse(readFileSync(`${directory}/${name}`, 'utf8'))])) as Examples
}
